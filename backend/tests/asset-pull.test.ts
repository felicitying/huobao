import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { eq } from 'drizzle-orm'

// Isolated DB/storage; never read or modify user tasks/configurations.
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-asset-pull-'))
process.env.SQLITE_PATH = path.join(root, 'pull.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'
process.env.FFMPEG_BIN = '/usr/bin/false'
process.env.FFPROBE_BIN = '/usr/bin/false'

const { db, schema, closeDb } = await import('../src/db/index.ts')
const { thumbPathFor } = await import('../src/utils/storage.ts')
const { pullAssetImage, AssetPullError } = await import('../src/services/asset-pull.ts')
const { default: charactersRoute } = await import('../src/routes/characters.ts')
const { default: scenesRoute } = await import('../src/routes/scenes.ts')
const { default: propsRoute } = await import('../src/routes/props.ts')

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

const hits: Record<string, number> = {}
const bump = (key: string) => { hits[key] = (hits[key] || 0) + 1 }

const server = http.createServer((req, res) => {
  const url = req.url || ''
  if (url === '/img-direct.png' || url === '/img-fallback.png' || url === '/img-hxy.png' || url === '/img-prop.png') {
    bump(url)
    res.writeHead(200, { 'Content-Type': 'image/png' })
    res.end(png)
    return
  }
  if (url === '/missing.png') {
    bump(url)
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('gone')
    return
  }
  const openaiPoll = url.match(/^\/v1\/images\/task\/([^/?]+)$/)
  if (openaiPoll) {
    const taskId = decodeURIComponent(openaiPoll[1])
    bump(`openai:${taskId}`)
    res.setHeader('Content-Type', 'application/json')
    if (taskId === 'ok') {
      res.end(JSON.stringify({ status: 'completed', image_url: `${base}/img-fallback.png` }))
      return
    }
    if (taskId === 'processing') {
      res.end(JSON.stringify({ status: 'processing' }))
      return
    }
    if (taskId === 'failed') {
      res.end(JSON.stringify({ status: 'failed', error: { message: '内容审核未通过' } }))
      return
    }
    if (taskId === 'nourl') {
      res.end(JSON.stringify({ status: 'completed' }))
      return
    }
    res.writeHead(404).end(JSON.stringify({ error: 'not found' }))
    return
  }
  const hxyPoll = url.match(/^\/api\/v1\/tasks\/([^/?]+)$/)
  if (hxyPoll) {
    const taskId = decodeURIComponent(hxyPoll[1])
    bump(`hxy:${taskId}`)
    res.setHeader('Content-Type', 'application/json')
    if (taskId === 'hxy-ok') {
      res.end(JSON.stringify({ code: 200, message: 'success', data: { task_id: taskId, status: 1, status_name: '成功', result: JSON.stringify([`${base}/img-hxy.png`]) } }))
      return
    }
    if (taskId === 'hxy-nourl') {
      res.end(JSON.stringify({ code: 200, message: 'success', data: { task_id: taskId, status: 1, status_name: '成功' } }))
      return
    }
    if (taskId === 'hxy-processing') {
      res.end(JSON.stringify({ code: 200, message: 'success', data: { task_id: taskId, status: 3, status_name: '处理中' } }))
      return
    }
    if (taskId === 'hxy-failed') {
      res.end(JSON.stringify({ code: 200, message: 'success', data: { task_id: taskId, status: 2, status_name: '失败', fail_reason: '提示词违规' } }))
      return
    }
    res.writeHead(404).end(JSON.stringify({ code: 404, message: 'not found' }))
    return
  }
  res.writeHead(404).end('not found')
})
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${(server.address() as any).port}`

const ts = new Date().toISOString()
const openaiConfig = db.insert(schema.aiServiceConfigs).values({
  serviceType: 'image', provider: 'openai', name: 'test-openai', baseUrl: base,
  apiKey: 'test-secret', model: '["gpt-image-2"]', priority: 10, createdAt: ts, updatedAt: ts,
}).returning().get()
const hxyConfig = db.insert(schema.aiServiceConfigs).values({
  serviceType: 'image', provider: 'hxyyds', name: 'test-hxy', baseUrl: base,
  apiKey: 'test-secret', model: '["hxy-image"]', priority: 1, createdAt: ts, updatedAt: ts,
}).returning().get()

function newCharacter(name: string) {
  return db.insert(schema.characters).values({ dramaId: 1, name, createdAt: ts, updatedAt: ts }).returning().get()
}
function newScene(location: string) {
  return db.insert(schema.scenes).values({ dramaId: 1, location, time: '日', prompt: '测试场景', createdAt: ts, updatedAt: ts }).returning().get()
}
function newProp(name: string) {
  return db.insert(schema.props).values({ dramaId: 1, name, createdAt: ts, updatedAt: ts }).returning().get()
}
function insertTask(values: Record<string, any>) {
  return db.insert(schema.sysTask).values({
    type: 'image', provider: 'openai', configBaseUrl: base, status: 'failed', stage: 'polling',
    errorCode: 'delivery_failed', errorMsg: '图片下载到本地失败：Download failed: HTTP 404',
    createdAt: ts, updatedAt: ts, ...values,
  }).returning().get()
}
const taskRow = (id: number) => db.select().from(schema.sysTask).where(eq(schema.sysTask.id, id)).get()!

async function postPull(route: any, id: number) {
  const resp = await route.request(`/${id}/pull-image`, { method: 'POST' })
  return { status: resp.status, body: await resp.json() as any }
}

test('no image task returns 400 with clear Chinese reason; missing asset is rejected', async () => {
  const char = newCharacter('无任务角色')
  const { status, body } = await postPull(charactersRoute, char.id)
  assert.equal(status, 400)
  assert.equal(body.message, '没有可拉取的生成记录')

  const missing = await postPull(charactersRoute, 999999)
  assert.equal(missing.status, 400)
  assert.equal(missing.body.message, '角色不存在')

  const scene = newScene('无任务场景')
  const sceneResp = await postPull(scenesRoute, scene.id)
  assert.equal(sceneResp.status, 400)
  assert.equal(sceneResp.body.message, '没有可拉取的生成记录')

  const prop = newProp('无任务道具')
  const propResp = await postPull(propsRoute, prop.id)
  assert.equal(propResp.status, 400)
  assert.equal(propResp.body.message, '没有可拉取的生成记录')
})

test('pulls directly from task.result_url, writes back character, task and thumbnail without calling provider', async () => {
  const char = newCharacter('直下角色')
  const task = insertTask({
    characterId: char.id, configId: openaiConfig.id, taskId: 'direct-task',
    resultUrl: `${base}/img-direct.png`, localPath: null,
  })
  const { status, body } = await postPull(charactersRoute, char.id)
  assert.equal(status, 200)
  assert.equal(body.code, 200)
  const localPath: string = body.data.local_path
  assert.match(localPath, /^static\/images\/[^/]+\.png$/)
  assert.equal(body.data.image_url, localPath)
  assert.equal(body.data.task_id, task.id)

  // 本地文件与缩略图落盘
  const abs = path.join(root, localPath)
  await fs.access(abs)
  await fs.access(path.join(root, thumbPathFor(localPath)))

  // 资产回写
  const saved = db.select().from(schema.characters).where(eq(schema.characters.id, char.id)).get()!
  assert.equal(saved.imageUrl, localPath)
  assert.equal(saved.localPath, localPath)

  // 任务回写
  const updated = taskRow(task.id)
  assert.equal(updated.status, 'completed')
  assert.equal(updated.stage, 'completed')
  assert.equal(updated.resultUrl, `${base}/img-direct.png`)
  assert.equal(updated.localPath, localPath)
  assert.equal(updated.errorMsg, null)
  assert.equal(updated.errorCode, null)
  assert.ok(updated.completedAt)

  // 只下载，不查询上游任务
  assert.equal(hits['openai:direct-task'] || 0, 0)
})

test('falls back to provider poll when result_url is missing or download fails', async () => {
  const charMissing = newCharacter('缺地址角色')
  const taskMissing = insertTask({
    characterId: charMissing.id, configId: openaiConfig.id, taskId: 'ok', resultUrl: null, localPath: null,
  })
  const first = await postPull(charactersRoute, charMissing.id)
  assert.equal(first.status, 200)
  assert.match(first.body.data.local_path, /^static\/images\/[^/]+\.png$/)
  const savedMissing = db.select().from(schema.characters).where(eq(schema.characters.id, charMissing.id)).get()!
  assert.equal(savedMissing.imageUrl, first.body.data.local_path)
  const updatedMissing = taskRow(taskMissing.id)
  assert.equal(updatedMissing.status, 'completed')
  assert.equal(updatedMissing.resultUrl, `${base}/img-fallback.png`)
  assert.ok(hits['openai:ok'] >= 1)

  const charExpired = newCharacter('链接过期角色')
  const taskExpired = insertTask({
    characterId: charExpired.id, configId: openaiConfig.id, taskId: 'ok', resultUrl: `${base}/missing.png`, localPath: null,
  })
  const second = await postPull(charactersRoute, charExpired.id)
  assert.equal(second.status, 200)
  const savedExpired = db.select().from(schema.characters).where(eq(schema.characters.id, charExpired.id)).get()!
  assert.equal(savedExpired.imageUrl, second.body.data.local_path)
  const updatedExpired = taskRow(taskExpired.id)
  assert.equal(updatedExpired.resultUrl, `${base}/img-fallback.png`)
  assert.equal(updatedExpired.status, 'completed')
  assert.equal(updatedExpired.errorMsg, null)
})

test('reports processing while upstream task is still running', async () => {
  const char = newCharacter('处理中角色')
  const task = insertTask({
    characterId: char.id, configId: openaiConfig.id, taskId: 'processing', resultUrl: null, localPath: null,
    status: 'processing', stage: 'polling', errorCode: null, errorMsg: null,
  })
  const { status, body } = await postPull(charactersRoute, char.id)
  assert.equal(status, 400)
  assert.equal(body.message, '任务还在处理中，请稍后再试')
  const saved = db.select().from(schema.characters).where(eq(schema.characters.id, char.id)).get()!
  assert.equal(saved.imageUrl, null)
  const after = taskRow(task.id)
  assert.equal(after.status, 'processing')
  assert.equal(after.localPath, null)
})

test('reports upstream failure reason and keeps task unchanged', async () => {
  const char = newCharacter('失败角色')
  const task = insertTask({
    characterId: char.id, configId: openaiConfig.id, taskId: 'failed', resultUrl: null, localPath: null,
  })
  const { status, body } = await postPull(charactersRoute, char.id)
  assert.equal(status, 400)
  assert.match(body.message, /^上游生成失败：内容审核未通过/)
  const saved = db.select().from(schema.characters).where(eq(schema.characters.id, char.id)).get()!
  assert.equal(saved.imageUrl, null)
  assert.equal(taskRow(task.id).status, 'failed')
})

test('completed upstream task without image URL returns explicit error', async () => {
  const char = newCharacter('无图角色')
  insertTask({ characterId: char.id, configId: openaiConfig.id, taskId: 'nourl', resultUrl: null, localPath: null })
  const { status, body } = await postPull(charactersRoute, char.id)
  assert.equal(status, 400)
  assert.equal(body.message, '上游任务已完成但未返回图片地址')
})

test('hxyyds JSON string result is parsed; success without URL and failure get clear errors', async () => {
  const scene = newScene('hxy场景')
  const task = insertTask({
    sceneId: scene.id, provider: 'hxyyds', configId: hxyConfig.id, taskId: 'hxy-ok', resultUrl: null, localPath: null,
  })
  const { status, body } = await postPull(scenesRoute, scene.id)
  assert.equal(status, 200)
  const savedScene = db.select().from(schema.scenes).where(eq(schema.scenes.id, scene.id)).get()!
  assert.equal(savedScene.imageUrl, body.data.local_path)
  assert.equal(savedScene.localPath, body.data.local_path)
  assert.equal(savedScene.status, 'completed')
  const updated = taskRow(task.id)
  assert.equal(updated.status, 'completed')
  assert.equal(updated.resultUrl, `${base}/img-hxy.png`)

  const sceneNoUrl = newScene('hxy无图场景')
  insertTask({ sceneId: sceneNoUrl.id, provider: 'hxyyds', configId: hxyConfig.id, taskId: 'hxy-nourl', resultUrl: null, localPath: null })
  const noUrlResp = await postPull(scenesRoute, sceneNoUrl.id)
  assert.equal(noUrlResp.status, 400)
  assert.match(noUrlResp.body.message, /未返回图片地址/)

  const sceneProcessing = newScene('hxy处理中场景')
  insertTask({ sceneId: sceneProcessing.id, provider: 'hxyyds', configId: hxyConfig.id, taskId: 'hxy-processing', resultUrl: null, localPath: null })
  const processingResp = await postPull(scenesRoute, sceneProcessing.id)
  assert.equal(processingResp.status, 400)
  assert.equal(processingResp.body.message, '任务还在处理中，请稍后再试')

  const sceneFailed = newScene('hxy失败场景')
  insertTask({ sceneId: sceneFailed.id, provider: 'hxyyds', configId: hxyConfig.id, taskId: 'hxy-failed', resultUrl: null, localPath: null })
  const failedResp = await postPull(scenesRoute, sceneFailed.id)
  assert.equal(failedResp.status, 400)
  assert.match(failedResp.body.message, /^上游生成失败：提示词违规/)
})

test('prop pull writes back prop image', async () => {
  const prop = newProp('拉取道具')
  const task = insertTask({
    propId: prop.id, configId: openaiConfig.id, taskId: 'prop-direct',
    resultUrl: `${base}/img-prop.png`, localPath: null,
  })
  const { status, body } = await postPull(propsRoute, prop.id)
  assert.equal(status, 200)
  const saved = db.select().from(schema.props).where(eq(schema.props.id, prop.id)).get()!
  assert.equal(saved.imageUrl, body.data.local_path)
  assert.equal(saved.localPath, body.data.local_path)
  assert.equal(taskRow(task.id).status, 'completed')
})

test('character pull ignores newer styling tasks and picks latest main portrait task', async () => {
  const char = newCharacter('带造型角色')
  const mainTask = insertTask({
    characterId: char.id, configId: openaiConfig.id, taskId: 'main-old',
    resultUrl: `${base}/img-direct.png`, localPath: null,
  })
  const styling = db.insert(schema.characterStylings).values({
    dramaId: 1, characterId: char.id, name: '造型一', createdAt: ts, updatedAt: ts,
  }).returning().get()
  const stylingTask = insertTask({
    characterId: char.id, stylingId: styling.id, configId: openaiConfig.id, taskId: 'styling-new',
    resultUrl: `${base}/missing.png`, localPath: null,
  })
  const { status, body } = await postPull(charactersRoute, char.id)
  assert.equal(status, 200)
  assert.equal(body.data.task_id, mainTask.id)
  const saved = db.select().from(schema.characters).where(eq(schema.characters.id, char.id)).get()!
  assert.equal(saved.imageUrl, body.data.local_path)
  assert.equal(taskRow(stylingTask.id).status, 'failed')
})

test('reuses existing local file when present (e.g. after clearing asset image only)', async () => {
  const localRel = 'static/images/existing-local.png'
  const abs = path.join(root, localRel)
  fsSync.mkdirSync(path.dirname(abs), { recursive: true })
  fsSync.writeFileSync(abs, png)

  const char = newCharacter('本地还在角色')
  const task = insertTask({
    characterId: char.id, configId: openaiConfig.id, taskId: 'unused', resultUrl: `${base}/missing.png`, localPath: localRel,
    status: 'completed', stage: 'completed', errorCode: null, errorMsg: null,
  })
  const missingHitsBefore = hits['/missing.png'] || 0
  const result = await pullAssetImage('character', char.id)
  assert.equal(result.local_path, localRel)
  assert.equal(result.image_url, localRel)
  const saved = db.select().from(schema.characters).where(eq(schema.characters.id, char.id)).get()!
  assert.equal(saved.imageUrl, localRel)
  assert.equal(taskRow(task.id).status, 'completed')
  assert.equal(hits['/missing.png'] || 0, missingHitsBefore)
})

test('service rejects invalid ids and missing assets with AssetPullError', async () => {
  await assert.rejects(() => pullAssetImage('character', 0), (err: any) => err instanceof AssetPullError && err.message === '资产编号无效')
  await assert.rejects(() => pullAssetImage('scene', 123456), (err: any) => err instanceof AssetPullError && err.message === '场景不存在')
})

test.after(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()))
  await closeDb()
  await fs.rm(root, { recursive: true, force: true })
})
