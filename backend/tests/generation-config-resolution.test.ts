import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { Hono } from 'hono'
import { eq } from 'drizzle-orm'

// Isolated DB/storage + local mock provider; never touches the user's real data or network.
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-gen-config-'))
process.env.SQLITE_PATH = path.join(root, 'gen-config.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'
process.env.FFMPEG_BIN = '/usr/bin/false'
process.env.FFPROBE_BIN = '/usr/bin/false'
process.env.NO_PROXY = 'localhost,127.0.0.1,::1'

const { db, schema, closeDb } = await import('../src/db/index.ts')
const { resolveGenerationConfig, getActiveConfig, getActiveConfigId } = await import('../src/services/ai.ts')
const charactersRoutes = (await import('../src/routes/characters.ts')).default
const scenesRoutes = (await import('../src/routes/scenes.ts')).default
const propsRoutes = (await import('../src/routes/props.ts')).default
const tasksRoutes = (await import('../src/routes/tasks.ts')).default

const app = new Hono()
app.route('/characters', charactersRoutes)
app.route('/scenes', scenesRoutes)
app.route('/props', propsRoutes)
app.route('/tasks', tasksRoutes)

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(64)])
const hits: { method?: string; url?: string; model?: string }[] = []
let base = ''

const server = http.createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', chunk => chunks.push(Buffer.from(chunk)))
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf8')
    let model = ''
    try { model = JSON.parse(raw || '{}').model || '' } catch {}
    hits.push({ method: req.method, url: req.url, model })
    if (req.method === 'POST' && (req.url?.includes('/v1/images/generations') || req.url?.includes('/v1/images/edits'))) {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ data: [{ url: `${base}/files/mock.png` }] }))
      return
    }
    if (req.method === 'POST' && req.url?.includes('/v2/video_generation')) {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({
        task: { id: 'mock-video-task', status: 'succeeded', duration: 5, content: { url: `${base}/files/mock.mp4` } },
      }))
      return
    }
    if (req.url === '/files/mock.png') {
      res.setHeader('Content-Type', 'image/png')
      res.end(png)
      return
    }
    if (req.url === '/files/mock.mp4') {
      res.setHeader('Content-Type', 'video/mp4')
      res.end(mp4)
      return
    }
    res.writeHead(404).end()
  })
})
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
base = `http://127.0.0.1:${(server.address() as any).port}`

const ts = new Date().toISOString()
function insertConfig(values: Record<string, any>) {
  return db.insert(schema.aiServiceConfigs).values({
    name: 'test-config',
    apiKey: 'test-key',
    priority: 0,
    isActive: true,
    createdAt: ts,
    updatedAt: ts,
    ...values,
  }).returning().get()
}

const lockedImage = insertConfig({
  serviceType: 'image', provider: 'agnes', name: '旧锁定图片', baseUrl: `${base}/locked-img`,
  model: '["agnes-image-2.5-flash"]', settings: '{"protocol":"openai"}', priority: 2,
})
const activeImage = insertConfig({
  serviceType: 'image', provider: 'locmodel', name: '当前生效图片', baseUrl: `${base}/active-img`,
  model: '["sd-cpp-local"]', settings: '{"protocol":"openai"}', priority: 10,
})
const disabledHighImage = insertConfig({
  serviceType: 'image', provider: 'locmodel', name: '已停用高优先级', baseUrl: `${base}/disabled-img`,
  model: '["disabled-model"]', settings: '{"protocol":"openai"}', priority: 99, isActive: false,
})
const unsupportedImage = insertConfig({
  serviceType: 'image', provider: 'custom-bad', name: '协议不支持', baseUrl: `${base}/bad-img`,
  model: '["bad-model"]', settings: null, priority: 100,
})

const lockedVideo = insertConfig({
  serviceType: 'video', provider: 'minimax', name: '旧锁定视频', baseUrl: `${base}/locked-vid`,
  model: '["MiniMax-H3"]', priority: 2,
})
const activeVideo = insertConfig({
  serviceType: 'video', provider: 'minimax', name: '当前生效视频', baseUrl: `${base}/active-vid`,
  model: '["MiniMax-H3-Fire"]', priority: 10,
})
const aliyunVideo = insertConfig({
  serviceType: 'video', provider: 'aliyun', name: 'Wan 校验用', baseUrl: `${base}/aliyun-vid`,
  model: '["wan3.0-video"]', priority: 1,
})

const drama = db.insert(schema.dramas).values({ title: '配置解析测试', createdAt: ts, updatedAt: ts }).returning().get()
const episode = db.insert(schema.episodes).values({
  dramaId: drama.id,
  episodeNumber: 1,
  title: '第1集',
  imageConfigId: lockedImage.id,
  videoConfigId: lockedVideo.id,
  resolution: '720p',
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
const character = db.insert(schema.characters).values({
  dramaId: drama.id, name: '测试角色', finalPrompt: '测试角色三视图提示词', createdAt: ts, updatedAt: ts,
}).returning().get()
const batchCharacter = db.insert(schema.characters).values({
  dramaId: drama.id, name: '批量测试角色', finalPrompt: '批量测试角色三视图提示词', createdAt: ts, updatedAt: ts,
}).returning().get()
const styling = db.insert(schema.characterStylings).values({
  dramaId: drama.id, characterId: character.id, name: '测试造型', finalPrompt: '测试造型提示词', createdAt: ts, updatedAt: ts,
}).returning().get()
const scene = db.insert(schema.scenes).values({
  dramaId: drama.id, location: '测试场景', time: '夜', prompt: '测试场景描述', finalPrompt: '测试场景提示词', createdAt: ts, updatedAt: ts,
}).returning().get()
const prop = db.insert(schema.props).values({
  dramaId: drama.id, name: '测试道具', description: '测试道具描述', finalPrompt: '测试道具提示词', createdAt: ts, updatedAt: ts,
}).returning().get()
const storyboard = db.insert(schema.storyboards).values({
  episodeId: episode.id, storyboardNumber: 1, description: '测试分镜', duration: 5, createdAt: ts, updatedAt: ts,
}).returning().get()

const getTask = (id: number) => db.select().from(schema.sysTask).where(eq(schema.sysTask.id, id)).get()!
async function waitTask(id: number) {
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    const row = getTask(id)
    if (row.status === 'completed' || row.status === 'failed') return row
    await new Promise(r => setTimeout(r, 20))
  }
  assert.fail(`Task ${id} did not finish: ${JSON.stringify(getTask(id))}`)
}
async function postJson(pathname: string, body: any, expectedStatus = 200) {
  const resp = await app.request(pathname, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const text = await resp.text()
  assert.equal(resp.status, expectedStatus, text)
  return JSON.parse(text)
}
async function generateImageVia(pathname: string, body: any) {
  const json = await postJson(pathname, body)
  const row = await waitTask(json.data.image_generation_id)
  assert.equal(row.status, 'completed', row.errorMsg || 'image task failed')
  return row
}
async function generateTask(body: any) {
  const json = await postJson('/tasks', body, 201)
  const row = await waitTask(json.data.id)
  assert.equal(row.status, 'completed', row.errorMsg || 'task failed')
  return row
}

test('resolveGenerationConfig prefers explicit usable config and falls back to active highest priority', async () => {
  assert.equal((await getActiveConfig('image'))?.id, activeImage.id)
  assert.equal(await getActiveConfigId('image'), activeImage.id)
  assert.equal((await resolveGenerationConfig('image'))?.id, activeImage.id)
  assert.equal((await resolveGenerationConfig('image', lockedImage.id))?.id, lockedImage.id)
  assert.equal((await resolveGenerationConfig('image', disabledHighImage.id))?.id, activeImage.id)
  assert.equal((await resolveGenerationConfig('image', unsupportedImage.id))?.id, activeImage.id)
  assert.equal((await resolveGenerationConfig('image', activeVideo.id))?.id, activeImage.id)
  assert.equal((await resolveGenerationConfig('image', 999999))?.id, activeImage.id)
  assert.equal((await getActiveConfig('video'))?.id, activeVideo.id)
  assert.equal(await getActiveConfigId('video'), activeVideo.id)
})

test('image routes ignore the stale episode locked config when config_id is omitted', async () => {
  const charRow = await generateImageVia(`/characters/${character.id}/generate-image`, { episode_id: episode.id })
  assert.equal(charRow.configId, activeImage.id)
  assert.equal(charRow.configBaseUrl, `${base}/active-img`)
  assert.equal(charRow.provider, 'locmodel')
  assert.equal(charRow.model, 'sd-cpp-local')
  const charHit = [...hits].reverse().find(h => h.method === 'POST' && h.url?.includes('/v1/images/generations'))
  assert.equal(charHit?.url, '/active-img/v1/images/generations')
  assert.equal(charHit?.model, 'sd-cpp-local')

  const stylingRow = await generateImageVia(`/characters/${character.id}/stylings/${styling.id}/generate-image`, { episode_id: episode.id })
  assert.equal(stylingRow.configId, activeImage.id)
  assert.equal(stylingRow.model, 'sd-cpp-local')

  const sceneRow = await generateImageVia(`/scenes/${scene.id}/generate-image`, { episode_id: episode.id })
  assert.equal(sceneRow.configId, activeImage.id)
  assert.equal(sceneRow.model, 'sd-cpp-local')

  const propRow = await generateImageVia(`/props/${prop.id}/generate-image`, { episode_id: episode.id })
  assert.equal(propRow.configId, activeImage.id)
  assert.equal(propRow.model, 'sd-cpp-local')

  const taskRow = await generateTask({ type: 'image', prompt: 'test image', character_id: character.id })
  assert.equal(taskRow.configId, activeImage.id)
  assert.equal(taskRow.model, 'sd-cpp-local')

  const batchResp = await postJson('/characters/batch-generate-images', { character_ids: [batchCharacter.id], episode_id: episode.id, include_stylings: false })
  assert.equal(batchResp.data.count, 1)
  const batchRow = await waitTask(batchResp.data.ids[0])
  assert.equal(batchRow.configId, activeImage.id)
  assert.equal(batchRow.model, 'sd-cpp-local')
})

test('explicit config_id wins and invalid selections fall back to the active config', async () => {
  const explicitRow = await generateImageVia(`/characters/${character.id}/generate-image`, {
    episode_id: episode.id,
    config_id: lockedImage.id,
    model: 'agnes-image-2.5-flash',
  })
  assert.equal(explicitRow.configId, lockedImage.id)
  assert.equal(explicitRow.configBaseUrl, `${base}/locked-img`)
  assert.equal(explicitRow.provider, 'agnes')
  assert.equal(explicitRow.model, 'agnes-image-2.5-flash')
  const explicitHit = [...hits].reverse().find(h => h.method === 'POST' && h.url?.includes('/v1/images/generations'))
  assert.equal(explicitHit?.url, '/locked-img/v1/images/generations')
  assert.equal(explicitHit?.model, 'agnes-image-2.5-flash')

  const taskExplicit = await generateTask({ type: 'image', prompt: 'explicit task', character_id: character.id, config_id: lockedImage.id })
  assert.equal(taskExplicit.configId, lockedImage.id)
  assert.equal(taskExplicit.model, 'agnes-image-2.5-flash')

  for (const invalidConfigId of [disabledHighImage.id, unsupportedImage.id, activeVideo.id, 999999]) {
    const fallbackRow = await generateImageVia(`/characters/${character.id}/generate-image`, {
      episode_id: episode.id,
      config_id: invalidConfigId,
    })
    assert.equal(fallbackRow.configId, activeImage.id, `config_id=${invalidConfigId} should fall back to active image config`)
    assert.equal(fallbackRow.model, 'sd-cpp-local')
  }
})

test('changing config priority immediately changes the default without recreating the episode', async () => {
  try {
    db.update(schema.aiServiceConfigs).set({ priority: 1 }).where(eq(schema.aiServiceConfigs.id, activeImage.id)).run()
    db.update(schema.aiServiceConfigs).set({ priority: 20 }).where(eq(schema.aiServiceConfigs.id, lockedImage.id)).run()
    const row = await generateImageVia(`/characters/${character.id}/generate-image`, { episode_id: episode.id })
    assert.equal(row.configId, lockedImage.id)
    assert.equal(row.model, 'agnes-image-2.5-flash')
    assert.equal(episode.imageConfigId, lockedImage.id)
  } finally {
    db.update(schema.aiServiceConfigs).set({ priority: 10 }).where(eq(schema.aiServiceConfigs.id, activeImage.id)).run()
    db.update(schema.aiServiceConfigs).set({ priority: 2 }).where(eq(schema.aiServiceConfigs.id, lockedImage.id)).run()
  }
  const restored = await generateImageVia(`/characters/${character.id}/generate-image`, { episode_id: episode.id })
  assert.equal(restored.configId, activeImage.id)
})

test('video tasks use the active video config by default, honor explicit config_id, and validate with the effective config', async () => {
  const defaultRow = await generateTask({ type: 'video', storyboard_id: storyboard.id, prompt: 'test video', duration: 5 })
  assert.equal(defaultRow.configId, activeVideo.id)
  assert.equal(defaultRow.configBaseUrl, `${base}/active-vid`)
  assert.equal(defaultRow.provider, 'minimax')
  assert.equal(defaultRow.model, 'MiniMax-H3-Fire')
  const defaultHit = [...hits].reverse().find(h => h.method === 'POST' && h.url?.includes('/v2/video_generation'))
  assert.equal(defaultHit?.url, '/active-vid/v2/video_generation')
  assert.equal(defaultHit?.model, 'MiniMax-H3-Fire')

  const explicitRow = await generateTask({ type: 'video', storyboard_id: storyboard.id, prompt: 'explicit video', duration: 5, config_id: lockedVideo.id })
  assert.equal(explicitRow.configId, lockedVideo.id)
  assert.equal(explicitRow.configBaseUrl, `${base}/locked-vid`)
  assert.equal(explicitRow.model, 'MiniMax-H3')

  db.update(schema.aiServiceConfigs).set({ isActive: false }).where(eq(schema.aiServiceConfigs.id, lockedVideo.id)).run()
  try {
    const fallbackRow = await generateTask({ type: 'video', storyboard_id: storyboard.id, prompt: 'fallback video', duration: 5, config_id: lockedVideo.id })
    assert.equal(fallbackRow.configId, activeVideo.id)
    assert.equal(fallbackRow.model, 'MiniMax-H3-Fire')
  } finally {
    db.update(schema.aiServiceConfigs).set({ isActive: true }).where(eq(schema.aiServiceConfigs.id, lockedVideo.id)).run()
  }

  // 显式选中的 Wan 配置必须参与视频入参校验（尾帧必须与首帧同时传入）
  const invalidWan = await postJson('/tasks', {
    type: 'video',
    prompt: 'wan validation',
    last_frame_url: 'https://cdn.example/last.png',
    config_id: aliyunVideo.id,
  }, 400)
  assert.match(invalidWan.message || '', /尾帧必须与首帧同时传入/)
})

test.after(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()))
  closeDb()
  await fs.rm(root, { recursive: true, force: true })
})
