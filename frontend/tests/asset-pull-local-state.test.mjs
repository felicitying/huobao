import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isAssetImageLocal } from '../app/utils/asset-image.js'

const read = (relPath) => readFileSync(new URL(relPath, import.meta.url), 'utf8')
const episode = read('../app/views/drama/episode.vue')
const modal = read('../app/components/episode/EpisodeAssetDetailModal.vue')
const css = read('../app/assets/episode-studio.css')

test('isAssetImageLocal treats static/ and /static/ paths as local and remote/empty as not local', () => {
  assert.equal(isAssetImageLocal({ image_url: 'static/images/a.png' }), true)
  assert.equal(isAssetImageLocal({ image_url: '/static/images/a.png' }), true)
  assert.equal(isAssetImageLocal({ imageUrl: 'static/images/b.png' }), true)
  assert.equal(isAssetImageLocal({ imageUrl: '/static/images/b.png' }), true)
  assert.equal(isAssetImageLocal({ image_url: '  static/images/a.png  ' }), true)
  assert.equal(isAssetImageLocal({ image_url: 'static/images/a.png?t=1' }), true)
  assert.equal(isAssetImageLocal({ image_url: 'https://cdn.example.com/a.png' }), false)
  assert.equal(isAssetImageLocal({ image_url: 'http://cdn.example.com/a.png' }), false)
  assert.equal(isAssetImageLocal({ image_url: '//cdn.example.com/a.png' }), false)
  assert.equal(isAssetImageLocal({ imageUrl: 'https://cdn.example.com/b.png' }), false)
  assert.equal(isAssetImageLocal({ image_url: '' }), false)
  assert.equal(isAssetImageLocal({ image_url: null }), false)
  assert.equal(isAssetImageLocal({}), false)
  assert.equal(isAssetImageLocal(null), false)
  assert.equal(isAssetImageLocal({ image_url: 'static2/images/a.png' }), false)
  assert.equal(isAssetImageLocal({ image_url: 'images/a.png' }), false)
})

test('episode.vue and asset detail modal share isAssetImageLocal for the pull button state', () => {
  assert.match(episode, /import \{ isAssetImageLocal \} from '~\/utils\/asset-image'/)
  assert.match(modal, /import \{ isAssetImageLocal \} from '~\/utils\/asset-image'/)
  assert.doesNotMatch(episode, /function isAssetImageLocal\(/, 'episode.vue should reuse the shared helper')
  assert.doesNotMatch(modal, /function isAssetImageLocal\(/, 'modal should reuse the shared helper')
})

test('three STEP 02 asset cards switch pull button class, icon and label by local state', () => {
  for (const [kind, v] of [['character', 'c'], ['scene', 's'], ['prop', 'p']]) {
    const click = `@click.stop="pullAssetImage('${kind}', ${v}.id)"`
    const idx = episode.indexOf(click)
    assert.ok(idx > 0, `${kind} card should keep pullAssetImage click handler`)
    const start = episode.lastIndexOf('<button', idx)
    const end = episode.indexOf('</button>', idx)
    const button = episode.slice(start, end)
    assert.match(button, /class="btn btn-sm asset-pull-btn"/, `${kind} pull button should carry asset-pull-btn`)
    assert.match(button, new RegExp(`:class="isAssetImageLocal\\(${v}\\) \\? 'is-local' : 'is-pull-needed'"`), `${kind} pull button should switch local/needed class`)
    assert.match(button, new RegExp(`:disabled="isPullingAsset\\('${kind}', ${v}\\.id\\)"`), `${kind} pull button should keep loading disabled state`)
    assert.match(button, new RegExp(`:title="isAssetImageLocal\\(${v}\\) \\? t\\('episode\\.asset\\.pullLocalHint'\\) : t\\('episode\\.asset\\.pullHint'\\)"`), `${kind} pull button title should explain both states`)
    assert.match(button, new RegExp(`<CheckCircle2 v-else-if="isAssetImageLocal\\(${v}\\)"`), `${kind} local state should show check icon`)
    assert.match(button, /<DownloadCloud v-else /, `${kind} needed state should show download icon`)
    assert.match(button, new RegExp(`<template v-if="isAssetImageLocal\\(${v}\\) && !isPullingAsset\\('${kind}', ${v}\\.id\\)">\\{\\{ t\\('episode\\.asset\\.pullLocal'\\) \\}\\}</template>`), `${kind} local state label should be pullLocal`)
    assert.match(button, /<template v-else>\{\{ t\('episode\.asset\.pull'\) \}\}<\/template>/, `${kind} needed state label should stay pull`)
  }
  assert.match(episode, /import \{[^}]*CheckCircle2[^}]*\} from 'lucide-vue-next'/)
})

test('asset detail modal pull button switches class, icon and label by local state', () => {
  const idx = modal.indexOf(`@click="$emit('pullImage')"`)
  assert.ok(idx > 0, 'modal pull button should keep pullImage emit')
  const start = modal.lastIndexOf('<button', idx)
  const end = modal.indexOf('</button>', idx)
  const button = modal.slice(start, end)
  assert.match(button, /class="btn asset-pull-btn"/)
  assert.match(button, /:class="pullImageLocal \? 'is-local' : 'is-pull-needed'"/)
  assert.match(button, /:title="pullImageLocal \? t\('episode\.asset\.pullLocalHint'\) : t\('episode\.asset\.pullHint'\)"/)
  assert.match(button, /:disabled="isPulling"/)
  assert.match(button, /<CheckCircle2 v-else-if="pullImageLocal"/)
  assert.match(button, /<DownloadCloud v-else /)
  assert.match(button, /pullImageLocal && !isPulling \? t\('episode\.asset\.pullLocal'\) : t\('episode\.asset\.pull'\)/)
  assert.match(modal, /import \{[^}]*CheckCircle2[^}]*\} from 'lucide-vue-next'/)
  assert.match(modal, /const pullImageLocal = computed\(\(\) => isAssetImageLocal\(props\.assetDetail\.item\)\)/)
})

test('all four locales define pullLocal and pullLocalHint copy', () => {
  const expectedZh = '已在本地'
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const parsed = JSON.parse(read(`../app/locales/${lang}.json`))
    const asset = parsed?.episode?.asset
    assert.ok(asset?.pullLocal, `${lang} missing episode.asset.pullLocal`)
    assert.ok(asset?.pullLocalHint, `${lang} missing episode.asset.pullLocalHint`)
    for (const key of ['pull', 'pullHint', 'pulled', 'pullFailed']) {
      assert.ok(asset?.[key], `${lang} missing episode.asset.${key}`)
    }
  }
  const zh = JSON.parse(read('../app/locales/zh.json'))
  assert.equal(zh.episode.asset.pullLocal, expectedZh)
  assert.equal(zh.episode.asset.pull, '拉取')
})

test('pull button CSS gives local and needed states distinct token-based styles', () => {
  assert.match(css, /\.btn\.asset-pull-btn\.is-local \{[^}]*background: var\(--success-bg\)[^}]*color: var\(--tag-success-text\)/)
  assert.match(css, /\.btn\.asset-pull-btn\.is-pull-needed \{[^}]*background: var\(--accent-bg\)[^}]*border-color: var\(--accent-border\)[^}]*color: var\(--accent-text\)/)
  assert.match(css, /\.btn\.asset-pull-btn\.is-pull-needed:hover:not\(:disabled\) \{[^}]*background: var\(--accent\)[^}]*color: var\(--on-accent\)/)
  assert.match(css, /\.btn\.asset-pull-btn\.is-local:hover:not\(:disabled\) \{[^}]*border-color: rgba\(52, 199, 89, 0\.5\)/)
  assert.match(css, /\.btn\.asset-pull-btn:disabled \{[^}]*background: var\(--bg-2\)[^}]*color: var\(--text-3\)/)
})
