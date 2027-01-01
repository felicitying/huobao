import { test } from 'node:test'
import assert from 'node:assert/strict'
import { GeminiImageAdapter } from '../src/services/adapters/gemini-image.js'
import { VolcEngineImageAdapter } from '../src/services/adapters/volcengine-image.js'

const config = {
  id: 1, provider: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com',
  apiKey: 'test', model: 'gemini-3-pro-image'
}
const subject = 'data:image/png;base64,YQ=='
const cover = 'data:image/png;base64,Yg=='
const record = { id: 1, prompt: 'style', referenceImages: JSON.stringify([subject, cover]) }

test('Gemini sends the subject first, style reference last and retains text-only routing', () => {
  const adapter = new GeminiImageAdapter()
  const request = adapter.buildGenerateRequest(config, record)
  assert.match(request.url, /:generateContent/)
  assert.deepEqual(request.body.contents[0].parts, [
    { inline_data: { mime_type: 'image/png', data: 'YQ==' } },
    { inline_data: { mime_type: 'image/png', data: 'Yg==' } },
    { text: 'style' },
  ])
  assert.match(adapter.buildGenerateRequest(config, { id: 1, prompt: 'style' }).url, /interactions/)
})

test('Seedream retains reference order', () => {
  const request = new VolcEngineImageAdapter().buildGenerateRequest(
    { ...config, provider: 'volcengine', model: 'doubao-seedream-4-5', baseUrl: 'https://example.invalid' }, record)
  assert.deepEqual(request.body.image, [subject, cover])
})
