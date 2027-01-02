/**
 * 集级分镜参数（每段分镜时长 / 剧本分镜数量）的约束计算与完成校验。
 * 剧本改写、分镜拆解、分镜优化、视频提示词与前端都从这里取同一份口径。
 */
import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { getConfigById, resolveGenerationConfig } from './ai.js'
import { getDramaStylePrompt } from './style-preset.js'
import { resolveVideoDurationPolicy } from './video-duration.js'
import { getHxyVideoModelSeconds } from './adapters/hxyyds.js'

export interface EpisodeSegmentConstraints {
  segmentDurationSec: number | null
  storyboardCount: number | null
}

type EpisodeRowLike = {
  segmentDurationSec?: number | null
  segment_duration_sec?: number | null
  storyboardCount?: number | null
  storyboard_count?: number | null
  videoConfigId?: number | null
  video_config_id?: number | null
}

function positiveInt(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : null
}

export function readEpisodeSegmentConstraints(ep: EpisodeRowLike | null | undefined): EpisodeSegmentConstraints {
  return {
    segmentDurationSec: positiveInt(ep?.segmentDurationSec ?? ep?.segment_duration_sec),
    storyboardCount: positiveInt(ep?.storyboardCount ?? ep?.storyboard_count),
  }
}

export function buildScriptWorkflowConstraints(ep: EpisodeRowLike | null | undefined) {
  const { segmentDurationSec: d, storyboardCount: n } = readEpisodeSegmentConstraints(ep)
  const targetTotal = d && n ? d * n : null
  const targetSceneCount = targetTotal ? Math.max(1, Math.round(targetTotal / 45)) : null
  let note: string
  if (d && n) {
    note = `每段分镜固定 ${d} 秒；整集恰好 ${n} 段（整集目标总时长 ${d * n} 秒）；每个场景的内容时长尽量为 ${d} 秒的整数倍且不少于 ${d} 秒，场次数不超过 ${n}`
  } else if (d) {
    note = `每段分镜固定 ${d} 秒；场次数量按原文内容自然决定，每场内容时长尽量为 ${d} 秒的整数倍且不少于 ${d} 秒`
  } else if (n) {
    note = `剧本分镜数量 ${n} 段（每段分镜时长由 AI 自动匹配）；请让整集内容量适配约 ${n} 段`
  } else {
    note = '未锁定每段分镜时长与剧本分镜数量：按原文内容自然决定场次与时长'
  }
  return {
    segment_duration_sec: d,
    storyboard_count: n,
    target_total_duration_sec: targetTotal,
    target_scene_count: targetSceneCount,
    note,
  }
}

export interface VideoModelInfo {
  name: string | null
  provider: string | null
  protocol: string | null
  model: string | null
  single_min_duration: number | null
  single_max_duration: number | null
  policy_mode: string
  catalog_seconds?: number[]
}

/** 当前生效视频模型及其单次时长上限（用于 Agent 约束说明与分段规划） */
export async function resolveVideoModelInfo(ep?: EpisodeRowLike | null): Promise<VideoModelInfo> {
  const fallbackConfigId = positiveInt(ep?.videoConfigId ?? ep?.video_config_id)
  let config = await resolveGenerationConfig('video').catch(() => null)
  if (!config && fallbackConfigId) {
    config = await getConfigById(fallbackConfigId, 'video').catch(() => null)
  }
  if (!config) {
    return {
      name: null,
      provider: null,
      protocol: null,
      model: null,
      single_min_duration: null,
      single_max_duration: null,
      policy_mode: 'passthrough',
    }
  }
  let name: string | null = null
  if (config.id) {
    const [row] = await db.select({ name: schema.aiServiceConfigs.name })
      .from(schema.aiServiceConfigs).where(eq(schema.aiServiceConfigs.id, config.id))
    name = row?.name || null
  }
  const protocol = String(config.protocol || config.provider || '').trim().toLowerCase()
  const model = String(config.model || '').trim()
  let catalogSeconds: number[] | null = null
  if (protocol === 'hxyyds') {
    try { catalogSeconds = await getHxyVideoModelSeconds(config, model) } catch { catalogSeconds = null }
  }
  const policy = resolveVideoDurationPolicy({ protocol, provider: config.provider, model, catalogSeconds })
  return {
    name: name || `${config.provider}${model ? ` · ${model}` : ''}`,
    provider: config.provider || null,
    protocol: protocol || null,
    model: model || null,
    single_min_duration: policy.min ?? null,
    single_max_duration: policy.max,
    policy_mode: policy.mode,
    ...(catalogSeconds ? { catalog_seconds: catalogSeconds } : {}),
  }
}

export async function resolveEpisodeStyleConfig(dramaId: number | null | undefined) {
  if (!dramaId) return null
  const [drama] = await db.select().from(schema.dramas).where(eq(schema.dramas.id, dramaId))
  if (!drama) return null
  const stylePrompt = await getDramaStylePrompt(dramaId).catch(() => '')
  return {
    style: drama.style || null,
    aspect_ratio: drama.aspectRatio || '16:9',
    style_prompt: stylePrompt || '',
  }
}

export function buildStoryboardWorkflowConstraints(
  ep: EpisodeRowLike | null | undefined,
  videoModel: VideoModelInfo | null,
  styleConfig: Awaited<ReturnType<typeof resolveEpisodeStyleConfig>>,
) {
  const { segmentDurationSec: d, storyboardCount: n } = readEpisodeSegmentConstraints(ep)
  const parts: string[] = []
  parts.push('标准节奏每段2–4个子镜头，15秒段优先3–4镜，服从模型上限。时间行允许延续同一镜头，切镜只为动作、信息或情绪变化。')
  if (d) parts.push(`每段分镜时长锁定 ${d} 秒（所有段落 duration 必须为 ${d}）`)
  else parts.push('每段分镜时长未锁定（在 10/15/30/45 秒中按内容自动混选）')
  if (n) parts.push(`剧本分镜数量锁定 ${n} 段（整集恰好 ${n} 段，shot_number 1..${n}）`)
  else parts.push('剧本分镜数量为 AI 匹配（按内容与每段时长自动决定段数）')
  if (videoModel?.single_max_duration != null) {
    parts.push(`当前视频模型 ${videoModel.name || videoModel.model || ''} 单次生成上限 ${videoModel.single_max_duration} 秒${d && d > videoModel.single_max_duration ? `（${d} 秒分镜将由系统在生成视频时自动拆成多条分段生成后拼接，video_prompt 仍按完整 ${d} 秒时间轴写满）` : ''}`)
  }
  return {
    segment_duration_sec: d,
    storyboard_count: n,
    locked_segment_duration: d != null,
    locked_storyboard_count: n != null,
    video_model: videoModel,
    style_config: styleConfig,
    note: parts.join('；'),
  }
}

/** 分镜拆解完成后的约束校验：段数是否达标、每段时长是否等于锁定值 */
export async function buildStoryboardConstraintCheck(episodeId: number) {
  const [ep] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId))
  if (!ep) return null
  const { segmentDurationSec, storyboardCount } = readEpisodeSegmentConstraints(ep)
  const rows = await db.select().from(schema.storyboards)
    .where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt)))
  const mismatchedDurations = segmentDurationSec != null
    ? rows
      .filter(sb => Number(sb.duration) !== segmentDurationSec)
      .sort((a, b) => a.storyboardNumber - b.storyboardNumber)
      .map(sb => sb.storyboardNumber)
    : []
  return {
    expected_count: storyboardCount,
    actual_count: rows.length,
    segment_duration_sec: segmentDurationSec,
    mismatched_durations: mismatchedDurations,
    count_mismatch: storyboardCount != null && rows.length !== storyboardCount,
  }
}
