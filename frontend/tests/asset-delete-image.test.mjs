import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  assetHasGeneratedImage,
  assetImageClearPayload,
  collectStylingImageIds,
} from '../app/utils/asset-delete.js'

const read = (relPath) => readFileSync(new URL(relPath, import.meta.url), 'utf8')
const episode = read('../app/views/drama/episode.vue')
const confirmDialog = read('../app/components/ConfirmDialog.vue')

test('assetHasGeneratedImage detects generated images on characters, scenes and props', () => {
  assert.equal(assetHasGeneratedImage('character', { id: 1, image_url: 'static/images/a.webp' }), true)
  assert.equal(assetHasGeneratedImage('character', { id: 2, imageUrl: 'static/images/b.webp' }), true)
  assert.equal(assetHasGeneratedImage('character', { id: 3, stylings: [{ id: 11, image_url: '' }, { id: 12, image_url: 'static/images/s.webp' }] }), true)
  assert.equal(assetHasGeneratedImage('character', { id: 4, image_url: null, stylings: [{ id: 13, image_url: '' }] }), false)
  assert.equal(assetHasGeneratedImage('character', { id: 5 }), false)
  assert.equal(assetHasGeneratedImage('character', null), false)
  assert.equal(assetHasGeneratedImage('scene', { id: 6, image_url: 'static/images/scene.webp' }), true)
  assert.equal(assetHasGeneratedImage('scene', { id: 7, image_url: '' }), false)
  assert.equal(assetHasGeneratedImage('prop', { id: 8, imageUrl: 'static/images/prop.webp' }), true)
  assert.equal(assetHasGeneratedImage('prop', { id: 9 }), false)
})

test('image-only cleanup clears image fields without touching asset records', () => {
  assert.deepEqual(assetImageClearPayload(), { image_url: null, local_path: null })
  assert.deepEqual(collectStylingImageIds({ stylings: [
    { id: 1, image_url: 'static/a.webp' },
    { id: 2, image_url: '' },
    { id: 3, imageUrl: 'static/c.webp' },
    { id: 4, local_path: 'static/d.webp' },
  ] }), [1, 3, 4])
  assert.deepEqual(collectStylingImageIds({}), [])

  const deleteImageBody = episode.slice(episode.indexOf('async function deleteAssetImage()'), episode.indexOf('function onAssetPromptInput'))
  assert.ok(deleteImageBody.length > 0, 'deleteAssetImage should exist')
  assert.match(deleteImageBody, /const payload = assetImageClearPayload\(\)/)
  assert.match(deleteImageBody, /characterAPI\.update\(item\.id, payload\)/)
  assert.match(deleteImageBody, /collectStylingImageIds\(item\)/)
  assert.match(deleteImageBody, /characterAPI\.updateStyling\(item\.id, stylingId, payload\)/)
  assert.match(deleteImageBody, /sceneAPI\.update\(item\.id, payload\)/)
  assert.match(deleteImageBody, /propAPI\.update\(item\.id, payload\)/)
  assert.doesNotMatch(deleteImageBody, /\.del(?:Styling)?\(/, 'image-only cleanup must not delete the asset or styling cards')
})

test('delete confirmation offers image-only vs whole-asset choice only when an image exists', () => {
  assert.match(episode, /const assetDeleteHasImage = computed\(\(\) => assetHasGeneratedImage\(assetDelete\.value\.type, assetDelete\.value\.item\)\)/)
  assert.match(episode, /:message="assetDeleteHasImage\s*\?\s*t\('episode\.delete\.choiceMessage', \{ type: assetDeleteTypeLabel \}\)\s*:\s*t\('episode\.delete\.message', \{ type: assetDeleteTypeLabel, name: assetDeleteName \}\)"/)
  assert.match(episode, /:confirm-text="assetDeleteHasImage \? t\('episode\.delete\.deleteAsset', \{ type: assetDeleteTypeLabel \}\) : ''"/)
  assert.match(episode, /:secondary-text="assetDeleteHasImage \? t\('episode\.delete\.deleteImage'\) : ''"/)
  assert.match(episode, /:secondary-loading="assetDelete\.imageLoading"/)
  assert.match(episode, /@secondary="deleteAssetImage"/)
  assert.match(episode, /@confirm="confirmDeleteAsset"/)
  assert.match(episode, /function askDeleteAsset\(type, item\) \{\s*assetDelete\.value = \{ open: true, type, item, loading: false, imageLoading: false \}\s*\}/)
  assert.doesNotMatch(episode.slice(episode.indexOf('function askDeleteAsset'), episode.indexOf('async function confirmDeleteAsset')), /window\.confirm/, 'asset delete dialog must stay a custom modal')

  const confirmBody = episode.slice(episode.indexOf('async function confirmDeleteAsset()'), episode.indexOf('function applyAssetImageClearedLocally'))
  assert.match(confirmBody, /characterAPI\.del\(item\.id\)/)
  assert.match(confirmBody, /sceneAPI\.del\(item\.id\)/)
  assert.match(confirmBody, /propAPI\.del\(item\.id\)/)
  assert.match(confirmBody, /toast\.success\(t\('episode\.delete\.deleted'/)

  assert.match(confirmDialog, /secondaryText: \{ type: String, default: '' \}/)
  assert.match(confirmDialog, /secondaryLoading: \{ type: Boolean, default: false \}/)
  assert.match(confirmDialog, /defineEmits\(\['confirm', 'cancel', 'secondary'\]\)/)
  assert.match(confirmDialog, /class="btn confirm-secondary-btn"/)
  assert.match(confirmDialog, /@click="onSecondary"/)
  assert.match(confirmDialog, /if \(e\.key === 'Enter' && !hasSecondary\.value\) onConfirm\(\)/)
  assert.match(confirmDialog, /\.confirm-secondary-btn \{[\s\S]*?var\(--action-primary\)[\s\S]*?var\(--on-accent\)/)
  assert.match(confirmDialog, /\.confirm-danger-btn \{[\s\S]*?var\(--action-danger\)/)
})

test('all four locales define asset delete choice copy', () => {
  const required = ['title', 'message', 'deleted', 'deleteAsset', 'deleteImage', 'choiceMessage', 'imageDeleted']
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const parsed = JSON.parse(read(`../app/locales/${lang}.json`))
    for (const key of required) {
      assert.ok(parsed?.episode?.delete?.[key], `${lang} missing episode.delete.${key}`)
    }
  }
  const zh = JSON.parse(read('../app/locales/zh.json'))
  assert.equal(zh.episode.delete.deleteImage, '只删除图片')
  assert.equal(zh.episode.delete.deleteAsset, '删除{type}')
  assert.equal(zh.episode.delete.title, '删除{type}')
  assert.match(zh.episode.delete.choiceMessage, /请选择操作/)
  assert.match(zh.episode.delete.imageDeleted, /\{type\}/)
})
