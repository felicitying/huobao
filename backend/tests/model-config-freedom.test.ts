import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveConfigProtocol,
  isSupportedProviderConfig,
  getTextProviderBaseUrl,
  parseConfigExtraBody,
  parseConfigExtraHeaders,
  parseConfigMaxTokens,
  parseConfigDisableThinking,
  parseConfigProtocol,
} from '../src/services/ai.js'
import {
  getImageAdapter,
  getVideoAdapter,
} from '../src/services/adapters/registry.js'
import { OpenAIImageAdapter } from '../src/services/adapters/openai-image.js'
import { GeminiImageAdapter } from '../src/services/adapters/gemini-image.js'
import { VolcEngineImageAdapter } from '../src/services/adapters/volcengine-image.js'
import { VolcEngineVideoAdapter } from '../src/services/adapters/volcengine-video.js'
import { MiniMaxVideoAdapter } from '../src/services/adapters/minimax-video.js'
import { AliyunWanVideoAdapter } from '../src/services/adapters/aliyun-wan-video.js'
import { SandaiVideoAdapter } from '../src/services/adapters/sandai-video.js'
import { validateVideoRequest } from '../src/routes/tasks.js'
import { buildTextModelFetch, createExtraFetch } from '../src/agents/text-fetch-patches.js'

const baseCfg = (provider: string, baseUrl: string, model: string, extra: Record<string, any> = {}) => ({
  id: 1,
  provider,
  baseUrl,
  apiKey: 'test-key',
  model,
  ...extra,
})

test('custom providers resolve protocols for text, image, and video; built-ins resolve themselves', () => {
  // 内置厂商无需 protocol
  assert.equal(resolveConfigProtocol('text', 'openai', null), 'openai')
  assert.equal(resolveConfigProtocol('text', 'gemini', null), 'gemini')
  assert.equal(resolveConfigProtocol('text', 'anthropic', null), 'anthropic')
  assert.equal(resolveConfigProtocol('text', 'volcengine', null), 'volcengine')
  assert.equal(resolveConfigProtocol('image', 'openai', null), 'openai')
  assert.equal(resolveConfigProtocol('image', 'gemini', null), 'gemini')
  assert.equal(resolveConfigProtocol('image', 'volcengine', null), 'volcengine')
  assert.equal(resolveConfigProtocol('video', 'volcengine', null), 'volcengine')
  assert.equal(resolveConfigProtocol('video', 'minimax', null), 'minimax')
  assert.equal(resolveConfigProtocol('video', 'aliyun', null), 'aliyun')
  assert.equal(resolveConfigProtocol('video', 'sandai', null), 'sandai')

  // 自定义厂商：三类 + 全部协议
  assert.equal(resolveConfigProtocol('text', 'deepseek', '{"protocol":"openai"}'), 'openai')
  assert.equal(resolveConfigProtocol('text', 'my-claude', '{"protocol":"anthropic"}'), 'anthropic')
  assert.equal(resolveConfigProtocol('text', 'my-gemini', '{"protocol":"gemini"}'), 'gemini')
  assert.equal(resolveConfigProtocol('text', 'my-ark', '{"protocol":"volcengine"}'), 'volcengine')
  assert.equal(resolveConfigProtocol('image', 'my-relay', '{"protocol":"openai"}'), 'openai')
  assert.equal(resolveConfigProtocol('image', 'nano-relay', '{"protocol":"gemini"}'), 'gemini')
  assert.equal(resolveConfigProtocol('image', 'seedream-relay', '{"protocol":"volcengine"}'), 'volcengine')
  assert.equal(resolveConfigProtocol('video', 'kling', '{"protocol":"volcengine"}'), 'volcengine')
  assert.equal(resolveConfigProtocol('video', 'vidu', '{"protocol":"minimax"}'), 'minimax')
  assert.equal(resolveConfigProtocol('video', 'wan-relay', '{"protocol":"aliyun"}'), 'aliyun')
  assert.equal(resolveConfigProtocol('video', 'magi-relay', '{"protocol":"sandai"}'), 'sandai')

  // 缺失或不属于该类型的协议拒绝
  assert.equal(resolveConfigProtocol('text', 'deepseek', null), null)
  assert.equal(resolveConfigProtocol('text', 'deepseek', '{"protocol":"minimax"}'), null)
  assert.equal(resolveConfigProtocol('image', 'my-relay', '{"protocol":"anthropic"}'), null)
  assert.equal(resolveConfigProtocol('audio', 'x', '{"protocol":"openai"}'), null)
  assert.equal(isSupportedProviderConfig('video', 'kling', '{"protocol":"volcengine"}'), true)
  assert.equal(isSupportedProviderConfig('video', 'kling', null), false)
})

test('adapter registry resolves custom provider labels by protocol and fails closed without one', () => {
  assert.ok(getImageAdapter('my-relay', 'openai') instanceof OpenAIImageAdapter)
  assert.ok(getImageAdapter('nano-relay', 'gemini') instanceof GeminiImageAdapter)
  assert.ok(getImageAdapter('seedream-relay', 'volcengine') instanceof VolcEngineImageAdapter)
  assert.ok(getImageAdapter('openai') instanceof OpenAIImageAdapter)

  assert.ok(getVideoAdapter('kling', 'volcengine') instanceof VolcEngineVideoAdapter)
  assert.ok(getVideoAdapter('vidu', 'minimax') instanceof MiniMaxVideoAdapter)
  assert.ok(getVideoAdapter('wan-relay', 'aliyun') instanceof AliyunWanVideoAdapter)
  assert.ok(getVideoAdapter('magi-relay', 'sandai') instanceof SandaiVideoAdapter)
  assert.ok(getVideoAdapter('minimax') instanceof MiniMaxVideoAdapter)

  assert.throws(() => getImageAdapter('no-protocol-provider'), /Unsupported image provider/)
  assert.throws(() => getVideoAdapter('no-protocol-provider'), /Unsupported video provider/)
})

test('text base URL uses resolved protocol for custom providers', () => {
  assert.equal(getTextProviderBaseUrl({ ...baseCfg('deepseek', 'https://api.deepseek.com', 'deepseek-chat'), protocol: 'openai' }), 'https://api.deepseek.com/v1')
  assert.equal(getTextProviderBaseUrl({ ...baseCfg('my-claude', 'https://relay.example', 'claude-x'), protocol: 'anthropic' }), 'https://relay.example/v1')
  assert.equal(getTextProviderBaseUrl({ ...baseCfg('my-gemini', 'https://relay.example', 'gemini-x'), protocol: 'gemini' }), 'https://relay.example/v1beta')
  assert.equal(getTextProviderBaseUrl({ ...baseCfg('my-ark', 'https://ark.example', 'doubao-x'), protocol: 'volcengine' }), 'https://ark.example/api/v3')
})

test('video adapters accept arbitrary model names and pass unknown capabilities through', () => {
  const volc = new VolcEngineVideoAdapter()
  const volcUnknown = volc.buildGenerateRequest(
    baseCfg('kling', 'https://relay.example', 'kling-v2-master'),
    { id: 1, model: 'kling-v2-master', prompt: 'hero walks', duration: 25, resolution: '1080p', aspectRatio: '9:16' },
  )
  assert.equal((volcUnknown.body as any).model, 'kling-v2-master')
  assert.equal((volcUnknown.body as any).duration, 25)
  assert.equal((volcUnknown.body as any).resolution, '1080p')
  assert.equal((volcUnknown.body as any).ratio, '9:16')
  // 已知 Seedance 2.0 / 2.5 仍保留原有收敛
  const seedance20 = volc.buildGenerateRequest(
    baseCfg('volcengine', 'https://ark.example', 'doubao-seedance-2-0-mini-260615'),
    { id: 2, model: 'doubao-seedance-2-0-mini-260615', prompt: 'x', duration: 25, resolution: '1080p' },
  )
  assert.equal((seedance20.body as any).duration, 15)
  assert.equal((seedance20.body as any).resolution, '720p')
  const seedance25 = volc.buildGenerateRequest(
    baseCfg('volcengine', 'https://ark.example', 'doubao-seedance-2-5-260628'),
    { id: 3, model: 'doubao-seedance-2-5-260628', prompt: 'x', duration: 25, resolution: '1080p' },
  )
  assert.equal((seedance25.body as any).duration, 25)
  assert.equal((seedance25.body as any).resolution, '1080p')

  const minimax = new MiniMaxVideoAdapter()
  const minimaxUnknown = minimax.buildGenerateRequest(
    baseCfg('vidu', 'https://relay.example', 'vidu-q3'),
    { id: 4, model: 'vidu-q3', prompt: 'x', duration: 22, resolution: '720p', aspectRatio: '16:9' },
  )
  assert.equal((minimaxUnknown.body as any).model, 'vidu-q3')
  assert.equal((minimaxUnknown.body as any).duration, 22)
  assert.equal((minimaxUnknown.body as any).resolution, '720P')
  assert.equal((minimaxUnknown.body as any).ratio, '16:9')
  assert.doesNotThrow(() => minimax.buildGenerateRequest(
    baseCfg('vidu', 'https://relay.example', 'vidu-q3'),
    { id: 5, model: 'vidu-q3', prompt: '' },
  ))
  // 已知 H3 缺少提示词仍本地校验
  assert.throws(() => minimax.buildGenerateRequest(
    baseCfg('minimax', 'https://relay.example', 'MiniMax-H3'),
    { id: 6, model: 'MiniMax-H3', prompt: '' },
  ), /MiniMax H3 要求必须提供提示词/)

  const wan = new AliyunWanVideoAdapter()
  const wanUnknown = wan.buildGenerateRequest(
    baseCfg('wan-relay', 'https://relay.example', 'wan2.6-i2v'),
    {
      id: 7,
      model: 'wan2.6-i2v',
      prompt: 'x',
      duration: 45,
      resolution: '4k',
      aspectRatio: '2:1',
      seed: 123,
      firstFrameUrl: 'https://cdn.example/first.png',
      referenceImageUrls: JSON.stringify(['https://cdn.example/ref.png']),
    },
  )
  assert.equal((wanUnknown.body as any).model, 'wan2.6-i2v')
  assert.equal((wanUnknown.body as any).parameters.duration, 45)
  assert.equal((wanUnknown.body as any).parameters.resolution, '4K')
  assert.equal((wanUnknown.body as any).parameters.ratio, '2:1')
  assert.equal((wanUnknown.body as any).parameters.seed, 123)
  // 已知 Wan 3.0 仍保留本地时长校验
  assert.throws(() => wan.buildGenerateRequest(
    baseCfg('aliyun', 'https://relay.example', 'wan3.0-video'),
    { id: 8, model: 'wan3.0-video', prompt: 'x', duration: 45 },
  ), /2~30/)

  const sandai = new SandaiVideoAdapter()
  const sandaiUnknown = sandai.buildGenerateRequest(
    baseCfg('magi-relay', 'https://relay.example', 'magi-3-custom'),
    { id: 9, model: 'magi-3-custom', prompt: 'x', duration: 45, resolution: '720p', aspectRatio: '2:1' },
  )
  assert.equal((sandaiUnknown.body as any).model, 'magi-3-custom')
  assert.equal((sandaiUnknown.body as any).duration, 45)
  assert.equal((sandaiUnknown.body as any).resolution, '720p')
  assert.equal((sandaiUnknown.body as any).ratio, '2:1')
  // 已知 MAGI-2 仍保留 4~30 秒钳制与 1080p
  const magi = sandai.buildGenerateRequest(
    baseCfg('sandai', 'https://relay.example', 'magi-2'),
    { id: 10, model: 'magi-2', prompt: 'x', duration: 2, resolution: '720p' },
  )
  assert.equal((magi.body as any).duration, 4)
  assert.equal((magi.body as any).resolution, '1080p')
})

test('extra_body and extra_headers merge into image and video adapter requests; multipart skips body merge', () => {
  const extra = {
    extraBody: { seed: 42, custom_flag: 'x' },
    extraHeaders: { 'X-Relay-Token': 'abc', 'Authorization': 'Bearer override' },
  }
  const openai = new OpenAIImageAdapter()
  const imageReq = openai.buildGenerateRequest(
    baseCfg('my-relay', 'https://relay.example', 'flux-1', extra),
    { id: 1, model: 'flux-1', prompt: 'cat', size: '1024x1024' },
  )
  assert.equal((imageReq.body as any).seed, 42)
  assert.equal((imageReq.body as any).custom_flag, 'x')
  assert.equal((imageReq.body as any).model, 'flux-1')
  assert.equal(imageReq.headers['X-Relay-Token'], 'abc')
  assert.equal(imageReq.headers.Authorization, 'Bearer override')

  const editsReq = openai.buildGenerateRequest(
    baseCfg('my-relay', 'https://relay.example', 'gpt-image-2.5-flare', extra),
    {
      id: 2,
      model: 'gpt-image-2.5-flare',
      prompt: 'cat',
      size: '1024x1024',
      referenceImages: JSON.stringify(['data:image/png;base64,AAAA']),
    },
  )
  assert.ok(editsReq.body instanceof FormData)
  assert.equal(editsReq.headers['X-Relay-Token'], 'abc')
  assert.equal(editsReq.headers['Content-Type'], undefined)

  const gemini = new GeminiImageAdapter()
  const geminiReq = gemini.buildGenerateRequest(
    baseCfg('nano-relay', 'https://relay.example', 'gemini-3-pro-image', extra),
    { id: 3, model: 'gemini-3-pro-image', prompt: 'cat', size: '1024x1024' },
  )
  assert.equal((geminiReq.body as any).seed, 42)
  assert.equal(geminiReq.headers['X-Relay-Token'], 'abc')

  const volcImg = new VolcEngineImageAdapter()
  const volcImgReq = volcImg.buildGenerateRequest(
    baseCfg('seedream-relay', 'https://relay.example', 'doubao-seedream-5-5-261028', extra),
    { id: 4, model: 'doubao-seedream-5-5-261028', prompt: 'cat' },
  )
  assert.equal((volcImgReq.body as any).custom_flag, 'x')
  assert.equal(volcImgReq.headers['X-Relay-Token'], 'abc')

  const volcVideo = new VolcEngineVideoAdapter()
  const videoReq = volcVideo.buildGenerateRequest(
    baseCfg('kling', 'https://relay.example', 'kling-v2', extra),
    { id: 5, model: 'kling-v2', prompt: 'cat' },
  )
  assert.equal((videoReq.body as any).seed, 42)
  assert.equal(videoReq.headers['X-Relay-Token'], 'abc')
  const pollReq = volcVideo.buildPollRequest(baseCfg('kling', 'https://relay.example', 'kling-v2', extra), 'task-1')
  assert.equal(pollReq.headers['X-Relay-Token'], 'abc')

  const minimax = new MiniMaxVideoAdapter()
  const minimaxReq = minimax.buildGenerateRequest(
    baseCfg('vidu', 'https://relay.example', 'vidu-q3', extra),
    { id: 6, model: 'vidu-q3', prompt: 'cat' },
  )
  assert.equal((minimaxReq.body as any).custom_flag, 'x')
  assert.equal(minimaxReq.headers['X-Relay-Token'], 'abc')

  const wan = new AliyunWanVideoAdapter()
  const wanReq = wan.buildGenerateRequest(
    baseCfg('wan-relay', 'https://relay.example', 'wan2.6', extra),
    { id: 7, model: 'wan2.6', prompt: 'cat' },
  )
  assert.equal((wanReq.body as any).custom_flag, 'x')
  assert.equal(wanReq.headers['X-Relay-Token'], 'abc')

  const sandai = new SandaiVideoAdapter()
  const sandaiReq = sandai.buildGenerateRequest(
    baseCfg('magi-relay', 'https://relay.example', 'magi-3', extra),
    { id: 8, model: 'magi-3', prompt: 'cat' },
  )
  assert.equal((sandaiReq.body as any).custom_flag, 'x')
  assert.equal(sandaiReq.headers['X-Relay-Token'], 'abc')
})

test('config settings helpers parse protocol, extra_body, extra_headers, max_tokens, disable_thinking', () => {
  const settings = JSON.stringify({
    protocol: 'OpenAI',
    extra_body: { seed: 7 },
    extra_headers: { 'X-Test': '1', 'X-Num': 2, bad: { nested: true } },
    max_tokens: 4096,
    disable_thinking: false,
  })
  assert.equal(parseConfigProtocol(settings), 'openai')
  assert.deepEqual(parseConfigExtraBody(settings), { seed: 7 })
  assert.deepEqual(parseConfigExtraHeaders(settings), { 'X-Test': '1', 'X-Num': '2' })
  assert.equal(parseConfigMaxTokens(settings), 4096)
  assert.equal(parseConfigDisableThinking(settings), false)
  assert.equal(parseConfigExtraBody('{"extra_body":[1,2]}'), null)
  assert.equal(parseConfigMaxTokens('{"max_tokens":0}'), null)
  assert.equal(parseConfigDisableThinking('{"disable_thinking":"true"}'), true)
})

function createCaptureFetch() {
  let capturedUrl = ''
  let capturedInit: any = null
  const mockFetch = (async (input: any, init?: any) => {
    capturedUrl = String(typeof input === 'string' ? input : input?.url || '')
    capturedInit = init
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  return {
    mockFetch,
    getUrl: () => capturedUrl,
    getInit: () => capturedInit,
    getBody: () => {
      if (typeof capturedInit?.body !== 'string') return capturedInit?.body
      try { return JSON.parse(capturedInit.body) } catch { return capturedInit.body }
    },
  }
}

test('text fetch chain applies config max_tokens, disable_thinking override, extra_body, and extra_headers', async () => {
  const { mockFetch, getInit, getBody } = createCaptureFetch()
  const patched = buildTextModelFetch({
    providerName: 'openai',
    baseURL: 'https://relay.example/v1',
    modelName: 'deepseek-v4-pro',
    temperature: 0.3,
    thinkingOffEnabled: false,
    disableThinking: true,
    defaultMaxTokens: 16384,
    maxTokens: 2048,
    extraBody: { custom_flag: true, temperature: 0.9 },
    extraHeaders: { 'X-Relay': 'yes' },
    baseFetch: mockFetch,
  })
  assert.ok(patched)
  await patched!('https://relay.example/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Original': '1' },
    body: JSON.stringify({ model: 'deepseek-v4-pro', messages: [{ role: 'user', content: 'hi' }] }),
  })
  const body = getBody()
  assert.equal(body.max_tokens, 2048)
  assert.deepEqual(body.thinking, { type: 'disabled' })
  assert.equal(body.enable_thinking, false)
  assert.equal(body.custom_flag, true)
  assert.equal(body.temperature, 0.9)
  const headers = new Headers(getInit().headers)
  assert.equal(headers.get('X-Relay'), 'yes')
  assert.equal(headers.get('X-Original'), '1')
})

test('text disable_thinking=false overrides global thinking-off default and Anthropic honors explicit max_tokens', async () => {
  const { mockFetch, getBody } = createCaptureFetch()
  const patched = buildTextModelFetch({
    providerName: 'openai',
    baseURL: 'https://relay.example/v1',
    modelName: 'deepseek-v4-pro',
    thinkingOffEnabled: true,
    disableThinking: false,
    baseFetch: mockFetch,
  })
  assert.ok(patched)
  await patched!('https://relay.example/v1/chat/completions', {
    method: 'POST',
    body: JSON.stringify({ model: 'deepseek-v4-pro', messages: [{ role: 'user', content: 'hi' }] }),
  })
  const body = getBody()
  assert.equal('thinking' in body, false)
  assert.equal('enable_thinking' in body, false)
  assert.equal('reasoning_effort' in body, false)

  const anthropicCapture = createCaptureFetch()
  const anthropicPatched = buildTextModelFetch({
    providerName: 'anthropic',
    baseURL: 'https://relay.example/v1',
    modelName: 'claude-sonnet-5-5',
    maxTokens: 512,
    baseFetch: anthropicCapture.mockFetch,
  })
  assert.ok(anthropicPatched)
  await anthropicPatched!('https://relay.example/v1/messages', {
    method: 'POST',
    body: JSON.stringify({ model: 'claude-sonnet-5-5', messages: [{ role: 'user', content: 'hi' }] }),
  })
  assert.equal(anthropicCapture.getBody().max_tokens, 512)
})

test('text extra_body/extra_headers skip non-JSON or FormData bodies without crashing', async () => {
  const { mockFetch, getInit, getBody } = createCaptureFetch()
  const patched = createExtraFetch({ a: 1 }, { 'X-Extra': '1' }, mockFetch)
  assert.ok(patched)
  const form = new FormData()
  form.append('field', 'value')
  await patched!('https://relay.example/upload', { method: 'POST', body: form })
  assert.ok(getInit().body instanceof FormData)
  assert.equal(new Headers(getInit().headers).get('X-Extra'), '1')

  await patched!('https://relay.example/text', { method: 'POST', body: 'not-json' })
  assert.equal(getBody(), 'not-json')

  await patched!('https://relay.example/json', { method: 'POST', body: JSON.stringify({ b: 2 }) })
  assert.deepEqual(getBody(), { b: 2, a: 1 })
})

test('validateVideoRequest keeps known model family limits and skips strict limits for unknown models', () => {
  const tooManyImages = Array.from({ length: 12 }, (_, i) => `https://cdn.example/${i}.png`)
  const baseBody = {
    prompt: 'x',
    official_media: [],
    reference_image_urls: [] as string[],
    reference_video_urls: [] as string[],
    reference_audio_urls: [] as string[],
  }
  const knownSeedance = validateVideoRequest(
    { ...baseBody, reference_image_urls: tooManyImages },
    'volcengine',
    'volcengine',
    'doubao-seedance-2-0-mini-260615',
  )
  assert.match(knownSeedance || '', /参考素材超限：图片≤9、视频≤3、音频≤3/)
  const unknownSeedance = validateVideoRequest(
    { ...baseBody, reference_image_urls: tooManyImages },
    'kling',
    'volcengine',
    'kling-v2-master',
  )
  assert.equal(unknownSeedance, null)

  const mixedWanBody = {
    ...baseBody,
    reference_image_urls: ['https://cdn.example/ref.png'],
    first_frame_url: 'https://cdn.example/first.png',
  }
  const mixedKnownWan = validateVideoRequest(mixedWanBody, 'aliyun', 'aliyun', 'wan3.0-video')
  assert.match(mixedKnownWan || '', /不能与/)
  const mixedUnknownWan = validateVideoRequest(mixedWanBody, 'wan-relay', 'aliyun', 'wan2.6-custom')
  assert.equal(mixedUnknownWan, null)

  const magiTailOnly = { ...baseBody, last_frame_url: 'https://cdn.example/last.png' }
  assert.match(
    validateVideoRequest(magiTailOnly, 'sandai', 'sandai', 'magi-2') || '',
    /MAGI-2 尾帧必须与首帧同时传入/,
  )
  assert.equal(validateVideoRequest(magiTailOnly, 'magi-relay', 'sandai', 'magi-3-custom'), null)

  const emptyPrompt = validateVideoRequest({ ...baseBody, prompt: '' }, 'kling', 'volcengine', 'kling-v2')
  assert.match(emptyPrompt || '', /视频生成需要至少一个参考素材或 prompt/)
})
