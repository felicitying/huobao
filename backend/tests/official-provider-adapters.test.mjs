import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const root = new URL('..', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')

const routeBlock = (source, route) => {
  const start = source.indexOf(route)
  assert.notEqual(start, -1, `Missing route: ${route}`)
  const next = source.indexOf('\n// ', start + route.length)
  return source.slice(start, next === -1 ? source.length : next)
}

test('backend provider registry does not expose ChatFire as a model provider', () => {
  const registry = read('src/services/adapters/registry.ts')
  const ai = read('src/services/ai.ts')
  const aiConfigRoute = read('src/routes/aiConfigs.ts')
  const useApi = read('../frontend/app/composables/useApi.ts')

  assert.doesNotMatch(registry, /chatfire/i)
  assert.doesNotMatch(ai, /chatfire/i)
  assert.doesNotMatch(ai, /openrouter/i)
  assert.doesNotMatch(aiConfigRoute, /api\.firemux\.com/i)
  assert.doesNotMatch(aiConfigRoute, /provider:\s*'chatfire'/i)
  assert.doesNotMatch(aiConfigRoute, /openrouter/i)
  assert.doesNotMatch(aiConfigRoute, /\/huobao-preset/)
  assert.doesNotMatch(useApi, /huobaoPreset/)
})

test('text agents route by resolved protocol for Gemini, Anthropic, and OpenAI-compatible configs', () => {
  const agents = read('src/agents/index.ts')

  assert.match(agents, /resolveTextProtocol/)
  assert.match(agents, /createGoogleGenerativeAI/)
  assert.match(agents, /createAnthropic/)
  assert.match(agents, /providerName === 'gemini'/)
  assert.match(agents, /providerName === 'anthropic'/)
  assert.match(agents, /googleProvider\(\s*modelName\s*\)/)
  assert.match(agents, /createOpenAI/)
  assert.match(agents, /const provider = createOpenAI\(/)
  assert.match(agents, /return provider\.chat\(modelName\)/)
})

test('text provider base URL handling uses resolved protocol and official Gemini v1beta endpoint', () => {
  const ai = read('src/services/ai.ts')

  assert.match(ai, /resolveTextProtocol/)
  assert.match(ai, /protocol === 'gemini'/)
  assert.match(ai, /return joinProviderUrl\(config\.baseUrl,\s*'\/v1beta',\s*''\)/)
  assert.match(ai, /protocol === 'volcengine'/)
  assert.match(ai, /return joinProviderUrl\(config\.baseUrl,\s*'\/api\/v3',\s*''\)/)
})

test('built-in providers and custom protocol configs are supported while invalid service types are rejected', () => {
  const ai = read('src/services/ai.ts')
  const route = read('src/routes/aiConfigs.ts')

  assert.match(ai, /officialProviders/)
  assert.match(ai, /text:\s*\[\s*'openai',\s*'gemini',\s*'anthropic',\s*'volcengine'\s*\]/)
  assert.match(ai, /image:\s*\[\s*'openai',\s*'gemini',\s*'volcengine',\s*'hxyyds'\s*\]/)
  assert.match(ai, /video:\s*\[\s*'volcengine',\s*'minimax',\s*'aliyun',\s*'sandai',\s*'agnes',\s*'hxyyds'\s*\]/)
  assert.match(ai, /protocolsByServiceType/)
  assert.match(ai, /resolveConfigProtocol/)
  assert.match(ai, /isSupportedProviderConfig/)
  assert.match(ai, /isSupportedProviderConfig\(serviceType,\s*r\.provider,\s*r\.settings\)/)
  assert.match(ai, /isSupportedProviderConfig\(row\.serviceType,\s*row\.provider,\s*row\.settings\)/)
  assert.doesNotMatch(ai, /isOfficialProvider\(serviceType,\s*r\.provider\)/)
  assert.doesNotMatch(ai, /audio:\s*\[/)

  assert.match(route, /resolveSaveProtocol/)
  assert.match(route, /不支持的 service_type\/provider：自定义厂商需选择有效的接口协议/)
  assert.match(route, /不支持的 service_type/)
})

test('AI config routes validate built-in providers and custom protocol pairs in create, test, and update paths', () => {
  const route = read('src/routes/aiConfigs.ts')
  const createRoute = routeBlock(route, "app.post('/',")
  const testRoute = routeBlock(route, "app.post('/test',")
  const updateRoute = routeBlock(route, "app.put('/:id',")

  assert.match(createRoute, /if \(!body\.service_type \|\| !body\.provider\)/)
  assert.match(createRoute, /resolveSaveProtocol\(serviceType,\s*provider/)
  assert.match(createRoute, /badRequest\(c,\s*err\.message\)/)
  assert.match(createRoute, /settings\.protocol = protocolInfo\.protocol/)
  assert.match(createRoute, /extra_body/)
  assert.match(createRoute, /extra_headers/)
  assert.match(createRoute, /max_tokens/)
  assert.match(createRoute, /disable_thinking/)

  assert.match(testRoute, /if \(!body\.service_type \|\| !body\.provider \|\| !body\.base_url\)/)
  assert.match(testRoute, /resolveSaveProtocol\(body\.service_type,\s*body\.provider/)
  assert.match(testRoute, /buildProbe\(body\.service_type,\s*protocolInfo\.protocol/)
  assert.match(testRoute, /applyExtraHeaders\(probe\.headers/)
  assert.match(testRoute, /applyExtraBody\(probe\.body/)

  assert.match(updateRoute, /const serviceType = 'service_type' in body \? body\.service_type : existing\.serviceType/)
  assert.match(updateRoute, /const provider = 'provider' in body \? String\(body\.provider \|\| ''\)\.trim\(\) : existing\.provider/)
  assert.doesNotMatch(updateRoute, /body\.service_type \|\| existing\.serviceType/)
  assert.doesNotMatch(updateRoute, /body\.provider \|\| existing\.provider/)
  assert.match(updateRoute, /resolveSaveProtocol\(serviceType,\s*provider/)
  assert.match(updateRoute, /settings\.protocol = protocolInfo\.protocol/)
  assert.match(updateRoute, /extra_body/)
  assert.match(updateRoute, /extra_headers/)
  assert.match(updateRoute, /max_tokens/)
  assert.match(updateRoute, /disable_thinking/)
})

test('AI config update route persists service type changes after validation', () => {
  const route = read('src/routes/aiConfigs.ts')
  const updateRoute = routeBlock(route, "app.put('/:id',")

  assert.match(updateRoute, /const updates: Record<string, any> = \{ updatedAt: now\(\) \}/)
  assert.match(updateRoute, /if \('service_type' in body\) updates\.serviceType = body\.service_type/)
  assert.match(updateRoute, /if \('provider' in body\) updates\.provider = provider/)
})

test('AI config probe uses protocol-specific auth schemes', () => {
  const route = read('src/routes/aiConfigs.ts')
  const geminiHeadersStart = route.indexOf('function geminiHeaders')
  const buildProbeStart = route.indexOf('function buildProbe')
  const geminiHeaders = route.slice(geminiHeadersStart, buildProbeStart)

  assert.match(geminiHeaders, /x-goog-api-key/)
  assert.doesNotMatch(geminiHeaders, /Authorization\s*=\s*`Bearer/)
  assert.match(route, /function buildProbe\(serviceType: string, protocol: string/)
  assert.match(route, /\/models\/\$\{modelName\}:generateContent/)
  assert.match(route, /url\.searchParams\.set\('key', apiKey\)/)
  assert.match(route, /function bearerHeaders/)
  assert.match(route, /p === 'openai'/)
  assert.match(route, /p === 'anthropic'/)
  assert.match(route, /p === 'gemini'/)
  assert.match(route, /p === 'volcengine'/)
  assert.match(route, /p === 'minimax'/)
  assert.match(route, /p === 'aliyun'/)
  assert.match(route, /p === 'sandai'/)
  assert.match(route, /p === 'agnes'/)
  assert.match(route, /p === 'hxyyds'/)
  assert.match(route, /X-DashScope-Async': 'enable'/)
  assert.match(route, /\/services\/aigc\/video-generation\/video-synthesis/)
  assert.match(route, /'\/chat\/completions'/)
  assert.doesNotMatch(route, /viduHeaders/)
  assert.doesNotMatch(route, /p === 'deepseek'/)
  assert.doesNotMatch(route, /p === 'ali'/)
  assert.doesNotMatch(route, /p === 'vidu'/)
})

test('removed providers no longer ship adapters or webhook routes', () => {
  const registry = read('src/services/adapters/registry.ts')
  const index = read('src/index.ts')

  assert.doesNotMatch(registry, /ali-image|ali-video|vidu-video/)
  assert.doesNotMatch(registry, /AliImageAdapter|AliVideoAdapter|ViduVideoAdapter/)
  assert.doesNotMatch(index, /webhooks/)
})

test('adapter registry fails closed for unsupported providers and resolves custom protocols', () => {
  const registry = read('src/services/adapters/registry.ts')

  assert.match(registry, /Unsupported image provider/)
  assert.match(registry, /Unsupported video provider/)
  assert.match(registry, /resolveImageAdapterKey/)
  assert.match(registry, /resolveVideoAdapterKey/)
  assert.match(registry, /imageAdapters\[proto\]/)
  assert.match(registry, /videoAdapters\[proto\]/)
  assert.doesNotMatch(registry, /\|\|\s*imageAdapters\['minimax'\]/)
  assert.doesNotMatch(registry, /\|\|\s*videoAdapters\['minimax'\]/)
  assert.doesNotMatch(registry, /ttsAdapters/)
})

test('OpenAI image adapter defaults to GPT Image instead of legacy DALL-E', () => {
  const adapter = read('src/services/adapters/openai-image.ts')

  assert.match(adapter, /record\.model\s*\|\|\s*config\.model\s*\|\|\s*'gpt-image-2\.5-flare'/)
  assert.doesNotMatch(adapter, /record\.model\s*\|\|\s*'dall-e-3'/)
})

test('OpenAI image adapter uses GPT Image request shape and keeps DALL-E response format', () => {
  const adapter = read('src/services/adapters/openai-image.ts')

  assert.match(adapter, /model\.startsWith\('gpt-image-'\)/)
  assert.match(adapter, /normalizeGptImageSize/)
  assert.match(adapter, /'1536x1024'/)
  assert.match(adapter, /'1024x1536'/)
  assert.match(adapter, /'1024x1024'/)
  assert.match(adapter, /'auto'/)
  assert.match(adapter, /if \(!isGptImage\)[\s\S]*response_format = 'url'/)
})

test('new image and video models use their current API shapes while unknown models are passed through', () => {
  const openaiImage = read('src/services/adapters/openai-image.ts')
  const geminiImage = read('src/services/adapters/gemini-image.ts')
  const volcVideo = read('src/services/adapters/volcengine-video.ts')
  const minimaxVideo = read('src/services/adapters/minimax-video.ts')
  const wanVideo = read('src/services/adapters/aliyun-wan-video.ts')
  const sandaiVideo = read('src/services/adapters/sandai-video.ts')

  assert.match(openaiImage, /isGptImage2/)
  assert.match(openaiImage, /normalizeGptImage2Size/)
  assert.match(openaiImage, /finalizeProviderRequest/)
  assert.match(geminiImage, /isGemini3Image/)
  assert.match(geminiImage, /\/v1beta'[\s\S]*'\/interactions'/)
  assert.match(geminiImage, /response_format/)
  assert.match(geminiImage, /finalizeProviderRequest/)
  assert.doesNotMatch(geminiImage, /Authorization': `Bearer/)

  assert.match(volcVideo, /doubao-seedance-2-5-flash-261115/)
  assert.match(volcVideo, /SEEDANCE2_MODEL_PREFIXES/)
  assert.match(volcVideo, /doubao-seedance-2-0/)
  assert.match(volcVideo, /doubao-seedance-2-5/)
  assert.match(volcVideo, /reference_video/)
  assert.match(volcVideo, /reference_audio/)
  assert.match(volcVideo, /generate_audio:\s*record\.generateAudio/)
  assert.match(volcVideo, /knownSeedance/)
  assert.doesNotMatch(volcVideo, /仅支持 Seedance 2\.0 \/ 2\.5 系列模型/)
  assert.match(volcVideo, /finalizeProviderRequest/)

  assert.match(minimaxVideo, /H3_MODEL_PREFIX = 'minimax-h3'/)
  assert.match(minimaxVideo, /MiniMax-H3-Fire/)
  assert.match(minimaxVideo, /isH3/)
  assert.doesNotMatch(minimaxVideo, /仅支持 MiniMax H3 系列模型/)
  assert.match(minimaxVideo, /finalizeProviderRequest/)

  // Wan 3.0 使用阿里云百炼官方异步视频生成协议
  assert.match(wanVideo, /wan3\.0-video-prime/)
  assert.match(wanVideo, /wan3\.0-video/)
  assert.match(wanVideo, /happywan-prime/)
  assert.match(wanVideo, /happywan/)
  assert.match(wanVideo, /\/services\/aigc\/video-generation\/video-synthesis/)
  assert.match(wanVideo, /X-DashScope-Async': 'enable'/)
  assert.match(wanVideo, /body:\s*\{ model, input, parameters \}/)
  assert.match(wanVideo, /\/tasks\/\$\{encodeURIComponent\(taskId\)\}/)
  assert.match(wanVideo, /output\.task_status/)
  assert.match(wanVideo, /output_video_duration/)
  assert.match(wanVideo, /knownModel/)
  assert.doesNotMatch(wanVideo, /阿里云百炼仅支持 wan3\.0-video/)
  assert.match(wanVideo, /finalizeProviderRequest/)

  // Sand.ai MAGI-2 使用方舟兼容异步任务协议
  assert.match(sandaiVideo, /magi-2/)
  assert.match(sandaiVideo, /\/contents\/generations\/tasks/)
  assert.match(sandaiVideo, /isMagi \? '1080p'/)
  assert.match(sandaiVideo, /generate_audio:\s*record\.generateAudio/)
  assert.doesNotMatch(sandaiVideo, /Sand\.ai 仅支持 MAGI-2 系列模型/)
  assert.match(sandaiVideo, /finalizeProviderRequest/)
})
