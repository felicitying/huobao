<template>
  <article class="sb-seg-card" :class="{ 'is-editing': editing }">
    <header class="sb-seg-head">
      <div class="sb-seg-title">
        <span class="sb-seg-name">{{ t('episode.sbOut.segment', { n: card.no }) }}</span>
        <span class="sb-seg-time mono">{{ card.rangeLabel }}</span>
        <template v-if="editing">
          <span class="sb-seg-editing-badge">
            <Pencil :size="11" />
            {{ t('episode.sbOut.editBadge') }}
          </span>
        </template>
        <template v-else>
          <span v-if="card.title" class="sb-seg-tag">{{ card.title }}</span>
          <span class="sb-seg-tag">{{ t('episode.sbOut.durationSec', { n: card.durationSec }) }}</span>
        </template>
      </div>
      <div class="sb-seg-actions">
        <template v-if="!editing">
          <button
            v-if="canEdit"
            type="button"
            class="sb-seg-act"
            :title="t('episode.sbOut.editHint')"
            @click="startEdit"
          >
            <Pencil :size="12" />
            {{ t('episode.sbOut.edit') }}
          </button>
          <span v-else class="sb-seg-readonly" :title="t('episode.sbOut.readonlyHint')">
            <Lock :size="11" />
            {{ t('episode.sbOut.readonlyBadge') }}
          </span>
          <button
            type="button"
            class="sb-seg-act"
            @click="$emit('copy', card)"
          >
            <Copy :size="12" />
            {{ t('episode.sbOut.copy') }}
          </button>
        </template>
      </div>
    </header>

    <form
      v-if="editing"
      class="sb-edit-form"
      :aria-label="t('episode.sbOut.editTitle', { n: card.no })"
      @submit.prevent="saveEdit"
    >
      <div class="sb-edit-grid">
        <label class="sb-edit-field">
          <span class="sb-edit-label">{{ t('episode.sbOut.fieldTitle') }}</span>
          <input
            v-model="draft.title"
            name="title"
            class="input sb-edit-input"
            type="text"
            :placeholder="t('episode.sbOut.fieldTitlePlaceholder')"
            :disabled="saving"
          />
        </label>
        <label class="sb-edit-field is-duration">
          <span class="sb-edit-label">{{ t('episode.sbOut.fieldDuration') }}</span>
          <template v-if="durationLocked">
            <div class="sb-edit-locked" :title="t('episode.sbOut.durationLocked', { s: lockedDurationLabel })">
              <input class="input sb-edit-input" name="duration" type="number" :value="lockedDurationLabel" disabled />
              <span class="sb-edit-locked-tag">
                <Lock :size="11" />
                {{ t('episode.sbOut.durationLockedBadge', { s: lockedDurationLabel }) }}
              </span>
            </div>
            <span class="sb-edit-hint">{{ t('episode.sbOut.durationLocked', { s: lockedDurationLabel }) }}</span>
          </template>
          <input
            v-else
            v-model.number="draft.duration"
            name="duration"
            class="input sb-edit-input"
            type="number"
            min="1"
            step="1"
            :disabled="saving"
          />
        </label>
      </div>

      <div class="sb-edit-grid is-three">
        <label class="sb-edit-field">
          <span class="sb-edit-label">{{ t('episode.sbOut.fieldShotType') }}</span>
          <input
            v-model="draft.shot_type"
            name="shot_type"
            class="input sb-edit-input"
            type="text"
            :placeholder="t('episode.sbOut.fieldShotTypePlaceholder')"
            :disabled="saving"
          />
        </label>
        <label class="sb-edit-field">
          <span class="sb-edit-label">{{ t('episode.sbOut.fieldAngle') }}</span>
          <input
            v-model="draft.angle"
            name="angle"
            class="input sb-edit-input"
            type="text"
            :placeholder="t('episode.sbOut.fieldAnglePlaceholder')"
            :disabled="saving"
          />
        </label>
        <label class="sb-edit-field">
          <span class="sb-edit-label">{{ t('episode.sbOut.fieldMovement') }}</span>
          <input
            v-model="draft.movement"
            name="movement"
            class="input sb-edit-input"
            type="text"
            :placeholder="t('episode.sbOut.fieldMovementPlaceholder')"
            :disabled="saving"
          />
        </label>
      </div>

      <label class="sb-edit-field">
        <span class="sb-edit-label">{{ t('episode.sbOut.fieldResult') }}</span>
        <textarea
          v-model="draft.result"
          name="result"
          class="textarea sb-edit-textarea"
          rows="3"
          :placeholder="t('episode.sbOut.fieldResultPlaceholder')"
          :disabled="saving"
        />
        <span class="sb-edit-hint">{{ t('episode.sbOut.fieldResultHint') }}</span>
      </label>

      <label class="sb-edit-field">
        <span class="sb-edit-label">{{ t('episode.sbOut.fieldDescription') }}</span>
        <textarea
          v-model="draft.description"
          name="description"
          class="textarea sb-edit-textarea"
          rows="6"
          :placeholder="t('episode.sbOut.fieldDescriptionPlaceholder')"
          :disabled="saving"
        />
        <span class="sb-edit-hint">{{ t('episode.sbOut.fieldDescriptionHint') }}</span>
      </label>

      <label class="sb-edit-field">
        <span class="sb-edit-label">{{ t('episode.sbOut.fieldAtmosphere') }}</span>
        <textarea
          v-model="draft.atmosphere"
          name="atmosphere"
          class="textarea sb-edit-textarea"
          rows="2"
          :placeholder="t('episode.sbOut.fieldAtmospherePlaceholder')"
          :disabled="saving"
        />
      </label>

      <label class="sb-edit-field">
        <span class="sb-edit-label">{{ t('episode.sbOut.fieldVideoPrompt') }}</span>
        <textarea
          v-model="draft.video_prompt"
          name="video_prompt"
          class="textarea sb-edit-textarea"
          rows="6"
          :placeholder="t('episode.sbOut.fieldVideoPromptPlaceholder')"
          :disabled="saving"
        />
        <span class="sb-edit-hint">{{ t('episode.sbOut.fieldVideoPromptHint') }}</span>
      </label>

      <p v-if="errorText" class="sb-edit-error">{{ errorText }}</p>

      <div class="sb-edit-foot">
        <span class="sb-edit-foot-tip">{{ t('episode.sbOut.editSyncHint') }}</span>
        <button type="button" class="btn btn-sm" :disabled="saving" @click="cancelEdit">
          {{ t('episode.sbOut.cancel') }}
        </button>
        <button type="submit" class="btn btn-primary btn-sm sb-edit-save-btn" :disabled="saving">
          <Loader2 v-if="saving" :size="12" class="animate-spin" />
          <Check v-else :size="12" />
          {{ saving ? t('episode.sbOut.saving') : t('episode.sbOut.save') }}
        </button>
      </div>
    </form>

    <template v-else>
      <div v-if="card.hasOverall" class="sb-overall">
        <div class="sb-overall-title">{{ t('episode.sbOut.overall') }}</div>
        <div v-if="card.characters.length" class="sb-overall-line">
          <b>{{ t('episode.sbOut.characters') }}：</b><span>{{ card.characters.join('、') }}</span>
        </div>
        <div v-if="card.sceneText" class="sb-overall-line">
          <b>{{ t('episode.sbOut.scene') }}：</b><span>{{ card.sceneText }}</span>
        </div>
        <div v-if="card.props.length" class="sb-overall-line">
          <b>{{ t('episode.sbOut.props') }}：</b><span>{{ card.props.join('、') }}</span>
        </div>
        <div v-if="card.resultLabels?.people" class="sb-overall-line">
          <b>{{ t('episode.sbOut.people') }}：</b><span>{{ card.resultLabels.people }}</span>
        </div>
        <div v-if="card.resultLabels?.blocking" class="sb-overall-line">
          <b>{{ t('episode.sbOut.blocking') }}：</b><span>{{ card.resultLabels.blocking }}</span>
        </div>
        <div v-if="card.resultLabels?.statusCard" class="sb-overall-line">
          <b>{{ t('episode.sbOut.statusCard') }}：</b><span>{{ card.resultLabels.statusCard }}</span>
        </div>
      </div>

      <div v-if="card.introSegments.length" class="sb-shot is-intro">
        <template v-for="(seg, si) in card.introSegments" :key="`intro-${si}`">
          <div v-if="seg.type === 'desc'" class="sb-shot-desc">
            <b v-if="si === firstDescIndex(card.introSegments)">{{ t('episode.sbOut.desc') }}：</b>{{ seg.text }}
          </div>
          <div v-else class="sb-dialogue">
            <span class="sb-dlg-tag">{{ t('episode.sbOut.dialogue') }}</span>
            <span class="sb-dlg-text"><b>{{ seg.speaker }}</b>：{{ seg.line }}</span>
          </div>
        </template>
      </div>

      <template v-if="card.shots.length">
        <div v-for="shot in card.shots" :key="shot.label" class="sb-shot">
          <div class="sb-shot-head">
            <span class="sb-shot-icon"><Clapperboard :size="11" /></span>
            <span class="sb-shot-name">{{ t('episode.sbOut.shot', { n: shot.label }) }}</span>
            <span class="sb-shot-time mono">{{ t('episode.sbOut.shotTime', { start: shot.startText, end: shot.endText }) }}</span>
            <span v-if="shot.lens" class="sb-shot-lens">{{ shot.lens }}</span>
          </div>
          <template v-for="(seg, si) in shot.segments" :key="si">
            <div v-if="seg.type === 'desc'" class="sb-shot-desc">
              <b v-if="si === firstDescIndex(shot.segments)">{{ t('episode.sbOut.desc') }}：</b>{{ seg.text }}
            </div>
            <div v-else class="sb-dialogue">
              <span class="sb-dlg-tag">{{ t('episode.sbOut.dialogue') }}</span>
              <span class="sb-dlg-text"><b>{{ seg.speaker }}</b>：{{ seg.line }}</span>
            </div>
          </template>
        </div>
      </template>
      <div v-else-if="!card.introSegments.length" class="sb-shot-desc is-empty">{{ t('episode.sbOut.noDescription') }}</div>

      <footer v-if="card.atmosphere || card.footLens" class="sb-seg-foot">
        <span v-if="card.atmosphere" class="sb-seg-atm">{{ t('episode.sbOut.atmosphere') }}：{{ card.atmosphere }}</span>
        <span v-if="card.footLens" class="sb-seg-lens">{{ card.footLens }}</span>
      </footer>
    </template>
  </article>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Check, Clapperboard, Copy, Loader2, Lock, Pencil } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { storyboardAPI } from '~/composables/useApi'
import { toastError } from '~/composables/useToast'
import { buildStoryboardEditPayload, storyboardToEditDraft } from '~/utils/storyboard-display'

const props = withDefaults(defineProps<{
  card: Record<string, any>
  editable?: boolean
  durationLocked?: boolean
  lockedDuration?: number | null
}>(), {
  editable: true,
  durationLocked: false,
  lockedDuration: null,
})

const emit = defineEmits<{
  (e: 'copy', card: Record<string, any>): void
  (e: 'saved', detail: { id: number; payload: Record<string, any> }): void
}>()

const { t } = useI18n()

const editing = ref(false)
const saving = ref(false)
const errorText = ref('')
const draft = ref<Record<string, any>>({})

const canEdit = computed(() => Boolean(props.editable && props.card?.id != null))
const lockedDurationLabel = computed(() => {
  const n = Number(props.lockedDuration)
  return Number.isFinite(n) && n > 0 ? n : (draft.value.duration || props.card?.durationSec || 10)
})

watch(() => props.editable, (v) => {
  if (!v) cancelEdit()
})

function startEdit() {
  if (!canEdit.value || saving.value) return
  draft.value = storyboardToEditDraft(props.card, {
    durationLocked: props.durationLocked,
    lockedDuration: props.lockedDuration,
  })
  errorText.value = ''
  editing.value = true
}

function cancelEdit() {
  if (saving.value) return
  editing.value = false
  errorText.value = ''
  draft.value = {}
}

async function saveEdit() {
  if (saving.value || !props.card?.id) return
  const { payload, error } = buildStoryboardEditPayload(draft.value, {
    durationLocked: Boolean(props.durationLocked),
  })
  if (error || !payload) {
    errorText.value = t('episode.sbOut.durationInvalid')
    toast.error(errorText.value)
    return
  }
  errorText.value = ''
  saving.value = true
  try {
    await storyboardAPI.update(props.card.id, payload)
    emit('saved', { id: props.card.id, payload })
    editing.value = false
    draft.value = {}
    toast.success(t('episode.sbOut.saved'))
  } catch (e) {
    toastError(e, { fallback: 'episode.sbOut.saveFailed' })
  } finally {
    saving.value = false
  }
}

function firstDescIndex(segments: Array<{ type: string }>) {
  return (segments || []).findIndex(seg => seg.type === 'desc')
}
</script>
