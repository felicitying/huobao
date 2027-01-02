import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'

// Isolated DB; never read or modify the user's real task/generation history.
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-generation-records-'))
process.env.SQLITE_PATH = path.join(root, 'tasks.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema, closeDb } = await import('../src/db/index.ts')
const { recordTaskOutcome, backfillGenerationRecords, listGenerationRecords } = await import('../src/services/generation-records.ts')

const t0 = '2027-01-01T10:00:00.000Z'
const t1 = '2027-01-01T10:00:42.000Z'

const drama = db.insert(schema.dramas).values({
  title: '测试项目 · 年代胶片', style: 'live-period-film', createdAt: t0, updatedAt: t0,
}).returning().get()
const episode = db.insert(schema.episodes).values({
  dramaId: drama.id, episodeNumber: 1, title: '第1集', createdAt: t0, updatedAt: t0,
}).returning().get()
const character = db.insert(schema.characters).values({
  dramaId: drama.id, name: '陈桂兰', createdAt: t0, updatedAt: t0,
}).returning().get()
db.insert(schema.episodeCharacters).values({
  episodeId: episode.id, characterId: character.id, createdAt: t0,
}).run()

const baseTask = {
  dramaId: drama.id, provider: 'hxyyds', model: 'GPT image 2.6 1K',
  prompt: '年代胶片质感 角色 陈桂兰', createdAt: t0,
}

test('recordTaskOutcome snapshots a completed task with resolved project/asset labels', async () => {
  const task = db.insert(schema.sysTask).values({
    ...baseTask, type: 'image', status: 'completed', characterId: character.id,
    resultUrl: 'https://cdn.example/char.png', localPath: '/static/gen/char.png',
    costInfo: JSON.stringify({ cost: 0.12, currency: 'CNY' }),
    completedAt: t1, updatedAt: t1,
  }).returning().get()

  await recordTaskOutcome(task.id)

  const res = await listGenerationRecords({ page: 1, pageSize: 20 })
  assert.equal(res.total, 1)
  assert.equal(res.counts.all, 1)
  assert.equal(res.counts.completed, 1)
  const rec = res.items[0]
  assert.equal(rec.taskId, task.id)
  assert.equal(rec.type, 'image')
  assert.equal(rec.status, 'completed')
  assert.equal(rec.dramaTitle, '测试项目 · 年代胶片')
  assert.equal(rec.targetType, 'character')
  assert.equal(rec.targetName, '陈桂兰')
  // 资产图不带 episode_id，需要从关联表倒推集号
  assert.equal(rec.episodeNumber, 1)
  assert.equal(rec.model, 'GPT image 2.6 1K')
  assert.equal(rec.localPath, '/static/gen/char.png')
  assert.equal(rec.prompt, '年代胶片质感 角色 陈桂兰')
  assert.equal(rec.durationMs, 42000)
  assert.deepEqual(rec.cost, { cost: 0.12, currency: 'CNY' })
})

test('recordTaskOutcome keeps failed tasks with their error message', async () => {
  const task = db.insert(schema.sysTask).values({
    ...baseTask, type: 'video', status: 'failed', prompt: '分镜一 视频',
    errorCode: 'PROVIDER_ERROR', errorMsg: '服务重启，生成任务中断，请重试',
    completedAt: t1, updatedAt: t1,
  }).returning().get()

  await recordTaskOutcome(task.id)

  const res = await listGenerationRecords({ status: 'failed' })
  assert.equal(res.total, 1)
  assert.equal(res.counts.all, 2)
  assert.equal(res.counts.failed, 1)
  assert.equal(res.items[0].type, 'video')
  assert.equal(res.items[0].errorMsg, '服务重启，生成任务中断，请重试')
  assert.equal(res.items[0].errorCode, 'PROVIDER_ERROR')
})

test('recordTaskOutcome is idempotent per task and ignores non-terminal tasks', async () => {
  const processing = db.insert(schema.sysTask).values({
    ...baseTask, type: 'image', status: 'processing', createdAt: t1, updatedAt: t1,
  }).returning().get()
  await recordTaskOutcome(processing.id)
  assert.equal((await listGenerationRecords({})).counts.all, 2, 'processing task must not be recorded')

  const done = db.select().from(schema.sysTask).where(eq(schema.sysTask.type, 'image')).get()!
  await recordTaskOutcome(done.id)
  await recordTaskOutcome(done.id)
  const res = await listGenerationRecords({ type: 'image' })
  assert.equal(res.total, 1, 'same task must not produce duplicate records')
})

test('deleting the sys_task row does not erase the archived record', async () => {
  const task = db.insert(schema.sysTask).values({
    ...baseTask, type: 'image', status: 'completed', prompt: '会被删任务的记录',
    resultUrl: 'https://cdn.example/keep.png', completedAt: t1, updatedAt: t1,
  }).returning().get()
  await recordTaskOutcome(task.id)

  db.delete(schema.sysTask).where(eq(schema.sysTask.id, task.id)).run()
  const res = await listGenerationRecords({ q: '会被删任务的记录' })
  assert.equal(res.total, 1)
  assert.equal(res.items[0].resultUrl, 'https://cdn.example/keep.png')
  assert.equal(res.items[0].taskId, task.id)
})

test('backfillGenerationRecords imports historical terminal tasks only once', async () => {
  const legacy = db.insert(schema.sysTask).values({
    ...baseTask, type: 'image', status: 'failed', prompt: '历史任务未入台账',
    errorMsg: 'timeout', createdAt: t0, updatedAt: t1, completedAt: t1,
  }).returning().get()

  const before = (await listGenerationRecords({ q: '历史任务未入台账' })).total
  assert.equal(before, 0)

  const added = await backfillGenerationRecords()
  assert.ok(added >= 1)
  const res = await listGenerationRecords({ q: '历史任务未入台账' })
  assert.equal(res.total, 1)
  assert.equal(res.items[0].taskId, legacy.id)
  assert.equal(res.items[0].errorMsg, 'timeout')

  const again = await backfillGenerationRecords()
  assert.equal(again, 0, 'second backfill must be a no-op')
})

test('listGenerationRecords filters by keyword and paginates', async () => {
  const page1 = await listGenerationRecords({ page: 1, pageSize: 2 })
  assert.equal(page1.items.length, 2)
  assert.ok(page1.total > 2)
  // 默认按创建时间倒序
  assert.ok(page1.items[0].id > page1.items[1].id)

  const byTitle = await listGenerationRecords({ q: '年代胶片' })
  assert.ok(byTitle.total >= 4)

  // LIKE 通配符被当作普通空白处理，不会把 "年代%胶片" 变成跨字符的模糊匹配
  const wildcard = await listGenerationRecords({ q: '年代%胶片' })
  assert.equal(wildcard.total, 0)
  const all = await listGenerationRecords({ q: '%', pageSize: 100 })
  assert.equal(all.total, page1.total, 'only-wildcard keyword degrades to "no filter"')

  // order=asc 时最早在前
  const asc = await listGenerationRecords({ order: 'asc', pageSize: 2 })
  assert.equal(asc.items.length, 2)
  assert.ok(asc.items[0].id < asc.items[1].id)
})

test.after(async () => {
  closeDb()
  await fs.rm(root, { recursive: true, force: true })
})
