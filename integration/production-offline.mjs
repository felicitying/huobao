// Run after building both applications. Only loopback services, test tones and existing fixtures.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { produceEpisode } from '../frontend/app/utils/episode-production.js'
import sharp from '../backend/node_modules/sharp/lib/index.js'

const dir = await mkdtemp(join(tmpdir(), 'huobao-flow-'))
const fixture = resolve('frontend/app/public/jade')
const ffmpeg = process.env.FFMPEG_BIN || 'ffmpeg'
const ffprobe = process.env.FFPROBE_BIN || 'ffprobe'
const path = join(dir,'sample.mp4')
execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','testsrc2=size=180x320:rate=12','-f','lavfi','-i','anullsrc=r=44100:cl=stereo','-t','10','-c:v','libx264','-c:a','aac',path])
let images=0, calls=0, files=0, browser
const videos=[], gridSizes=[], rulesSeen=new Set()
const source='少年走进山洞，俯身拾起一枝莲花。'
const rows = {
  characters:{ name:'少年', appearance:'黑发，白衣',role:'主角' },
  scenes:{ location:'山洞',prompt:'清晨的山洞' },
  props:{ name:'莲花', description:'一枝莲花' },
}
const shots=[1,2].map(n=>({shot_number:n,description:source,duration:10,scene_id:1,character_ids:[1],prop_ids:[1],video_prompt:source}))
const steps=[
  ['read_episode_script',{}],['save_script',{content:'## S01 山洞 清晨\n'+source}],null,
  ...Object.entries(rows).flatMap(([kind,a])=>[['read_script_for_extraction',{}],['read_existing_'+kind,{}],['save_dedup_'+kind,{[kind]:[a]}],null]),
  ['read_storyboard_context',{}],['save_storyboards',{replace_existing:true,storyboards:shots}],null,
  ['read_storyboard_context',{}],...shots.map(s=>['update_storyboard',{storyboard_id:s.shot_number,video_prompt:'[0-3秒]走近\n[3-6秒]弯腰\n[6-10秒]'+source+' 保持动作方向'}]),null,
  ...Object.keys(rows).flatMap(kind=>[['read_'+kind,{}],['save_'+kind.slice(0,-1)+'_final_prompt',{[kind.slice(0,-1)+'_id']:1,prompt:source}],null])
]
const provider=createServer(async(req,res)=>{
  const chunks=[]
  for await (const c of req) chunks.push(c)
  const raw=Buffer.concat(chunks)
  const send=data=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data))}
  if(req.url==='/v1/chat/completions'){
    const step=steps.shift()
    if (step && raw.toString().includes('本集制作约定')) rulesSeen.add(step[0])
    const message={role:'assistant',content:step?null:'完成'}
    if(step){
      const [name,args]=step
      message.tool_calls=[{id:'t'+(++calls),type:'function',function:{name,arguments:JSON.stringify(args)}}]
    }
    return send({id:'local',object:'chat.completion',created:1,model:'fixture',choices:[{index:0,finish_reason:step?'tool_calls':'stop',message}],usage:{prompt_tokens:10,completion_tokens:5,total_tokens:15}})
  }
  if(req.url==='/api/v1/models') return send({code:200,data:[{model:'offline',seconds:[10],size:['9:16'],support_frame_start_end:true}]})
  if(req.url==='/api/v1/files') return send({code:200,data:{url:endpoint+'/upload-'+(++files)+'.jpg'}})
  if(req.url==='/api/v1/images/generations'){
    if (images >= 3) gridSizes.push(JSON.parse(raw).size)
    const file=['asset-0','asset-3','asset-5','grid-1','grid-2'][images++]
    return send({code:200,data:{status:1,result:[endpoint+'/'+file+'.webp']}})
  }
  if(req.url==='/api/v1/video/generations'){
    videos.push(JSON.parse(raw))
    return send({code:200,data:{status:1,result:[endpoint+'/video.mp4']}})
  }
  if(req.url==='/video.mp4') {res.setHeader('Content-Type','video/mp4');return res.end(await readFile(path))}
  if(/^\/(asset|grid)-\d.webp$/.test(req.url)){res.setHeader('Content-Type','image/webp');return res.end(req.url.startsWith('/grid-') ? await sharp({create:{width:960,height:540,channels:3,noise:{type:'gaussian',mean:120,sigma:45}}}).webp().toBuffer() : await readFile(join(fixture,req.url)))}
  res.writeHead(404).end()
})
await new Promise(done=>provider.listen(0,'127.0.0.1',done))
const endpoint='http://127.0.0.1:'+provider.address().port
const base='http://127.0.0.1:15696/api/v1'
const child=spawn(process.execPath,['backend/dist/entry/server.mjs'],{env:{...process.env,PORT:'15696',
  FRONTEND_DIST:resolve('frontend/.output/public'),HUOBAO_DATA_DIR:dir,SQLITE_PATH:dir+'/db',STORAGE_PATH:dir+'/static',
  MYSQL_AUTO_IMPORT:'false',HTTP_PROXY:'',HTTPS_PROXY:'',http_proxy:'',https_proxy:'',NO_PROXY:'127.0.0.1,localhost'},stdio:['ignore','ignore','inherit']})
async function request(url,data,method=data?'POST':'GET'){
  const r=await fetch(base+url,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
  const json=await r.json()
  if(!r.ok) throw Error(url+' '+json.message)
  return json.data
}
const api={get:request,post:request}
try {
  for(let n=0;n<120;n++){
    if(child.exitCode!==null)throw Error('Server did not start')
    if(await fetch(base+'/health').then(r=>r.ok).catch(()=>false))break
    await delay(200)
  }
  for(const type of ['text','image','video'])await request('/ai-configs',{service_type:type,provider:type==='text'?'openai':'hxyyds',
    name:'offline '+type,base_url:endpoint,api_key:'fixture',model:[type==='text'?'fixture':'offline'],priority:100})
  const d=await request('/dramas',{title:'离线回归',style:'3d-jade',aspect_ratio:'9:16'})
  const ep=await request('/episodes',{drama_id:d.id,title:'离线',segment_duration_sec:10,storyboard_count:2,resolution:'720p'})
  await request('/episodes/'+ep.id,{content:source},'PUT')
  const opts={dramaId:d.id,episodeId:ep.id,ratio:'9:16',timing:'每段10秒',duration:10,count:2,limit:2,maxImages:5,maxVideos:2,
    progress:console.log,signal:new AbortController().signal,narrator:()=>false,text:{},image:{},video:{},
    verifyImage:async file=>{await sharp(join(dir,file)).metadata()},
    verifyMovie:async(file,seconds)=>{
      const probe=JSON.parse(execFileSync(ffprobe,['-v','error','-show_streams','-show_format','-of','json',join(dir,file)]))
      assert.ok(Math.abs(probe.format.duration-seconds)<1)
      assert.equal(seconds,20)
      assert.ok(probe.streams.some(s=>s.codec_type==='video'&&s.width*16===s.height*9))
      assert.ok(probe.streams.some(s=>s.codec_type==='audio'))
    }}
  if(process.env.TEST_WORKBENCH){
    const {chromium}=await import('playwright-core')
    browser=await chromium.launch({channel:'chrome'})
    const page=await browser.newPage({locale:'zh-CN',viewport:{width:1580,height:960}})
    page.on('pageerror',e=>console.error(e.message))
    await page.addInitScript(()=>localStorage.setItem('huobao:tours',JSON.stringify(['index','detail','episode'])))
    await page.goto(base.replace('/api/v1','')+'/drama/'+d.id+'/episode/1')
    await page.locator('.production-open').click()
    await page.locator('.production-dialog input').nth(0).fill('2')
    await page.locator('.production-dialog input').nth(1).fill('5')
    await page.locator('.production-dialog input').nth(2).fill('2')
    await page.locator('.production-start').click()
    try {
      await page.waitForFunction(()=>!document.querySelector('.production-dialog[open]') ||
        document.querySelector('.production-start'),null,{timeout:180000})
      assert.equal(await page.locator('.production-dialog[open]').count(),0)
      await page.locator('.merge-card.playable').first().waitFor()
    } catch(e) {
      console.log('workbench',await page.locator('.production-dialog').textContent())
      throw e
    }
    console.log('PASS · actual workbench button → export card')
  } else {
    await assert.rejects(produceEpisode(api,{...opts,maxImages:4}),/上限/)
    assert.equal(images,0)
    await produceEpisode(api,opts)
  }
  for (const tool of ['save_script','save_dedup_characters','save_storyboards','update_storyboard','save_character_final_prompt'])
    assert.ok(rulesSeen.has(tool),'Missing general production instructions at '+tool)
  assert.deepEqual(gridSizes,['16:9','16:9'])
  assert.ok(videos[1].frame_start)
  await produceEpisode(api,opts)
  assert.deepEqual([images,videos.length],[5,2])
  console.log('PASS · 5 images, 2 videos, previous frame, merged 20s, rerun 0 new orders')
} finally {
  await browser?.close()
  child.kill()
  provider.close()
  await rm(dir,{recursive:true,force:true})
}
