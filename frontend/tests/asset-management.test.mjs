import { readFileSync, existsSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const root = new URL('..', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')

test('asset manager page exposes filters, cards, preview, download, copy and confirmed delete', () => {
  assert.ok(existsSync(new URL('app/pages/assets.vue', root)), 'app/pages/assets.vue must exist')
  const page = read('app/pages/assets.vue')
  const api = read('app/composables/useApi.ts')

  // 数据源：本地资产列表接口
  assert.match(api, /export const assetAPI = \{[\s\S]*?list:[\s\S]*?api\.get<\{ items: any\[\][\s\S]*?`\/assets/)
  assert.match(api, /del: \(id: string\) => api\.del\(`\/assets\/\$\{encodeURIComponent\(id\)\}\?confirm=1`\)/)
  assert.match(page, /import \{ assetAPI \} from '~\/composables\/useApi'/)
  assert.match(page, /await assetAPI\.list\(\)/)
  assert.match(page, /await assetAPI\.del\(target\.id\)/)

  // 顶部筛选：全部 / 图片 / 视频 + 按剧 / 集 / 来源类型
  assert.match(page, /value: 'all', label: t\('assets\.filter\.all'\)/)
  assert.match(page, /value: 'image', label: t\('assets\.type\.image'\)/)
  assert.match(page, /value: 'video', label: t\('assets\.type\.video'\)/)
  assert.match(page, /dramaFilter/)
  assert.match(page, /episodeFilter/)
  assert.match(page, /sourceFilter/)
  assert.match(page, /<BaseSelect v-model="dramaFilter"/)
  assert.match(page, /<BaseSelect v-model="episodeFilter"/)
  assert.match(page, /<BaseSelect v-model="sourceFilter"/)
  assert.match(page, /assets\.filter\.allDramas/)
  assert.match(page, /assets\.filter\.allEpisodes/)
  assert.match(page, /assets\.filter\.allSources/)

  // 网格卡片：缩略图 / 封面、名称、来源、模型 / 时间 / 大小、本地路径
  assert.match(page, /class="assets-grid"/)
  assert.match(page, /class="asset-card"/)
  assert.match(page, /a\.type === 'video'/)
  assert.match(page, /a\.poster_url/)
  assert.match(page, /a\.thumb_url \|\| a\.url/)
  assert.match(page, /class="source-chip"/)
  assert.match(page, /scopeText\(a\)/)
  assert.match(page, /a\.model/)
  assert.match(page, /formatTime\(a\.created_at\)/)
  assert.match(page, /formatSize\(a\.file_size\)/)
  assert.match(page, /class="asset-path"/)
  assert.match(page, /a\.local_path/)

  // 操作：预览（图片灯箱 / 视频播放器）、下载、复制路径、删除二次确认
  assert.match(page, /function openPreview\(a\)/)
  assert.match(page, /class="asset-lightbox"/)
  assert.match(page, /<video[\s\S]*?controls[\s\S]*?autoplay/)
  assert.match(page, /:href="a\.missing \? undefined : a\.url"/)
  assert.match(page, /:download="downloadName\(a\)"/)
  assert.match(page, /function copyPath\(a\)/)
  assert.match(page, /navigator\.clipboard/)
  assert.match(page, /function askDelete\(a\)/)
  assert.match(page, /<ConfirmDialog[\s\S]*?:open="Boolean\(deleteTarget\)"[\s\S]*?:loading="deleting"[\s\S]*?@confirm="confirmDelete"/)
  assert.match(page, /assets\.deleteMessage/)
  assert.match(page, /assets\.deleteTitle/)

  // 空状态（无资产 / 筛选无结果）与亮暗主题 token
  assert.match(page, /assets\.emptyTitle/)
  assert.match(page, /assets\.emptyFilteredTitle/)
  assert.match(page, /assets\.resetFilters/)
  assert.match(page, /var\(--bg-0\)/)
  assert.match(page, /var\(--text-0\)/)

  // 文案全部走 t()
  assert.match(page, /const \{ t, locale \} = useI18n\(\)/)
  assert.doesNotMatch(page, />\s*资产管理\s*</)
})

test('top navigation adds 资产管理 entry between 项目 and 设置', () => {
  const layout = read('app/layouts/default.vue')
  const projectsIdx = layout.indexOf('to="/"')
  const assetsIdx = layout.indexOf('to="/assets"')
  const settingsIdx = layout.indexOf('to="/settings"')
  assert.ok(projectsIdx > 0 && assetsIdx > projectsIdx && settingsIdx > assetsIdx, 'nav order must be projects → assets → settings')
  assert.match(layout, /<NuxtLink[\s\S]*?to="\/assets"[\s\S]*?:class="\{ active: route\.path === '\/assets' \}"[\s\S]*?t\('layout\.nav\.assets'\)/)
  assert.match(layout, /import \{[^}]*Images[^}]*\} from 'lucide-vue-next'/)
})

test('all four locales define asset manager navigation and page copy', () => {
  const langs = ['zh', 'en', 'ja', 'ko']
  const required = [
    'title', 'subtitle', 'searchPlaceholder', 'emptyTitle', 'emptyDesc', 'emptyFilteredTitle',
    'emptyFilteredDesc', 'resetFilters', 'missingFile', 'historyBadge', 'historyHint',
    'copyPath', 'pathCopied', 'copyFailed', 'deleteTitle', 'deleteMessage', 'deleted', 'model',
    'episodeN', 'noProject',
  ]
  const requiredNested = {
    stats: ['total', 'images', 'videos', 'size'],
    filter: ['all', 'allDramas', 'allEpisodes', 'allSources', 'unassigned'],
    type: ['image', 'video'],
    source: ['character', 'character_styling', 'scene', 'prop', 'storyboard_image', 'storyboard_video', 'episode_video', 'cover', 'task', 'upload', 'other'],
  }
  for (const lang of langs) {
    const json = JSON.parse(read(`app/locales/${lang}.json`))
    assert.ok(json.layout?.nav?.assets, `${lang}: layout.nav.assets missing`)
    assert.ok(json.layout.nav.projects && json.layout.nav.settings, `${lang}: existing nav labels must be preserved`)
    assert.ok(json.assets, `${lang}: assets namespace missing`)
    for (const key of required) {
      assert.equal(typeof json.assets[key], 'string', `${lang}: assets.${key} missing`)
      assert.ok(json.assets[key].length > 0, `${lang}: assets.${key} empty`)
    }
    for (const [group, keys] of Object.entries(requiredNested)) {
      for (const key of keys) {
        assert.equal(typeof json.assets[group]?.[key], 'string', `${lang}: assets.${group}.${key} missing`)
        assert.ok(json.assets[group][key].length > 0, `${lang}: assets.${group}.${key} empty`)
      }
    }
  }
})

test('backend exposes local asset library routes and mounts them', () => {
  assert.ok(existsSync(new URL('../backend/src/services/asset-library.ts', root)), 'asset-library service missing')
  assert.ok(existsSync(new URL('../backend/src/routes/assets.ts', root)), 'assets route missing')
  const route = read('../backend/src/routes/assets.ts')
  const index = read('../backend/src/index.ts')
  const service = read('../backend/src/services/asset-library.ts')

  assert.match(index, /import assets from '\.\/routes\/assets\.js'/)
  assert.match(index, /api\.route\('\/assets', assets\)/)
  assert.match(route, /app\.get\('\/'/)
  assert.match(route, /app\.get\('\/:id'/)
  assert.match(route, /app\.delete\('\/:id'/)
  assert.match(route, /confirm !== '1' && confirm !== 'true'/)
  assert.match(service, /export async function listAssets/)
  assert.match(service, /export async function deleteAsset/)
  assert.match(service, /export function isDeletableAssetPath/)
  // 删除必须覆盖主要业务表引用清理
  for (const table of ['characters', 'characterStylings', 'scenes', 'props', 'storyboards', 'episodes', 'dramas', 'videoMerges', 'sysTask']) {
    assert.match(service, new RegExp(`schema\\.${table}`), `deleteAsset should clear schema.${table}`)
  }
})

test('download helper retries with timeout and base64 save validates data', () => {
  const storage = read('../backend/src/utils/storage.ts')
  const generation = read('../backend/src/services/generation.ts')
  assert.match(storage, /export async function downloadFile\(url: string, subDir: string, options: DownloadFileOptions = \{\}\)/)
  assert.match(storage, /AbortSignal\.timeout\(timeoutMs\)/)
  assert.match(storage, /DEFAULT_DOWNLOAD_ATTEMPTS = 3/)
  assert.match(storage, /detectImageExtFromMagic/)
  assert.match(storage, /empty image data/)
  assert.match(generation, /图片下载到本地失败/)
  assert.match(generation, /图片保存到本地失败/)
  assert.match(generation, /set\(\{ imageUrl: localPath, localPath, updatedAt: now\(\) \}\)/)
  assert.match(generation, /set\(\{ imageUrl: localPath, localPath, status: 'completed', updatedAt: now\(\) \}\)/)
  assert.match(generation, /set\(\{ imageUrl: localPath, localPath, updatedAt: now\(\) \}\)\.where\(eq\(schema\.props/)
})
