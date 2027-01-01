// Real providers only. No sample scripts, asset descriptions or sample asset images are used.
import { readFile, writeFile, mkdtemp, rm, mkdir, access, rename } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import sharp from '../backend/node_modules/sharp/lib/index.js'

const load = async p => JSON.parse(await readFile(p,'utf8'))
const {sources,cases}=await load('frontend/app/public/acceptance/readings.json')
const list=(await load('frontend/app/style-samples.json')).map(({value,name,description,prompt})=>({value,name,description,prompt}))
const history=resolve('frontend/app/public/acceptance/results')
const out=resolve('integration/live-output')
const req=await load('integration/acceptance-request.json')
const mode=process.env.STYLE_MODE || req.mode
const recheck=mode==='repair'?await load('integration/recheck.json'):null
const port='15694', base='http://127.0.0.1:'+port
let stage='input', reason='invalid', browser, server
const temp=await mkdtemp(join(tmpdir(),'style-cloud-'))
const found=async p=>{try{await access(p);return true}catch{return false}}
function ensure(ok,error='invalid'){if(!ok){reason=error;throw Error(error)}}
function issue(msg){
  const t=String(msg)
  return /401|unauthori|invalid.*key|鉴权/i.test(t)?'authentication':
    /402|balance|quota|余额/i.test(t)?'balance':
    /429|rate.limit/i.test(t)?'rate-limit':
    /403|forbid/i.test(t)?'forbidden':
    /404|not.found/i.test(t)?'endpoint':
    /timed?.?out|超时/i.test(t)?'timeout':'upstream'
}
function config(type){
  stage='config-'+type
  const raw=process.env['HUOBAO_'+type.toUpperCase()]
  ensure(raw,'missing')
  reason='json'
  const {provider,base_url,api_key,model}=JSON.parse(raw)
  const protocols=type==='text'?['openai','anthropic','gemini','volcengine']:['openai','gemini','volcengine','hxyyds']
  ensure(protocols.includes(provider),'protocol')
  ensure(typeof api_key==='string'&&api_key.trim().length>0,'api_key')
  ensure(typeof model==='string'&&model.trim().length>0&&!model.includes(','),'model')
  const u=new URL(base_url)
  ensure(u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash,'base_url')
  return {service_type:type,provider,base_url,api_key:api_key.trim(),model:[model.trim()],name:'验收 '+type,priority:100}
}
const api=async (path,data,method=data?'POST':'GET')=>{
  const res=await fetch(base+'/api/v1'+path,{method,redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(600000)})
  const json=await res.json()
  ensure(res.ok,issue(json.message))
  return json.data
}
async function poll(check,max=600000){
  const start=Date.now()
  do{const v=await check();if(v)return v;await sleep(1200)}while(Date.now()-start<max)
  ensure(false,'timeout')
}
const kinds=['character','scene','prop']
const configs=[]
const clean=(s)=>{
  const v=String(s||'').trim()
  ensure(v.length>0 && v.length<32000 && !configs.some(c=>v.includes(c.api_key)) && !/https?:\/\/|data:image|Bearer\s|sk-[a-z0-9]{16}/i.test(v),'unsafe-or-empty')
  return v
}
const save=async (dir,row)=>{
  const file=join(dir,'result.json')
  await writeFile(file+'.tmp',JSON.stringify(row,null,2)+'\n')
  await rename(file+'.tmp',file)
}
async function launch(){
  stage='server'
  const env={...process.env,PORT:port,HUOBAO_LOOPBACK:'1',FRONTEND_DIST:resolve('frontend/.output/public'),
    HUOBAO_DATA_DIR:temp,SQLITE_PATH:join(temp,'runner.sqlite3'),STORAGE_PATH:join(temp,'static'),MYSQL_AUTO_IMPORT:'false'}
  for(const key of ['HUOBAO_TEXT','HUOBAO_IMAGE','GH_TOKEN','GITHUB_TOKEN'])delete env[key]
  ensure(!await fetch(base+'/api/v1/health').then(()=>true,()=>false),'port-in-use')
  server=spawn(process.execPath,['backend/dist/entry/server.mjs'],{env,stdio:'ignore'})
  await poll(()=>fetch(base+'/api/v1/health').then(r=>r.ok,()=>false),60000)
  for(const cfg of configs)await api('/ai-configs',cfg)
  const styles=await api('/style-presets')
  ensure(list.length===64&&Object.keys(cases).length===64&&list.every(s=>sources[cases[s.value]]&&styles.find(p=>p.value===s.value)?.prompt===s.prompt),'catalog')
  stage='browser'
  browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})
  const page=await browser.newPage({locale:'zh-CN',viewport:{width:1440,height:960}})
  await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort())
  await page.addInitScript(()=>localStorage.setItem('huobao:tours',JSON.stringify(['index','detail','episode','assets','settings'])))
  page.setDefaultTimeout(18000)
  return page
}
async function create(page,s){
  stage='new-project'
  await page.goto(base)
  await page.locator('.head-actions .btn-primary').click()
  await page.locator('.create-dialog input[required]').fill('原文试拍 · '+s.name)
  await page.locator('[data-style="'+s.value+'"]').click()
  await page.locator('.hero img').evaluate(img=>img.decode())
  ensure((await page.locator('.hero img').getAttribute('src')).endsWith('/'+s.value+'-cover.webp'),'cover')
  const response=page.waitForResponse(r=>r.url()===base+'/api/v1/dramas'&&r.request().method()==='POST')
  await page.locator('.create-dialog button[type=submit]').click()
  const d=(await (await response).json()).data
  ensure(d?.style===s.value,'style')
  await page.locator('h1.page-title').waitFor()
  return d.id
}
async function generateInGallery(page,s,path,{role,name,entity,prompt},dir,row,filename,record=save){
  stage='submit-'+role
  await page.reload()
  await page.locator('.page-tabs .tab-btn').nth(1).click()
  const id=entity.split('/').at(-1)
  const card=page.locator('[data-asset-key="'+role+':'+id+'"]')
  const button=card.getByRole('button',{name:/^生成(?:图片)?$/})
  const response=page.waitForResponse(r=>r.url()===base+'/api/v1'+entity+'/generate-image'&&r.request().method()==='POST')
  await button.click()
  const submission=await response
  const json=await submission.json()
  ensure(submission.ok,issue(json.message))
  const taskId=json.data.image_generation_id
  ensure(Number.isInteger(taskId),'task')
  const asset={role,name,prompt,taskId,submitted:new Date().toISOString()}
  row.assets.push(asset)
  await record(dir,row)
  stage='generate-'+role
  const task=await poll(async()=>{
    const job=await api('/tasks/'+taskId)
    if(job.status==='failed'){
      const code=job.errorCode||job.error_code
      asset.failureType=['submission_unknown','delivery_failed','generation_failed'].includes(code)?code:(job.taskId||job.task_id?'remote-task':'submission')
      const msg=job.errorMsg||job.error_msg
      const category=/并发|繁忙|concurr|busy|too many/i.test(msg)?'capacity':/安全|审核|policy|moderat/i.test(msg)?'moderation':issue(msg)
      ensure(false,asset.failureType+'-'+category)
    }
    return job.status==='completed'&&job
  },1200000)
  ensure(task.prompt?.includes(s.prompt),'request-style')
  stage='readback-'+role
  asset.prompt=clean(task.prompt)
  const saved=(await api(path+'/'+role+'s')).find(x=>entity.endsWith('/'+x.id))
  const loc=new URL(saved.image_url,base)
  ensure(loc.origin===base && loc.pathname.startsWith('/static/'),'not-persisted')
  const res=await fetch(loc,{redirect:'error'})
  ensure(res.ok,'unreadable')
  const img=sharp(Buffer.from(await res.arrayBuffer()),{limitInputPixels:50000000})
  const {width,height}=await img.metadata()
  ensure(width>=256&&height>=256,'small')
  await img.webp({quality:92}).toFile(join(dir,filename))
  Object.assign(asset,{width,height,completed:new Date().toISOString()})
  await record(dir,row)
  console.log(row.style,role,width,height)
}
const saveTurnaround=async(dir,row)=>{
  await writeFile(join(dir,'four-view.json.tmp'),JSON.stringify(row,null,2)+'\n')
  await rename(join(dir,'four-view.json.tmp'),join(dir,'four-view.json'))
}
async function runTurnaround(page,s){
  active=null
  const dir=join(out,s.value)
  const previous=await load(join(history,s.value,'result.json'))
  const priorFile=join(history,'..','turnarounds',s.value,'four-view.json')
  if(await found(priorFile))return
  const source=sources[cases[s.value]]
  const target=recheck.turnarounds[s.value]
  const identity=previous.extracted?.find(x=>x.role==='character'&&x.name===target)
  const old=previous.assets.find(x=>x.role==='character'&&x.name===target)
  ensure(identity?.detail||old?.prompt,'missing-character')
  const drama_id=await create(page,s)
  stage='source'
  const ep=await api('/episodes',{drama_id,title:'角色四视图验收',segment_duration_sec:10})
  await api('/episodes/'+ep.id,{content:source.quote,script_content:previous.script},'PUT')
  const char=await api('/characters',{drama_id,episode_id:ep.id,name:target,appearance:identity?.detail||''})
  const entity='/characters/'+char.id
  stage='four-view-prompt'
  const prompt=identity?.detail?clean((await api(entity+'/generate-prompt',{episode_id:ep.id})).final_prompt):clean(old.prompt)
  if(identity?.detail)ensure(prompt.includes('【角色四视图】'),'layout-not-saved')
  else await api(entity,{final_prompt:prompt},'PUT')
  await mkdir(dir,{recursive:true})
  const row={style:s.value,run:process.env.GITHUB_RUN_ID,source:source.title,name:target,quote:source.quote,script:previous.script,assets:[],complete:false}
  active={dir,row,turnaround:true}
  await generateInGallery(page,s,'/episodes/'+ep.id,{role:'character',name:target,entity,prompt},dir,row,'four-view.webp',saveTurnaround)
  stage='four-view-result'
  const a=row.assets[0]
  ensure(a.prompt.includes('【角色四视图】')&&a.prompt.includes('双眼自然睁开'),'layout-not-submitted')
  ensure(a.width*9===a.height*16,'aspect-ratio')
  const gallery=page.locator('[data-asset-key="character:'+char.id+'"] img').first()
  await gallery.waitFor()
  await gallery.evaluate(img=>img.decode())
  row.complete=true
  await saveTurnaround(dir,row)
  console.log('SAVED',s.value)
}
let active
async function run(page,s){
  active=null
  const source=sources[cases[s.value]]
  const dir=join(out,s.value)
  const existing=join(history,s.value,'result.json')
  const prev=await found(existing)?await load(existing):null
  const supplement=recheck?.supplements?.[s.value]
  if(mode==='repair'){
    if(!prev?.script)return
    if(supplement){
      ensure(prev.complete&&prev.inventoryComplete,'supplement-requires-completed-inventory')
      if([...prev.assets,...(prev.previous||[]).flatMap(x=>x.assets)].some(a=>a.role===supplement.role))return
    }else if(prev.complete||prev.assets.some(a=>a.completed)||!prev.failure)return
    ensure(prev.quote===source.quote,'source-changed')
  }else if(prev)return
  const drama_id=await create(page,s)
  stage='source'
  const ep=await api('/episodes',{drama_id,title:source.title,segment_duration_sec:10})
  const path='/episodes/'+ep.id
  await api(path,{content:source.quote},'PUT')
  const episode=async()=>(await api('/dramas/'+drama_id)).episodes.find(x=>x.id===ep.id)
  ensure((await episode()).content===source.quote,'source')
  const row={style:s.value,run:process.env.GITHUB_RUN_ID||'local',source:source.title,quote:source.quote,started:new Date().toISOString(),assets:[],complete:false}
  await mkdir(dir,{recursive:true})
  row.extracted=[]
  if(supplement){
    row.assets=[...prev.assets]
    row.complete=prev.complete
    row.review=prev.review
  }
  active={dir,row,supplement}
  stage='rewrite'
  const message='先读取本集原文，改写为10秒中文独幕短剧并调用 save_script 保存。只要一名可见角色、一个具体地点、一件会触发转折且需要特写的关键道具，明确写出名称。只写一个人物的动作，不能加路人、群众或第二个声音。必须给唯一关键道具独立特写，写出其外形和一个被发现的异常细节，并让这个细节直接改变主人公的下一步行动。不要写其他手持物。保留原文核心动作与因果，外文译成中文。保留原作人物、时代和地点，不添加画风要求，不写闪回或分镜。'
  if(prev){
    row.previous=[...(prev.previous||[]),{run:prev.run,failure:prev.failure,assets:prev.assets,extracted:prev.extracted}]
    await api(path,{script_content:prev.script},'PUT')
  }else await api('/agent/script_rewriter/chat',{drama_id,episode_id:ep.id,message})
  row.script=clean((await episode()).script_content)
  await save(dir,row)
  const items=[]
  if(prev?.inventoryComplete && prev.extracted?.length){
    row.extracted=prev.extracted
    for(const extracted of row.extracted){
      const {role,name,detail=''}=extracted
      ensure(kinds.includes(role),'inventory-role')
      const target='/'+role+'s'
      const fields=role==='scene'?{location:name,prompt:detail}:role==='character'
        ?{name,appearance:detail}:{name,description:detail}
      const item=await api(target,{drama_id,episode_id:ep.id,...fields})
      ensure(Number.isInteger(item.id),'inventory-id')
      items.push({role,name,extracted,entity:target+'/'+item.id})
    }
  }else{
    for(const role of kinds){
      stage='extract-'+role
      const target=role+'s'
      await api(path+'/extract',{target,full_inventory:true})
      await poll(async()=>{
        const status=(await api(path+'/extract-status'))[target]
        ensure(status?.status!=='error',issue(status?.error))
        return status?.status==='done'
      })
      const results=await api(path+'/'+target)
      for (const item of results){
        const name=clean(item.name||item.location)
        const detail=[item.appearance,item.styling,item.description,item.time,item.lighting,role==='scene'?item.prompt:null].filter(x=>typeof x==='string'&&x.trim()).join(' · ')
        const extracted={role,name,detail:detail?clean(detail):''}
        row.extracted.push(extracted)
        items.push({role,name,extracted,entity:'/'+target+'/'+item.id,lead:item.role==='主角'})
      }
      await save(dir,row)
    }
  }
  row.inventoryComplete=true
  await save(dir,row)
  // A prior request without an image may have been charged. Never submit that role again.
  const used=new Set(row.previous?.flatMap(p=>p.assets.map(a=>a.role))||[])
  const available=items.filter(x=>!used.has(x.role))
  const selected=supplement?items.find(x=>x.role===supplement.role&&x.name===supplement.name):
    available.find(x=>x.lead)||available.find(x=>x.role==='character')
    ||available.find(x=>!items.some(y=>y.role!==x.role&&y.name===x.name))||available[0]
  ensure(selected,'no-asset')
  for(const {role,name,entity,extracted} of [selected]){
    stage='prompt-'+role
    const draft=await api(entity+'/generate-prompt',{episode_id:ep.id})
    const prompt=clean(draft.final_prompt)
    ensure(prompt.includes(s.prompt),'style-missing')
    extracted.prompt=prompt
    await save(dir,row)
    await generateInGallery(page,s,path,{role,name,entity,prompt},dir,row,role+'.webp')
  }
  stage='gallery'
  await page.reload()
  await page.locator('.page-tabs .tab-btn').nth(1).click()
  const images=page.locator('.asset-card img, .character-asset-card img')
  await images.first().waitFor()
  await poll(async()=>await images.count()>=1,25000)
  await images.evaluateAll(arr=>Promise.all(arr.map(img=>img.decode())))
  row.complete=true
  if(supplement)delete row.review
  await save(dir,row)
  console.log('SAVED',s.value)
}
try{
  ensure(['check','pilot','batch','repair'].includes(mode),'mode')
  if(mode!=='check')configs.push(config('text'),config('image'))
  delete process.env.HUOBAO_TEXT
  delete process.env.HUOBAO_IMAGE
  const page=await launch()
  if(mode==='check'){
    for(const s of list)await create(page,s)
    console.log('64 browser selections and project writes checked, no provider requests.')
  }else{
    ensure(process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_REF==='refs/heads/main','main-only')
    if(mode==='batch'){
      stage='pilot-required'
      ensure((await load(join(history,list[0].value,'result.json'))).complete,'pilot')
    }
    const part=Number(process.env.STYLE_PART||0)
    ensure(Number.isInteger(part)&&part>=0&&part<21,'part')
    const requested=recheck?.styles||[]
    const batch=mode==='repair'?list.filter(s=>requested.includes(s.value)).slice(part*3,part*3+3):mode==='pilot'?list.slice(0,1):list.slice(1+part*3,4+part*3)
    for(const s of batch){
      reason='unexpected'
      console.log('START',s.value)
      try {
        if(recheck?.turnarounds?.[s.value])await runTurnaround(page,s)
        else await run(page,s)
      } catch(err) {
        if(active){
          active.row[active.supplement?'supplementFailure':'failure']=stage+' / '+reason
          await (active.turnaround?saveTurnaround:save)(active.dir,active.row)
        }
        if(mode==='pilot'||!active||['authentication','balance','forbidden','rate-limit','endpoint'].includes(reason))throw err
        console.error('STOP',stage,reason)
        process.exitCode=1
      }
    }
  }
}catch{
  console.error('STOP',stage,reason)
  process.exitCode=1
}finally{
  await browser?.close()
  server?.kill()
  await rm(temp,{recursive:true,force:true})
}
