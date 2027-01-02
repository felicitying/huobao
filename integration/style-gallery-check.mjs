import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import sharp from '../backend/node_modules/sharp/lib/index.js'

export async function checkStyleGallery(page, base) {
  const samples=JSON.parse(await readFile('frontend/app/style-samples.json','utf8'))
  const mediaRoot='frontend/app/public/styles/'
  const expected=[]
  const requests=[]
  // Check the actual adapter request and image writeback without contacting a paid provider.
  const server=createServer(async(req,res)=>{
    try {
      assert.equal(req.url,'/v1/images/edits')
      const buffers=[]
      for await(const chunk of req)buffers.push(chunk)
      const form=await new Response(Buffer.concat(buffers),{headers:{'content-type':req.headers['content-type']}}).formData()
      const check=expected.shift()
      assert.ok(check)
      const prompt=form.get('prompt')
      assert.ok(prompt.startsWith(check.style.prompt+', '+check.subject))
      assert.ok(!prompt.includes('style: photorealistic'))
      const refs=form.getAll('image[]')
      assert.equal(refs.length,check.role==='character'?2:1)
      if(check.role==='character'){
        assert.match(prompt,/角色四视图/)
        assert.match(prompt,/第一张是版式示意/)
        const guide=await sharp(Buffer.from(await refs[0].arrayBuffer())).metadata()
        assert.deepEqual([guide.width,guide.height],[960,540])
      }
      const cover=await sharp(mediaRoot+check.style.value+'-cover.webp').png().toBuffer()
      assert.deepEqual(Buffer.from(await refs.at(-1).arrayBuffer()),cover)
      requests.push(check)
      res.setHeader('Content-Type','application/json')
      res.end(JSON.stringify({data:[{b64_json:cover.toString('base64')}]}))
    } catch(error) {
      res.writeHead(500).end(JSON.stringify({error:{message:String(error.message)}}))
    }
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  async function post(path,data,method='POST') {
    const response=await page.request.fetch(base+'/api/v1'+path,{method,data})
    assert.ok(response.ok(),path+' '+response.status())
    return (await response.json()).data
  }
  async function choose(value){
    await page.goto(base)
    await page.locator('.head-actions .btn-primary').click()
    await page.locator('.create-dialog input[required]').fill('画风回归测试 '+value)
    await page.locator('[data-style="'+value+'"]').click()
    const response=page.waitForResponse(r=>r.url()===base+'/api/v1/dramas'&&r.request().method()==='POST')
    await page.locator('.create-dialog button[type=submit]').click()
    const {data}=await (await response).json()
    assert.equal(data.style,value)
    return data.id
  }
  async function runButton(card,id,button,style,subject,role="prop"){
    expected.push({style,subject,role})
    const response=page.waitForResponse(r=>r.url()===base+'/api/v1/'+role+'s/'+id+'/generate-image'&&r.request().method()==='POST')
    await button.click()
    const res=await response
    assert.ok(res.ok())
    const taskId=(await res.json()).data.image_generation_id
    let task
    const deadline=Date.now()+20_000
    do {
      const response=await page.request.get(base+'/api/v1/tasks/'+taskId)
      assert.ok(response.ok())
      task=(await response.json()).data
      if(task?.status==='completed'||task?.status==='failed')break
      await sleep(200)
    }while(Date.now()<deadline)
    assert.equal(task.status,'completed',String(task.errorMsg||task.error_msg||''))
    assert.ok(task.prompt.startsWith(style.prompt+', '+subject))
    const img=card.locator('img').first()
    await img.waitFor()
  }
  try {
    await post('/ai-configs',{name:'Offline gallery fixture',provider:'openai',service_type:'image',base_url:'http://127.0.0.1:'+server.address().port,model:['gpt-image-regression'],api_key:'offline-fixture',priority:100})
    const firstSubject='有细裂纹的黄铜怀表'
    for(const value of ['noir','watercolor']){
      const style=samples.find(s=>s.value===value)
      const drama_id=await choose(value)
      const {id:episode_id}=await post('/episodes',{drama_id,title:'画风回归'})
      const {id}=await post('/props',{drama_id,episode_id,name:'怀表',description:firstSubject})
      const other=samples.find(s=>s.value!=='noir'&&s.value!=='watercolor')
      await post('/props/'+id,{final_prompt:other.prompt+', '+firstSubject+'，style: photorealistic'},'PUT')
      await page.goto(base+'/drama/'+drama_id)
      await page.locator('.page-tabs .tab-btn').nth(1).click()
      const card=page.locator('[data-asset-key="prop:'+id+'"]')
      await runButton(card,id,card.getByRole('button',{name:'生成',exact:true}),style,firstSubject)
      if(value==='watercolor'){
        await card.locator('.asset-name').click()
        const editedSubject='包着旧棉布的木制挂钟'
        await page.locator('.mat-detail-prompt-text').fill(editedSubject+'，style: photorealistic')
        await runButton(card,id,page.locator('.mat-detail-foot').getByRole('button',{name:'重绘',exact:true}),style,editedSubject)
      }
    }
    const style=samples.find(s=>s.value==='3d-war')
    const drama_id=await choose(style.value)
    const {id:episode_id}=await post('/episodes',{drama_id,title:'版式参考图回归'})
    const subject='戴铁兜鍪的守桥武将'
    const {id}=await post('/characters',{drama_id,episode_id,name:'守将',appearance:subject})
    await post('/characters/'+id,{final_prompt:subject},'PUT')
    await page.goto(base+'/drama/'+drama_id)
    await page.locator('.page-tabs .tab-btn').nth(1).click()
    const card=page.locator('[data-asset-key="character:'+id+'"]')
    await runButton(card,id,card.getByRole('button',{name:/^生成(?:图片)?$/}),style,subject,'character')
    assert.equal(requests.length,4)
    assert.equal(expected.length,0)
    console.log('PASS: different project styles, edited asset prompt and regeneration use the matching cover')
  } finally {
    server.closeAllConnections()
    await new Promise(resolve=>server.close(resolve))
  }
}
