/**
 * AI 服务配置的默认预填与表单选项纯逻辑（供设置页与单测共用）
 */

export const PROTOCOLS_BY_TYPE = {
  text: [
    { id: 'openai', label: 'OpenAI 兼容' },
    { id: 'anthropic', label: 'Anthropic' },
    { id: 'gemini', label: 'Gemini' },
    { id: 'volcengine', label: '火山方舟' },
  ],
  image: [
    { id: 'openai', label: 'OpenAI 兼容' },
    { id: 'gemini', label: 'Gemini' },
    { id: 'volcengine', label: '火山方舟' },
    { id: 'hxyyds', label: 'hxyyds 通用接口' },
  ],
  video: [
    { id: 'volcengine', label: 'Seedance（火山方舟）' },
    { id: 'minimax', label: 'MiniMax' },
    { id: 'aliyun', label: '阿里云 Wan' },
    { id: 'sandai', label: 'Sand.ai' },
    { id: 'agnes', label: 'Agnes 视频（OpenAI Videos）' },
    { id: 'hxyyds', label: 'hxyyds 通用接口' },
  ],
}

export const DEFAULT_PROTOCOL_BY_TYPE = {
  text: 'openai',
  image: 'openai',
  video: 'volcengine',
}

export function protocolsForType(serviceType) {
  return PROTOCOLS_BY_TYPE[serviceType] || []
}

export function protocolLabel(serviceType, protocol) {
  const found = protocolsForType(serviceType).find(item => item.id === protocol)
  return found?.label || protocol || ''
}

/** 配置中的模型列表；API 正常返回数组，兼容 JSON 字符串 */
export function configModels(cfg) {
  const raw = cfg?.model
  if (!raw) return []
  if (Array.isArray(raw)) return raw.filter(Boolean)
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [parsed].filter(Boolean)
  } catch {
    return [raw].filter(Boolean)
  }
}

/**
 * 配置是否可用于生成：启用且协议受支持（与后端 getActiveConfig 的过滤口径一致）。
 * 列表接口返回的 protocol 为 resolveConfigProtocol 的结果，不支持时为 null。
 */
export function isUsableConfig(cfg) {
  if (!cfg || !cfg.is_active) return false
  if (cfg.protocol === null) return false
  if (typeof cfg.protocol === 'string') return cfg.protocol.trim().length > 0
  const provider = String(cfg.provider || '').trim().toLowerCase()
  const serviceType = cfg.service_type || cfg.serviceType
  return protocolsForType(serviceType).some(item => item.id === provider)
}

/** 当前生效配置：启用 + 协议受支持，按优先级降序（同优先级保持原有顺序） */
export function usableConfigs(configs) {
  return (Array.isArray(configs) ? configs : [])
    .filter(isUsableConfig)
    .sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0))
}

/** 当前生效的最高优先级配置；没有可用配置时返回 null */
export function defaultActiveConfig(configs) {
  return usableConfigs(configs)[0] || null
}

/**
 * 模型下拉选项解析：显式选中返回其模型与所属配置；
 * 未选择或已失效返回空，由后端按当前生效的最高优先级配置解析
 */
export function resolveModelSelection(options, selectedKey) {
  const selected = selectedKey && Array.isArray(options)
    ? options.find(option => option.key === selectedKey)
    : null
  return { model: selected?.model, configId: selected?.configId }
}

export function isBuiltinProvider(serviceType, provider, presets) {
  const group = presets?.[serviceType] || {}
  return Boolean(provider && Object.prototype.hasOwnProperty.call(group, provider))
}

/** 新配置的优先级自动取当前同类型最大值 + 1 */
export function nextPriority(configs, serviceType) {
  const max = (Array.isArray(configs) ? configs : [])
    .filter(c => c && c.service_type === serviceType)
    .reduce((value, c) => Math.max(value, Number(c.priority) || 0), 0)
  return max + 1
}

/**
 * 计算某厂商/协议对应的预填字段：
 * - 内置厂商：使用该厂商模板的配置名、Base URL 与默认模型
 * - 自定义厂商：Base URL 与默认模型取所选协议对应的模板，名称取厂商显示名
 */
export function buildPresetPrefill(serviceType, { mode, provider, protocol } = {}, presets = {}) {
  const group = presets?.[serviceType] || {}
  if (mode === 'custom') {
    const proto = protocol || DEFAULT_PROTOCOL_BY_TYPE[serviceType] || ''
    const preset = group[proto] || {}
    const label = String(provider || '').trim()
    return {
      name: label ? `${label}-${serviceType}` : `自定义-${serviceType}`,
      base_url: preset.baseUrl || '',
      models: Array.isArray(preset.models) ? [...preset.models] : [],
    }
  }
  const preset = group[provider] || {}
  return {
    name: `${preset.label || provider || '自定义'}-${serviceType}`,
    base_url: preset.baseUrl || '',
    models: Array.isArray(preset.models) ? [...preset.models] : [],
  }
}

/** 只刷新未被用户手动改过的字段，避免覆盖用户输入 */
export function applyUntouchedPrefill(form, touched, prefill) {
  if (!form || !prefill) return
  const guard = touched || {}
  if (!guard.name && prefill.name !== undefined) form.name = prefill.name
  if (!guard.base_url && prefill.base_url !== undefined) form.base_url = prefill.base_url
  if (!guard.models && Array.isArray(prefill.models)) form.models = [...prefill.models]
}

export function sameModelList(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => value === b[index])
}

/** 编辑已有配置时，把与模板默认值不同的字段视为用户已自定义 */
export function computeTouchedFromPrefill(form, prefill) {
  return {
    name: Boolean(form?.name) && form.name !== (prefill?.name || ''),
    base_url: Boolean(form?.base_url) && form.base_url !== (prefill?.base_url || ''),
    models: Array.isArray(form?.models) && form.models.length > 0 && !sameModelList(form.models, prefill?.models || []),
  }
}

export function parseJsonObjectInput(raw) {
  const text = String(raw ?? '').trim()
  if (!text) return { ok: true, value: null }
  try {
    const parsed = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, error: 'not-object' }
    return { ok: true, value: parsed }
  } catch {
    return { ok: false, error: 'invalid-json' }
  }
}

/** 校验并归一化高级选项（extra_body / extra_headers / max_tokens / disable_thinking） */
export function parseConfigFormOptions(form) {
  const extraBody = parseJsonObjectInput(form?.extra_body)
  if (!extraBody.ok) return { ok: false, field: 'extra_body', error: extraBody.error }
  const extraHeaders = parseJsonObjectInput(form?.extra_headers)
  if (!extraHeaders.ok) return { ok: false, field: 'extra_headers', error: extraHeaders.error }

  let headers = null
  if (extraHeaders.value) {
    headers = {}
    for (const [key, value] of Object.entries(extraHeaders.value)) {
      if (!String(key).trim()) return { ok: false, field: 'extra_headers', error: 'empty-key' }
      if (value !== null && value !== undefined && typeof value === 'object') {
        return { ok: false, field: 'extra_headers', error: 'non-string-value' }
      }
      if (value === null || value === undefined) continue
      headers[key] = String(value)
    }
    if (!Object.keys(headers).length) headers = null
  }

  let maxTokens = null
  if (form?.max_tokens !== '' && form?.max_tokens !== null && form?.max_tokens !== undefined) {
    const n = Number(form.max_tokens)
    if (!Number.isInteger(n) || n < 1 || n > 1_000_000) {
      return { ok: false, field: 'max_tokens', error: 'invalid-max-tokens' }
    }
    maxTokens = n
  }

  let disableThinking = null
  if (form?.disable_thinking === true || form?.disable_thinking === 'true') disableThinking = true
  else if (form?.disable_thinking === false || form?.disable_thinking === 'false') disableThinking = false
  else if (form?.disable_thinking !== '' && form?.disable_thinking !== null && form?.disable_thinking !== undefined) {
    return { ok: false, field: 'disable_thinking', error: 'invalid-disable-thinking' }
  }

  return {
    ok: true,
    value: {
      extra_body: extraBody.value,
      extra_headers: headers,
      max_tokens: maxTokens,
      disable_thinking: disableThinking,
    },
  }
}
