import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  resolveConfigProtocol,
  isSupportedProviderConfig,
  protocolsByServiceType,
  isOfficialProvider,
} from '../src/services/ai.js'
import { getVideoAdapter, resolveVideoAdapterKey } from '../src/services/adapters/registry.js'
import { AgnesVideoAdapter } from '../src/services/adapters/agnes-video.js'
import { validateVideoRequest } from '../src/routes/tasks.js'

const baseCfg = (baseUrl: string, model: string, extra: Record<string, any> = {}) => ({
  id: 1,
  provider: 'agnes',
  protocol: 'agnes',
  baseUrl,
  apiKey: 'test-key',
  model,
  ...extra,
})

const adapter = new AgnesVideoAdapter()

test('agnes protocol is registered for video and resolves for built-in and custom providers', () => {
  assert.ok(protocolsByServiceType.video.includes('agnes'))
  assert.equal(isOfficialProvider('video', 'agnes'), true)
  assert.equal(resolveConfigProtocol('video', 'agnes', null), 'agnes')
  assert.equal(resolveConfigProtocol('video', 'Agnes 中转', '{"protocol":"agnes"}'), 'agnes')
  assert.equal(isSupportedProviderConfig('video', 'Agnes 中转', '{"protocol":"agnes"}'), true)
  assert.equal(isSupportedProviderConfig('video', 'Agnes 中转', '{"protocol":"openai"}'), false)
  assert.equal(resolveVideoAdapterKey('agnes', 'agnes'), 'agnes')
  assert.equal(resolveVideoAdapterKey('Agnes 中转', 'agnes'), 'agnes')
  assert.ok(getVideoAdapter('agnes') instanceof AgnesVideoAdapter)
  assert.ok(getVideoAdapter('Agnes 中转', 'agnes') instanceof AgnesVideoAdapter)
})

test('agnes video request uses text mode with clamped seconds, mapped size and passthrough params', () => {
  const req = adapter.buildGenerateRequest(
    baseCfg('https://apihub.agnes-ai.com', 'agnes-video-2.5'),
    { id: 1, prompt: 'a cat walks', duration: 20, resolution: '1080p', aspectRatio: '9:16', seed: 42 },
  )
  assert.equal(req.url, 'https://apihub.agnes-ai.com/v1/videos')
  assert.equal(req.method, 'POST')
  assert.equal(req.headers.Authorization, 'Bearer test-key')
  assert.deepEqual(req.body, {
    model: 'agnes-video-2.5',
    prompt: 'a cat walks',
    mode: 'text',
    seconds: '12',
    size: '1080P',
    n: 1,
    aspect_ratio: '9:16',
    seed: 42,
  })

  const short = adapter.buildGenerateRequest(
    baseCfg('https://apihub.agnes-ai.com/v1', 'agnes-video-2.5'),
    { id: 2, prompt: 'x', duration: 2, resolution: '480p' },
  )
  assert.equal(short.url, 'https://apihub.agnes-ai.com/v1/videos')
  assert.equal((short.body as any).seconds, '4')
  assert.equal((short.body as any).size, '720P')
  assert.equal('aspect_ratio' in (short.body as any), false)
  assert.equal('seed' in (short.body as any), false)

  const defaultSeconds = adapter.buildGenerateRequest(
    baseCfg('https://apihub.agnes-ai.com', 'agnes-video-2.5'),
    { id: 3, prompt: 'x', duration: null, resolution: '720p' },
  )
  assert.equal((defaultSeconds.body as any).seconds, '5')
  assert.equal((defaultSeconds.body as any).size, '720P')
})

test('agnes video model-specific size rules and unknown model passthrough', () => {
  const flash = adapter.buildGenerateRequest(
    baseCfg('https://apihub.agnes-ai.com', 'agnes-video-2.5-flash'),
    { id: 1, prompt: 'x', duration: 7, resolution: '1080p' },
  )
  assert.equal((flash.body as any).model, 'agnes-video-2.5-flash')
  assert.equal((flash.body as any).size, '720P')

  const preview = adapter.buildGenerateRequest(
    baseCfg('https://apihub.agnes-ai.com', 'agnes-video-3.0-preview'),
    { id: 2, prompt: 'x', duration: 7, resolution: '480p' },
  )
  assert.equal((preview.body as any).size, '1080P')

  const unknown = adapter.buildGenerateRequest(
    baseCfg('https://relay.example', 'my-custom-video-model'),
    { id: 3, prompt: 'x', duration: 7, resolution: '1080p' },
  )
  assert.equal((unknown.body as any).model, 'my-custom-video-model')
  assert.equal((unknown.body as any).size, '1080P')
  assert.equal((unknown.body as any).mode, 'text')
})

test('agnes video derives keyframe mode from first/last frame and reference mode from media arrays', () => {
  const keyframe = adapter.buildGenerateRequest(
    baseCfg('https://apihub.agnes-ai.com', 'agnes-video-2.5'),
    {
      id: 1,
      prompt: 'transition',
      duration: 6,
      resolution: '720p',
      aspectRatio: '16:9',
      firstFrameUrl: 'https://cdn.example/first.png',
      lastFrameUrl: 'https://cdn.example/last.png',
      referenceImageUrls: JSON.stringify(['https://cdn.example/ref.png']),
      referenceAudioUrls: JSON.stringify(['https://cdn.example/voice.mp3']),
    },
  )
  assert.equal((keyframe.body as any).mode, 'keyframe')
  assert.equal((keyframe.body as any).first_frame, 'https://cdn.example/first.png')
  assert.equal((keyframe.body as any).last_frame, 'https://cdn.example/last.png')
  assert.equal('images' in (keyframe.body as any), false)
  assert.equal('audios' in (keyframe.body as any), false)
  assert.equal('videos' in (keyframe.body as any), false)

  const lastOnly = adapter.buildGenerateRequest(
    baseCfg('https://apihub.agnes-ai.com', 'agnes-video-2.5'),
    { id: 2, prompt: 'x', lastFrameUrl: 'https://cdn.example/last.png' },
  )
  assert.equal((lastOnly.body as any).mode, 'keyframe')
  assert.equal((lastOnly.body as any).last_frame, 'https://cdn.example/last.png')
  assert.equal('first_frame' in (lastOnly.body as any), false)

  const reference = adapter.buildGenerateRequest(
    baseCfg('https://apihub.agnes-ai.com', 'agnes-video-2.5'),
    {
      id: 3,
      prompt: 'refs',
      duration: 10,
      resolution: '1080p',
      referenceImageUrls: JSON.stringify(['https://cdn.example/1.png', 'https://cdn.example/2.png']),
      referenceVideoUrls: JSON.stringify(['https://cdn.example/ref.mp4']),
      referenceAudioUrls: JSON.stringify(['https://cdn.example/voice.mp3']),
    },
  )
  assert.equal((reference.body as any).mode, 'reference')
  assert.deepEqual((reference.body as any).images, ['https://cdn.example/1.png', 'https://cdn.example/2.png'])
  assert.deepEqual((reference.body as any).videos, ['https://cdn.example/ref.mp4'])
  assert.deepEqual((reference.body as any).audios, ['https://cdn.example/voice.mp3'])
  assert.equal('first_frame' in (reference.body as any), false)
  assert.equal('last_frame' in (reference.body as any), false)
})

test('agnes video parses creation and polling responses', () => {
  assert.deepEqual(adapter.parseGenerateResponse({ video_id: 'vid_123', id: 'x', task_id: 'y' }), {
    isAsync: true,
    taskId: 'vid_123',
  })
  assert.deepEqual(adapter.parseGenerateResponse({ id: 'vid_456' }), { isAsync: true, taskId: 'vid_456' })
  assert.deepEqual(adapter.parseGenerateResponse({ task_id: 'vid_789' }), { isAsync: true, taskId: 'vid_789' })
  assert.deepEqual(adapter.parseGenerateResponse({ url: 'https://cdn.example/out.mp4', seconds: '5' }), {
    isAsync: false,
    videoUrl: 'https://cdn.example/out.mp4',
    duration: 5,
  })
  assert.throws(() => adapter.parseGenerateResponse({}), /video_id/)

  assert.deepEqual(adapter.parsePollResponse({ status: 'queued', progress: 0 }), { status: 'pending' })
  assert.deepEqual(adapter.parsePollResponse({ status: 'in_progress', progress: 40 }), { status: 'processing' })
  assert.deepEqual(
    adapter.parsePollResponse({ status: 'completed', progress: 100, url: 'https://cdn.example/out.mp4', seconds: '8', size: '720P' }),
    { status: 'completed', videoUrl: 'https://cdn.example/out.mp4', duration: 8 },
  )
  assert.deepEqual(adapter.parsePollResponse({ status: 'completed' }), {
    status: 'failed',
    error: 'Agnes 视频任务已完成但响应中缺少 url',
  })
  assert.deepEqual(adapter.parsePollResponse({ status: 'failed', error: 'content moderation' }), {
    status: 'failed',
    error: 'content moderation',
  })
  assert.deepEqual(adapter.parsePollResponse({ status: 'failed', error: { code: 'E_BAD', message: 'bad input' } }), {
    status: 'failed',
    error: '[E_BAD] bad input',
  })
  assert.equal(adapter.extractVideoUrl({ url: 'https://cdn.example/out.mp4' }), 'https://cdn.example/out.mp4')
})

test('agnes video poll request always targets origin /agnesapi without /v1 prefix', () => {
  const fromRoot = adapter.buildPollRequest(
    baseCfg('https://apihub.agnes-ai.com', 'agnes-video-2.5'),
    'vid_abc',
  )
  assert.equal(fromRoot.url, 'https://apihub.agnes-ai.com/agnesapi?video_id=vid_abc&model_name=agnes-video-2.5')
  assert.equal(fromRoot.method, 'GET')
  assert.equal(fromRoot.headers.Authorization, 'Bearer test-key')

  const fromV1 = adapter.buildPollRequest(
    baseCfg('https://apihub.agnes-ai.com/v1', 'agnes-video-2.5-flash'),
    'vid_abc',
  )
  assert.equal(fromV1.url, 'https://apihub.agnes-ai.com/agnesapi?video_id=vid_abc&model_name=agnes-video-2.5-flash')

  const fromTrailingSlash = adapter.buildPollRequest(
    baseCfg('https://apihub.agnes-ai.com/v1/', 'agnes-video-3.0-preview', { extraHeaders: { 'X-Relay': 'yes' } }),
    'vid_abc',
  )
  assert.equal(fromTrailingSlash.url, 'https://apihub.agnes-ai.com/agnesapi?video_id=vid_abc&model_name=agnes-video-3.0-preview')
  assert.equal(fromTrailingSlash.headers['X-Relay'], 'yes')

  const withPathPrefix = adapter.buildPollRequest(
    baseCfg('http://127.0.0.1:5901/video-base', 'custom-model'),
    'vid_mock',
  )
  assert.equal(withPathPrefix.url, 'http://127.0.0.1:5901/agnesapi?video_id=vid_mock&model_name=custom-model')
})

test('validateVideoRequest skips local capability checks for agnes protocol', () => {
  const manyImages = Array.from({ length: 12 }, (_, i) => `https://cdn.example/${i}.png`)
  const body = {
    prompt: '',
    official_media: [],
    reference_image_urls: manyImages,
    reference_video_urls: ['https://cdn.example/1.mp4'],
    reference_audio_urls: ['https://cdn.example/1.mp3'],
    first_frame_url: 'https://cdn.example/first.png',
    last_frame_url: 'https://cdn.example/last.png',
  }
  assert.equal(validateVideoRequest(body, 'agnes', 'agnes', 'agnes-video-2.5'), null)
  assert.equal(validateVideoRequest(body, 'Agnes 中转', 'agnes', 'unknown-model'), null)
  // 其他协议的本地约束保持不变
  assert.match(
    validateVideoRequest(body, 'volcengine', 'volcengine', 'doubao-seedance-2-0-mini-260615') || '',
    /参考素材超限/,
  )
})

test('agnes video wiring: probe, registry and poll model follow the task model', () => {
  const root = new URL('..', import.meta.url)
  const read = (path: string) => readFileSync(new URL(path, root), 'utf8')
  const aiConfigRoute = read('src/routes/aiConfigs.ts')
  const registry = read('src/services/adapters/registry.ts')
  const generation = read('src/services/generation.ts')

  assert.match(aiConfigRoute, /p === 'agnes'/)
  assert.match(aiConfigRoute, /if \(p === 'agnes'\)[\s\S]*joinProviderUrl\(baseUrl, '\/v1', '\/models'\)[\s\S]*bearerHeaders\(apiKey\)/)
  assert.match(registry, /AgnesVideoAdapter/)
  assert.match(registry, /agnes: new AgnesVideoAdapter\(\)/)
  assert.match(generation, /const adapterConfig: AIConfig = record\.model \? \{ \.\.\.config, model: record\.model \} : config/)
  assert.match(generation, /adapter\.buildPollRequest\(adapterConfig, taskId\)/)
})
