import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
const folder='integration/jade-output'
const read=async path=>JSON.parse(await readFile(path,'utf8'))
const url='https://zh.wikisource.org/zh-hans/封神演義/卷014'
const title='莲花重生 · 3D青玉仙侠'
async function excerpt(ensure){
  const res=await fetch(url,{headers:{'User-Agent':'HuobaoLiterature/1.0 (https://github.com/felicitying/huobao)'},signal:AbortSignal.timeout(30000)})
  ensure(res.ok,'source-'+res.status)
  const text=(await res.text()).replace(/<[^>]+>/g,'').replace(/\s+/g,'')
  const start=text.indexOf('且不言李靖；再表哪吒'),end=text.indexOf('往关上来。',start)
  ensure(start>=0&&end>start,'source-bounds')
  const quote=text.slice(start,end+5)
  const count=quote.match(/\p{Script=Han}/gu)?.length||0
  ensure(count>=500&&count<=1000&&quote.includes('哪吒莲花化身'),'source-length-'+count)
  return {quote,count,source:'《封神演义》第十四回 · 哪吒现莲花化身',url}
}
export async function runPilot(ctx){
  const {api,page,create,style,poll,ensure,clean,step,base,sharp,issue,videoReady}=ctx
  const {phase,videoSegment,retryRejectedRun}=await read('integration/jade-request.json')
  const run=process.env.GITHUB_RUN_ID
  step('source video-configured='+videoReady)
  const prior=await read('frontend/app/public/jade/project.json').catch(e=>{if(e.code!=='ENOENT')throw e})
  const p=prior||{...await excerpt(ensure),title,style:style.value,assets:[],run}
  await mkdir(folder,{recursive:true})
  const save=()=>writeFile(join(folder,'project.json'),JSON.stringify(p,null,2)+'\n')
  const drama_id=await create(page,style)
  await api('/dramas/'+drama_id,{title,aspect_ratio:'9:16'},'PUT')
  const ep=await api('/episodes',{drama_id,title:'莲花重生',segment_duration_sec:30,storyboard_count:3,resolution:'720p'})
  const path='/episodes/'+ep.id
  const chat=(type,message)=>api('/agent/'+type+'/chat',{drama_id,episode_id:ep.id,message})
  const episode=async()=>(await api('/dramas/'+drama_id)).episodes.find(x=>x.id===ep.id)
  await api(path,{content:p.quote,...(p.script?{script_content:p.script}:{})},'PUT')
  ensure((await episode()).content===p.quote,'source-readback')
  await save()
  step('script '+p.count)
  const beats='改编为90秒竖屏短剧，三个30秒节拍。第一段乾元山金光洞，哪吒魂魄向太乙真人跪诉金身被毁、无处容身，前三秒就开口，以师父命金霞童子取两枝莲花三片荷叶收尾。第二段同一洞内，接童子放下荷莲，真人布瓣折梗置金丹，推魂入莲，喝令化形，哪吒一身莲衣落地拜师；魂影与实体是同一人，绝不同框。第三段桃园授火尖枪与风火轮，赠宝囊，哪吒踏轮出发。保留原著矛盾与结尾，烧庙只用台词交代，李靖不上镜，不加闪回、旁白、歌曲或配乐。'
  if(!p.script){
    await chat('script_rewriter','先读取本集原文。'+beats+'只写可拍剧本，保留原著人物、地点、法宝名称和关键对白，调用 save_script 保存。')
    p.script=clean((await episode()).script_content)
    await save()
  }
  const ids=new Map()
  for(const role of ['character','scene','prop']){
    step('inventory '+role)
    const target=role+'s'
    const previous=p.assets.filter(a=>a.role===role)
    if(previous.length){
      for(const a of previous){
        const fields=role==='scene'?{location:a.name,prompt:a.detail}:role==='character'?{name:a.name,appearance:a.detail}:{name:a.name,description:a.detail}
        const item=await api('/'+target,{drama_id,episode_id:ep.id,...fields})
        ids.set(a,item.id)
      }
      continue
    }
    await api(path+'/extract',{target,full_inventory:true})
    await poll(async()=>{
      const status=(await api(path+'/extract-status'))[target]
      ensure(status?.status!=='error',issue(status?.error))
      return status?.status==='done'
    })
    const rows=await api(path+'/'+target)
    ensure(rows.length>0,'empty-'+role)
    for(const row of rows){
      const name=clean(row.name||row.location)
      const detail=clean([row.appearance,row.styling,row.description,row.time,row.lighting,role==='scene'?row.prompt:null].filter(Boolean).join(' · ')||name)
      const a={role,name,detail,id:row.id}
      p.assets.push(a)
      ids.set(a,row.id)
    }
    await save()
  }
  const boards=async()=>(await api(path+'/storyboards')).map(row=>{
    const {storyboard_number,scene_id,character_ids,prop_ids,duration}=row
    const b={storyboard_number,scene_id,character_ids,prop_ids,duration}
    for(const k of ['title','description','video_prompt','shot_type','angle','movement','atmosphere','location','time','result'])if(row[k])b[k]=clean(row[k])
    return b
  })
  if(!p.boards){
    step('breakdown')
    const pacing='整集恰好3段，每段固定30秒，每段4个子镜头，时间覆盖0到30秒，15秒处自然切镜，动作接续，不要配乐和字幕。'
    await chat('storyboard_breaker','读取 read_storyboard_context，按本集剧本分镜。'+beats+pacing+'按出镜人物、道具、地点绑定对应ID，写全video_prompt。一次调用save_storyboards保存，replace_existing=true。')
    p.before=await boards()
    await save()
    ensure(p.before.length===3,'board-count-'+p.before.length)
    step('optimize')
    await api(path+'/snapshots',{type:'storyboards',label:'优化前'})
    await chat('storyboard_optimizer','读本集分镜，逐段调用update_storyboard原地优化全部分镜的description、video_prompt，保留资产绑定。'+pacing+'保持师徒轴线与莲花位置连续。')
    const optimized=await boards()
    ensure(optimized.length===3&&optimized.every(b=>b.duration===30&&b.video_prompt),'timing')
    ensure(JSON.stringify(optimized)!==JSON.stringify(p.before),'no-change')
    p.boards=optimized
    await save()
  }
  if(phase==='boards'){
    step('boards-ready')
    return
  }
  const render=async a=>{
    const entity='/'+a.role+'s/'+ids.get(a)
    step('prompt '+a.role)
    a.prompt=clean((await api(entity+'/generate-prompt',{episode_id:ep.id})).final_prompt)
    ensure(a.prompt.includes(style.prompt),'style')
    a.attempt=run
    await save()
    step('image '+a.role)
    const {image_generation_id:id}=await api(entity+'/generate-image',{episode_id:ep.id})
    ensure(Number.isInteger(id),'image-task-id')
    a.imageTask=id
    await save()
    const task=await poll(async()=>{
      const j=await api('/tasks/'+id)
      ensure(j.status!=='failed',issue(j.errorMsg||j.error_msg))
      return j.status==='completed'&&j
    },1200000)
    a.prompt=clean(task.prompt)
    ensure(a.prompt.includes(style.prompt)&&(a.role!=='character'||a.prompt.includes('【角色四视图】')),'asset-prompt')
    const item=(await api(path+'/'+a.role+'s')).find(x=>x.id===ids.get(a))
    const loc=new URL(item.image_url,base)
    ensure(loc.origin===base&&loc.pathname.startsWith('/static/'),'static')
    const res=await fetch(loc,{redirect:'error'})
    ensure(res.ok,'image-file')
    const file='asset-'+p.assets.indexOf(a)+'.webp'
    await sharp(Buffer.from(await res.arrayBuffer())).webp({quality:93}).toFile(join(folder,file))
    a.file=file
    await save()
  }
  if(phase==='grids'||phase==='videos'){
    if(!p.cut){
      const {recut}=await import('./jade-cut.mjs')
      await recut({p,api,ep,path,save,step,ensure})
    }
    const {media}=await import('./jade-media.mjs')
    return media(ctx,{p,folder,save,drama_id,ep,path,ids,phase,run,videoSegment,retryRejectedRun})
  }
  if(phase==='missing-assets'){
    // Scope the paid run to the approved, unsubmitted inventory only. No retry after ambiguous delivery.
    const allowed = new Set(['太乙真人','金霞童子','乾元山桃园','荷叶','金丹','火尖枪','风火二轮','豹皮囊','乾坤圈','混天绫','金砖'])
    ensure(prior && p.cut===2 && p.assets.length===14 && p.boards.length===3,'expected-pilot')
    for(const a of p.assets){
      if(a.file || a.attempt || a.imageTask)continue
      ensure(allowed.delete(a.name),'outside-request')
      step('missing asset '+p.assets.indexOf(a))
      await render(a)
      step('saved asset '+p.assets.indexOf(a))
    }
    return
  }
  ensure(phase==='assets','phase')
  for(const [role,match] of [['character',/哪吒/],['scene',/洞/],['prop',/莲|金丹/]]){
    const a=p.assets.find(x=>x.role===role&&match.test(x.name))
    ensure(a,'missing-'+role)
    if(!a.attempt)await render(a)
  }
}
