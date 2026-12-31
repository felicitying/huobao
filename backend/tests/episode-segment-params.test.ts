import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { eq } from 'drizzle-orm'
import { Hono } from 'hono'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-segment-params-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema, closeDb } = await import('../src/db/index.ts')
const episodesRoute = (await import('../src/routes/episodes.ts')).default
const { parseSegmentDurationInput, parseStoryboardCountInput } = await import('../src/routes/episodes.ts')
const dramasRoute = (await import('../src/routes/dramas.ts')).default
const storyboardsRoute = (await import('../src/routes/storyboards.ts')).default
const { storyboardTools } = await import('../src/agents/tools/storyboard-tools.ts')
const { buildAgentRequestContext } = await import('../src/agents/context.ts')
const {
  readEpisodeSegmentConstraints,
  buildScriptWorkflowConstraints,
  buildStoryboardWorkflowConstraints,
  buildStoryboardConstraintCheck,
  resolveVideoModelInfo,
} = await import('../src/services/workflow-constraints.ts')

const app = new Hono()
app.route('/episodes', episodesRoute)
app.route('/dramas', dramasRoute)
app.route('/storyboards', storyboardsRoute)

const ts = '2026-01-01T00:00:00.000Z'
const timestamps = { createdAt: ts, updatedAt: ts }

test.after(async () => {
  await closeDb?.()
  await fs.rm(root, { recursive: true, force: true })
})

const rawDb = new Database(process.env.SQLITE_PATH!, { readonly: true })
const columns = (table: string) => (rawDb.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(c => c.name)
assert.ok(columns('episodes').includes('segment_duration_sec'))
assert.ok(columns('episodes').includes('storyboard_count'))
assert.ok(columns('sys_task').includes('split_group'))
assert.ok(columns('sys_task').includes('part_index'))
assert.ok(columns('sys_task').includes('part_total'))
rawDb.close()

const imageConfig = db.insert(schema.aiServiceConfigs).values({
  serviceType: 'image', provider: 'openai', name: 'test-image', baseUrl: 'http://127.0.0.1:1',
  apiKey: 'test-key', model: '["gpt-image-1"]', ...timestamps,
}).returning().get()
const videoConfig = db.insert(schema.aiServiceConfigs).values({
  serviceType: 'video', provider: 'minimax', name: 'test-video', baseUrl: 'http://127.0.0.1:1',
  apiKey: 'test-key', model: '["MiniMax-H3"]', ...timestamps,
}).returning().get()

async function jsonReq(pathname: string, init?: RequestInit) {
  const res = await app.request(pathname, init)
  const json: any = await res.json()
  return { status: res.status, body: json }
}
const postJson = (pathname: string, body: any) => jsonReq(pathname, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})
const putJson = (pathname: string, body: any) => jsonReq(pathname, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

test('episode param parsers accept only the approved tiers and counts', () => {
  for (const ok of [10, 15, 30, 45]) {
    assert.deepEqual(parseSegmentDurationInput(ok), { ok: true, value: ok })
    assert.deepEqual(parseSegmentDurationInput(String(ok)), { ok: true, value: ok })
  }
  assert.deepEqual(parseSegmentDurationInput(null), { ok: true, value: null })
  assert.deepEqual(parseSegmentDurationInput(''), { ok: true, value: null })
  assert.deepEqual(parseSegmentDurationInput(undefined), { ok: true, value: null })
  for (const bad of [0, 8, 12, 20, 60, 15.5, 'abc', -10]) {
    const parsed = parseSegmentDurationInput(bad)
    assert.equal(parsed.ok, false, `duration ${String(bad)} should fail`)
  }

  assert.deepEqual(parseStoryboardCountInput(null), { ok: true, value: null })
  assert.deepEqual(parseStoryboardCountInput(0), { ok: true, value: null })
  assert.deepEqual(parseStoryboardCountInput('0'), { ok: true, value: null })
  assert.deepEqual(parseStoryboardCountInput(''), { ok: true, value: null })
  assert.deepEqual(parseStoryboardCountInput(1), { ok: true, value: 1 })
  assert.deepEqual(parseStoryboardCountInput(99), { ok: true, value: 99 })
  assert.deepEqual(parseStoryboardCountInput('12'), { ok: true, value: 12 })
  for (const bad of [-1, 1.5, 100, 'abc', 1000]) {
    assert.equal(parseStoryboardCountInput(bad).ok, false, `count ${String(bad)} should fail`)
  }
})

test('POST/PUT /episodes persist, validate and expose segment params; legacy episodes stay null', async () => {
  const drama = db.insert(schema.dramas).values({ title: 'Params Drama', ...timestamps }).returning().get()

  const created = await postJson('/episodes', {
    drama_id: drama.id, title: '第1集', resolution: '720p', segment_duration_sec: 15, storyboard_count: 10,
  })
  assert.equal(created.status, 200)
  assert.equal(created.body.data.segment_duration_sec, 15)
  assert.equal(created.body.data.storyboard_count, 10)
  const epId = created.body.data.id
  let row = db.select().from(schema.episodes).where(eq(schema.episodes.id, epId)).get()!
  assert.equal(row.segmentDurationSec, 15)
  assert.equal(row.storyboardCount, 10)

  // AI 匹配：storyboard_count 省略/null → NULL；时长可省略 → NULL（老集/未锁定）
  const auto = await postJson('/episodes', { drama_id: drama.id, title: '第2集', segment_duration_sec: null, storyboard_count: null })
  assert.equal(auto.status, 200)
  assert.equal(auto.body.data.segment_duration_sec, null)
  assert.equal(auto.body.data.storyboard_count, null)
  row = db.select().from(schema.episodes).where(eq(schema.episodes.id, auto.body.data.id)).get()!
  assert.equal(row.segmentDurationSec, null)
  assert.equal(row.storyboardCount, null)

  const legacy = await postJson('/episodes', { drama_id: drama.id, title: '第3集' })
  assert.equal(legacy.status, 200)
  assert.equal(legacy.body.data.segment_duration_sec, null)
  assert.equal(legacy.body.data.storyboard_count, null)

  // 非法值拒绝
  const badDuration = await postJson('/episodes', { drama_id: drama.id, segment_duration_sec: 12 })
  assert.equal(badDuration.status, 400)
  const badCount = await postJson('/episodes', { drama_id: drama.id, storyboard_count: 100 })
  assert.equal(badCount.status, 400)

  // PUT 修改两字段并返回最新值
  const updated = await putJson(`/episodes/${epId}`, { segment_duration_sec: 45, storyboard_count: 4 })
  assert.equal(updated.status, 200)
  assert.deepEqual(updated.body.data, { id: epId, segment_duration_sec: 45, storyboard_count: 4 })
  row = db.select().from(schema.episodes).where(eq(schema.episodes.id, epId)).get()!
  assert.equal(row.segmentDurationSec, 45)
  assert.equal(row.storyboardCount, 4)

  // PUT 解除锁定（null）与非法值
  const unlocked = await putJson(`/episodes/${epId}`, { segment_duration_sec: null, storyboard_count: null })
  assert.equal(unlocked.status, 200)
  assert.deepEqual(unlocked.body.data, { id: epId, segment_duration_sec: null, storyboard_count: null })
  const badPut = await putJson(`/episodes/${epId}`, { segment_duration_sec: 20 })
  assert.equal(badPut.status, 400)
  const badPutCount = await putJson(`/episodes/${epId}`, { storyboard_count: 0.5 })
  assert.equal(badPutCount.status, 400)

  // 重新设置，供列表/详情断言
  await putJson(`/episodes/${epId}`, { segment_duration_sec: 30, storyboard_count: 6 })

  const detail = await jsonReq(`/dramas/${drama.id}`)
  assert.equal(detail.status, 200)
  const detailEp = detail.body.data.episodes.find((e: any) => e.id === epId)
  assert.equal(detailEp.segment_duration_sec, 30)
  assert.equal(detailEp.storyboard_count, 6)
  const legacyEp = detail.body.data.episodes.find((e: any) => e.id === legacy.body.data.id)
  assert.equal(legacyEp.segment_duration_sec, null)
  assert.equal(legacyEp.storyboard_count, null)

  const list = await jsonReq('/dramas')
  assert.equal(list.status, 200)
  const listed = list.body.data.items.find((d: any) => d.id === drama.id)
  const listedEp = listed.episodes.find((e: any) => e.id === epId)
  assert.equal(listedEp.segment_duration_sec, 30)
  assert.equal(listedEp.storyboard_count, 6)
})

test('workflow constraints derive target duration, scene count and locked notes', () => {
  assert.deepEqual(readEpisodeSegmentConstraints({ segment_duration_sec: 15, storyboard_count: 10 }), { segmentDurationSec: 15, storyboardCount: 10 })
  assert.deepEqual(readEpisodeSegmentConstraints({ segmentDurationSec: null, storyboardCount: null }), { segmentDurationSec: null, storyboardCount: null })
  assert.deepEqual(readEpisodeSegmentConstraints({ segment_duration_sec: 8, storyboard_count: 0 }), { segmentDurationSec: 8, storyboardCount: null })

  const locked = buildScriptWorkflowConstraints({ segment_duration_sec: 15, storyboard_count: 10 })
  assert.equal(locked.segment_duration_sec, 15)
  assert.equal(locked.storyboard_count, 10)
  assert.equal(locked.target_total_duration_sec, 150)
  assert.equal(locked.target_scene_count, 3)
  assert.match(locked.note, /每段分镜固定 15 秒/)
  assert.match(locked.note, /整集恰好 10 段/)
  assert.match(locked.note, /150 秒/)

  const aiMatch = buildScriptWorkflowConstraints({ segment_duration_sec: 15, storyboard_count: null })
  assert.equal(aiMatch.target_total_duration_sec, null)
  assert.equal(aiMatch.target_scene_count, null)
  assert.match(aiMatch.note, /场次数量按原文内容自然决定/)

  const none = buildScriptWorkflowConstraints({ segment_duration_sec: null, storyboard_count: null })
  assert.match(none.note, /未锁定/)

  const countOnly = buildScriptWorkflowConstraints({ segment_duration_sec: null, storyboard_count: 8 })
  assert.match(countOnly.note, /剧本分镜数量 8 段/)
})

test('read_storyboard_context, save_storyboards, update_storyboard and constraint check enforce locked params', async () => {
  const drama = db.insert(schema.dramas).values({ title: 'Constraint Drama', ...timestamps }).returning().get()
  const ep = db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: 'EP1',
    scriptContent: '林深站在雨夜街口说：「你终于来了。」',
    segmentDurationSec: 15, storyboardCount: 3,
    videoConfigId: videoConfig.id,
    ...timestamps,
  }).returning().get()
  const rc = buildAgentRequestContext({ dramaId: drama.id, episodeId: ep.id, agentType: 'storyboard_breaker' })

  const ctx: any = await (storyboardTools.readStoryboardContext.execute as any)({}, { requestContext: rc })
  assert.equal(ctx.episode.segment_duration_sec, 15)
  assert.equal(ctx.episode.storyboard_count, 3)
  const wc = ctx.episode.workflow_constraints
  assert.equal(wc.segment_duration_sec, 15)
  assert.equal(wc.storyboard_count, 3)
  assert.equal(wc.locked_segment_duration, true)
  assert.equal(wc.locked_storyboard_count, true)
  assert.equal(wc.video_model.protocol, 'minimax')
  assert.equal(wc.video_model.model, 'MiniMax-H3')
  assert.equal(wc.video_model.single_max_duration, 15)
  assert.match(wc.note, /每段分镜时长锁定 15 秒/)
  assert.match(wc.note, /剧本分镜数量锁定 3 段/)

  // 直接计算约束（含视频模型信息）
  const videoModel = await resolveVideoModelInfo(ep)
  assert.equal(videoModel.single_max_duration, 15)
  const computed = buildStoryboardWorkflowConstraints(ep, videoModel, null)
  assert.equal(computed.locked_segment_duration, true)

  // 锁定 D：duration 被强制纠正为 15 并回执 duration_coerced；锁定 N：shot_number 1..3
  const saveRes: any = await (storyboardTools.saveStoryboards.execute as any)({
    replace_existing: true,
    storyboards: [
      { shot_number: 1, description: '镜头1', duration: 10, video_prompt: '0-3秒：a' },
      { shot_number: 2, description: '镜头2', duration: 15, video_prompt: '0-3秒：b' },
    ],
  }, { requestContext: rc })
  assert.equal(saveRes.saved, 2)
  assert.equal(saveRes.total, 2)
  assert.equal(saveRes.target_count, 3)
  assert.equal(saveRes.remaining, 1)
  assert.deepEqual(saveRes.duration_coerced, [1])
  assert.match(saveRes.duration_coerced_hint, /15 秒/)
  let rows = db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, ep.id)).all()
  assert.deepEqual(rows.map(r => r.duration).sort((a, b) => a - b), [15, 15])
  assert.equal(db.select().from(schema.episodes).where(eq(schema.episodes.id, ep.id)).get()!.duration, 1)

  // 超过锁定段数拒绝整批
  const rejectRes: any = await (storyboardTools.saveStoryboards.execute as any)({
    storyboards: [{ shot_number: 4, description: '越界', duration: 15 }],
  }, { requestContext: rc })
  assert.match(rejectRes.error, /本集锁定分镜数量为 3 段/)
  assert.equal(rejectRes.target_count, 3)
  rows = db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, ep.id)).all()
  assert.equal(rows.length, 2, 'rejected batch must not write')

  // 补齐第 3 段后 remaining = 0
  const finalRes: any = await (storyboardTools.saveStoryboards.execute as any)({
    storyboards: [{ shot_number: 3, description: '镜头3', duration: 15 }],
  }, { requestContext: rc })
  assert.equal(finalRes.total, 3)
  assert.equal(finalRes.remaining, 0)

  // update_storyboard：锁定 D 时即使传入其它 duration 也保持 15
  const sb1 = rows.find(r => r.storyboardNumber === 1)!
  const updRes: any = await (storyboardTools.updateStoryboard.execute as any)({
    storyboard_id: sb1.id, description: '优化后', duration: 30,
  }, { requestContext: buildAgentRequestContext({ dramaId: drama.id, episodeId: ep.id, agentType: 'storyboard_optimizer' }) })
  assert.match(updRes.message, /updated/)
  assert.equal(db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb1.id)).get()!.duration, 15)
  assert.equal(db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb1.id)).get()!.description, '优化后')

  // 完成校验
  const check = await buildStoryboardConstraintCheck(ep.id)
  assert.deepEqual(check, {
    expected_count: 3,
    actual_count: 3,
    segment_duration_sec: 15,
    mismatched_durations: [],
    count_mismatch: false,
  })

  // PUT /storyboards/:id：锁定集拒绝改成其它时长，允许改其它字段
  const putBad = await putJson(`/storyboards/${sb1.id}`, { duration: 10 })
  assert.equal(putBad.status, 400)
  assert.match(putBad.body.message, /本集已锁定每段分镜时长 15 秒/)
  assert.equal(db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb1.id)).get()!.duration, 15)
  const putOk = await putJson(`/storyboards/${sb1.id}`, { duration: 15, description: '手动修改' })
  assert.equal(putOk.status, 200)
  assert.equal(db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb1.id)).get()!.description, '手动修改')
  const putOther = await putJson(`/storyboards/${sb1.id}`, { atmosphere: '冷雨' })
  assert.equal(putOther.status, 200)

  // 解除锁定后允许改时长；完成校验报告不一致
  await putJson(`/episodes/${ep.id}`, { segment_duration_sec: null, storyboard_count: null })
  const putFree = await putJson(`/storyboards/${sb1.id}`, { duration: 12 })
  assert.equal(putFree.status, 200)
  assert.equal(db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb1.id)).get()!.duration, 12)
  const freeCheck = await buildStoryboardConstraintCheck(ep.id)
  assert.equal(freeCheck.segment_duration_sec, null)
  assert.deepEqual(freeCheck.mismatched_durations, [])
  assert.equal(freeCheck.count_mismatch, false)
})

test('buildStoryboardConstraintCheck reports count and duration mismatches', async () => {
  const drama = db.insert(schema.dramas).values({ title: 'Mismatch Drama', ...timestamps }).returning().get()
  const ep = db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: 'EP1', segmentDurationSec: 15, storyboardCount: 4, ...timestamps,
  }).returning().get()
  db.insert(schema.storyboards).values([
    { episodeId: ep.id, storyboardNumber: 1, duration: 15, ...timestamps },
    { episodeId: ep.id, storyboardNumber: 2, duration: 10, ...timestamps },
    { episodeId: ep.id, storyboardNumber: 3, duration: 30, ...timestamps },
  ]).run()
  const check = await buildStoryboardConstraintCheck(ep.id)
  assert.deepEqual(check, {
    expected_count: 4,
    actual_count: 3,
    segment_duration_sec: 15,
    mismatched_durations: [2, 3],
    count_mismatch: true,
  })
})
