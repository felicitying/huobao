import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {eq} from 'drizzle-orm'
import {db, schema, getInsertId} from '../db/index.js'
import {stylePresetSeeds} from '../db/sqlite-schema.js'
import {STORAGE_ROOT} from '../utils/paths.js'
import inventory from '../../../integration/inventory.json' with {type:'json'}

type Item={name:string;role:'character'|'scene'|'prop';detail?:string;prompt?:string;completed?:string}
type RecordData={style:string;source:string;script:string;quote:string;extracted?:Item[];assets:Item[]}
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

// No caller-supplied path or external requests. Only read the bundled project records.
export function importAcceptance(){
  const root=[path.join(repo,'frontend/app/public'),process.env.FRONTEND_DIST,path.join(repo,'frontend/dist')]
    .find(x=>x&&fs.existsSync(path.join(x,'acceptance/results')))
  if(!root)throw new Error('未找到云端实测记录，请更新项目后重试')
  const copied:string[]=[]
  const dest=path.join(STORAGE_ROOT,'images','acceptance')
  fs.mkdirSync(dest,{recursive:true})
  function copy(src:string,file:string){
    const target=path.join(dest,file)
    if(!fs.existsSync(target)){
      fs.copyFileSync(src,target,fs.constants.COPYFILE_EXCL)
      copied.push(target)
    }
    return 'static/images/acceptance/'+file
  }
  let created=0,skipped=0,assets=0,images=0
  try{
    db.transaction(tx=>{
      for(const {value,name} of stylePresetSeeds){
        const dir=path.join(root,'acceptance/results',value)
        const file=path.join(dir,'result.json')
        if(!fs.existsSync(file))continue
        const r:RecordData=JSON.parse(fs.readFileSync(file,'utf8'))
        if(!r.script||r.style!==value)continue
        const metadata=JSON.stringify({acceptanceStyle:value})
        if(tx.select({id:schema.dramas.id}).from(schema.dramas).where(eq(schema.dramas.metadata,metadata)).get()){
          skipped++
          continue
        }
        const ts=new Date().toISOString()
        const dates={createdAt:ts,updatedAt:ts}
        const thumbnail=copy(path.join(root,'styles',value+'-cover.webp'),value+'-cover.webp')
        const dramaId=getInsertId(tx.insert(schema.dramas).values({
          ...dates,metadata,style:value,title:'原文实测 · '+name,description:r.source,thumbnail,aspectRatio:'16:9'
        }).run())
        const episodeId=getInsertId(tx.insert(schema.episodes).values({
          ...dates,dramaId,title:r.source,episodeNumber:1,content:r.quote,scriptContent:r.script,segmentDurationSec:10,duration:10
        }).run())
        const items=[...(r.extracted||r.assets)]
        const audit=(inventory as Record<string,{add:string[][]}>)[value]
        for(const [role,n,detail] of audit?.add||[]){
          if(!items.some(x=>x.role===role&&x.name===n))items.push({role:role as Item['role'],name:n,detail})
        }
        const link={episodeId,createdAt:ts}
        for(const item of items){
          const {role,name:n,detail=''}=item
          if(!['character','scene','prop'].includes(role))throw new Error('无效的资产类型')
          const job=r.assets.find(x=>x.role===role&&x.name===n&&x.completed)
          const imageUrl=job?copy(path.join(dir,role+'.webp'),value+'-'+role+'.webp'):null
          if(imageUrl)images++
          // Regeneration composes the current style constraint once at dispatch.
          const common={...dates,dramaId,imageUrl,localPath:imageUrl,finalPrompt:item.prompt?.split('\n【项目画风约束】')[0]||null}
          if(role==='character'){
            const characterId=getInsertId(tx.insert(schema.characters).values({...common,name:n,appearance:detail}).run())
            tx.insert(schema.episodeCharacters).values({...link,characterId}).run()
          }else if(role==='scene'){
            const sceneId=getInsertId(tx.insert(schema.scenes).values({...common,episodeId,location:n,time:'',prompt:detail||n,status:imageUrl?'completed':'pending'}).run())
            tx.insert(schema.episodeScenes).values({...link,sceneId}).run()
          }else{
            const propId=getInsertId(tx.insert(schema.props).values({...common,name:n,description:detail}).run())
            tx.insert(schema.episodeProps).values({...link,propId}).run()
          }
          assets++
        }
        created++
      }
    },{behavior:'immediate'})
  }catch(err){
    for(const f of copied)fs.rmSync(f,{force:true})
    throw err
  }
  return {created,skipped,assets,images}
}
