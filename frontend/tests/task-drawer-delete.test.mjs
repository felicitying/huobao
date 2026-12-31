import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (relPath) => readFileSync(new URL(relPath, import.meta.url), 'utf8')
const episode = read('../app/views/drama/episode.vue')
const drawer = read('../app/components/episode/EpisodeTaskDrawer.vue')
const css = read('../app/assets/episode-studio.css')
const confirmDialog = read('../app/components/ConfirmDialog.vue')
const useApi = read('../app/composables/useApi.ts')

test('task drawer rows expose a delete button disabled while running or queued', () => {
  assert.match(drawer, /import \{[^}]*Trash2[^}]*\} from 'lucide-vue-next'/)
  assert.match(drawer, /\(e: 'delete', row: any\): void/)
  assert.match(drawer, /function isRowRunning\(row: any\) \{\s*return row\?\.status === 'processing' \|\| row\?\.status === 'pending'\s*\}/)

  const actionsIdx = drawer.indexOf('class="video-task-row-actions"')
  const statusIdx = drawer.indexOf("['video-task-status', 'is-' + stateClass(row.status)]")
  const btnIdx = drawer.indexOf('class="btn btn-ghost btn-icon btn-sm task-row-del-btn"')
  assert.ok(actionsIdx >= 0 && statusIdx > actionsIdx && btnIdx > statusIdx, 'delete button should sit next to the status tag in each row')
  const block = drawer.slice(drawer.lastIndexOf('<button', btnIdx), drawer.indexOf('</button>', btnIdx))
  assert.match(block, /v-if="row\.kind !== 'merge'"/, 'merge rows must not call sys_task delete')
  assert.match(block, /:disabled="isRowRunning\(row\)"/)
  assert.match(block, /:title="isRowRunning\(row\) \? t\('episode\.tasks\.deleteRunning'\) : t\('episode\.tasks\.deleteTitle'\)"/)
  assert.match(block, /:aria-label="isRowRunning\(row\) \? t\('episode\.tasks\.deleteRunning'\) : t\('episode\.tasks\.deleteTitle'\)"/)
  assert.match(block, /@click\.stop="\$emit\('delete', row\)"/)
  assert.match(block, /<Trash2 :size="13" \/>/)
  assert.match(drawer, /statusLabel\(row\.status\)/)

  assert.match(css, /\.task-drawer \.video-task-row-actions \{[^}]*display: flex;[^}]*flex-shrink: 0;[^}]*\}/)
  assert.match(css, /\.task-drawer \.video-task-row-actions \.task-row-del-btn \{[^}]*var\(--text-3\)/)
  assert.match(css, /\.task-drawer \.video-task-row-actions \.task-row-del-btn:hover:not\(:disabled\) \{[^}]*var\(--action-danger\)[^}]*var\(--action-danger-bg\)/)
  assert.match(css, /\.task-drawer \.video-task-row-actions \.task-row-del-btn:disabled \{[^}]*opacity/)
})

test('task delete asks for confirmation, calls taskAPI.del and reloads tasks without closing the drawer', () => {
  assert.match(episode, /<EpisodeTaskDrawer[\s\S]*?@delete="askDeleteTask"[\s\S]*?\/>/)
  assert.match(episode, /const taskDelete = ref\(\{ open: false, row: null, loading: false \}\)/)
  const askBody = episode.slice(episode.indexOf('function askDeleteTask(row)'), episode.indexOf('async function confirmDeleteTask()'))
  assert.match(askBody, /if \(!row \|\| row\.kind === 'merge' \|\| row\.status === 'processing' \|\| row\.status === 'pending'\) return/)
  assert.match(askBody, /taskDelete\.value = \{ open: true, row, loading: false \}/)

  const confirmBody = episode.slice(episode.indexOf('async function confirmDeleteTask()'), episode.indexOf('function videoTaskStatusLabel'))
  assert.ok(confirmBody.length > 0, 'confirmDeleteTask should exist')
  assert.match(confirmBody, /if \(!row \|\| row\.kind === 'merge' \|\| taskDelete\.value\.loading\) return/)
  assert.match(confirmBody, /await taskAPI\.del\(row\.id\)/)
  assert.match(confirmBody, /taskDelete\.value\.open = false/)
  assert.match(confirmBody, /toast\.success\(t\('episode\.tasks\.deleteDone'\)\)/)
  assert.match(confirmBody, /await loadGenTasks\(\)/, 'task list should be reloaded after deleting a record')
  assert.match(confirmBody, /toastError\(e, \{ fallback: 'episode\.tasks\.deleteFailed' \}\)/)
  assert.doesNotMatch(confirmBody, /closeTaskDrawer|taskDrawer\.value\s*=\s*false/, 'drawer must stay open after deleting a record')
  assert.doesNotMatch(confirmBody, /refresh\(|characterAPI|sceneAPI|propAPI|storyboardAPI|removeHistoryVideo/, 'deleting a record must only delete the task row')

  const dialogStart = episode.indexOf(':open="taskDelete.open"')
  const dialogBlock = episode.slice(episode.lastIndexOf('<ConfirmDialog', dialogStart), episode.indexOf('/>', dialogStart))
  assert.match(dialogBlock, /:title="t\('episode\.tasks\.deleteConfirmTitle'\)"/)
  assert.match(dialogBlock, /:message="t\('episode\.tasks\.deleteConfirmMessage', \{ target: taskDelete\.row\?\.targetLabel \|\| '', id: taskDelete\.row\?\.id \|\| '' \}\)"/)
  assert.match(dialogBlock, /:confirm-text="t\('episode\.tasks\.deleteConfirmBtn'\)"/)
  assert.match(dialogBlock, /:loading="taskDelete\.loading"/)
  assert.match(dialogBlock, /@confirm="confirmDeleteTask"/)
  assert.match(dialogBlock, /@cancel="taskDelete\.open = false"/)
  assert.match(dialogBlock, /elevated/, 'confirm dialog must stack above the task drawer overlay')
  assert.match(confirmDialog, /elevated: \{ type: Boolean, default: false \}/)
  assert.match(confirmDialog, /:class="\{ 'is-elevated': elevated \}"/)
  assert.match(confirmDialog, /\.overlay\.is-elevated \{ z-index: 130; \}/)

  assert.match(useApi, /export const taskAPI = \{[\s\S]*?del: \(id: number\) => api\.del\(`\/tasks\/\$\{id\}`\)/)
})

test('all four locales define task record delete copy and every drawer key resolves', () => {
  const required = [
    'deleteTitle', 'deleteRunning', 'deleteConfirmTitle', 'deleteConfirmMessage',
    'deleteConfirmBtn', 'deleteDone', 'deleteFailed',
  ]
  const locales = Object.fromEntries(
    ['zh', 'en', 'ja', 'ko'].map(lang => [lang, JSON.parse(read(`../app/locales/${lang}.json`))]),
  )
  const get = (obj, key) => key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj)
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    for (const key of required) {
      assert.ok(locales[lang]?.episode?.tasks?.[key], `${lang} missing episode.tasks.${key}`)
    }
    const keys = new Set()
    for (const m of drawer.matchAll(/(?:\$t|\bt)\(\s*['"]([^'"]+)['"]/g)) keys.add(m[1])
    const missing = [...keys].filter(key => get(locales[lang], key) === undefined)
    assert.deepEqual(missing, [], `EpisodeTaskDrawer.vue uses keys missing from ${lang}.json: ${missing.join(', ')}`)
  }
  assert.equal(locales.zh.episode.tasks.deleteTitle, '删除记录')
  assert.equal(locales.zh.episode.tasks.deleteRunning, '任务运行中，暂不能删除')
  assert.equal(locales.zh.episode.tasks.deleteConfirmTitle, '删除任务记录')
  assert.equal(locales.zh.episode.tasks.deleteDone, '任务记录已删除')
  assert.equal(locales.en.episode.tasks.deleteTitle, 'Delete record')
  assert.equal(locales.ja.episode.tasks.deleteTitle, '記録を削除')
  assert.equal(locales.ko.episode.tasks.deleteTitle, '기록 삭제')
  assert.match(locales.zh.episode.tasks.deleteConfirmMessage, /\{target\}/)
  assert.match(locales.zh.episode.tasks.deleteConfirmMessage, /\{id\}/)
})
