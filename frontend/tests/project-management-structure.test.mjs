import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const root = new URL('..', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')

test('settings page manages all projects with a hide toggle in a base tab', () => {
  const settings = read('app/pages/settings.vue')

  assert.match(settings, /\{ id: 'projects', label: t\('settings\.tabs\.projects'\), icon: FolderKanban \}/)
  assert.match(settings, /v-else-if="tab === 'projects'"/)
  assert.match(settings, /dramaAPI\.listAll\(\)/)
  assert.match(settings, /async function toggleProjectHidden/)
  assert.match(settings, /dramaAPI\.update\(d\.id, \{ hidden: next \}\)/)
  assert.match(settings, /function confirmDelProject/)
  assert.match(settings, /if \(active === 'projects'\) loadProjects\(\)/)
})

test('useApi fetches hidden projects only when include_hidden=1 is requested', () => {
  const useApi = read('app/composables/useApi.ts')

  assert.match(useApi, /async list\(includeHidden = false\)/)
  assert.match(useApi, /include_hidden=1/)
  assert.match(useApi, /listAll: \(\) => dramaAPI\.list\(true\)/)
})

test('launcher never shows hidden projects and refreshes enabled styles', () => {
  const page = read('app/pages/index.vue')

  assert.match(page, /filter\(d => !d\.hidden_at\)/)
  assert.match(page, /refreshStylePresets/)
  assert.match(page, /p\.is_active !== false/)
  assert.match(page, /watch\(showCreate, \(open\) => \{/)
  assert.match(page, /window\.addEventListener\('focus', refreshOnReturn\)/)
  assert.match(page, /document\.addEventListener\('visibilitychange', refreshOnReturn\)/)
})

test('style picker filters out disabled presets defensively', () => {
  const picker = read('app/components/StylePicker.vue')

  assert.match(picker, /props\.presets\.filter\(p=>p\.is_active!==false\)/)
})

test('project management strings exist in all four locales', () => {
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const locale = JSON.parse(read(`app/locales/${lang}.json`))
    assert.ok(locale.settings.tabs.projects, `${lang} tabs.projects`)
    for (const key of ['title', 'desc', 'filterAll', 'filterVisible', 'filterHidden', 'searchPlaceholder', 'open', 'hide', 'unhide', 'hiddenTag', 'delete', 'summary', 'note', 'hiddenToast', 'shownToast', 'deletedToast', 'deleteTitle', 'deleteMessage']) {
      assert.ok(locale.settings.projects[key], `${lang} settings.projects.${key}`)
    }
  }
})
