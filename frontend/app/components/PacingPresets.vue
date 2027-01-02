<script setup>
import { computed } from 'vue'
const props = defineProps({ seconds: Number, count: [Number, String], words: Number })
defineEmits(['apply'])
const total = computed(() => props.seconds && Number.isInteger(+props.count) && +props.count > 0 && +props.count <= 99 ? props.seconds * props.count : 0)
const episodes = computed(() => Math.max(1, Math.round((props.words || 3000) / 1500)))
</script>

<template>
  <section class="pacing">
    <div>
      <strong>单集节奏</strong>
      <span>{{ total ? total + ' 秒' : 'AI 匹配' }}</span>
    </div>
    <div>
      <button v-for="d in [15, 30]" :key="d" type="button" class="btn btn-sm"
        :aria-pressed="seconds === d && +count === 90 / d"
        @click="$emit('apply', d)">{{ d === 15 ? '标准' : '长段' }} · {{ d }} 秒 × {{ 90 / d }} 段</button>
    </div>
    <small>{{ words || 3000 }} 字按标准节奏建议约 {{ episodes }} 集，共 {{ episodes * 6 }} 段、{{ episodes * 18 }}～{{ episodes * 24 }} 个子镜头。按情节转折分集，本次只设置当前集。</small>
    <small v-if="words">修改段数后请重新分镜。只调整时长或动作可用「分镜优化」。</small>
  </section>
</template>

<style scoped>
.pacing { display: grid; gap: 9px; margin-bottom: 14px; padding: 12px; background: color-mix(in srgb, currentColor 4%, transparent); border-radius: 12px; font-size: 13px }
.pacing div { display:flex; gap:8px; align-items:center; flex-wrap:wrap }
.pacing span { margin-left:auto; font-variant-numeric:tabular-nums }
.pacing button { flex:1; min-width:135px; justify-content:center }
.pacing button[aria-pressed=true] { color:white; background:var(--accent, #0869cc) }
.pacing small { font-size:12px; line-height:1.55; opacity:.8 }
</style>
