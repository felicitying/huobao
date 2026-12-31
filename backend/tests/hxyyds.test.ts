import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveConfigProtocol,
  isSupportedProviderConfig,
  protocolsByServiceType,
  isOfficialProvider,
} from '../src/services/ai.js'
import {
  getImageAdapter,
  getVideoAdapter,
  resolveImageAdapterKey,
  resolveVideoAdapterKey,
} from '../src/services/adapters/registry.js'
import {
  HxyydsImageAdapter,
  HxyydsVideoAdapter,
  buildHxyUrl,
  normalizeHxyAspect,
  unwrapHxyEnvelope,
} from '../src/services/adapters/hxyyds.js'
import { validateVideoRequest } from '../src/routes/tasks.js'

const baseCfg = (extra: Record<string, any> = {}) => ({
  id: 1,
  provider: 'hxyyds',
  protocol: 'hxyyds',
  baseUrl: 'https://hxyyds.com',
  apiKey: 'test-key',
  model: '千问 3.0 Pro',
  ...extra,
})

const imageAdapter = new HxyydsImageAdapter()
const videoAdapter = new HxyydsVideoAdapter()

async function withMockFetch<T>(handler: (url: string, init?: RequestInit) => Response | Promise<Response>, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : String(input?.url ?? input)
    return handler(url, init)
  }) as typeof fetch
  try {
    return await run()
  } finally {
    globalThis.fetch = original
  }
}

const jsonResponse = (body: any, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
})

test('hxyyds protocol is registered for image/video built-in and custom providers', () => {
  assert.ok(protocolsByServiceType.image.includes('hxyyds'))
  assert.ok(protocolsByServiceType.video.includes('hxyyds'))
  assert.equal(protocolsByServiceType.text.includes('hxyyds'), false)
  assert.equal(isOfficialProvider('image', 'hxyyds'), true)
  assert.equal(isOfficialProvider('video', 'hxyyds'), true)
  assert.equal(resolveConfigProtocol('image', 'hxyyds', null), 'hxyyds')
  assert.equal(resolveConfigProtocol('video', 'hxyyds', null), 'hxyyds')
  assert.equal(resolveConfigProtocol('image', '我的聚合站', '{"protocol":"hxyyds"}'), 'hxyyds')
  assert.equal(isSupportedProviderConfig('video', '我的聚合站', '{"protocol":"hxyyds"}'), true)
  assert.equal(isSupportedProviderConfig('video', '我的聚合站', '{"protocol":"openai"}'), false)
  assert.equal(resolveImageAdapterKey('hxyyds', 'hxyyds'), 'hxyyds')
  assert.equal(resolveVideoAdapterKey('我的聚合站', 'hxyyds'), 'hxyyds')
  assert.ok(getImageAdapter('hxyyds') instanceof HxyydsImageAdapter)
  assert.ok(getVideoAdapter('hxyyds') instanceof HxyydsVideoAdapter)
  assert.ok(getVideoAdapter('我的聚合站', 'hxyyds') instanceof HxyydsVideoAdapter)
})

test('hxyyds video requests skip local capability whitelist', () => {
  const emptyBody = {
    prompt: '',
    reference_image_urls: [],
    reference_video_urls: [],
    reference_audio_urls: [],
    official_media: [],
  }
  assert.equal(validateVideoRequest(emptyBody, 'hxyyds', 'hxyyds', '任意模型'), null)
})

test('hxyyds URLs and aspect ratios are normalized', () => {
  assert.equal(buildHxyUrl('https://hxyyds.com', '/images/generations'), 'https://hxyyds.com/api/v1/images/generations')
  assert.equal(buildHxyUrl('https://hxyyds.com/', '/tasks/abc'), 'https://hxyyds.com/api/v1/tasks/abc')
  assert.equal(buildHxyUrl('https://hxyyds.com/api', '/files'), 'https://hxyyds.com/api/v1/files')
  assert.equal(buildHxyUrl('https://hxyyds.com/api/v1', '/models'), 'https://hxyyds.com/api/v1/models')
  assert.equal(normalizeHxyAspect('1920x1080'), '16:9')
  assert.equal(normalizeHxyAspect('1024*1024'), '1:1')
  assert.equal(normalizeHxyAspect('1080×1920'), '9:16')
  assert.equal(normalizeHxyAspect('3:4'), '3:4')
  assert.equal(normalizeHxyAspect(''), undefined)
})

test('hxyyds image adapter builds request with ratio, public reference and extra body', async () => {
  const req = await imageAdapter.buildGenerateRequest(baseCfg(), {
    id: 1,
    model: '千问 3.0 Pro',
    prompt: '一只猫',
    size: '1920x1080',
    referenceImages: JSON.stringify(['https://cdn.example/a.png']),
  })
  assert.equal(req.url, 'https://hxyyds.com/api/v1/images/generations')
  assert.equal(req.method, 'POST')
  assert.equal(req.headers.Authorization, 'Bearer test-key')
  assert.equal(req.headers['Content-Type'], 'application/json')
  assert.deepEqual(req.body, {
    model: '千问 3.0 Pro',
    prompt: '一只猫',
    count: 1,
    size: '16:9',
    reference_image: 'https://cdn.example/a.png',
  })

  const extra = await imageAdapter.buildGenerateRequest(baseCfg({
    extraBody: { resolution: '2K' },
    extraHeaders: { 'X-Trace': '1' },
  }), {
    id: 2,
    model: '千问 3.0 Pro',
    prompt: 'x',
    size: '1024x1024',
    referenceImages: JSON.stringify(['https://cdn.example/a.png', 'https://cdn.example/b.png']),
  })
  assert.equal(extra.headers['X-Trace'], '1')
  assert.equal((extra.body as any).resolution, '2K')
  assert.equal((extra.body as any).size, '1:1')
  assert.deepEqual((extra.body as any).reference_images, ['https://cdn.example/a.png', 'https://cdn.example/b.png'])
  assert.equal('reference_image' in (extra.body as any), false)
})

test('hxyyds image adapter uploads data URL reference to /api/v1/files', async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  await withMockFetch(async (url, init) => {
    calls.push({ url, init })
    return jsonResponse({
      code: 200,
      message: '上传成功',
      data: { url: 'https://hxyyds.com/uploads/images/reference/ref.png' },
      success: true,
    })
  }, async () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII='
    const req = await imageAdapter.buildGenerateRequest(baseCfg(), {
      id: 1,
      prompt: 'cat',
      size: '1024x1024',
      referenceImages: JSON.stringify([png]),
    })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, 'https://hxyyds.com/api/v1/files')
    assert.equal(calls[0].init?.method, 'POST')
    assert.equal((calls[0].init?.headers as any).Authorization, 'Bearer test-key')
    assert.ok(calls[0].init?.body instanceof FormData)
    assert.equal((req.body as any).reference_image, 'https://hxyyds.com/uploads/images/reference/ref.png')
  })
})

test('hxyyds video adapter fetches model catalog and clamps resolution/seconds/aspect', async () => {
  const catalog = {
    code: 200,
    message: 'ok',
    data: [
      {
        model_id: 1,
        model: '测试视频模型无帧',
        resolution: ['480P', '720P'],
        seconds: [4, 5, 10],
        size: ['16:9', '9:16'],
        support_frame_start_end: null,
        support_reference_image: true,
        support_reference_audio: true,
        support_reference_video: true,
      },
      {
        model_id: 2,
        model: '测试视频模型有帧',
        resolution: ['720P', '1080P'],
        seconds: [5],
        size: ['16:9'],
        support_frame_start_end: true,
      },
    ],
  }
  const calls: string[] = []
  await withMockFetch(async (url) => {
    calls.push(url)
    if (url.endsWith('/api/v1/models')) return jsonResponse(catalog)
    return jsonResponse({ code: 404, message: 'unexpected' }, 404)
  }, async () => {
    const noFrames = await videoAdapter.buildGenerateRequest(baseCfg({ baseUrl: 'https://hxy.test/a' }), {
      id: 1,
      model: '测试视频模型无帧',
      prompt: 'a cat runs',
      resolution: '1080p',
      duration: 20,
      aspectRatio: '1920x1080',
      firstFrameUrl: 'https://cdn.example/first.png',
      lastFrameUrl: 'https://cdn.example/last.png',
      referenceImageUrls: JSON.stringify(['https://cdn.example/ref.png']),
      referenceVideoUrls: JSON.stringify(['https://cdn.example/ref.mp4']),
      referenceAudioUrls: JSON.stringify(['https://cdn.example/voice.mp3']),
    })
    assert.equal(calls[0], 'https://hxy.test/a/api/v1/models')
    assert.equal(noFrames.url, 'https://hxy.test/a/api/v1/video/generations')
    assert.deepEqual(noFrames.body, {
      model: '测试视频模型无帧',
      prompt: 'a cat runs',
      count: 1,
      resolution: '720P',
      seconds: 10,
      size: '16:9',
      reference_images: ['https://cdn.example/ref.png', 'https://cdn.example/first.png', 'https://cdn.example/last.png'],
      reference_video: 'https://cdn.example/ref.mp4',
      reference_audio: 'https://cdn.example/voice.mp3',
    })

    const withFrames = await videoAdapter.buildGenerateRequest(baseCfg({ baseUrl: 'https://hxy.test/a' }), {
      id: 2,
      model: '测试视频模型有帧',
      prompt: 'transition',
      resolution: '720p',
      duration: 2,
      aspectRatio: '16:9',
      firstFrameUrl: 'https://cdn.example/first.png',
      lastFrameUrl: 'https://cdn.example/last.png',
    })
    assert.equal((withFrames.body as any).resolution, '720P')
    assert.equal((withFrames.body as any).seconds, 5)
    assert.equal((withFrames.body as any).frame_start, 'https://cdn.example/first.png')
    assert.equal((withFrames.body as any).frame_end, 'https://cdn.example/last.png')
    assert.equal('reference_images' in (withFrames.body as any), false)
  })
})

test('hxyyds envelope parsing and polling status mapping', () => {
  assert.deepEqual(unwrapHxyEnvelope({ code: 200, data: { ok: 1 } }), { ok: 1 })
  assert.throws(() => unwrapHxyEnvelope({ code: 400, message: '缺少 prompt', data: null }), /hxyyds API 错误 \(400\): 缺少 prompt/)

  assert.deepEqual(imageAdapter.parseGenerateResponse({
    code: 200,
    data: { task_id: 'T-1', status: 0, status_name: '等待处理' },
  }), { isAsync: true, taskId: 'T-1' })
  assert.deepEqual(imageAdapter.parseGenerateResponse({
    code: 200,
    data: { status: 1, result: 'https://cdn.example/out.png' },
  }), { isAsync: false, imageUrl: 'https://cdn.example/out.png' })
  assert.throws(() => imageAdapter.parseGenerateResponse({ code: 200, data: {} }), /未返回 task_id/)
  assert.throws(() => imageAdapter.parseGenerateResponse({ code: 401, message: '无效 Key', data: null }), /无效 Key/)

  assert.deepEqual(imageAdapter.parsePollResponse({ code: 200, data: { status: 0 } }), { status: 'pending' })
  assert.deepEqual(imageAdapter.parsePollResponse({ code: 200, data: { status: 3 } }), { status: 'processing' })
  assert.deepEqual(imageAdapter.parsePollResponse({ code: 200, data: { status: 4 } }), { status: 'processing' })
  assert.deepEqual(imageAdapter.parsePollResponse({ code: 200, data: { status: 6 } }), { status: 'processing' })
  assert.deepEqual(imageAdapter.parsePollResponse({
    code: 200,
    data: { status: 1, result: 'https://cdn.example/a.png|https://cdn.example/b.png' },
  }), { status: 'completed', imageUrl: 'https://cdn.example/a.png' })
  assert.deepEqual(imageAdapter.parsePollResponse({
    code: 200,
    data: { status: 2, error: '内容违规' },
  }), { status: 'failed', error: '内容违规' })

  const pollReq = imageAdapter.buildPollRequest(baseCfg(), 'T/1 2')
  assert.equal(pollReq.url, 'https://hxyyds.com/api/v1/tasks/T%2F1%202')
  assert.equal(pollReq.method, 'GET')
  assert.equal(pollReq.headers.Authorization, 'Bearer test-key')

  assert.deepEqual(videoAdapter.parseGenerateResponse({
    code: 200,
    data: { task_id: 'V-1', status: 0 },
  }), { isAsync: true, taskId: 'V-1' })
  assert.deepEqual(videoAdapter.parsePollResponse({
    code: 200,
    data: { status: 6 },
  }), { status: 'processing', stage: 'transferring' })
  assert.deepEqual(videoAdapter.parsePollResponse({
    code: 200,
    data: { status: 1, video_url: 'https://cdn.example/out.mp4', duration: 5 },
  }), { status: 'completed', videoUrl: 'https://cdn.example/out.mp4', duration: 5 })
  assert.deepEqual(videoAdapter.parsePollResponse({
    code: 200,
    data: { status: 2, message: '生成失败' },
  }), { status: 'failed', error: '生成失败' })
})

test('hxyyds poll parses real success payload with JSON-string array result', () => {
  const outputUrl = 'https://filer2.fdai.xyz/temp_1_del/20261231_144902_1798699741627657720_1798699740_bb6b59c598b43a4207d886a6.png'
  // 真实 GET /api/v1/tasks/T17986996933677B44 响应结构（脱敏，无密钥字段）
  const realSuccess = {
    code: 200,
    message: '操作成功',
    data: {
      task_id: 'T17986996933677B44',
      status: 1,
      status_name: '成功',
      model_id: 88,
      model: 'GPT image 2.6 1K',
      points_cost: 1,
      is_draft: false,
      result: '["https://filer2.fdai.xyz/temp_1_del/20261231_144902_1798699741627657720_1798699740_bb6b59c598b43a4207d886a6.png"]',
      create_time: '2026-12-31 14:48:13',
    },
    timestamp: 1798700190707,
    success: true,
  }
  assert.deepEqual(imageAdapter.parsePollResponse(realSuccess), { status: 'completed', imageUrl: outputUrl })
  assert.equal(imageAdapter.extractImageUrl(realSuccess), outputUrl)
  assert.deepEqual(imageAdapter.parseGenerateResponse({
    code: 200,
    message: '操作成功',
    data: { status: 1, result: `["${outputUrl}"]` },
  }), { isAsync: false, imageUrl: outputUrl })
  // 多图 JSON 数组只取第一张；数组元素为对象时取其中的 url
  assert.deepEqual(imageAdapter.parsePollResponse({
    code: 200,
    data: { status: 1, result: '["https://cdn.example/first.png","https://cdn.example/second.png"]' },
  }), { status: 'completed', imageUrl: 'https://cdn.example/first.png' })
})

test('hxyyds poll extracts media URLs from nested payloads and status variants', () => {
  const imageCases: Array<{ data: any; url: string }> = [
    { data: { status: 'success', result: { images: [{ url: 'https://cdn.example/1.png' }] } }, url: 'https://cdn.example/1.png' },
    { data: { status: 'COMPLETED', data: [{ url: 'https://cdn.example/2.png' }] }, url: 'https://cdn.example/2.png' },
    { data: { status: 1, images: ['https://cdn.example/3.png'] }, url: 'https://cdn.example/3.png' },
    { data: { status: 1, urls: 'https://cdn.example/4.png|https://cdn.example/5.png' }, url: 'https://cdn.example/4.png' },
    { data: { status: 1, result: { url: 'https://cdn.example/6.png' } }, url: 'https://cdn.example/6.png' },
    { data: { status: 1, output: { images: [{ image_url: 'https://cdn.example/7.png' }] } }, url: 'https://cdn.example/7.png' },
    { data: { status: 'succeeded', result: '["https://cdn.example/8.png"]' }, url: 'https://cdn.example/8.png' },
    { data: { status: 1, result: 'data:image/png;base64,AAAA' }, url: 'data:image/png;base64,AAAA' },
    // status 缺失但已带结果地址时按完成处理
    { data: { result: '["https://cdn.example/9.png"]' }, url: 'https://cdn.example/9.png' },
    // status 缺失时以 status_name 兜底
    { data: { status_name: '成功', result: '["https://cdn.example/10.png"]' }, url: 'https://cdn.example/10.png' },
  ]
  for (const item of imageCases) {
    assert.deepEqual(imageAdapter.parsePollResponse({ code: 200, data: item.data }), { status: 'completed', imageUrl: item.url })
  }

  // 状态值兼容字符串/中文/数字写法
  for (const status of [0, '0', 'pending', 'queued', 'waiting', '等待处理']) {
    assert.deepEqual(imageAdapter.parsePollResponse({ code: 200, data: { status } }), { status: 'pending' })
  }
  for (const status of [3, 4, 6, '3', 'processing', 'running', '处理中']) {
    assert.deepEqual(imageAdapter.parsePollResponse({ code: 200, data: { status } }), { status: 'processing' })
  }
  for (const status of [1, '1', 'success', 'SUCCEEDED', 'completed', 'done', '成功']) {
    assert.deepEqual(imageAdapter.parsePollResponse({ code: 200, data: { status } }), { status: 'failed', error: 'hxyyds 任务已完成但未返回图片地址' })
  }
  for (const status of [2, '2', 'failed', 'fail', 'error', '失败']) {
    assert.deepEqual(imageAdapter.parsePollResponse({ code: 200, data: { status } }), { status: 'failed', error: 'hxyyds 任务生成失败' })
  }
})

test('hxyyds poll keeps upstream failure reasons and shares parsing with video', () => {
  assert.deepEqual(imageAdapter.parsePollResponse({
    code: 200,
    data: { status: 2, error_message: '内容违规' },
  }), { status: 'failed', error: '内容违规' })
  assert.deepEqual(imageAdapter.parsePollResponse({
    code: 200,
    data: { status: 'failed', fail_reason: '余额不足' },
  }), { status: 'failed', error: '余额不足' })
  assert.deepEqual(imageAdapter.parsePollResponse({
    code: 200,
    data: { status: 2, error: { message: '审核未通过' } },
  }), { status: 'failed', error: '审核未通过' })
  // 外层 envelope 的「操作成功」不应被当成失败原因
  assert.deepEqual(imageAdapter.parsePollResponse({
    code: 200,
    message: '操作成功',
    data: { status: 2 },
  }), { status: 'failed', error: 'hxyyds 任务生成失败' })

  assert.deepEqual(videoAdapter.parsePollResponse({
    code: 200,
    data: { status: 1, result: '["https://cdn.example/out.mp4"]', duration: 5 },
  }), { status: 'completed', videoUrl: 'https://cdn.example/out.mp4', duration: 5 })
  assert.equal(videoAdapter.extractVideoUrl({
    code: 200,
    data: { status: 1, result: '["https://cdn.example/out.mp4"]' },
  }), 'https://cdn.example/out.mp4')
  assert.deepEqual(videoAdapter.parseGenerateResponse({
    code: 200,
    data: { status: 1, result: '["https://cdn.example/out.mp4"]', duration: 5 },
  }), { isAsync: false, videoUrl: 'https://cdn.example/out.mp4', duration: 5 })
  assert.deepEqual(videoAdapter.parsePollResponse({
    code: 200,
    data: { status: 'failed', error_message: '超时' },
  }), { status: 'failed', error: '超时' })
  assert.deepEqual(videoAdapter.parsePollResponse({
    code: 200,
    data: { status: 'transferring' },
  }), { status: 'processing', stage: 'transferring' })
  assert.deepEqual(videoAdapter.parsePollResponse({
    code: 200,
    data: { status: 1, result: '[]' },
  }), { status: 'failed', error: 'hxyyds 任务已完成但未返回视频地址' })
})
