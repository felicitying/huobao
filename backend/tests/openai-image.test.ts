import { test } from 'node:test'
import assert from 'node:assert/strict'
import { OpenAIImageAdapter } from '../src/services/adapters/openai-image.js'

const adapter = new OpenAIImageAdapter()

const baseCfg = (baseUrl: string, model: string, extra: Record<string, any> = {}) => ({
  id: 1,
  provider: 'openai',
  baseUrl,
  apiKey: 'test-key',
  model,
  ...extra,
})

test('Agnes sync response with task_id and data[0].url is treated as synchronous', () => {
  const result = {
    data: [{ url: 'https://platform-outputs.agnes-ai.space/images/t2i/task_xxx/output_xxx.png', revised_prompt: 'cat' }],
    created: 1700000000,
    task_id: 'task_xxx',
  }
  assert.deepEqual(adapter.parseGenerateResponse(result), {
    isAsync: false,
    imageUrl: 'https://platform-outputs.agnes-ai.space/images/t2i/task_xxx/output_xxx.png',
  })
  assert.equal(
    adapter.extractImageUrl(result),
    'https://platform-outputs.agnes-ai.space/images/t2i/task_xxx/output_xxx.png',
  )
})

test('sync b64_json response wins over task_id while OpenAI async-only responses still poll', () => {
  const b64Result = { data: [{ b64_json: 'AAAA' }], task_id: 'task_b64' }
  assert.deepEqual(adapter.parseGenerateResponse(b64Result), { isAsync: false, imageUrl: undefined })
  assert.deepEqual(adapter.extractImageBase64(b64Result), { data: 'AAAA', mimeType: 'image/png' })

  // 无内联结果时保持 OpenAI 异步任务模式
  assert.deepEqual(adapter.parseGenerateResponse({ task_id: 'task_async' }), { isAsync: true, taskId: 'task_async' })
  assert.deepEqual(adapter.parseGenerateResponse({ id: 'task_id_only' }), { isAsync: true, taskId: 'task_id_only' })
  assert.throws(() => adapter.parseGenerateResponse({}), /No image URL in response/)

  const pollReq = adapter.buildPollRequest(baseCfg('https://api.openai.com', 'gpt-image-2'), 'task_async')
  assert.equal(pollReq.url, 'https://api.openai.com/v1/images/task/task_async')
  assert.equal(pollReq.method, 'GET')
  assert.equal(pollReq.headers.Authorization, 'Bearer test-key')

  assert.deepEqual(
    adapter.parsePollResponse({ status: 'completed', image_url: 'https://cdn.example/out.png' }),
    { status: 'completed', imageUrl: 'https://cdn.example/out.png' },
  )
  assert.deepEqual(adapter.parsePollResponse({ status: 'failed', error: { message: 'boom' } }), {
    status: 'failed',
    error: 'boom',
  })
})

test('Agnes reference images use JSON generations with extra_body.image instead of multipart edits', () => {
  const refs = ['data:image/png;base64,AAAA', 'https://cdn.example/ref.png']
  const req = adapter.buildGenerateRequest(
    baseCfg('https://apihub.agnes-ai.com', 'agnes-image-2.1-flash', { provider: 'agnes' }),
    {
      id: 1,
      model: 'agnes-image-2.1-flash',
      prompt: 'merge these images',
      size: '1024x1024',
      referenceImages: JSON.stringify(refs),
    },
  )
  assert.equal(req.url, 'https://apihub.agnes-ai.com/v1/images/generations')
  assert.equal(req.method, 'POST')
  assert.equal(req.headers['Content-Type'], 'application/json')
  assert.equal(req.headers.Authorization, 'Bearer test-key')
  assert.equal(req.body instanceof FormData, false)
  assert.deepEqual(req.body, {
    model: 'agnes-image-2.1-flash',
    prompt: 'merge these images',
    size: '1024x1024',
    n: 1,
    extra_body: {
      image: refs,
      response_format: 'url',
    },
  })

  // base_url 已带 /v1 时也能正确拼接
  const withV1 = adapter.buildGenerateRequest(
    baseCfg('https://apihub.agnes-ai.com/v1', 'agnes-image-2.5-flash'),
    {
      id: 2,
      model: 'agnes-image-2.5-flash',
      prompt: 'x',
      size: '1024x1024',
      referenceImages: JSON.stringify(['data:image/jpeg;base64,BBBB']),
    },
  )
  assert.equal(withV1.url, 'https://apihub.agnes-ai.com/v1/images/generations')
  assert.deepEqual((withV1.body as any).extra_body.image, ['data:image/jpeg;base64,BBBB'])
})

test('Agnes reference route triggers by agnes-image-* model or agnes-ai.com host without extra config', () => {
  const byModel = adapter.buildGenerateRequest(
    baseCfg('https://relay.example', 'agnes-image-2.0-flash'),
    {
      id: 1,
      model: 'agnes-image-2.0-flash',
      prompt: 'x',
      referenceImages: JSON.stringify(['data:image/png;base64,AAAA']),
    },
  )
  assert.equal(byModel.url, 'https://relay.example/v1/images/generations')
  assert.equal(byModel.body instanceof FormData, false)
  assert.deepEqual((byModel.body as any).extra_body.image, ['data:image/png;base64,AAAA'])

  const byHost = adapter.buildGenerateRequest(
    baseCfg('https://apihub.agnes-ai.com', 'custom-image-model'),
    {
      id: 2,
      model: 'custom-image-model',
      prompt: 'x',
      referenceImages: JSON.stringify(['https://cdn.example/ref.png']),
    },
  )
  assert.equal(byHost.url, 'https://apihub.agnes-ai.com/v1/images/generations')
  assert.equal(byHost.body instanceof FormData, false)
  assert.deepEqual((byHost.body as any).extra_body.image, ['https://cdn.example/ref.png'])
})

test('Agnes plain text-to-image keeps the existing JSON generations shape', () => {
  const req = adapter.buildGenerateRequest(
    baseCfg('https://apihub.agnes-ai.com', 'agnes-image-2.1-flash', { provider: 'agnes' }),
    { id: 1, model: 'agnes-image-2.1-flash', prompt: 'a cat', size: '1024x1024' },
  )
  assert.equal(req.url, 'https://apihub.agnes-ai.com/v1/images/generations')
  assert.equal(req.headers['Content-Type'], 'application/json')
  assert.deepEqual(req.body, {
    model: 'agnes-image-2.1-flash',
    prompt: 'a cat',
    size: '1024x1024',
    n: 1,
    response_format: 'url',
  })
})

test('non-Agnes reference images keep the gpt-image multipart edits path', () => {
  const req = adapter.buildGenerateRequest(
    baseCfg('https://api.openai.com', 'gpt-image-2.5-flare'),
    {
      id: 1,
      model: 'gpt-image-2.5-flare',
      prompt: 'edit this',
      size: '1024x1024',
      referenceImages: JSON.stringify(['data:image/png;base64,AAAA']),
    },
  )
  assert.equal(req.url, 'https://api.openai.com/v1/images/edits')
  assert.equal(req.method, 'POST')
  assert.equal(req.headers.Authorization, 'Bearer test-key')
  assert.equal(req.headers['Content-Type'], undefined)
  assert.ok(req.body instanceof FormData)
  const form = req.body as FormData
  assert.equal(form.get('model'), 'gpt-image-2.5-flare')
  assert.equal(form.get('prompt'), 'edit this')
  assert.equal(form.get('size'), '1024x1024')
  assert.equal(form.get('n'), '1')
  assert.ok(form.get('image[]'))
  assert.equal('extra_body' in (req.body as any), false)
})
