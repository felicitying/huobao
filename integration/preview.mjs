import { chromium } from 'playwright-core'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve, extname } from 'node:path'
import assert from 'node:assert/strict'

const root = resolve('frontend/.output/public')
const html = await readFile(root + '/index.html', 'utf8')
assert.ok(html.includes('/huobao/_nuxt/'), 'Nuxt project base missing')
const preview = html.replace('<head>', `<head><script src="/huobao/pages-demo.js"></script>
<style>
#preview-note{position:fixed;bottom:0;left:0;right:0;text-align:center;background:#17233b;color:#fff;padding:9px;font:13px/1.5 system-ui;z-index:9999;pointer-events:none}
body:has(.create-dialog) #preview-note,body .config-banner{display:none!important}
#preview-note a{pointer-events:auto;color:#ade0ff;font-weight:700;margin-left:12px}
body .content{padding-bottom:70px}
</style>`).replaceAll('href="/favicon.png','href="/huobao/favicon.png')
const catalog = {}
for (const lang of ['zh','en','ko','ja']) {
  const suffix = lang === 'zh' ? '' : '.' + lang
  const prompts = [], skills = []
  for (const type of ['script_rewriter','extractor','storyboard_breaker','storyboard_optimizer','prompt_generator']) {
    const id = type.replaceAll('_','-')

    const raw = await readFile('backend/workspace/prompts/' + type + suffix + '.md','utf8')
    const name = raw.match(/^name: *(.*)$/m)?.[1] || type
    prompts.push({agent_type:type, name, system_prompt:raw.split('---').slice(2).join('---').trim()})
    const ids = type === 'prompt_generator' ? ['character','scene','prop','video'].map(t=> id + '/' + t + '-prompt') : [id]
    for (const skill of ids) {
      const content = await readFile('backend/workspace/skills/' + skill + '/SKILL' + suffix + '.md','utf8')
      skills.push({id:skill, name:content.match(/^ +title: *(.*)$/m)?.[1] || skill, content, description:content.match(/^description: *(.*)$/m)?.[1] || ''})
    }
  }
  catalog[lang] = {prompts, skills}
}
const samples = JSON.parse(await readFile('frontend/app/style-samples.json','utf8'))
const ranks=samples.filter(s=>s.priority).map(s=>s.priority).sort((a,b)=>a-b)
assert.deepEqual(ranks,Array.from({length:16},(_,i)=>i+1))
const readings = JSON.parse(await readFile(root + '/acceptance/readings.json','utf8'))
const checks = []
const audits=JSON.parse(await readFile('integration/inventory.json','utf8'))
for (const sample of samples) {
  const {number,value,name,description,group,priority} = sample
  const source = readings.sources[readings.cases[value]]
  assert.ok(source?.quote && source.url.startsWith('https://'))
  let result = null
  try {
    const dir = root+'/acceptance/results/'+value
    result = JSON.parse(await readFile(dir+'/result.json','utf8'))
    assert.equal(result.style,value)
    assert.equal(result.quote,source.quote)
    const audit=audits[value]
    result.inventory=[...(result.extracted||result.assets).map(x=>({...x}))]
    for(const [role,name,detail] of audit?.add||[]){
      if(!result.inventory.some(x=>x.role===role&&x.name===name))result.inventory.push({role,name,detail,added:true})
    }
    result.audit=audit?.note
    for(const asset of result.assets.filter(a=>a.completed)){
      assert.ok(['character','scene','prop'].includes(asset.role))
      assert.ok(result.inventory.some(x=>x.role===asset.role&&x.name===asset.name))
      assert.ok((await readFile(dir+'/'+asset.role+'.webp')).length>0)
    }
    if(result.script)sample.verified = result
  } catch(e) { if(e.code!=='ENOENT'||result) throw e }
  checks.push({number,value,name,description,group,priority,result})
}
await writeFile(root + '/acceptance/catalog.json',JSON.stringify(checks))
const project=JSON.parse(await readFile(root+'/jade/project.json','utf8'))
const jade=project.cut===2?{...project,version:[project.run,...project.boards.map(b=>b.clip||b.grid||'')].join('-'),updated:project.updated}:null
await writeFile(root + '/pages-demo.js', 'window.huobaoJade='+JSON.stringify(jade)+';\nwindow.huobaoStyles=' + JSON.stringify(samples) + ';\nwindow.huobaoCatalog=' + JSON.stringify(catalog) + ';\n' + await readFile('integration/pages-demo.js','utf8'))
for (const file of ['index.html','404.html','200.html']) await writeFile(root + '/' + file, preview)
const types = { '.js':'text/javascript', '.css':'text/css', '.html':'text/html', '.json':'application/json', '.png':'image/png', '.webp':'image/webp', '.svg':'image/svg+xml' }
const server = createServer(async (req,res) => {
  const path = new URL(req.url, 'http://localhost').pathname
  const file = resolve(root, path.slice(8) || 'index.html')
  if (!path.startsWith('/huobao/') || !file.startsWith(root + '/')) return res.writeHead(404).end()
  try {
    const body = await readFile(file)
    res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream')
    res.end(body)
  } catch { res.writeHead(404, {'Content-Type':'text/html'}).end(preview) }
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath:process.env.CHROME_PATH } : { channel:'chrome' }) })
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror', e => console.error(e.message))
  const calls = []
  page.on('request', req => { if (req.url().includes('/api/')) calls.push(req.url()) })
  await page.goto('http://127.0.0.1:' + server.address().port + '/huobao/')
  await page.locator('#preview-note').waitFor()
  await page.locator('.project-name').first().waitFor()
  assert.equal(await page.locator('.project-name').count(),samples.length+Number(!!jade))
  if(jade){
    assert.equal((await page.locator('.project-name').first().innerText()).trim(),jade.title)
    await page.goto('http://127.0.0.1:' + server.address().port + '/huobao/jade/index.html')
    await page.locator('article').nth(2).waitFor()
    await page.locator('#result img').evaluateAll(imgs=>Promise.all(imgs.map(i=>i.decode())))
    assert.equal(await page.locator('#result img').count(),jade.assets.filter(a=>a.file).length+jade.boards.filter(b=>b.grid).length)
    assert.equal(await page.locator('video').count(),jade.boards.filter(b=>b.clip).length+Number(!!jade.preview))
    await page.goto('http://127.0.0.1:' + server.address().port + '/huobao/drama/98001/episode/1')
    await page.locator('.studio').waitFor()
    await page.locator('.sb-seg-card').nth(2).waitFor()
    assert.equal(await page.locator('.sb-seg-card').count(),3)
    await page.locator('.production-open').click()
    await page.locator('.production-dialog[open]').waitFor()
    assert.equal(await page.locator('.production-start').count(),0)
    await page.keyboard.press('Escape')
    await page.locator('.pipe-item-sub').nth(2).click()
    const shots = page.locator('.shot-rail-item')
    const grid = page.locator('.storyboard-grid-preview img')
    const modes = page.locator('.monitor-switch button')
    for (const [index, board] of jade.boards.entries()) {
      await shots.nth(index).click()
      if (!board.grid) {
        assert.equal(await grid.count(), 0)
        await modes.first().click()
        await page.getByText('本分镜暂无九宫格').waitFor()
        continue
      }
      if (board.clip) await modes.first().click()
      await grid.waitFor()
      assert.equal(await grid.getAttribute('src'), '/huobao/jade/' + board.grid)
      assert.equal(await grid.locator('..').getAttribute('href'), '/huobao/jade/' + board.grid)
      await grid.evaluate(img => img.decode())
      assert.ok((await grid.boundingBox()).height >= 160)
      assert.ok(await grid.locator('xpath=ancestor::div[contains(@class,"ws-editor-col")]').count())
      if (board.gridRatio === '16:9') assert.ok(await grid.evaluate(img=>img.naturalWidth*9===img.naturalHeight*16))
      if (board.image_prompt) {
        await page.getByRole('button',{name:'九格与衔接设置'}).click()
        const notes=page.locator('.direction-dialog[open] textarea')
        assert.equal(await notes.first().inputValue(),board.image_prompt)
        assert.equal(await notes.last().inputValue(),board.result)
        await page.keyboard.press('Escape')
      }
      await modes.last().click()
      await page.locator('.nle-prompt-pane').waitFor()
      assert.equal(await grid.count(),0)
      await page.locator(board.clip ? '.nle-monitor-video' : '.nle-monitor-empty').waitFor()
      await modes.first().click()
      await grid.waitFor()
    }
    await page.goto('http://127.0.0.1:' + server.address().port + '/huobao/')
    await page.locator('.project-name').first().waitFor()
  }
  await page.evaluate(async()=>{
    for (const s of window.huobaoStyles) await Promise.all((s.verifiedRoles?['cover',...s.verifiedRoles]:['cover','character','scene','prop']).map(async role=>{
      const img=new Image()
      img.src=s.verifiedRoles&&role!=='cover'?'/huobao/acceptance/results/'+s.value+'/'+role+'.webp':'/huobao/styles/'+s.value+'-'+role+'.webp'
      await img.decode()
    }))
  })
  assert.equal(await page.locator('.topbar-nav .nav-link:visible').count(),3)
  for (const [i,selector] of [[1,'.assets-page'],[2,'.settings-page'],[0,'.project-name']]) {
    await page.locator('.topbar-nav .nav-link').nth(i).click()
    await page.locator(selector).first().waitFor()
    if(i===1){
      await page.locator('.assets-grid .asset-name').first().waitFor()
      assert.equal(await page.locator('.assets-grid .asset-name').count(),samples.reduce((n,s)=>n+(s.verified?s.verified.assets.filter(a=>a.completed).length:3),0)+(jade?.assets.filter(a=>a.file).length||0))
    }
  }
  // A newly promoted project may have saved its script before receiving any images.
  const firstReady=samples.find(s=>s.verified?.assets.some(a=>a.completed))
  assert.ok(firstReady)
  await page.locator('.gallery-card').filter({has:page.getByText('原文实测 · '+firstReady.name,{exact:true})}).first().click()
  await page.locator('.page-tabs .tab-btn').nth(1).click()
  await page.locator('.asset-card img, .character-asset-card img').first().waitFor()
  const prompt = await page.locator('.asset-final-prompt').first().getAttribute('title')
  assert.ok(prompt?.length>20)
  await page.locator('.page-tabs .tab-btn').first().click()
  await page.locator('.ep-card').first().click()
  await page.locator('.studio').waitFor()
  await page.goto('http://127.0.0.1:' + server.address().port + '/huobao/')
  await page.locator('.head-actions .btn-primary').click()
  for(const s of samples.filter(s=>s.verifiedRoles)){
    await page.locator('[data-style="'+s.value+'"]').click()
    const thumbs=page.locator('.thumbs button')
    assert.equal(await thumbs.count(),4)
    assert.equal(await page.locator('.thumbs button:disabled').count(),3-s.verifiedRoles.length)
    for(const role of s.verifiedRoles){
      await thumbs.nth(['cover','character','scene','prop'].indexOf(role)).click()
      const hero=page.locator('.hero img')
      await hero.evaluate(img=>img.decode())
      assert.ok((await hero.getAttribute('src')).endsWith('/acceptance/results/'+s.value+'/'+role+'.webp'))
    }
  }
  const firstTile=page.locator('[data-style="3d"]')
  assert.ok((await firstTile.boundingBox()).height>75)
  await page.locator('[data-style="film-56"]').click()
  await page.locator('.thumbs button').last().click()
  await page.locator('.hero img').evaluate(el=>el.decode())
  const footer = await page.locator('.create-dialog button[type=submit]').boundingBox()
  assert.ok(footer.y+footer.height <= page.viewportSize().height)
  if(process.env.PICKER_SCREENSHOT) await page.screenshot({path:process.env.PICKER_SCREENSHOT})
  await page.locator('.create-dialog input[required]').fill('预览验证')
  await page.locator('.use-sample input').check()
  await page.locator('.create-dialog button[type=submit]').click()
  await page.locator('h1.page-title', { hasText:'预览验证' }).waitFor()
  await page.reload()
  await page.locator('h1.page-title', { hasText:'预览验证' }).waitFor()
  await page.locator('.ep-card').first().waitFor()
  await page.setViewportSize({width:390,height:844})
  await page.goto('http://127.0.0.1:' + server.address().port + '/huobao/?styles=1')
  await page.locator('.create-dialog input[type=search]').fill('写意武侠')
  await page.locator('[data-style="film-09"]').click()
  await page.locator('.hero img').evaluate(el=>el.decode())
  assert.ok(await page.locator('.create-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth))
  if(process.env.MOBILE_SCREENSHOT) await page.screenshot({path:process.env.MOBILE_SCREENSHOT})
  await page.goto('http://127.0.0.1:' + server.address().port + '/huobao/acceptance/index.html')
  await page.locator('article').first().waitFor()
  assert.equal(await page.locator('article').count(),samples.length)
  await page.locator('#q').fill('武松')
  assert.equal(await page.locator('article').count(),samples.filter(s=>{ const source=readings.sources[readings.cases[s.value]];return [s.name,source.title,source.quote,s.description,s.value].join(' ').includes('武松') }).length)
  await page.locator('figure button').first().click()
  await page.locator('dialog img').evaluate(img=>img.decode())
  await page.locator('dialog button').click()
  await page.locator('#q').fill('')
  for (const sample of samples.filter(s=>s.verified)) {
    const card=page.locator('article[id="'+sample.value+'"]')
    await card.locator('summary').click()
    assert.ok((await card.innerText()).includes(sample.verified.script.slice(0,10)))
    await card.locator('figure img').evaluateAll(imgs=>Promise.all(imgs.map(i=>i.decode())))
    assert.equal(await card.locator('figure img').count(),1+sample.verified.assets.filter(a=>a.completed).length)
  }
  const verified=samples.find(s=>s.verified?.assets.filter(a=>a.completed).length===3)
  if(verified){
    const href=await page.locator('article[id="'+verified.value+'"] a').first().getAttribute('href')
    await page.goto(new URL(href,page.url()).href)
    await page.locator('h1.page-title',{hasText:'原文实测'}).waitFor()
    await page.locator('.page-tabs .tab-btn').nth(1).click()
    const images=page.locator('.asset-card img, .character-asset-card img')
    await images.first().waitFor()
    assert.equal(await images.count(),3)
    await images.evaluateAll(imgs=>Promise.all(imgs.map(i=>i.decode())))
    for(const src of await images.evaluateAll(imgs=>imgs.map(i=>i.src)))assert.ok(src.includes('/acceptance/results/'+verified.value+'/'))
  }
  assert.deepEqual(calls, [])
  console.log('PASS: Pages preview, isolated data and deep link reload')
} finally {
  await browser.close()
  server.close()
}
