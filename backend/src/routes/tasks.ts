import { storyboardGridPrompt } from '../services/storyboard-grid.js'
import { previousFrame } from '../services/previous-frame.js'
import { Hono } from 'hono'
import { and, desc, eq, type SQL } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { success, created, badRequest } from '../utils/response.js'
import { generateImage, generateVideo, generateVideoGroup, recoverVideoTask, resolveVideoPlan } from '../services/generation.js'
import { safeTaskError } from '../services/video-download.js'
import { resolveGenerationConfig } from '../services/ai.js'
import { getDramaStylePrompt } from '../services/style-preset.js'
import { resolveStoryboardVoiceReferences } from '../services/character-voice-references.js'
import { logTaskError, logTaskPayload, logTaskStart, logTaskSuccess } from '../utils/task-logger.js'
import { listGenerationRecords } from '../services/generation-records.js'

const app = new Hono()

// POST /tasks/video-plan — 只读预览：当前视频模型单次时长策略与分段计划（供 STEP 03/批量确认显示拆分与费用）
app.post('/video-plan', async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}))
    const duration = Math.round(Number(body.duration) || 0)
    if (!(duration > 0)) return badRequest(c, 'duration 必须为正整数秒')
    const rawConfigId = Number(body.config_id)
    const configId = Number.isFinite(rawConfigId) && rawConfigId > 0 ? rawConfigId : undefined
    const resolved = await resolveVideoPlan(duration, configId, body.model || undefined)
    return success(c, {
      duration,
      model: resolved.model,
      provider: resolved.config.provider,
      protocol: resolved.protocol,
      policy: resolved.policy,
      needs_split: resolved.plan.needsSplit,
      parts: resolved.plan.parts,
      part_count: resolved.plan.parts.length,
    })
  } catch (err: any) {
    return badRequest(c, err.message)
  }
})

app.post('/:id/recover', async c => {
  try {
    await recoverVideoTask(Number(c.req.param('id')))
    return success(c, { id: Number(c.req.param('id')) })
  } catch (error) { return badRequest(c, safeTaskError(error)) }
})

app.get('/:id/diagnostics', async c => {
  const [task] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, Number(c.req.param('id'))))
  if (!task) return badRequest(c, '任务不存在')
  return success(c, { id: task.id, upstreamTaskId: task.taskId, provider: task.provider, model: task.model,
    status: task.status, stage: task.stage, errorCode: task.errorCode, error: safeTaskError(task.errorMsg),
    hasResult: !!task.resultUrl, hasLocalFile: !!task.localPath, createdAt: task.createdAt, updatedAt: task.updatedAt,
    version: process.env.HUOBAO_VERSION || 'development' })
})

type TaskType = 'image' | 'video'

const WAN_MEDIA_TYPES = new Set([
  'first_frame',
  'last_frame',
  'reference_image',
  'reference_video',
  'reference_audio',
  'file',
  'link',
])

/**
 * 兼容项目原有扁平入参，也支持 Wan 3.0 官方 model/input/parameters 结构。
 */
function normalizeVideoRequest(body: any) {
  const input = body.input && typeof body.input === 'object' && !Array.isArray(body.input) ? body.input : {}
  const parameters = body.parameters && typeof body.parameters === 'object' && !Array.isArray(body.parameters)
    ? body.parameters
    : {}
  const media = Array.isArray(input.media) ? input.media : []

  const mediaUrls = (type: string) => media
    .filter((item: any) => item?.type === type)
    .map((item: any) => item?.url)

  return {
    ...body,
    prompt: body.prompt ?? input.prompt ?? '',
    reference_image_urls: body.reference_image_urls ?? mediaUrls('reference_image'),
    reference_video_urls: body.reference_video_urls ?? mediaUrls('reference_video'),
    reference_audio_urls: body.reference_audio_urls ?? mediaUrls('reference_audio'),
    first_frame_url: body.first_frame_url ?? mediaUrls('first_frame')[0],
    last_frame_url: body.last_frame_url ?? mediaUrls('last_frame')[0],
    file_url: body.file_url ?? mediaUrls('file')[0],
    link_url: body.link_url ?? mediaUrls('link')[0],
    generate_audio: body.generate_audio ?? parameters.audio,
    duration: body.duration ?? parameters.duration,
    aspect_ratio: body.aspect_ratio ?? parameters.ratio,
    resolution: body.resolution ?? parameters.resolution,
    seed: body.seed ?? parameters.seed,
    prompt_extend: body.prompt_extend ?? parameters.prompt_extend,
    watermark: body.watermark ?? parameters.watermark,
    official_media: media,
  }
}

/**
 * 视频入参校验：
 * - 基础结构校验对所有厂商生效
 * - 已知模型家族（Wan 3.0 / HappyWan、MAGI-2、Seedance 2.x、MiniMax H3）保留原有素材上限与模式约束
 * - 未知模型（含自定义厂商 + 任意模型名）跳过本地能力白名单，交由上游 API 决定
 */
export function validateVideoRequest(body: any, provider?: string, protocol?: string | null, model?: string | null): string | null {
  for (const key of ['reference_image_urls', 'reference_video_urls', 'reference_audio_urls']) {
    if (body[key] !== undefined && !Array.isArray(body[key])) return `${key} 必须为数组`
    if (Array.isArray(body[key]) && body[key].some((url: any) => typeof url !== 'string' || !url.trim())) {
      return `${key} 中的每个 URL 都必须为非空字符串`
    }
  }

  if (body.official_media.length) {
    for (const item of body.official_media) {
      if (!item || typeof item !== 'object' || !WAN_MEDIA_TYPES.has(item.type) || typeof item.url !== 'string' || !item.url.trim()) {
        return 'input.media 中的每项都必须包含官方支持的 type 和非空 url'
      }
    }
    for (const type of ['first_frame', 'last_frame', 'file', 'link']) {
      if (body.official_media.filter((item: any) => item.type === type).length > 1) {
        return `Wan 3.0 input.media 中 ${type} 最多 1 项`
      }
    }
  }

  const imgs = body.reference_image_urls.length
  const vids = body.reference_video_urls.length
  const auds = body.reference_audio_urls.length
  const first = Boolean(body.first_frame_url)
  const last = Boolean(body.last_frame_url)
  const file = Boolean(body.file_url)
  const link = Boolean(body.link_url)

  const effectiveProtocol = String(protocol || provider || '').trim().toLowerCase()
  // Agnes / hxyyds 视频协议不做本地能力/模式拦截，参数结构由适配器组装并交由上游校验
  if (effectiveProtocol === 'agnes' || effectiveProtocol === 'hxyyds') return null

  const modelName = String(model || body.model || '').trim()
  const lowerModel = modelName.toLowerCase()

  const isWan3Model = /^wan3\.0-video(?:-prime)?$/i.test(modelName)
  const isHappyWan = /^happywan(?:-prime)?$/i.test(modelName)
  const isMagiModel = /^magi-2/i.test(modelName)
  const isSeedance2Model = /^doubao-seedance-2-/i.test(modelName)
  const isMiniMaxH3Model = /^minimax-h3/i.test(modelName)

  if (effectiveProtocol === 'aliyun' && (isWan3Model || isHappyWan)) {
    const maxImgs = isHappyWan ? 50 : 10
    const maxVids = isHappyWan ? 10 : 5
    const maxAuds = isHappyWan ? 10 : 5
    const maxTotal = isHappyWan ? 70 : 20
    const label = isHappyWan ? 'HappyWan' : 'Wan 3.0'
    if (imgs > maxImgs || vids > maxVids || auds > maxAuds) {
      return `${label} 参考素材超限：图片≤${maxImgs}、视频≤${maxVids}、音频≤${maxAuds}`
    }
    if (last && !first) return `${label} 尾帧必须与首帧同时传入`
    if (file && link) return `${label} file 与 link 不能同时传入`
    if ((first || last) && (imgs + vids + auds > 0 || file || link)) {
      return `${label} 的 first_frame/last_frame 不能与 reference_image/reference_video/reference_audio/file/link 混用`
    }
    const total = imgs + vids + auds + Number(first) + Number(last) + Number(file) + Number(link)
    if (total > maxTotal) return `${label} input.media 最多 ${maxTotal} 项`
  } else if (effectiveProtocol === 'sandai' && isMagiModel) {
    if (imgs > 9 || vids > 3 || auds > 3) return 'MAGI-2 参考素材超限：图片≤9、视频≤3、音频≤3'
    if (last && !first) return 'MAGI-2 尾帧必须与首帧同时传入'
  } else if ((effectiveProtocol === 'volcengine' && isSeedance2Model) || (effectiveProtocol === 'minimax' && isMiniMaxH3Model)) {
    if (imgs > 9 || vids > 3 || auds > 3) return '参考素材超限：图片≤9、视频≤3、音频≤3'
    if (auds > 0 && imgs + vids === 0) return '参考音频需要至少 1 个参考图片或视频'
  }

  if (!String(body.prompt || '').trim() && imgs + vids + auds === 0 && !first && !last && !file && !link) {
    return '视频生成需要至少一个参考素材或 prompt'
  }
  return null
}

function withParsedCost<T extends { costInfo?: string | null }>(row: T | null | undefined) {
  if (!row) return row
  let cost = null
  if (row.costInfo) {
    try { cost = JSON.parse(row.costInfo) } catch {}
  }
  return { ...row, cost }
}

// POST /tasks — 发起生成任务（body.type: image | video）
app.post('/', async (c) => {
  const body = await c.req.json()
  const type = body.type as TaskType
  if (type !== 'image' && type !== 'video') return badRequest(c, 'type 必须为 image 或 video')

  if (type === 'image') {
    if (!body.prompt) return badRequest(c, '提示词必填')
  }

  const videoBody = type === 'video' ? normalizeVideoRequest(body) : null

  try {
    if (type === 'video' && body.storyboard_id) {
      const [latest] = await db.select().from(schema.sysTask).where(and(
        eq(schema.sysTask.type, 'video'), eq(schema.sysTask.storyboardId, Number(body.storyboard_id))
      )).orderBy(desc(schema.sysTask.id)).limit(1)
      if (latest?.status === 'processing') return badRequest(c, '该分镜已有运行中的任务，请等待结果')
      if (latest?.status === 'failed' && body.force_new !== true) {
        return badRequest(c, '请先恢复原任务；重新生成需明确确认可能再次计费')
      }
    }
    // 请求显式指定 config_id（工作台模型下拉跨厂商切换）时优先；
    // 未指定时按当前启用且优先级最高的配置解析（不再回退到建集时锁定的旧配置）
    const rawConfigId = Number(body.config_id)
    const configId: number | undefined = Number.isFinite(rawConfigId) && rawConfigId > 0 ? rawConfigId : undefined
    let episodeResolution: string | undefined
    let storyboardDramaId: number | undefined
    if (body.storyboard_id) {
      const [sb] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, Number(body.storyboard_id)))
      if (sb) {
        const [ep] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, sb.episodeId))
        if (type === 'video' && ep?.resolution) episodeResolution = ep.resolution
        storyboardDramaId = ep?.dramaId ?? undefined
      }
    }

    let splitDuration = 0
    if (type === 'video' && videoBody) {
      const effectiveConfig = await resolveGenerationConfig('video', configId)
      const effectiveModel = videoBody.model || effectiveConfig?.model
      if (body.continue_previous === true) {
        if ((effectiveConfig?.protocol || effectiveConfig?.provider) !== 'hxyyds' || !body.storyboard_id || videoBody.first_frame_url || videoBody.image_url)
          return badRequest(c, '接续尾帧需要慧心视频模型、当前分镜和空首帧')
        if (!Array.isArray(videoBody.reference_image_urls)) return badRequest(c,'参考图格式错误')
        videoBody.first_frame_url = await previousFrame(Number(body.storyboard_id))
        videoBody.prompt = '以上一段最后一帧为起点，保持画面左右、视线、光向和人物造型，动作从上一刻继续，禁止重演或定格。\n' + videoBody.prompt
      }
      const validationError = validateVideoRequest(videoBody, effectiveConfig?.provider, effectiveConfig?.protocol, effectiveModel)
      if (validationError) return badRequest(c, validationError)
      const requestedDuration = Math.round(Number(videoBody.duration) || 0)
      const planned = requestedDuration > 0 && body.storyboard_id
        ? await resolveVideoPlan(requestedDuration, configId, effectiveModel).catch(() => null)
        : null
      if (planned?.plan.needsSplit) {
        // 分段生成：逐段切片提示词并在 generateVideoGroup 内按段解析音色引用
        splitDuration = requestedDuration
      } else {
        const voices = await resolveStoryboardVoiceReferences(String(videoBody.prompt || ''), Number(body.storyboard_id) || undefined, videoBody.reference_audio_urls)
        videoBody.prompt = voices.prompt
        videoBody.reference_audio_urls = voices.audioUrls
        if (voices.hasVoiceReferences && videoBody.generate_audio === false) return badRequest(c, '引用角色音色时需要开启视频声音')
        const referenceError = validateVideoRequest(videoBody, effectiveConfig?.provider, effectiveConfig?.protocol, effectiveModel)
        if (referenceError) return badRequest(c, referenceError)
      }
    }

    logTaskStart('TaskAPI', 'generate', {
      type,
      storyboardId: body.storyboard_id,
      sceneId: body.scene_id,
      characterId: body.character_id,
      dramaId: body.drama_id,
    })
    logTaskPayload('TaskAPI', 'request body', body)

    // 视频生成时把项目视觉风格词注入提示词最前方（与图片侧的自动注入保持一致口径）
    let videoPrompt = videoBody?.prompt
    if (type === 'video' && String(videoPrompt || '').trim()) {
      const dramaId = body.drama_id ?? storyboardDramaId ?? null
      const stylePrompt = await getDramaStylePrompt(dramaId)
      if (stylePrompt) videoPrompt = `${stylePrompt}，\n${videoPrompt}`
    }

    if (type === 'video' && videoBody && splitDuration > 0) {
      const dramaIdForStyle = body.drama_id ?? storyboardDramaId ?? null
      const stylePrompt = await getDramaStylePrompt(dramaIdForStyle)
      const result = await generateVideoGroup({
        forceNew: body.force_new === true,
        storyboardId: body.storyboard_id,
        dramaId: body.drama_id,
        prompt: videoBody.prompt,
        stylePrompt,
        model: videoBody.model,
        referenceMode: 'reference',
        imageUrl: videoBody.image_url,
        firstFrameUrl: videoBody.first_frame_url,
        lastFrameUrl: videoBody.last_frame_url,
        referenceImageUrls: videoBody.reference_image_urls,
        referenceVideoUrls: videoBody.reference_video_urls,
        referenceAudioUrls: videoBody.reference_audio_urls,
        referenceFileUrl: videoBody.file_url,
        referenceLinkUrl: videoBody.link_url,
        generateAudio: videoBody.generate_audio,
        duration: splitDuration,
        aspectRatio: videoBody.aspect_ratio,
        resolution: episodeResolution || videoBody.resolution,
        seed: videoBody.seed,
        promptExtend: videoBody.prompt_extend,
        watermark: videoBody.watermark,
        configId,
      })
      const [record] = await db.select().from(schema.sysTask)
        .where(eq(schema.sysTask.id, result.taskId))
      logTaskSuccess('TaskAPI', 'generate-split', {
        taskId: result.taskId, type, splitGroup: result.split?.group, parts: result.split?.part_count,
      })
      return created(c, { ...withParsedCost(record), split: result.split })
    }

    if (type === 'image' && body.frame_type === 'storyboard_grid') {
      const [owner] = await db.select({dramaId:schema.episodes.dramaId}).from(schema.storyboards)
        .innerJoin(schema.episodes,eq(schema.storyboards.episodeId,schema.episodes.id))
        .where(eq(schema.storyboards.id,Number(body.storyboard_id)))
      if (!owner || owner.dramaId !== Number(body.drama_id)) return badRequest(c, '分镜与项目不匹配')
      if (!Array.isArray(body.reference_images) || !body.reference_images.length) return badRequest(c, '请先绑定资产参考图')
      const style = await getDramaStylePrompt(owner.dramaId)
      body.prompt = storyboardGridPrompt(style, body.prompt)
    }

    const id = type === 'image'
      ? await generateImage({
        storyboardId: body.storyboard_id,
        dramaId: body.drama_id,
        sceneId: body.scene_id,
        characterId: body.character_id,
        propId: body.prop_id,
        prompt: body.prompt,
        model: body.model,
        size: body.size,
        referenceImages: body.reference_images,
        frameType: body.frame_type,
        configId,
      })
      : await generateVideo({
        forceNew: body.force_new === true,
        storyboardId: body.storyboard_id,
        dramaId: body.drama_id,
        prompt: videoPrompt,
        model: videoBody!.model,
        referenceMode: 'reference',
        imageUrl: videoBody!.image_url,
        firstFrameUrl: videoBody!.first_frame_url,
        lastFrameUrl: videoBody!.last_frame_url,
        referenceImageUrls: videoBody!.reference_image_urls,
        referenceVideoUrls: videoBody!.reference_video_urls,
        referenceAudioUrls: videoBody!.reference_audio_urls,
        referenceFileUrl: videoBody!.file_url,
        referenceLinkUrl: videoBody!.link_url,
        generateAudio: videoBody!.generate_audio,
        duration: videoBody!.duration,
        aspectRatio: videoBody!.aspect_ratio,
        resolution: episodeResolution || videoBody!.resolution,
        seed: videoBody!.seed,
        promptExtend: videoBody!.prompt_extend,
        watermark: videoBody!.watermark,
        configId,
      })

    const [record] = await db.select().from(schema.sysTask)
      .where(eq(schema.sysTask.id, id))
    logTaskSuccess('TaskAPI', 'generate', { taskId: id, type, provider: record?.provider })
    return created(c, withParsedCost(record))
  } catch (err: any) {
    logTaskError('TaskAPI', 'generate', { type, error: err.message })
    return badRequest(c, err.message)
  }
})

// GET /tasks/records — 设置页「生成记录」历史台账（持久化、只读；任务被删除也不影响这里的记录）
// 必须注册在 GET /tasks/:id 之前，否则 records 会被当成 :id 解析。
app.get('/records', async (c) => {
  try {
    const data = await listGenerationRecords({
      type: c.req.query('type') || undefined,
      status: c.req.query('status') || undefined,
      q: c.req.query('q') || undefined,
      dramaId: c.req.query('drama_id') ? Number(c.req.query('drama_id')) : undefined,
      page: c.req.query('page') ? Number(c.req.query('page')) : undefined,
      pageSize: c.req.query('page_size') ? Number(c.req.query('page_size')) : undefined,
      order: c.req.query('order') === 'asc' ? 'asc' : undefined,
    })
    return success(c, data)
  } catch (err: any) {
    return badRequest(c, err?.message || '查询生成记录失败')
  }
})

// GET /tasks/:id — 轮询任务状态
app.get('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const [row] = await db.select().from(schema.sysTask)
    .where(eq(schema.sysTask.id, id))
  return success(c, withParsedCost(row) || null)
})

// GET /tasks — 按 type / storyboard_id / drama_id 下推 SQL WHERE 过滤
app.get('/', async (c) => {
  const type = c.req.query('type')
  const storyboardId = c.req.query('storyboard_id')
  const dramaId = c.req.query('drama_id')

  const conditions: SQL[] = []
  if (type) conditions.push(eq(schema.sysTask.type, type))
  if (storyboardId && Number.isFinite(Number(storyboardId))) {
    conditions.push(eq(schema.sysTask.storyboardId, Number(storyboardId)))
  }
  if (dramaId && Number.isFinite(Number(dramaId))) {
    conditions.push(eq(schema.sysTask.dramaId, Number(dramaId)))
  }

  const rows = conditions.length
    ? await db.select().from(schema.sysTask).where(and(...conditions)).orderBy(desc(schema.sysTask.id))
    : await db.select().from(schema.sysTask).orderBy(desc(schema.sysTask.id))

  return success(c, rows.map(r => withParsedCost(r)))
})

// DELETE /tasks/:id
app.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const [task] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, id))
  if (task?.status === 'processing') return badRequest(c, '任务运行中，暂不能删除')
  await db.delete(schema.sysTask).where(eq(schema.sysTask.id, id))
  return success(c)
})

export default app
