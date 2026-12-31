<template>
  <section class="card sb-output-card">
    <header class="sb-output-head">
      <div class="sb-output-head-main">
        <span class="pane-icon-box is-blue">
          <Film :size="15" />
        </span>
        <div class="sb-output-title-stack">
          <div class="sb-output-title-row">
            <strong class="sb-output-title">{{ t('episode.sbOut.title') }}</strong>
            <span class="sb-output-stat">{{ statText }}</span>
            <span v-if="optimized" class="sb-output-badge">
              <Sparkles :size="11" />
              {{ t('episode.sbOut.optimizedBadge') }}
            </span>
          </div>
          <span class="sb-output-sub">{{ t('episode.sbOut.subtitle') }}</span>
        </div>
      </div>
      <div class="sb-output-head-right">
        <div class="sb-tabs" role="tablist" :aria-label="t('episode.sbOut.tabListLabel')">
          <button
            type="button"
            role="tab"
            class="sb-tab"
            :class="{ on: tab === 'storyboard' }"
            :aria-selected="tab === 'storyboard'"
            @click="$emit('update:tab', 'storyboard')"
          >
            {{ t('episode.sbOut.tabStoryboard') }}
            <span v-if="storyboardList.length" class="sb-tab-count">{{ storyboardList.length }}</span>
          </button>
          <button
            type="button"
            role="tab"
            class="sb-tab"
            :class="{ on: tab === 'optimized' }"
            :aria-selected="tab === 'optimized'"
            @click="$emit('update:tab', 'optimized')"
          >
            {{ t('episode.sbOut.tabOptimized') }}
            <span v-if="optimized && optimizedList.length" class="sb-tab-count">{{ optimizedList.length }}</span>
          </button>
        </div>
        <button
          type="button"
          class="btn btn-sm sb-copy-all-btn"
          :disabled="!cards.length"
          @click="copyAll"
        >
          <Copy :size="12" />
          {{ t('episode.sbOut.copyAll') }}
        </button>
      </div>
    </header>

    <div v-if="isRunning" class="sb-run-banner">
      <Loader2 :size="14" class="animate-spin" />
      <span class="sb-run-text">{{ agentStepLabel || (isOptimizing ? t('episode.sb.optimizing') : t('episode.sb.breaking')) }}</span>
    </div>

    <div v-if="tab === 'optimized' && optimized && cards.length" class="sb-opt-summary">
      <Sparkles :size="14" class="sb-opt-summary-icon" />
      <div class="sb-opt-summary-body">
        <div class="sb-opt-summary-line">
          <strong>{{ t('episode.sb.optimizeDone', { n: cards.length }) }}</strong>
          <span v-if="optimizedAtText" class="sb-opt-summary-time">{{ t('episode.sbOut.optimizedAt', { time: optimizedAtText }) }}</span>
        </div>
        <p v-if="optimizeSummary" class="sb-opt-summary-text">
          <b>{{ t('episode.sbOut.optimizeSummary') }}：</b>{{ optimizeSummary }}
        </p>
      </div>
      <button type="button" class="btn btn-sm sb-opt-snapshot-btn" @click="$emit('viewSnapshot')">
        <History :size="12" />
        {{ t('episode.sb.optimizeViewSnapshot') }}
      </button>
    </div>

    <div class="sb-output-scroll">
      <template v-if="cards.length">
        <StoryboardSegmentCard
          v-for="card in cards"
          :key="card.key"
          :card="card"
          :editable="editable"
          :duration-locked="Boolean(durationLocked)"
          :locked-duration="lockedDuration ?? null"
          @copy="copyCard"
          @saved="d => $emit('saved', d)"
        />
      </template>

      <div v-else-if="tab === 'storyboard' && optimized && originalLoading" class="sb-empty">
        <div class="sb-empty-icon is-blue"><Loader2 :size="22" class="animate-spin" /></div>
        <div class="sb-empty-title">{{ t('episode.sbOut.loadingOriginal') }}</div>
      </div>

      <div v-else-if="tab === 'optimized'" class="sb-empty">
        <div class="sb-empty-icon is-violet"><Sparkles :size="22" /></div>
        <div class="sb-empty-title">{{ isOptimizing ? t('episode.sb.optimizing') : t('episode.sbOut.emptyOptimizedTitle') }}</div>
        <p class="sb-empty-desc">
          {{ storyboardList.length ? t('episode.sbOut.emptyOptimizedDesc') : t('episode.sbOut.emptyOptimizedNeedStoryboard') }}
        </p>
        <button
          v-if="storyboardList.length"
          type="button"
          class="btn btn-primary btn-sm"
          :disabled="running"
          @click="$emit('optimizeStoryboards')"
        >
          <Loader2 v-if="isOptimizing" :size="13" class="animate-spin" />
          <Sparkles v-else :size="13" />
          {{ t('episode.sb.optimize') }}
        </button>
        <button
          v-else
          type="button"
          class="btn btn-primary btn-sm"
          :disabled="running"
          @click="$emit('startStoryboard')"
        >
          <Loader2 v-if="isBreaking" :size="13" class="animate-spin" />
          <Clapperboard v-else :size="13" />
          {{ t('episode.sb.start') }}
        </button>
      </div>

      <div v-else class="sb-empty">
        <div class="sb-empty-icon is-blue">
          <Loader2 v-if="isBreaking" :size="22" class="animate-spin" />
          <Clapperboard v-else :size="22" />
        </div>
        <div class="sb-empty-title">{{ isBreaking ? t('episode.sb.breaking') : t('episode.sbOut.emptyStoryboardTitle') }}</div>
        <p class="sb-empty-desc">{{ t('episode.sbOut.emptyStoryboardDesc') }}</p>
        <button
          v-if="!isBreaking"
          type="button"
          class="btn btn-primary btn-sm"
          :disabled="running"
          @click="$emit('startStoryboard')"
        >
          <Clapperboard :size="13" />
          {{ t('episode.sb.start') }}
        </button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { Clapperboard, Copy, Film, History, Loader2, Sparkles } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import StoryboardSegmentCard from '~/components/episode/StoryboardSegmentCard.vue'
import {
  buildAllCopyText,
  buildSegmentCopyText,
  buildStoryboardCards,
  formatOptimizedAt,
} from '~/utils/storyboard-display'

const props = defineProps<{
  tab: 'storyboard' | 'optimized'
  storyboardList: any[]
  optimizedList: any[]
  optimized: boolean
  optimizeSummary?: string
  optimizedAt?: string
  chars?: any[]
  scenes?: any[]
  propItems?: any[]
  running: boolean
  runningType: string | null
  agentStepLabel: string
  originalLoading?: boolean
  targetCount?: number | null
  segmentDuration?: number | null
  durationLocked?: boolean
  lockedDuration?: number | null
}>()

defineEmits<{
  (e: 'update:tab', tab: 'storyboard' | 'optimized'): void
  (e: 'startStoryboard'): void
  (e: 'optimizeStoryboards'): void
  (e: 'viewSnapshot'): void
  (e: 'saved', detail: { id: number; payload: Record<string, any> }): void
}>()

const { t } = useI18n()

const activeList = computed(() => (props.tab === 'optimized' ? props.optimizedList : props.storyboardList))
// 已优化时「分镜」tab 展示优化前快照（只读）；「镜头优化」tab 与未优化时展示当前分镜（可原地编辑）
const editable = computed(() => props.tab === 'optimized' || !props.optimized)
const cards = computed(() => buildStoryboardCards(activeList.value, {
  chars: props.chars || [],
  scenes: props.scenes || [],
  props: props.propItems || [],
}))
const totalDuration = computed(() => Math.round(cards.value.reduce((sum, c) => sum + c.durationSec, 0) * 10) / 10)
const statText = computed(() => {
  const target = props.targetCount
  if (cards.value.length) {
    if (target) {
      const key = target === cards.value.length ? 'episode.sbOut.statTarget' : 'episode.sbOut.statTargetMismatch'
      return t(key, { target, n: cards.value.length, dur: totalDuration.value })
    }
    return t('episode.sbOut.stat', { n: cards.value.length, dur: totalDuration.value })
  }
  if (target) return t('episode.sbOut.statTargetEmpty', { target })
  if (props.tab === 'optimized' && !props.optimized) return t('episode.sbOut.statOptimizedEmpty')
  return t('episode.sbOut.statEmpty')
})
const isBreaking = computed(() => Boolean(props.running && props.runningType === 'storyboard_breaker'))
const isOptimizing = computed(() => Boolean(props.running && props.runningType === 'storyboard_optimizer'))
const isRunning = computed(() => isBreaking.value || isOptimizing.value)
const optimizedAtText = computed(() => formatOptimizedAt(props.optimizedAt || ''))

const copyLabels = computed(() => ({
  segment: t('episode.sbOut.segment', { n: '{n}' }),
  overall: t('episode.sbOut.overall'),
  characters: t('episode.sbOut.characters'),
  scene: t('episode.sbOut.scene'),
  props: t('episode.sbOut.props'),
  people: t('episode.sbOut.people'),
  blocking: t('episode.sbOut.blocking'),
  statusCard: t('episode.sbOut.statusCard'),
  atmosphere: t('episode.sbOut.atmosphere'),
  shot: t('episode.sbOut.shot', { n: '{n}' }),
  shotTime: t('episode.sbOut.shotTime', { start: '{start}', end: '{end}' }),
  desc: t('episode.sbOut.desc'),
  dialogue: t('episode.sbOut.dialogue'),
}))

async function writeClipboard(text: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch { /* 降级到 execCommand */ }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

async function copyCard(card: Record<string, any>) {
  const ok = await writeClipboard(buildSegmentCopyText(card, copyLabels.value))
  if (ok) toast.success(t('episode.sbOut.copiedSegment', { n: card.no }))
  else toast.error(t('episode.sbOut.copyFailed'))
}

async function copyAll() {
  if (!cards.value.length) return
  const ok = await writeClipboard(buildAllCopyText(cards.value, copyLabels.value))
  if (ok) toast.success(t('episode.sbOut.copiedAll', { n: cards.value.length }))
  else toast.error(t('episode.sbOut.copyFailed'))
}
</script>
