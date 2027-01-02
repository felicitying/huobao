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
      const pilotFile=path.join(root,'jade','project.json')
      if(fs.existsSync(pilotFile)){
        type Board={storyboard_number:number;scene_id:number;character_ids:number[];prop_ids:number[];title:string;
          location:string;time:string;description:string;video_prompt:string;shot_type:string;angle:string;movement:string;atmosphere:string;image_prompt?:string;result?:string;grid?:string;legacyGrid?:string;clip?:string}
        type Pilot=Omit<RecordData,'assets'>&{title:string;cut?:number;assets:(Item&{id:number;file?:string})[];boards:Board[]}
        const pilot:Pilot=JSON.parse(fs.readFileSync(pilotFile,'utf8'))
        const key='jade-pilot-v2'
        if(pilot.cut===2){
          const ts=new Date().toISOString()
          const dates={createdAt:ts,updatedAt:ts}
          const media=(file?:string)=>{
            if(!file)return null
            if(!/^(?:asset-\d+\.webp|grid-[12](?:-wide)?\.webp|clip-[12]\.mp4)$/.test(file))throw new Error('试拍文件名无效')
            return copy(path.join(root,'jade',file),'jade-pilot-'+file)
          }
          const previous=knownProjects.get(key)
          if(previous){
            const d=previous.project
            const ep=tx.select().from(schema.episodes).where(and(eq(schema.episodes.dramaId,d.id),eq(schema.episodes.episodeNumber,1))).get()
            let changed=false
            if(!d.deletedAt && ep && !ep.deletedAt){
              // Upgrade a previously imported pilot without recreating rows or replacing local artwork.
              for(const a of pilot.assets){
                if(!a.file || previous.meta.images?.includes(a.file) || d.style!==pilot.style)continue
                const table=a.role==='character'?schema.characters:a.role==='scene'?schema.scenes:schema.props
                const name=a.role==='character'?schema.characters.name:a.role==='scene'?schema.scenes.location:schema.props.name
                const detail=a.role==='character'?schema.characters.appearance:a.role==='scene'?schema.scenes.prompt:schema.props.description
                const matches=tx.select({id:table.id,detail,createdAt:table.createdAt,image:table.imageUrl,local:table.localPath,
                  prompt:table.finalPrompt,deletedAt:table.deletedAt}).from(table).where(and(eq(table.dramaId,d.id),eq(name,a.name))).all()
                const row=matches[0]
                if(matches.length!==1 || row.deletedAt || row.createdAt!==d.createdAt || row.detail!==a.detail ||
                  row.image || row.local || row.prompt)continue
                const imageUrl=media(a.file)
                const updates={imageUrl,localPath:imageUrl,finalPrompt:a.prompt?.split('\n【项目画风约束】')[0]||null,updatedAt:ts}
                if(a.role==='scene')tx.update(schema.scenes).set({...updates,status:'completed'}).where(eq(schema.scenes.id,row.id)).run()
                else tx.update(table).set(updates).where(eq(table.id,row.id)).run()
                images++
                changed=true
              }
              const files=pilot.assets.flatMap(a=>a.file?[a.file]:[])
              if(files.some(f=>!previous.meta.images?.includes(f))){
                tx.update(schema.dramas).set({metadata:JSON.stringify({...previous.meta,images:files})}).where(eq(schema.dramas.id,d.id)).run()
              }
              for(const row of tx.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId,ep.id)).all()){
                const board=pilot.boards.find(b=>b.storyboard_number===row.storyboardNumber)
                if(!row.deletedAt && board && row.description===board.description && row.videoPrompt===board.video_prompt &&
                  ((!row.imagePrompt && board.image_prompt) || (!row.result && board.result))){
                  tx.update(schema.storyboards).set({imagePrompt:row.imagePrompt||board.image_prompt,
                    result:row.result||board.result}).where(eq(schema.storyboards.id,row.id)).run()
                  changed=true
                }
                if(!row.deletedAt && board?.grid && board.legacyGrid &&
                  row.composedImage==='static/images/acceptance/jade-pilot-'+board.legacyGrid &&
                  row.description===board.description && row.videoPrompt===board.video_prompt){
                  tx.update(schema.storyboards).set({composedImage:media(board.grid)}).where(eq(schema.storyboards.id,row.id)).run()
                  changed=true
                }
                if(!row.deletedAt && board?.clip && !row.videoUrl && row.description===board.description && row.videoPrompt===board.video_prompt){
                  tx.update(schema.storyboards).set({videoUrl:media(board.clip)}).where(eq(schema.storyboards.id,row.id)).run()
                  changed=true
                }
              }
            }
            if(changed)updated++
            else skipped++
            return
          }
          const dramaId=getInsertId(tx.insert(schema.dramas).values({...dates,title:pilot.title,style:pilot.style,description:pilot.source,
            metadata:JSON.stringify({acceptanceStyle:key,images:pilot.assets.flatMap(a=>a.file?[a.file]:[])}),aspectRatio:'9:16',thumbnail:copy(path.join(root,'styles','3d-jade-cover.webp'),'3d-jade-cover.webp')}).run())
          const episodeId=getInsertId(tx.insert(schema.episodes).values({...dates,dramaId,episodeNumber:1,title:'莲花重生',
            content:pilot.quote,scriptContent:pilot.script,duration:90,segmentDurationSec:30,storyboardCount:3,resolution:'1080p'}).run())
          const link={episodeId,createdAt:ts}
          const ids=new Map<string,number>()
          for(const a of pilot.assets){
            const imageUrl=media(a.file)
            const shared={...dates,dramaId,imageUrl,localPath:imageUrl,finalPrompt:a.prompt?.split('\n【项目画风约束】')[0]||null}
            let id:number
            if(a.role==='character'){
              id=getInsertId(tx.insert(schema.characters).values({...shared,name:a.name,appearance:a.detail}).run())
              tx.insert(schema.episodeCharacters).values({...link,characterId:id}).run()
            }else if(a.role==='scene'){
              id=getInsertId(tx.insert(schema.scenes).values({...shared,episodeId,location:a.name,time:'',prompt:a.detail||a.name,status:imageUrl?'completed':'pending'}).run())
              tx.insert(schema.episodeScenes).values({...link,sceneId:id}).run()
            }else{
              id=getInsertId(tx.insert(schema.props).values({...shared,name:a.name,description:a.detail}).run())
              tx.insert(schema.episodeProps).values({...link,propId:id}).run()
            }
            ids.set(a.role+':'+a.id,id)
            if(imageUrl)images++
            assets++
          }
          function lookup(role:string,id:number){
            const local=ids.get(role+':'+id)
            if(!local)throw new Error('分镜关联资产缺失')
            return local
          }
          for(const b of pilot.boards){
            const storyboardId=getInsertId(tx.insert(schema.storyboards).values({...dates,episodeId,storyboardNumber:b.storyboard_number,
              sceneId:lookup('scene',b.scene_id),title:b.title,description:b.description,location:b.location,time:b.time,
              angle:b.angle,shotType:b.shot_type,movement:b.movement,atmosphere:b.atmosphere,duration:30,
              imagePrompt:b.image_prompt,result:b.result,videoPrompt:b.video_prompt,composedImage:media(b.grid),videoUrl:media(b.clip)}).run())
            for(const n of b.character_ids)tx.insert(schema.storyboardCharacters).values({storyboardId,characterId:lookup('character',n)}).run()
            for(const n of b.prop_ids)tx.insert(schema.storyboardProps).values({storyboardId,propId:lookup('prop',n)}).run()
          }
          created++
        }
      }
    },{behavior:'immediate'})
  }catch(err){
    for(const f of copied)fs.rmSync(f,{force:true})
    throw err
  }
  return {created,updated,skipped,assets,images}
}
