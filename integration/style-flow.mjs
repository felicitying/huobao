// Run on an isolated application instance only. The local provider replays authored
// tool calls and generated samples. No external accounts, secrets or paid inference.
import { createServer } from 'node:http'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import sharp from '../backend/node_modules/sharp/lib/index.js'
import { chromium } from 'playwright-core'
const catalog = JSON.parse(await readFile('frontend/app/style-samples.json','utf8'))
const root = resolve('data/style-checks',String(Date.now()))
await mkdir(root,{recursive:true})
const base = 'http://127.0.0.1:15692'
const api = async (path,data,method=data?'POST':'GET') => {
  const res = await fetch(base+'/api/v1'+path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
  const json = await res.json()
  if(!res.ok) throw Error(path+' '+json.message)
  return json.data
}
let plan, current, expectedRole, received, count=0
const server=createServer(async(req,res)=>{
  try {
    const chunks=[]
    for await (const c of req) chunks.push(c)
    const raw=Buffer.concat(chunks)
    res.setHeader('Content-Type','application/json')
    if(req.url==='/v1/chat/completions'){
      const body=JSON.parse(raw)
      const step=plan.shift()
      const message={role:'assistant',content:step?null:'完成'}
      if(step){
        const [name,args]=step
        assert.ok(body.tools.some(t=>t.function.name===name),name)
        message.tool_calls=[{id:'call_'+(++count),type:'function',function:{name,arguments:JSON.stringify(args)}}]
      }
      return res.end(JSON.stringify({id:'replay-'+count,object:'chat.completion',created:1,model:body.model,
        choices:[{index:0,finish_reason:step?'tool_calls':'stop',message}],usage:{prompt_tokens:100,completion_tokens:20,total_tokens:120}}))
    }
    assert.equal(req.url,'/v1/images/edits')
    const form=await new Response(raw,{headers:{'content-type':req.headers['content-type']}}).formData()
    const prompt=form.get('prompt')
    assert.ok(prompt.includes(current.prompt),current.value+' missing style')
    const reference=form.get('image[]') || form.get('image')
    const bytes = await sharp('frontend/app/public/styles/'+current.value+'-cover.webp').png().toBuffer()
    assert.ok(reference && bytes.equals(Buffer.from(await reference.arrayBuffer())),current.value+' reference mismatch')
    const img=await sharp('frontend/app/public/styles/'+current.value+'-'+expectedRole+'.webp').png().toBuffer()
    received=prompt
    res.end(JSON.stringify({data:[{b64_json:img.toString('base64')}]}))
  } catch(err){console.error(err);res.writeHead(400);res.end(JSON.stringify({error:{message:String(err)}}))}
})
await new Promise(done=>server.listen(0,'127.0.0.1',done))
const endpoint='http://127.0.0.1:'+server.address().port
const child=spawn(process.execPath,['backend/dist/entry/server.mjs'],{env:{...process.env,PORT:'15692',
  FRONTEND_DIST:resolve('frontend/.output/public'),HUOBAO_DATA_DIR:root,SQLITE_PATH:root+'/checks.sqlite3',STORAGE_PATH:root+'/static',
  MYSQL_AUTO_IMPORT:'false',HTTP_PROXY:'',HTTPS_PROXY:'',http_proxy:'',https_proxy:'',NO_PROXY:'127.0.0.1,localhost'},stdio:['ignore','ignore','inherit']})
const until=async (fn,label)=>{
  for(let i=0;i<250;i++){const v=await fn();if(v)return v;await delay(100)}
  throw Error('timeout '+label)
}
const report=[]
let browser
try {
  await until(()=>fetch(base+'/api/v1/health').then(r=>r.ok).catch(()=>false),'server')
  for(const type of ['text','image']) await api('/ai-configs',{service_type:type,provider:'openai',name:'本地测试 '+type,base_url:endpoint,
    api_key:'offline-test',model:[type==='text'?'fixture-text':'gpt-image-1'],priority:100})
  const styles=await api('/style-presets')
  assert.equal(styles.length,catalog.length)
  if(!process.env.API_ONLY) browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH,args:['--no-sandbox']}:{channel:'chrome'})
  const page=await browser?.newPage({locale:'zh-CN',viewport:{width:1440,height:950}})
  await page?.addInitScript(()=>localStorage.setItem('huobao:tours',JSON.stringify(['index','detail','episode','assets','settings'])))
  page?.setDefaultTimeout(12000)
  page?.on('pageerror',e=>console.error(e.message))
  for (const s of catalog.slice(0,Number(process.env.STYLE_LIMIT)||catalog.length)){
    current=s
    const preset=styles.find(x=>x.value===s.value)
    assert.equal(preset.prompt,s.prompt)
    const title='风格试拍 · '+s.name
    let d
    if(page) {
      await page.goto(base)
      await page.locator('.head-actions .btn-primary').click()
      await page.locator('.create-dialog input[required]').fill(title)
      const tile=page.locator('[data-style="'+s.value+'"]')
      await tile.click()
      await page.locator('.hero img').evaluate(el=>el.decode())
      if(report.length===0) await page.screenshot({path:root+'/picker.png'})
      await page.locator('.use-sample input').check()
      const created=page.waitForResponse(r=>r.url()===base+'/api/v1/dramas'&&r.request().method()==='POST')
      await page.locator('.create-dialog button[type=submit]').click()
      d=(await (await created).json()).data
      await page.locator('h1.page-title').waitFor()
    } else d=await api('/dramas',{style:s.value,title})
    assert.equal(d.style,s.value)
    const ep=page ? (await api('/dramas/'+d.id)).episodes[0] : await api('/episodes',{drama_id:d.id,title:s.name,segment_duration_sec:10})
    const path='/episodes/'+ep.id
    if(page) assert.equal(ep.content,s.source)
    else await api(path,{content:s.source},'PUT')
    const agent=async(type,message,steps)=>{
      plan=steps
      await api('/agent/'+type+'/chat',{drama_id:d.id,episode_id:ep.id,message})
      assert.equal(plan.length,0)
    }
    await agent('script_rewriter','改写为一场戏',[['read_episode_script',{}],['save_script',{content:s.script}]])
    assert.equal((await api('/dramas/'+d.id)).episodes[0].script_content,s.script)
    const row={style:s.value,project:d.id,episode:ep.id,assets:[]}
    for (const [target,obj,prompt] of [
      ['characters',{name:s.who,appearance:s.appearance,role:'主角'},s.appearance+'，单人全身，素色背景'],
      ['scenes',{location:s.place,prompt:s.description},s.place+'，'+s.description+'，空镜'],
      ['props',{name:s.prop,description:s.prop},s.prop+'，单件，素色背景']
    ]){
      const role=target.slice(0,-1)
      plan=[['read_script_for_extraction',{}],['read_existing_'+target,{}],['save_dedup_'+target,{[target]:[obj]}]]
      await api(path+'/extract',{target})
      await until(async()=>{
        const st=(await api(path+'/extract-status'))[target]
        if(st?.status==='error') throw Error(st.error)
        return st?.status==='done'
      },target)
      const rows=await api(path+'/'+target)
      assert.equal(rows.length,1,target)
      const id=rows[0].id
      await agent('prompt_generator','生成'+role+'提示词',[['read_'+target,{}],['save_'+role+'_final_prompt',{[role+'_id']:id,prompt}]])
      const entity='/'+target+'/'+id
      const saved=(await api(path+'/'+target))[0]
      assert.ok(saved.final_prompt?.includes(s.prompt),role+' style missing')
      received=null
      expectedRole=role
      const task=await api(entity+'/generate-image',{episode_id:ep.id})
      await until(async()=>{
        const t=await api('/tasks/'+task.image_generation_id)
        if(t.status==='failed') throw Error(t.errorMsg||t.error_msg||role+' failed')
        return t.status==='completed'
      },role)
      const image=(await api(path+'/'+target))[0].image_url
      assert.ok(image && received?.includes(prompt))
      const response=await fetch(base+'/'+image.replace(/^\//,''))
      assert.ok(response.ok)
      const meta=await sharp(Buffer.from(await response.arrayBuffer())).metadata()
      row.assets.push({role,width:meta.width,height:meta.height,referenceVerified:true})
    }
    if(page){
      await page.reload()
      await page.locator('.page-tabs .tab-btn').nth(1).click()
      await page.locator('.asset-card img, .character-asset-card img').first().waitFor()
    }
    report.push(row)
    console.log('PASS',s.value,row.assets.length)
    await writeFile(root+'/results.json',JSON.stringify(report,null,2))
  }
  if(page){
    await page.goto(base)
    await page.locator('.project-name').first().waitFor()
    assert.equal(await page.locator('.project-name').count(),report.length)
  }
  console.log('Verified local replay:',report.length,'styles in',root)
} finally {
  await browser?.close()
  child.kill()
  server.close()
}
