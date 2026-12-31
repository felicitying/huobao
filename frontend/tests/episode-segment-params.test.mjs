import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  VIDEO_SEGMENT_DURATIONS,
  resolveVideoDurationPolicy,
  planVideoParts,
  formatPartsDuration,
  buildTimelineGrid,
} from '../app/utils/video-duration.js'
import { parseVideoPromptSegments, assignShotTimeRanges } from '../app/utils/storyboard-display.js'

const read = (relPath) => readFileSync(new URL(relPath, import.meta.url), 'utf8')
const detail = read('../app/views/drama/detail.vue')
const episode = read('../app/views/drama/episode.vue')
const scriptPanel = read('../app/components/episode/StageScriptPanel.vue')
const outputPanel = read('../app/components/episode/StoryboardOutputPanel.vue')
const dialogs = read('../app/components/episode/EpisodeDialogs.vue')
const taskDrawer = read('../app/components/episode/EpisodeTaskDrawer.vue')
const useAgent = read('../app/composables/useAgent.ts')
const useApi = read('../app/composables/useApi.ts')
const locales = Object.fromEntries(
  ['zh', 'en', 'ja', 'ko'].map(lang => [lang, JSON.parse(read(`../app/locales/${lang}.json`))]),
)
const get = (obj, key) => key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj)

test('video duration policy and split plan match the backend table', () => {
  assert.deepEqual([...VIDEO_SEGMENT_DURATIONS], [10, 15, 30, 45])
  assert.deepEqual(buildTimelineGrid(10), [3, 6, 10])
  assert.deepEqual(buildTimelineGrid(15), [3, 6, 9, 12, 15])

  const agnes = resolveVideoDurationPolicy({ protocol: 'agnes', model: 'agnes-video-2.5' })
  assert.deepEqual([agnes.min, agnes.max, agnes.mode], [4, 12, 'range'])
  assert.equal(resolveVideoDurationPolicy({ protocol: 'volcengine', model: 'doubao-seedance-2-0' }).max, 15)
  assert.equal(resolveVideoDurationPolicy({ protocol: 'volcengine', model: 'doubao-seedance-2-5-pro' }).max, 30)
  assert.equal(resolveVideoDurationPolicy({ protocol: 'minimax', model: 'MiniMax-H3-Fire' }).max, 30)
  assert.equal(resolveVideoDurationPolicy({ protocol: 'minimax', model: 'MiniMax-H3-Max' }).max, 15)
  assert.equal(resolveVideoDurationPolicy({ protocol: 'minimax', model: 'MiniMax-H3' }).max, 15)
  assert.equal(resolveVideoDurationPolicy({ protocol: 'aliyun', model: 'wan3.0-video' }).max, 30)
  assert.equal(resolveVideoDurationPolicy({ protocol: 'aliyun', model: 'happywan' }).max, 45)
  assert.equal(resolveVideoDurationPolicy({ protocol: 'sandai', model: 'magi-2' }).max, 30)
  const catalog = resolveVideoDurationPolicy({ protocol: 'hxyyds', catalogSeconds: [10, 5] })
  assert.deepEqual([catalog.mode, catalog.supported], ['catalog', [5, 10]])
  const passthrough = resolveVideoDurationPolicy({ protocol: 'unknown', model: 'x' })
  assert.deepEqual([passthrough.mode, passthrough.max], ['passthrough', null])

  const lengths = (policy, dur) => planVideoParts(dur, policy).parts.map(p => p.duration)
  assert.deepEqual(lengths(agnes, 10), [10])
  assert.deepEqual(lengths(agnes, 15), [9, 6])
  assert.deepEqual(lengths(agnes, 30), [12, 9, 9])
  assert.deepEqual(lengths(agnes, 45), [12, 12, 12, 9])
  const max15 = resolveVideoDurationPolicy({ protocol: 'minimax', model: 'MiniMax-H3' })
  assert.deepEqual(lengths(max15, 30), [15, 15])
  assert.deepEqual(lengths(max15, 45), [15, 15, 15])
  const max30 = resolveVideoDurationPolicy({ protocol: 'aliyun', model: 'wan3.0-video' })
  assert.deepEqual(lengths(max30, 45), [30, 15])
  const happy = resolveVideoDurationPolicy({ protocol: 'aliyun', model: 'happywan' })
  assert.deepEqual(lengths(happy, 45), [45])
  assert.deepEqual(lengths(catalog, 15), [10, 5])
  assert.deepEqual(lengths(catalog, 45), [10, 10, 10, 10, 5])
  assert.deepEqual(lengths(passthrough, 45), [45])
  assert.equal(planVideoParts(15, agnes).needsSplit, true)
  assert.equal(planVideoParts(10, agnes).needsSplit, false)
  assert.equal(formatPartsDuration(planVideoParts(30, agnes).parts), '12s + 9s + 9s')
})

test('create episode dialog exposes segment duration and storyboard count with defaults', () => {
  assert.match(detail, /import BaseSelect from '~\/components\/BaseSelect\.vue'/)
  assert.match(detail, /t\('detail\.epCreate\.segmentDuration'\)/)
  assert.match(detail, /<BaseSelect v-model="newEpisodeSegmentDuration" :options="segmentDurationOptions"/)
  assert.match(detail, /\[10, 15, 30, 45\]\.map\(n => \(\{/)
  assert.match(detail, /const newEpisodeSegmentDuration = ref\(15\)/)
  assert.match(detail, /t\('detail\.epCreate\.storyboardCount'\)/)
  assert.match(detail, /<BaseSelect v-model="newEpisodeCountMode" :options="storyboardCountModeOptions"/)
  assert.match(detail, /const newEpisodeCountMode = ref\('auto'\)/)
  assert.match(detail, /const newEpisodeStoryboardCount = ref\(10\)/)
  assert.match(detail, /v-if="newEpisodeCountMode === 'fixed'"/)
  assert.match(detail, /type="number"[\s\S]*?min="1"[\s\S]*?max="99"/)
  assert.match(detail, /segment_duration_sec: newEpisodeSegmentDuration\.value/)
  assert.match(detail, /storyboard_count: newEpisodeCountValue\.value/)
  assert.match(detail, /:disabled="creatingEpisode \|\| !newEpisodeParamsValid"/)
  const openBody = detail.slice(detail.indexOf('function openAddEpisode()'), detail.indexOf('async function addEpisode()'))
  assert.match(openBody, /newEpisodeSegmentDuration\.value = 15/)
  assert.match(openBody, /newEpisodeCountMode\.value = 'auto'/)
  assert.match(openBody, /newEpisodeStoryboardCount\.value = 10/)
  // 创建弹窗不预拉 AI 配置
  assert.doesNotMatch(detail, /aiConfigAPI\.list\(\)[\s\S]{0,200}openAddEpisode/)
})

test('episode workbench shows params pill, editable dialog and locked read-only duration', () => {
  assert.match(scriptPanel, /segmentDuration\?: number \| null/)
  assert.match(scriptPanel, /storyboardCount\?: number \| null/)
  assert.match(scriptPanel, /\(e: 'openParams'\): void/)
  assert.match(scriptPanel, /@click="\$emit\('openParams'\)"/)
  assert.match(scriptPanel, /ep-param-pill/)
  assert.match(scriptPanel, /episode\.params\.pillDuration/)
  assert.match(scriptPanel, /episode\.params\.pillCount/)

  assert.match(episode, /:segment-duration="episodeSegmentDuration"/)
  assert.match(episode, /:storyboard-count="episodeStoryboardCount"/)
  assert.match(episode, /@open-params="openEpisodeParams"/)
  assert.match(episode, /const episodeSegmentDuration = computed\(\(\) => \{/)
  assert.match(episode, /const episodeStoryboardCount = computed\(\(\) => \{/)
  assert.match(episode, /const episodeDurationLocked = computed\(\(\) => episodeSegmentDuration\.value != null\)/)
  assert.match(episode, /VIDEO_SEGMENT_DURATIONS\.includes\(n\) \? n : null/)

  // 参数弹窗与 PUT 保存
  assert.match(episode, /v-if="episodeParamsDialog\.open"/)
  assert.match(episode, /t\('episode\.params\.title'\)/)
  assert.match(episode, /episodeParamsDurationOptions/)
  assert.match(episode, /episodeParamsCountModeOptions/)
  assert.match(episode, /segment_duration_sec: VIDEO_SEGMENT_DURATIONS\.includes\(d\) \? d : null/)
  assert.match(episode, /storyboard_count: episodeParamsDialog\.value\.countMode === 'fixed' \? Number\(episodeParamsCountValue\.value\) : null/)
  assert.match(episode, /await episodeAPI\.update\(epId\.value, payload\)/)
  assert.match(episode, /toast\.success\(t\('episode\.params\.saved'\)\)/)

  // STEP 03 锁定集：只读胶囊，不再允许单集改时长
  const pillStart = episode.indexOf('v-if="episodeDurationLocked" class="video-duration-pill is-locked"')
  assert.ok(pillStart > 0, 'locked duration pill should exist')
  const pillBlock = episode.slice(pillStart, episode.indexOf('v-else class="video-duration-pill"', pillStart))
  assert.match(pillBlock, /t\('episode\.params\.lockedBadge'\)/)
  assert.match(pillBlock, /@click="openEpisodeParams"/)
  assert.doesNotMatch(pillBlock, /<input/)
  assert.match(episode, /if \(episodeDurationLocked\.value\) return\r?\n  const min = minVideoDuration\.value/)
  assert.match(episode, /const selectedVideoSplit = computed\(\(\) => planForDuration\(effectiveVideoDuration\.value\)\)/)
  assert.match(episode, /async function ensureVideoPlan\(duration\)/)
  assert.match(episode, /taskAPI\.videoPlan\(\{/)
  assert.match(episode, /t\('episode\.vid\.splitPreview'/)
  assert.match(episode, /t\('episode\.vid\.splitUnknown'/)
})

test('agent messages and constraint check carry episode segment params', () => {
  assert.match(episode, /function episodeParamsBrief\(\)/)
  assert.match(episode, /function breakdownConstraintText\(\)/)
  assert.match(episode, /function optimizeConstraintText\(\)/)
  const rewriteBody = episode.slice(episode.indexOf('async function doRewrite()'), episode.indexOf('async function skipRewrite()'))
  assert.match(rewriteBody, /episodeParamsBrief\(\)/)
  assert.match(rewriteBody, /runAgent\('script_rewriter'/)
  const breakdownBody = episode.slice(episode.indexOf('async function doBreakdown()'), episode.indexOf('/** 拆分完成后刷新'))
  assert.match(breakdownBody, /breakdownConstraintText\(\)/)
  assert.match(breakdownBody, /constraintCheck\.value = null/)
  const optimizeBody = episode.slice(episode.indexOf('async function optimizeStoryboards()'), episode.indexOf('async function onOptimizeDone(result)'))
  assert.match(optimizeBody, /optimizeConstraintText\(\)/)
  assert.match(optimizeBody, /10\/15\/30\/45 秒四档/)
  const promptBody = episode.slice(episode.indexOf('async function genVideoPrompt(sb)'), episode.indexOf('function sleep(ms)'))
  assert.match(promptBody, /episodeParamsBrief\(\)/)
  assert.match(promptBody, /按完整 \$\{sb\.duration \|\| 10\} 秒时间轴每 3 秒一行写满/)

  assert.match(episode, /async function onBreakdownDone\(result\)/)
  assert.match(episode, /agentLastDone\.value\?\.constraint_check/)
  assert.match(episode, /constraintCheck\.value = \(countMismatch \|\| mismatched\.length\)/)
  assert.match(episode, /v-if="constraintMismatch" class="constraint-banner"/)
  assert.match(episode, /t\('episode\.constraint\.rebreak'\)/)
  assert.match(episode, /@click="doBreakdown">\{\{ t\('episode\.constraint\.rebreak'\) \}\}/)
  assert.match(useAgent, /const lastDone = ref<any>\(null\)/)
  assert.match(useAgent, /lastDone\.value = parsed/)
  assert.match(useAgent, /if \(result\?\.constraint_check\) lastDone\.value = result/)
  assert.match(useAgent, /return \{ running, runningType, stepLabel, abort, run, lastDone \}/)
})

test('STEP 01/03 output and batch confirm show target count and split preview', () => {
  assert.match(outputPanel, /targetCount\?: number \| null/)
  assert.match(outputPanel, /segmentDuration\?: number \| null/)
  assert.match(outputPanel, /episode\.sbOut\.statTargetMismatch/)
  assert.match(outputPanel, /episode\.sbOut\.statTargetEmpty/)
  assert.match(scriptPanel, /:target-count="storyboardCount \?\? null"/)

  assert.match(dialogs, /batchVideoSplitSummary/)
  assert.match(dialogs, /episode\.vid\.confirmSplitValue/)
  assert.match(dialogs, /episode\.vid\.splitLine/)
  assert.match(dialogs, /episode\.vid\.confirmSplitNote/)
  assert.match(episode, /:batch-video-split-summary="batchVideoSplitSummary"/)
  assert.match(episode, /const batchVideoSplitSummary = computed\(\(\) => \{/)
  assert.match(episode, /const selectedVideoSplitHint = computed\(\(\) => \{/)

  // 分段任务行显示「分镜 #N · 分段 i/N」
  assert.match(episode, /t\('episode\.tasks\.splitPart'/)
  assert.match(episode, /splitGroup: t\.split_group \|\| ''/)
  assert.match(episode, /partIndex: Number\(t\.part_index\) \|\| 0/)
  assert.match(episode, /partTotal: Number\(t\.part_total\) \|\| 0/)
  assert.match(taskDrawer, /row\.targetLabel/)
  // 分段生成：提交后按组轮询，全部完成由后端拼接
  assert.match(episode, /if \(split && Number\(split\.part_count\) > 1\)/)
  assert.match(episode, /toast\.success\(t\('episode\.vid\.splitStarted', \{ n: split\.part_count \}\)\)/)
  assert.match(episode, /pollVideoGroup\(split, sb\.id\)/)
  assert.match(episode, /async function pollVideoGroup\(split, storyboardId\)/)
  assert.match(episode, /t\('episode\.vid\.splitDone'\)/)
  assert.match(episode, /t\('episode\.vid\.splitPartFailed'/)
  assert.match(episode, /function latestVideoGroupTasks\(id\)/)
  assert.match(episode, /latestVideoGroupTasks\(id\)\.some\(task => task\.status === 'failed'/)
  assert.match(episode, /const split = splitGroupForTask\(taskId\)/)
  assert.match(episode, /if \(split\) pollVideoGroup\(split, storyboardId\)/)
  assert.match(useApi, /videoPlan: \(data: \{ duration: number; config_id\?: number; model\?: string \}\) => api\.post\('\/tasks\/video-plan', data\)/)
})

test('all four locales define new segment parameter keys', () => {
  const epCreateKeys = [
    'segmentDuration', 'segmentDurationPlaceholder', 'segmentDurationHint', 'durationOption',
    'storyboardCount', 'storyboardCountPlaceholder', 'storyboardCountHint',
    'countAuto', 'countFixed', 'countInputPlaceholder', 'countInputHint', 'countInvalid',
  ]
  const paramsKeys = [
    'title', 'pillHint', 'pillDuration', 'pillDurationAuto', 'pillCount', 'pillCountAuto',
    'lockedBadge', 'lockedHint', 'segmentDuration', 'segmentDurationPlaceholder', 'segmentDurationHint',
    'durationAuto', 'storyboardCount', 'storyboardCountPlaceholder', 'storyboardCountHint',
    'countInputPlaceholder', 'countInputHint', 'countInvalid', 'applyNote', 'save', 'saving', 'saved',
  ]
  const constraintKeys = ['title', 'countMismatch', 'durationMismatch', 'rebreak', 'dismiss']
  const vidKeys = ['confirmSplit', 'confirmSplitValue', 'splitLine', 'confirmSplitNote', 'splitPreview', 'splitUnknown', 'splitStarted', 'splitDone', 'splitPartFailed']
  const sbOutKeys = ['statTarget', 'statTargetMismatch', 'statTargetEmpty']
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const data = locales[lang]
    for (const key of epCreateKeys) {
      assert.ok(typeof get(data, `detail.epCreate.${key}`) === 'string' && get(data, `detail.epCreate.${key}`).trim(), `${lang} missing detail.epCreate.${key}`)
    }
    for (const key of paramsKeys) {
      assert.ok(typeof get(data, `episode.params.${key}`) === 'string' && get(data, `episode.params.${key}`).trim(), `${lang} missing episode.params.${key}`)
    }
    for (const key of constraintKeys) {
      assert.ok(typeof get(data, `episode.constraint.${key}`) === 'string' && get(data, `episode.constraint.${key}`).trim(), `${lang} missing episode.constraint.${key}`)
    }
    for (const key of vidKeys) {
      assert.ok(typeof get(data, `episode.vid.${key}`) === 'string' && get(data, `episode.vid.${key}`).trim(), `${lang} missing episode.vid.${key}`)
    }
    for (const key of sbOutKeys) {
      assert.ok(typeof get(data, `episode.sbOut.${key}`) === 'string' && get(data, `episode.sbOut.${key}`).trim(), `${lang} missing episode.sbOut.${key}`)
    }
    assert.ok(get(data, 'episode.tasks.splitPart'), `${lang} missing episode.tasks.splitPart`)
    assert.match(get(data, 'episode.vid.splitPreview'), /\{model\}/, `${lang} splitPreview should mention model`)
    assert.match(get(data, 'episode.vid.splitPreview'), /\{parts\}/, `${lang} splitPreview should mention parts`)
    assert.match(get(data, 'episode.params.pillDuration'), /\{s\}/, `${lang} pillDuration should take seconds`)
  }
  assert.equal(locales.zh.episode.params.lockedBadge, '本集锁定')
  assert.equal(locales.zh.episode.constraint.rebreak, '按本集参数重新分镜')
  assert.equal(locales.zh.episode.tasks.splitPart, '分段 {i}/{n}')
  assert.equal(locales.zh.detail.epCreate.durationOption, '{s} 秒')
})

test('parseVideoPromptSegments accepts bracket time lines from the new prompt format', () => {
  const bracket = parseVideoPromptSegments('[0-3秒][镜头1·近景·平视·固定] @林深站在雨中\n[3-6秒][镜头2·中景·平视·慢推] @苏晚递出信封\n[6-10秒][镜头3·特写·俯拍·固定] 信封火漆特写')
  assert.deepEqual(bracket, [{ start: 0, end: 3 }, { start: 3, end: 6 }, { start: 6, end: 10 }])

  const mixed = parseVideoPromptSegments('0-3秒：旧格式A\n[3-6秒][镜头2] 新格式B\n6-9s: 英文格式C')
  assert.deepEqual(mixed, [{ start: 0, end: 3 }, { start: 3, end: 6 }, { start: 6, end: 9 }])

  // 无冒号的普通文本里出现的时间范围不会被误判（必须有冒号或紧跟方括号/【）
  assert.deepEqual(parseVideoPromptSegments('总时长 6-9秒 的镜头说明'), [])

  const ranges = assignShotTimeRanges(['镜头一', '镜头二'], 10, '[0-4秒][镜头1] A\n[4-10秒][镜头2] B')
  assert.deepEqual(ranges, [{ start: 0, end: 4 }, { start: 4, end: 10 }])
})
