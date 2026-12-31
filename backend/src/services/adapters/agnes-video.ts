/**
 * Agnes 视频生成 Adapter（OpenAI Videos 风格）
 * 创建: POST {base}/v1/videos -> { video_id }
 * 查询: GET  {origin}/agnesapi?video_id=<VIDEO_ID>&model_name=<model>
 *   查询地址在域名根路径 /agnesapi，不带 /v1 前缀；base_url 可为 https://host 或 https://host/v1
 *
 * 模式推导:
 * - 有 first_frame / last_frame -> keyframe（只传 first_frame/last_frame）
 * - 否则有参考图片/音频/视频 -> reference（只传 images/audios/videos）
 * - 否则 -> text
 * 模型名不设白名单，未知模型透传；seconds 钳制 4~12 字符串，size 按分辨率与已知模型档位映射。
 */
import type {
  VideoProviderAdapter,
  ProviderRequest,
  AIConfig,
  VideoGenerationRecord,
  VideoGenResponse,
  VideoPollResponse,
} from './types'
import { joinProviderUrl } from './url'
import { applyExtraHeaders, finalizeProviderRequest } from './request-extra'
import { resolveVideoDurationPolicy } from '../video-duration'

const DEFAULT_MODEL = 'agnes-video-2.5'

function parseUrlArray(raw?: string | null): string[] {
  if (!raw) return []
  try {
    const arr = JSON.parse(raw)
    return Array.isArray(arr)
      ? arr.filter((u): u is string => typeof u === 'string' && Boolean(u.trim())).map(u => u.trim())
      : []
  } catch {
    return []
  }
}

function originOf(baseUrl?: string | null): string {
  const raw = String(baseUrl || '').trim()
  if (!raw) return ''
  try {
    return new URL(raw).origin
  } catch {
    return raw.replace(/\/+$/, '').replace(/\/v1(?:\/.*)?$/i, '')
  }
}

function parseDurationSeconds(result: any): number | undefined {
  const raw = result?.seconds ?? result?.duration
  if (raw === null || raw === undefined || raw === '') return undefined
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : undefined
}

export class AgnesVideoAdapter implements VideoProviderAdapter {
  provider = 'agnes'

  buildGenerateRequest(config: AIConfig, record: VideoGenerationRecord): ProviderRequest {
    const model = (record.model || config.model || DEFAULT_MODEL).trim()
    const prompt = (record.prompt || '').trim()
    const firstFrame = (record.firstFrameUrl || record.imageUrl || '').trim()
    const lastFrame = (record.lastFrameUrl || '').trim()
    const refImages = parseUrlArray(record.referenceImageUrls)
    const refVideos = parseUrlArray(record.referenceVideoUrls)
    const refAudios = parseUrlArray(record.referenceAudioUrls)

    const body: Record<string, any> = {
      model,
      prompt,
      mode: 'text',
      seconds: this.normalizeSeconds(record.duration),
      size: this.normalizeSize(record.resolution, model),
      n: 1,
    }

    if (firstFrame || lastFrame) {
      body.mode = 'keyframe'
      if (firstFrame) body.first_frame = firstFrame
      if (lastFrame) body.last_frame = lastFrame
    } else if (refImages.length || refVideos.length || refAudios.length) {
      body.mode = 'reference'
      if (refImages.length) body.images = refImages
      if (refVideos.length) body.videos = refVideos
      if (refAudios.length) body.audios = refAudios
    }

    const aspectRatio = String(record.aspectRatio || '').trim()
    if (aspectRatio) body.aspect_ratio = aspectRatio

    if (record.seed !== null && record.seed !== undefined) {
      const seed = Number(record.seed)
      if (Number.isFinite(seed)) body.seed = seed
    }

    return finalizeProviderRequest({
      url: joinProviderUrl(config.baseUrl, '/v1', '/videos'),
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.apiKey}`,
      },
      body,
    }, config)
  }

  parseGenerateResponse(result: any): VideoGenResponse {
    const taskId = result?.video_id ?? result?.id ?? result?.task_id
    if (taskId !== undefined && taskId !== null && String(taskId).trim()) {
      return { isAsync: true, taskId: String(taskId) }
    }
    const videoUrl = result?.url || result?.video_url
    if (videoUrl) {
      const duration = parseDurationSeconds(result)
      return { isAsync: false, videoUrl, ...(duration !== undefined ? { duration } : {}) }
    }
    throw new Error('Agnes 视频响应中缺少 video_id')
  }

  buildPollRequest(config: AIConfig, taskId: string): ProviderRequest {
    const params = new URLSearchParams({ video_id: taskId })
    const model = String(config.model || '').trim()
    if (model) params.set('model_name', model)
    return {
      url: `${originOf(config.baseUrl)}/agnesapi?${params.toString()}`,
      method: 'GET',
      headers: applyExtraHeaders({
        'Authorization': `Bearer ${config.apiKey}`,
      }, config.extraHeaders),
      body: undefined,
    }
  }

  parsePollResponse(result: any): VideoPollResponse {
    const status = String(result?.status || '').trim().toLowerCase()
    const duration = parseDurationSeconds(result)

    if (status === 'completed' || status === 'succeeded' || status === 'success') {
      const videoUrl = result?.url || result?.video_url || result?.video?.url || result?.output?.url
      if (!videoUrl) {
        return { status: 'failed', error: 'Agnes 视频任务已完成但响应中缺少 url' }
      }
      return {
        status: 'completed',
        videoUrl,
        ...(duration !== undefined ? { duration } : {}),
      }
    }
    if (status === 'failed' || status === 'error' || status === 'cancelled' || status === 'canceled') {
      const err = result?.error
      const msg = typeof err === 'string'
        ? err
        : (err?.message || (err ? JSON.stringify(err) : '') || result?.message || 'Agnes 视频生成失败')
      const code = err && typeof err === 'object' && err.code ? `[${err.code}] ` : ''
      return { status: 'failed', error: `${code}${msg}` }
    }
    if (status === 'queued' || status === 'pending') return { status: 'pending' }
    return { status: 'processing' }
  }

  extractVideoUrl(result: any): string | null {
    return result?.url || result?.video_url || result?.video?.url || result?.output?.url || null
  }

  private normalizeSeconds(duration?: number | null): string {
    const policy = resolveVideoDurationPolicy({ protocol: 'agnes' })
    const raw = Number(duration)
    const value = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 5
    const max = policy.max ?? value
    return String(Math.min(max, Math.max(policy.min, value)))
  }

  private normalizeSize(resolution?: string | null, model = DEFAULT_MODEL): string {
    const name = String(model || '').toLowerCase()
    if (name.includes('2.5-flash') || name.includes('2-5-flash')) return '720P'
    if (name.includes('3.0-preview') || name.includes('3-0-preview')) return '1080P'
    const r = String(resolution || '').trim().toLowerCase()
    if (r === '1080p') return '1080P'
    if (r === '2k') return '2K'
    if (r === '1k') return '1K'
    return '720P'
  }
}
