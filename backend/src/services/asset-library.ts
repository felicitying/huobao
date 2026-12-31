/**
 * 本地资产管理服务 — 汇总已落盘到 data/static 的图片/视频资产
 *
 * 数据来源（同一本地文件按相对路径去重合并，业务表引用优先于任务记录）：
 *  - 业务表：角色形象图、角色造型图、场景图、道具图、分镜首帧/尾帧/合成图、
 *            分镜视频、成片（video_merges / episodes.video_url）、封面（dramas / episodes.thumbnail）
 *  - sys_task.local_path：生图/生视频任务产物（未被业务表引用时仍作为历史生成资产展示）
 *  - 磁盘扫描 static/{images,videos,merged,uploads}：兜底未登记的本地上传/残留文件
 *
 * 数据库引用了但磁盘不存在的文件仍保留条目并标记 missing=true；缩略图/海报帧等派生文件不单独成条。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { getAbsolutePath, thumbPathFor } from '../utils/storage.js'
import { posterPathFor } from '../utils/video-poster.js'
import { now } from '../utils/response.js'

export type AssetMediaType = 'image' | 'video'
export type AssetSourceType =
  | 'character'
  | 'character_styling'
  | 'scene'
  | 'prop'
  | 'storyboard_image'
  | 'storyboard_video'
  | 'episode_video'
  | 'cover'
  | 'task'
  | 'upload'
  | 'other'

export interface AssetItem {
  id: string
  key: string
  type: AssetMediaType
  source_type: AssetSourceType
  name: string
  /** 是否仍被业务表（角色/场景/道具/分镜/成片等）引用；仅任务历史/上传/残留文件为 false */
  bound: boolean
  drama_id: number | null
  drama_title: string | null
  episode_id: number | null
  episode_number: number | null
  episode_title: string | null
  storyboard_id: number | null
  storyboard_number: number | null
  frame_type: string | null
  local_path: string
  url: string
  thumb_url: string | null
  poster_url: string | null
  file_size: number | null
  exists: boolean
  missing: boolean
  created_at: string | null
  model: string | null
  provider: string | null
  task_id: number | null
  task_type: 'image' | 'video' | null
}

export interface AssetListOptions {
  type?: AssetMediaType
  sourceType?: string
  dramaId?: number
  episodeId?: number
  q?: string
  includeMissing?: boolean
}

export interface AssetFacets {
  dramas: Array<{ id: number; title: string }>
  episodes: Array<{ id: number; drama_id: number; episode_number: number; title: string | null }>
  source_types: Array<{ type: AssetSourceType; count: number }>
}

export interface AssetListResult {
  items: AssetItem[]
  total: number
  summary: { total: number; images: number; videos: number; total_bytes: number; missing: number }
  facets: AssetFacets
}

export interface ClearedReference {
  table: string
  id: number
  field: string
}

export interface DeleteAssetResult {
  id: string
  local_path: string
  file_deleted: boolean
  companions_deleted: string[]
  freed_bytes: number
  cleared_references: ClearedReference[]
}

export class AssetDeleteError extends Error {
  constructor(message: string, public readonly code: 'not_found' | 'unsafe_path' | 'in_use') {
    super(message)
    this.name = 'AssetDeleteError'
  }
}

const SCAN_BUCKETS = ['images', 'videos', 'merged', 'uploads'] as const
const DELETABLE_BUCKETS = new Set<string>(SCAN_BUCKETS)
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif'])
const VIDEO_EXT = new Set(['.mp4', '.webm', '.mov', '.m4v'])

const FRAME_LABEL: Record<string, string> = {
  first_frame: '首帧',
  last_frame: '尾帧',
  composed: '合成图',
}

interface Candidate {
  rel: string
  type: AssetMediaType
  sourceType: AssetSourceType
  priority: number
  bound: boolean
  name: string
  dramaId?: number | null
  episodeId?: number | null
  storyboardId?: number | null
  storyboardNumber?: number | null
  frameType?: string | null
  model?: string | null
  provider?: string | null
  taskId?: number | null
  taskType?: 'image' | 'video' | null
  createdAt?: string | null
}

function normalizeStaticRef(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  let rel = raw.trim()
  if (!rel) return null
  if (rel.startsWith('/static/')) rel = rel.slice(1)
  rel = rel.split('?')[0].split('#')[0]
  if (!rel.startsWith('static/')) return null
  if (rel.includes('\\') || rel.includes('..') || rel.includes('\0')) return null
  return rel
}

function mediaTypeOfFile(filename: string): AssetMediaType | null {
  const ext = path.extname(filename).toLowerCase()
  if (IMAGE_EXT.has(ext)) return 'image'
  if (VIDEO_EXT.has(ext)) return 'video'
  return null
}

function isDerivedCompanion(filename: string): boolean {
  return /_thumb\.webp$/i.test(filename) || /_poster\.jpg$/i.test(filename)
}

function assetIdFor(rel: string): string {
  return crypto.createHash('sha1').update(rel).digest('base64url').slice(0, 16)
}

function padNum(n: number): string {
  return String(n).padStart(2, '0')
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

function imageFrameSlot(frameType: unknown): 'first_frame' | 'last_frame' | 'composed' {
  if (frameType === 'first_frame') return 'first_frame'
  if (frameType === 'last_frame') return 'last_frame'
  return 'composed'
}

function fileExists(rel: string): boolean {
  try {
    return fs.statSync(getAbsolutePath(rel)).isFile()
  } catch {
    return false
  }
}

function applyDerivedMedia(item: AssetItem): void {
  if (item.type === 'image') {
    const thumbRel = thumbPathFor(item.local_path)
    item.thumb_url = item.exists && fileExists(thumbRel) ? `/${thumbRel}` : null
    item.poster_url = null
    return
  }
  const posterRel = posterPathFor(item.local_path)
  const hasPoster = item.exists && fileExists(posterRel)
  item.poster_url = hasPoster ? `/${posterRel}` : null
  item.thumb_url = item.poster_url
}

/** 仅允许删除 static/{images,videos,merged,uploads} 下的普通文件，禁止路径穿越 */
export function isDeletableAssetPath(raw: string): boolean {
  const rel = normalizeStaticRef(raw)
  if (!rel || rel !== raw) return false
  const parts = rel.split('/')
  if (parts.length < 3) return false
  if (!DELETABLE_BUCKETS.has(parts[1])) return false
  const bucketRoot = path.resolve(getAbsolutePath(`static/${parts[1]}`))
  const abs = path.resolve(getAbsolutePath(rel))
  return abs.startsWith(bucketRoot + path.sep)
}

/** 汇总当前本地全部图片/视频资产（未过滤） */
export async function collectLocalAssets(): Promise<AssetItem[]> {
  const [dramas, episodes, characters, stylings, scenes, props, storyboards, merges, tasks] = await Promise.all([
    db.select().from(schema.dramas),
    db.select().from(schema.episodes),
    db.select().from(schema.characters),
    db.select().from(schema.characterStylings),
    db.select().from(schema.scenes),
    db.select().from(schema.props),
    db.select().from(schema.storyboards),
    db.select().from(schema.videoMerges),
    db.select().from(schema.sysTask),
  ])

  const dramaById = new Map(dramas.map(d => [d.id, d]))
  const episodeById = new Map(episodes.map(e => [e.id, e]))
  const characterById = new Map(characters.map(c => [c.id, c]))
  const stylingById = new Map(stylings.map(s => [s.id, s]))
  const sceneById = new Map(scenes.map(s => [s.id, s]))
  const propById = new Map(props.map(p => [p.id, p]))
  const storyboardById = new Map(storyboards.map(s => [s.id, s]))

  const activeDramaIds = new Set(dramas.filter(d => !d.deletedAt).map(d => d.id))
  const activeEpisodeIds = new Set(episodes.filter(e => !e.deletedAt && activeDramaIds.has(e.dramaId)).map(e => e.id))
  const activeCharacterIds = new Set(characters.filter(c => !c.deletedAt && activeDramaIds.has(c.dramaId)).map(c => c.id))

  const candidates: Candidate[] = []
  const add = (c: Candidate) => candidates.push(c)
  const addRefs = (refs: Array<string | null | undefined>, base: Omit<Candidate, 'rel'>) => {
    for (const rel of new Set(refs.map(normalizeStaticRef).filter((v): v is string => Boolean(v)))) {
      add({ ...base, rel })
    }
  }

  // ── 角色形象图 ──
  for (const c of characters) {
    if (c.deletedAt || !activeDramaIds.has(c.dramaId)) continue
    addRefs([c.imageUrl, c.localPath], {
      type: 'image', sourceType: 'character', priority: 20, bound: true,
      name: `角色 · ${c.name}`, dramaId: c.dramaId,
      createdAt: c.updatedAt || c.createdAt,
    })
  }

  // ── 角色造型图 ──
  for (const s of stylings) {
    if (s.deletedAt || !activeDramaIds.has(s.dramaId) || !activeCharacterIds.has(s.characterId)) continue
    const char = characterById.get(s.characterId)
    addRefs([s.imageUrl, s.localPath], {
      type: 'image', sourceType: 'character_styling', priority: 20, bound: true,
      name: `造型 · ${char?.name || '角色'} · ${s.name}`, dramaId: s.dramaId,
      createdAt: s.updatedAt || s.createdAt,
    })
  }

  // ── 场景图 ──
  for (const s of scenes) {
    if (s.deletedAt || !activeDramaIds.has(s.dramaId)) continue
    addRefs([s.imageUrl, s.localPath], {
      type: 'image', sourceType: 'scene', priority: 20, bound: true,
      name: `场景 · ${s.location}`, dramaId: s.dramaId,
      episodeId: s.episodeId && activeEpisodeIds.has(s.episodeId) ? s.episodeId : null,
      createdAt: s.updatedAt || s.createdAt,
    })
  }

  // ── 道具图 ──
  for (const p of props) {
    if (p.deletedAt || !activeDramaIds.has(p.dramaId)) continue
    addRefs([p.imageUrl, p.localPath], {
      type: 'image', sourceType: 'prop', priority: 20, bound: true,
      name: `道具 · ${p.name}`, dramaId: p.dramaId,
      createdAt: p.updatedAt || p.createdAt,
    })
  }

  // ── 分镜图 / 分镜视频 ──
  for (const sb of storyboards) {
    if (sb.deletedAt || !activeEpisodeIds.has(sb.episodeId)) continue
    const ep = episodeById.get(sb.episodeId)
    const base = {
      priority: 20, bound: true,
      dramaId: ep?.dramaId ?? null,
      episodeId: sb.episodeId,
      storyboardId: sb.id,
      storyboardNumber: sb.storyboardNumber,
      createdAt: sb.updatedAt || sb.createdAt,
    }
    const sbName = `分镜 ${padNum(sb.storyboardNumber)}`
    addRefs([sb.firstFrameImage], { ...base, type: 'image', sourceType: 'storyboard_image', frameType: 'first_frame', name: `${sbName} · ${FRAME_LABEL.first_frame}` })
    addRefs([sb.lastFrameImage], { ...base, type: 'image', sourceType: 'storyboard_image', frameType: 'last_frame', name: `${sbName} · ${FRAME_LABEL.last_frame}` })
    addRefs([sb.composedImage], { ...base, type: 'image', sourceType: 'storyboard_image', frameType: 'composed', name: `${sbName} · ${FRAME_LABEL.composed}` })
    addRefs([sb.videoUrl], { ...base, type: 'video', sourceType: 'storyboard_video', frameType: null, name: `${sbName} · 视频` })
    addRefs([sb.composedVideoUrl], { ...base, type: 'video', sourceType: 'storyboard_video', frameType: 'composed_video', name: `${sbName} · 合成视频` })
  }

  // ── 成片（拼接记录） ──
  for (const m of merges) {
    if (m.deletedAt) continue
    const ep = m.episodeId ? episodeById.get(m.episodeId) : null
    if (m.episodeId && ep && (ep.deletedAt || !activeDramaIds.has(ep.dramaId))) continue
    const dramaId = m.dramaId ?? ep?.dramaId ?? null
    const name = ep ? `成片 · 第 ${ep.episodeNumber} 集` : `成片 · ${m.title || `合并视频 #${m.id}`}`
    addRefs([m.mergedUrl], {
      type: 'video', sourceType: 'episode_video', priority: 22, bound: true,
      name, dramaId,
      episodeId: ep?.id ?? null,
      model: m.model, provider: m.provider,
      createdAt: m.completedAt || m.createdAt,
    })
  }

  // ── 成片（剧集 video_url）/ 封面 ──
  for (const ep of episodes) {
    if (ep.deletedAt || !activeDramaIds.has(ep.dramaId)) continue
    addRefs([ep.videoUrl], {
      type: 'video', sourceType: 'episode_video', priority: 21, bound: true,
      name: `成片 · 第 ${ep.episodeNumber} 集`, dramaId: ep.dramaId, episodeId: ep.id,
      createdAt: ep.updatedAt || ep.createdAt,
    })
    addRefs([ep.thumbnail], {
      type: 'image', sourceType: 'cover', priority: 15, bound: true,
      name: `封面 · 第 ${ep.episodeNumber} 集`, dramaId: ep.dramaId, episodeId: ep.id,
      createdAt: ep.updatedAt || ep.createdAt,
    })
  }
  for (const d of dramas) {
    if (d.deletedAt) continue
    addRefs([d.thumbnail], {
      type: 'image', sourceType: 'cover', priority: 15, bound: true,
      name: `封面 · ${d.title}`, dramaId: d.id,
      createdAt: d.updatedAt || d.createdAt,
    })
  }

  // ── sys_task 落盘产物 ──
  for (const t of tasks) {
    const rel = normalizeStaticRef(t.localPath)
    if (!rel) continue
    const type: AssetMediaType = t.type === 'video' ? 'video' : 'image'
    const params = parseParams(t.params)
    let sourceType: AssetSourceType = 'task'
    let name = `${type === 'video' ? '生视频任务' : '生图任务'} #${t.id}`
    let dramaId: number | null = t.dramaId ?? null
    let episodeId: number | null = null
    let storyboardId: number | null = null
    let storyboardNumber: number | null = null
    let frameType: string | null = null

    const stylingId = t.stylingId ?? (Number.isInteger(Number(params.stylingId)) && Number(params.stylingId) > 0 ? Number(params.stylingId) : null)
    const styling = stylingId ? stylingById.get(stylingId) : null
    if (styling) {
      const char = characterById.get(styling.characterId)
      sourceType = 'character_styling'
      name = `造型 · ${char?.name || '角色'} · ${styling.name}`
      dramaId = dramaId ?? styling.dramaId
    } else if (t.characterId && characterById.has(t.characterId)) {
      const char = characterById.get(t.characterId)!
      sourceType = 'character'
      name = `角色 · ${char.name}`
      dramaId = dramaId ?? char.dramaId
    } else if (t.sceneId && sceneById.has(t.sceneId)) {
      const scene = sceneById.get(t.sceneId)!
      sourceType = 'scene'
      name = `场景 · ${scene.location}`
      dramaId = dramaId ?? scene.dramaId
    } else if (t.propId && propById.has(t.propId)) {
      const prop = propById.get(t.propId)!
      sourceType = 'prop'
      name = `道具 · ${prop.name}`
      dramaId = dramaId ?? prop.dramaId
    } else if (t.storyboardId && storyboardById.has(t.storyboardId)) {
      const sb = storyboardById.get(t.storyboardId)!
      const ep = episodeById.get(sb.episodeId)
      storyboardId = sb.id
      storyboardNumber = sb.storyboardNumber
      episodeId = sb.episodeId
      dramaId = dramaId ?? ep?.dramaId ?? null
      if (type === 'video') {
        sourceType = 'storyboard_video'
        name = `分镜 ${padNum(sb.storyboardNumber)} · 视频`
      } else {
        const slot = imageFrameSlot(params.frameType)
        frameType = slot
        sourceType = 'storyboard_image'
        name = `分镜 ${padNum(sb.storyboardNumber)} · ${FRAME_LABEL[slot]}`
      }
    }

    add({
      rel, type, sourceType, priority: 10, bound: false, name,
      dramaId, episodeId, storyboardId, storyboardNumber, frameType,
      model: t.model ?? null, provider: t.provider ?? null,
      taskId: t.id, taskType: type,
      createdAt: t.completedAt || t.createdAt,
    })
  }

  // 业务表/任务引用按优先级降序折叠；同路径合并为一条
  candidates.sort((a, b) => b.priority - a.priority)
  const map = new Map<string, AssetItem>()
  for (const c of candidates) {
    const existing = map.get(c.rel)
    if (!existing) {
      const drama = c.dramaId != null ? dramaById.get(c.dramaId) : null
      const ep = c.episodeId != null ? episodeById.get(c.episodeId) : null
      map.set(c.rel, {
        id: assetIdFor(c.rel),
        key: c.rel,
        type: c.type,
        source_type: c.sourceType,
        name: c.name,
        bound: c.bound,
        drama_id: c.dramaId ?? null,
        drama_title: drama?.title ?? null,
        episode_id: c.episodeId ?? null,
        episode_number: ep?.episodeNumber ?? null,
        episode_title: ep?.title ?? null,
        storyboard_id: c.storyboardId ?? null,
        storyboard_number: c.storyboardNumber ?? null,
        frame_type: c.frameType ?? null,
        local_path: c.rel,
        url: `/${c.rel}`,
        thumb_url: null,
        poster_url: null,
        file_size: null,
        exists: false,
        missing: true,
        created_at: c.createdAt ?? null,
        model: c.model ?? null,
        provider: c.provider ?? null,
        task_id: c.taskId ?? null,
        task_type: c.taskType ?? null,
      })
      continue
    }
    existing.bound = existing.bound || c.bound
    if (existing.drama_id == null && c.dramaId != null) {
      existing.drama_id = c.dramaId
      existing.drama_title = dramaById.get(c.dramaId)?.title ?? null
    }
    if (existing.episode_id == null && c.episodeId != null) {
      const ep = episodeById.get(c.episodeId)
      existing.episode_id = c.episodeId
      existing.episode_number = ep?.episodeNumber ?? null
      existing.episode_title = ep?.title ?? null
    }
    if (existing.storyboard_id == null && c.storyboardId != null) {
      existing.storyboard_id = c.storyboardId
      existing.storyboard_number = c.storyboardNumber ?? null
      existing.frame_type = c.frameType ?? existing.frame_type
    }
    if (c.taskId != null && existing.task_id == null) {
      existing.task_id = c.taskId
      existing.task_type = c.taskType ?? null
      if (c.model) existing.model = c.model
      if (c.provider) existing.provider = c.provider
      if (c.createdAt) existing.created_at = c.createdAt
    }
    if (!existing.model && c.model) existing.model = c.model
    if (!existing.provider && c.provider) existing.provider = c.provider
    if (!existing.created_at && c.createdAt) existing.created_at = c.createdAt
  }

  // 磁盘扫描：补全存在性/大小/时间，并纳入未登记的本地上传与残留文件
  const scanned = new Set<string>()
  for (const bucket of SCAN_BUCKETS) {
    const bucketRel = `static/${bucket}`
    const absDir = getAbsolutePath(bucketRel)
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue
      const name = entry.name
      if (name.startsWith('.') || name.endsWith('.part') || isDerivedCompanion(name)) continue
      const type = mediaTypeOfFile(name)
      if (!type) continue
      const rel = `${bucketRel}/${name}`
      let st: fs.Stats
      try {
        st = fs.statSync(path.join(absDir, name))
      } catch {
        continue
      }
      scanned.add(rel)
      let item = map.get(rel)
      if (!item) {
        const upload = bucket === 'uploads'
        item = {
          id: assetIdFor(rel),
          key: rel,
          type,
          source_type: upload ? 'upload' : 'other',
          name,
          bound: false,
          drama_id: null, drama_title: null,
          episode_id: null, episode_number: null, episode_title: null,
          storyboard_id: null, storyboard_number: null, frame_type: null,
          local_path: rel,
          url: `/${rel}`,
          thumb_url: null, poster_url: null,
          file_size: st.size,
          exists: true, missing: false,
          created_at: st.mtime.toISOString(),
          model: null, provider: null, task_id: null, task_type: null,
        }
        map.set(rel, item)
      }
      item.exists = true
      item.missing = false
      item.file_size = st.size
      if (!item.created_at) item.created_at = st.mtime.toISOString()
    }
  }

  for (const item of map.values()) {
    if (!scanned.has(item.local_path)) {
      try {
        const st = fs.statSync(getAbsolutePath(item.local_path))
        if (st.isFile()) {
          item.exists = true
          item.missing = false
          item.file_size = st.size
          if (!item.created_at) item.created_at = st.mtime.toISOString()
        }
      } catch { /* 文件缺失：保留条目并标记 missing */ }
    }
    applyDerivedMedia(item)
  }

  return Array.from(map.values()).sort((a, b) => {
    const ta = a.created_at || ''
    const tb = b.created_at || ''
    if (ta !== tb) return tb.localeCompare(ta)
    return a.name.localeCompare(b.name, 'zh-CN')
  })
}

export async function listAssets(options: AssetListOptions = {}): Promise<AssetListResult> {
  const all = await collectLocalAssets()
  const q = (options.q || '').trim().toLowerCase()
  const items = all.filter(item => {
    if (options.type && item.type !== options.type) return false
    if (options.sourceType && item.source_type !== options.sourceType) return false
    if (options.dramaId && item.drama_id !== options.dramaId) return false
    if (options.episodeId && item.episode_id !== options.episodeId) return false
    if (options.includeMissing === false && item.missing) return false
    if (q) {
      const hay = [item.name, item.local_path, item.drama_title, item.model, item.provider, item.source_type]
        .filter(Boolean).join(' ').toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })

  const dramas = new Map<number, string>()
  const episodes = new Map<number, { id: number; drama_id: number; episode_number: number; title: string | null }>()
  const sourceCounts = new Map<AssetSourceType, number>()
  for (const item of items) {
    if (item.drama_id != null && item.drama_title) dramas.set(item.drama_id, item.drama_title)
    if (item.episode_id != null && item.drama_id != null && item.episode_number != null) {
      episodes.set(item.episode_id, {
        id: item.episode_id,
        drama_id: item.drama_id,
        episode_number: item.episode_number,
        title: item.episode_title,
      })
    }
    sourceCounts.set(item.source_type, (sourceCounts.get(item.source_type) || 0) + 1)
  }

  return {
    items,
    total: items.length,
    summary: {
      total: items.length,
      images: items.filter(i => i.type === 'image').length,
      videos: items.filter(i => i.type === 'video').length,
      total_bytes: items.reduce((sum, i) => sum + (i.file_size || 0), 0),
      missing: items.filter(i => i.missing).length,
    },
    facets: {
      dramas: Array.from(dramas, ([id, title]) => ({ id, title })).sort((a, b) => a.id - b.id),
      episodes: Array.from(episodes.values()).sort((a, b) => a.drama_id - b.drama_id || a.episode_number - b.episode_number),
      source_types: Array.from(sourceCounts, ([type, count]) => ({ type, count })),
    },
  }
}

export async function getAsset(id: string): Promise<AssetItem | null> {
  const all = await collectLocalAssets()
  return all.find(item => item.id === id) || null
}

/**
 * 删除本地资产：删除物理文件（含缩略图/海报帧）并清空各业务表与任务记录中的本地路径引用。
 * 调用方必须先取得用户确认（路由层要求 confirm=1）。
 */
export async function deleteAsset(id: string): Promise<DeleteAssetResult> {
  const all = await collectLocalAssets()
  const item = all.find(i => i.id === id)
  if (!item) throw new AssetDeleteError('资产不存在', 'not_found')

  const rel = item.local_path
  if (!isDeletableAssetPath(rel)) {
    throw new AssetDeleteError('仅支持删除本地静态媒体目录下的资产文件', 'unsafe_path')
  }

  const tasks = await db.select().from(schema.sysTask)
  const busy = tasks.some(t => t.status === 'processing' && normalizeStaticRef(t.localPath) === rel)
  if (busy) throw new AssetDeleteError('该资产正被生成任务使用，请等待任务完成后再删除', 'in_use')

  const ts = now()
  const cleared: ClearedReference[] = []
  const matches = (raw: unknown) => normalizeStaticRef(raw) === rel

  for (const row of await db.select().from(schema.characters)) {
    const patch: Record<string, any> = {}
    if (matches(row.imageUrl)) { patch.imageUrl = null; cleared.push({ table: 'characters', id: row.id, field: 'image_url' }) }
    if (matches(row.localPath)) { patch.localPath = null; cleared.push({ table: 'characters', id: row.id, field: 'local_path' }) }
    if (Object.keys(patch).length) await db.update(schema.characters).set({ ...patch, updatedAt: ts }).where(eq(schema.characters.id, row.id))
  }

  for (const row of await db.select().from(schema.characterStylings)) {
    const patch: Record<string, any> = {}
    if (matches(row.imageUrl)) { patch.imageUrl = null; cleared.push({ table: 'character_stylings', id: row.id, field: 'image_url' }) }
    if (matches(row.localPath)) { patch.localPath = null; cleared.push({ table: 'character_stylings', id: row.id, field: 'local_path' }) }
    if (Object.keys(patch).length) await db.update(schema.characterStylings).set({ ...patch, updatedAt: ts }).where(eq(schema.characterStylings.id, row.id))
  }

  for (const row of await db.select().from(schema.scenes)) {
    const patch: Record<string, any> = {}
    if (matches(row.imageUrl)) { patch.imageUrl = null; cleared.push({ table: 'scenes', id: row.id, field: 'image_url' }) }
    if (matches(row.localPath)) { patch.localPath = null; cleared.push({ table: 'scenes', id: row.id, field: 'local_path' }) }
    if (Object.keys(patch).length) await db.update(schema.scenes).set({ ...patch, updatedAt: ts }).where(eq(schema.scenes.id, row.id))
  }

  for (const row of await db.select().from(schema.props)) {
    const patch: Record<string, any> = {}
    if (matches(row.imageUrl)) { patch.imageUrl = null; cleared.push({ table: 'props', id: row.id, field: 'image_url' }) }
    if (matches(row.localPath)) { patch.localPath = null; cleared.push({ table: 'props', id: row.id, field: 'local_path' }) }
    if (Object.keys(patch).length) await db.update(schema.props).set({ ...patch, updatedAt: ts }).where(eq(schema.props.id, row.id))
  }

  for (const row of await db.select().from(schema.storyboards)) {
    const patch: Record<string, any> = {}
    if (matches(row.firstFrameImage)) { patch.firstFrameImage = null; cleared.push({ table: 'storyboards', id: row.id, field: 'first_frame_image' }) }
    if (matches(row.lastFrameImage)) { patch.lastFrameImage = null; cleared.push({ table: 'storyboards', id: row.id, field: 'last_frame_image' }) }
    if (matches(row.composedImage)) { patch.composedImage = null; cleared.push({ table: 'storyboards', id: row.id, field: 'composed_image' }) }
    if (matches(row.videoUrl)) { patch.videoUrl = null; cleared.push({ table: 'storyboards', id: row.id, field: 'video_url' }) }
    if (matches(row.composedVideoUrl)) { patch.composedVideoUrl = null; cleared.push({ table: 'storyboards', id: row.id, field: 'composed_video_url' }) }
    if (Object.keys(patch).length) await db.update(schema.storyboards).set({ ...patch, updatedAt: ts }).where(eq(schema.storyboards.id, row.id))
  }

  for (const row of await db.select().from(schema.episodes)) {
    const patch: Record<string, any> = {}
    if (matches(row.videoUrl)) { patch.videoUrl = null; cleared.push({ table: 'episodes', id: row.id, field: 'video_url' }) }
    if (matches(row.thumbnail)) { patch.thumbnail = null; cleared.push({ table: 'episodes', id: row.id, field: 'thumbnail' }) }
    if (Object.keys(patch).length) await db.update(schema.episodes).set({ ...patch, updatedAt: ts }).where(eq(schema.episodes.id, row.id))
  }

  for (const row of await db.select().from(schema.dramas)) {
    if (matches(row.thumbnail)) {
      await db.update(schema.dramas).set({ thumbnail: null, updatedAt: ts }).where(eq(schema.dramas.id, row.id))
      cleared.push({ table: 'dramas', id: row.id, field: 'thumbnail' })
    }
  }

  for (const row of await db.select().from(schema.videoMerges)) {
    if (matches(row.mergedUrl)) {
      await db.update(schema.videoMerges)
        .set({ mergedUrl: null, status: 'deleted', deletedAt: ts })
        .where(eq(schema.videoMerges.id, row.id))
      cleared.push({ table: 'video_merges', id: row.id, field: 'merged_url' })
    }
  }

  for (const row of await db.select().from(schema.sysTask)) {
    if (matches(row.localPath)) {
      await db.update(schema.sysTask).set({ localPath: null, updatedAt: ts }).where(eq(schema.sysTask.id, row.id))
      cleared.push({ table: 'sys_task', id: row.id, field: 'local_path' })
    }
  }

  for (const row of await db.select().from(schema.assets)) {
    if (row.deletedAt) continue
    const patch: Record<string, any> = {}
    if (matches(row.url)) { patch.url = null; cleared.push({ table: 'assets', id: row.id, field: 'url' }) }
    if (matches(row.thumbnailUrl)) { patch.thumbnailUrl = null; cleared.push({ table: 'assets', id: row.id, field: 'thumbnail_url' }) }
    if (matches(row.localPath)) { patch.localPath = null; cleared.push({ table: 'assets', id: row.id, field: 'local_path' }) }
    if (Object.keys(patch).length) await db.update(schema.assets).set({ ...patch, updatedAt: ts }).where(eq(schema.assets.id, row.id))
  }

  const companions = [thumbPathFor(rel), posterPathFor(rel)]
  const targets = [rel, ...companions].filter((candidate, index) => index === 0 || (isDeletableAssetPath(candidate) && fs.existsSync(getAbsolutePath(candidate))))
  let fileDeleted = false
  let freedBytes = 0
  const companionsDeleted: string[] = []
  for (const target of targets) {
    const abs = getAbsolutePath(target)
    try {
      const st = fs.statSync(abs)
      if (!st.isFile()) continue
      fs.rmSync(abs, { force: true })
      freedBytes += st.size
      if (target === rel) fileDeleted = true
      else companionsDeleted.push(target)
    } catch { /* 文件已不存在：仍继续清理引用 */ }
  }

  return {
    id,
    local_path: rel,
    file_deleted: fileDeleted,
    companions_deleted: companionsDeleted,
    freed_bytes: freedBytes,
    cleared_references: cleared,
  }
}
