import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import {checkStyleGallery} from './style-gallery-check.mjs'

const base = 'http://127.0.0.1:15679'
const browser = await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})
const page = await browser.newPage({ locale: 'zh-CN' })
page.setDefaultTimeout(15000)
page.on('pageerror', e => console.error(e.message))
await page.addInitScript(() => localStorage.setItem('huobao:tours', '["index"]'))
const title = '自动联调-' + Date.now()
try {
  await page.goto(base)
  await page.locator('.head-actions .btn-primary').click()
  await page.locator('.create-dialog input[required]').fill(title)
  const created = page.waitForResponse(r => r.url() === base + '/api/v1/dramas' && r.request().method() === 'POST')
  await page.locator('.create-dialog button[type=submit]').click()
  const response = await created
  assert.equal(response.status(), 201)
  const { data } = await response.json()
  assert.equal(data.title, title)
  assert.ok(Number.isInteger(data.id))
  await page.waitForURL(base + '/drama/' + data.id)
  await page.locator('h1.page-title', { hasText: title }).waitFor()
  const url = base + '/api/v1/dramas/' + data.id
  const updated = title + '-已修改'
  assert.ok((await page.request.put(url, { data: { title: updated } })).ok())
  await page.reload()
  await page.locator('h1.page-title', { hasText: updated }).waitFor()
  await page.goto(base)
  await page.locator('.project-name', { hasText: updated }).waitFor()
  assert.ok((await page.request.delete(url)).ok())
  const list = await (await page.request.get(base + '/api/v1/dramas')).json()
  assert.ok(!list.data.items.some(item => item.id === data.id))
  await page.reload()
  await page.locator('.empty-title').waitFor()
  const sync=async()=>{
    const response=page.waitForResponse(r=>r.url()===base+'/api/v1/dramas/import-acceptance')
    await page.getByRole('button',{name:'导入云端实测项目'}).click()
    return (await (await response).json()).data
  }
  const first=await sync()
  assert.ok(first.created>0 && first.images>0)
  await page.locator('.project-name',{hasText:'原文实测'}).first().waitFor()
  assert.equal((await sync()).created,0)
  await page.reload()
  const pilot=page.locator('.gallery-card',{hasText:'3D 漫剧'}).first()
  await pilot.click()
  await page.locator('.page-tabs .tab-btn').nth(1).click()
  const imgs=page.locator('.asset-card img, .character-asset-card img')
  await imgs.first().waitFor()
  await page.waitForFunction(()=>[...document.querySelectorAll('.asset-card img,.character-asset-card img')].filter(i=>i.naturalWidth>0).length===3)
  await imgs.evaluateAll(images=>Promise.all(images.map(i=>i.decode())))
  assert.equal(await imgs.count(),3)
  console.log('PASS: import and re-import',first)
  await checkStyleGallery(page,base)
  console.log('PASS: browser create → Hono → SQLite → rename → refresh → list → soft delete')
} catch (err) {
  console.error(page.url(), (await page.locator('body').innerText()).slice(0, 400))
  throw err
} finally {
  await browser.close()
}
