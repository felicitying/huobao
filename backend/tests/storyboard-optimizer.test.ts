import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { eq } from 'drizzle-orm'
import { Hono } from 'hono'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-sb-optimizer-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.WORKSPACE_PATH = path.join(root, 'workspace')
process.env.MYSQL_AUTO_IMPORT = 'false'
await fs.cp(new URL('../workspace/', import.meta.url), process.env.WORKSPACE_PATH, { recursive: true })

const { db, schema, closeDb } = await import('../src/db/index.ts')
const { storyboardTools } = await import('../src/agents/tools/storyboard-tools.ts')
const { buildAgentRequestContext } = await import('../src/agents/context.ts')
const { agentRegistry, validAgentTypes, DEFAULT_PROMPTS } = await import('../src/agents/index.ts')
const { loadAgentPromptFile } = await import('../src/agents/prompts.ts')
const { loadAgentSkills } = await import('../src/agents/skills.ts')
const promptsRoute = (await import('../src/routes/prompts.ts')).default
const { describeAgentToolStep } = await import('../src/routes/agent.ts')

test.after(async () => {
  await closeDb?.()
  await fs.rm(root, { recursive: true, force: true })
})

const ts = '2026-01-01T00:00:00.000Z'
const timestamps = { createdAt: ts, updatedAt: ts }

const promptsApp = new Hono()
promptsApp.route('/prompts', promptsRoute)

test('storyboard_optimizer is registered with prompt files, skills and in-place tools only', async () => {
  assert.ok(validAgentTypes.includes('storyboard_optimizer'))
  assert.equal(DEFAULT_PROMPTS.storyboard_optimizer.name, '分镜优化')
  assert.ok(agentRegistry.storyboard_optimizer)

  const tools = Object.keys(await (agentRegistry.storyboard_optimizer as any).listTools())
  assert.deepEqual(tools.sort(), ['read_storyboard_context', 'update_storyboard'])
  assert.equal(tools.includes('save_storyboards'), false, 'optimizer must not be able to create/delete storyboards')

  for (const lang of ['zh', 'en', 'ja', 'ko'] as const) {
    const file = await loadAgentPromptFile('storyboard_optimizer', lang)
    assert.ok(file?.instructions, `${lang} prompt file should load`)
    assert.match(file.instructions, /update_storyboard/)
    assert.match(file.instructions, /save_storyboards/)
    assert.match(file.instructions, /scene_id/)
    assert.match(file.instructions, /video_prompt/)
    // result 状态卡带标签分段格式（前端按标签解析展示）
    assert.match(file.instructions, /result/)
    assert.match(file.instructions, /画面总人数与唯一性/)
    assert.match(file.instructions, /走位轨迹与空间关系/)
    assert.match(file.instructions, /｜/)
    const skills = await loadAgentSkills('storyboard_optimizer', lang)
    assert.match(skills, /storyboard-optimizer/)
    assert.match(skills, /画面总人数与唯一性/)
    assert.match(skills, /走位轨迹与空间关系/)
  }

  const rc = buildAgentRequestContext({ dramaId: 1, episodeId: 1, agentType: 'storyboard_optimizer', language: 'zh' })
  const instructions = String(await agentRegistry.storyboard_optimizer.getInstructions({ requestContext: rc }))
  assert.match(instructions, /分镜优化/)
  assert.match(instructions, /available_voice_references/)
  assert.match(instructions, /update_storyboard/)
})

test('prompt management route exposes storyboard_optimizer with editable default prompt', async () => {
  const listRes = await promptsApp.request('/prompts')
  const listJson: any = await listRes.json()
  const item = listJson.data.find((x: any) => x.agent_type === 'storyboard_optimizer')
  assert.ok(item, 'GET /prompts should list storyboard_optimizer')
  assert.equal(item.name, '分镜优化')
  assert.equal(item.is_default, false, 'workspace prompt file should be loaded')

  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const res = await promptsApp.request(`/prompts/storyboard_optimizer?lang=${lang}`)
    const json: any = await res.json()
    assert.equal(json.data.agent_type, 'storyboard_optimizer')
    assert.equal(json.data.is_default, false, `${lang} variant should exist`)
    assert.match(json.data.system_prompt, /update_storyboard/)
  }

  const invalid = await promptsApp.request('/prompts/not_an_agent')
  assert.equal(invalid.status, 400)
})

test('read_storyboard_context returns polish fields for optimizer', async () => {
  const drama = db.insert(schema.dramas).values({ title: 'Optimizer Drama', ...timestamps }).returning().get()
  const ep = db.insert(schema.episodes).values({
    dramaId: drama.id,
    episodeNumber: 1,
    title: 'EP1',
    scriptContent: '林小雨站在雨夜街头说：「你终于来了。」',
    content: '原始内容',
    ...timestamps,
  }).returning().get()
  const sb = db.insert(schema.storyboards).values({
    episodeId: ep.id,
    storyboardNumber: 1,
    title: '雨夜重逢',
    shotType: '中景',
    angle: '平视',
    movement: '固定',
    location: '旧街口',
    time: '夜',
    result: '林小雨转身',
    description: '【镜头1】林小雨站在雨中说：「你终于来了。」',
    atmosphere: '冷雨夜',
    videoPrompt: '0-3秒：@林小雨站在雨中',
    duration: 8,
    ...timestamps,
  }).returning().get()

  const rc = buildAgentRequestContext({ dramaId: drama.id, episodeId: ep.id, agentType: 'storyboard_optimizer' })
  const ctx: any = await (storyboardTools.readStoryboardContext.execute as any)({}, { requestContext: rc })
  const shot = ctx.existing_storyboards.find((x: any) => x.id === sb.id)
  assert.equal(shot.shot_type, '中景')
  assert.equal(shot.angle, '平视')
  assert.equal(shot.movement, '固定')
  assert.equal(shot.location, '旧街口')
  assert.equal(shot.time, '夜')
  assert.equal(shot.result, '林小雨转身')
  assert.equal(shot.description, sb.description)
  assert.equal(shot.video_prompt, sb.videoPrompt)
})

test('optimizer update_storyboard polishes content in place and locks bindings', async () => {
  const drama = db.insert(schema.dramas).values({ title: 'Optimizer Bind Drama', ...timestamps }).returning().get()
  const ep = db.insert(schema.episodes).values({
    dramaId: drama.id,
    episodeNumber: 1,
    title: 'EP1',
    scriptContent: '剧本内容',
    ...timestamps,
  }).returning().get()
  const character = db.insert(schema.characters).values({ dramaId: drama.id, name: '林小雨', ...timestamps }).returning().get()
  const otherChar = db.insert(schema.characters).values({ dramaId: drama.id, name: '陈默', ...timestamps }).returning().get()
  const scene = db.insert(schema.scenes).values({ dramaId: drama.id, location: '旧街口', time: '夜', prompt: '', ...timestamps }).returning().get()
  const otherScene = db.insert(schema.scenes).values({ dramaId: drama.id, location: '咖啡馆', time: '日', prompt: '', ...timestamps }).returning().get()
  const prop = db.insert(schema.props).values({ dramaId: drama.id, name: '怀表', ...timestamps }).returning().get()
  db.insert(schema.episodeCharacters).values({ episodeId: ep.id, characterId: character.id, createdAt: ts }).run()
  db.insert(schema.episodeScenes).values({ episodeId: ep.id, sceneId: scene.id, createdAt: ts }).run()
  db.insert(schema.episodeProps).values({ episodeId: ep.id, propId: prop.id, createdAt: ts }).run()

  const sb = db.insert(schema.storyboards).values({
    episodeId: ep.id,
    storyboardNumber: 1,
    sceneId: scene.id,
    shotType: '中景',
    description: '旧描述',
    videoPrompt: '旧提示词',
    duration: 8,
    ...timestamps,
  }).returning().get()
  db.insert(schema.storyboardCharacters).values({ storyboardId: sb.id, characterId: character.id }).run()
  db.insert(schema.storyboardProps).values({ storyboardId: sb.id, propId: prop.id }).run()

  const rc = buildAgentRequestContext({ dramaId: drama.id, episodeId: ep.id, agentType: 'storyboard_optimizer' })
  const res: any = await (storyboardTools.updateStoryboard.execute as any)({
    storyboard_id: sb.id,
    shot_type: '中近景 + 特写',
    angle: '仰视',
    movement: '慢推镜头',
    atmosphere: '霓虹冷光，雨丝细密',
    description: '【镜头1】@林小雨抬头，雨水顺着发梢滑落，她说：「你终于来了。」',
    video_prompt: '0-3秒：@林小雨站在雨夜街头抬头，中近景慢推。\n3-6秒：特写她湿润的眼睫。',
    duration: 12,
    // 模型误传的绑定字段：优化器必须忽略，保持绑定不变
    scene_id: otherScene.id,
    character_ids: [otherChar.id],
    prop_ids: [],
  }, { requestContext: rc })
  assert.match(res.message, /updated/)

  const row = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id)).get()!
  assert.equal(row.shotType, '中近景 + 特写')
  assert.equal(row.angle, '仰视')
  assert.equal(row.movement, '慢推镜头')
  assert.equal(row.atmosphere, '霓虹冷光，雨丝细密')
  assert.match(row.description!, /【镜头1】/)
  assert.match(row.videoPrompt!, /0-3秒/)
  assert.equal(row.duration, 12)
  assert.equal(row.sceneId, scene.id, 'scene binding must stay unchanged')
  const charLinks = db.select().from(schema.storyboardCharacters).where(eq(schema.storyboardCharacters.storyboardId, sb.id)).all()
  assert.deepEqual(charLinks.map(l => l.characterId), [character.id], 'character bindings must stay unchanged')
  const propLinks = db.select().from(schema.storyboardProps).where(eq(schema.storyboardProps.storyboardId, sb.id)).all()
  assert.deepEqual(propLinks.map(l => l.propId), [prop.id], 'prop bindings must stay unchanged')

  const epRow = db.select().from(schema.episodes).where(eq(schema.episodes.id, ep.id)).get()!
  assert.equal(epRow.duration, Math.ceil(12 / 60), 'episode duration aggregate should follow updated storyboard duration')

  // 非优化器（如 prompt_generator）仍可正常更新提示词
  const pgRc = buildAgentRequestContext({ dramaId: drama.id, episodeId: ep.id, agentType: 'prompt_generator' })
  await (storyboardTools.updateStoryboard.execute as any)({
    storyboard_id: sb.id,
    video_prompt: '更新后的提示词',
  }, { requestContext: pgRc })
  assert.equal(db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id)).get()!.videoPrompt, '更新后的提示词')
})

test('describeAgentToolStep distinguishes optimizer updates from prompt updates', () => {
  assert.equal(describeAgentToolStep('update_storyboard'), 'updating_storyboard')
  assert.equal(describeAgentToolStep('update_storyboard', 'prompt_generator'), 'updating_storyboard')
  assert.equal(describeAgentToolStep('update_storyboard', 'storyboard_optimizer'), 'optimizing_storyboard')
  assert.equal(describeAgentToolStep('updateStoryboard', 'storyboard_optimizer'), 'optimizing_storyboard')
})
