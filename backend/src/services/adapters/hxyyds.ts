/**
 * hxyyds 通用聚合 API 适配器（图片 + 视频）
 *
 * 提交图片: POST {base}/api/v1/images/generations
 * 提交视频: POST {base}/api/v1/video/generations
 * 轮询任务: GET  {base}/api/v1/tasks/{task_id}
 * 上传素材: POST {base}/api/v1/files  (multipart 字段 file)
 * 模型目录: GET  {base}/api/v1/models
 *
 * 响应统一包裹 { code, message, data }，code === 200 表示请求成功；
 * 生成任务为异步：data.status 0 等待 / 3 处理中 / 4 等待同步 / 6 中转中 / 1 成功 / 2 失败。
 * 参考图/音频/视频只接受公网 URL，因此 data URL、本地 /static 参考素材会先上传到 /api/v1/files。
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import type {
  AIConfig,
  ImageGenerationRecord,
  ImageGenResponse,
  ImagePollResponse,
  ImageProviderAdapter,
  ProviderRequest,
  VideoGenerationRecord,
  VideoGenResponse,
  VideoPollResponse,
  VideoProviderAdapter,
} from './types'
import { STORAGE_ROOT } from '../../utils/paths'
import { joinProviderUrl } from './url'
import { applyExtraHeaders, finalizeProviderRequest } from './request-extra'

// ─── 基础工具 ─────────────────────────────────────────────────────

/** 拼接 hxyyds API 地址，兼容用户填写的根域名 / 带 /api / 带 /api/v1 的 Base URL */
export function buildHxyUrl(baseUrl: string, suffix: string): string {
  const base = String(baseUrl || '').trim().replace(/\/+$/, '')
  const cleanSuffix = suffix.startsWith('/') ? suffix : `/${suffix}`
  if (/\/api\/v1$/i.test(base)) return `${base}${cleanSuffix}`
  if (/\/api$/i.test(base)) return `${base}/v1${cleanSuffix}`
  return joinProviderUrl(base, '/api/v1', cleanSuffix)
}

function authHeaders(config: AIConfig, withJson = false): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.apiKey || ''}`,
  }
  if (withJson) headers['Content-Type'] = 'application/json'
  return headers
}

/** 解包统一响应 { code, message, data }；code !== 200 时抛出上游错误信息 */
export function unwrapHxyEnvelope(result: any): any {
  if (result && typeof result === 'object' && !Array.isArray(result) && 'code' in result && ('data' in result || 'message' in result || 'success' in result)) {
    const code = Number(result.code)
    if (Number.isFinite(code) && code !== 200) {
      const msg = result.message || result.msg || result.error || '请求失败'
      throw new Error(`hxyyds API 错误 (${code}): ${msg}`)
    }
    return result.data ?? result
  }
  return result
}

function parseStringArray(raw: string | null | undefined): string[] {
  const text = String(raw || '').trim()
  if (!text) return []
  try {
    const parsed = JSON.parse(text)
    if (Array.isArray(parsed)) {
      return parsed.map(item => String(item || '').trim()).filter(Boolean)
    }
    if (typeof parsed === 'string') return parsed.trim() ? [parsed.trim()] : []
  } catch {
    // 非 JSON 字符串按单个地址处理
  }
  return [text]
}

// 媒体地址字段按优先级排列；真实成功响应示例：
// data = { task_id, status: 1, status_name: '成功', result: '["https://.../out.png"]' }
const MEDIA_URL_KEYS = [
  'image_url', 'imageUrl', 'video_url', 'videoUrl',
  'result', 'results', 'url', 'urls',
  'images', 'image', 'videos', 'video',
  'media', 'files', 'file_url', 'fileUrl',
  'output', 'outputs', 'data', 'list', 'items',
]

const NON_MEDIA_KEYS = new Set([
  'code', 'message', 'msg', 'success', 'timestamp', 'status', 'status_name',
  'task_id', 'taskId', 'id', 'model', 'model_id', 'prompt', 'error', 'error_message',
  'error_msg', 'error_code', 'fail_reason', 'reason', 'create_time', 'created_at', 'updated_at',
  'points_cost', 'is_draft', 'duration', 'seconds', 'video_duration', 'resolution', 'size',
  'input', 'reference', 'reference_image', 'reference_images', 'reference_video', 'reference_videos',
  'reference_audio', 'reference_audios', 'frame_start', 'frame_end', 'first_frame', 'last_frame',
])

function parseJsonLike(text: string): any {
  const trimmed = text.trim()
  if (!/^[\[{"]/.test(trimmed)) return undefined
  try {
    return JSON.parse(trimmed)
  } catch {
    return undefined
  }
}

function collectMediaUrls(value: any, out: string[], depth = 0, seen = new Set<any>()): void {
  if (out.length || depth > 8 || value === null || value === undefined) return
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return
    if (/^data:/i.test(text)) {
      out.push(text)
      return
    }
    if (/^https?:\/\/\S+$/i.test(text) && !/[|"'<>\[\]]/.test(text)) {
      out.push(text)
      return
    }
    const parsed = parseJsonLike(text)
    if (parsed !== undefined && parsed !== text) {
      collectMediaUrls(parsed, out, depth + 1, seen)
      if (out.length) return
    }
    // 兼容 JSON 解析失败/带引号包裹/多地址拼接：提取文本中的第一个合法地址
    const embedded = /(?:https?:\/\/|data:)[^\s"'<>|\]\[,{}\\]+/.exec(text)
    if (embedded) out.push(embedded[0])
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectMediaUrls(item, out, depth + 1, seen)
      if (out.length) return
    }
    return
  }
  if (typeof value === 'object') {
    if (seen.has(value)) return
    seen.add(value)
    for (const key of MEDIA_URL_KEYS) {
      if (key in value) {
        collectMediaUrls(value[key], out, depth + 1, seen)
        if (out.length) return
      }
    }
    for (const [key, nested] of Object.entries(value)) {
      if (NON_MEDIA_KEYS.has(key) || MEDIA_URL_KEYS.includes(key)) continue
      if (/^(input|reference|first_frame|last_frame|frame_start|frame_end)/i.test(key)) continue
      collectMediaUrls(nested, out, depth + 1, seen)
      if (out.length) return
    }
  }
}

function firstMediaUrl(value: any): string | undefined {
  const out: string[] = []
  collectMediaUrls(value, out)
  return out[0]
}

type HxyTaskState = 'pending' | 'processing' | 'success' | 'failed' | 'unknown'

function normalizeHxyStatus(raw: any): HxyTaskState {
  if (raw === null || raw === undefined) return 'unknown'
  if (typeof raw === 'number') {
    if (raw === 1) return 'success'
    if (raw === 2) return 'failed'
    if (raw === 0) return 'pending'
    if (raw === 3 || raw === 4 || raw === 6) return 'processing'
    return 'unknown'
  }
  const text = String(raw).trim().toLowerCase()
  if (!text) return 'unknown'
  if (['1', 'success', 'succeeded', 'successful', 'completed', 'complete', 'done', 'finished', 'ok', '成功', '已完成', '完成'].includes(text)) return 'success'
  if (['2', 'failed', 'fail', 'failure', 'error', 'canceled', 'cancelled', '失败', '已失败'].includes(text)) return 'failed'
  if (['0', 'pending', 'queued', 'queue', 'waiting', 'wait', 'created', 'submitted', '等待', '等待处理', '排队中', '排队'].includes(text)) return 'pending'
  if (['3', '4', '6', 'processing', 'process', 'running', 'in_progress', 'in-progress', 'generating', 'transferring', 'syncing', '中转中', '处理中', '生成中', '等待同步'].includes(text)) return 'processing'
  const numeric = Number(text)
  if (Number.isFinite(numeric)) return normalizeHxyStatus(numeric)
  return 'unknown'
}

function isHxyTransferringStatus(raw: any): boolean {
  const text = String(raw ?? '').trim().toLowerCase()
  return ['4', '6', 'transferring', 'syncing', '中转中', '等待同步'].includes(text)
}

function hxyDataObject(data: any): any {
  if (typeof data === 'string') {
    const parsed = parseJsonLike(data)
    if (parsed && typeof parsed === 'object') return parsed
    return {}
  }
  return data && typeof data === 'object' ? data : {}
}

function hxyRawStatus(src: any, result: any): any {
  return src?.status ?? src?.task_status ?? src?.taskStatus ?? src?.state ?? result?.status ?? src?.status_name ?? result?.status_name
}

function errorMessageFrom(data: any, raw?: any): string {
  const src = data && typeof data === 'object' ? data : {}
  const candidates = [
    src.error, src.error_message, src.errorMessage, src.error_msg, src.errorMsg,
    src.fail_reason, src.failReason, src.reason, src.message, src.msg,
    raw?.error, raw?.error_message, raw?.errorMessage, raw?.fail_reason,
  ]
  for (const item of candidates) {
    if (!item) continue
    if (typeof item === 'string') {
      if (item.trim()) return item.trim()
      continue
    }
    if (typeof item === 'object') {
      const nested = item.message ?? item.msg ?? item.error ?? item.reason
      if (typeof nested === 'string' && nested.trim()) return nested.trim()
      try { return JSON.stringify(item) } catch { /* ignore */ }
    }
  }
  for (const item of [raw?.message, raw?.msg]) {
    if (typeof item === 'string' && item.trim() && !/^(操作成功|success|ok)$/i.test(item.trim())) return item.trim()
  }
  return 'hxyyds 任务生成失败'
}

// ─── 参考素材上传（data URL / 本地 static → /api/v1/files） ────────

const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
}

function extFromName(name: string | undefined): string {
  const ext = path.extname(String(name || '')).replace(/^\./, '').toLowerCase()
  return ext && ext.length <= 5 ? ext : ''
}

async function readReferenceFile(value: string): Promise<{ bytes: Buffer; mime: string; ext: string } | null> {
  if (/^https?:\/\//i.test(value)) return null

  if (/^data:/i.test(value)) {
    const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/i.exec(value)
    if (!match) throw new Error('hxyyds 参考素材 data URL 格式无效')
    const mime = (match[1] || 'application/octet-stream').trim().toLowerCase()
    const isBase64 = Boolean(match[2])
    let bytes: Buffer
    try {
      bytes = isBase64 ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]), 'utf8')
    } catch {
      throw new Error('hxyyds 参考素材 data URL 解码失败')
    }
    if (!bytes.length) throw new Error('hxyyds 参考素材内容为空')
    const ext = MIME_EXT[mime] || (mime.startsWith('image/') ? mime.split('/')[1] : 'bin') || 'bin'
    return { bytes, mime, ext }
  }

  if (/^\/?static\//i.test(value)) {
    const relative = value.replace(/^\/+/, '').replace(/^static\//i, '')
    const root = path.resolve(STORAGE_ROOT)
    const abs = path.resolve(root, relative)
    if (abs !== root && !abs.startsWith(root + path.sep)) throw new Error('hxyyds 参考素材本地路径无效')
    let bytes: Buffer
    try {
      bytes = await fs.readFile(abs)
    } catch {
      throw new Error(`hxyyds 参考素材本地文件不存在: ${value}`)
    }
    const ext = extFromName(abs) || 'bin'
    const mime = Object.entries(MIME_EXT).find(([, e]) => e === ext)?.[0]
      || (ext === 'jpg' ? 'image/jpeg' : ext === 'png' ? 'image/png' : 'application/octet-stream')
    return { bytes, mime, ext }
  }

  return null
}

async function uploadHxyReference(config: AIConfig, value: string, index: number): Promise<string> {
  const raw = String(value || '').trim()
  if (!raw) throw new Error('hxyyds 参考素材地址为空')
  if (/^https?:\/\//i.test(raw)) return raw

  const file = await readReferenceFile(raw)
  if (!file) throw new Error('hxyyds 参考素材仅支持公网 URL、data URL 或本地 static 路径')

  const form = new FormData()
  const blob = new Blob([new Uint8Array(file.bytes)], { type: file.mime })
  form.append('file', blob, `reference-${index + 1}.${file.ext}`)

  const resp = await fetch(buildHxyUrl(config.baseUrl, '/files'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.apiKey || ''}` },
    body: form,
    signal: AbortSignal.timeout(60_000),
  })
  if (!resp.ok) {
    const detail = (await resp.text().catch(() => '')).slice(0, 200)
    throw new Error(`hxyyds 参考素材上传失败 (HTTP ${resp.status})${detail ? `: ${detail}` : ''}`)
  }
  const json = await resp.json().catch(() => null)
  const data = unwrapHxyEnvelope(json)
  const url = data?.url || data?.file_url || data?.fileUrl
  if (!url || typeof url !== 'string') throw new Error('hxyyds 参考素材上传成功但未返回 URL')
  return url
}

async function uploadHxyReferences(config: AIConfig, refs: string[]): Promise<string[]> {
  const unique = Array.from(new Set(refs.map(item => String(item || '').trim()).filter(Boolean)))
  if (!unique.length) return []
  return Promise.all(unique.map((ref, index) => uploadHxyReference(config, ref, index)))
}

// ─── 视频模型能力（GET /api/v1/models，5 分钟缓存，只读免费） ──────

interface HxyModelInfo {
  model_id?: number | string
  model?: string
  resolution?: string[]
  seconds?: number[]
  size?: string[]
  support_frame_start_end?: boolean | null
  support_reference_image?: boolean | null
  support_reference_audio?: boolean | null
  support_reference_video?: boolean | null
  max_reference_images?: number | null
  max_reference_audios?: number | null
  max_reference_videos?: number | null
  [key: string]: any
}

const modelCatalogCache = new Map<string, { at: number; list: HxyModelInfo[] }>()
const MODEL_CACHE_TTL_MS = 5 * 60_000

function parseNumberList(value: any): number[] {
  if (!Array.isArray(value)) return []
  return value
    .map(item => (typeof item === 'object' && item !== null ? Number(item.value ?? item.seconds ?? item) : Number(item)))
    .filter(n => Number.isFinite(n) && n > 0)
}

function parseStringList(value: any): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map(item => String(typeof item === 'object' && item !== null ? (item.value ?? item.label ?? '') : item).trim())
    .filter(Boolean)
}

async function fetchHxyModelInfo(config: AIConfig, model: string): Promise<HxyModelInfo | null> {
  const target = String(model || '').trim()
  if (!target) return null
  const baseKey = buildHxyUrl(config.baseUrl, '')
  let list: HxyModelInfo[] | null = null
  const cached = modelCatalogCache.get(baseKey)
  if (cached && Date.now() - cached.at < MODEL_CACHE_TTL_MS) {
    list = cached.list
  } else {
    try {
      const resp = await fetch(buildHxyUrl(config.baseUrl, '/models'), {
        method: 'GET',
        headers: authHeaders(config),
        signal: AbortSignal.timeout(12_000),
      })
      if (!resp.ok) return null
      const raw = await resp.json()
      const data = unwrapHxyEnvelope(raw)
      const candidates = Array.isArray(data)
        ? data
        : (Array.isArray(data?.models) ? data.models : (Array.isArray(data?.list) ? data.list : []))
      if (Array.isArray(candidates) && candidates.length) {
        list = candidates as HxyModelInfo[]
        modelCatalogCache.set(baseKey, { at: Date.now(), list })
      }
    } catch {
      return null
    }
  }
  if (!list) return null
  return list.find(item =>
    String(item?.model ?? '').trim() === target
    || String(item?.model_id ?? '').trim() === target
    || String(item?.name ?? '').trim() === target,
  ) || null
}

/** 读取 hxyyds 模型目录中该视频模型支持的 seconds 列表（复用 5 分钟缓存）；目录不可得返回 null */
export async function getHxyVideoModelSeconds(config: AIConfig, model?: string | null): Promise<number[] | null> {
  const target = String(model || config.model || '').trim()
  const info = await fetchHxyModelInfo(config, target)
  const seconds = parseNumberList(info?.seconds)
    .map(n => Math.round(n))
    .filter(n => n > 0)
  const unique = Array.from(new Set(seconds)).sort((a, b) => a - b)
  return unique.length ? unique : null
}

// ─── 参数归一化 ───────────────────────────────────────────────────

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a))
  let y = Math.abs(Math.round(b))
  while (y) { const t = x % y; x = y; y = t }
  return x || 1
}

/** 把 1920x1080 / 1024*1024 / 16:9 等统一为最简比例（16:9、1:1）；无法识别时返回 undefined */
export function normalizeHxyAspect(raw: string | null | undefined): string | undefined {
  const value = String(raw || '').trim().toLowerCase().replace(/：/g, ':').replace(/\s+/g, '')
  if (!value) return undefined
  let w = 0
  let h = 0
  const colon = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(value)
  const xmatch = /^(\d+(?:\.\d+)?)[x×*](\d+(?:\.\d+)?)$/.exec(value)
  if (colon) { w = Number(colon[1]); h = Number(colon[2]) }
  else if (xmatch) { w = Number(xmatch[1]); h = Number(xmatch[2]) }
  if (!(w > 0 && h > 0)) return undefined
  const d = gcd(w, h)
  return `${Math.round(w / d)}:${Math.round(h / d)}`
}

function aspectValue(ratio: string | undefined): number | null {
  if (!ratio) return null
  const [w, h] = ratio.split(':').map(Number)
  if (!(w > 0 && h > 0)) return null
  return w / h
}

function pickHxyAspect(requested: string | null | undefined, supportedRaw?: string[] | null): string | undefined {
  const list = parseStringList(supportedRaw)
  const requestedRatio = normalizeHxyAspect(requested)
  if (list.length) {
    const normalizedList = list.map(item => ({ raw: item, ratio: normalizeHxyAspect(item) }))
    if (requestedRatio) {
      const exact = normalizedList.find(item => item.ratio === requestedRatio)
      if (exact) return exact.raw
      const target = aspectValue(requestedRatio)
      if (target) {
        const nearest = normalizedList
          .map(item => ({ ...item, diff: item.ratio ? Math.abs(Math.log((aspectValue(item.ratio) || 1) / target)) : Number.POSITIVE_INFINITY }))
          .sort((a, b) => a.diff - b.diff)[0]
        if (nearest) return nearest.raw
      }
    }
    return normalizedList[0]?.raw
  }
  if (requestedRatio) return requestedRatio
  // 文本中偶尔直接携带 16:9 比例
  return undefined
}

function resolutionRank(value: string): number {
  const upper = value.toUpperCase()
  if (upper === '480P' || upper === '480') return 480
  if (upper === '720P' || upper === '720') return 720
  if (upper === '1080P' || upper === '1080') return 1080
  if (upper === '2K') return 2000
  if (upper === '4K') return 4000
  if (upper === '8K') return 8000
  return 0
}

function normalizeHxyResolution(raw: string | null | undefined): string {
  const value = String(raw || '').trim().toUpperCase()
  if (!value) return '720P'
  if (value === '2K' || value === '4K' || value === '8K') return value
  if (/^\d+P$/.test(value)) return value
  if (/^\d+$/.test(value)) return `${value}P`
  return value
}

function pickHxyResolution(requested: string | null | undefined, supportedRaw?: string[] | null): string {
  const list = parseStringList(supportedRaw)
  const wanted = normalizeHxyResolution(requested)
  if (!list.length) return wanted
  const exact = list.find(item => item.trim().toUpperCase() === wanted.toUpperCase())
  if (exact) return exact
  const wantedRank = resolutionRank(wanted)
  const ranked = list
    .map(item => ({ raw: item, rank: resolutionRank(item) }))
    .filter(item => item.rank > 0)
    .sort((a, b) => a.rank - b.rank)
  if (ranked.length) {
    if (wantedRank > 0) {
      const down = ranked.filter(item => item.rank <= wantedRank).pop()
      if (down) return down.raw
    }
    return ranked[0].raw
  }
  return list.find(item => item.trim().toUpperCase() === '720P') || list[0]
}

function pickHxySeconds(requested: number | null | undefined, supportedRaw?: number[] | null): number {
  const raw = Number(requested)
  const wanted = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 5
  const list = parseNumberList(supportedRaw).map(n => Math.round(n)).filter(n => n > 0).sort((a, b) => a - b)
  if (!list.length) return wanted
  if (list.includes(wanted)) return wanted
  const down = list.filter(n => n <= wanted).pop()
  return down ?? list[0]
}

function supportsHxyFrames(info: HxyModelInfo | null): boolean {
  if (!info) return false
  if (info.support_frame_start_end === true || info.supportFrameStartEnd === true) return true
  const caps = info.capabilities
  if (caps && typeof caps === 'object') {
    if (caps.supportFrameStartEnd === true || caps.support_frame_start_end === true || caps.frame_start_end === true || caps.frame_start === true) return true
  }
  return false
}

// ─── 图片适配器 ───────────────────────────────────────────────────

export class HxyydsImageAdapter implements ImageProviderAdapter {
  provider = 'hxyyds'

  async buildGenerateRequest(config: AIConfig, record: ImageGenerationRecord): Promise<ProviderRequest> {
    const model = String(record.model || config.model || '').trim()
    const prompt = String(record.prompt || '').trim()
    const body: Record<string, any> = {
      model,
      prompt,
      count: 1,
    }

    const aspect = normalizeHxyAspect(record.size)
    if (aspect) body.size = aspect

    const refs = await uploadHxyReferences(config, parseStringArray(record.referenceImages))
    if (refs.length === 1) body.reference_image = refs[0]
    else if (refs.length > 1) body.reference_images = refs

    return finalizeProviderRequest({
      url: buildHxyUrl(config.baseUrl, '/images/generations'),
      method: 'POST',
      headers: authHeaders(config, true),
      body,
    }, config)
  }

  parseGenerateResponse(result: any): ImageGenResponse {
    const data = unwrapHxyEnvelope(result)
    const src = hxyDataObject(data)
    const state = normalizeHxyStatus(hxyRawStatus(src, result))
    const imageUrl = firstMediaUrl(data)
    if (imageUrl && state !== 'pending') {
      return { isAsync: false, imageUrl }
    }
    const rawTaskId = src.task_id ?? src.taskId ?? src.id
    if (rawTaskId !== undefined && rawTaskId !== null && String(rawTaskId).trim()) {
      return { isAsync: true, taskId: String(rawTaskId) }
    }
    if (imageUrl) return { isAsync: false, imageUrl }
    throw new Error(`hxyyds 提交成功但未返回 task_id${src.message || result?.message ? `：${src.message || result?.message}` : ''}`)
  }

  buildPollRequest(config: AIConfig, taskId: string): ProviderRequest {
    return {
      url: buildHxyUrl(config.baseUrl, `/tasks/${encodeURIComponent(taskId)}`),
      method: 'GET',
      headers: applyExtraHeaders(authHeaders(config), config.extraHeaders),
      body: undefined,
    }
  }

  parsePollResponse(result: any): ImagePollResponse {
    const data = unwrapHxyEnvelope(result)
    const src = hxyDataObject(data)
    const rawStatus = hxyRawStatus(src, result)
    const state = normalizeHxyStatus(rawStatus)

    if (state === 'success') {
      const imageUrl = firstMediaUrl(data)
      if (!imageUrl) return { status: 'failed', error: 'hxyyds 任务已完成但未返回图片地址' }
      return { status: 'completed', imageUrl }
    }
    if (state === 'failed') {
      return { status: 'failed', error: errorMessageFrom(src, result) }
    }
    if (state === 'pending') {
      return { status: 'pending' }
    }
    if (state === 'unknown' && !rawStatus) {
      const imageUrl = firstMediaUrl(data)
      if (imageUrl) return { status: 'completed', imageUrl }
    }
    return { status: 'processing' }
  }

  extractImageUrl(result: any): string | null {
    try {
      const data = unwrapHxyEnvelope(result)
      return firstMediaUrl(data) || null
    } catch {
      return null
    }
  }

  extractImageBase64(_result: any): { data: string; mimeType: string } | null {
    return null
  }
}

// ─── 视频适配器 ───────────────────────────────────────────────────

export class HxyydsVideoAdapter implements VideoProviderAdapter {
  provider = 'hxyyds'

  async buildGenerateRequest(config: AIConfig, record: VideoGenerationRecord): Promise<ProviderRequest> {
    const model = String(record.model || config.model || '').trim()
    const prompt = String(record.prompt || '').trim()
    const info = await fetchHxyModelInfo(config, model)

    const body: Record<string, any> = {
      model,
      prompt,
      count: 1,
      resolution: pickHxyResolution(record.resolution, info?.resolution),
      seconds: pickHxySeconds(record.duration, info?.seconds),
    }

    const aspect = pickHxyAspect(record.aspectRatio, info?.size)
    if (aspect) body.size = aspect

    const firstFrame = String(record.firstFrameUrl || record.imageUrl || '').trim()
    const lastFrame = String(record.lastFrameUrl || '').trim()
    const referenceImages = parseStringArray(record.referenceImageUrls)
    const referenceVideos = parseStringArray(record.referenceVideoUrls)
    const referenceAudios = parseStringArray(record.referenceAudioUrls)

    const useFrameFields = supportsHxyFrames(info) && Boolean(firstFrame || lastFrame)
    const imageInputs: string[] = [...referenceImages]
    if (!useFrameFields) {
      if (firstFrame) imageInputs.push(firstFrame)
      if (lastFrame) imageInputs.push(lastFrame)
    }

    const [uploadedImages, uploadedVideos, uploadedAudios] = await Promise.all([
      uploadHxyReferences(config, imageInputs),
      uploadHxyReferences(config, referenceVideos),
      uploadHxyReferences(config, referenceAudios),
    ])

    if (useFrameFields) {
      if (firstFrame) body.frame_start = await uploadHxyReference(config, firstFrame, 0)
      if (lastFrame) body.frame_end = await uploadHxyReference(config, lastFrame, 1)
    }

    if (uploadedImages.length === 1) body.reference_image = uploadedImages[0]
    else if (uploadedImages.length > 1) body.reference_images = uploadedImages

    if (uploadedVideos.length === 1) body.reference_video = uploadedVideos[0]
    else if (uploadedVideos.length > 1) body.reference_videos = uploadedVideos

    if (uploadedAudios.length === 1) body.reference_audio = uploadedAudios[0]
    else if (uploadedAudios.length > 1) body.reference_audios = uploadedAudios

    return finalizeProviderRequest({
      url: buildHxyUrl(config.baseUrl, '/video/generations'),
      method: 'POST',
      headers: authHeaders(config, true),
      body,
    }, config)
  }

  parseGenerateResponse(result: any): VideoGenResponse {
    const data = unwrapHxyEnvelope(result)
    const src = hxyDataObject(data)
    const state = normalizeHxyStatus(hxyRawStatus(src, result))
    const videoUrl = firstMediaUrl(data)
    if (videoUrl && state !== 'pending') {
      return { isAsync: false, videoUrl, duration: parseDuration(src) }
    }
    const rawTaskId = src.task_id ?? src.taskId ?? src.id
    if (rawTaskId !== undefined && rawTaskId !== null && String(rawTaskId).trim()) {
      return { isAsync: true, taskId: String(rawTaskId) }
    }
    if (videoUrl) return { isAsync: false, videoUrl, duration: parseDuration(src) }
    throw new Error(`hxyyds 提交成功但未返回 task_id${src.message || result?.message ? `：${src.message || result?.message}` : ''}`)
  }

  buildPollRequest(config: AIConfig, taskId: string): ProviderRequest {
    return {
      url: buildHxyUrl(config.baseUrl, `/tasks/${encodeURIComponent(taskId)}`),
      method: 'GET',
      headers: applyExtraHeaders(authHeaders(config), config.extraHeaders),
      body: undefined,
    }
  }

  parsePollResponse(result: any): VideoPollResponse {
    const data = unwrapHxyEnvelope(result)
    const src = hxyDataObject(data)
    const rawStatus = hxyRawStatus(src, result)
    const state = normalizeHxyStatus(rawStatus)

    if (state === 'success') {
      const videoUrl = firstMediaUrl(data)
      if (!videoUrl) return { status: 'failed', error: 'hxyyds 任务已完成但未返回视频地址' }
      return { status: 'completed', videoUrl, duration: parseDuration(src) }
    }
    if (state === 'failed') {
      return { status: 'failed', error: errorMessageFrom(src, result) }
    }
    if (state === 'processing' && isHxyTransferringStatus(rawStatus)) {
      return { status: 'processing', stage: 'transferring' }
    }
    if (state === 'pending') {
      return { status: 'pending' }
    }
    if (state === 'unknown' && !rawStatus) {
      const videoUrl = firstMediaUrl(data)
      if (videoUrl) return { status: 'completed', videoUrl, duration: parseDuration(src) }
    }
    return { status: 'processing' }
  }

  extractVideoUrl(result: any): string | null {
    try {
      const data = unwrapHxyEnvelope(result)
      return firstMediaUrl(data) || null
    } catch {
      return null
    }
  }
}

function parseDuration(src: any): number | undefined {
  const raw = src?.duration ?? src?.seconds ?? src?.video_duration
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : undefined
}
