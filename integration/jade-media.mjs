import { sheetRequest, gridVideoRequest, canMatchFrame } from '../frontend/app/utils/shot-production.js'
import { mkdir, writeFile, copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import ffprobe from '../backend/node_modules/ffprobe-static/index.js'

export async function media(ctx, {p,folder,save,drama_id,ep,path,ids,phase,run,videoSegment,retryRejectedRun}){
  const {api,ensure,temp,sharp,poll,issue,style,step,base,videoReady}=ctx
  const incoming=join(temp,'static','uploads')
  await mkdir(incoming,{recursive:true})
  async function reference(file){
    ensure(/^(asset-\d+|grid-[12](?:-wide)?)\.webp$/.test(file),'reference')
    const name=file.replace('.webp','.jpg')
    await sharp(join('frontend/app/public/jade',file)).jpeg({quality:95}).toFile(join(incoming,name))
    return 'static/uploads/'+name
  }
  async function bytes(src){
    const url=new URL(src,base)
    ensure(url.origin===base&&url.pathname.startsWith('/static/'),'unsafe-file')
    const res=await fetch(url,{redirect:'error'})
    ensure(res.ok,'local-read')
    return Buffer.from(await res.arrayBuffer())
  }
  const map=(role,id)=>ids.get(p.assets.find(a=>a.role===role&&a.id===id))
  const binding=b=>({
    scene_id:map('scene',b.scene_id),character_ids:b.character_ids.map(x=>map('character',x)),
    prop_ids:b.prop_ids.map(x=>map('prop',x))
  })
  const live=[]
  for(const b of p.boards){
    const fields=binding(b)
    ensure(fields.scene_id&&fields.character_ids.every(Boolean)&&fields.prop_ids.every(Boolean),'bindings')
    const sb=await api('/storyboards',{...b,...fields,episode_id:ep.id})
    await api('/storyboards/'+sb.id,{video_prompt:b.video_prompt,result:b.result,shot_type:b.shot_type,angle:b.angle,movement:b.movement},'PUT')
    live.push(sb.id)
  }
  const plan=phase==='videos'&&videoReady?await api('/tasks/video-plan',{duration:30}):null
  if(plan){
    p.plan=plan.parts.map(part=>Number(part.duration))
    step('parts '+p.plan.join('+')+' '+plan.policy.mode+' '+JSON.stringify(plan.policy.supported||[]))
    await save()
  }
  const taskDone=async id=>{
    const j=await api('/tasks/'+id)
    if(j.status==='failed'){
      const msg=String(j.errorMsg||j.error_msg||'')
      const code=msg.match(/(?:API error |HTTP |错误 .)([0-9]{3,5})/)?.[1]||'unknown'
      const tags=['insufficient','credits','points','capacity','invalid','permission','prompt','busy','unsupported','blocked','disabled','resolution','size','limit','file','missing','required','video','frame','task_id','seedance','count','parameter','content','policy','api','image','length','aspect','upload','reference','timeout','quota','concurrent','channel','error','forbidden','payment'].filter(x=>msg.toLowerCase().includes(x))
      step('provider status '+code+' '+tags.join(',')+' '+msg.replace(/[^\u4e00-\u9fa5，。；：]+/g,' ').trim().slice(0,100))
      const category=/时长|duration|seconds/i.test(msg)?'duration':/参考图|reference|upload/i.test(msg)?'reference':/模型|model/i.test(msg)?'model':issue(msg)
      step('failed '+category+' remote='+!!(j.taskId||j.task_id)+' delivered='+!!(j.resultUrl||j.result_url)+' code='+String(j.errorCode||'').replace(/[^a-z_]/g,'').slice(0,28))
      ensure(false, /并发|繁忙|busy|concurr/i.test(msg)?'capacity':/审核|安全|moderat/i.test(msg)?'moderation':/模型|model/i.test(msg)?'model':issue(msg))
    }
    return j.status==='completed'&&j
  }
  ensure(p.boards.length===3&&live.length===3,'board-count')
  for(const [i,b] of p.boards.slice(0,2).entries()){
    ensure(b.storyboard_number===i+1&&b.duration===30,'board-order')
    const refs=p.assets.filter(a=>a.file&&(a.role==='scene'?b.scene_id===a.id:b[a.role+'_ids'].includes(a.id)))
    ensure(refs.some(a=>a.role==='character')&&refs.some(a=>a.role==='scene'),'need-images')
    if(phase==='grids'){
      if(b.gridRatio==='16:9' || b.wideAttempt)continue
      ensure(refs.length===1+b.character_ids.length+b.prop_ids.length,'missing-bound-assets')
      ensure(b.grid==='grid-'+(i+1)+'.webp','unexpected-grid')
      const reference_images=await Promise.all(refs.map(a=>reference(a.file)))
      step('wide grid '+(i+1))
      b.wideAttempt=run
      await save()
      const task=await api('/tasks',sheetRequest(drama_id,{...b,id:live[i]},reference_images))
      const done=await poll(()=>taskDone(task.id),1200000)
      const file='grid-'+(i+1)+'-wide.webp'
      await sharp(await bytes(done.local_path||done.localPath)).webp({quality:95}).toFile(join(folder,file))
      const {width,height}=await sharp(join(folder,file)).metadata()
      ensure(width*9===height*16,'grid-format')
      b.legacyGrid=b.grid
      b.legacyGridRun=b.gridRun
      b.gridRun=run
      b.gridRatio='16:9'
      b.grid=file
      await save()
      continue
    }
    ensure(phase==='videos'&&plan&&p.plan.reduce((a,b)=>a+b,0)===30&&p.boards.slice(0,2).every(x=>x.grid && x.gridRatio==='16:9'),'video-preflight')
    ensure(videoSegment===1||videoSegment===2,'select-one-video')
    if(i+1!==videoSegment)continue
    ensure(!b.clip && (!b.videoRun || (b.videoRun===retryRejectedRun && b.videoRun==='53268677273')),'already-submitted')
    if(b.videoRun)b.rejectedRun=b.videoRun
    if(i===1){
      const first=p.boards[0]
      ensure(first.clip==='clip-1.mp4'&&first.hasAudio&&Math.abs(first.seconds-30)<1,'review-first-clip')
      const videos=join(temp,'static','videos')
      await mkdir(videos,{recursive:true})
      await copyFile(join('frontend/app/public/jade',first.clip),join(videos,first.clip))
      await api('/storyboards/'+live[0],{video_url:'static/videos/'+first.clip},'PUT')
    }
    const storyboard_id=live[i]
    const request=gridVideoRequest(drama_id,{...b,id:storyboard_id},await reference(b.grid),'9:16',
      canMatchFrame(p.boards[i-1],b,plan.protocol||plan.provider))
    step('video '+(i+1))
    b.videoRun=run
    await save()
    const task=await api('/tasks',{...request,resolution:'720p'})
    const tasks=task.split?.task_ids||[task.id]
    b.videoRequest=request.prompt
    await save()
    ensure(tasks.length===plan.parts.length,'plan-mismatch')
    const result=await poll(async()=>{
      for(const id of tasks)if(!await taskDone(id))return false
      return (await api(path+'/storyboards')).find(row=>row.id===storyboard_id)?.video_url
    },4500000)
    const file='clip-'+(i+1)+'.mp4'
    const staged=join(temp,file)
    await writeFile(staged,await bytes(result))
    const probe=JSON.parse(execFileSync(ffprobe.path,['-v','error','-show_streams','-show_format','-of','json',staged],{encoding:'utf8'}))
    const stream=probe.streams.find(s=>s.codec_type==='video')
    const seconds=Number(probe.format.duration)
    ensure(stream&&seconds>0,'decode')
    await copyFile(staged,join(folder,file))
    Object.assign(b,{hasAudio:probe.streams.some(s=>s.codec_type==='audio'),clip:file,width:stream.width,height:stream.height,seconds})
    await save()
    ensure(Math.abs(seconds-30)<1&&stream.width<stream.height,'format')
    ensure(b.hasAudio,'audio-missing')
    step('video verified '+seconds+'s')
    if(i===1){
      const endpoint='/merge'+path+'/merge'
      const job=await api(endpoint,{storyboard_ids:live.slice(0,2),burn_subtitles:false})
      const merged=await poll(async()=>{
        const current=await api(endpoint)
        ensure(current?.status!=='failed','merge-failed')
        return current?.id===job.merge_id&&current.status==='completed'&&current
      })
      ensure(Math.abs(Number(merged.duration)-60)<2,'merged-timing')
      const file='preview.mp4'
      const data=await bytes(merged.merged_url)
      ensure(data.length<95000000,'preview-size')
      await writeFile(join(folder,file),data)
      p.preview=file
      await save()
    }
  }
}
