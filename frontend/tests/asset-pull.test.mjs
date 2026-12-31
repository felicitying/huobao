import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (relPath) => readFileSync(new URL(relPath, import.meta.url), 'utf8')
const episode = read('../app/views/drama/episode.vue')
const modal = read('../app/components/episode/EpisodeAssetDetailModal.vue')
const useApi = read('../app/composables/useApi.ts')
const css = read('../app/assets/episode-studio.css')

test('all four locales define asset pull copy', () => {
  const required = ['pull', 'pullHint', 'pulled', 'pullFailed']
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const parsed = JSON.parse(read(`../app/locales/${lang}.json`))
    for (const key of required) {
      assert.ok(parsed?.episode?.asset?.[key], `${lang} missing episode.asset.${key}`)
    }
  }
  const zh = JSON.parse(read('../app/locales/zh.json'))
  assert.equal(zh.episode.asset.pull, '拉取')
  assert.equal(zh.episode.asset.pulled, '已拉取到本地')
  assert.equal(zh.episode.asset.pullFailed, '拉取失败')
})

test('useApi exposes pull-image endpoints for characters, scenes and props', () => {
  assert.match(useApi, /pullImage: \(id: number\) => api\.post\(`\/characters\/\$\{id\}\/pull-image`\)/)
  assert.match(useApi, /pullImage: \(id: number\) => api\.post\(`\/scenes\/\$\{id\}\/pull-image`\)/)
  assert.match(useApi, /pullImage: \(id: number\) => api\.post\(`\/props\/\$\{id\}\/pull-image`\)/)
})

test('STEP 02 asset cards render pull buttons for characters, scenes and props', () => {
  for (const kind of ['character', 'scene', 'prop']) {
    assert.match(
      episode,
      new RegExp(`pullAssetImage\\('${kind}', [a-z]\\.id\\)`),
      `${kind} card should call pullAssetImage`,
    )
    assert.match(
      episode,
      new RegExp(`:disabled="isPullingAsset\\('${kind}', [a-z]\\.id\\)"`),
      `${kind} card should show pull loading state`,
    )
  }
  assert.match(episode, /import \{[^}]*DownloadCloud[^}]*\} from 'lucide-vue-next'/)
  assert.match(episode, /\{\{ t\('episode\.asset\.pull'\) \}\}/)
  const pullButtonCount = (episode.match(/t\('episode\.asset\.pullHint'\)/g) || []).length
  assert.ok(pullButtonCount >= 3, 'expected pull button title on character, scene and prop cards')
})

test('pullAssetImage calls the API, toasts success, refreshes cards and surfaces backend error', () => {
  const start = episode.indexOf('async function pullAssetImage(kind, id)')
  const end = episode.indexOf('async function genVid(', start)
  assert.ok(start > 0 && end > start, 'pullAssetImage function should exist')
  const body = episode.slice(start, end)
  assert.match(body, /characterAPI\.pullImage\(id\)/)
  assert.match(body, /sceneAPI\.pullImage\(id\)/)
  assert.match(body, /propAPI\.pullImage\(id\)/)
  assert.match(body, /toast\.success\(t\('episode\.asset\.pulled'\)\)/)
  assert.match(body, /await refresh\(\)/)
  assert.match(body, /toastError\(e, \{ fallback: 'episode\.asset\.pullFailed' \}\)/)
  assert.match(body, /pullingAssetKeys\.value\.push\(key\)/)
  assert.match(body, /pullingAssetKeys\.value\.filter\(k => k !== key\)/)
  assert.doesNotMatch(body, /generateImage\(/, 'pull must not trigger a paid generation')
})

test('asset detail modal exposes a pull button wired from episode.vue', () => {
  assert.match(modal, /@click="\$emit\('pullImage'\)"/)
  assert.match(modal, /\(e: 'pullImage'\): void/)
  assert.match(modal, /isPulling\?: boolean/)
  assert.match(modal, /t\('episode\.asset\.pull'\)/)
  assert.match(episode, /:is-pulling="isCurrentDetailPulling"/)
  assert.match(episode, /@pull-image="triggerAssetDetailPullImage"/)
  assert.match(episode, /function triggerAssetDetailPullImage\(\)/)
})

test('asset foot and modal actions wrap on narrow screens', () => {
  assert.match(css, /\.asset-foot \{[^}]*flex-wrap: wrap/)
  assert.match(css, /\.asset-detail-secondary-actions,\s*\.asset-detail-primary-actions \{[^}]*flex-wrap: wrap/)
})
