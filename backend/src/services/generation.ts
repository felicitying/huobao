/**
 * 统一生成任务服务 — 图片/视频生成共用 sys_task 表与同一条生命周期：
 * 创建(processing) → 适配器构建请求 → 同步完成或异步轮询 → 下载落盘 → 回写业务表
 */
import { characterLayoutGuide } from './character-sheet.js'
import { assetStyle } from './style-preset.js'
import { fileURLToPath } from 'node:url'
import { db, getInsertId, schema } from '../db/index.js'
import { and, desc, eq, gt, isNull, type SQL } from 'drizzle-orm'
import fs from 'node:fs'
import { getAbsolutePath } from '../utils/storage.js'
import { downloadVideo, safeTaskError } from './video-download.js'
import { fetchWithConnectRetry } from '../utils/http-client.js'
import { prepareReferenceAudio, resolveReferenceAudioUrls } from './reference-audio.js'
import { isMediaRelayReady, uploadLocalMediaToRelay } from './media-relay.js'
import { getConfigById, resolveGenerationConfig } from './ai.js'
import { now } from '../utils/response.js'
import { downloadFile, fetchImageAsCompressedDataUrl, generateImageThumb, readImageAsCompressedDataUrl, readImageAsDataUrl, saveBase64Image } from '../utils/storage.js'
import { extractVideoPoster } from '../utils/video-poster.js'
import { getImageAdapter, getVideoAdapter, resolveImageAdapterKey } from './adapters/registry.js'
import type { AIConfig } from './adapters/types.js'
import { calculateFiremuxImageCost, calculateFiremuxVideoCost, isFiremuxBaseUrl, type FiremuxCostResult } from './firemux-pricing.js'
import { signPublicStaticUrl } from '../middleware/auth.js'
import { buildChannelKey, defaultConcurrencyLimit, isChannelTaskActive, scheduleChannelTask } from './task-queue.js'
import { logTaskError, logTaskPayload, logTaskProgress, logTaskStart, logTaskSuccess, logTaskWarn, redactUrl } from '../utils/task-logger.js'
import { v4 as uuid } from 'uuid'
import path from 'node:path'
import { storyboardGridGuide, validateStoryboardGrid } from './storyboard-grid.js'
import { planVideoParts, resolveVideoDurationPolicy, type VideoDurationPolicy, type VideoSplitPlan } from './video-duration.js'
import { sliceVideoPromptForParts } from './video-prompt-slice.js'
import { getHxyVideoModelSeconds } from './adapters/hxyyds.js'
import { resolveStoryboardVoiceReferences } from './character-voice-references.js'
import { concatVideoFiles } from './ffmpeg-merge.js'
import { recordTaskOutcome } from './generation-records.js'

type TaskType = 'image' | 'video'

const activeTasks = new Set<number>()
const videoSubmissions = new Set<number>()

function enqueueGenerationTask(id: number, type: TaskType, config: AIConfig, job: () => Promise<void>) {
  if (activeTasks.has(id) || isChannelTaskActive(id)) return
  const limit = config.maxConcurrency ?? defaultConcurrencyLimit(type)
  const channelKey = buildChannelKey(type, config.provider, config.id)
  scheduleChannelTask(
    channelKey,
    limit,
    id,
    async () => {
      activeTasks.add(id)
      try {
        await job()
      } catch (error) {
        await failTask(id, safeTaskError(error))
      } finally {
        activeTasks.delete(id)
      }
    },
    async () => {
      await db.update(schema.sysTask)
        .set({ stage: 'submitting', updatedAt: now() })
        .where(eq(schema.sysTask.id, id))
    },
  )
}

const taskLabel = (type: TaskType) => (type === 'image' ? 'ImageTask' : 'VideoTask')

// 轮询节奏：图片 5s×120（上限 10 分钟）；视频采用阶梯间隔（前 6 次 5s 快检，随后 10s，3 分钟后 15s）
const POLL_PROFILES: Record<TaskType, { attempts: number; intervalMs: number; maxDurationMs: number | null }> = {
  image: { attempts: 120, intervalMs: 5000, maxDurationMs: 600_000 },
  video: { attempts: 300, intervalMs: 10_000, maxDurationMs: null },
}

function getPollDelayMs(type: TaskType, attemptIndex: number, baseIntervalMs: number): number {
  if (type !== 'video') return baseIntervalMs
  if (attemptIndex < 6) return 5_000
  if (attemptIndex < 24) return 10_000
  return 15_000
}

interface GenerateImageParams {
  storyboardId?: number
  dramaId?: number
  sceneId?: number
  characterId?: number
  stylingId?: number
  propId?: number
  prompt: string
  model?: string
  size?: string
  referenceImages?: string[]
  frameType?: string
  configId?: number
}

interface GenerateVideoParams {
  storyboardId?: number
  dramaId?: number
  prompt: string
  model?: string
  referenceMode?: string
  imageUrl?: string
  firstFrameUrl?: string
  lastFrameUrl?: string
  referenceImageUrls?: string[]
  referenceVideoUrls?: string[]
  referenceAudioUrls?: string[]
  referenceFileUrl?: string
  referenceLinkUrl?: string
  generateAudio?: boolean
  duration?: number
  aspectRatio?: string
  resolution?: string
  seed?: number
  promptExtend?: boolean
  watermark?: boolean
  configId?: number
  forceNew?: boolean
  /** 项目风格词（分段生成时拼在每段续段说明头前） */
  stylePrompt?: string
}

export async function generateImage(params: GenerateImageParams): Promise<number> {
  // 显式指定且可用时优先；未指定或所选配置失效（停用/删除/协议不支持）时回退到当前启用且优先级最高的配置
  const config = await resolveGenerationConfig('image', params.configId)
  if (!config) throw new Error('未配置图片模型，请先到「设置」页添加并启用 AI 服务')

  const role = params.characterId ? 'character' : params.sceneId ? 'scene' : params.propId ? 'prop' : null
  if (role) {
    const table = role === 'character' ? schema.characters : role === 'scene' ? schema.scenes : schema.props
    const id = params.characterId || params.sceneId || params.propId
    const [asset] = await db.select({ owner: table.dramaId }).from(table).where(eq(table.id, Number(id)))
    if (!asset || (params.dramaId && Number(params.dramaId) !== asset.owner)) throw new Error('资产与项目不匹配')
    params = { ...params, dramaId: asset.owner }
  }
  const style = role && params.dramaId ? await assetStyle(params.dramaId, params.prompt, role) : null
  const protocol = resolveImageAdapterKey(config.provider, config.protocol)
  const canReference = protocol === 'gemini' || protocol === 'volcengine' || protocol === 'hxyyds' ||
    (protocol === 'openai' && (/^(?:gpt|agnes)-image-/.test(params.model || config.model || '') || config.baseUrl.includes('agnes-ai.com')))
  const styleReference = canReference && style?.value && /^(?:3d|anime|ghibli|watercolor|comic|guofeng|webtoon|noir|(?:3d|2d|paint|live|ink)-[a-z-]+|film-[0-9]{2})$/.test(style.value)
    ? style.value : undefined
  const id = await createTask('image', config, {
    storyboardId: params.storyboardId,
    dramaId: params.dramaId,
    sceneId: params.sceneId,
    characterId: params.characterId,
    stylingId: params.stylingId,
    propId: params.propId,
    prompt: style?.prompt || params.prompt,
    model: params.model || config.model,
  }, {
    size: role === 'character' ? '1920x1080' : params.size || '1920x1080',
    frameType: params.frameType,
    stylingId: params.stylingId,
    referenceImages: params.referenceImages,
    styleReference,
  })

  logTaskStart('ImageTask', 'enqueue', {
    id,
    provider: config.provider,
    storyboardId: params.storyboardId,
    sceneId: params.sceneId,
    characterId: params.characterId,
    frameType: params.frameType,
    model: params.model || config.model,
  })
  logTaskPayload('ImageTask', 'enqueue params', {
    id,
    config: { provider: config.provider, model: config.model, baseUrl: config.baseUrl },
    params,
  })
  return id
}

export async function generateVideo(params: GenerateVideoParams): Promise<number> {
  const storyboardId = params.storyboardId
  if (storyboardId && videoSubmissions.has(storyboardId)) throw new Error('该分镜正在提交任务，请勿重复点击')
  if (storyboardId) videoSubmissions.add(storyboardId)
  try {
    if (storyboardId) {
      const [latest] = await db.select().from(schema.sysTask).where(and(eq(schema.sysTask.type, 'video'), eq(schema.sysTask.storyboardId, storyboardId)))
        .orderBy(desc(schema.sysTask.id)).limit(1)
      if (latest?.status === 'processing') throw new Error('该分镜已有运行中的任务，请等待结果')
      if (latest?.status === 'failed' && params.forceNew !== true) throw new Error('请先恢复原任务；重新生成需确认可能再次计费')
    }
    // 显式指定且可用时优先；未指定或所选配置失效（停用/删除/协议不支持）时回退到当前启用且优先级最高的配置
    const config = await resolveGenerationConfig('video', params.configId)
    if (!config) throw new Error('未配置视频模型，请先到「设置」页添加并启用 AI 服务')

    params.referenceAudioUrls = await prepareReferenceAudio(params.referenceAudioUrls, config.protocol || config.provider)

    const id = await createTask('video', config, {
      storyboardId: params.storyboardId,
      dramaId: params.dramaId,
      prompt: params.prompt,
      model: params.model || config.model,
    }, {
      referenceMode: params.referenceMode || 'reference',
      imageUrl: params.imageUrl,
      firstFrameUrl: params.firstFrameUrl,
      lastFrameUrl: params.lastFrameUrl,
      referenceImageUrls: params.referenceImageUrls,
      referenceVideoUrls: params.referenceVideoUrls,
      referenceAudioUrls: params.referenceAudioUrls,
      referenceFileUrl: params.referenceFileUrl,
      referenceLinkUrl: params.referenceLinkUrl,
      generateAudio: params.generateAudio === false ? 0 : 1,
      duration: params.duration,
      aspectRatio: params.aspectRatio,
      // 统一存为项目内部格式，各适配器再转换为官方大小写与枚举。
      resolution: normalizeStoredVideoResolution(params.resolution),
      seed: params.seed,
      promptExtend: params.promptExtend,
      watermark: params.watermark,
    })

    logTaskStart('VideoTask', 'enqueue', {
      id,
      provider: config.provider,
      storyboardId: params.storyboardId,
      dramaId: params.dramaId,
      referenceMode: params.referenceMode || 'reference',
      duration: params.duration || 5,
    })
    logTaskPayload('VideoTask', 'enqueue params', {
      id,
      config: { provider: config.provider, model: config.model, baseUrl: config.baseUrl },
      params,
    })
    return id
  } finally {
    if (storyboardId) videoSubmissions.delete(storyboardId)
  }
}

export interface VideoSplitInfo {
  group: string
  part_count: number
  task_ids: number[]
  parts: { index: number; start_sec: number; end_sec: number; duration: number; task_id: number }[]
}

export interface VideoPlanResult {
  config: AIConfig
  model: string
  protocol: string
  policy: VideoDurationPolicy
  plan: VideoSplitPlan
}

/** 解析当前视频配置 + 模型时长策略 + 分段计划（供 /tasks 提交、/tasks/video-plan 预览与测试复用） */
export async function resolveVideoPlan(
  duration: number,
  configId?: number | null,
  modelOverride?: string | null,
): Promise<VideoPlanResult> {
  const config = await resolveGenerationConfig('video', configId)
  if (!config) throw new Error('未配置视频模型，请先到「设置」页添加并启用 AI 服务')
  const model = String(modelOverride || config.model || '').trim()
  const protocol = String(config.protocol || config.provider || '').toLowerCase()
  let catalogSeconds: number[] | null = null
  if (protocol === 'hxyyds') {
    try { catalogSeconds = await getHxyVideoModelSeconds(config, model) } catch { catalogSeconds = null }
  }
  const policy = resolveVideoDurationPolicy({ protocol, provider: config.provider, model, catalogSeconds })
  const plan = planVideoParts(Math.round(Number(duration) || 0), policy)
  return { config, model, protocol, policy, plan }
}

/**
 * 分段生成：整段时长超过当前视频模型单次上限时，按时间行切成多条分段任务（同一 split_group），
 * 每段独立轮询/下载/失败恢复，全部完成后由 finalizeSplitGroup 自动拼接写回完整分镜视频。
 */
export async function generateVideoGroup(params: GenerateVideoParams): Promise<{ taskId: number; split: VideoSplitInfo | null }> {
  const storyboardId = params.storyboardId
  const duration = Math.round(Number(params.duration) || 0)
  const resolved = await resolveVideoPlan(duration || 5, params.configId, params.model)
  const { config, model, protocol, plan } = resolved
  if (!storyboardId || !duration || !plan.needsSplit) {
    const taskId = await generateVideo(params)
    return { taskId, split: null }
  }

  if (videoSubmissions.has(storyboardId)) throw new Error('该分镜正在提交任务，请勿重复点击')
  videoSubmissions.add(storyboardId)
  try {
    const existingTasks = await db.select().from(schema.sysTask).where(and(
      eq(schema.sysTask.type, 'video'), eq(schema.sysTask.storyboardId, storyboardId),
    )).orderBy(desc(schema.sysTask.id))
    if (existingTasks.some(t => t.status === 'processing')) throw new Error('该分镜已有运行中的任务，请等待结果')
    const latest = existingTasks[0]
    const latestGroup = latest?.splitGroup
      ? existingTasks.filter(t => t.splitGroup === latest.splitGroup)
      : (latest ? [latest] : [])
    if (latestGroup.some(t => t.status === 'failed') && params.forceNew !== true) {
      throw new Error('请先恢复原任务；重新生成需确认可能再次计费')
    }

    const group = uuid()
    const basePrompt = String(params.prompt || '')
    const stylePrompt = String(params.stylePrompt || '').trim()
    const slices = sliceVideoPromptForParts(basePrompt, plan.parts, duration)
    if (slices.some(slice => slice.fallback)) {
      logTaskWarn('VideoTask', 'prompt-slice-fallback', { storyboardId, group, duration })
    }
    const baseAudioUrls = Array.isArray(params.referenceAudioUrls) ? params.referenceAudioUrls : []

    // 先完成全部段的提示词切片/音色解析/参考音频准备，避免校验失败时留下半成品分组
    const prepared: { part: typeof plan.parts[number]; prompt: string; audioUrls: string[] }[] = []
    for (let i = 0; i < plan.parts.length; i++) {
      const part = plan.parts[i]
      const slice = slices[i]
      let partPrompt = slice.prompt
      if (stylePrompt) partPrompt = `${stylePrompt}，\n${partPrompt}`
      const voices = await resolveStoryboardVoiceReferences(partPrompt, storyboardId, baseAudioUrls)
      if (voices.hasVoiceReferences && params.generateAudio === false) {
        throw new Error('引用角色音色时需要开启视频声音')
      }
      const audioUrls = await prepareReferenceAudio(voices.audioUrls, protocol)
      prepared.push({ part, prompt: voices.prompt, audioUrls: Array.isArray(audioUrls) ? audioUrls : [] })
    }

    const taskIds: number[] = []
    const partsOut: VideoSplitInfo['parts'] = []
    for (let i = 0; i < prepared.length; i++) {
      const { part, prompt, audioUrls } = prepared[i]
      const taskId = await createTask('video', config, {
        storyboardId,
        dramaId: params.dramaId,
        prompt,
        model,
        splitGroup: group,
        partIndex: part.index,
        partTotal: plan.parts.length,
      }, {
        referenceMode: params.referenceMode || 'reference',
        imageUrl: i === 0 ? params.imageUrl : undefined,
        firstFrameUrl: i === 0 ? params.firstFrameUrl : undefined,
        lastFrameUrl: i === prepared.length - 1 ? params.lastFrameUrl : undefined,
        referenceImageUrls: params.referenceImageUrls,
        referenceVideoUrls: params.referenceVideoUrls,
        referenceAudioUrls: audioUrls,
        referenceFileUrl: params.referenceFileUrl,
        referenceLinkUrl: params.referenceLinkUrl,
        generateAudio: params.generateAudio === false ? 0 : 1,
        duration: part.duration,
        aspectRatio: params.aspectRatio,
        resolution: normalizeStoredVideoResolution(params.resolution),
        seed: params.seed,
        promptExtend: params.promptExtend,
        watermark: params.watermark,
        splitGroup: group,
        partIndex: part.index,
        partTotal: plan.parts.length,
        partStartSec: part.startSec,
        partEndSec: part.endSec,
        splitTotalDuration: duration,
      })
      taskIds.push(taskId)
      partsOut.push({ index: part.index, start_sec: part.startSec, end_sec: part.endSec, duration: part.duration, task_id: taskId })
    }
    logTaskStart('VideoTask', 'enqueue-split', {
      group,
      storyboardId,
      dramaId: params.dramaId,
      parts: partsOut.map(p => p.duration),
      totalDuration: duration,
    })
    return {
      taskId: taskIds[0],
      split: { group, part_count: plan.parts.length, task_ids: taskIds, parts: partsOut },
    }
  } finally {
    videoSubmissions.delete(storyboardId)
  }
}

const finalizingGroups = new Set<string>()

/**
 * 分段组完成判定与自动拼接：全部段 completed 后按 part_index 顺序拼接成一个完整视频写回分镜。
 * 旧组晚到的结果不得覆盖更新组；单段失败时等待恢复后再次触发。
 */
export async function finalizeSplitGroup(storyboardId: number, group: string): Promise<void> {
  if (!storyboardId || !group) return
  const lockKey = `${storyboardId}:${group}`
  if (finalizingGroups.has(lockKey)) return
  finalizingGroups.add(lockKey)
  try {
    const tasks = await db.select().from(schema.sysTask).where(and(
      eq(schema.sysTask.type, 'video'),
      eq(schema.sysTask.storyboardId, storyboardId),
      eq(schema.sysTask.splitGroup, group),
    ))
    if (!tasks.length) return
    if (tasks.some(t => t.status === 'failed' || t.status !== 'completed')) return
    const expectedTotal = Math.max(...tasks.map(t => Number(t.partTotal || 0)))
    const sorted = [...tasks].sort((a, b) => Number(a.partIndex || 0) - Number(b.partIndex || 0))
    if (expectedTotal < 2 || sorted.length < expectedTotal) return
    for (let i = 0; i < expectedTotal; i++) {
      if (Number(sorted[i].partIndex) !== i + 1) return
    }
    const maxId = Math.max(...tasks.map(t => t.id))
    const newerTasks = await db.select({ id: schema.sysTask.id, splitGroup: schema.sysTask.splitGroup })
      .from(schema.sysTask).where(and(
        eq(schema.sysTask.type, 'video'),
        eq(schema.sysTask.storyboardId, storyboardId),
        gt(schema.sysTask.id, maxId),
      ))
    if (newerTasks.some(t => t.splitGroup !== group)) {
      logTaskProgress('VideoTask', 'split-concat-skipped', { storyboardId, group, reason: 'newer-group-exists' })
      return
    }
    const [storyboard] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId))
    if (!storyboard || storyboard.deletedAt) return
    const outRel = `static/videos/storyboard-${storyboardId}-${group}.mp4`
    if (storyboard.videoUrl === outRel) return
    const absPaths = sorted.map(t => t.localPath ? getAbsolutePath(t.localPath) : '')
    if (absPaths.some(p => !p || !fs.existsSync(p))) {
      throw new Error(`分段视频文件缺失：${sorted.map(t => `${t.partIndex}:${t.localPath || '(none)'}`).join(', ')}`)
    }
    const outAbs = getAbsolutePath(outRel)
    fs.mkdirSync(path.dirname(outAbs), { recursive: true })
    const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, storyboard.episodeId))
    const [drama] = episode
      ? await db.select().from(schema.dramas).where(eq(schema.dramas.id, episode.dramaId))
      : [null]
    await concatVideoFiles(absPaths, outAbs, {
      aspectRatio: drama?.aspectRatio,
      resolution: episode?.resolution,
      title: `Storyboard ${storyboard.storyboardNumber} Split`,
    })
    await extractVideoPoster(outRel)
    db.transaction(tx => {
      const newerNow = tx.select({ id: schema.sysTask.id, splitGroup: schema.sysTask.splitGroup }).from(schema.sysTask)
        .where(and(
          eq(schema.sysTask.type, 'video'),
          eq(schema.sysTask.storyboardId, storyboardId),
          gt(schema.sysTask.id, maxId),
        )).all()
      if (newerNow.some(t => t.splitGroup !== group)) return
      tx.update(schema.storyboards)
        .set({ videoUrl: outRel, updatedAt: now() })
        .where(eq(schema.storyboards.id, storyboardId)).run()
    })
    logTaskSuccess('VideoTask', 'split-concat', {
      storyboardId,
      group,
      parts: sorted.length,
      output: outRel,
      partDurations: sorted.map(t => parseTaskParams(t.params).duration),
    })
  } finally {
    finalizingGroups.delete(lockKey)
  }
}

async function estimateTaskFiremuxCost(
  type: TaskType,
  baseUrl: string | null | undefined,
  model: string | null | undefined,
  params: Record<string, any>,
  extra?: {
    duration?: number | null
    rawResult?: any
    responseHeaders?: Headers | null
  },
): Promise<FiremuxCostResult | null> {
  if (!isFiremuxBaseUrl(baseUrl) || !model) return null
  try {
    if (type === 'image') {
      return await calculateFiremuxImageCost({
        baseUrl,
        model,
        size: typeof params.size === 'string' ? params.size : undefined,
        quality: typeof params.quality === 'string' ? params.quality : undefined,
        count: 1,
        usageMetadata: extra?.rawResult?.usageMetadata || extra?.rawResult?.usage_metadata || null,
        responseHeaders: extra?.responseHeaders || null,
      })
    }
    const refVideos = Array.isArray(params.referenceVideoUrls) ? params.referenceVideoUrls : []
    return await calculateFiremuxVideoCost({
      baseUrl,
      model,
      duration: extra?.duration ?? params.resultDuration ?? params.duration ?? 5,
      resolution: typeof params.resolution === 'string' ? params.resolution : undefined,
      aspectRatio: typeof params.aspectRatio === 'string' ? params.aspectRatio : undefined,
      hasVideoInput: refVideos.length > 0,
      usage: extra?.rawResult?.usage || extra?.rawResult?.task?.usage || null,
      responseHeaders: extra?.responseHeaders || null,
    })
  } catch {
    return null
  }
}

async function createTask(
  type: TaskType,
  config: AIConfig,
  fields: {
    storyboardId?: number
    dramaId?: number
    sceneId?: number
    characterId?: number
    stylingId?: number
    propId?: number
    prompt: string
    model?: string | null
    splitGroup?: string | null
    partIndex?: number | null
    partTotal?: number | null
  },
  params: Record<string, unknown>,
): Promise<number> {
  const ts = now()
  const initialCost = await estimateTaskFiremuxCost(type, config.baseUrl, fields.model || config.model, params)
  const values = {
    type, ...fields, provider: config.provider, configId: config.id, configBaseUrl: config.baseUrl,
    stage: 'queued', params: JSON.stringify(params), costInfo: initialCost ? JSON.stringify(initialCost) : null,
    status: 'processing', createdAt: ts, updatedAt: ts,
  }
  // Check and insert under one SQLite write lock, including across simultaneous HTTP requests.
  const reservation = db.transaction(tx => {
    if (type === 'image') {
      const t = schema.sysTask
      const target = fields.stylingId ? eq(t.stylingId, fields.stylingId)
        : fields.characterId ? eq(t.characterId, fields.characterId)
        : fields.sceneId ? eq(t.sceneId, fields.sceneId)
        : fields.propId ? eq(t.propId, fields.propId)
        : fields.storyboardId ? eq(t.storyboardId, fields.storyboardId) : undefined
      if (target) {
        const rows = tx.select().from(t).where(and(target, eq(t.type, 'image'), eq(t.status, 'processing'))).all()
        const match = rows.find(row => row.configId === (config.id ?? null) && row.provider === config.provider &&
          row.model === (fields.model ?? null) && row.prompt === fields.prompt && row.params === values.params &&
          row.dramaId === (fields.dramaId ?? null) && row.storyboardId === (fields.storyboardId ?? null) &&
          row.stylingId === (fields.stylingId ?? null) && row.characterId === (fields.characterId ?? null) &&
          row.propId === (fields.propId ?? null) && row.sceneId === (fields.sceneId ?? null))
        if (match) return { id: match.id, reused: true }
      }
    }
    return { id: getInsertId(tx.insert(schema.sysTask).values(values).run()), reused: false }
  }, { behavior: 'immediate' })
  const { id } = reservation
  if (reservation.reused) return id
  enqueueGenerationTask(id, type, config, () => processTask(id, config))
  return id
}

function parseTaskParams(raw: string | null | undefined): Record<string, any> {
  if (!raw) return {}
  try {
    return JSON.parse(raw) || {}
  } catch {
    return {}
  }
}

async function processTask(id: number, config: AIConfig) {
  try {
    const [record] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, id))
    if (!record) return
    const type = record.type as TaskType
    const label = taskLabel(type)
    const params = parseTaskParams(record.params)
    logTaskProgress(label, 'build-request', {
      id,
      provider: config.provider,
      storyboardId: record.storyboardId,
      sceneId: record.sceneId,
      characterId: record.characterId,
    })

    let url: string, method: string, headers: Record<string, string>, body: unknown

    if (type === 'image') {
      const adapter = getImageAdapter(config.provider, config.protocol)
      const resolvedReferenceImages = await normalizeReferenceImages(params.referenceImages)
      if (params.frameType === 'storyboard_grid') {
        if (!resolvedReferenceImages.length) throw new Error('九宫格参考资产无法读取，请检查本地文件')
        resolvedReferenceImages.unshift(await storyboardGridGuide(['1080x1920','9:16'].includes(params.size)))
      }
      let imagePrompt = record.prompt
      if (typeof params.styleReference === 'string' && /^[a-z0-9-]+$/.test(params.styleReference)) {
        const file = params.styleReference + '-cover.webp'
        const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
        const dirs = [process.env.FRONTEND_DIST, path.join(root, 'frontend/app/public'), path.join(root, 'frontend/dist')]
        const ref = dirs.filter(Boolean).map(dir => path.join(dir!, 'styles', file)).find(p => fs.existsSync(p))
        if (!ref) throw new Error('项目风格参考图缺失，请检查前端资源：' + file)
        if (ref) {
          const sharp = (await import('sharp')).default
          // Preserve user reference order, and never displace a supplied identity reference.
          if (record.characterId && !resolvedReferenceImages.length &&
              ['3d-jade','3d-myth','3d-war','3d-daily'].includes(params.styleReference)) {
            resolvedReferenceImages.push(await characterLayoutGuide())
            imagePrompt += '\n第一张是版式示意，只取四个位置和空白脸区域，不取其画法、比例或颜色。全身视图为素面人台，左侧特写独有五官。所有视图的头饰、头盔、发式、年龄和服装严格取自角色描述，严禁照搬封面身份。'
          }
          const buffer = await sharp(ref).png().toBuffer()
          resolvedReferenceImages.push('data:image/png;base64,' + buffer.toString('base64'))
          imagePrompt += '\n最后一张参考图仅用于匹配绘制媒介、用光、配色与材质。主体、造型、构图遵循本次资产描述，不复制参考中的人物或物件。'
        }
      }
      ;({ url, method, headers, body } = await adapter.buildGenerateRequest(config, {
        id: record.id,
        model: record.model,
        prompt: imagePrompt,
        size: params.size,
        frameType: params.frameType,
        referenceImages: resolvedReferenceImages.length ? JSON.stringify(resolvedReferenceImages) : null,
      }))
    } else {
      const adapter = getVideoAdapter(config.provider, config.protocol)
      const resolvedImageUrl = await normalizeVideoReferenceUrl(params.imageUrl)
      const resolvedFirstFrameUrl = await normalizeVideoReferenceUrl(params.firstFrameUrl)
      const resolvedLastFrameUrl = await normalizeVideoReferenceUrl(params.lastFrameUrl)
      const resolvedReferenceImageUrls = await normalizeVideoReferenceUrls(params.referenceImageUrls)
      // 视频使用公网地址或云存储临时中转；短音色按厂商能力使用 data URL 或公网/中转地址。
      const effectiveProtocol = config.protocol || config.provider
      const resolvedReferenceVideoUrls = await resolvePublicMediaUrls(params.referenceVideoUrls, 'video', effectiveProtocol)
      const resolvedReferenceAudioUrls = await resolveReferenceAudioUrls(params.referenceAudioUrls, effectiveProtocol)
      const resolvedReferenceFileUrl = await resolvePublicMediaUrl(params.referenceFileUrl, 'file', effectiveProtocol)
      ;({ url, method, headers, body } = await adapter.buildGenerateRequest(config, {
        id: record.id,
        model: record.model,
        prompt: record.prompt,
        referenceMode: params.referenceMode,
        imageUrl: resolvedImageUrl,
        firstFrameUrl: resolvedFirstFrameUrl,
        lastFrameUrl: resolvedLastFrameUrl,
        referenceImageUrls: resolvedReferenceImageUrls.length ? JSON.stringify(resolvedReferenceImageUrls) : null,
        referenceVideoUrls: resolvedReferenceVideoUrls.length ? JSON.stringify(resolvedReferenceVideoUrls) : null,
        referenceAudioUrls: resolvedReferenceAudioUrls.length ? JSON.stringify(resolvedReferenceAudioUrls) : null,
        referenceFileUrl: resolvedReferenceFileUrl,
        referenceLinkUrl: params.referenceLinkUrl,
        generateAudio: params.generateAudio,
        duration: params.duration,
        aspectRatio: params.aspectRatio,
        resolution: params.resolution,
        seed: params.seed,
        promptExtend: params.promptExtend,
        watermark: params.watermark,
      }))
    }

    logTaskProgress(label, 'request', {
      id,
      provider: config.provider,
      method,
      url: redactUrl(url),
      model: record.model,
    })

    const isMultipart = body instanceof FormData
    logTaskPayload(label, 'request payload', {
      id, method, url, headers,
      // multipart 表单（如 OpenAI /v1/images/edits）无法 JSON 化，记录字段摘要
      body: isMultipart ? `[multipart/form-data: ${[...(body as FormData).keys()].join(', ')}]` : body,
    })

    // 建连前网络故障（UND_ERR_CONNECT_TIMEOUT/DNS/拒绝连接）安全退避重试并支持 Firemux .com <-> .cn 自动容灾；
    // Never repeat image POSTs automatically, including rate limits.
    let resp!: Response
    const maxSubmitAttempts = type === 'image' ? 1 : 4
    const serializedBody = isMultipart ? (body as FormData) : JSON.stringify(body)
    for (let attempt = 0; attempt < maxSubmitAttempts; attempt++) {
      resp = await fetchWithConnectRetry(
        url,
        {
          method,
          headers,
          body: serializedBody,
          signal: AbortSignal.timeout(600_000),
        },
        {
          maxRetries: type === 'image' ? 0 : 2,
          backoffMs: [800, 2_500],
          allowFiremuxFailover: type !== 'image',
          onRetry: ({ attempt: retryAttempt, delayMs, codes, failover, nextUrl }) => {
            logTaskWarn(label, 'connect-retry', {
              id,
              provider: config.provider,
              attempt: retryAttempt,
              delayMs,
              codes,
              failover,
              nextUrl: redactUrl(nextUrl),
            })
          },
        },
      )
      if (resp.status !== 429 || attempt === maxSubmitAttempts - 1) break
      const retryHeader = Number(resp.headers.get('Retry-After'))
      const waitMs = Number.isFinite(retryHeader) && retryHeader > 0
        ? Math.min(retryHeader * 1000, 30_000)
        : [2_000, 5_000, 10_000][attempt] ?? 10_000
      logTaskWarn(label, 'rate-limited-retry', { id, provider: config.provider, attempt: attempt + 1, waitMs })
      await new Promise(r => setTimeout(r, waitMs))
    }

    // Firemux 在响应头提供内部任务编号；即使 JSON 响应体中断也能查询原任务。
    const gatewayTaskId = resp.headers.get('X-Firemux-Task-Id') || resp.headers.get('X-Huobao-Task-Id')
    if (type === 'video' && gatewayTaskId) {
      await markPolling(id, gatewayTaskId)
      record.taskId = gatewayTaskId
    }

    if (!resp.ok) throw new Error(`API error ${resp.status}: ${await resp.text()}`)
    const result = await resp.json() as any
    logTaskPayload(label, 'response payload', { id, provider: config.provider, result })

    if (type === 'image') {
      const adapter = getImageAdapter(config.provider, config.protocol)
      const { isAsync, taskId, imageUrl } = adapter.parseGenerateResponse(result)

      if (!isAsync && imageUrl) {
        logTaskProgress(label, 'sync-complete', { id, imageUrl })
        await handleImageComplete(record, imageUrl, { rawResult: result, responseHeaders: resp.headers })
        return
      }

      if (!isAsync && !imageUrl) {
        // 同步模式但无 URL（Gemini 等返回 base64）
        const b64 = adapter.extractImageBase64(result)
        if (b64) {
          logTaskProgress(label, 'sync-base64-complete', { id, mimeType: b64.mimeType })
          await handleImageCompleteBase64(record, b64.data, b64.mimeType, { rawResult: result, responseHeaders: resp.headers })
          return
        }
        throw new Error('No image URL or base64 data in response')
      }

      await markPolling(id, taskId)
      await pollTask(record, config, taskId!)
      return
    }

    const adapter = getVideoAdapter(config.provider, config.protocol)
    const { isAsync, taskId, videoUrl, duration } = adapter.parseGenerateResponse(result)
    if (taskId) {
      await markPolling(id, taskId)
      record.taskId = taskId
    }

    if (!isAsync && videoUrl) {
      logTaskProgress(label, 'sync-complete', { id, videoUrl })
      await handleVideoComplete(record, videoUrl, duration ?? params.duration, { rawResult: result, responseHeaders: resp.headers })
      return
    }

    await markPolling(id, taskId)
    await pollTask(record, config, taskId!)
  } catch (err: any) {
    const [current] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, id))
    const uncertain = current?.type === 'video' && !current.taskId && !current.resultUrl
      && (err instanceof TypeError || /timeout|abort|No task_id|API error 5/i.test(err.message))
    await failTask(id, safeTaskError(err), uncertain ? 'submission_unknown' : undefined)
  }
}

async function markPolling(id: number, taskId: string | undefined) {
  await db.update(schema.sysTask)
    .set({ taskId, stage: 'polling', status: 'processing', updatedAt: now() })
    .where(eq(schema.sysTask.id, id))
  logTaskProgress('SysTask', 'poll-start', { id, taskId })
}

async function failTask(id: number, message: string, code?: string) {
  message = safeTaskError(message)
  logTaskError('SysTask', 'failed', { id, error: message })
  await db.update(schema.sysTask)
    .set({ status: 'failed', costInfo: null, errorMsg: safeTaskError(message), ...(code ? { errorCode: code } : {}), updatedAt: now() })
    .where(eq(schema.sysTask.id, id))
  // 失败同样是「生成过的记录」：写入设置页的生成记录台账（不可被任务删除影响）
  await recordTaskOutcome(id)
}

type SysTaskRecord = typeof schema.sysTask.$inferSelect

async function pollTask(record: SysTaskRecord, config: AIConfig, taskId: string) {
  const type = record.type as TaskType
  const label = taskLabel(type)
  const profile = POLL_PROFILES[type]
  // 任务实际模型可能不同于配置首位默认模型（工作台跨模型选择）；轮询（如 Agnes model_name）必须带任务模型
  const adapterConfig: AIConfig = record.model ? { ...config, model: record.model } : config
  const adapter = type === 'image' ? getImageAdapter(adapterConfig.provider, adapterConfig.protocol) : getVideoAdapter(adapterConfig.provider, adapterConfig.protocol)
  const startedAt = Date.now()

  for (let i = 0; i < profile.attempts; i++) {
    if (profile.maxDurationMs && Date.now() - startedAt >= profile.maxDurationMs) {
      await failTask(record.id, 'Timeout: Polling exceeded 10 minutes')
      return
    }
    await new Promise(r => setTimeout(r, getPollDelayMs(type, i, profile.intervalMs)))
    try {
      const { url, method, headers } = adapter.buildPollRequest(adapterConfig, taskId)
      logTaskProgress(label, 'poll-request', {
        id: record.id,
        taskId,
        provider: config.provider,
        method,
        url: redactUrl(url),
        attempt: i + 1,
      })
      const remainingMs = profile.maxDurationMs
        ? Math.max(1_000, profile.maxDurationMs - (Date.now() - startedAt))
        : 600_000
      const resp = await fetchWithConnectRetry(
        url,
        {
          method,
          headers,
          signal: AbortSignal.timeout(remainingMs),
        },
        { maxRetries: 1, backoffMs: [500], allowFiremuxFailover: true },
      )
      if (!resp.ok) continue
      const result = await resp.json() as any

      // 图片/视频 PollResponse 结构不同，这里统一按 any 取值后按 type 分支
      const pollResp: any = adapter.parsePollResponse(result)
      if (type === 'video' && pollResp.stage === 'transferring') {
        await db.update(schema.sysTask).set({ stage: 'transferring', updatedAt: now() }).where(eq(schema.sysTask.id, record.id))
      }

      if (pollResp.status === 'completed') {
        if (type === 'image') {
          if (pollResp.imageUrl) {
            logTaskSuccess(label, 'poll-complete', { id: record.id, taskId, imageUrl: pollResp.imageUrl })
            await handleImageComplete(record, pollResp.imageUrl, { rawResult: result, responseHeaders: resp.headers })
            return
          }
          if (adapter.provider === 'gemini') {
            // Gemini 可能返回 base64
            const b64 = (adapter as ReturnType<typeof getImageAdapter>).extractImageBase64(result)
            if (b64) {
              logTaskSuccess(label, 'poll-base64-complete', { id: record.id, taskId, mimeType: b64.mimeType })
              await handleImageCompleteBase64(record, b64.data, b64.mimeType, { rawResult: result, responseHeaders: resp.headers })
              return
            }
          }
        } else if (pollResp.videoUrl) {
          logTaskSuccess(label, 'poll-complete', { id: record.id, taskId, videoUrl: pollResp.videoUrl })
          await handleVideoComplete(record, pollResp.videoUrl, pollResp.duration, { rawResult: result, responseHeaders: resp.headers })
          return
        }
      }
      if (pollResp.status === 'failed') {
        // 上游明确失败（如内容审核拦截）属终态：立即落库，不重试不等待超时
        const deliveryFailed = /video_transfer_failed/.test(pollResp.error || '')
        if (deliveryFailed) await db.update(schema.sysTask).set({ stage: 'transferring' }).where(eq(schema.sysTask.id, record.id))
        await failTask(record.id, pollResp.error || 'Generation failed', deliveryFailed ? 'delivery_failed' : 'generation_failed')
        return
      }
    } catch (err: any) {
      const exhausted = i === profile.attempts - 1
        || (profile.maxDurationMs != null && Date.now() - startedAt >= profile.maxDurationMs)
      if (exhausted) {
        await failTask(record.id, `Timeout: ${err.message}`)
        return
      }
      logTaskWarn(label, 'poll-retry', { id: record.id, taskId, attempt: i + 1, error: err.message })
    }
  }
  await failTask(record.id, 'Timeout: polling attempts exhausted')
}

async function handleImageComplete(
  record: SysTaskRecord,
  imageUrl: string,
  meta?: { rawResult?: any; responseHeaders?: Headers | null },
) {
  // 先落库上游地址：即使本地下载失败，仍保留结果地址便于排查/恢复，不丢任务记录
  await db.update(schema.sysTask)
    .set({ resultUrl: imageUrl, stage: 'downloading', updatedAt: now() })
    .where(eq(schema.sysTask.id, record.id))

  let localPath: string
  try {
    localPath = await downloadFile(imageUrl, 'images')
  } catch (error) {
    await failTask(record.id, `图片下载到本地失败：${safeTaskError(error)}`, 'delivery_failed')
    return
  }
  // 列表页缩略图（前端按命名约定推导地址，失败不影响主流程）
  await generateImageThumb(localPath)

  const params = parseTaskParams(record.params)
  const cost = await estimateTaskFiremuxCost('image', record.configBaseUrl, record.model, params, meta)
  await writeBackImageAssets(record, localPath)
  await db.update(schema.sysTask)
    .set({
      resultUrl: imageUrl,
      localPath,
      ...(cost ? { costInfo: JSON.stringify(cost) } : {}),
      status: 'completed',
      stage: 'completed',
      errorCode: null,
      errorMsg: null,
      completedAt: now(),
      updatedAt: now(),
    })
    .where(eq(schema.sysTask.id, record.id))

  await recordTaskOutcome(record.id)
  logTaskSuccess('ImageTask', 'downloaded', {
    id: record.id,
    provider: record.provider,
    localPath,
    ...(cost ? { costUsd: cost.cost_usd, costCny: cost.cost_cny } : {}),
  })
}

async function handleImageCompleteBase64(
  record: SysTaskRecord,
  base64Data: string,
  mimeType: string,
  meta?: { rawResult?: any; responseHeaders?: Headers | null },
) {
  let localPath: string
  try {
    localPath = await saveBase64Image(base64Data, mimeType, 'images')
  } catch (error) {
    await failTask(record.id, `图片保存到本地失败：${safeTaskError(error)}`, 'delivery_failed')
    return
  }
  await generateImageThumb(localPath)

  const params = parseTaskParams(record.params)
  const cost = await estimateTaskFiremuxCost('image', record.configBaseUrl, record.model, params, meta)
  await writeBackImageAssets(record, localPath)
  await db.update(schema.sysTask)
    .set({
      localPath,
      ...(cost ? { costInfo: JSON.stringify(cost) } : {}),
      status: 'completed',
      stage: 'completed',
      errorCode: null,
      errorMsg: null,
      completedAt: now(),
      updatedAt: now(),
    })
    .where(eq(schema.sysTask.id, record.id))

  await recordTaskOutcome(record.id)
  logTaskSuccess('ImageTask', 'saved-base64', {
    id: record.id,
    provider: record.provider,
    mimeType,
    localPath,
    ...(cost ? { costUsd: cost.cost_usd, costCny: cost.cost_cny } : {}),
  })
}

// 图片完成后回写业务表：分镜(按 frameType)、角色造型卡、角色默认形象、场景、道具
export async function writeBackImageAssets(record: SysTaskRecord, localPath: string) {
  const params = parseTaskParams(record.params)
  if (record.storyboardId) {
    if (params.frameType === 'storyboard_grid') {
      await validateStoryboardGrid(getAbsolutePath(localPath), ['1080x1920','9:16'].includes(params.size))
    }
    const frameType = imageFrameSlot(params.frameType)
    // 同一帧位上已有更新的生图任务时，旧任务不得覆盖新结果
    if (!await hasNewerImageTask(record, eq(schema.sysTask.storyboardId, record.storyboardId), frameType)) {
      const sbUpdate: Record<string, any> = { updatedAt: now() }
      if (frameType === 'first_frame') sbUpdate.firstFrameImage = localPath
      else if (frameType === 'last_frame') sbUpdate.lastFrameImage = localPath
      else sbUpdate.composedImage = localPath
      await db.update(schema.storyboards).set(sbUpdate).where(eq(schema.storyboards.id, record.storyboardId))
    }
  }
  const stylingId = record.stylingId ?? (Number.isInteger(params.stylingId) ? Number(params.stylingId) : null)
  if (stylingId) {
    if (!await hasNewerImageTask(record, eq(schema.sysTask.stylingId, stylingId))) {
      await db.update(schema.characterStylings)
        .set({ imageUrl: localPath, localPath, updatedAt: now() })
        .where(eq(schema.characterStylings.id, stylingId))
    }
  } else if (record.characterId && !await hasNewerImageTask(record, and(eq(schema.sysTask.characterId, record.characterId), isNull(schema.sysTask.stylingId))!)) {
    await db.update(schema.characters).set({ imageUrl: localPath, localPath, updatedAt: now() }).where(eq(schema.characters.id, record.characterId))
  }
  if (record.sceneId && !await hasNewerImageTask(record, eq(schema.sysTask.sceneId, record.sceneId))) {
    await db.update(schema.scenes).set({ imageUrl: localPath, localPath, status: 'completed', updatedAt: now() }).where(eq(schema.scenes.id, record.sceneId))
  }
  if (record.propId && !await hasNewerImageTask(record, eq(schema.sysTask.propId, record.propId))) {
    await db.update(schema.props).set({ imageUrl: localPath, localPath, updatedAt: now() }).where(eq(schema.props.id, record.propId))
  }
}

/** 分镜图片回写的帧位：首帧/尾帧/合成图写不同列，只有同帧位才互相覆盖 */
function imageFrameSlot(frameType: unknown): 'first_frame' | 'last_frame' | 'composed' {
  if (frameType === 'first_frame') return 'first_frame'
  if (frameType === 'last_frame') return 'last_frame'
  return 'composed'
}

/**
 * 同一资产上是否已有更新的生图任务。
 *
 * 视频回写（handleVideoComplete）已有等价保护：先发后至的旧任务不能覆盖用户后来生成的视频。
 * 图片回写原先没有：同一资产同时提交两次生图时，先完成的旧任务会把新结果覆盖回旧图。
 * 同一分镜的不同帧位写不同列，互不覆盖，仍各自回写。
 */
async function hasNewerImageTask(record: SysTaskRecord, condition: SQL<unknown>, frameType?: 'first_frame' | 'last_frame' | 'composed'): Promise<boolean> {
  const rows = await db.select({ id: schema.sysTask.id, params: schema.sysTask.params })
    .from(schema.sysTask)
    .where(and(eq(schema.sysTask.type, 'image'), gt(schema.sysTask.id, record.id), condition))
  if (!rows.length) return false
  if (!frameType) return true
  const conflicts = rows.some(row => imageFrameSlot(parseTaskParams(row.params).frameType) === frameType)
  if (conflicts) {
    logTaskProgress('ImageTask', 'writeback-skipped', {
      id: record.id,
      reason: 'newer-task-exists',
      frameType,
    })
  }
  return conflicts
}

async function handleVideoComplete(
  record: SysTaskRecord,
  videoUrl: string,
  duration: number | null | undefined,
  meta?: { rawResult?: any; responseHeaders?: Headers | null },
) {
  // 先落库地址与实际时长；后续下载失败仍可恢复，且不重新提交生成。
  const isSplitTask = Number(record.partTotal || 0) > 1
  const params: Record<string, any> = { ...parseTaskParams(record.params), resultDuration: duration }
  const cost = await estimateTaskFiremuxCost('video', record.configBaseUrl, record.model, params, {
    duration: duration ?? params.duration,
    rawResult: meta?.rawResult,
    responseHeaders: meta?.responseHeaders,
  })
  await db.update(schema.sysTask).set({
    resultUrl: videoUrl,
    params: JSON.stringify(params),
    ...(cost ? { costInfo: JSON.stringify(cost) } : {}),
    stage: 'downloading',
    status: 'processing',
    errorCode: null,
    errorMsg: null,
    updatedAt: now(),
  })
    .where(eq(schema.sysTask.id, record.id))
  try {
    const localPath = record.localPath && fs.existsSync(getAbsolutePath(record.localPath))
      ? record.localPath : await downloadVideo(videoUrl, record.id)
    await db.update(schema.sysTask).set({ localPath, stage: 'saving', updatedAt: now() }).where(eq(schema.sysTask.id, record.id))
    await extractVideoPoster(localPath)
    // 完成状态与业务回写原子提交；恢复旧任务不能覆盖用户后来生成的视频。
    db.transaction(tx => {
      const newer = record.storyboardId ? tx.select({ id: schema.sysTask.id }).from(schema.sysTask)
        .where(and(eq(schema.sysTask.storyboardId, record.storyboardId), eq(schema.sysTask.type, 'video'), gt(schema.sysTask.id, record.id))).get() : null
      // 分段任务只标记自身完成，不回写 storyboards.video_url/duration；全部段完成后由 finalizeSplitGroup 拼接回写
      if (record.storyboardId && !newer && !isSplitTask) tx.update(schema.storyboards)
        .set({ videoUrl: localPath, duration: duration || undefined, updatedAt: now() })
        .where(eq(schema.storyboards.id, record.storyboardId)).run()
      tx.update(schema.sysTask).set({
        localPath,
        ...(cost ? { costInfo: JSON.stringify(cost) } : {}),
        status: 'completed',
        stage: 'completed',
        errorCode: null,
        errorMsg: null,
        completedAt: now(),
        updatedAt: now(),
      }).where(eq(schema.sysTask.id, record.id)).run()
    })
    if (isSplitTask && record.storyboardId && record.splitGroup) {
      try {
        await finalizeSplitGroup(record.storyboardId, record.splitGroup)
      } catch (error) {
        await failTask(record.id, `分段拼接失败：${safeTaskError(error)}`, 'merge_failed')
        return
      }
    }
    await recordTaskOutcome(record.id)
    if (cost) {
      logTaskSuccess('VideoTask', 'firemux-cost', {
        id: record.id,
        model: cost.model,
        costUsd: cost.cost_usd,
        costCny: cost.cost_cny,
        breakdown: cost.breakdown,
      })
    }
  } catch (error) {
    await failTask(record.id, safeTaskError(error), 'delivery_failed')
  }
}

async function recoveryConfig(record: SysTaskRecord): Promise<AIConfig> {
  if (record.configId) {
    const config = await getConfigById(record.configId)
    if (config && config.provider === record.provider && config.baseUrl === record.configBaseUrl) return config
    throw new Error('原视频服务配置已删除、停用或地址变更，请恢复原配置')
  }
  // 旧任务只在同厂商唯一配置时恢复，绝不任意换服务商查询。
  const rows = (await db.select().from(schema.aiServiceConfigs)).filter(c => c.isActive && c.serviceType === 'video' && c.provider === record.provider)
  if (rows.length === 1) {
    const config = await getConfigById(rows[0].id)
    if (config) return config
  }
  throw new Error('历史任务无法确定原服务配置，请先核对配置')
}

export async function recoverVideoTask(id: number): Promise<void> {
  const [record] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, id))
  if (!record || record.type !== 'video') throw new Error('视频任务不存在')
  if (activeTasks.has(id) || record.status === 'completed') return
  if (!record.resultUrl && !record.taskId) throw new Error('未保存上游任务编号，请先核对上游记录，勿重复生成')
  if (record.errorCode === 'generation_failed') throw new Error('上游已确认生成失败，无法恢复原任务')
  // 在任何异步配置读取前获取锁，重复点击不会启动多个下载。
  activeTasks.add(id)
  try {
    const config = record.taskId && !record.resultUrl ? await recoveryConfig(record) : null
    await db.update(schema.sysTask).set({ status: 'processing', errorMsg: null, errorCode: null,
      stage: record.resultUrl ? 'downloading' : record.stage === 'transferring' || record.errorCode === 'delivery_failed' ? 'transferring' : 'polling', updatedAt: now() }).where(eq(schema.sysTask.id, id))
    void (async () => {
      if (record.resultUrl) {
        await handleVideoComplete(record, record.resultUrl, parseTaskParams(record.params).resultDuration)
        const [fresh] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, id))
        if (fresh?.status !== 'failed' || !record.taskId) return
        // 签名链接可能过期：重新查询原任务拿新地址。
      }
      const originalConfig = config ?? await recoveryConfig(record)
      // Firemux 的交付恢复是独立接口；只在其明确返回交付失败时调用。
      const recoveryProtocol = originalConfig.protocol || originalConfig.provider
      if (recoveryProtocol === 'minimax' && (record.errorCode === 'delivery_failed' || record.stage === 'transferring') && !record.resultUrl) {
        const req = getVideoAdapter('minimax').buildPollRequest(originalConfig, record.taskId!)
        const resp = await fetch(`${req.url}/recover`, { method: 'POST', headers: req.headers, signal: AbortSignal.timeout(30_000) })
        if (!resp.ok) throw new Error(`Video delivery recovery HTTP ${resp.status}`)
      }
      await markPolling(id, record.taskId!)
      await pollTask(record, originalConfig, record.taskId!)
    })().catch(error => failTask(id, safeTaskError(error), 'recovery_failed')).finally(() => activeTasks.delete(id))
  } catch (error) {
    activeTasks.delete(id)
    throw error
  }
}

export async function resumeInterruptedTasks() {
  const tasks = await db.select().from(schema.sysTask).where(eq(schema.sysTask.status, 'processing')).orderBy(desc(schema.sysTask.id))
  for (const task of tasks) {
    if (task.type === 'video' && (task.taskId || task.resultUrl)) {
      try { await recoverVideoTask(task.id) } catch (error) { await failTask(task.id, safeTaskError(error), 'recovery_failed') }
    } else if (task.stage === 'queued' && task.configId && !task.taskId && !task.resultUrl) {
      // 排队中尚未向上游发送请求即重启的任务：安全重新入队，不会重复计费
      const cfg = await getConfigById(task.configId)
      if (cfg) {
        enqueueGenerationTask(task.id, task.type as TaskType, cfg, () => processTask(task.id, cfg))
      } else {
        await failTask(task.id, '服务重启且原服务配置已停用，排队任务已取消', 'interrupted')
      }
    } else {
      await failTask(task.id, task.type === 'video' ? '服务中断，提交结果待确认，请先核对上游记录' : '服务重启，生成任务中断，请重试',
        task.type === 'video' ? 'submission_unknown' : 'interrupted')
    }
  }
}

// ─── 参考素材归一化 ───────────────────────────────────────────────

async function normalizeReferenceImages(refs: string[] | null | undefined): Promise<string[]> {
  if (!Array.isArray(refs) || !refs.length) return []

  const deduped = Array.from(
    new Set(
      refs
        .map((item) => String(item || '').trim())
        .filter(Boolean),
    ),
  )

  const normalized = await Promise.all(deduped.map(async (value) => {
    if (value.startsWith('data:image/')) return value
    if (value.startsWith('static/') || value.startsWith('/static/')) {
      const localPath = value.startsWith('/static/') ? value.slice(1) : value
      try {
        return await readImageAsCompressedDataUrl(localPath, {
          maxWidth: 768,
          maxHeight: 768,
          quality: 68,
        })
      } catch (err) {
        logTaskWarn('ImageTask', 'reference-read-failed', { path: localPath, error: (err as Error).message })
        return null
      }
    }
    // 远程 URL：下载压缩为 data URL，保证 multipart 上传（OpenAI edits）/ inline_data（Gemini）都可用
    if (/^https?:\/\//.test(value)) {
      try {
        return await fetchImageAsCompressedDataUrl(value, {
          maxWidth: 768,
          maxHeight: 768,
          quality: 68,
        })
      } catch (err) {
        logTaskWarn('ImageTask', 'reference-fetch-failed', { url: value, error: (err as Error).message })
        return null
      }
    }
    return value
  }))

  return normalized.filter((item): item is string => !!item).slice(0, 6)
}

async function normalizeVideoReferenceUrl(value: string | null | undefined): Promise<string | null> {
  const raw = String(value || '').trim()
  if (!raw) return null
  if (raw.startsWith('data:image/')) return raw
  if (raw.startsWith('static/') || raw.startsWith('/static/')) {
    const localPath = raw.startsWith('/static/') ? raw.slice(1) : raw
    try {
      // 视频参考图直接编码原文件，保留原始尺寸、格式、透明通道和画质。
      return readImageAsDataUrl(localPath)
    } catch (err) {
      logTaskWarn('VideoTask', 'reference-read-failed', { path: localPath, error: (err as Error).message })
      return null
    }
  }
  return raw
}

async function normalizeVideoReferenceUrls(refs: string[] | null | undefined): Promise<string[]> {
  if (!Array.isArray(refs) || !refs.length) return []
  const normalized = await Promise.all(
    Array.from(new Set(refs.map((item) => String(item || '').trim()).filter(Boolean))).map((item) => normalizeVideoReferenceUrl(item)),
  )
  return normalized.filter((item): item is string => !!item)
}

/**
 * 将参考视频/音频/文件解析为上游视频生成 API 可访问的 URL。
 * http(s)/dataURL 直通；本地 static 路径优先走 PUBLIC_BASE_URL，其次自动走 S3/R2/OSS/COS 云中转，
 * 两者均未配置时抛出可操作的中文指引。
 */
async function resolvePublicMediaUrl(value: string | null | undefined, kind: 'video' | 'audio' | 'file', protocol?: string | null): Promise<string | null> {
  const raw = String(value || '').trim()
  if (!raw) return null
  if (raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('data:')) return raw
  if (raw.startsWith('static/') || raw.startsWith('/static/')) {
    // hxyyds 适配器会先将本地参考素材上传至 /api/v1/files 换取公网地址
    if (String(protocol || '').trim().toLowerCase() === 'hxyyds') return raw
    const base = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '')
    if (base) {
      const p = raw.startsWith('/') ? raw : `/${raw}`
      return signPublicStaticUrl(`${base}${p}`)
    }
    if (isMediaRelayReady()) {
      return uploadLocalMediaToRelay(raw)
    }
    const label = kind === 'video' ? '视频' : kind === 'audio' ? '音频' : '文件'
    throw new Error(
      `参考${label}为本地路径 ${raw}，但当前未配置 PUBLIC_BASE_URL 且未启用云存储临时中转，上游视频生成 API 无法访问内网地址。` +
      `请前往「设置 → 存储位置」配置云存储中转（R2/OSS/COS/S3），或在服务器 .env 配置 PUBLIC_BASE_URL。`,
    )
  }
  return raw
}

async function resolvePublicMediaUrls(refs: string[] | null | undefined, kind: 'video' | 'audio', protocol?: string | null): Promise<string[]> {
  if (!Array.isArray(refs) || !refs.length) return []
  const items = Array.from(new Set(refs.map((item) => String(item || '').trim()).filter(Boolean)))
  const resolved = await Promise.all(items.map((item) => resolvePublicMediaUrl(item, kind, protocol)))
  return resolved.filter((item): item is string => !!item)
}

function normalizeStoredVideoResolution(resolution: string | null | undefined): string | undefined {
  const value = String(resolution || '').trim().toLowerCase()
  if (value === '480p' || value === '720p' || value === '1080p') return value
  if (value === '2k') return '2K'
  return undefined
}
