<template>
  <div class="page assets-page">
    <div class="assets-container">
      <header class="assets-hero">
        <div class="hero-copy">
          <h1 class="assets-title">{{ t('assets.title') }}</h1>
          <p class="assets-sub">{{ t('assets.subtitle') }}</p>
        </div>
        <div class="hero-actions">
          <div class="assets-stats">
            <span class="stat-chip">{{ t('assets.stats.total', { n: assets.length }) }}</span>
            <span class="stat-chip">{{ t('assets.stats.images', { n: imageCount }) }}</span>
            <span class="stat-chip">{{ t('assets.stats.videos', { n: videoCount }) }}</span>
            <span class="stat-chip">{{ t('assets.stats.size', { size: formatSize(totalBytes) }) }}</span>
          </div>
          <button type="button" class="btn btn-sm" :disabled="loading" @click="load">
            <RefreshCw :size="14" :stroke-width="1.9" :class="{ 'animate-spin': loading }" />
            {{ t('common.refresh') }}
          </button>
        </div>
      </header>

      <div class="assets-toolbar">
        <div class="seg type-seg">
          <button
            v-for="tab in typeTabs"
            :key="tab.value"
            type="button"
            class="seg-item"
            :class="{ on: typeFilter === tab.value }"
            @click="typeFilter = tab.value"
          >
            <component :is="tab.icon" :size="14" :stroke-width="1.9" />
            <span>{{ tab.label }}</span>
            <span class="seg-count">{{ tab.count }}</span>
          </button>
        </div>

        <div class="toolbar-selects">
          <BaseSelect v-model="dramaFilter" :options="dramaOptions" :searchable="false" class="filter-select" />
          <BaseSelect v-model="episodeFilter" :options="episodeOptions" :searchable="false" class="filter-select" />
          <BaseSelect v-model="sourceFilter" :options="sourceOptions" :searchable="false" class="filter-select" />
        </div>

        <label class="search-pill">
          <Search :size="14" :stroke-width="1.9" class="search-icon" />
          <input v-model.trim="keyword" class="search-input" :placeholder="t('assets.searchPlaceholder')" />
        </label>
      </div>

      <div v-if="loading && !assets.length" class="assets-grid">
        <div v-for="i in 8" :key="i" class="asset-skeleton">
          <div class="skeleton-cover"></div>
          <div class="skeleton-line w-70"></div>
          <div class="skeleton-line w-45"></div>
        </div>
      </div>

      <div v-else-if="!filteredAssets.length" class="assets-empty">
        <div class="empty-icon"><Images :size="26" :stroke-width="1.6" /></div>
        <p class="empty-title">{{ hasActiveFilter ? t('assets.emptyFilteredTitle') : t('assets.emptyTitle') }}</p>
        <p class="empty-desc">{{ hasActiveFilter ? t('assets.emptyFilteredDesc') : t('assets.emptyDesc') }}</p>
        <button v-if="hasActiveFilter" type="button" class="btn btn-sm" @click="resetFilters">{{ t('assets.resetFilters') }}</button>
      </div>

      <div v-else class="assets-grid">
        <article v-for="a in filteredAssets" :key="a.id" class="asset-card" :class="{ 'is-missing': a.missing }">
          <button type="button" class="asset-cover" :disabled="a.missing" :aria-label="t('common.preview')" @click="openPreview(a)">
            <template v-if="a.missing">
              <span class="cover-fallback missing"><FileWarning :size="24" :stroke-width="1.7" /><span>{{ t('assets.missingFile') }}</span></span>
            </template>
            <template v-else-if="a.type === 'video'">
              <img v-if="a.poster_url && !brokenPosters.has(a.id)" :src="a.poster_url" :alt="a.name" class="cover-media" loading="lazy" @error="markPosterBroken(a.id)" />
              <span v-else class="cover-fallback video"><Film :size="28" :stroke-width="1.6" /></span>
              <span class="play-badge"><Play :size="18" :stroke-width="2.2" fill="currentColor" /></span>
            </template>
            <template v-else>
              <img :src="a.thumb_url || a.url" :alt="a.name" class="cover-media" loading="lazy" @error="onImageError($event, a)" />
            </template>
            <span class="type-badge">
              <component :is="a.type === 'video' ? Film : ImageIcon" :size="11" :stroke-width="2" />
              {{ a.type === 'video' ? t('assets.type.video') : t('assets.type.image') }}
            </span>
            <span v-if="!a.bound && a.task_id" class="history-badge" :title="t('assets.historyHint')">{{ t('assets.historyBadge') }}</span>
          </button>

          <div class="asset-body">
            <div class="asset-name" :title="a.name">{{ a.name }}</div>
            <div class="asset-source-row">
              <span class="source-chip">{{ sourceLabel(a.source_type) }}</span>
              <span class="asset-scope" :title="scopeText(a)">{{ scopeText(a) }}</span>
            </div>
            <div class="asset-meta">
              <span v-if="a.model" class="meta-item" :title="`${t('assets.model')}: ${a.model}`">
                <Cpu :size="11" :stroke-width="1.9" /> <span class="meta-ellipsis">{{ a.model }}</span>
              </span>
              <span v-if="a.created_at" class="meta-item" :title="formatFullTime(a.created_at)">
                <Clock :size="11" :stroke-width="1.9" /> {{ formatTime(a.created_at) }}
              </span>
              <span v-if="a.file_size != null" class="meta-item">
                <HardDrive :size="11" :stroke-width="1.9" /> {{ formatSize(a.file_size) }}
              </span>
            </div>
            <div class="asset-path" :title="a.local_path">
              <code>{{ a.local_path }}</code>
              <button type="button" class="path-copy" :title="t('assets.copyPath')" :aria-label="t('assets.copyPath')" @click.stop="copyPath(a)">
                <Copy :size="12" :stroke-width="1.9" />
              </button>
            </div>
          </div>

          <div class="asset-actions">
            <button type="button" class="btn btn-sm" :disabled="a.missing" @click="openPreview(a)">
              <Eye :size="13" :stroke-width="1.9" /> {{ t('common.preview') }}
            </button>
            <a
              class="btn btn-sm"
              :class="{ disabled: a.missing }"
              :href="a.missing ? undefined : a.url"
              :download="downloadName(a)"
              :aria-disabled="a.missing ? 'true' : undefined"
              @click="a.missing && $event.preventDefault()"
            >
              <Download :size="13" :stroke-width="1.9" /> {{ t('common.download') }}
            </a>
            <button type="button" class="btn btn-sm btn-icon-text" :title="t('assets.copyPath')" :aria-label="t('assets.copyPath')" @click="copyPath(a)">
              <Copy :size="13" :stroke-width="1.9" />
            </button>
            <button type="button" class="btn btn-sm btn-icon-text danger" :title="t('common.delete')" :aria-label="t('common.delete')" @click="askDelete(a)">
              <Trash2 :size="13" :stroke-width="1.9" />
            </button>
          </div>
        </article>
      </div>
    </div>

    <Teleport to="body">
      <div v-if="preview.open && preview.item" class="asset-lightbox" @click.self="closePreview">
        <div class="lightbox-panel" role="dialog" aria-modal="true" :aria-label="preview.item.name">
          <div class="lightbox-head">
            <div class="lightbox-heading">
              <div class="lightbox-name">{{ preview.item.name }}</div>
              <div class="lightbox-sub">{{ scopeText(preview.item) }} · {{ preview.item.local_path }}</div>
            </div>
            <div class="lightbox-head-actions">
              <a class="btn btn-sm" :href="preview.item.url" :download="downloadName(preview.item)">
                <Download :size="13" :stroke-width="1.9" /> {{ t('common.download') }}
              </a>
              <button type="button" class="btn btn-icon btn-sm btn-ghost" :title="t('common.close')" :aria-label="t('common.close')" @click="closePreview">
                <X :size="16" :stroke-width="2" />
              </button>
            </div>
          </div>
          <div class="lightbox-media" :class="{ 'is-video': preview.item.type === 'video' }">
            <img v-if="preview.item.type === 'image'" :src="preview.item.url" :alt="preview.item.name" class="lightbox-img" />
            <video
              v-else
              :key="preview.item.id"
              :src="preview.item.url"
              :poster="preview.item.poster_url || undefined"
              controls
              autoplay
              playsinline
              class="lightbox-video"
            ></video>
          </div>
          <div class="lightbox-meta">
            <span class="source-chip">{{ sourceLabel(preview.item.source_type) }}</span>
            <span v-if="preview.item.model" class="meta-item"><Cpu :size="11" /> {{ preview.item.model }}</span>
            <span v-if="preview.item.provider" class="meta-item">{{ preview.item.provider }}</span>
            <span v-if="preview.item.created_at" class="meta-item"><Clock :size="11" /> {{ formatFullTime(preview.item.created_at) }}</span>
            <span v-if="preview.item.file_size != null" class="meta-item"><HardDrive :size="11" /> {{ formatSize(preview.item.file_size) }}</span>
          </div>
        </div>
      </div>
    </Teleport>

    <ConfirmDialog
      :open="Boolean(deleteTarget)"
      :title="t('assets.deleteTitle')"
      :message="deleteMessage"
      :confirm-text="t('common.delete')"
      :loading-text="t('common.deleteLoading')"
      :loading="deleting"
      @cancel="deleteTarget = null"
      @confirm="confirmDelete"
    />
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import {
  Images,
  Image as ImageIcon,
  Film,
  Play,
  Eye,
  Download,
  Copy,
  Trash2,
  RefreshCw,
  Search,
  Clock,
  HardDrive,
  Cpu,
  FileWarning,
  X,
} from 'lucide-vue-next'
import { assetAPI } from '~/composables/useApi'
import { toastError } from '~/composables/useToast'
import BaseSelect from '~/components/BaseSelect.vue'
import ConfirmDialog from '~/components/ConfirmDialog.vue'

const { t, locale } = useI18n()

const SOURCE_TYPES = [
  'character',
  'character_styling',
  'scene',
  'prop',
  'storyboard_image',
  'storyboard_video',
  'episode_video',
  'cover',
  'task',
  'upload',
  'other',
]

const assets = ref([])
const loading = ref(false)
const typeFilter = ref('all')
const dramaFilter = ref('all')
const episodeFilter = ref('all')
const sourceFilter = ref('all')
const keyword = ref('')
const brokenPosters = ref(new Set())

const preview = ref({ open: false, item: null })
const deleteTarget = ref(null)
const deleting = ref(false)

const imageCount = computed(() => assets.value.filter(a => a.type === 'image').length)
const videoCount = computed(() => assets.value.filter(a => a.type === 'video').length)
const totalBytes = computed(() => assets.value.reduce((sum, a) => sum + (a.file_size || 0), 0))

const typeTabs = computed(() => ([
  { value: 'all', label: t('assets.filter.all'), icon: Images, count: assets.value.length },
  { value: 'image', label: t('assets.type.image'), icon: ImageIcon, count: imageCount.value },
  { value: 'video', label: t('assets.type.video'), icon: Film, count: videoCount.value },
]))

const dramaOptions = computed(() => {
  const map = new Map()
  for (const a of assets.value) {
    if (a.drama_id != null && !map.has(a.drama_id)) map.set(a.drama_id, a.drama_title || `#${a.drama_id}`)
  }
  return [
    { label: t('assets.filter.allDramas'), value: 'all' },
    ...Array.from(map, ([id, title]) => ({ label: title, value: String(id) })),
  ]
})

const episodeOptions = computed(() => {
  const map = new Map()
  for (const a of assets.value) {
    if (a.episode_id == null || a.episode_number == null) continue
    if (dramaFilter.value !== 'all' && String(a.drama_id) !== dramaFilter.value) continue
    if (!map.has(a.episode_id)) {
      const title = a.episode_title ? ` · ${a.episode_title}` : ''
      map.set(a.episode_id, `${t('assets.episodeN', { n: a.episode_number })}${title}`)
    }
  }
  return [
    { label: t('assets.filter.allEpisodes'), value: 'all' },
    ...Array.from(map, ([id, label]) => ({ label, value: String(id) })),
  ]
})

const sourceOptions = computed(() => {
  const present = new Set(assets.value.map(a => a.source_type))
  const ordered = SOURCE_TYPES.filter(st => present.has(st))
  for (const st of present) if (!ordered.includes(st)) ordered.push(st)
  return [
    { label: t('assets.filter.allSources'), value: 'all' },
    ...ordered.map(st => ({ label: sourceLabel(st), value: st })),
  ]
})

watch(dramaFilter, () => {
  if (episodeFilter.value !== 'all' && !episodeOptions.value.some(o => o.value === episodeFilter.value)) {
    episodeFilter.value = 'all'
  }
})

const hasActiveFilter = computed(() =>
  typeFilter.value !== 'all' || dramaFilter.value !== 'all' || episodeFilter.value !== 'all' || sourceFilter.value !== 'all' || Boolean(keyword.value),
)

const filteredAssets = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  return assets.value.filter((a) => {
    if (typeFilter.value !== 'all' && a.type !== typeFilter.value) return false
    if (dramaFilter.value !== 'all' && String(a.drama_id) !== dramaFilter.value) return false
    if (episodeFilter.value !== 'all' && String(a.episode_id) !== episodeFilter.value) return false
    if (sourceFilter.value !== 'all' && a.source_type !== sourceFilter.value) return false
    if (kw) {
      const hay = [a.name, a.local_path, a.drama_title, a.model, a.provider, a.source_type].filter(Boolean).join(' ').toLowerCase()
      if (!hay.includes(kw)) return false
    }
    return true
  })
})

const deleteMessage = computed(() => {
  const a = deleteTarget.value
  if (!a) return ''
  return t('assets.deleteMessage', { path: a.local_path })
})

function resetFilters() {
  typeFilter.value = 'all'
  dramaFilter.value = 'all'
  episodeFilter.value = 'all'
  sourceFilter.value = 'all'
  keyword.value = ''
}

function sourceLabel(st) {
  return SOURCE_TYPES.includes(st) ? t(`assets.source.${st}`) : st
}

function scopeText(a) {
  if (!a) return ''
  const parts = []
  if (a.drama_title) parts.push(a.drama_title)
  if (a.episode_number != null) parts.push(t('assets.episodeN', { n: a.episode_number }))
  return parts.join(' · ') || t('assets.noProject')
}

function formatSize(bytes) {
  const n = Number(bytes || 0)
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function dateLocale() {
  if (locale.value === 'zh') return 'zh-CN'
  if (locale.value === 'ja') return 'ja-JP'
  if (locale.value === 'ko') return 'ko-KR'
  return 'en-US'
}

function formatTime(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString(dateLocale(), { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
}

function formatFullTime(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString(dateLocale(), { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
}

function downloadName(a) {
  return String(a.local_path || 'asset').split('/').pop() || 'asset'
}

function markPosterBroken(id) {
  brokenPosters.value = new Set(brokenPosters.value).add(id)
}

function onImageError(event, a) {
  const img = event?.target
  if (!img || !a?.url) return
  if (a.thumb_url && img.src.endsWith(a.thumb_url) && !img.dataset.fallback) {
    img.dataset.fallback = '1'
    img.src = a.url
    return
  }
  if (!img.dataset.failed) {
    img.dataset.failed = '1'
    img.style.visibility = 'hidden'
  }
}

function legacyCopy(text) {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  const ok = document.execCommand('copy')
  document.body.removeChild(ta)
  return ok
}

async function copyPath(a) {
  const text = a.local_path
  try {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text)
        toast.success(t('assets.pathCopied'))
        return
      } catch { /* 无剪贴板权限时回退 execCommand */ }
    }
    if (legacyCopy(text)) toast.success(t('assets.pathCopied'))
    else toast.error(t('assets.copyFailed'))
  } catch {
    toast.error(t('assets.copyFailed'))
  }
}

function openPreview(a) {
  if (!a || a.missing) return
  preview.value = { open: true, item: a }
}

function closePreview() {
  preview.value = { open: false, item: null }
}

function askDelete(a) {
  deleteTarget.value = a
}

async function confirmDelete() {
  const target = deleteTarget.value
  if (!target) return
  deleting.value = true
  try {
    await assetAPI.del(target.id)
    toast.success(t('assets.deleted'))
    if (preview.value.open && preview.value.item?.id === target.id) closePreview()
    deleteTarget.value = null
    await load()
  } catch (e) {
    toastError(e)
  } finally {
    deleting.value = false
  }
}

async function load() {
  loading.value = true
  try {
    const res = await assetAPI.list()
    assets.value = Array.isArray(res?.items) ? res.items : []
  } catch (e) {
    toastError(e)
  } finally {
    loading.value = false
  }
}

function onKeydown(e) {
  if (e.key === 'Escape' && preview.value.open) closePreview()
}

watch(() => preview.value.open, (open) => {
  if (typeof window === 'undefined') return
  if (open) window.addEventListener('keydown', onKeydown)
  else window.removeEventListener('keydown', onKeydown)
})

onMounted(() => {
  load()
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeydown)
})
</script>

<style scoped>
.assets-page {
  height: 100%;
  overflow-y: auto;
  padding: 26px 28px 56px;
  animation: fadeUp 0.25s var(--ease-out) both;
}

.assets-container {
  width: 100%;
  max-width: 1480px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.assets-hero {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
}

.hero-copy { display: flex; flex-direction: column; gap: 4px; min-width: 0; }

.assets-title {
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.025em;
  line-height: 1.2;
  color: var(--text-0);
}

.assets-sub {
  font-size: 13.5px;
  color: var(--text-2);
}

.hero-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.assets-stats {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.stat-chip {
  display: inline-flex;
  align-items: center;
  height: 26px;
  padding: 0 10px;
  border-radius: var(--radius-pill);
  background: var(--bg-0);
  border: 1px solid var(--border);
  font-size: 11.5px;
  font-weight: 550;
  color: var(--text-2);
  white-space: nowrap;
}

.assets-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border-radius: var(--radius-lg);
  background: var(--bg-0);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-xs);
}

.type-seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: var(--radius);
  background: var(--overlay-track);
  flex: 0 0 auto;
}

.type-seg .seg-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  border: none;
  border-radius: calc(var(--radius) - 2px);
  background: transparent;
  color: var(--text-2);
  font-size: 12.5px;
  font-weight: 550;
  cursor: pointer;
  transition: all 0.16s var(--ease-out);
}

.type-seg .seg-item:hover { color: var(--text-0); }

.type-seg .seg-item.on {
  background: var(--seg-active-bg);
  color: var(--text-0);
  font-weight: 650;
  box-shadow: var(--shadow-xs);
}

.seg-count {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}

.type-seg .seg-item.on .seg-count { color: var(--accent); }

.toolbar-selects {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
}

.filter-select { width: 150px; flex: 0 0 150px; }

.search-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 12px;
  margin-left: auto;
  min-width: 180px;
  flex: 1 1 180px;
  max-width: 320px;
  border-radius: var(--radius);
  background: var(--bg-input);
  border: 1px solid var(--border);
  color: var(--text-3);
  transition: border-color 0.16s var(--ease-out);
}

.search-pill:focus-within { border-color: var(--accent-border); }
.search-icon { flex-shrink: 0; }

.search-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  font-size: 12.5px;
  color: var(--text-0);
}

.search-input::placeholder { color: var(--text-3); }

.assets-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(256px, 1fr));
  gap: 16px;
}

.asset-card {
  display: flex;
  flex-direction: column;
  border-radius: var(--radius-lg);
  background: var(--bg-0);
  border: 1px solid var(--border);
  overflow: hidden;
  box-shadow: var(--shadow-xs);
  transition: transform 0.18s var(--ease-out), box-shadow 0.18s var(--ease-out), border-color 0.18s var(--ease-out);
}

.asset-card:hover {
  transform: translateY(-2px);
  border-color: var(--border-hover);
  box-shadow: var(--shadow-md);
}

.asset-card.is-missing { border-style: dashed; }

.asset-cover {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 16 / 10;
  padding: 0;
  border: none;
  background: var(--bg-2);
  overflow: hidden;
  cursor: pointer;
}

.asset-cover:disabled { cursor: default; }

.cover-media {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  transition: transform 0.35s var(--ease-out);
}

.asset-cover:hover .cover-media { transform: scale(1.03); }

.cover-fallback {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--text-3);
  font-size: 12px;
  background: linear-gradient(135deg, var(--bg-2), var(--bg-1));
}

.cover-fallback.video { color: var(--text-2); }
.cover-fallback.missing { color: var(--text-3); }

.play-badge {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  width: 44px;
  height: 44px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  background: rgba(0, 0, 0, 0.52);
  backdrop-filter: blur(6px);
  border: 1px solid rgba(255, 255, 255, 0.28);
  pointer-events: none;
  transition: transform 0.18s var(--ease-out), background 0.18s var(--ease-out);
}

.asset-cover:hover .play-badge { transform: translate(-50%, -50%) scale(1.06); background: rgba(0, 0, 0, 0.68); }

.type-badge,
.history-badge {
  position: absolute;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 8px;
  border-radius: var(--radius-pill);
  font-size: 10.5px;
  font-weight: 600;
  color: #fff;
  background: rgba(0, 0, 0, 0.52);
  backdrop-filter: blur(6px);
  pointer-events: none;
}

.type-badge { left: 8px; top: 8px; }
.history-badge { right: 8px; top: 8px; background: rgba(255, 149, 0, 0.86); }

.asset-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 12px 10px;
  min-width: 0;
}

.asset-name {
  font-size: 13.5px;
  font-weight: 650;
  color: var(--text-0);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.asset-source-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.source-chip {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border-radius: 6px;
  background: var(--accent-bg);
  color: var(--accent-text);
  font-size: 10.5px;
  font-weight: 600;
}

.asset-scope {
  font-size: 11.5px;
  color: var(--text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.asset-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 11px;
  color: var(--text-3);
  min-height: 16px;
}

.meta-item {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  min-width: 0;
}

.meta-ellipsis {
  max-width: 120px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.asset-path {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 4px 4px 8px;
  border-radius: 7px;
  background: var(--bg-1);
  border: 1px solid var(--border-subtle);
  min-width: 0;
}

.asset-path code {
  flex: 1;
  min-width: 0;
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.path-copy {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-3);
  cursor: pointer;
  transition: all 0.16s var(--ease-out);
}

.path-copy:hover { background: var(--bg-hover); color: var(--text-0); }

.asset-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 12px 12px;
  margin-top: auto;
}

.asset-actions .btn { padding: 0 9px; gap: 5px; }

.asset-actions a.btn { text-decoration: none; }
.asset-actions a.btn.disabled { opacity: 0.45; pointer-events: none; }

.btn-icon-text { padding: 0 8px !important; }
.btn-icon-text.danger { color: var(--error); }
.btn-icon-text.danger:hover:not(:disabled) { background: var(--error-bg); border-color: transparent; }

.assets-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 72px 24px;
  text-align: center;
  border-radius: var(--radius-lg);
  background: var(--bg-0);
  border: 1px dashed var(--border);
}

.empty-icon {
  width: 56px;
  height: 56px;
  border-radius: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--accent);
  background: var(--accent-bg);
  margin-bottom: 4px;
}

.empty-title { font-size: 15px; font-weight: 650; color: var(--text-0); }
.empty-desc { font-size: 12.5px; color: var(--text-2); max-width: 380px; line-height: 1.6; margin-bottom: 6px; }

.asset-skeleton {
  border-radius: var(--radius-lg);
  background: var(--bg-0);
  border: 1px solid var(--border);
  padding: 0 0 14px;
  overflow: hidden;
}

.skeleton-cover {
  aspect-ratio: 16 / 10;
  background: linear-gradient(90deg, var(--bg-2) 25%, var(--bg-1) 37%, var(--bg-2) 63%);
  background-size: 400% 100%;
  animation: shimmer 1.4s ease infinite;
}

.skeleton-line {
  height: 10px;
  border-radius: 5px;
  margin: 12px 12px 0;
  background: var(--bg-2);
}

.skeleton-line.w-70 { width: 70%; }
.skeleton-line.w-45 { width: 45%; }

@keyframes shimmer {
  0% { background-position: 100% 0; }
  100% { background-position: 0 0; }
}

/* ===== 预览灯箱 ===== */
.asset-lightbox {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.66);
  backdrop-filter: blur(6px);
  animation: fadeIn 0.16s var(--ease-out) both;
}

.lightbox-panel {
  width: min(1080px, calc(100vw - 32px));
  max-height: calc(100vh - 48px);
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border-radius: var(--radius-xl);
  background: var(--surface-raised);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-elevated);
}

.lightbox-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.lightbox-heading { min-width: 0; }

.lightbox-name {
  font-size: 14px;
  font-weight: 650;
  color: var(--text-0);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.lightbox-sub {
  margin-top: 2px;
  font-size: 11px;
  font-family: var(--font-mono);
  color: var(--text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.lightbox-head-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
.lightbox-head-actions a.btn { text-decoration: none; }

.lightbox-media {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 200px;
  border-radius: var(--radius-lg);
  background: var(--bg-2);
  overflow: hidden;
}

.lightbox-media.is-video { background: #000; }

.lightbox-img {
  max-width: 100%;
  max-height: 72vh;
  object-fit: contain;
  display: block;
}

.lightbox-video {
  width: 100%;
  max-height: 72vh;
  background: #000;
  display: block;
}

.lightbox-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 11.5px;
  color: var(--text-2);
}

@keyframes fadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

@media (max-width: 720px) {
  .assets-page { padding: 18px 14px 40px; }
  .search-pill { margin-left: 0; max-width: none; }
  .assets-grid { grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
}
</style>
