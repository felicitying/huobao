import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { eq } from 'drizzle-orm'

// 隔离的临时数据库与存储目录：不读写用户真实数据
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-asset-library-'))
process.env.SQLITE_PATH = path.join(root, 'assets.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'
process.env.FFMPEG_BIN = '/usr/bin/false'
process.env.FFPROBE_BIN = '/usr/bin/false'

const { db, schema, closeDb } = await import('../src/db/index.ts')
const {
  downloadFile,
  saveBase64Image,
  generateImageThumb,
} = await import('../src/utils/storage.ts')
const {
  listAssets,
  getAsset,
  deleteAsset,
  collectLocalAssets,
  isDeletableAssetPath,
  AssetDeleteError,
} = await import('../src/services/asset-library.ts')
const { default: assetsRoute } = await import('../src/routes/assets.ts')

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

function writeStatic(rel: string, content: Buffer | string = png) {
  const abs = path.join(root, rel)
  fsSync.mkdirSync(path.dirname(abs), { recursive: true })
  fsSync.writeFileSync(abs, content)
  return abs
}

const server = http.createServer((req, res) => {
  const url = req.url || ''
  if (req.method === 'POST' && ['/v1/images/generations','/v1/images/edits'].includes(url)) {
    const chunks: Buffer[] = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', async () => {
      const body = Buffer.concat(chunks)
      const prompt = url.endsWith('/edits')
        ? String((await new Response(body, { headers: { 'content-type': req.headers['content-type']! } }).formData()).get('prompt'))
        : JSON.parse(body.toString()).prompt
      const imagePath = prompt.includes('broken') ? '/broken.png' : '/flaky-image.png'
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data: [{ url: `${base}${imagePath}` }] }))
    })
    return
  }
  if (url === '/broken.png') {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('gone')
    return
  }
  if (url === '/flaky-image.png') {
    flakyImageHits += 1
    if (flakyImageHits < 3) {
      res.writeHead(502, { 'Content-Type': 'text/plain' }).end('bad gateway')
      return
    }
    res.writeHead(200, { 'Content-Type': 'image/png' }).end(png)
    return
  }
  if (url === '/flaky.png') {
    flakyHits += 1
    if (flakyHits < 3) {
      res.writeHead(500, { 'Content-Type': 'text/plain' }).end('upstream error')
      return
    }
    res.writeHead(200, { 'Content-Type': 'image/png' }).end(png)
    return
  }
  if (url === '/noext') {
    res.writeHead(200, { 'Content-Type': 'image/png' }).end(png)
    return
  }
  if (url === '/missing.png') {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found')
    return
  }
  if (url === '/slow.png') {
    const timer = setTimeout(() => {
      try { res.writeHead(200, { 'Content-Type': 'image/png' }).end(png) } catch {}
    }, 400)
    res.on('close', () => clearTimeout(timer))
    return
  }
  res.writeHead(404).end()
})
let flakyHits = 0
let flakyImageHits = 0
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${(server.address() as any).port}`

test('downloadFile retries transient failures, infers extension from magic bytes and reports clear errors', async () => {
  const local = await downloadFile(`${base}/flaky.png`, 'download-tests', { attempts: 3, retryDelayMs: 5, timeoutMs: 2000 })
  assert.match(local, /^static\/download-tests\/[0-9a-f-]+\.png$/)
  assert.equal(flakyHits, 3)
  assert.deepEqual(fsSync.readFileSync(path.join(root, local)), png)
  assert.ok(await generateImageThumb(local))
  assert.ok(fsSync.existsSync(path.join(root, local.replace(/\.png$/, '_thumb.webp'))))

  // URL 无扩展名时按文件魔数落为 .png
  const noext = await downloadFile(`${base}/noext`, 'download-tests', { attempts: 1, timeoutMs: 2000 })
  assert.match(noext, /\.png$/)

  // 4xx 不重试，错误信息明确
  await assert.rejects(
    () => downloadFile(`${base}/missing.png`, 'download-tests', { attempts: 3, retryDelayMs: 5, timeoutMs: 2000 }),
    /Download failed: HTTP 404/,
  )

  // 超时重试后报超时错误
  await assert.rejects(
    () => downloadFile(`${base}/slow.png`, 'download-tests', { attempts: 2, retryDelayMs: 5, timeoutMs: 60 }),
    /Download failed: timeout after 60ms \(after 2 attempts\)/,
  )

  // base64 落盘：支持 data URL 前缀、空数据明确报错
  const b64 = await saveBase64Image(`data:image/png;base64,${png.toString('base64')}`, 'image/png', 'download-tests')
  assert.match(b64, /^static\/download-tests\/[0-9a-f-]+\.png$/)
  assert.deepEqual(fsSync.readFileSync(path.join(root, b64)), png)
  await assert.rejects(() => saveBase64Image('', 'image/png', 'download-tests'), /empty image data/)
})

test('asset library aggregates local images/videos, dedupes by file and marks missing files', async () => {
  const ts = '2026-01-01T00:00:00.000Z'
  const drama = db.insert(schema.dramas).values({ title: '测试剧', createdAt: ts, updatedAt: ts }).returning().get()
  const episode = db.insert(schema.episodes).values({ dramaId: drama.id, episodeNumber: 1, title: '第一集', createdAt: ts, updatedAt: ts }).returning().get()
  const character = db.insert(schema.characters).values({ dramaId: drama.id, name: '顾婉儿', createdAt: ts, updatedAt: ts }).returning().get()
  const styling = db.insert(schema.characterStylings).values({ dramaId: drama.id, characterId: character.id, name: '雨湿素衣', createdAt: ts, updatedAt: ts }).returning().get()
  const scene = db.insert(schema.scenes).values({ dramaId: drama.id, location: '周家院门外', time: '夜晚', prompt: 'p', createdAt: ts, updatedAt: ts }).returning().get()
  const prop = db.insert(schema.props).values({ dramaId: drama.id, name: '婚配文书', createdAt: ts, updatedAt: ts }).returning().get()
  const storyboard = db.insert(schema.storyboards).values({ episodeId: episode.id, storyboardNumber: 1, createdAt: ts, updatedAt: ts }).returning().get()

  writeStatic('static/images/char-a.png')
  writeStatic('static/images/char-a_thumb.webp', 'thumb')
  writeStatic('static/images/styling.png')
  writeStatic('static/images/story-first.png')
  writeStatic('static/videos/task-101.mp4', 'fake-mp4')
  writeStatic('static/videos/task-101_poster.jpg', 'poster')
  writeStatic('static/merged/ep1.mp4', 'fake-merged')
  writeStatic('static/merged/ep1_poster.jpg', 'poster')
  writeStatic('static/uploads/up-ref.png')
  writeStatic('static/uploads/up-ref_thumb.webp', 'thumb')
  writeStatic('static/images/orphan.png')

  const taskImage = db.insert(schema.sysTask).values({
    type: 'image', dramaId: drama.id, characterId: character.id,
    provider: 'test-provider', model: 'test-image-model',
    resultUrl: 'https://remote.example/char.png', localPath: 'static/images/char-a.png',
    status: 'completed', createdAt: ts, updatedAt: ts, completedAt: '2026-01-02T03:04:05.000Z',
  }).returning().get()
  db.update(schema.characters).set({ imageUrl: 'static/images/char-a.png', localPath: 'static/images/char-a.png' })
    .where(eq(schema.characters.id, character.id)).run()

  db.insert(schema.sysTask).values({
    type: 'image', dramaId: drama.id, stylingId: styling.id, provider: 'p', model: 'm',
    localPath: 'static/images/styling.png', status: 'completed', createdAt: ts, updatedAt: ts, completedAt: ts,
  }).run()
  db.update(schema.characterStylings).set({ imageUrl: 'static/images/styling.png', localPath: 'static/images/styling.png' })
    .where(eq(schema.characterStylings.id, styling.id)).run()

  db.update(schema.scenes).set({ imageUrl: 'static/images/missing.png' })
    .where(eq(schema.scenes.id, scene.id)).run()
  db.update(schema.props).set({ imageUrl: 'static/uploads/up-ref.png' })
    .where(eq(schema.props.id, prop.id)).run()

  const taskVideo = db.insert(schema.sysTask).values({
    type: 'video', dramaId: drama.id, storyboardId: storyboard.id,
    provider: 'test-video-provider', model: 'test-video-model',
    resultUrl: 'https://remote.example/v.mp4', localPath: 'static/videos/task-101.mp4',
    status: 'completed', createdAt: ts, updatedAt: ts, completedAt: '2026-01-03T00:00:00.000Z',
  }).returning().get()
  db.insert(schema.sysTask).values({
    type: 'image', dramaId: drama.id, storyboardId: storyboard.id, provider: 'p2', model: 'frame-model',
    params: JSON.stringify({ frameType: 'first_frame' }), localPath: 'static/images/story-first.png',
    status: 'completed', createdAt: ts, updatedAt: ts, completedAt: '2026-01-02T00:00:00.000Z',
  }).run()
  db.update(schema.storyboards).set({ firstFrameImage: 'static/images/story-first.png', videoUrl: 'static/videos/task-101.mp4' })
    .where(eq(schema.storyboards.id, storyboard.id)).run()

  db.insert(schema.videoMerges).values({
    episodeId: episode.id, dramaId: drama.id, title: 'Merge', provider: 'ffmpeg', model: 'ffmpeg-normalize',
    status: 'completed', mergedUrl: 'static/merged/ep1.mp4', createdAt: ts, completedAt: '2026-01-04T00:00:00.000Z',
  }).run()
  db.update(schema.episodes).set({ videoUrl: 'static/merged/ep1.mp4' })
    .where(eq(schema.episodes.id, episode.id)).run()

  const all = await collectLocalAssets()
  const byPath = new Map(all.map(i => [i.local_path, i]))
  assert.equal(byPath.size, all.length, 'same local file must be deduped')

  // 派生文件（缩略图/海报帧）不单独成条
  assert.ok(!all.some(i => /_thumb\.webp$|_poster\.jpg$/.test(i.local_path)))

  const charAsset = byPath.get('static/images/char-a.png')!
  assert.equal(charAsset.source_type, 'character')
  assert.equal(charAsset.name, '角色 · 顾婉儿')
  assert.equal(charAsset.bound, true)
  assert.equal(charAsset.type, 'image')
  assert.equal(charAsset.drama_title, '测试剧')
  assert.equal(charAsset.thumb_url, '/static/images/char-a_thumb.webp')
  assert.equal(charAsset.url, '/static/images/char-a.png')
  assert.equal(charAsset.exists, true)
  assert.equal(charAsset.missing, false)
  assert.equal(charAsset.file_size, png.length)
  assert.equal(charAsset.model, 'test-image-model')
  assert.equal(charAsset.provider, 'test-provider')
  assert.equal(charAsset.task_id, taskImage.id)
  assert.equal(charAsset.created_at, '2026-01-02T03:04:05.000Z')

  const stylingAsset = byPath.get('static/images/styling.png')!
  assert.equal(stylingAsset.source_type, 'character_styling')
  assert.match(stylingAsset.name, /造型 · 顾婉儿 · 雨湿素衣/)

  const missingAsset = byPath.get('static/images/missing.png')!
  assert.equal(missingAsset.source_type, 'scene')
  assert.equal(missingAsset.name, '场景 · 周家院门外')
  assert.equal(missingAsset.missing, true)
  assert.equal(missingAsset.exists, false)
  assert.equal(missingAsset.file_size, null)
  assert.equal(missingAsset.thumb_url, null)

  const propAsset = byPath.get('static/uploads/up-ref.png')!
  assert.equal(propAsset.source_type, 'prop')
  assert.equal(propAsset.bound, true)
  assert.equal(propAsset.thumb_url, '/static/uploads/up-ref_thumb.webp')

  const storyFrame = byPath.get('static/images/story-first.png')!
  assert.equal(storyFrame.source_type, 'storyboard_image')
  assert.equal(storyFrame.name, '分镜 01 · 首帧')
  assert.equal(storyFrame.frame_type, 'first_frame')
  assert.equal(storyFrame.episode_number, 1)
  assert.equal(storyFrame.model, 'frame-model')

  const storyVideo = byPath.get('static/videos/task-101.mp4')!
  assert.equal(storyVideo.type, 'video')
  assert.equal(storyVideo.source_type, 'storyboard_video')
  assert.equal(storyVideo.name, '分镜 01 · 视频')
  assert.equal(storyVideo.poster_url, '/static/videos/task-101_poster.jpg')
  assert.equal(storyVideo.thumb_url, '/static/videos/task-101_poster.jpg')
  assert.equal(storyVideo.model, 'test-video-model')
  assert.equal(storyVideo.task_id, taskVideo.id)

  const merged = byPath.get('static/merged/ep1.mp4')!
  assert.equal(merged.type, 'video')
  assert.equal(merged.source_type, 'episode_video')
  assert.equal(merged.name, '成片 · 第 1 集')
  assert.equal(merged.model, 'ffmpeg-normalize')
  assert.equal(merged.provider, 'ffmpeg')
  assert.equal(merged.poster_url, '/static/merged/ep1_poster.jpg')

  const orphan = byPath.get('static/images/orphan.png')!
  assert.equal(orphan.source_type, 'other')
  assert.equal(orphan.bound, false)
  assert.equal(orphan.exists, true)

  // 过滤与汇总
  const videos = await listAssets({ type: 'video' })
  assert.equal(videos.total, 2)
  assert.ok(videos.items.every(i => i.type === 'video'))
  assert.equal(videos.summary.images, 0)
  assert.equal(videos.summary.videos, 2)

  const byDrama = await listAssets({ dramaId: drama.id })
  assert.equal(byDrama.total, all.length - 1) // orphan 无剧归属
  assert.ok(byDrama.facets.dramas.some(d => d.id === drama.id && d.title === '测试剧'))
  assert.ok(byDrama.facets.episodes.some(e => e.id === episode.id && e.episode_number === 1))

  const byEpisode = await listAssets({ episodeId: episode.id })
  assert.deepEqual(byEpisode.items.map(i => i.local_path).sort(), [
    'static/images/story-first.png',
    'static/merged/ep1.mp4',
    'static/videos/task-101.mp4',
  ])

  const bySource = await listAssets({ sourceType: 'storyboard_image' })
  assert.equal(bySource.total, 1)
  assert.equal(bySource.items[0].local_path, 'static/images/story-first.png')

  const withoutMissing = await listAssets({ includeMissing: false })
  assert.equal(withoutMissing.total, all.length - 1)
  assert.ok(withoutMissing.items.every(i => !i.missing))

  const searched = await listAssets({ q: '顾婉儿' })
  assert.ok(searched.items.some(i => i.local_path === 'static/images/char-a.png'))

  const single = await getAsset(charAsset.id)
  assert.equal(single?.local_path, 'static/images/char-a.png')
  assert.equal(await getAsset('no-such-id'), null)
})

test('asset deletion removes files and companions, clears references, and guards unsafe or in-use deletes', async () => {
  assert.equal(isDeletableAssetPath('static/images/a.png'), true)
  assert.equal(isDeletableAssetPath('static/videos/a.mp4'), true)
  assert.equal(isDeletableAssetPath('static/merged/a.mp4'), true)
  assert.equal(isDeletableAssetPath('static/uploads/a.png'), true)
  assert.equal(isDeletableAssetPath('static/temp/a.png'), false)
  assert.equal(isDeletableAssetPath('static/images/../secret.png'), false)
  assert.equal(isDeletableAssetPath('/static/images/a.png'), false)
  assert.equal(isDeletableAssetPath('static/images/sub/../../a.png'), false)

  const all = await collectLocalAssets()
  const charAsset = all.find(i => i.local_path === 'static/images/char-a.png')!
  const res = await deleteAsset(charAsset.id)
  assert.equal(res.file_deleted, true)
  assert.equal(res.local_path, 'static/images/char-a.png')
  assert.ok(res.companions_deleted.includes('static/images/char-a_thumb.webp'))
  assert.ok(res.freed_bytes > 0)
  assert.ok(res.cleared_references.some(r => r.table === 'characters' && r.field === 'image_url'))
  assert.ok(res.cleared_references.some(r => r.table === 'characters' && r.field === 'local_path'))
  assert.ok(res.cleared_references.some(r => r.table === 'sys_task' && r.field === 'local_path'))
  assert.equal(fsSync.existsSync(path.join(root, 'static/images/char-a.png')), false)
  assert.equal(fsSync.existsSync(path.join(root, 'static/images/char-a_thumb.webp')), false)

  const chars = await db.select().from(schema.characters)
  assert.equal(chars[0].imageUrl, null)
  assert.equal(chars[0].localPath, null)
  const tasks = await db.select().from(schema.sysTask)
  assert.ok(tasks.every(t => t.localPath !== 'static/images/char-a.png'))
  // 其它资产文件不受影响
  assert.equal(fsSync.existsSync(path.join(root, 'static/images/orphan.png')), true)
  // 删除后列表不再包含该文件
  const after = await collectLocalAssets()
  assert.ok(!after.some(i => i.local_path === 'static/images/char-a.png'))

  // 缺失文件：清理引用但文件删除标记为 false
  const missing = after.find(i => i.local_path === 'static/images/missing.png')!
  const missingRes = await deleteAsset(missing.id)
  assert.equal(missingRes.file_deleted, false)
  assert.ok(missingRes.cleared_references.some(r => r.table === 'scenes' && r.field === 'image_url'))
  assert.equal((await db.select().from(schema.scenes))[0].imageUrl, null)

  // 正在生成任务占用的文件禁止删除
  const ts = new Date().toISOString()
  const busyTask = db.insert(schema.sysTask).values({
    type: 'video', provider: 'p', model: 'm', localPath: 'static/merged/ep1.mp4',
    status: 'processing', createdAt: ts, updatedAt: ts,
  }).returning().get()
  const merged = (await collectLocalAssets()).find(i => i.local_path === 'static/merged/ep1.mp4')!
  await assert.rejects(
    () => deleteAsset(merged.id),
    (err: any) => err instanceof AssetDeleteError && err.code === 'in_use',
  )
  db.update(schema.sysTask).set({ status: 'failed' }).where(eq(schema.sysTask.id, busyTask.id)).run()

  // 不存在的资产
  await assert.rejects(
    () => deleteAsset('does-not-exist'),
    (err: any) => err instanceof AssetDeleteError && err.code === 'not_found',
  )

  // 路由层：未确认拒绝删除，确认后删除并清理成片引用
  const denied = await assetsRoute.request(`/${merged.id}`, { method: 'DELETE' })
  assert.equal(denied.status, 400)
  const deniedJson: any = await denied.json()
  assert.match(deniedJson.message, /确认/)

  const ok = await assetsRoute.request(`/${merged.id}?confirm=1`, { method: 'DELETE' })
  assert.equal(ok.status, 200)
  const okJson: any = await ok.json()
  assert.equal(okJson.data.file_deleted, true)
  assert.ok(okJson.data.companions_deleted.includes('static/merged/ep1_poster.jpg'))
  assert.ok(okJson.data.cleared_references.some((r: any) => r.table === 'video_merges'))
  assert.ok(okJson.data.cleared_references.some((r: any) => r.table === 'episodes' && r.field === 'video_url'))
  const merges = await db.select().from(schema.videoMerges)
  assert.equal(merges[0].mergedUrl, null)
  assert.ok(merges[0].deletedAt)
  assert.equal((await db.select().from(schema.episodes))[0].videoUrl, null)
  assert.equal(fsSync.existsSync(path.join(root, 'static/merged/ep1.mp4')), false)
  assert.equal(fsSync.existsSync(path.join(root, 'static/merged/ep1_poster.jpg')), false)

  const listed = await assetsRoute.request('/')
  assert.equal(listed.status, 200)
  const listedJson: any = await listed.json()
  assert.equal(listedJson.code, 200)
  assert.ok(Array.isArray(listedJson.data.items))
  assert.ok(listedJson.data.summary.total >= 1)
})

test('image task downloads locally with retry and records clear failure when download fails', async () => {
  const { generateImage } = await import('../src/services/generation.ts')
  const ts = new Date().toISOString()
  const config = db.insert(schema.aiServiceConfigs).values({
    serviceType: 'image', provider: 'openai', name: 'test-image', baseUrl: base, apiKey: 'test-key',
    model: '["gpt-image-2"]', isActive: 1, createdAt: ts, updatedAt: ts,
  }).returning().get()
  const drama = db.insert(schema.dramas).values({ title: '下载测试剧', createdAt: ts, updatedAt: ts }).returning().get()
  const char = db.insert(schema.characters).values({ dramaId: drama.id, name: '下载角色', createdAt: ts, updatedAt: ts }).returning().get()

  const row = (id: number) => db.select().from(schema.sysTask).where(eq(schema.sysTask.id, id)).get()!
  async function waitFor(id: number, status: string) {
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      const r = row(id)
      if (r.status === status) return r
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    assert.fail(`Task ${id} did not reach ${status}: ${JSON.stringify(row(id))}`)
  }

  // 下载 502 两次后成功：自动重试并落盘 + 回写本地路径
  const okId = await generateImage({ characterId: char.id, dramaId: drama.id, prompt: 'flaky image', configId: config.id })
  const okRow = await waitFor(okId, 'completed')
  assert.ok(okRow.localPath && okRow.localPath.startsWith('static/images/'))
  assert.equal(flakyImageHits, 3)
  assert.ok(fsSync.existsSync(path.join(root, okRow.localPath)))
  const savedChar = db.select().from(schema.characters).where(eq(schema.characters.id, char.id)).get()!
  assert.equal(savedChar.imageUrl, okRow.localPath)
  assert.equal(savedChar.localPath, okRow.localPath)

  // 下载 404：任务失败但保留上游 resultUrl 与明确错误，不回写角色图
  const brokenId = await generateImage({ characterId: char.id, dramaId: drama.id, prompt: 'broken image', configId: config.id })
  const brokenRow = await waitFor(brokenId, 'failed')
  assert.match(brokenRow.resultUrl || '', /\/broken\.png$/)
  assert.equal(brokenRow.localPath, null)
  assert.equal(brokenRow.errorCode, 'delivery_failed')
  assert.match(brokenRow.errorMsg || '', /图片下载到本地失败/)
  assert.match(brokenRow.errorMsg || '', /HTTP 404/)
  const charAfter = db.select().from(schema.characters).where(eq(schema.characters.id, char.id)).get()!
  assert.equal(charAfter.imageUrl, okRow.localPath)
})

test.after(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()))
  closeDb()
  await fs.rm(root, { recursive: true, force: true })
})
