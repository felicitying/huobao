/**
 * AI 服务抽象层 — 从数据库配置中获取 provider 和 API key
 */
import { db, schema } from '../db/index.js'
import { eq } from 'drizzle-orm'
import { logTaskProgress, logTaskWarn } from '../utils/task-logger.js'
import { joinProviderUrl } from './adapters/url.js'

export type ServiceType = 'text' | 'image' | 'video'

export interface AIConfig {
  id?: number
  provider: string
  /** 实际使用的接口协议（内置厂商默认为自身，自定义厂商存于 settings.protocol） */
  protocol?: string | null
  baseUrl: string
  apiKey: string
  model: string
  /** 采样温度，null 表示不设置（跟随服务商默认）。存于 ai_service_configs.settings JSON */
  temperature?: number | null
  /** 单通道最大并发任务数（可选，存于 settings JSON 的 max_concurrency） */
  maxConcurrency?: number | null
  /** 合并进 JSON 请求体的额外字段（存于 settings JSON 的 extra_body） */
  extraBody?: Record<string, any> | null
  /** 合并进请求头的额外字段（存于 settings JSON 的 extra_headers） */
  extraHeaders?: Record<string, string> | null
  /** 文本配置的输出上限（存于 settings JSON 的 max_tokens） */
  maxTokens?: number | null
  /** 文本配置是否关闭思考（存于 settings JSON 的 disable_thinking），null 表示跟随全局默认 */
  disableThinking?: boolean | null
}

function parseSettingsObject(settingsRaw: string | null | undefined): Record<string, any> {
  if (!settingsRaw) return {}
  try {
    const parsed = JSON.parse(settingsRaw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function parseModelList(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((m): m is string => typeof m === 'string' && m.trim().length > 0) : []
  } catch {
    return []
  }
}

/** 从 settings JSON 解析 temperature；非法值一律视为未设置 */
export function parseConfigTemperature(settingsRaw: string | null | undefined): number | null {
  if (!settingsRaw) return null
  try {
    const t = JSON.parse(settingsRaw)?.temperature
    return typeof t === 'number' && Number.isFinite(t) ? t : null
  } catch {
    return null
  }
}

/** 从 settings JSON 解析 max_concurrency；合法区间 1~50 */
export function parseConfigMaxConcurrency(settingsRaw: string | null | undefined): number | null {
  if (!settingsRaw) return null
  try {
    const parsed = JSON.parse(settingsRaw)
    const raw = parsed?.max_concurrency ?? parsed?.maxConcurrency
    const n = Number(raw)
    return Number.isInteger(n) && n >= 1 && n <= 50 ? n : null
  } catch {
    return null
  }
}

/** 从 settings JSON 解析自定义厂商的接口协议 */
export function parseConfigProtocol(settingsRaw: string | null | undefined): string | null {
  const raw = parseSettingsObject(settingsRaw)?.protocol
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return value || null
}

/** 从 settings JSON 解析 extra_body（仅接受 JSON 对象） */
export function parseConfigExtraBody(settingsRaw: string | null | undefined): Record<string, any> | null {
  const raw = parseSettingsObject(settingsRaw)?.extra_body
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  return raw as Record<string, any>
}

/** 从 settings JSON 解析 extra_headers（仅接受值为基本类型的 JSON 对象，统一转字符串） */
export function parseConfigExtraHeaders(settingsRaw: string | null | undefined): Record<string, string> | null {
  const raw = parseSettingsObject(settingsRaw)?.extra_headers
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const headers: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!key.trim() || value === null || value === undefined) continue
    if (typeof value === 'object') continue
    headers[key] = String(value)
  }
  return Object.keys(headers).length ? headers : null
}

/** 从 settings JSON 解析 max_tokens；合法值 1~1,000,000 的整数 */
export function parseConfigMaxTokens(settingsRaw: string | null | undefined): number | null {
  const raw = parseSettingsObject(settingsRaw)?.max_tokens
  const n = Number(raw)
  return Number.isInteger(n) && n >= 1 && n <= 1_000_000 ? n : null
}

/** 从 settings JSON 解析 disable_thinking；非法值视为未设置（跟随全局默认） */
export function parseConfigDisableThinking(settingsRaw: string | null | undefined): boolean | null {
  const parsed = parseSettingsObject(settingsRaw)
  const raw = parsed?.disable_thinking ?? parsed?.thinking_disabled
  if (typeof raw === 'boolean') return raw
  if (raw === 1 || raw === 0) return raw === 1
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase()
    if (lower === 'true' || lower === '1') return true
    if (lower === 'false' || lower === '0') return false
  }
  return null
}

export const officialProviders: Record<ServiceType, readonly string[]> = {
  text: ['openai', 'gemini', 'anthropic', 'volcengine'],
  image: ['openai', 'gemini', 'volcengine', 'hxyyds'],
  video: ['volcengine', 'minimax', 'aliyun', 'sandai', 'agnes', 'hxyyds'],
}

/** 每类服务真正实现的接口协议（自定义厂商通过 settings.protocol 选择其中之一） */
export const protocolsByServiceType: Record<ServiceType, readonly string[]> = {
  text: ['openai', 'anthropic', 'gemini', 'volcengine'],
  image: ['openai', 'gemini', 'volcengine', 'hxyyds'],
  video: ['volcengine', 'minimax', 'aliyun', 'sandai', 'agnes', 'hxyyds'],
}

export function isOfficialProvider(serviceType?: string | null, provider?: string | null): boolean {
  const providers = officialProviders[serviceType as ServiceType]
  return !!providers && providers.includes((provider || '').toLowerCase())
}

export function isValidProtocol(serviceType?: string | null, protocol?: string | null): boolean {
  const protocols = protocolsByServiceType[serviceType as ServiceType]
  return !!protocols && protocols.includes((protocol || '').trim().toLowerCase())
}

/**
 * 解析配置实际使用的协议：
 * - 内置厂商名无需额外配置，直接解析为自身协议
 * - 自定义厂商从 settings JSON 的 protocol 读取，且必须是该服务类型已实现的协议
 */
export function resolveConfigProtocol(
  serviceType: string | null | undefined,
  provider: string | null | undefined,
  settingsRaw?: string | Record<string, any> | null,
): string | null {
  const protocols = protocolsByServiceType[serviceType as ServiceType]
  if (!protocols) return null
  const providerName = String(provider || '').trim()
  if (!providerName) return null
  const lower = providerName.toLowerCase()
  if (isOfficialProvider(serviceType, lower)) return lower
  if (protocols.includes(lower)) return lower
  let rawProtocol: any
  if (typeof settingsRaw === 'string') rawProtocol = parseSettingsObject(settingsRaw).protocol
  else if (settingsRaw && typeof settingsRaw === 'object' && !Array.isArray(settingsRaw)) rawProtocol = settingsRaw.protocol
  const protocol = typeof rawProtocol === 'string' ? rawProtocol.trim().toLowerCase() : ''
  return protocols.includes(protocol) ? protocol : null
}

export function isSupportedProviderConfig(
  serviceType: string | null | undefined,
  provider: string | null | undefined,
  settingsRaw?: string | Record<string, any> | null,
): boolean {
  return resolveConfigProtocol(serviceType, provider, settingsRaw) !== null
}

/** 文本配置实际使用的协议（优先 config.protocol，其次内置厂商名，最后回退 provider 名） */
export function resolveTextProtocol(config: Pick<AIConfig, 'provider' | 'protocol'>): string {
  const explicit = String(config.protocol || '').trim().toLowerCase()
  if (explicit) return explicit
  const name = String(config.provider || '').trim().toLowerCase()
  if (protocolsByServiceType.text.includes(name)) return name
  return name || 'openai'
}

export function getTextProviderBaseUrl(config: AIConfig) {
  const protocol = resolveTextProtocol(config)

  if (protocol === 'openai' || protocol === 'anthropic') {
    return joinProviderUrl(config.baseUrl, '/v1', '')
  }

  if (protocol === 'gemini') {
    return joinProviderUrl(config.baseUrl, '/v1beta', '')
  }

  if (protocol === 'volcengine') {
    return joinProviderUrl(config.baseUrl, '/api/v3', '')
  }

  return config.baseUrl
}

function rowToConfig(row: typeof schema.aiServiceConfigs.$inferSelect): AIConfig {
  const models = parseModelList(row.model)
  return {
    id: row.id,
    provider: row.provider || '',
    protocol: resolveConfigProtocol(row.serviceType, row.provider, row.settings),
    baseUrl: row.baseUrl,
    apiKey: row.apiKey,
    model: models[0] || '',
    temperature: parseConfigTemperature(row.settings),
    maxConcurrency: parseConfigMaxConcurrency(row.settings),
    extraBody: parseConfigExtraBody(row.settings),
    extraHeaders: parseConfigExtraHeaders(row.settings),
    maxTokens: parseConfigMaxTokens(row.settings),
    disableThinking: parseConfigDisableThinking(row.settings),
  }
}

// Agent 多步循环会逐步重复解析同一配置，相同配置只打一次日志避免刷屏
const lastLoggedActiveConfigKey = new Map<string, string>()
const lastLoggedConfigByIdKey = new Map<number, string>()

/** 当前启用且协议受支持的配置，按优先级降序（同优先级保持原有顺序） */
async function activeConfigRows(serviceType: ServiceType) {
  return (await db.select().from(schema.aiServiceConfigs)
    .where(eq(schema.aiServiceConfigs.serviceType, serviceType))
  )
    .filter(r => r.isActive && isSupportedProviderConfig(serviceType, r.provider, r.settings))
    .sort((a, b) => (b.priority || 0) - (a.priority || 0)) // 高优先级优先
}

export async function getActiveConfig(serviceType: ServiceType): Promise<AIConfig | null> {
  const rows = await activeConfigRows(serviceType)
  const active = rows[0]
  if (!active) {
    logTaskWarn('AIConfig', 'active-config-missing', { serviceType })
    return null
  }

  const config = rowToConfig(active)
  const logKey = `${active.id}:${config.model}`
  if (lastLoggedActiveConfigKey.get(serviceType) !== logKey) {
    lastLoggedActiveConfigKey.set(serviceType, logKey)
    logTaskProgress('AIConfig', 'active-config-selected', {
      serviceType,
      configId: active.id,
      provider: active.provider,
      protocol: config.protocol,
      model: config.model,
      priority: active.priority,
    })
  }
  return config
}

/**
 * 解析生图/生视频使用的配置：
 * - 显式指定且可用的 config_id 优先（须启用、协议受支持且服务类型一致）
 * - 未指定或所选配置失效时，回退到当前启用且优先级最高的配置
 */
export async function resolveGenerationConfig(
  serviceType: 'image' | 'video',
  configId?: number | string | null,
): Promise<AIConfig | null> {
  const id = Number(configId)
  if (Number.isFinite(id) && id > 0) {
    const explicit = await getConfigById(id, serviceType)
    if (explicit) return explicit
  }
  return getActiveConfig(serviceType)
}

export async function getTextConfig(): Promise<AIConfig> {
  const config = await getActiveConfig('text')
  if (!config) throw new Error('未配置文本模型，请先到「设置」页添加并启用 AI 服务')
  return config
}

/**
 * 取某服务类型当前启用且优先级最高的可用配置 ID（创建集时自动记录用）
 */
export async function getActiveConfigId(serviceType: ServiceType): Promise<number | null> {
  const rows = await activeConfigRows(serviceType)
  return rows[0]?.id ?? null
}

export async function getConfigById(id: number, expectedServiceType?: ServiceType): Promise<AIConfig | null> {
  const [row] = await db.select().from(schema.aiServiceConfigs)
    .where(eq(schema.aiServiceConfigs.id, id))
  if (!row || !row.isActive) {
    logTaskWarn('AIConfig', 'config-by-id-missing', { configId: id })
    return null
  }
  if (expectedServiceType && row.serviceType !== expectedServiceType) {
    logTaskWarn('AIConfig', 'config-by-id-service-type-mismatch', {
      configId: id,
      serviceType: row.serviceType,
      expectedServiceType,
    })
    return null
  }
  if (!isSupportedProviderConfig(row.serviceType, row.provider, row.settings)) {
    logTaskWarn('AIConfig', 'config-by-id-unsupported-provider', {
      configId: id,
      serviceType: row.serviceType,
      provider: row.provider,
    })
    return null
  }
  const config = rowToConfig(row)
  const logKey = `${row.provider}:${config.model}:${row.serviceType}`
  if (lastLoggedConfigByIdKey.get(id) !== logKey) {
    lastLoggedConfigByIdKey.set(id, logKey)
    logTaskProgress('AIConfig', 'config-by-id-selected', {
      configId: id,
      provider: row.provider,
      protocol: config.protocol,
      model: config.model,
      serviceType: row.serviceType,
    })
  }
  return config
}
