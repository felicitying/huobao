import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { and, eq } from 'drizzle-orm'
import { Hono } from 'hono'

const req = createRequire(import.meta.url)
const ffmpegPath = req('ffmpeg-static') as string
const ffprobePath = (req('ffprobe-static') as { path: string }).path

// Isolated DB/storage; never read or modify user data.
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-split-group-'))
process.env.SQLITE_PATH = path.join(root, 'split.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const partA = path.join(root, 'partA.mp4')
const partB = path.join(root, 'partB.mp4')
for (const [out, color] of [[partA, 'red'], [partB, 'blue']] as const) {
  const res = spawnSync(ffmpegPath, [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:r=24:d=1`,
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
    '-t', '1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '64k', '-shortest', out,
  ], { encoding: 'utf8' })
  assert.equal(res.status, 0, `ffmpeg failed to build fixture clip: ${res.stderr}`)
}
const videoA = await fs.readFile(partA)
const videoB = await fs.readFile(partB)

const { db, schema, closeDb } = await import('../src/db/index.ts')
const { finalizeSplitGroup, recoverVideoTask } = await import('../src/services/generation.ts')
const tasksRoute = (await import('../src/routes/tasks.ts')).default

const app = new Hono()
app.route('/tasks', tasksRoute)

const ts = '2026-01-01T00:00:00.000Z'
const timestamps = { createdAt: ts, updatedAt: ts }

let part2Available = true
const submissions: { prompt: string; duration: number }[] = []
const server = http.createServer((request, res) => {
  if (request.method === 'POST' && request.url?.includes('/video_generation')) {
    let raw = ''
    request.on('data', chunk => { raw += chunk })
    request.on('end', () => {
      let body: any = {}
      try { body = JSON.parse(raw) } catch {}
      const prompt = Array.isArray(body.content)
        ? body.content.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n')
        : String(body.prompt || '')
      submissions.push({ prompt, duration: Number(body.duration) || 0 })
      const isSecond = prompt.includes('第 2/2 段')
      const file = isSecond ? 'part2.mp4' : 'part1.mp4'
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({
        task_id: `sync-${submissions.length}`,
        status: 'succeeded',
        content: { url: `${base}/videos/${file}` },
        duration: Number(body.duration) || 15,
      }))
    })
    return
  }
  if (request.url === '/videos/part1.mp4') {
    res.setHeader('Content-Type', 'video/mp4')
    res.end(videoA)
    return
  }
  if (request.url === '/videos/part2.mp4') {
    if (!part2Available) { res.writeHead(404).end(); return }
    res.setHeader('Content-Type', 'video/mp4')
    res.end(videoB)
    return
  }
  res.writeHead(404).end()
})
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${(server.address() as any).port}`

test.after(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()))
  await closeDb?.()
  await fs.rm(root, { recursive: true, force: true })
})

const config = db.insert(schema.aiServiceConfigs).values({
  serviceType: 'video', provider: 'minimax', name: 'split-video', baseUrl: base,
  apiKey: 'test-secret', model: '["MiniMax-H3"]', ...timestamps,
}).returning().get()
const drama = db.insert(schema.dramas).values({ title: 'Split Drama', ...timestamps }).returning().get()
const episode = db.insert(schema.episodes).values({
  dramaId: drama.id, episodeNumber: 1, title: 'EP1', resolution: '720p',
  segmentDurationSec: 30, ...timestamps,
}).returning().get()

const timedPrompt = (total: number) => {
  const lines: string[] = []
  for (let t = 0; t < total; t += 3) {
    lines.push(`${t}-${Math.min(total, t + 3)}秒：镜头${lines.length + 1} 画面与台词`)
  }
  return lines.join('\n')
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
async function waitUntil(check: () => boolean, message: string, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (check()) return
    await sleep(40)
  }
  assert.fail(message)
}
const groupTasks = (storyboardId: number, group: string) => db.select().from(schema.sysTask)
  .where(and(eq(schema.sysTask.storyboardId, storyboardId), eq(schema.sysTask.splitGroup, group))).all()
const probeDuration = (filePath: string): number => {
  const res = spawnSync(ffprobePath, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', filePath], { encoding: 'utf8' })
  return Number(String(res.stdout || '').trim())
}

test('30s storyboard on a 15s-max model splits into 2 parts, concatenates and keeps storyboard duration', async () => {
  const sb = db.insert(schema.storyboards).values({
    episodeId: episode.id, storyboardNumber: 1, duration: 30, videoPrompt: timedPrompt(30), ...timestamps,
  }).returning().get()

  const res = await app.request('/tasks', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'video', storyboard_id: sb.id, drama_id: drama.id, prompt: timedPrompt(30),
      duration: 30, aspect_ratio: '16:9', generate_audio: true, model: 'MiniMax-H3', config_id: config.id,
    }),
  })
  const json: any = await res.json()
  assert.equal(res.status, 201, JSON.stringify(json))
  const split = json.data.split
  assert.ok(split, 'split response should be present')
  assert.equal(split.part_count, 2)
  assert.deepEqual(split.parts.map((p: any) => p.duration), [15, 15])
  assert.deepEqual(split.parts.map((p: any) => [p.start_sec, p.end_sec]), [[0, 15], [15, 30]])

  const tasks = groupTasks(sb.id, split.group)
  assert.equal(tasks.length, 2)
  assert.deepEqual(tasks.map(t => t.partIndex).sort((a, b) => (a || 0) - (b || 0)), [1, 2])
  assert.ok(tasks.every(t => t.partTotal === 2))
  const part1 = tasks.find(t => t.partIndex === 1)!
  const part2 = tasks.find(t => t.partIndex === 2)!
  assert.match(part1.prompt || '', /第 1\/2 段（原片 0–15 秒）/)
  assert.match(part1.prompt || '', /0-3秒：镜头1 画面与台词/)
  assert.match(part1.prompt || '', /12-15秒：镜头5 画面与台词/)
  assert.doesNotMatch(part1.prompt || '', /镜头6/)
  assert.match(part2.prompt || '', /第 2\/2 段（原片 15–30 秒）/)
  assert.match(part2.prompt || '', /0-3秒：镜头6 画面与台词/)
  assert.match(part2.prompt || '', /12-15秒：镜头10 画面与台词/)
  const params = JSON.parse(part1.params || '{}')
  assert.equal(params.splitGroup, split.group)
  assert.equal(params.partIndex, 1)
  assert.equal(params.partTotal, 2)
  assert.equal(params.splitTotalDuration, 30)
  assert.equal(params.partStartSec, 0)
  assert.equal(params.partEndSec, 15)
  assert.equal(params.duration, 15)

  const expectedOut = `static/videos/storyboard-${sb.id}-${split.group}.mp4`
  await waitUntil(() => {
    const fresh = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id)).get()
    return fresh?.videoUrl === expectedOut
  }, 'split group should concatenate into storyboard video_url')
  const doneTasks = groupTasks(sb.id, split.group)
  assert.ok(doneTasks.every(t => t.status === 'completed'))
  const freshSb = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id)).get()!
  assert.equal(freshSb.duration, 30, 'split completion must not overwrite storyboard duration')
  const outAbs = path.join(root, 'static', 'videos', `storyboard-${sb.id}-${split.group}.mp4`)
  assert.ok(fsSync.existsSync(outAbs), 'concatenated file should exist')
  const outDuration = probeDuration(outAbs)
  assert.ok(Math.abs(outDuration - 2) < 0.7, `concatenated duration should be ~2s, got ${outDuration}`)
})

test('single-part storyboard keeps the original single-task path', async () => {
  const sb = db.insert(schema.storyboards).values({
    episodeId: episode.id, storyboardNumber: 2, duration: 10, videoPrompt: timedPrompt(10), ...timestamps,
  }).returning().get()
  const res = await app.request('/tasks', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'video', storyboard_id: sb.id, drama_id: drama.id, prompt: timedPrompt(10),
      duration: 10, aspect_ratio: '16:9', generate_audio: true, model: 'MiniMax-H3', config_id: config.id,
    }),
  })
  const json: any = await res.json()
  assert.equal(res.status, 201, JSON.stringify(json))
  assert.equal(json.data.split, undefined)
  const tasks = db.select().from(schema.sysTask).where(eq(schema.sysTask.storyboardId, sb.id)).all()
  assert.equal(tasks.length, 1)
  assert.equal(tasks[0].partTotal, null)
  assert.equal(tasks[0].splitGroup, null)
  await waitUntil(() => {
    const fresh = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id)).get()
    return !!fresh?.videoUrl
  }, 'single task should write video_url directly')
  const fresh = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id)).get()!
  assert.equal(fresh.videoUrl, `static/videos/task-${tasks[0].id}.mp4`)
  assert.equal(fresh.duration, 10)
})

test('failed part keeps storyboard unchanged; recovering it triggers concatenation', async () => {
  const sb = db.insert(schema.storyboards).values({
    episodeId: episode.id, storyboardNumber: 3, duration: 30, videoPrompt: timedPrompt(30), ...timestamps,
  }).returning().get()
  part2Available = false
  const res = await app.request('/tasks', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'video', storyboard_id: sb.id, drama_id: drama.id, prompt: timedPrompt(30),
      duration: 30, aspect_ratio: '16:9', generate_audio: true, model: 'MiniMax-H3', config_id: config.id,
    }),
  })
  const json: any = await res.json()
  assert.equal(res.status, 201, JSON.stringify(json))
  const split = json.data.split
  assert.equal(split.part_count, 2)

  await waitUntil(() => {
    const tasks = groupTasks(sb.id, split.group)
    return tasks.length === 2 && tasks.some(t => t.status === 'failed') && tasks.some(t => t.status === 'completed')
  }, 'part2 should fail while part1 completes')
  const failed = groupTasks(sb.id, split.group).find(t => t.status === 'failed')!
  assert.equal(failed.partIndex, 2)
  assert.equal(failed.errorCode, 'delivery_failed')
  let fresh = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id)).get()!
  assert.equal(fresh.videoUrl, null, 'failed group must not write storyboard video')
  assert.equal(fresh.duration, 30)

  part2Available = true
  await recoverVideoTask(failed.id)
  const expectedOut = `static/videos/storyboard-${sb.id}-${split.group}.mp4`
  await waitUntil(() => {
    const row = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id)).get()
    return row?.videoUrl === expectedOut
  }, 'recovered group should concatenate')
  fresh = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id)).get()!
  assert.equal(fresh.duration, 30)
  assert.ok(fsSync.existsSync(path.join(root, 'static', 'videos', `storyboard-${sb.id}-${split.group}.mp4`)))
})

test('stale split group cannot overwrite a newer group result', async () => {
  const sb = db.insert(schema.storyboards).values({
    episodeId: episode.id, storyboardNumber: 4, duration: 30, ...timestamps,
  }).returning().get()
  const clipDir = path.join(root, 'static', 'videos')
  fsSync.mkdirSync(clipDir, { recursive: true })
  const copyClip = (name: string, from: string) => {
    const rel = `static/videos/${name}`
    fsSync.copyFileSync(from, path.join(root, rel))
    return rel
  }
  const makeGroup = (group: string, file: string) => {
    const rel = copyClip(`${group}.mp4`, file)
    return [1, 2].map(index => db.insert(schema.sysTask).values({
      type: 'video', storyboardId: sb.id, provider: 'minimax', configId: config.id,
      splitGroup: group, partIndex: index, partTotal: 2,
      status: 'completed', stage: 'completed', localPath: rel,
      params: JSON.stringify({ duration: 15, splitGroup: group, partIndex: index, partTotal: 2 }),
      createdAt: ts, updatedAt: ts, completedAt: ts,
    }).returning().get())
  }
  const g1 = makeGroup('old-group', partA)
  makeGroup('new-group', partB)
  await finalizeSplitGroup(sb.id, 'old-group')
  assert.equal(db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id)).get()!.videoUrl, null,
    'old group with newer group tasks must not write')

  await finalizeSplitGroup(sb.id, 'new-group')
  const newerOut = `static/videos/storyboard-${sb.id}-new-group.mp4`
  assert.equal(db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id)).get()!.videoUrl, newerOut)

  // 旧组即使重试拼接也不能覆盖新组结果
  await finalizeSplitGroup(sb.id, 'old-group')
  assert.equal(db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id)).get()!.videoUrl, newerOut)
  assert.equal(db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id)).get()!.duration, 30)
  assert.equal(g1.length, 2)
})
