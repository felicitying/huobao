/**
 * 生成记录台账（generation_records）
 * ─────────────────────────────────────────────────────────────
 * 目的：每条生成任务（图片 / 视频）无论成功还是失败，都在终态时落一条不可丢的历史快照，
 * 供「设置 → 生成记录」随时查询。与 sys_task 的关系：
 *   - sys_task 是「任务当前状态表」，可在任务列表里被用户删除，也会被业务回收；
 *   - generation_records 是「历史台账」，按 task_id 唯一，只增不删（同任务再次落终态时更新快照）。
 * 记录里冗余保存当时的项目名、资产名、模型等文本快照，即使之后改名/删除项目也能查到。
 */
import { and, asc, count, desc, eq, like, or, type SQL } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'

type SysTaskRow = typeof schema.sysTask.$inferSelect

interface TaskRecordMeta {
  dramaTitle: string | null
  episodeId: number | null
  episodeNumber: number | null
  episodeTitle: string | null
  targetType: string | null
  targetId: number | null
  targetName: string | null
  storyboardNumber: number | null
}

function parseParams(raw: string | null | undefined): Record<string, any> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

async function episodeBrief(episodeId: number | null) {
  if (!episodeId) return { episodeId: null, episodeNumber: null, episodeTitle: null }
  const [ep] = await db
    .select({
      id: schema.episodes.id,
      episodeNumber: schema.episodes.episodeNumber,
      title: schema.episodes.title,
    })
    .from(schema.episodes)
    .where(eq(schema.episodes.id, episodeId))
  if (!ep) return { episodeId, episodeNumber: null, episodeTitle: null }
  return { episodeId: ep.id, episodeNumber: ep.episodeNumber ?? null, episodeTitle: ep.title ?? null }
}

/** 关联资产最近所属的一集（资产图不记 episode_id，用关联表倒推） */
async function latestEpisodeOfAsset(table: 'character' | 'scene' | 'prop', assetId: number): Promise<number | null> {
  try {
    if (table === 'character') {
      const [row] = await db.select({ episodeId: schema.episodeCharacters.episodeId })
        .from(schema.episodeCharacters).where(eq(schema.episodeCharacters.characterId, assetId))
        .orderBy(desc(schema.episodeCharacters.episodeId)).limit(1)
      return row?.episodeId ?? null
    }
    if (table === 'scene') {
      const [row] = await db.select({ episodeId: schema.episodeScenes.episodeId })
        .from(schema.episodeScenes).where(eq(schema.episodeScenes.sceneId, assetId))
        .orderBy(desc(schema.episodeScenes.episodeId)).limit(1)
      if (row?.episodeId) return row.episodeId
      const [sc] = await db.select({ episodeId: schema.scenes.episodeId })
        .from(schema.scenes).where(eq(schema.scenes.id, assetId)).limit(1)
      return sc?.episodeId ?? null
    }
    const [row] = await db.select({ episodeId: schema.episodeProps.episodeId })
      .from(schema.episodeProps).where(eq(schema.episodeProps.propId, assetId))
      .orderBy(desc(schema.episodeProps.episodeId)).limit(1)
    return row?.episodeId ?? null
  } catch {
    return null
  }
}

async function resolveTaskMeta(task: SysTaskRow): Promise<TaskRecordMeta> {
  const meta: TaskRecordMeta = {
    dramaTitle: null,
    episodeId: null,
    episodeNumber: null,
    episodeTitle: null,
    targetType: null,
    targetId: null,
    targetName: null,
    storyboardNumber: null,
  }
  if (task.dramaId) {
    const [d] = await db.select({ title: schema.dramas.title })
      .from(schema.dramas).where(eq(schema.dramas.id, task.dramaId)).limit(1)
    meta.dramaTitle = d?.title ?? null
  }
  const params = parseParams(task.params)
  let episodeId: number | null = null

  if (task.storyboardId) {
    meta.targetType = 'storyboard'
    meta.targetId = task.storyboardId
    const [sb] = await db.select({
      n: schema.storyboards.storyboardNumber,
      episodeId: schema.storyboards.episodeId,
    }).from(schema.storyboards).where(eq(schema.storyboards.id, task.storyboardId)).limit(1)
    meta.storyboardNumber = sb?.n ?? null
    meta.targetName = sb ? `分镜 #${sb.n}` : `分镜 #${task.storyboardId}`
    episodeId = sb?.episodeId ?? null
  } else if (task.stylingId || Number.isInteger(Number(params.stylingId))) {
    const stylingId = task.stylingId ?? Number(params.stylingId)
    meta.targetType = 'styling'
    meta.targetId = stylingId
    const [st] = await db.select({ name: schema.characterStylings.name, characterId: schema.characterStylings.characterId })
      .from(schema.characterStylings).where(eq(schema.characterStylings.id, stylingId)).limit(1)
    if (st) {
      const [ch] = await db.select({ name: schema.characters.name })
        .from(schema.characters).where(eq(schema.characters.id, st.characterId)).limit(1)
      meta.targetName = ch ? `${ch.name} · ${st.name}` : st.name
      episodeId = await latestEpisodeOfAsset('character', st.characterId)
    }
  } else if (task.characterId) {
    meta.targetType = 'character'
    meta.targetId = task.characterId
    const [ch] = await db.select({ name: schema.characters.name })
      .from(schema.characters).where(eq(schema.characters.id, task.characterId)).limit(1)
    meta.targetName = ch?.name ?? `角色 #${task.characterId}`
    episodeId = await latestEpisodeOfAsset('character', task.characterId)
  } else if (task.sceneId) {
    meta.targetType = 'scene'
    meta.targetId = task.sceneId
    const [sc] = await db.select({ location: schema.scenes.location })
      .from(schema.scenes).where(eq(schema.scenes.id, task.sceneId)).limit(1)
    meta.targetName = sc?.location ?? `场景 #${task.sceneId}`
    episodeId = await latestEpisodeOfAsset('scene', task.sceneId)
  } else if (task.propId) {
    meta.targetType = 'prop'
    meta.targetId = task.propId
    const [p] = await db.select({ name: schema.props.name })
      .from(schema.props).where(eq(schema.props.id, task.propId)).limit(1)
    meta.targetName = p?.name ?? `道具 #${task.propId}`
    episodeId = await latestEpisodeOfAsset('prop', task.propId)
  }
  if (episodeId) {
    const brief = await episodeBrief(episodeId)
    meta.episodeId = brief.episodeId
    meta.episodeNumber = brief.episodeNumber
    meta.episodeTitle = brief.episodeTitle
  }
  return meta
}

function computeDurationMs(task: SysTaskRow): number | null {
  const start = task.createdAt ? Date.parse(task.createdAt) : NaN
  const endRaw = task.completedAt || task.updatedAt
  const end = endRaw ? Date.parse(endRaw) : NaN
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null
  return end - start
}

/** 把某条已到终态（completed / failed）的 sys_task 写入台账；同一任务重复调用只更新快照 */
export async function recordTaskOutcome(taskId: number): Promise<void> {
  try {
    const [task] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId)).limit(1)
    if (!task) return
    if (task.status !== 'completed' && task.status !== 'failed') return
    const meta = await resolveTaskMeta(task)
    const ts = now()
    const snapshot = {
      type: task.type,
      status: task.status,
      provider: task.provider ?? null,
      model: task.model ?? null,
      dramaId: task.dramaId ?? null,
      dramaTitle: meta.dramaTitle,
      episodeId: meta.episodeId,
      episodeNumber: meta.episodeNumber,
      episodeTitle: meta.episodeTitle,
      targetType: meta.targetType,
      targetId: meta.targetId,
      targetName: meta.targetName,
      storyboardNumber: meta.storyboardNumber,
      prompt: task.prompt ?? null,
      resultUrl: task.resultUrl ?? null,
      localPath: task.localPath ?? null,
      errorCode: task.errorCode ?? null,
      errorMsg: task.errorMsg ?? null,
      costInfo: task.costInfo ?? null,
      createdAt: task.createdAt ?? null,
      completedAt: task.completedAt ?? null,
      durationMs: computeDurationMs(task),
      updatedAt: ts,
    }
    await db.insert(schema.generationRecords)
      .values({ taskId: task.id, recordedAt: ts, ...snapshot })
      .onConflictDoUpdate({ target: schema.generationRecords.taskId, set: snapshot })
  } catch (error: any) {
    // 台账写入失败不能影响生成主链路
    console.error('[generation-records] record failed:', taskId, error?.message || error)
  }
}

/** 启动时把 sys_task 里已到终态的历史任务补进台账（幂等，只补缺） */
export async function backfillGenerationRecords(): Promise<number> {
  try {
    const existing = await db.select({ taskId: schema.generationRecords.taskId }).from(schema.generationRecords)
    const known = new Set(existing.map(r => r.taskId))
    const rows = await db.select({ id: schema.sysTask.id, status: schema.sysTask.status }).from(schema.sysTask)
    let added = 0
    for (const row of rows) {
      if ((row.status === 'completed' || row.status === 'failed') && !known.has(row.id)) {
        await recordTaskOutcome(row.id)
        added++
      }
    }
    if (added > 0) console.log(`[generation-records] backfilled ${added} historical tasks`)
    return added
  } catch (error: any) {
    console.error('[generation-records] backfill failed:', error?.message || error)
    return 0
  }
}

function sanitizeKeyword(q: string): string {
  // SQLite LIKE：去掉通配符，避免用户输入 % / _ 变成全表匹配
  return q.replace(/[%_]/g, ' ').trim()
}

export interface GenerationRecordQuery {
  type?: string
  status?: string
  q?: string
  dramaId?: number
  page?: number
  pageSize?: number
  /** 排序方向：默认 desc（最新在前），asc 为最早在前 */
  order?: 'asc' | 'desc'
}

/** 设置页「生成记录」分页查询：按创建时间倒序，支持类型 / 状态 / 关键词 / 项目过滤 */
export async function listGenerationRecords(query: GenerationRecordQuery) {
  const records = schema.generationRecords
  const baseConditions: SQL[] = []
  if (query.type === 'image' || query.type === 'video') baseConditions.push(eq(records.type, query.type))
  if (query.dramaId && Number.isFinite(query.dramaId)) baseConditions.push(eq(records.dramaId, query.dramaId))
  const keyword = query.q ? sanitizeKeyword(query.q) : ''
  if (keyword) {
    const pattern = `%${keyword}%`
    baseConditions.push(or(
      like(records.dramaTitle, pattern),
      like(records.targetName, pattern),
      like(records.model, pattern),
      like(records.provider, pattern),
      like(records.prompt, pattern),
    )!)
  }

  const conditions = [...baseConditions]
  if (query.status === 'completed' || query.status === 'failed') conditions.push(eq(records.status, query.status))
  const where = conditions.length ? and(...conditions) : undefined
  const baseWhere = baseConditions.length ? and(...baseConditions) : undefined

  const page = Math.max(1, Math.floor(Number(query.page) || 1))
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(query.pageSize) || 20)))

  const orderBy = query.order === 'asc'
    ? [asc(records.createdAt), asc(records.id)]
    : [desc(records.createdAt), desc(records.id)]

  const [rows, totalRows, grouped] = await Promise.all([
    db.select().from(records)
      .where(where)
      .orderBy(...orderBy)
      .limit(pageSize).offset((page - 1) * pageSize),
    db.select({ n: count() }).from(records).where(where),
    db.select({ status: records.status, n: count() }).from(records).where(baseWhere).groupBy(records.status),
  ])

  const counts = { all: 0, completed: 0, failed: 0 }
  for (const g of grouped) {
    const n = Number(g.n) || 0
    counts.all += n
    if (g.status === 'completed') counts.completed += n
    else if (g.status === 'failed') counts.failed += n
  }

  const items = rows.map(row => ({
    ...row,
    cost: (() => { try { return row.costInfo ? JSON.parse(row.costInfo) : null } catch { return null } })(),
  }))

  return {
    items,
    total: Number(totalRows[0]?.n) || 0,
    page,
    pageSize,
    counts,
  }
}
