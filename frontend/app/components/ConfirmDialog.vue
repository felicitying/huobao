<template>
  <Teleport to="body">
    <div v-if="open" class="overlay" :class="{ 'is-elevated': elevated }" @click.self="onCancel">
      <div class="dialog confirm-dialog" :class="{ 'has-choice': hasSecondary }" role="alertdialog" aria-modal="true" :aria-label="effectiveTitle">
        <div class="confirm-icon">
          <Trash2 :size="20" :stroke-width="1.8" />
        </div>
        <h2 class="confirm-title">{{ effectiveTitle }}</h2>
        <p class="confirm-message">{{ message }}</p>
        <div class="confirm-actions" :class="{ 'is-choice': hasSecondary }">
          <button type="button" class="btn" :disabled="busy" @click="onCancel">{{ t('common.cancel') }}</button>
          <button v-if="hasSecondary" type="button" class="btn confirm-secondary-btn" :disabled="busy" @click="onSecondary">
            <Loader2 v-if="secondaryLoading" :size="13" class="animate-spin" />
            {{ secondaryLoading ? effectiveSecondaryLoadingText : secondaryText }}
          </button>
          <button type="button" class="btn confirm-danger-btn" :disabled="busy" @click="onConfirm">
            <Loader2 v-if="loading" :size="13" class="animate-spin" />
            {{ loading ? effectiveLoadingText : effectiveConfirmText }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { Trash2, Loader2 } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const props = defineProps({
  open: { type: Boolean, default: false },
  // 缺省回退组件内 t()，调用方仍可显式覆盖
  title: { type: String, default: '' },
  message: { type: String, default: '' },
  confirmText: { type: String, default: '' },
  loadingText: { type: String, default: '' },
  loading: { type: Boolean, default: false },
  secondaryText: { type: String, default: '' },
  secondaryLoadingText: { type: String, default: '' },
  secondaryLoading: { type: Boolean, default: false },
  elevated: { type: Boolean, default: false },
})

const emit = defineEmits(['confirm', 'cancel', 'secondary'])

const effectiveTitle = computed(() => props.title || t('components.confirmDialog.title'))
const effectiveConfirmText = computed(() => props.confirmText || t('common.delete'))
const effectiveLoadingText = computed(() => props.loadingText || t('common.deleteLoading'))
const effectiveSecondaryLoadingText = computed(() => props.secondaryLoadingText || props.secondaryText)
const hasSecondary = computed(() => Boolean(props.secondaryText))
const busy = computed(() => props.loading || props.secondaryLoading)

function onCancel() {
  if (!busy.value) emit('cancel')
}
function onConfirm() {
  if (!busy.value) emit('confirm')
}
function onSecondary() {
  if (!busy.value) emit('secondary')
}

function onKeydown(e) {
  if (e.key === 'Escape') onCancel()
  if (e.key === 'Enter' && !hasSecondary.value) onConfirm()
}

watch(() => props.open, (v) => {
  if (v) window.addEventListener('keydown', onKeydown)
  else window.removeEventListener('keydown', onKeydown)
})

onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<style scoped>
.overlay.is-elevated { z-index: 130; }
.confirm-dialog {
  width: 400px;
  max-width: calc(100vw - 48px);
  padding: 26px 24px 20px;
  align-items: center;
  text-align: center;
}
.confirm-icon {
  width: 46px;
  height: 46px;
  border-radius: 12px;
  background: var(--action-danger-bg);
  border: 1px solid rgba(239, 68, 68, 0.25);
  color: var(--action-danger);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 14px;
}
.confirm-title {
  font-size: 15.5px;
  font-weight: 650;
  letter-spacing: -0.01em;
  color: var(--text-0);
}
.confirm-message {
  margin-top: 8px;
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--text-2);
  max-width: 320px;
  word-break: break-word;
}
.confirm-dialog.has-choice { width: 460px; }
.confirm-actions {
  display: flex;
  gap: 10px;
  width: 100%;
  margin-top: 22px;
}
.confirm-actions.is-choice { gap: 8px; }
.confirm-actions .btn { flex: 1; }
.confirm-actions.is-choice .btn { padding: 0 8px; }
.confirm-secondary-btn {
  background: var(--action-primary);
  border-color: transparent;
  color: var(--on-accent);
}
.confirm-secondary-btn:hover:not(:disabled) {
  background: var(--action-primary-hover);
  border-color: transparent;
  color: var(--on-accent);
}
.confirm-danger-btn {
  background: var(--action-danger);
  border-color: transparent;
  color: var(--on-accent);
}
.confirm-danger-btn:hover { background: var(--action-danger-solid-hover); border-color: transparent; color: var(--on-accent); }
.confirm-danger-btn:disabled { opacity: 0.6; }
</style>
