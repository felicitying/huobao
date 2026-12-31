import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PROTOCOLS_BY_TYPE,
  protocolsForType,
  protocolLabel,
  isBuiltinProvider,
  nextPriority,
  buildPresetPrefill,
  applyUntouchedPrefill,
  computeTouchedFromPrefill,
  parseJsonObjectInput,
  parseConfigFormOptions,
  configModels,
  isUsableConfig,
  usableConfigs,
  defaultActiveConfig,
  resolveModelSelection,
} from '../app/utils/ai-config-defaults.js'

const settingsPage = readFileSync(new URL('../app/pages/settings.vue', import.meta.url), 'utf8')

function evalProviderPresets() {
  const marker = 'const providerPresets = {'
  const start = settingsPage.indexOf(marker)
  assert.notEqual(start, -1, 'missing providerPresets')
  const openBrace = settingsPage.indexOf('{', start)
  let depth = 0
  for (let i = openBrace; i < settingsPage.length; i++) {
    const ch = settingsPage[i]
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return new Function(`return (${settingsPage.slice(openBrace, i + 1)})`)()
    }
  }
  throw new Error('unterminated providerPresets')
}

test('protocol options expose only implemented protocols for each service type', () => {
  assert.deepEqual(protocolsForType('text').map(p => p.id), ['openai', 'anthropic', 'gemini', 'volcengine'])
  assert.deepEqual(protocolsForType('image').map(p => p.id), ['openai', 'gemini', 'volcengine', 'hxyyds'])
  assert.deepEqual(protocolsForType('video').map(p => p.id), ['volcengine', 'minimax', 'aliyun', 'sandai', 'agnes', 'hxyyds'])
  assert.equal(protocolLabel('text', 'openai'), 'OpenAI 兼容')
  assert.equal(protocolLabel('video', 'aliyun'), '阿里云 Wan')
  assert.equal(protocolLabel('video', 'agnes'), 'Agnes 视频（OpenAI Videos）')
  assert.equal(protocolLabel('unknown', 'x'), 'x')
  assert.deepEqual(protocolsForType('audio'), [])
  assert.equal(PROTOCOLS_BY_TYPE.video.length, 6)
})

test('nextPriority returns max priority of same type + 1', () => {
  assert.equal(nextPriority([], 'text'), 1)
  assert.equal(nextPriority([{ service_type: 'text', priority: 103 }, { service_type: 'text', priority: 98 }, { service_type: 'video', priority: 999 }], 'text'), 104)
  assert.equal(nextPriority([{ service_type: 'video', priority: '97' }], 'video'), 98)
  assert.equal(nextPriority(null, 'image'), 1)
})

test('buildPresetPrefill fills name, base URL and default models for built-in providers', () => {
  const presets = evalProviderPresets()
  assert.equal(isBuiltinProvider('text', 'openai', presets), true)
  assert.equal(isBuiltinProvider('text', 'deepseek', presets), false)

  const text = buildPresetPrefill('text', { mode: 'builtin', provider: 'openai' }, presets)
  assert.equal(text.name, 'OpenAI 官方-text')
  assert.equal(text.base_url, 'https://api.openai.com')
  assert.equal(text.models[0], 'deepseek-flash')
  assert.ok(text.models.includes('gpt-6.3-astra'))

  const image = buildPresetPrefill('image', { mode: 'builtin', provider: 'volcengine' }, presets)
  assert.equal(image.name, 'Seedream 官方-image')
  assert.equal(image.base_url, 'https://ark.cn-beijing.volces.com')
  assert.ok(image.models.includes('doubao-seedream-5-5-261028'))

  const video = buildPresetPrefill('video', { mode: 'builtin', provider: 'minimax' }, presets)
  assert.equal(video.name, 'MiniMax H3 官方-video')
  assert.equal(video.base_url, 'https://api.minimaxi.com')
  assert.equal(video.models[0], 'MiniMax-H3-Fire')

  const textArk = buildPresetPrefill('text', { mode: 'builtin', provider: 'volcengine' }, presets)
  assert.equal(textArk.base_url, 'https://ark.cn-beijing.volces.com')
  assert.ok(textArk.models.length > 0)
})

test('buildPresetPrefill for custom providers derives base URL/models from the selected protocol', () => {
  const presets = evalProviderPresets()

  const deepseek = buildPresetPrefill('text', { mode: 'custom', provider: 'DeepSeek', protocol: 'openai' }, presets)
  assert.equal(deepseek.name, 'DeepSeek-text')
  assert.equal(deepseek.base_url, 'https://api.openai.com')
  assert.equal(deepseek.models[0], 'deepseek-flash')

  const claudeRelay = buildPresetPrefill('text', { mode: 'custom', provider: 'Claude 中转', protocol: 'anthropic' }, presets)
  assert.equal(claudeRelay.name, 'Claude 中转-text')
  assert.equal(claudeRelay.base_url, 'https://api.anthropic.com')
  assert.equal(claudeRelay.models[0], 'claude-sonnet-5-5')

  const kling = buildPresetPrefill('video', { mode: 'custom', provider: 'Kling', protocol: 'volcengine' }, presets)
  assert.equal(kling.name, 'Kling-video')
  assert.equal(kling.base_url, 'https://ark.cn-beijing.volces.com')
  assert.ok(kling.models.includes('doubao-seedance-2-5-flash-261115'))

  const vidu = buildPresetPrefill('video', { mode: 'custom', provider: 'Vidu', protocol: 'minimax' }, presets)
  assert.equal(vidu.base_url, 'https://api.minimaxi.com')
  assert.equal(vidu.models[0], 'MiniMax-H3-Fire')

  const unnamed = buildPresetPrefill('image', { mode: 'custom', provider: '', protocol: 'gemini' }, presets)
  assert.equal(unnamed.name, '自定义-image')
  assert.equal(unnamed.base_url, 'https://generativelanguage.googleapis.com')
  assert.ok(unnamed.models.includes('gemini-3-pro-image'))

  const agnes = buildPresetPrefill('video', { mode: 'custom', provider: 'Agnes', protocol: 'agnes' }, presets)
  assert.equal(agnes.name, 'Agnes-video')
  assert.equal(agnes.base_url, 'https://apihub.agnes-ai.com')
  assert.deepEqual(agnes.models, ['agnes-video-2.5-flash', 'agnes-video-2.5', 'agnes-video-3.0-preview'])

  const agnesBuiltin = buildPresetPrefill('video', { mode: 'builtin', provider: 'agnes' }, presets)
  assert.equal(agnesBuiltin.name, 'Agnes 视频官方-video')
  assert.equal(agnesBuiltin.base_url, 'https://apihub.agnes-ai.com')
  assert.deepEqual(agnesBuiltin.models, ['agnes-video-2.5-flash', 'agnes-video-2.5', 'agnes-video-3.0-preview'])
})

test('applyUntouchedPrefill refreshes only fields the user has not manually edited', () => {
  const form = { name: '我的配置', base_url: 'https://old', models: ['old-model'] }
  const touched = { name: true, base_url: false, models: false }
  applyUntouchedPrefill(form, touched, {
    name: 'Gemini 官方-video',
    base_url: 'https://generativelanguage.googleapis.com',
    models: ['gemini-3-pro-image', 'gemini-3.1-flash-image'],
  })
  assert.equal(form.name, '我的配置')
  assert.equal(form.base_url, 'https://generativelanguage.googleapis.com')
  assert.deepEqual(form.models, ['gemini-3-pro-image', 'gemini-3.1-flash-image'])

  touched.base_url = true
  touched.models = true
  applyUntouchedPrefill(form, touched, {
    name: 'Another',
    base_url: 'https://another',
    models: ['another-model'],
  })
  assert.equal(form.name, '我的配置')
  assert.equal(form.base_url, 'https://generativelanguage.googleapis.com')
  assert.deepEqual(form.models, ['gemini-3-pro-image', 'gemini-3.1-flash-image'])
})

test('computeTouchedFromPrefill marks saved values that differ from template defaults', () => {
  const prefill = {
    name: 'OpenAI 官方-text',
    base_url: 'https://api.openai.com',
    models: ['deepseek-flash', 'gpt-6.3-astra'],
  }
  assert.deepEqual(computeTouchedFromPrefill({ ...prefill }, prefill), { name: false, base_url: false, models: false })
  assert.deepEqual(
    computeTouchedFromPrefill({ name: '自定义中转', base_url: 'https://relay.example', models: ['custom-model'] }, prefill),
    { name: true, base_url: true, models: true },
  )
  assert.deepEqual(
    computeTouchedFromPrefill({ name: '', base_url: '', models: [] }, prefill),
    { name: false, base_url: false, models: false },
  )
})

test('usable configs match backend active resolution: enabled + supported protocol, priority desc', () => {
  const cfgs = [
    { id: 1, service_type: 'image', provider: 'openai', protocol: 'openai', is_active: true, priority: 2, model: ['gpt-image-2'] },
    { id: 2, service_type: 'image', provider: 'locmodel', protocol: 'openai', is_active: true, priority: 10, model: ['sd-cpp-local', 'sd-cpp-hq'] },
    { id: 3, service_type: 'image', provider: 'disabled', protocol: 'openai', is_active: false, priority: 99, model: ['disabled-model'] },
    { id: 4, service_type: 'image', provider: 'bad', protocol: null, is_active: true, priority: 100, model: ['bad-model'] },
  ]
  assert.deepEqual(usableConfigs(cfgs).map(c => c.id), [2, 1])
  assert.equal(defaultActiveConfig(cfgs).id, 2)
  assert.equal(isUsableConfig(cfgs[2]), false)
  assert.equal(isUsableConfig(cfgs[3]), false)
  assert.equal(defaultActiveConfig([cfgs[2], cfgs[3]]), null)
  // 同优先级保持原有顺序；旧数据缺 protocol 字段时按内置厂商名推断
  const tied = [
    { id: 5, service_type: 'video', provider: 'minimax', protocol: 'minimax', is_active: true, priority: 3, model: ['MiniMax-H3'] },
    { id: 6, service_type: 'video', provider: 'agnes', protocol: 'agnes', is_active: true, priority: 3, model: ['agnes-video-2.5'] },
  ]
  assert.deepEqual(usableConfigs(tied).map(c => c.id), [5, 6])
  assert.equal(isUsableConfig({ service_type: 'video', provider: 'minimax', is_active: true, priority: 1, model: ['MiniMax-H3'] }), true)
  assert.equal(isUsableConfig({ service_type: 'image', provider: 'custom-no-protocol', is_active: true, priority: 1, model: ['x'] }), false)
  assert.deepEqual(configModels({ model: '["a","b"]' }), ['a', 'b'])
  assert.deepEqual(configModels({ model: ['c'] }), ['c'])
})

test('image/video default selection sends no config_id so backend resolves the live active config', () => {
  const options = [
    { key: 'locmodel/sd-cpp-local', model: 'sd-cpp-local', provider: 'locmodel', configId: 28 },
    { key: 'agnes/agnes-image-2.5-flash', model: 'agnes-image-2.5-flash', provider: 'agnes', configId: 20 },
  ]
  assert.deepEqual(resolveModelSelection(options, ''), { model: undefined, configId: undefined })
  assert.deepEqual(resolveModelSelection(options, 'removed/model'), { model: undefined, configId: undefined })
  assert.deepEqual(resolveModelSelection(options, 'agnes/agnes-image-2.5-flash'), { model: 'agnes-image-2.5-flash', configId: 20 })
  assert.deepEqual(resolveModelSelection([], ''), { model: undefined, configId: undefined })
})

test('workbench and settings derive default display from the same usable configs as the backend', () => {
  const episodePage = readFileSync(new URL('../app/views/drama/episode.vue', import.meta.url), 'utf8')
  assert.match(episodePage, /from '~\/utils\/ai-config-defaults'/)
  assert.match(episodePage, /for \(const c of usableConfigs\(cfgs\)\)/)
  assert.match(episodePage, /return defaultActiveConfig\(videoConfigs\.value\)/)
  assert.doesNotMatch(episodePage, /lockedVideoConfigId|episode\.value\?\.video_config_id|episode\.value\?\.videoConfigId/)
  assert.match(episodePage, /function selectedImageModel\(\) \{ return resolveModelSelection\(imageModelOptions\.value, imageModel\.value\)\.model \}/)
  assert.match(episodePage, /function selectedImageConfigId\(\) \{ return resolveModelSelection\(imageModelOptions\.value, imageModel\.value\)\.configId \}/)
  assert.match(episodePage, /characterAPI\.generateImage\(id, epId\.value, selectedImageModel\(\), selectedImageConfigId\(\), chatModelOverride\(\), chatConfigId\(\)\)/)
  assert.match(episodePage, /model: selectedVideoModel\(\),\s*config_id: selectedVideoConfigId\(\),/)
  assert.match(settingsPage, /const top = usableConfigs\(cfgsByType\.value\[type\]\)\[0\]/)
})

test('parseJsonObjectInput and parseConfigFormOptions validate advanced options', () => {
  assert.deepEqual(parseJsonObjectInput(''), { ok: true, value: null })
  assert.deepEqual(parseJsonObjectInput('{"a":1}'), { ok: true, value: { a: 1 } })
  assert.equal(parseJsonObjectInput('[1,2]').ok, false)
  assert.equal(parseJsonObjectInput('{bad').ok, false)

  const ok = parseConfigFormOptions({
    extra_body: '{"seed": 42}',
    extra_headers: '{"X-Test":"1","X-Num":2}',
    max_tokens: '4096',
    disable_thinking: 'true',
  })
  assert.equal(ok.ok, true)
  assert.deepEqual(ok.value, {
    extra_body: { seed: 42 },
    extra_headers: { 'X-Test': '1', 'X-Num': '2' },
    max_tokens: 4096,
    disable_thinking: true,
  })

  const empty = parseConfigFormOptions({ extra_body: '', extra_headers: '', max_tokens: '', disable_thinking: '' })
  assert.equal(empty.ok, true)
  assert.deepEqual(empty.value, { extra_body: null, extra_headers: null, max_tokens: null, disable_thinking: null })

  assert.equal(parseConfigFormOptions({ extra_body: '[]' }).field, 'extra_body')
  assert.equal(parseConfigFormOptions({ extra_headers: '{"X":{"nested":1}}' }).field, 'extra_headers')
  assert.equal(parseConfigFormOptions({ max_tokens: '0' }).field, 'max_tokens')
  assert.equal(parseConfigFormOptions({ max_tokens: '1.5' }).field, 'max_tokens')
  assert.equal(parseConfigFormOptions({ disable_thinking: 'maybe' }).field, 'disable_thinking')
  assert.equal(parseConfigFormOptions({ disable_thinking: 'false' }).value.disable_thinking, false)
})
