import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (relPath) => readFileSync(new URL(relPath, import.meta.url), 'utf8')
const detail = read('../app/views/drama/detail.vue')
const confirmDialog = read('../app/components/ConfirmDialog.vue')
const useApi = read('../app/composables/useApi.ts')
const locales = Object.fromEntries(
  ['zh', 'en', 'ja', 'ko'].map(lang => [lang, JSON.parse(read(`../app/locales/${lang}.json`))]),
)
const get = (obj, key) => key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj)

function cssBlock(source, selector) {
  const start = source.indexOf(selector)
  assert.notEqual(start, -1, `missing selector ${selector}`)
  const open = source.indexOf('{', start)
  assert.notEqual(open, -1, `missing block for ${selector}`)

  let depth = 0
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1
    if (source[i] === '}') {
      depth -= 1
      if (depth === 0) return source.slice(start, i + 1)
    }
  }

  throw new Error(`unterminated block for ${selector}`)
}

test('project detail header no longer has a delete-project button and keeps add-episode', () => {
  const headStart = detail.indexOf('<div class="page-head card">')
  const headEnd = detail.indexOf('<!-- 主 Tab', headStart)
  assert.ok(headStart >= 0 && headEnd > headStart, 'page-head block should exist')
  const head = detail.slice(headStart, headEnd)

  assert.doesNotMatch(head, /head-delete|head-actions|deleteProject|askDeleteDrama|deletingDrama/)
  assert.match(head, /class="back-btn"/)
  assert.match(head, /class="head-info"/)
  const addIdx = head.indexOf('btn btn-primary head-action')
  assert.ok(addIdx >= 0, 'add-episode button should remain in the header')
  const addBlock = head.slice(head.lastIndexOf('<button', addIdx), head.indexOf('</button>', addIdx))
  assert.match(addBlock, /@click="openAddEpisode"/)
  assert.match(addBlock, /\{\{ t\('detail\.head\.addEpisode'\) \}\}/)
  assert.equal((head.match(/<button\b/g) || []).length, 2, 'header should only contain back and add-episode buttons')

  assert.doesNotMatch(detail, /head-delete|dramaDeleteOpen|deletingDrama|askDeleteDrama|confirmDelDrama|detail\.head\.deleteProject/)
  assert.doesNotMatch(detail, /\.head-actions\s*\{/)
  assert.equal((detail.match(/<ConfirmDialog\b/g) || []).length, 1, 'only the episode delete ConfirmDialog should remain')
})

test('episode cards expose a labeled delete-episode button in the footer wired to the existing confirm flow', () => {
  const footStart = detail.indexOf('<div class="ep-card-foot" @click.stop>')
  const footEnd = detail.indexOf('</div>', detail.indexOf('class="ep-enter"', footStart))
  assert.ok(footStart >= 0 && footEnd > footStart, 'ep-card-foot block should exist')
  const foot = detail.slice(footStart, footEnd)

  const delIdx = foot.indexOf('ep-delete')
  const enterIdx = foot.indexOf('ep-enter')
  assert.ok(delIdx >= 0 && enterIdx > delIdx, 'delete button should render before the enter button')
  const delBlock = foot.slice(foot.lastIndexOf('<button', delIdx), foot.indexOf('</button>', delIdx))
  assert.match(delBlock, /class="btn btn-sm ep-delete"/)
  assert.doesNotMatch(delBlock, /btn-icon/, 'delete button should show icon plus text, not icon only')
  assert.match(delBlock, /type="button"/)
  assert.match(delBlock, /:disabled="deletingEpisode"/)
  assert.match(delBlock, /:title="t\('detail\.ep\.deleteTitle'\)"/)
  assert.match(delBlock, /@click="episodeToDelete = ep"/)
  assert.match(delBlock, /<polyline points="3 6 5 6 21 6"\/>/)
  assert.match(delBlock, /<path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"\/>/)
  assert.match(delBlock, /\{\{ t\('detail\.ep\.deleteTitle'\) \}\}/, 'delete button should display the label text')

  assert.match(detail, /const episodeToDelete = ref\(null\)/)
  assert.match(detail, /const deletingEpisode = ref\(false\)/)

  const dialogStart = detail.indexOf(':open="!!episodeToDelete"')
  assert.ok(dialogStart >= 0, 'episode delete ConfirmDialog should be wired')
  const dialogBlock = detail.slice(detail.lastIndexOf('<ConfirmDialog', dialogStart), detail.indexOf('/>', dialogStart))
  assert.match(dialogBlock, /:title="t\('detail\.ep\.deleteTitle'\)"/)
  assert.match(dialogBlock, /:message="t\('detail\.epDelete\.message', \{ title: episodeToDelete\?\.title \|\| t\('detail\.ep\.episodeN', \{ n: episodeToDelete\?\.episode_number \|\| episodeToDelete\?\.episodeNumber \}\) \}\)"/)
  assert.match(dialogBlock, /:loading="deletingEpisode"/)
  assert.match(dialogBlock, /@confirm="confirmDelEpisode"/)
  assert.match(dialogBlock, /@cancel="episodeToDelete = null"/)
  assert.doesNotMatch(dialogBlock, /@cancel="[^"]*(episodeAPI|confirmDelEpisode)/, 'cancel must only close the dialog')

  assert.match(confirmDialog, /const emit = defineEmits\(\['confirm', 'cancel', 'secondary'\]\)/)
  assert.match(confirmDialog, /function onCancel\(\) \{\s*if \(!busy\.value\) emit\('cancel'\)\s*\}/)
})

test('episode cards expose a top-right delete icon button next to the status pill', () => {
  const topStart = detail.indexOf('<div class="ep-card-top">')
  const topEnd = detail.indexOf('<!-- 下区', topStart)
  assert.ok(topStart >= 0 && topEnd > topStart, 'ep-card-top block should exist')
  const top = detail.slice(topStart, topEnd)

  const badgesStart = top.indexOf('<div class="ep-badges" @click.stop>')
  assert.ok(badgesStart >= 0, 'ep-badges block should exist')
  const badges = top.slice(badgesStart)
  const menuEnd = badges.indexOf('</AppMenu>')
  const iconIdx = badges.indexOf('ep-delete-icon')
  assert.ok(menuEnd >= 0 && iconIdx > menuEnd, 'delete icon should sit after the status AppMenu inside ep-badges')
  assert.match(badges.slice(0, menuEnd), /ep-status-btn/, 'status pill menu must stay intact')
  const iconBlock = badges.slice(badges.lastIndexOf('<button', iconIdx), badges.indexOf('</button>', iconIdx))
  assert.match(iconBlock, /type="button"/)
  assert.match(iconBlock, /class="btn btn-icon btn-sm ep-delete-icon"/)
  assert.match(iconBlock, /:disabled="deletingEpisode"/)
  assert.match(iconBlock, /:title="t\('detail\.ep\.deleteTitle'\)"/)
  assert.match(iconBlock, /:aria-label="t\('detail\.ep\.deleteTitle'\)"/)
  assert.match(iconBlock, /@click="episodeToDelete = ep"/)
  assert.match(iconBlock, /<polyline points="3 6 5 6 21 6"\/>/)
  assert.match(iconBlock, /<path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"\/>/)
  assert.doesNotMatch(iconBlock, /\{\{/, 'top-right icon button is icon-only, label comes from title/aria-label')

  const footStart = detail.indexOf('<div class="ep-card-foot" @click.stop>')
  const foot = detail.slice(footStart, detail.indexOf('</div>', detail.indexOf('class="ep-enter"', footStart)))
  assert.match(foot, /class="btn btn-sm ep-delete"/, 'bottom labeled delete button must remain')
  assert.match(foot, /\{\{ t\('detail\.ep\.deleteTitle'\) \}\}/, 'bottom delete button keeps its visible label')
})

test('confirming episode deletion calls episodeAPI.del, toasts and reloads the drama', () => {
  const confirmBody = detail.slice(detail.indexOf('async function confirmDelEpisode()'), detail.indexOf('/* ===== 素材库 Tab ===== */'))
  assert.ok(confirmBody.length > 0, 'confirmDelEpisode should exist')
  assert.match(confirmBody, /const ep = episodeToDelete\.value/)
  assert.match(confirmBody, /if \(!ep\) return/)
  assert.match(confirmBody, /deletingEpisode\.value = true/)
  assert.match(confirmBody, /await episodeAPI\.del\(ep\.id\)/)
  assert.match(confirmBody, /toast\.success\(t\('index\.deleted'\)\)/)
  assert.match(confirmBody, /episodeToDelete\.value = null/)
  assert.match(confirmBody, /load\(\)/)
  assert.match(confirmBody, /catch \(e\) \{\s*toastError\(e\)\s*\}/)
  assert.match(confirmBody, /finally \{\s*deletingEpisode\.value = false\s*\}/)
  assert.doesNotMatch(confirmBody, /dramaAPI|navigateTo\('\/'\)/, 'episode deletion must not delete the project or leave the page')

  assert.match(useApi, /export const episodeAPI = \{[\s\S]*?del: \(id: number\) => api\.del\(`\/episodes\/\$\{id\}`\)/)
  assert.match(detail, /import \{ toast \} from 'vue-sonner'/)
  assert.match(detail, /import \{ toastError \} from '~\/composables\/useToast'/)
  assert.match(detail, /import \{ dramaAPI, episodeAPI,[^}]*\} from '~\/composables\/useApi'/)
})

test('all four locales define the delete-episode label and the old project-delete key is gone', () => {
  const expected = { zh: '删除本集', en: 'Delete episode', ja: 'エピソードを削除', ko: '에피소드 삭제' }
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    assert.equal(locales[lang]?.detail?.ep?.deleteTitle, expected[lang], `${lang} detail.ep.deleteTitle mismatch`)
    assert.equal(get(locales[lang], 'detail.head.deleteProject'), undefined, `${lang} must not keep detail.head.deleteProject`)
    assert.ok(locales[lang]?.detail?.head?.addEpisode, `${lang} missing detail.head.addEpisode`)
    assert.match(locales[lang]?.detail?.epDelete?.message || '', /\{title\}/, `${lang} epDelete.message must include {title}`)
    assert.ok(locales[lang]?.index?.deleted, `${lang} missing index.deleted`)
    for (const key of ['detail.ep.deleteTitle', 'detail.epDelete.message', 'detail.ep.episodeN', 'detail.head.addEpisode', 'index.deleted']) {
      assert.notEqual(get(locales[lang], key), undefined, `${lang}.json missing ${key}`)
    }
  }
  assert.equal(locales.zh.index.deleteProject, '删除项目', 'home page project delete key must remain')
})

test('episode delete button uses quiet danger styling and the card footer can wrap on narrow screens', () => {
  const base = cssBlock(detail, '.ep-delete {')
  assert.match(base, /color:\s*var\(--text-2\);/)
  assert.match(base, /background:\s*transparent;/)
  assert.match(base, /border-color:\s*var\(--border\);/)
  assert.match(base, /white-space:\s*nowrap;/)
  assert.match(base, /flex-shrink:\s*0;/)

  const hover = cssBlock(detail, '.ep-delete:hover:not(:disabled) {')
  assert.match(hover, /color:\s*var\(--action-danger\);/)
  assert.match(hover, /border-color:\s*rgba\(239, 68, 68, 0\.35\);/)
  assert.match(hover, /background:\s*rgba\(239, 68, 68, 0\.1\);/)

  const disabled = cssBlock(detail, '.ep-delete:disabled {')
  assert.match(disabled, /opacity:/)

  const badges = cssBlock(detail, '.ep-badges {')
  assert.match(badges, /display:\s*flex;/)
  assert.match(badges, /align-items:\s*center;/)
  assert.match(badges, /gap:\s*6px;/)
  assert.match(badges, /flex-shrink:\s*0;/)

  const iconBase = cssBlock(detail, '.ep-delete-icon {')
  assert.match(iconBase, /color:\s*var\(--text-2\);/)
  assert.match(iconBase, /background:\s*transparent;/)
  assert.match(iconBase, /border-color:\s*var\(--border\);/)
  assert.match(iconBase, /flex-shrink:\s*0;/)

  const iconHover = cssBlock(detail, '.ep-delete-icon:hover:not(:disabled) {')
  assert.match(iconHover, /color:\s*var\(--action-danger\);/)
  assert.match(iconHover, /border-color:\s*rgba\(239, 68, 68, 0\.35\);/)
  assert.match(iconHover, /background:\s*rgba\(239, 68, 68, 0\.1\);/)

  const iconDisabled = cssBlock(detail, '.ep-delete-icon:disabled {')
  assert.match(iconDisabled, /opacity:/)

  const card = cssBlock(detail, '.ep-card {')
  assert.match(card, /min-width:\s*0;/, 'episode card must be allowed to shrink inside the grid track on narrow screens')

  const foot = cssBlock(detail, '.ep-card-foot {')
  assert.match(foot, /display:\s*flex;/)
  assert.match(foot, /flex-wrap:\s*wrap;/)
})
