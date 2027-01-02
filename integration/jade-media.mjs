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
      const beats=i===0
        ? '手掌穿过石阶，魂影握拳，师父俯问，哪吒低头，肩颤，抬眼含泪，掌心散光，师父下阶虚托，洞口童子转身离去。'
        : '首行左：童子捧两枝莲花三片荷叶入洞。首行中：童子放下花叶。首行右：真人分瓣布阵。中行左：双手折梗托叶。中行中：一粒金丹入莲心。中行右：哪吒化光入莲。末行左：花瓣合拢。末行中：全身莲衣的哪吒跃出。末行右：实手按石阶握住一粒石屑。'
      const continuity='哪吒为英气的少年男弟子，双髻红眉印，粉白莲瓣交领长衣，左侧跪地。右侧太乙真人是白眉长须、玉簪高髻、月白鹤氅的清瘦老道。金霞童子圆脸双丫髻，青灰短衫长裤，只在指定格出现。洞口在右后方，清晨暖光。哪吒魂体与实体绝不同框。人物均完整着装。'
      const prompt='固定横版16:9，3列3行，严格九格，每格都为横向电影构图，各格等尺寸满幅，按从左到右、从上到下的时间顺序，保持人物和服饰、洞府方位与色光一致。参考图只提供造型，严禁复制四视图、空白面孔、多人重复、字幕、文字、编号。传统神话原创造型，全程完整着装。'+continuity+'从第二张参考图开始依次为'+refs.map(a=>a.name).join('、')+'。九格分别画：'+beats
      const reference_images=await Promise.all(refs.map(a=>reference(a.file)))
      step('wide grid '+(i+1))
      b.wideAttempt=run
      await save()
      const task=await api('/tasks',{type:'image',frame_type:'storyboard_grid',drama_id,storyboard_id:live[i],prompt,size:'1920x1080',reference_images})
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
    const continuity=i===0?'镜头一开始就是指尖穿入石阶，哪吒从头到尾是有青白透光边缘的魂影，师父与童子始终实体。最后一句在第29秒前完整说完。尾秒跟拍背向镜头的青衣童子走向洞口，袖口从右向左极近掠过，最后一帧青灰布料自然遮满全画，保留衣料摩擦和山风，不黑场。':'从青衣童子进洞开始。两枝粉白莲花、三片荷叶、一粒金丹。唯一魂影入莲后消失，莲破才出现一个有实体的哪吒。'
    const prompt=continuity+'清透三维国漫。参考图从左向右逐行读，只用作动作次序、脸型和光色参考。开场直接进入第一个动作。以35mm视角在洞内建立左徒右师轴线，柔暖右后光，体积雾克制。切镜须有视线或动作动机，呼吸和目光先于台词。少年清亮略颤，师父低沉温和，普通话，洞内短混响，声音无削波。仅输出完整单幅动态画面，参考图只用于角色造型和场景连续，禁止出现网格、拼图、字幕、音乐。全程完整着装。仅保留中文对白与环境音。\n'+b.video_prompt
    const reference_image_urls=[await reference(b.grid)]
    step('video '+(i+1))
    b.videoRun=run
    await save()
    const task=await api('/tasks',{type:'video',continue_previous:i===1,drama_id,storyboard_id,prompt,duration:30,aspect_ratio:'9:16',resolution:'720p',generate_audio:true,reference_image_urls})
    const tasks=task.split?.task_ids||[task.id]
    b.videoRequest=prompt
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
