import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { protocolsForType, protocolLabel, buildPresetPrefill } from '../app/utils/ai-config-defaults.js'

const settingsPage = readFileSync(new URL('../app/pages/settings.vue', import.meta.url), 'utf8')
const episodePage = readFileSync(new URL('../app/views/drama/episode.vue', import.meta.url), 'utf8')

function evalObjectLiteral(source, marker) {
  const start = source.indexOf(marker)
  assert.notEqual(start, -1, `missing marker: ${marker}`)
  const openBrace = source.indexOf('{', start)
  let depth = 0
  for (let i = openBrace; i < source.length; i++) {
    const ch = source[i]
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return new Function(`return (${source.slice(openBrace, i + 1)})`)()
    }
  }
  throw new Error(`unterminated block for ${marker}`)
}

test('Agnes video protocol option and preset defaults are exposed', () => {
  const videoProtocols = protocolsForType('video')
  assert.ok(videoProtocols.some(p => p.id === 'agnes'))
  assert.equal(protocolLabel('video', 'agnes'), 'Agnes 视频（OpenAI Videos）')

  const presets = evalObjectLiteral(settingsPage, 'const providerPresets = {')
  assert.deepEqual(presets.video.agnes.models, ['agnes-video-2.5-flash', 'agnes-video-2.5', 'agnes-video-3.0-preview'])
  assert.equal(presets.video.agnes.baseUrl, 'https://apihub.agnes-ai.com')

  const custom = buildPresetPrefill('video', { mode: 'custom', provider: 'Agnes', protocol: 'agnes' }, presets)
  assert.equal(custom.base_url, 'https://apihub.agnes-ai.com')
  assert.deepEqual(custom.models, ['agnes-video-2.5-flash', 'agnes-video-2.5', 'agnes-video-3.0-preview'])
})

test('episode workbench resolution tiers follow Agnes model capabilities and relax unknown models', () => {
  const tiers = evalObjectLiteral(episodePage, 'const RESOLUTION_TIERS = {')
  const display = evalObjectLiteral(episodePage, 'const RESOLUTION_DISPLAY = {')

  assert.deepEqual(tiers['agnes-25'], ['720p', '1080p'])
  assert.deepEqual(tiers['agnes-flash'], ['720p'])
  assert.deepEqual(tiers['agnes-30'], ['1080p'])
  assert.deepEqual(tiers['agnes-unknown'], ['480p', '720p', '1080p'])
  assert.equal(display['agnes-flash']['1080p'], '720P')
  assert.equal(display['agnes-30']['720p'], '1080P')
  assert.equal(display['agnes-25']['1080p'], '1080P')
  assert.equal(display['agnes-unknown']['480p'], '720P')

  assert.match(episodePage, /activeModel\.startsWith\('agnes-video-3\.0'\)[\s\S]*return 'agnes-30'/)
  assert.match(episodePage, /activeModel\.startsWith\('agnes-video-2\.5-flash'\)[\s\S]*return 'agnes-flash'/)
  assert.match(episodePage, /activeModel\.startsWith\('agnes-video-2\.5'\)[\s\S]*return 'agnes-25'/)
  assert.match(episodePage, /return 'agnes-unknown'/)
})

test('episode duration limits follow Agnes 4-12s range while unknown models stay relaxed', () => {
  assert.match(episodePage, /const isAgnesVideoModel = computed\(\(\) => \{[\s\S]*protocol === 'agnes'[\s\S]*\^agnes-video-/)
  assert.match(episodePage, /if \(isAgnesVideoModel\.value\) return 12/)
  assert.match(episodePage, /const minVideoDuration = computed\(\(\) => isAgnesVideoModel\.value \? 4 : 2\)/)
  assert.match(episodePage, /const durationUnitLabel = computed\(\(\) => isAgnesVideoModel\.value[\s\S]*durationUnitAgnes/)
  assert.match(episodePage, /:min="minVideoDuration"/)
  assert.match(episodePage, /:max="maxVideoDuration"/)
  assert.match(episodePage, /const min = minVideoDuration\.value/)
  assert.match(episodePage, /\{\{ durationUnitLabel \}\}/)
  // 未知模型仍放宽到 60s
  assert.match(episodePage, /return 60/)
})

test('all locales define the Agnes duration range label', () => {
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const parsed = JSON.parse(readFileSync(new URL(`../app/locales/${lang}.json`, import.meta.url), 'utf8'))
    assert.ok(parsed?.episode?.inspector?.durationUnitAgnes, `${lang}.json should define episode.inspector.durationUnitAgnes`)
    assert.match(parsed.episode.inspector.durationUnitAgnes, /4-12/)
  }
})
