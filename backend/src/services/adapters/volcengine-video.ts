/**
 * 火山引擎 Seedance 2.0 / 2.5 视频生成 Adapter（方舟视频协议）
 * 端点: /api/v3/contents/generations/tasks (注意 /api/v3 前缀)
 * 响应: { id: "task-xxx" } -> 轮询获取状态
 *
 * 已知 Seedance 2.0 / 2.5 系列保留原有能力收敛（多模态参考与时长/分辨率映射）；
 * 未知模型名不再本地拒绝，按方舟多模态请求结构透传参数，由上游 API 决定是否接受。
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

/** 已知 Seedance 2.0 与 2.5 系列（前缀匹配，兼容后续日期变体） */
const SEEDANCE2_MODEL_PREFIXES = ['doubao-seedance-2-0', 'doubao-seedance-2-5'] as const
const DEFAULT_MODEL = 'doubao-seedance-2-5-flash-261115'

function isSupportedSeedanceModel(model: string): boolean {
  return SEEDANCE2_MODEL_PREFIXES.some(prefix => model.startsWith(prefix))
}

function isSeedance25Model(model: string): boolean {
  return model.startsWith('doubao-seedance-2-5')
}

/** 多模态参考素材上限：图片 9、视频 3、音频 3 */
const REF_LIMITS = { images: 9, videos: 3, audios: 3 } as const

function parseUrlArray(raw?: string | null): string[] {
  if (!raw) return []
  try {
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? arr.filter((u) => typeof u === 'string' && u.trim()) : []
  } catch {
    return []
  }
}

export class VolcEngineVideoAdapter implements VideoProviderAdapter {
  provider = 'volcengine'

  buildGenerateRequest(config: AIConfig, record: VideoGenerationRecord): ProviderRequest {
    const model = (record.model || config.model || DEFAULT_MODEL).trim()
    const knownSeedance = isSupportedSeedanceModel(model)
    const is25 = isSeedance25Model(model)

    const prompt = (record.prompt || '').trim()
    const refImages = parseUrlArray(record.referenceImageUrls)
    const refVideos = parseUrlArray(record.referenceVideoUrls)
    const refAudios = parseUrlArray(record.referenceAudioUrls)

    if (knownSeedance) {
      if (refImages.length > REF_LIMITS.images || refVideos.length > REF_LIMITS.videos || refAudios.length > REF_LIMITS.audios) {
        throw new Error(`参考素材超限：图片≤${REF_LIMITS.images}、视频≤${REF_LIMITS.videos}、音频≤${REF_LIMITS.audios}`)
      }
      if (refAudios.length > 0 && refImages.length + refVideos.length === 0) {
        throw new Error('参考音频需要至少 1 个参考图片或视频')
      }
      if (!prompt && !refImages.length && !refVideos.length && !refAudios.length) {
        throw new Error('多模态参考模式需要至少一个参考素材或 prompt')
      }
    }

    const content: any[] = []
    if (prompt) content.push({ type: 'text', text: prompt })
    for (const url of refImages) {
      content.push({ type: 'image_url', image_url: { url }, role: 'reference_image' })
    }
    for (const url of refVideos) {
      content.push({ type: 'video_url', video_url: { url }, role: 'reference_video' })
    }
    for (const url of refAudios) {
      content.push({ type: 'audio_url', audio_url: { url }, role: 'reference_audio' })
    }

    const body: any = {
      model,
      content,
      generate_audio: record.generateAudio !== 0 && record.generateAudio !== false,
      ratio: record.aspectRatio || 'adaptive',
      duration: this.normalizeDuration(record.duration, is25, knownSeedance),
      resolution: this.normalizeResolution(record.resolution, is25, knownSeedance),
      watermark: false,
    }

    return finalizeProviderRequest({
      url: joinProviderUrl(config.baseUrl, '/api/v3', '/contents/generations/tasks'),
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.apiKey}`,
      },
      body,
    }, config)
  }

  parseGenerateResponse(result: any): VideoGenResponse {
    if (result.id) {
      return { isAsync: true, taskId: result.id }
    }
    // 同步返回
    const videoUrl = result.video_url || result.content?.video_url || result.data?.video_url
    if (videoUrl) {
      return { isAsync: false, videoUrl }
    }
    throw new Error('No task_id or video_url in response')
  }

  buildPollRequest(config: AIConfig, taskId: string): ProviderRequest {
    return {
      url: joinProviderUrl(config.baseUrl, '/api/v3', `/contents/generations/tasks/${taskId}`),
      method: 'GET',
      headers: applyExtraHeaders({
        'Authorization': `Bearer ${config.apiKey}`,
      }, config.extraHeaders),
      body: undefined,
    }
  }

  parsePollResponse(result: any): VideoPollResponse {
    const status = result.status
    if (status === 'succeeded') {
      const videoUrl = result.video_url || result.content?.video_url || result.data?.video_url
      const duration = typeof result.duration === 'number'
        ? result.duration
        : (typeof result.content?.duration === 'number' ? result.content.duration : undefined)
      return {
        status: 'completed',
        videoUrl,
        duration,
      }
    }
    if (status === 'failed') {
      // 上游 error 可能是对象 { code, message }（如 OutputVideoSensitiveContentDetected），规范成字符串
      const err = result.error
      const msg = typeof err === 'string' ? err : (err?.message || JSON.stringify(err) || 'Video generation failed')
      const code = err && typeof err === 'object' && err.code ? `[${err.code}] ` : ''
      return { status: 'failed', error: `${code}${msg}` }
    }
    return { status: status || 'processing' }
  }

  extractVideoUrl(result: any): string | null {
    return result.video_url || result.content?.video_url || result.data?.video_url || null
  }

  private normalizeDuration(duration?: number | null, isSeedance25 = false, knownSeedance = true): number {
    if (!knownSeedance) {
      if (duration === null || duration === undefined || String(duration).trim() === '') return 5
      const raw = Number(duration)
      if (!Number.isFinite(raw) || raw <= 0) return 5
      return Math.round(raw)
    }
    const parsed = Math.round(Number(duration || 5))
    if (!Number.isFinite(parsed)) return 5
    // Seedance 2.5 支持 4-30 秒；Seedance 2.0 支持 4-15 秒
    const policy = resolveVideoDurationPolicy({
      protocol: 'volcengine',
      model: isSeedance25 ? 'doubao-seedance-2-5' : 'doubao-seedance-2-0',
    })
    const maxSec = policy.max ?? parsed
    return Math.min(maxSec, Math.max(policy.min, parsed))
  }

  private normalizeResolution(resolution?: string | null, isSeedance25 = false, knownSeedance = true): string {
    if (!knownSeedance) {
      const raw = String(resolution || '').trim()
      return raw || '720p'
    }
    const r = (resolution || '').toLowerCase()
    if (r === '480p') return '480p'
    if (isSeedance25 && r === '1080p') return '1080p'
    // Seedance 2.0 仅 480p/720p 两档，1080p 收敛到 720p
    return '720p'
  }
}
