import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import { db, getInsertId, schema } from '../db/index.js'
import { success, notFound, created, badRequest, now } from '../utils/response.js'
import { toSnakeCase } from '../utils/transform.js'
import { joinProviderUrl } from '../services/adapters/url.js'
import { applyExtraBody, applyExtraHeaders } from '../services/adapters/request-extra.js'
import {
  isOfficialProvider,
  protocolsByServiceType,
  parseConfigTemperature,
  parseConfigExtraBody,
  parseConfigExtraHeaders,
  parseConfigMaxTokens,
  parseConfigDisableThinking,
  resolveConfigProtocol,
  type ServiceType,
} from '../services/ai.js'
import { getFiremuxPricingSnapshot, isFiremuxBaseUrl } from '../services/firemux-pricing.js'
import { assertSafeProbeUrl, SsrfBlockedError } from '../utils/ssrf-guard.js'
import { redactUrl, logTaskError, logTaskProgress, logTaskSuccess } from '../utils/task-logger.js'

const app = new Hono()

/** 脱敏 API Key：保留前缀与后 4 位供核对，不向客户端下发明文密钥 */
export function maskApiKey(raw?: string | null): string {
  const s = String(raw || '').trim()
  if (!s) return ''
  if (s.length <= 8) return '****'
  return `${s.slice(0, 3)}****${s.slice(-4)}`
}

/** 归一化 temperature 入参：null=未设置；合法值 0~2；非法抛错 */
function normalizeTemperature(v: any): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0 || n > 2) throw new Error('invalid temperature')
  return n
}

function isPlainObject(v: any): v is Record<string, any> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function parseSettingsRaw(raw: any): Record<string, any> {
  if (!raw) return {}
  if (isPlainObject(raw)) return { ...raw }
  try {
    const parsed = JSON.parse(String(raw))
    return isPlainObject(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function hasSettingInput(body: any, key: string): boolean {
  if (key in body) return true
  const s = body?.settings
  if (typeof s === 'string') {
    try {
      const parsed = JSON.parse(s)
      return isPlainObject(parsed) && key in parsed
    } catch {
      return false
    }
  }
  return isPlainObject(s) && key in s
}

function readSettingInput(body: any, key: string): any {
  if (key in body) return body[key]
  const s = body?.settings
  if (typeof s === 'string') {
    try {
      return JSON.parse(s)?.[key]
    } catch {
      return undefined
    }
  }
  if (isPlainObject(s)) return s[key]
  return undefined
}

function normalizeExtraBodyInput(v: any): Record<string, any> | null {
  if (v === null || v === undefined || v === '') return null
  let parsed = v
  if (typeof v === 'string') {
    try {
      parsed = JSON.parse(v)
    } catch {
      throw new Error('extra_body 须为 JSON 对象')
    }
  }
  if (!isPlainObject(parsed)) throw new Error('extra_body 须为 JSON 对象')
  return parsed
}

function normalizeExtraHeadersInput(v: any): Record<string, string> | null {
  if (v === null || v === undefined || v === '') return null
  let parsed = v
  if (typeof v === 'string') {
    try {
      parsed = JSON.parse(v)
    } catch {
      throw new Error('extra_headers 须为 JSON 对象')
    }
  }
  if (!isPlainObject(parsed)) throw new Error('extra_headers 须为 JSON 对象')
  const headers: Record<string, string> = {}
  for (const [key, value] of Object.entries(parsed)) {
    if (!key.trim()) throw new Error('extra_headers 的键不能为空')
    if (value === null || value === undefined) continue
    if (typeof value === 'object') throw new Error(`extra_headers.${key} 须为字符串`)
    headers[key] = String(value)
  }
  return Object.keys(headers).length ? headers : null
}

function normalizeMaxTokensInput(v: any): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  if (!Number.isInteger(n) || n < 1 || n > 1_000_000) throw new Error('max_tokens 须为 1~1000000 的整数')
  return n
}

function normalizeDisableThinkingInput(v: any): boolean | null {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'boolean') return v
  if (v === 1 || v === 0) return v === 1
  if (typeof v === 'string') {
    const lower = v.trim().toLowerCase()
    if (lower === 'true' || lower === '1') return true
    if (lower === 'false' || lower === '0') return false
  }
  throw new Error('disable_thinking 须为布尔值')
}

function normalizeModelListInput(v: any): string[] {
  if (Array.isArray(v)) return v.map(m => String(m ?? '').trim()).filter(Boolean)
  if (typeof v === 'string') return v.split(/[,，\n]/).map(s => s.trim()).filter(Boolean)
  return []
}

/**
 * 解析并校验保存配置时使用的协议：
 * - 内置厂商名直接解析为自身协议，无需额外输入
 * - 自定义厂商必须提供该服务类型已实现的协议（请求体 protocol 或 settings.protocol）
 */
function resolveSaveProtocol(
  serviceType: any,
  provider: any,
  rawProtocol: any,
  existingSettings?: Record<string, any>,
): { protocol: string; builtin: boolean } {
  const type = String(serviceType || '').trim().toLowerCase()
  const protocols = protocolsByServiceType[type as ServiceType]
  if (!protocols) throw new Error('不支持的 service_type')
  const providerName = String(provider || '').trim()
  if (!providerName) throw new Error('需要 service_type 与 provider')
  const lower = providerName.toLowerCase()
  if (isOfficialProvider(type, lower)) return { protocol: lower, builtin: true }
  let candidate = rawProtocol
  if (candidate === undefined || candidate === null || candidate === '') {
    candidate = existingSettings?.protocol
  }
  const protocol = String(candidate || '').trim().toLowerCase()
  if (!protocols.includes(protocol)) {
    throw new Error('不支持的 service_type/provider：自定义厂商需选择有效的接口协议')
  }
  return { protocol, builtin: false }
}

/** 把 settings JSON 中的扩展字段透出为顶层字段；api_key 回传明文供编辑弹窗回填，同时保留掩码用于列表核对 */
function withParsedFields(r: any) {
  const hasApiKey = Boolean(String(r.apiKey || '').trim())
  return {
    ...toSnakeCase(r),
    api_key: r.apiKey || '',
    has_api_key: hasApiKey,
    api_key_masked: maskApiKey(r.apiKey),
    is_firemux: isFiremuxBaseUrl(r.baseUrl),
    model: normalizeModelListInput(r.model ? (() => { try { return JSON.parse(r.model) } catch { return [] } })() : []),
    temperature: parseConfigTemperature(r.settings),
    protocol: resolveConfigProtocol(r.serviceType, r.provider, r.settings),
    is_custom: !isOfficialProvider(r.serviceType, r.provider),
    extra_body: parseConfigExtraBody(r.settings),
    extra_headers: parseConfigExtraHeaders(r.settings),
    max_tokens: parseConfigMaxTokens(r.settings),
    disable_thinking: parseConfigDisableThinking(r.settings),
  }
}

function bearerHeaders(apiKey?: string, withJson = false) {
  const headers: Record<string, string> = {}
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`
  if (withJson) headers['Content-Type'] = 'application/json'
  return headers
}

function geminiHeaders(apiKey?: string, withJson = false) {
  const headers: Record<string, string> = {}
  if (apiKey) {
    headers['x-goog-api-key'] = apiKey
  }
  if (withJson) headers['Content-Type'] = 'application/json'
  return headers
}

function anthropicHeaders(apiKey?: string, withJson = false) {
  const headers: Record<string, string> = {
    'anthropic-version': '2023-06-01',
  }
  if (apiKey) headers['x-api-key'] = apiKey
  if (withJson) headers['Content-Type'] = 'application/json'
  return headers
}

function buildProbe(serviceType: string, protocol: string, baseUrl: string, model?: string, apiKey?: string) {
  const p = protocol.toLowerCase()
  const m = model || ''

  if (p === 'gemini') {
    // 探针统一走 generateContent:文本运行时(AI SDK)走的就是它,官方与中转站都支持;
    // interactions 端点很多中转站未配置,探它会误报 500。
    // 用最小合法请求体而非空体——空体在部分中转站会触发上游认证失败的误报
    const modelName = m || 'gemini-3.1-pro-preview'
    const url = new URL(joinProviderUrl(baseUrl, '/v1beta', `/models/${modelName}:generateContent`))
    if (apiKey) url.searchParams.set('key', apiKey)
    return {
      method: 'POST',
      url: url.toString(),
      headers: geminiHeaders(apiKey, true),
      body: { contents: [{ parts: [{ text: 'hi' }] }] },
    }
  }

  if (p === 'anthropic') {
    const modelName = m || 'claude-sonnet-5-5'
    return {
      method: 'POST',
      url: joinProviderUrl(baseUrl, '/v1', '/messages'),
      headers: anthropicHeaders(apiKey, true),
      body: {
        model: modelName,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'hi' }],
      },
    }
  }

  if (p === 'openai') {
    return {
      method: 'GET',
      url: joinProviderUrl(baseUrl, '/v1', '/models'),
      headers: bearerHeaders(apiKey),
      body: undefined,
    }
  }

  if (p === 'volcengine') {
    const path = serviceType === 'video'
      ? '/contents/generations/tasks'
      : serviceType === 'text'
        ? '/chat/completions'
        : '/images/generations'
    return {
      method: 'POST',
      url: joinProviderUrl(baseUrl, '/api/v3', path),
      headers: bearerHeaders(apiKey, true),
      body: {},
    }
  }

  if (p === 'minimax') {
    // MiniMax 仅提供视频服务，空请求体探测鉴权/端点连通性
    return {
      method: 'POST',
      url: joinProviderUrl(baseUrl, '/v2', '/video_generation'),
      headers: bearerHeaders(apiKey, true),
      body: {},
    }
  }

  if (p === 'aliyun') {
    // Wan 3.0 / HappyWan 仅支持异步提交；空请求体不会创建计费任务，仅用于验证地域端点与鉴权是否可达。
    return {
      method: 'POST',
      url: joinProviderUrl(baseUrl, '/api/v1', '/services/aigc/video-generation/video-synthesis'),
      headers: {
        ...bearerHeaders(apiKey, true),
        'X-DashScope-Async': 'enable',
      },
      body: {},
    }
  }

  if (p === 'sandai') {
    // Sand.ai MAGI-2 采用方舟兼容异步任务协议；空请求体仅用于验证端点与鉴权连通性。
    return {
      method: 'POST',
      url: joinProviderUrl(baseUrl, '/api/v3', '/contents/generations/tasks'),
      headers: bearerHeaders(apiKey, true),
      body: {},
    }
  }

  if (p === 'agnes') {
    // Agnes 视频使用 OpenAI 兼容认证，探针只需 GET /v1/models 验证端点与 Bearer 鉴权。
    return {
      method: 'GET',
      url: joinProviderUrl(baseUrl, '/v1', '/models'),
      headers: bearerHeaders(apiKey),
      body: undefined,
    }
  }

  if (p === 'hxyyds') {
    // hxyyds 使用 Bearer 鉴权，GET /api/v1/models 只读且不消耗积分。
    const cleanBase = String(baseUrl || '').trim().replace(/\/+$/, '').replace(/\/api\/v1$/i, '').replace(/\/api$/i, '')
    return {
      method: 'GET',
      url: joinProviderUrl(cleanBase, '/api/v1', '/models'),
      headers: bearerHeaders(apiKey),
      body: undefined,
    }
  }

  return {
    method: 'GET',
    url: joinProviderUrl(baseUrl, '', m ? `/${m}` : '/'),
    headers: bearerHeaders(apiKey),
    body: undefined,
  }
}

// GET /ai-configs?service_type=text
app.get('/', async (c) => {
  const serviceType = c.req.query('service_type')
  let rows = await db.select().from(schema.aiServiceConfigs)
  if (serviceType) rows = rows.filter(r => r.serviceType === serviceType)

  const parsed = rows.map(withParsedFields)
  return success(c, parsed)
})

// POST /ai-configs
app.post('/', async (c) => {
  const body = await c.req.json()
  const ts = now()

  // 验证必填字段
  if (!body.service_type || !body.provider) {
    return badRequest(c, '需要 service_type 与 provider')
  }
  const serviceType = String(body.service_type).trim().toLowerCase()
  const provider = String(body.provider).trim()
  if (!provider) return badRequest(c, '需要 service_type 与 provider')

  let protocolInfo: { protocol: string; builtin: boolean }
  try {
    protocolInfo = resolveSaveProtocol(serviceType, provider, hasSettingInput(body, 'protocol') ? readSettingInput(body, 'protocol') : undefined)
  } catch (err: any) {
    return badRequest(c, err.message)
  }

  const settings: Record<string, any> = {}
  if (!protocolInfo.builtin) settings.protocol = protocolInfo.protocol

  if (hasSettingInput(body, 'temperature')) {
    try {
      const temperature = normalizeTemperature(readSettingInput(body, 'temperature'))
      if (temperature !== null) settings.temperature = temperature
    } catch {
      return badRequest(c, 'temperature 须为 0 到 2 之间的数字')
    }
  }

  const optionalSettings: Array<{ key: string; normalize: (v: any) => any }> = [
    { key: 'extra_body', normalize: normalizeExtraBodyInput },
    { key: 'extra_headers', normalize: normalizeExtraHeadersInput },
    { key: 'max_tokens', normalize: normalizeMaxTokensInput },
    { key: 'disable_thinking', normalize: normalizeDisableThinkingInput },
  ]
  for (const { key, normalize } of optionalSettings) {
    if (!hasSettingInput(body, key)) continue
    try {
      const value = normalize(readSettingInput(body, key))
      if (value !== null) settings[key] = value
    } catch (err: any) {
      return badRequest(c, err.message)
    }
  }

  let resolvedApiKey = String(body.api_key || '').trim()
  if (!resolvedApiKey && body.reuse_key_from_config_id) {
    const [donor] = await db.select().from(schema.aiServiceConfigs)
      .where(eq(schema.aiServiceConfigs.id, Number(body.reuse_key_from_config_id)))
    if (donor?.apiKey && isFiremuxBaseUrl(donor.baseUrl) && isFiremuxBaseUrl(body.base_url)) {
      resolvedApiKey = donor.apiKey
    }
  }

  const res = await db.insert(schema.aiServiceConfigs).values({
    serviceType,
    provider,
    name: body.name || `${provider}-${serviceType}`,
    baseUrl: body.base_url || '',
    apiKey: resolvedApiKey,
    model: JSON.stringify(normalizeModelListInput(body.model)),
    priority: body.priority || 0,
    isActive: true,
    settings: Object.keys(settings).length ? JSON.stringify(settings) : null,
    createdAt: ts,
    updatedAt: ts,
  })

  const [row] = await db.select().from(schema.aiServiceConfigs)
    .where(eq(schema.aiServiceConfigs.id, getInsertId(res)))

  return created(c, withParsedFields(row))
})

// POST /ai-configs/test
app.post('/test', async (c) => {
  const body = await c.req.json()
  if (!body.service_type || !body.provider || !body.base_url) {
    return badRequest(c, '需要 service_type、provider 与 base_url')
  }

  const [savedRow] = body.id
    ? await db.select().from(schema.aiServiceConfigs).where(eq(schema.aiServiceConfigs.id, Number(body.id)))
    : []
  const sameAsSaved = !!savedRow && savedRow.serviceType === body.service_type && savedRow.provider === body.provider
  const savedSettings = savedRow ? parseSettingsRaw(savedRow.settings) : {}

  let protocolInfo: { protocol: string; builtin: boolean }
  try {
    const rawProtocol = hasSettingInput(body, 'protocol')
      ? readSettingInput(body, 'protocol')
      : (sameAsSaved ? savedSettings.protocol : undefined)
    protocolInfo = resolveSaveProtocol(body.service_type, body.provider, rawProtocol)
  } catch (err: any) {
    return badRequest(c, err.message)
  }

  let extraBody: Record<string, any> | null = null
  let extraHeaders: Record<string, string> | null = null
  try {
    if (hasSettingInput(body, 'extra_body')) extraBody = normalizeExtraBodyInput(readSettingInput(body, 'extra_body'))
    else if (savedRow) extraBody = parseConfigExtraBody(savedRow.settings)
    if (hasSettingInput(body, 'extra_headers')) extraHeaders = normalizeExtraHeadersInput(readSettingInput(body, 'extra_headers'))
    else if (savedRow) extraHeaders = parseConfigExtraHeaders(savedRow.settings)
  } catch (err: any) {
    return badRequest(c, err.message)
  }

  // 编辑态未重填明文 api_key 时，允许按配置 id 读取库内密钥探测
  let effectiveApiKey = typeof body.api_key === 'string' ? body.api_key.trim() : ''
  if (!effectiveApiKey && body.id) {
    if (savedRow) effectiveApiKey = savedRow.apiKey || ''
  }

  const model = Array.isArray(body.model) ? body.model[0] : body.model
  const probe = buildProbe(body.service_type, protocolInfo.protocol, body.base_url, model, effectiveApiKey)
  if (extraHeaders) probe.headers = applyExtraHeaders(probe.headers, extraHeaders)
  if (extraBody && isPlainObject(probe.body)) probe.body = applyExtraBody(probe.body, extraBody)
  const probeUrl = redactUrl(probe.url)

  try {
    await assertSafeProbeUrl(probe.url)
  } catch (err) {
    if (err instanceof SsrfBlockedError) return badRequest(c, err.message)
    throw err
  }

  logTaskProgress('AIConfig', 'probe-start', {
    serviceType: body.service_type,
    provider: body.provider,
    protocol: protocolInfo.protocol,
    method: probe.method,
    url: probeUrl,
  })

  try {
    const resp = await fetch(probe.url, {
      method: probe.method,
      headers: probe.headers,
      body: probe.body ? JSON.stringify(probe.body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    })
    const text = await resp.text()
    const reachable = [200, 204, 400, 401, 403].includes(resp.status)
    const payload = {
      ok: resp.ok,
      reachable,
      status: resp.status,
      status_text: resp.statusText,
      method: probe.method,
      url: probeUrl,
      message: reachable
        ? (resp.ok ? '端点可访问，认证与路径基本正常' : '端点已响应，请根据状态码判断认证或路径是否正确')
        : '端点未按预期响应，请检查 Base URL 和代理前缀',
      response_preview: text.slice(0, 240),
    }
    if (reachable) {
      logTaskSuccess('AIConfig', 'probe-done', {
        provider: body.provider,
        protocol: protocolInfo.protocol,
        status: resp.status,
        url: probeUrl,
      })
    } else {
      logTaskError('AIConfig', 'probe-unexpected', {
        provider: body.provider,
        protocol: protocolInfo.protocol,
        status: resp.status,
        url: probeUrl,
      })
    }
    return success(c, payload)
  } catch (error: any) {
    logTaskError('AIConfig', 'probe-failed', {
      provider: body.provider,
      protocol: protocolInfo.protocol,
      url: probeUrl,
      error: error.message,
    })
    return success(c, {
      ok: false,
      reachable: false,
      method: probe.method,
      url: probeUrl,
      message: error.message || '请求失败',
      response_preview: '',
    })
  }
})

// GET /ai-configs/firemux-pricing — 返回缓存/实时的 Firemux 模型价格表（供前端预估与单价提示）
app.get('/firemux-pricing', async (c) => {
  const baseUrl = c.req.query('base_url') || undefined
  const snapshot = await getFiremuxPricingSnapshot(baseUrl)
  return success(c, snapshot)
})

// GET /ai-configs/:id
app.get('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const [row] = await db.select().from(schema.aiServiceConfigs).where(eq(schema.aiServiceConfigs.id, id))
  if (!row) return notFound(c)
  return success(c, withParsedFields(row))
})

// PUT /ai-configs/:id
app.put('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json()
  const [existing] = await db.select().from(schema.aiServiceConfigs).where(eq(schema.aiServiceConfigs.id, id))
  if (!existing) return notFound(c)

  const serviceType = 'service_type' in body ? body.service_type : existing.serviceType
  const provider = 'provider' in body ? String(body.provider || '').trim() : existing.provider
  const existingSettings = parseSettingsRaw(existing.settings)

  let protocolInfo: { protocol: string; builtin: boolean }
  try {
    const rawProtocol = hasSettingInput(body, 'protocol') ? readSettingInput(body, 'protocol') : undefined
    protocolInfo = resolveSaveProtocol(serviceType, provider, rawProtocol, existingSettings)
  } catch (err: any) {
    return badRequest(c, err.message)
  }

  const updates: Record<string, any> = { updatedAt: now() }
  if ('service_type' in body) updates.serviceType = body.service_type
  if ('provider' in body) updates.provider = provider
  if ('name' in body) updates.name = body.name
  if ('base_url' in body) updates.baseUrl = body.base_url
  // 脱敏保护：前端未输入新密钥（空串）时保留数据库已有密钥；仅显式 clear_api_key 时清空
  if (body.clear_api_key === true) {
    updates.apiKey = ''
  } else if (typeof body.api_key === 'string' && body.api_key.trim() !== '') {
    updates.apiKey = body.api_key.trim()
  }
  if ('model' in body) updates.model = JSON.stringify(normalizeModelListInput(body.model))
  if ('priority' in body) updates.priority = body.priority
  if ('is_active' in body) updates.isActive = body.is_active

  const settings: Record<string, any> = { ...existingSettings }
  let settingsChanged = false

  if (protocolInfo.builtin) {
    if ('protocol' in settings) {
      delete settings.protocol
      settingsChanged = true
    }
  } else if (settings.protocol !== protocolInfo.protocol) {
    settings.protocol = protocolInfo.protocol
    settingsChanged = true
  }

  if (hasSettingInput(body, 'temperature')) {
    let temperature: number | null
    try {
      temperature = normalizeTemperature(readSettingInput(body, 'temperature'))
    } catch {
      return badRequest(c, 'temperature 须为 0 到 2 之间的数字')
    }
    if (temperature === null) delete settings.temperature
    else settings.temperature = temperature
    settingsChanged = true
  }

  const optionalSettings: Array<{ key: string; normalize: (v: any) => any }> = [
    { key: 'extra_body', normalize: normalizeExtraBodyInput },
    { key: 'extra_headers', normalize: normalizeExtraHeadersInput },
    { key: 'max_tokens', normalize: normalizeMaxTokensInput },
    { key: 'disable_thinking', normalize: normalizeDisableThinkingInput },
  ]
  for (const { key, normalize } of optionalSettings) {
    if (!hasSettingInput(body, key)) continue
    try {
      const value = normalize(readSettingInput(body, key))
      if (value === null) delete settings[key]
      else settings[key] = value
      settingsChanged = true
    } catch (err: any) {
      return badRequest(c, err.message)
    }
  }

  if (settingsChanged) {
    updates.settings = Object.keys(settings).length ? JSON.stringify(settings) : null
  }

  await db.update(schema.aiServiceConfigs).set(updates).where(eq(schema.aiServiceConfigs.id, id))
  return success(c)
})

// DELETE /ai-configs/:id
app.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  await db.delete(schema.aiServiceConfigs).where(eq(schema.aiServiceConfigs.id, id))
  return success(c)
})

// GET /ai-providers
export const aiProviders = new Hono()
aiProviders.get('/', async (c) => {
  const rows = await db.select().from(schema.aiServiceProviders)
  const parsed = rows.map(r => ({
    ...toSnakeCase(r),
    preset_models: r.presetModels ? JSON.parse(r.presetModels) : [],
  }))
  return success(c, parsed)
})

export default app
