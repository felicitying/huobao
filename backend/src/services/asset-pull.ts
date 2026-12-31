/**
 * 资产图片「拉取」服务 — 供应商侧已完成但本地未拿到图时，把结果重新拉回本地并回写资产。
 * 不新建任务、不调用付费生成接口，只查询上游任务状态并下载已有结果。
 */
import fs from 'node:fs'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { downloadFile, generateImageThumb, getAbsolutePath, saveBase64Image } from '../utils/storage.js'
import { fetchWithConnectRetry } from '../utils/http-client.js'
import { getConfigById } from './ai.js'
import { getImageAdapter } from './adapters/registry.js'
import type { AIConfig } from './adapters/types.js'
import { logTaskError, logTaskStart, logTaskSuccess, redactUrl } from '../utils/task-logger.js'

export type PullAssetKind = 'character' | 'scene' | 'prop'

export class AssetPullError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AssetPullError'
  }
}

export interface PullImageResult {
  local_path: string
  image_url: string
  task_id: number
}

type SysTaskRecord = typeof schema.sysTask.$inferSelect

const ASSET_LABEL: Record<PullAssetKind, string> = {
  character: '角色',
  scene: '场景',
  prop: '道具',
}

const MAX_REASON_LENGTH = 36

function shortReason(raw: unknown, fallback = '未知原因'): string {
  const text = String(raw ?? '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[{}[\]<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return fallback
  return text.length > MAX_REASON_LENGTH ? `${text.slice(0, MAX_REASON_LENGTH)}…` : text
}

function isHttpUrl(value: string | null | undefined): value is string {
  return /^https?:\/\//i.test(String(value || '').trim())
}

function describeDownloadError(error: unknown): string {
  const raw = String((error as Error)?.message || error || '')
  const cleaned = raw.replace(/^Download failed:\s*/i, '').trim()
  if (/timeout/i.test(cleaned)) return '请求超时'
  if (/empty response/i.test(cleaned)) return '响应内容为空'
  if (/file too large/i.test(cleaned)) return '文件过大'
  const status = Number(cleaned.match(/HTTP (\d{3})/)?.[1] || 0)
  if (status === 401 || status === 403) return '链接已过期或无权限访问'
  if (status === 404 || status === 410) return '上游文件不存在或已过期'
  if (status === 429) return '请求过于频繁，请稍后再试'
  if (status >= 500) return '上游服务暂时不可用'
  if (status) return `HTTP ${status}`
  if (/network|fetch failed|ECONN|ENOTFOUND|socket/i.test(cleaned)) return '网络错误'
  return shortReason(cleaned, '下载失败')
}

async function downloadRemoteImage(url: string): Promise<string> {
  try {
    return await downloadFile(url, 'images')
  } catch (error) {
    throw new AssetPullError(`图片下载失败：${describeDownloadError(error)}`)
  }
}

async function assetExists(kind: PullAssetKind, id: number): Promise<boolean> {
  if (kind === 'character') {
    const row = db.select({ id: schema.characters.id }).from(schema.characters)
      .where(and(eq(schema.characters.id, id), isNull(schema.characters.deletedAt))).get()
    return Boolean(row)
  }
  if (kind === 'scene') {
    const row = db.select({ id: schema.scenes.id }).from(schema.scenes)
      .where(and(eq(schema.scenes.id, id), isNull(schema.scenes.deletedAt))).get()
    return Boolean(row)
  }
  const row = db.select({ id: schema.props.id }).from(schema.props)
    .where(and(eq(schema.props.id, id), isNull(schema.props.deletedAt))).get()
  return Boolean(row)
}

async function findLatestImageTask(kind: PullAssetKind, id: number): Promise<SysTaskRecord | undefined> {
  const condition = kind === 'character'
    ? and(eq(schema.sysTask.type, 'image'), eq(schema.sysTask.characterId, id), isNull(schema.sysTask.stylingId))
    : kind === 'scene'
      ? and(eq(schema.sysTask.type, 'image'), eq(schema.sysTask.sceneId, id))
      : and(eq(schema.sysTask.type, 'image'), eq(schema.sysTask.propId, id))
  return db.select().from(schema.sysTask).where(condition).orderBy(desc(schema.sysTask.id)).limit(1).get()
}

/** 解析原任务对应的图片服务配置：优先原 config_id（同厂商），否则按厂商在启用配置中唯一匹配 */
async function resolveTaskConfig(record: SysTaskRecord): Promise<AIConfig | null> {
  const provider = String(record.provider || '').trim()
  if (record.configId) {
    const explicit = await getConfigById(record.configId, 'image')
    if (explicit && (!provider || explicit.provider === provider)) return explicit
  }
  const rows = (await db.select().from(schema.aiServiceConfigs))
    .filter(row => row.serviceType === 'image' && row.isActive && (!provider || row.provider === provider))
  const preferred = rows.find(row => record.configBaseUrl && row.baseUrl === record.configBaseUrl)
    || (rows.length === 1 ? rows[0] : null)
  if (!preferred) return null
  return getConfigById(preferred.id, 'image')
}

interface ProviderImageResult {
  imageUrl?: string
  base64?: { data: string; mimeType: string }
}

async function queryProviderForImage(record: SysTaskRecord, config: AIConfig): Promise<ProviderImageResult> {
  const taskId = String(record.taskId || '').trim()
  const adapter = getImageAdapter(config.provider, config.protocol)
  const adapterConfig: AIConfig = record.model ? { ...config, model: record.model } : config
  const { url, method, headers } = adapter.buildPollRequest(adapterConfig, taskId)
  logTaskStart('AssetPull', 'poll-provider', {
    taskId: record.id,
    upstreamTaskId: taskId,
    provider: config.provider,
    method,
    url: redactUrl(url),
  })

  let resp: Response
  try {
    resp = await fetchWithConnectRetry(
      url,
      { method, headers, signal: AbortSignal.timeout(30_000) },
      { maxRetries: 1, backoffMs: [500], allowFiremuxFailover: true },
    )
  } catch (error: any) {
    throw new AssetPullError(`查询供应商任务失败：${shortReason(error?.message, '网络错误')}`)
  }
  if (!resp.ok) {
    if (resp.status === 404) throw new AssetPullError('上游未找到该生成任务')
    throw new AssetPullError(`查询供应商任务失败：HTTP ${resp.status}`)
  }
  let result: any
  try {
    result = await resp.json()
  } catch {
    throw new AssetPullError('供应商返回了无法解析的响应')
  }
  let pollResp: any
  try {
    pollResp = adapter.parsePollResponse(result)
  } catch (error: any) {
    throw new AssetPullError(`查询供应商任务失败：${shortReason(error?.message, '响应异常')}`)
  }

  if (pollResp.status === 'completed') {
    if (pollResp.imageUrl) return { imageUrl: String(pollResp.imageUrl) }
    if (adapter.provider === 'gemini') {
      const b64 = adapter.extractImageBase64(result)
      if (b64) return { base64: b64 }
    }
    throw new AssetPullError('上游任务已完成但未返回图片地址')
  }
  if (pollResp.status === 'failed') {
    throw new AssetPullError(`上游生成失败：${shortReason(pollResp.error, '未返回失败原因')}`)
  }
  if (pollResp.status === 'pending' || pollResp.status === 'processing') {
    throw new AssetPullError('任务还在处理中，请稍后再试')
  }
  throw new AssetPullError('上游未返回结果')
}

async function finalizePull(
  kind: PullAssetKind,
  assetId: number,
  record: SysTaskRecord,
  localPath: string,
  resultUrl: string | null,
): Promise<PullImageResult> {
  await generateImageThumb(localPath)
  const ts = now()
  const nextResultUrl = resultUrl || record.resultUrl || null
  await db.update(schema.sysTask)
    .set({
      status: 'completed',
      stage: 'completed',
      resultUrl: nextResultUrl,
      localPath,
      errorCode: null,
      errorMsg: null,
      completedAt: ts,
      updatedAt: ts,
    })
    .where(eq(schema.sysTask.id, record.id))

  if (kind === 'character') {
    await db.update(schema.characters)
      .set({ imageUrl: localPath, localPath, updatedAt: ts })
      .where(eq(schema.characters.id, assetId))
  } else if (kind === 'scene') {
    await db.update(schema.scenes)
      .set({ imageUrl: localPath, localPath, status: 'completed', updatedAt: ts })
      .where(eq(schema.scenes.id, assetId))
  } else {
    await db.update(schema.props)
      .set({ imageUrl: localPath, localPath, updatedAt: ts })
      .where(eq(schema.props.id, assetId))
  }

  logTaskSuccess('AssetPull', 'completed', {
    taskId: record.id,
    kind,
    assetId,
    localPath,
  })
  return { local_path: localPath, image_url: localPath, task_id: record.id }
}

/**
 * 拉取资产最近一次图片生成任务的结果到本地并回写资产。
 * 顺序：本地已有文件 → task.result_url 直接下载 → 用适配器查询上游 task_id 拿新地址下载。
 */
export async function pullAssetImage(kind: PullAssetKind, id: number): Promise<PullImageResult> {
  if (!Number.isSafeInteger(id) || id <= 0) throw new AssetPullError('资产编号无效')
  if (!await assetExists(kind, id)) throw new AssetPullError(`${ASSET_LABEL[kind]}不存在`)

  const record = await findLatestImageTask(kind, id)
  if (!record) throw new AssetPullError('没有可拉取的生成记录')

  if (record.localPath && fs.existsSync(getAbsolutePath(record.localPath))) {
    return finalizePull(kind, id, record, record.localPath, record.resultUrl || null)
  }

  const storedUrl = String(record.resultUrl || '').trim()
  let directError: string | null = null
  if (isHttpUrl(storedUrl)) {
    try {
      const localPath = await downloadRemoteImage(storedUrl)
      return await finalizePull(kind, id, record, localPath, storedUrl)
    } catch (error) {
      directError = error instanceof AssetPullError ? error.message : `图片下载失败：${shortReason((error as Error)?.message)}`
    }
  }

  const upstreamTaskId = String(record.taskId || '').trim()
  if (!upstreamTaskId) {
    if (directError) throw new AssetPullError(directError)
    throw new AssetPullError('没有可拉取的生成记录')
  }

  const config = await resolveTaskConfig(record)
  if (!config) {
    if (directError) throw new AssetPullError(`${directError}，且找不到原图片服务配置`)
    throw new AssetPullError('找不到该任务对应的图片服务配置，无法查询供应商结果')
  }
  try {
    const result = await queryProviderForImage(record, config)
    if (result.base64) {
      const localPath = await saveBase64Image(result.base64.data, result.base64.mimeType, 'images')
      return await finalizePull(kind, id, record, localPath, storedUrl || null)
    }
    const localPath = await downloadRemoteImage(result.imageUrl!)
    return await finalizePull(kind, id, record, localPath, result.imageUrl!)
  } catch (error) {
    if (error instanceof AssetPullError) {
      logTaskError('AssetPull', 'failed', { taskId: record.id, kind, assetId: id, error: error.message })
    }
    throw error
  }
}
