<template>
  <div class="page">
    <div class="gallery-container">
      <!-- Editorial Creative Hero -->
      <header class="gallery-hero">
        <div class="hero-copy">
          <h1 class="launcher-title">{{ t('index.hero.title') }}</h1>
          <p class="launcher-sub">{{ t('index.hero.sub') }}</p>
        </div>

        <div class="head-actions">
          <button v-if="canImport" class="btn btn-ghost" :disabled="importing" title="导入新项目并补齐后续发布的资产与图片" @click="importCloud">{{ importing ? '导入中…' : '导入云端实测项目' }}</button>
          <button class="btn btn-icon btn-ghost tour-help-btn" :title="t('tour.helpTitle')" @click="startTour('index', INDEX_TOUR, t)">
            <CircleHelp :size="16" :stroke-width="1.8" />
          </button>
          <button class="btn btn-primary btn-lg" @click="showCreate = true">
            <Plus :size="16" :stroke-width="2.2" />
            {{ t('index.create') }}
          </button>
        </div>
      </header>

      <!-- Floating Glass Filter & Search Bar -->
      <div class="floating-toolbar">
        <label class="search-pill">
          <Search :size="15" :stroke-width="1.8" class="search-icon" />
          <input v-model.trim="searchKeyword" class="search-input" :placeholder="t('index.searchPlaceholder')" />
        </label>

        <div class="filter-pills">
          <button
            v-for="f in filters"
            :key="f.value"
            type="button"
            class="filter-pill"
            :class="{ on: statusFilter === f.value }"
            @click="statusFilter = f.value"
          >
            {{ f.label }}
          </button>
        </div>

        <div class="sort-select-wrap">
          <BaseSelect v-model="sortMode" :options="sortOptions" :searchable="false" />
        </div>
      </div>

      <!-- Loading Skeleton -->
      <div v-if="loading" class="project-grid">
        <div v-for="i in 8" :key="i" class="skeleton-card">
          <div class="skeleton-cover"></div>
          <div class="skeleton-body">
            <div class="skeleton-line w-60"></div>
            <div class="skeleton-line w-40"></div>
          </div>
        </div>
      </div>

      <!-- Borderless Creative Gallery Grid -->
      <div v-else-if="filteredDramas.length" class="project-grid">
        <article
          v-for="(d, i) in filteredDramas"
          :key="d.id"
          class="gallery-card"
          :style="{ animationDelay: `${Math.min(i, 12) * 0.035}s` }"
          tabindex="0"
          role="button"
          :aria-label="t('index.openProjectAria', { title: d.title })"
          @click="openDrama(d)"
          @keydown.enter.prevent="openDrama(d)"
          @keydown.space.prevent="openDrama(d)"
        >
          <div class="gallery-cover" :style="!coverImageOf(d) ? pastelGradient(i) : undefined">
            <img
              v-if="coverImageOf(d)"
              :src="thumbOf(coverImageOf(d))"
              :alt="d.title"
              class="poster-img"
              loading="lazy"
              @error="onPosterError($event, d)"
            />
            <span v-else class="art-monogram">{{ coverInitial(d) }}</span>

            <!-- Minimal Frosted Status Pill -->
            <div class="status-wrap" @click.stop>
              <AppMenu
                :open="statusMenuId === d.id"
                placement="bottom-start"
                :min-width="124"
                @update:open="(v) => { statusMenuId = v ? d.id : null }"
              >
                <template #trigger>
                  <button type="button" class="glass-chip status-badge" :title="t('index.statusBadgeTitle')">
                    <span class="status-dot" :class="statusDotClass(d)"></span>
                    {{ projectStatus(d) }}
                  </button>
                </template>
                <AppMenuItem
                  v-for="s in statusOptions"
                  :key="s.value"
                  :selected="currentStatus(d) === s.value"
                  @click="setDramaStatus(d, s.value)"
                >{{ s.label }}</AppMenuItem>
              </AppMenu>
            </div>

            <!-- Hover Context Menu -->
            <div class="more-wrap" @click.stop>
              <AppMenu
                :open="activeMenuId === d.id"
                placement="bottom-end"
                :min-width="144"
                @update:open="(v) => { activeMenuId = v ? d.id : null }"
              >
                <template #trigger>
                  <button class="glass-icon-btn cover-more" type="button" :title="t('common.more')">
                    <MoreHorizontal :size="15" :stroke-width="2" />
                  </button>
                </template>
                <AppMenuItem @click="activeMenuId = null; openDrama(d)">{{ t('index.openProject') }}</AppMenuItem>
                <AppMenuItem danger @click="activeMenuId = null; dramaToDelete = d">{{ t('index.deleteProject') }}</AppMenuItem>
              </AppMenu>
            </div>

            <span v-if="d.aspect_ratio && d.aspect_ratio !== 'adaptive'" class="cover-ratio">
              {{ d.aspect_ratio }}
            </span>
          </div>

          <div class="gallery-caption">
            <div class="caption-top">
              <h2 class="project-name truncate">{{ d.title }}</h2>
              <span class="caption-time">{{ fmtDate(d.updated_at || d.updatedAt) }}</span>
            </div>
            <div class="caption-sub">
              <span v-if="d.style" class="style-dot-label">{{ styleLabel(d.style) }}</span>
              <span v-if="d.style" class="caption-sep">·</span>
              <span>{{ t('index.projectMeta', { chars: d.characters?.length || 0, scenes: d.scenes?.length || 0, eps: d.episodes?.length || 0 }) }}</span>
            </div>
          </div>
        </article>
      </div>

      <!-- Airy Empty Canvas -->
      <div v-else class="empty-canvas">
        <div class="empty-orb">
          <Sparkles :size="26" :stroke-width="1.6" />
        </div>
        <p class="empty-title">{{ dramas.length ? t('index.emptyFilteredTitle') : t('index.emptyTitle') }}</p>
        <p class="empty-desc">{{ dramas.length ? t('index.emptyFilteredDesc') : t('index.emptyDesc') }}</p>
        <button v-if="!dramas.length" class="btn btn-primary btn-lg mt-2" @click="showCreate = true">
          <Plus :size="16" :stroke-width="2.2" />
          {{ t('index.create') }}
        </button>
      </div>
    </div>

    <!-- Create Project Modal -->
    <Teleport to="body">
    <div v-if="showCreate" class="overlay" @click.self="showCreate = false">
      <div class="dialog create-dialog">
        <div class="dialog-head">
          <div class="modal-icon">
            <Sparkles :size="18" :stroke-width="1.9" />
          </div>
          <div class="dialog-head-copy">
            <h2 class="dialog-title">{{ t('index.createDialog.title') }}</h2>
            <p class="dialog-desc">{{ t('index.createDialog.desc') }}</p>
          </div>
        </div>
        <form @submit.prevent="create" class="dialog-form">
          <div class="dialog-body">
            <label class="field">
              <span class="field-label">{{ t('index.createDialog.name') }} <span class="required">*</span></span>
              <input v-model="form.title" class="input" :placeholder="t('index.createDialog.namePlaceholder')" required autofocus />
            </label>
            <label class="field">
              <span class="field-label">{{ t('index.createDialog.aspectRatio') }}</span>
              <BaseSelect v-model="form.aspect_ratio" :options="aspectRatioOptions" :placeholder="t('index.createDialog.aspectRatioPlaceholder')" :searchable="false" />
              <span class="field-hint">{{ t('index.createDialog.aspectRatioHint') }}</span>
            </label>
            <StylePicker v-model="form.style" :presets="stylePresets" />
          </div>
          <div class="dialog-foot">
            <label v-if="chosenSample" class="use-sample">
              <input type="checkbox" v-model="withSample"> 将样片原文带入第一集
            </label>
            <button type="button" class="btn btn-ghost" @click="showCreate = false">{{ t('common.cancel') }}</button>
            <button type="submit" :disabled="creating" class="btn btn-primary">
              <Plus :size="14" :stroke-width="2.2" />
              {{ t('index.createDialog.submit') }}
            </button>
          </div>
        </form>
      </div>
    </div>

    </Teleport>
    <ConfirmDialog
      :open="!!dramaToDelete"
      :title="t('index.deleteDialog.title')"
      :message="t('index.deleteDialog.message', { title: dramaToDelete?.title })"
      :loading="deletingDrama"
      @confirm="confirmDelDrama"
      @cancel="dramaToDelete = null"
    />
  </div>
</template>

<script setup>
import { toast } from 'vue-sonner'
import { toastError } from '~/composables/useToast'
import { useI18n } from 'vue-i18n'
import {
  CircleHelp,
  Plus,
  Search,
  MoreHorizontal,
  Sparkles,
} from 'lucide-vue-next'
import samples from '~/style-samples.json'
import { dramaAPI, episodeAPI, stylePresetAPI } from '~/composables/useApi'
import { thumbOf, thumbFallback } from '~/composables/useMedia'
import StylePicker from '~/components/StylePicker.vue'
import BaseSelect from '~/components/BaseSelect.vue'
import { startTour, autoTour } from '~/composables/useTour'

const { t, locale } = useI18n()

const dramas = ref([])
const loading = ref(false)
const showCreate = ref(false)
const searchKeyword = ref('')
const statusFilter = ref('all')
const sortMode = ref('updated')
const brokenPosters = ref(new Set())

// Soft artistic aura palettes for projects without cover images yet
const ART_SURFACES = [
  'linear-gradient(135deg, rgba(0, 113, 227, 0.10) 0%, rgba(118, 118, 128, 0.08) 100%)',
  'linear-gradient(135deg, rgba(118, 118, 128, 0.10) 0%, rgba(0, 113, 227, 0.08) 100%)',
  'linear-gradient(135deg, rgba(142, 142, 147, 0.10) 0%, rgba(118, 118, 128, 0.07) 100%)',
  'linear-gradient(135deg, rgba(0, 113, 227, 0.08) 0%, rgba(142, 142, 147, 0.08) 100%)',
]
function pastelGradient(idx) {
  return { background: ART_SURFACES[idx % ART_SURFACES.length] }
}

const sortOptions = computed(() => ([
  { label: t('index.sortUpdated'), value: 'updated' },
  { label: t('index.sortTitle'), value: 'title' },
]))
const activeMenuId = ref(null)
const dramaToDelete = ref(null)
const deletingDrama = ref(false)
const form = ref({ title: '', style: '', aspect_ratio: '9:16' })
const stylePresets = ref([])
const withSample = ref(false)
const creating = ref(false)
const chosenSample = computed(() => samples.find(s => s.value === form.value.style))
watch(showCreate, (open) => {
  withSample.value = false
  // 每次打开「新建项目」都重新拉取启用的风格，避免设置页关闭某风格后仍显示旧缓存
  if (open) refreshStylePresets(true)
})

const aspectRatioOptions = computed(() => ([
  { label: t('index.ratio.landscape'), value: '16:9' },
  { label: t('index.ratio.portrait'), value: '9:16' },
  { label: t('index.ratio.square'), value: '1:1' },
  { label: t('index.ratio.adaptive'), value: 'adaptive' },
]))
const filters = computed(() => ([
  { label: t('index.status.all'), value: 'all' },
  { label: t('index.status.draft'), value: 'draft' },
  { label: t('index.status.active'), value: 'active' },
  { label: t('index.status.completed'), value: 'completed' },
]))
const statusOptions = computed(() => ([
  { label: t('index.status.draft'), value: 'draft' },
  { label: t('index.status.active'), value: 'active' },
  { label: t('index.status.completed'), value: 'completed' },
]))
const statusMenuId = ref(null)

function currentStatus(d) { return d.status || 'draft' }
function projectStatus(d) { return statusOptions.value.find(s => s.value === currentStatus(d))?.label || t('index.status.draft') }
function statusDotClass(d) { return currentStatus(d) === 'active' ? 'on' : currentStatus(d) === 'completed' ? 'done' : '' }

function normalizeMediaUrl(raw) {
  if (!raw || typeof raw !== 'string') return ''
  const v = raw.trim()
  if (!v) return ''
  return /^https?:\/\//i.test(v) || v.startsWith('/') ? v : `/${v}`
}

function coverImageOf(d) {
  if (!d || brokenPosters.value.has(d.id)) return ''
  const direct = normalizeMediaUrl(d.thumbnail || d.cover_url || d.coverUrl)
  if (direct) return direct
  for (const s of d.scenes || []) {
    const img = normalizeMediaUrl(s?.image_url || s?.imageUrl || s?.local_path || s?.localPath)
    if (img) return img
  }
  for (const c of d.characters || []) {
    const img = normalizeMediaUrl(c?.image_url || c?.imageUrl || c?.local_path || c?.localPath)
    if (img) return img
  }
  return ''
}

function onPosterError(event, d) {
  const full = coverImageOf(d)
  const img = event?.target
  if (img && full && img.src && !img.dataset.retriedFull) {
    img.dataset.retriedFull = '1'
    thumbFallback(event, full)
    return
  }
  if (d?.id) {
    brokenPosters.value = new Set(brokenPosters.value).add(d.id)
  }
}

async function setDramaStatus(d, status) {
  statusMenuId.value = null
  if (currentStatus(d) === status) return
  const prev = d.status
  d.status = status
  try {
    await dramaAPI.update(d.id, { status })
  } catch (e) {
    d.status = prev
    toastError(e)
  }
}

function styleLabel(key) {
  return stylePresets.value.find(p => p.value === key)?.name || key || ''
}

function coverInitial(d) {
  return String(d.title || '?').trim().slice(0, 1).toUpperCase() || '?'
}

const priorityStyles = new Map(samples.filter(s => s.priority).map(s => [s.value, s.priority]))
function acceptanceRank(project) {
  if (project.title === '莲花重生 · 3D青玉仙侠' && project.style === '3d-jade') return 0
  return project.title?.startsWith('原文实测 · ') ? priorityStyles.get(project.style) ?? Infinity : Infinity
}

const filteredDramas = computed(() => {
  const keyword = searchKeyword.value.trim().toLowerCase()
  const items = dramas.value.filter((d) => {
    const text = [d.title, d.style, styleLabel(d.style), projectStatus(d)].filter(Boolean).join(' ').toLowerCase()
    const matchesSearch = !keyword || text.includes(keyword)
    const matchesStatus = statusFilter.value === 'all' || currentStatus(d) === statusFilter.value
    return matchesSearch && matchesStatus
  })

  return [...items].sort((a, b) => {
    const rankA = acceptanceRank(a), rankB = acceptanceRank(b)
    if (rankA !== rankB) return rankA - rankB
    if (sortMode.value === 'title') return String(a.title || '').localeCompare(String(b.title || ''), 'zh-CN')
    return new Date(b.updated_at || b.updatedAt || 0).getTime() - new Date(a.updated_at || a.updatedAt || 0).getTime()
  })
})

const canImport=import.meta.client && !('huobaoStyles' in window)
const importing=ref(false)
async function importCloud(){
  if(importing.value)return
  importing.value=true
  try{
    const result=await dramaAPI.importAcceptance()
    toast.success('新增 '+result.created+' 个项目，补齐 '+(result.updated||0)+' 个项目，导入 '+result.assets+' 项资产、'+result.images+' 张图片，跳过已有项目 '+result.skipped+' 个')
    await load()
  }catch(e){toastError(e)}finally{importing.value=false}
}

let stylePresetsFetchedAt = 0
let stylePresetsInflight = null
// 只保留启用中的风格预设；若当前选中风格已被禁用/删除，自动回退到第一个可用风格
async function refreshStylePresets(force = false) {
  if (!force && Date.now() - stylePresetsFetchedAt < 1500) return
  if (stylePresetsInflight) return stylePresetsInflight
  stylePresetsInflight = stylePresetAPI.list()
    .then((presets) => {
      const active = (presets || [])
        .filter(p => p.is_active !== false)
        .sort((a, b) => (priorityStyles.get(a.value) ?? Infinity) - (priorityStyles.get(b.value) ?? Infinity))
      stylePresets.value = active
      stylePresetsFetchedAt = Date.now()
      if (active.length && !active.some(p => p.value === form.value.style)) {
        form.value.style = active[0].value
      }
      return active
    })
    .catch(() => {})
    .finally(() => { stylePresetsInflight = null })
  return stylePresetsInflight
}

let dramasFetchedAt = 0
async function load(silent = false) {
  if (!silent) loading.value = true
  try {
    const [res] = await Promise.all([dramaAPI.list(), refreshStylePresets(!silent)])
    dramas.value = (res.items || []).filter(d => !d.hidden_at)
    dramasFetchedAt = Date.now()
  } catch (e) {
    if (!silent) toastError(e)
  } finally {
    loading.value = false
  }
}

async function create() {
  if (creating.value || !form.value.title?.trim()) return
  creating.value = true
  const sample = withSample.value && chosenSample.value
  try {
    const d = await dramaAPI.create(form.value)
    if (sample) {
      try {
        const ep = await episodeAPI.create({ drama_id:d.id, title:sample.name })
        await episodeAPI.update(ep.id, { content:sample.source })
      } catch (e) {
        toastError(e)
      }
    }
    showCreate.value = false
    navigateTo(`/drama/${d.id}`)
  } catch (e) {
    toastError(e)
  } finally {
    creating.value = false
  }
}

async function confirmDelDrama() {
  const d = dramaToDelete.value
  if (!d) return
  try {
    deletingDrama.value = true
    await dramaAPI.del(d.id)
    toast.success(t('index.deleted'))
    dramaToDelete.value = null
    load()
  } catch (e) {
    toastError(e)
  } finally {
    deletingDrama.value = false
  }
}

function openDrama(d) {
  activeMenuId.value = null
  navigateTo(`/drama/${d.id}`)
}

function fmtDate(s) {
  if (!s) return ''
  const d = new Date(s)
  const now = new Date()
  const diff = now.getTime() - d.getTime()
  if (diff < 60000) return t('index.time.justNow')
  if (diff < 3600000) return t('index.time.minutesAgo', { n: Math.floor(diff / 60000) })
  if (diff < 86400000) return t('index.time.hoursAgo', { n: Math.floor(diff / 3600000) })
  if (diff < 604800000) return t('index.time.daysAgo', { n: Math.floor(diff / 86400000) })
  return d.toLocaleDateString(locale.value === 'zh' ? 'zh-CN' : locale.value, { month: 'short', day: 'numeric' })
}

onMounted(async () => {
  await load()
  if (new URLSearchParams(location.search).has("styles")) showCreate.value = true
})

// 从设置页（其它标签页 / bfcache 返回）切回启动台时同步最新启用的风格与项目列表（静默刷新，不闪骨架屏）
function refreshOnReturn() {
  if (document.visibilityState !== 'visible') return
  refreshStylePresets()
  if (Date.now() - dramasFetchedAt > 1500) load(true)
}
onMounted(() => {
  window.addEventListener('focus', refreshOnReturn)
  window.addEventListener('pageshow', refreshOnReturn)
  document.addEventListener('visibilitychange', refreshOnReturn)
})
onBeforeUnmount(() => {
  window.removeEventListener('focus', refreshOnReturn)
  window.removeEventListener('pageshow', refreshOnReturn)
  document.removeEventListener('visibilitychange', refreshOnReturn)
})

const INDEX_TOUR = [
  { element: '#__nuxt', titleKey: 'tour.index.welcome.title', descKey: 'tour.index.welcome.desc' },
  { element: '.nav-link[href="/settings"]', titleKey: 'tour.index.settings.title', descKey: 'tour.index.settings.desc', popoverSide: 'bottom' },
  { element: '.head-actions .btn-primary', titleKey: 'tour.index.create.title', descKey: 'tour.index.create.desc', popoverSide: 'bottom', popoverAlign: 'end' },
]
onMounted(() => setTimeout(() => autoTour('index', INDEX_TOUR, t), 600))
</script>

<style scoped>
.page {
  height: 100%;
  overflow-y: auto;
  padding: 26px 28px 56px;
  animation: fadeUp 0.25s var(--ease-out) both;
}

.gallery-container {
  width: 100%;
  display: flex;
  flex-direction: column;
  min-height: 100%;
}

/* === Clean Page Header === */
.gallery-hero {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 20px;
}

.hero-copy {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.launcher-title {
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.025em;
  line-height: 1.2;
  color: var(--text-0);
}

.launcher-sub {
  font-size: 13.5px;
  color: var(--text-2);
}

.head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

/* === Clean Filter & Search Toolbar === */
.floating-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 24px;
}

.search-pill {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 260px;
  height: 36px;
  padding: 0 12px;
  border-radius: var(--radius);
  background: var(--bg-0);
  border: 1px solid var(--border);
  flex-shrink: 0;
  transition: border-color 0.16s, box-shadow 0.16s;
}
.search-pill:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-bg);
}
.search-icon {
  color: var(--text-3);
  flex-shrink: 0;
}
.search-input {
  width: 100%;
  border: none;
  outline: none;
  background: transparent;
  color: var(--text-0);
  font-family: var(--font-body);
  font-size: 13px;
}
.search-input::placeholder { color: var(--text-3); }

.filter-pills {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: var(--radius);
  background: var(--overlay-track);
  overflow-x: auto;
}
.filter-pill {
  appearance: none;
  cursor: pointer;
  height: 30px;
  padding: 0 13px;
  border: none;
  border-radius: calc(var(--radius) - 2px);
  background: transparent;
  color: var(--text-2);
  font-size: 12.5px;
  font-weight: 550;
  white-space: nowrap;
  transition: all 0.16s var(--ease-out);
}
.filter-pill:hover { color: var(--text-0); }
.filter-pill.on {
  background: var(--seg-active-bg);
  color: var(--text-0);
  font-weight: 650;
  box-shadow: var(--shadow-xs);
}

.sort-select-wrap {
  margin-left: auto;
  width: 140px;
  flex-shrink: 0;
}

/* === Project Cards Grid === */
.project-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(270px, 1fr));
  gap: 20px;
}

.gallery-card {
  display: flex;
  flex-direction: column;
  border-radius: var(--radius-lg);
  background: var(--surface-raised);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-card);
  overflow: hidden;
  cursor: pointer;
  animation: fadeUp 0.25s var(--ease-out) both;
  transition: transform 0.2s var(--ease-out), box-shadow 0.2s var(--ease-out), border-color 0.2s var(--ease-out);
}
.gallery-card:hover {
  transform: translateY(-2px);
  border-color: var(--border-hover);
  box-shadow: var(--shadow-lift);
}
.gallery-card:focus-visible {
  outline: none;
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--button-focus);
}

.gallery-cover {
  position: relative;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-2);
  border-bottom: 1px solid var(--border-subtle);
}

.poster-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  transition: transform 0.35s var(--ease-out);
}
.gallery-card:hover .poster-img {
  transform: scale(1.03);
}

.art-monogram {
  font-size: 40px;
  font-weight: 750;
  color: var(--text-0);
  opacity: 0.22;
  user-select: none;
}

.status-wrap { position: absolute; top: 10px; left: 10px; z-index: 2; }
.glass-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 25px;
  padding: 0 10px;
  border: 1px solid rgba(255, 255, 255, 0.55);
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.86);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: #1d1d1f;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: var(--shadow-xs);
}
:root[data-theme="dark"] .glass-chip {
  background: rgba(28, 28, 30, 0.82);
  border-color: rgba(255, 255, 255, 0.14);
  color: #f5f5f7;
}

.status-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--text-3); }
.status-dot.on { background: var(--success); }
.status-dot.done { background: var(--accent); }

.more-wrap { position: absolute; top: 10px; right: 10px; z-index: 2; }
.glass-icon-btn {
  width: 28px;
  height: 28px;
  border-radius: 7px;
  border: 1px solid rgba(255, 255, 255, 0.55);
  background: rgba(255, 255, 255, 0.86);
  backdrop-filter: blur(12px);
  color: #1d1d1f;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.16s;
}
:root[data-theme="dark"] .glass-icon-btn {
  background: rgba(28, 28, 30, 0.82);
  border-color: rgba(255, 255, 255, 0.14);
  color: #f5f5f7;
}
.gallery-card:hover .cover-more,
.more-wrap:focus-within .cover-more { opacity: 1; }

.cover-ratio {
  position: absolute;
  right: 10px;
  bottom: 10px;
  padding: 2px 7px;
  border-radius: 5px;
  background: rgba(15, 23, 42, 0.65);
  color: #fff;
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 600;
}

.gallery-caption {
  padding: 13px 15px 14px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.caption-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
}
.project-name {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  color: var(--text-0);
}
.caption-time {
  font-size: 11.5px;
  color: var(--text-3);
  white-space: nowrap;
  flex-shrink: 0;
}
.caption-sub {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-2);
  overflow: hidden;
  white-space: nowrap;
}
.style-dot-label { color: var(--accent-text); font-weight: 600; }
.caption-sep { color: var(--text-3); }

/* Skeleton */
.skeleton-card { border-radius: var(--radius-lg); background: var(--surface-raised); border: 1px solid var(--border); overflow: hidden; }
.skeleton-cover { aspect-ratio: 16 / 9; background: var(--bg-2); animation: skeleton-pulse 1.4s ease-in-out infinite alternate; }
.skeleton-body { padding: 14px; display: grid; gap: 8px; }
.skeleton-line { height: 12px; border-radius: 6px; background: var(--bg-2); animation: skeleton-pulse 1.4s ease-in-out infinite alternate; }
.skeleton-line.w-60 { width: 60%; }
.skeleton-line.w-40 { width: 40%; }
@keyframes skeleton-pulse { to { opacity: 0.5; } }

/* Empty State */
.empty-canvas {
  flex: 1;
  min-height: 320px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  border-radius: var(--radius-lg);
  border: 1px dashed var(--border-strong);
  background: var(--surface-raised);
  text-align: center;
}
.empty-orb {
  width: 56px;
  height: 56px;
  border-radius: 14px;
  background: var(--accent-bg);
  color: var(--accent);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 4px;
}
.empty-title { font-size: 16px; font-weight: 650; color: var(--text-0); }
.empty-desc { font-size: 13px; color: var(--text-2); max-width: 300px; line-height: 1.6; }

/* Create Dialog */
.use-sample {display:flex;gap:6px;align-items:center;margin-right:auto;font-size:13px;cursor:pointer}
.use-sample input {accent-color:var(--accent)}
@media(max-width:550px){.dialog-foot{flex-wrap:wrap}.use-sample{width:100%}}
.create-dialog { width: 1080px; max-height: calc(100dvh - 32px); display:flex; flex-direction:column; max-width: calc(100vw - 32px); }
.dialog-head-copy { display: flex; flex-direction: column; gap: 2px; }
.dialog-desc { font-size: 12.5px; color: var(--text-2); }
.modal-icon {
  width: 40px;
  height: 40px;
  flex: 0 0 auto;
  border-radius: 10px;
  background: var(--accent-bg);
  color: var(--accent);
  display: flex;
  align-items: center;
  justify-content: center;
}
.dialog-form { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.dialog-body {display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:12px;overflow-y:auto;min-height:0}.dialog-body :deep(.picker){grid-column:1/-1;min-width:0}@media(max-width:700px){.dialog-body{display:flex;flex-direction:column}}
.field { display: flex; flex-direction: column; gap: 6px; }
.field-label { font-size: 12.5px; font-weight: 600; color: var(--text-1); }
.required { color: var(--error); }
.field-hint { font-size: 11.5px; color: var(--text-3); line-height: 1.5; }

@media (max-width: 860px) {
  .page { padding: 20px 16px 40px; }
  .gallery-hero { flex-wrap: wrap; }
  .floating-toolbar { flex-wrap: wrap; }
  .search-pill { width: 100%; }
  .sort-select-wrap { margin-left: 0; }
  .project-grid { grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 16px; }
  .cover-more { opacity: 1; }
}
</style>
