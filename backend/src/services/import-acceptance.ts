import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {and,eq,isNotNull} from 'drizzle-orm'
import {db, schema, getInsertId} from '../db/index.js'
import {stylePresetSeeds} from '../db/sqlite-schema.js'
import {STORAGE_ROOT} from '../utils/paths.js'
import inventory from '../../../integration/inventory.json' with {type:'json'}

type Item={name:string;role:'character'|'scene'|'prop';detail?:string;prompt?:string;completed?:string}
type ImportMetadata={acceptanceStyle:string;added?:string[];images?:string[]}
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
  let created=0,updated=0,skipped=0,assets=0,images=0
  try{
    db.transaction(tx=>{
      const knownProjects=new Map<string,{project:typeof schema.dramas.$inferSelect;meta:ImportMetadata}>()
      for(const project of tx.select().from(schema.dramas).where(isNotNull(schema.dramas.metadata)).all()){
        try{
          const meta=JSON.parse(project.metadata!)
          if(typeof meta?.acceptanceStyle==='string'&&!knownProjects.has(meta.acceptanceStyle)){
            knownProjects.set(meta.acceptanceStyle,{project,meta})
          }
        }catch{
          // Metadata from unrelated local projects may use a different format.
        }
      }
      for(const {value,name} of stylePresetSeeds){
        const dir=path.join(root,'acceptance/results',value)
        const file=path.join(dir,'result.json')
        if(!fs.existsSync(file))continue
        const r:RecordData=JSON.parse(fs.readFileSync(file,'utf8'))
        if(!r.script||r.style!==value)continue
        const ts=new Date().toISOString()
        const dates={createdAt:ts,updatedAt:ts}
        const audit=(inventory as Record<string,{add:string[][];recent?:boolean;aliases?:Record<string,string>}>)[value]
        const items=[...(r.extracted||r.assets)]
        const additions=(audit?.add||[]).map(([role,name,detail])=>({role:role as Item['role'],name,detail}))
        const keyOf=(item:Item)=>JSON.stringify([item.role,item.name])
        const addedKeys=additions.map(keyOf)
        const {project,meta:prior}=knownProjects.get(value)||{}
        if(project?.deletedAt){skipped++;continue}
        const imageKeys=r.assets.filter(a=>a.completed).map(keyOf)
        const metadata=JSON.stringify({...prior,acceptanceStyle:value,added:[...new Set([...(prior?.added||[]),...addedKeys])],
          images:[...new Set([...(prior?.images||[]),...imageKeys])]})
        let dramaId:number,episodeId:number
        let changed=false
        const shouldAppend=(item:Item)=>!(
          prior?.added?.includes(keyOf(item)) || (project&&!prior?.added&&!audit?.recent)
        )
        if(project){
          items.length=0
          dramaId=project.id
          const episode=tx.select().from(schema.episodes).where(and(eq(schema.episodes.dramaId,dramaId),eq(schema.episodes.episodeNumber,1))).get()
          if(!episode||episode.deletedAt){skipped++;continue}
          episodeId=episode.id
          // Preserve local assets and attach only images generated since this project was imported.
          for(const job of r.assets.filter(a=>a.completed&&a.completed>project.createdAt&&!prior?.images?.includes(keyOf(a)))){
            if(!['character','scene','prop'].includes(job.role))continue
            const table=job.role==='character'?schema.characters:job.role==='scene'?schema.scenes:schema.props
            const label=job.role==='scene'?schema.scenes.location:job.role==='character'?schema.characters.name:schema.props.name
            const findAsset=(name:string)=>tx.select({id:table.id,imageUrl:table.imageUrl,deletedAt:table.deletedAt}).from(table)
              .where(and(eq(table.dramaId,dramaId),eq(label,name))).get()
            const alias=audit?.aliases?.[keyOf(job)]
            const asset=findAsset(job.name)||(alias?findAsset(alias):null)
            if(!asset){
              const released=(r.extracted||[]).find(item=>keyOf(item)===keyOf(job))
              if(released)items.push(released)
              continue
            }
            if(asset.imageUrl||asset.deletedAt)continue
            const imageUrl=copy(path.join(dir,job.role+'.webp'),value+'-'+job.role+'.webp')
            tx.update(table).set({imageUrl,localPath:imageUrl}).where(eq(table.id,asset.id)).run()
            if(job.role==='scene')tx.update(schema.scenes).set({status:'completed'}).where(eq(schema.scenes.id,asset.id)).run()
            images++
            changed=true
          }
        }else{
          const thumbnail=copy(path.join(root,'styles',value+'-cover.webp'),value+'-cover.webp')
          dramaId=getInsertId(tx.insert(schema.dramas).values({
            ...dates,metadata,style:value,title:'原文实测 · '+name,description:r.source,thumbnail,aspectRatio:'16:9'
          }).run())
          episodeId=getInsertId(tx.insert(schema.episodes).values({
            ...dates,dramaId,title:r.source,episodeNumber:1,content:r.quote,scriptContent:r.script,segmentDurationSec:10,duration:10
          }).run())
        }
        for(const item of additions.filter(shouldAppend)){
          const {role,name}=item
          if(items.some(x=>x.role===role&&x.name===name))continue
          if(project){
            const table=role==='character'?schema.characters:role==='scene'?schema.scenes:schema.props
            const label=role==='scene'?schema.scenes.location:role==='character'?schema.characters.name:schema.props.name
            if(tx.select({id:table.id}).from(table).where(and(eq(table.dramaId,dramaId),eq(label,name))).get())continue
          }
          items.push(item)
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
        if(!project)created++
        else{
          if(project.metadata!==metadata)tx.update(schema.dramas).set({metadata}).where(eq(schema.dramas.id,dramaId)).run()
          if(changed||items.length)updated++
          else skipped++
        }
      }
    },{behavior:'immediate'})
  }catch(err){
    for(const f of copied)fs.rmSync(f,{force:true})
    throw err
  }
  return {created,updated,skipped,assets,images}
}
