import { chromium } from 'playwright-core'
import { readFile, writeFile, copyFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve, extname } from 'node:path'
import assert from 'node:assert/strict'

const root = resolve('frontend/.output/public')
const html = await readFile(root + '/index.html', 'utf8')
assert.ok(html.includes('/huobao/_nuxt/'), 'Nuxt project base missing')
const preview = html.replace('<head>', `<head><script src="/huobao/pages-demo.js"></script>
<style>
#preview-note{position:fixed;bottom:0;left:0;right:0;text-align:center;background:#17233b;color:#fff;padding:9px;font:13px/1.5 system-ui;z-index:9999;pointer-events:none}
body .config-banner,body .topbar-nav,body .tour-help-btn{display:none!important}
body .content{padding-bottom:70px}
</style>`).replaceAll('href="/favicon.png','href="/huobao/favicon.png')
await copyFile('integration/pages-demo.js', root + '/pages-demo.js')
for (const file of ['index.html','404.html','200.html']) await writeFile(root + '/' + file, preview)
const types = { '.js':'text/javascript', '.css':'text/css', '.html':'text/html', '.json':'application/json', '.png':'image/png', '.svg':'image/svg+xml' }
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
const browser = await chromium.launch({ channel:'chrome' })
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror', e => console.error(e.message))
  const calls = []
  page.on('request', req => { if (req.url().includes('/api/')) calls.push(req.url()) })
  await page.goto('http://127.0.0.1:' + server.address().port + '/huobao/')
  await page.locator('#preview-note').waitFor()
  await page.locator('.project-name').waitFor()
  await page.locator('.head-actions .btn-primary').click()
  await page.locator('.create-dialog input[required]').fill('预览验证')
  await page.locator('.create-dialog button[type=submit]').click()
  await page.locator('h1.page-title', { hasText:'预览验证' }).waitFor()
  await page.reload()
  await page.locator('h1.page-title', { hasText:'预览验证' }).waitFor()
  assert.deepEqual(calls, [])
  console.log('PASS: Pages preview, isolated data and deep link reload')
} finally {
  await browser.close()
  server.close()
}
