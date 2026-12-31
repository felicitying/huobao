import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildStoryboardCards,
  buildStoryboardEditPayload,
  STORYBOARD_EDIT_FIELDS,
  storyboardToEditDraft,
} from '../app/utils/storyboard-display.js'

const read = (relPath) => readFileSync(new URL(relPath, import.meta.url), 'utf8')
const card = read('../app/components/episode/StoryboardSegmentCard.vue')
const outputPanel = read('../app/components/episode/StoryboardOutputPanel.vue')
const scriptPanel = read('../app/components/episode/StageScriptPanel.vue')
const episode = read('../app/views/drama/episode.vue')
const css = read('../app/assets/episode-studio.css')
const locales = Object.fromEntries(
  ['zh', 'en', 'ja', 'ko'].map(lang => [lang, JSON.parse(read(`../app/locales/${lang}.json`))]),
)
const get = (obj, key) => key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj)

const rawStoryboard = {
  id: 20,
  storyboard_number: 1,
  scene_id: 1,
  title: '雨夜让房',
  location: '周家茅草屋堂屋',
  time: '深夜',
  shot_type: '中景+特写',
  angle: '平视',
  movement: '固定+缓推',
  duration: 12,
  atmosphere: '昏黄油灯暖光与窗外冷青雨光对比。',
  result: '状态：误会形成 ｜ 画面总人数与唯一性：2 人（周长安、顾婉儿） ｜ 走位轨迹与空间关系：门口与屋角相对 ｜ 光影：暖黄主光',
  description: '【镜头1】周长安站在门口。周长安说：「睡吧。」【镜头2】顾婉儿猛地抬头。顾婉儿说：「什么？」',
  video_prompt: '0-3秒：堂屋内\n3-6秒：周长安开口\n6-9秒：顾婉儿特写\n9-12秒：切回中景',
  character_ids: [5, 8],
  prop_ids: [],
}

test('storyboardToEditDraft extracts every editable field from the card model', () => {
  const [built] = buildStoryboardCards([rawStoryboard], {})
  const draft = storyboardToEditDraft(built)
  assert.deepEqual(draft, {
    title: '雨夜让房',
    duration: 12,
    shot_type: '中景+特写',
    angle: '平视',
    movement: '固定+缓推',
    result: rawStoryboard.result,
    description: rawStoryboard.description,
    atmosphere: rawStoryboard.atmosphere,
    video_prompt: rawStoryboard.video_prompt,
  })
  assert.deepEqual(STORYBOARD_EDIT_FIELDS, ['title', 'shot_type', 'angle', 'movement', 'result', 'description', 'atmosphere', 'video_prompt'])

  // 锁定每段时长：草稿展示锁定值，卡片缺字段时回退默认值
  const locked = storyboardToEditDraft({ ...built, durationSec: 12 }, { durationLocked: true, lockedDuration: 15 })
  assert.equal(locked.duration, 15)
  const empty = storyboardToEditDraft({ durationSec: 0 })
  assert.equal(empty.duration, 10)
  assert.equal(empty.title, '')
  assert.equal(empty.video_prompt, '')
})

test('buildStoryboardEditPayload builds the PUT payload and validates duration', () => {
  const [built] = buildStoryboardCards([rawStoryboard], {})
  const draft = storyboardToEditDraft(built)
  const { payload, error } = buildStoryboardEditPayload({
    ...draft,
    title: '  雨夜让房（改）  ',
    duration: '15.26',
    shot_type: ' 特写 ',
    angle: '',
    movement: '缓推',
    result: ' 状态：缓和 ｜ 画面总人数与唯一性：1 人（顾婉儿） ｜ 走位轨迹与空间关系：屋角低头 ｜ 光影：冷青 ',
    description: ' 【镜头1】顾婉儿低头。 ',
    atmosphere: ' 冷清 ',
    video_prompt: ' 0-5秒：A\n5-10秒：B\n10-15秒：C ',
  })
  assert.equal(error, '')
  assert.deepEqual(payload, {
    title: '雨夜让房（改）',
    duration: 15.3,
    shot_type: '特写',
    angle: '',
    movement: '缓推',
    result: '状态：缓和 ｜ 画面总人数与唯一性：1 人（顾婉儿） ｜ 走位轨迹与空间关系：屋角低头 ｜ 光影：冷青',
    description: '【镜头1】顾婉儿低头。',
    atmosphere: '冷清',
    video_prompt: '0-5秒：A\n5-10秒：B\n10-15秒：C',
  })
  assert.deepEqual(Object.keys(payload).sort(), ['angle', 'atmosphere', 'description', 'duration', 'movement', 'result', 'shot_type', 'title', 'video_prompt'].sort())

  // 非法时长：不生成 payload
  for (const bad of [0, -5, '', 'abc', null, undefined, NaN]) {
    const res = buildStoryboardEditPayload({ ...draft, duration: bad })
    assert.equal(res.error, 'duration_invalid', `duration ${String(bad)} should be rejected`)
    assert.equal(res.payload, null)
  }

  // 锁定集：时长只读不提交，其余字段照常提交
  const locked = buildStoryboardEditPayload({ ...draft, title: '新标题', duration: 99 }, { durationLocked: true })
  assert.equal(locked.error, '')
  assert.equal('duration' in locked.payload, false, 'locked duration must not be sent')
  assert.equal(locked.payload.title, '新标题')
  assert.equal(locked.payload.description, rawStoryboard.description)
})

test('saved payload round-trips into buildStoryboardCards display parsing', () => {
  const [built] = buildStoryboardCards([rawStoryboard], {})
  const { payload } = buildStoryboardEditPayload({
    ...storyboardToEditDraft(built),
    title: '缓和',
    duration: 15,
    shot_type: '近景',
    angle: '俯视',
    movement: '慢推',
    result: '状态：缓和 ｜ 画面总人数与唯一性：1 人（顾婉儿） ｜ 走位轨迹与空间关系：顾婉儿在屋角 ｜ 光影：冷青',
    description: '【镜头1】顾婉儿在屋角抬头。【镜头2】顾婉儿说：「没事了。」',
    atmosphere: '安静',
    video_prompt: '0-5秒：A\n5-10秒：B\n10-15秒：C',
  })
  const [next] = buildStoryboardCards([{ ...rawStoryboard, ...payload }], {})
  assert.equal(next.title, '缓和')
  assert.equal(next.durationSec, 15)
  assert.equal(next.rangeLabel, '[00:00-00:15]')
  assert.equal(next.lens, '近景 · 俯视 · 慢推')
  assert.equal(next.resultLabels.people, '1 人（顾婉儿）')
  assert.equal(next.resultLabels.blocking, '顾婉儿在屋角')
  assert.match(next.resultLabels.statusCard, /状态：缓和/)
  assert.match(next.resultLabels.statusCard, /光影：冷青/)
  assert.equal(next.shots.length, 2)
  assert.deepEqual(next.shots.map(s => [s.startText, s.endText]), [['0.0', '5.0'], ['5.0', '15.0']])
  assert.equal(next.atmosphere, '安静')
})

test('card renders inline edit state with all fields, save/cancel and locked read-only duration', () => {
  // 查看态 → 编辑态：卡片切换 is-editing 强调态 + 编辑中徽标
  assert.match(card, /<article class="sb-seg-card" :class="\{ 'is-editing': editing \}">/)
  assert.match(card, /v-if="editing"[\s\S]*?class="sb-seg-editing-badge"/)
  assert.match(card, /<form[\s\S]*?v-if="editing"[\s\S]*?class="sb-edit-form"/)
  assert.match(card, /@submit\.prevent="saveEdit"/)

  // 9 个可编辑字段全部绑定 draft
  assert.match(card, /v-model="draft\.title"/)
  assert.match(card, /v-model\.number="draft\.duration"/)
  assert.match(card, /v-model="draft\.shot_type"/)
  assert.match(card, /v-model="draft\.angle"/)
  assert.match(card, /v-model="draft\.movement"/)
  assert.match(card, /v-model="draft\.result"/)
  assert.match(card, /v-model="draft\.description"/)
  assert.match(card, /v-model="draft\.atmosphere"/)
  assert.match(card, /v-model="draft\.video_prompt"/)
  for (const key of ['fieldTitle', 'fieldDuration', 'fieldShotType', 'fieldAngle', 'fieldMovement', 'fieldResult', 'fieldDescription', 'fieldAtmosphere', 'fieldVideoPrompt']) {
    assert.match(card, new RegExp(`t\\('episode\\.sbOut\\.${key}'\\)`), `card should label ${key}`)
  }

  // 保存 / 取消按钮：保存中禁用并显示保存中文案
  assert.match(card, /<button type="button" class="btn btn-sm" :disabled="saving" @click="cancelEdit">[\s\S]*?t\('episode\.sbOut\.cancel'\)/)
  assert.match(card, /<button type="submit" class="btn btn-primary btn-sm sb-edit-save-btn" :disabled="saving">/)
  assert.match(card, /saving \? t\('episode\.sbOut\.saving'\) : t\('episode\.sbOut\.save'\)/)
  assert.match(card, /<Loader2 v-if="saving" :size="12" class="animate-spin" \/>/)
  assert.match(card, /t\('episode\.sbOut\.editSyncHint'\)/)

  // 锁定集时长只读 + 锁标记 + 提示
  assert.match(card, /<template v-if="durationLocked">/)
  assert.match(card, /<input class="input sb-edit-input" name="duration" type="number" :value="lockedDurationLabel" disabled \/>/)
  assert.match(card, /t\('episode\.sbOut\.durationLockedBadge', \{ s: lockedDurationLabel \}\)/)
  assert.match(card, /t\('episode\.sbOut\.durationLocked', \{ s: lockedDurationLabel \}\)/)
  assert.match(card, /v-else\s+v-model\.number="draft\.duration"/)
  assert.match(card, /min="1"/)
})

test('card save sends storyboardAPI.update payload, cancel makes no request and keeps card untouched', () => {
  const startFn = card.slice(card.indexOf('function startEdit()'), card.indexOf('function cancelEdit()'))
  assert.match(startFn, /storyboardToEditDraft\(props\.card, \{[\s\S]*?durationLocked: props\.durationLocked,[\s\S]*?lockedDuration: props\.lockedDuration,/)
  assert.match(startFn, /editing\.value = true/)

  const cancelFn = card.slice(card.indexOf('function cancelEdit()'), card.indexOf('async function saveEdit()'))
  assert.match(cancelFn, /editing\.value = false/)
  assert.match(cancelFn, /draft\.value = \{\}/)
  assert.doesNotMatch(cancelFn, /storyboardAPI/, '取消不得发起保存请求')
  assert.doesNotMatch(cancelFn, /toast/, '取消不得弹出保存提示')

  const saveFn = card.slice(card.indexOf('async function saveEdit()'), card.indexOf('function firstDescIndex'))
  assert.match(saveFn, /buildStoryboardEditPayload\(draft\.value, \{[\s\S]*?durationLocked: Boolean\(props\.durationLocked\)/)
  assert.match(saveFn, /if \(error \|\| !payload\) \{[\s\S]*?toast\.error\(errorText\.value\)[\s\S]*?return/)
  assert.match(saveFn, /saving\.value = true/)
  assert.match(saveFn, /await storyboardAPI\.update\(props\.card\.id, payload\)/)
  assert.match(saveFn, /emit\('saved', \{ id: props\.card\.id, payload \}\)/)
  assert.match(saveFn, /editing\.value = false/)
  assert.match(saveFn, /toast\.success\(t\('episode\.sbOut\.saved'\)\)/)
  // 失败：toastError 且保留编辑态与输入
  const catchBlock = saveFn.slice(saveFn.indexOf('} catch (e) {'), saveFn.indexOf('} finally {'))
  assert.match(catchBlock, /toastError\(e, \{ fallback: 'episode\.sbOut\.saveFailed' \}\)/)
  assert.doesNotMatch(catchBlock, /editing\.value = false|draft\.value = \{\}/, '保存失败必须保留输入')
  assert.match(saveFn, /finally \{\s*saving\.value = false\s*\}/)
})

test('read-only views hide the edit button and show a snapshot hint instead', () => {
  // 卡片：只读视图不渲染修改按钮，改为只读徽标 + 提示
  assert.match(card, /<button[\s\S]*?v-if="canEdit"[\s\S]*?@click="startEdit"[\s\S]*?t\('episode\.sbOut\.edit'\)/)
  assert.match(card, /<span v-else class="sb-seg-readonly" :title="t\('episode\.sbOut\.readonlyHint'\)">/)
  assert.match(card, /<Lock :size="11" \/>[\s\S]*?t\('episode\.sbOut\.readonlyBadge'\)/)
  assert.match(card, /const canEdit = computed\(\(\) => Boolean\(props\.editable && props\.card\?\.id != null\)\)/)
  assert.match(card, /editable\?: boolean/)
  assert.match(card, /if \(!canEdit\.value \|\| saving\.value\) return/)

  // 输出面板：已优化时「分镜」tab 是优化前快照（只读），「镜头优化」tab 才是当前分镜（可改）
  assert.match(outputPanel, /const editable = computed\(\(\) => props\.tab === 'optimized' \|\| !props\.optimized\)/)
  assert.match(outputPanel, /:editable="editable"/)
  assert.match(outputPanel, /:duration-locked="Boolean\(durationLocked\)"/)
  assert.match(outputPanel, /:locked-duration="lockedDuration \?\? null"/)
  assert.match(outputPanel, /@saved="d => \$emit\('saved', d\)"/)
  assert.doesNotMatch(outputPanel, /editStoryboard/, '输出面板不再向外抛跳转编辑事件')

  // 面板与工作台透传锁定时长和保存事件
  assert.match(scriptPanel, /:duration-locked="Boolean\(durationLocked\)"/)
  assert.match(scriptPanel, /:locked-duration="lockedDuration \?\? segmentDuration \?\? null"/)
  assert.match(scriptPanel, /@saved="d => \$emit\('storyboardSaved', d\)"/)
  assert.match(episode, /:duration-locked="episodeDurationLocked"/)
  assert.match(episode, /:locked-duration="episodeSegmentDuration"/)
  assert.match(episode, /@storyboard-saved="onStep01StoryboardSaved"/)

  const savedFn = episode.slice(episode.indexOf('function onStep01StoryboardSaved'), episode.indexOf('// 按需为单个分镜生成视频提示词'))
  assert.match(savedFn, /const sb = sbs\.value\.find\(item => item\.id === id\)/)
  assert.match(savedFn, /Object\.assign\(sb, payload\)/)
  assert.match(savedFn, /selectedSb\.value\?\.id === id[\s\S]*?Object\.assign\(selectedSb\.value, payload\)/)
  assert.doesNotMatch(savedFn, /goMainStage\(/)
})

test('inline edit styles distinguish edit state from view and read-only states', () => {
  assert.match(css, /\.sb-seg-card\.is-editing \{[\s\S]*?border-color: var\(--accent\);[\s\S]*?box-shadow: 0 0 0 3px var\(--accent-bg\)/)
  assert.match(css, /\.sb-seg-editing-badge \{[\s\S]*?background: var\(--accent-bg\);[\s\S]*?color: var\(--accent-text\)/)
  assert.match(css, /\.sb-seg-readonly \{[\s\S]*?border: 1px dashed var\(--border-strong\);[\s\S]*?color: var\(--text-3\)/)
  assert.match(css, /\.sb-edit-form \{[\s\S]*?border: 1px solid var\(--accent-border\);[\s\S]*?background: var\(--bg-1\)/)
  assert.match(css, /\.sb-edit-locked \.sb-edit-input \{[\s\S]*?background: var\(--bg-2\)/)
  assert.match(css, /\.sb-edit-locked-tag \{[\s\S]*?background: var\(--accent-bg\);[\s\S]*?color: var\(--accent-text\)/)
  assert.match(css, /\.sb-edit-error \{[\s\S]*?color: var\(--error\);[\s\S]*?background: var\(--error-bg\)/)
})

test('all four locales define inline edit copy and no longer point to STEP 03 jump', () => {
  const keys = [
    'edit', 'editHint', 'editBadge', 'editTitle', 'editSyncHint', 'save', 'saving', 'cancel', 'saved', 'saveFailed',
    'durationInvalid', 'readonlyBadge', 'readonlyHint', 'durationLockedBadge', 'durationLocked',
    'fieldTitle', 'fieldTitlePlaceholder', 'fieldDuration', 'fieldShotType', 'fieldShotTypePlaceholder',
    'fieldAngle', 'fieldAnglePlaceholder', 'fieldMovement', 'fieldMovementPlaceholder',
    'fieldResult', 'fieldResultPlaceholder', 'fieldResultHint',
    'fieldDescription', 'fieldDescriptionPlaceholder', 'fieldDescriptionHint',
    'fieldAtmosphere', 'fieldAtmospherePlaceholder', 'fieldVideoPrompt', 'fieldVideoPromptPlaceholder', 'fieldVideoPromptHint',
  ]
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    for (const key of keys) {
      const value = get(locales[lang], `episode.sbOut.${key}`)
      assert.ok(typeof value === 'string' && value.trim(), `${lang} missing episode.sbOut.${key}`)
    }
    const hint = get(locales[lang], 'episode.sbOut.editHint')
    assert.doesNotMatch(hint, /跳转到视频制作|Open the video workbench|動画制作ページを開き|영상 제작 페이지로 이동/, `${lang} editHint still describes jumping to STEP 03`)
  }
  assert.equal(locales.zh.episode.sbOut.edit, '修改')
  assert.equal(locales.zh.episode.sbOut.editBadge, '编辑中')
  assert.equal(locales.zh.episode.sbOut.save, '保存')
  assert.equal(locales.zh.episode.sbOut.cancel, '取消')
  assert.equal(locales.zh.episode.sbOut.readonlyBadge, '只读快照')
  assert.equal(locales.zh.episode.sbOut.saved, '分镜已保存，视频制作已同步更新')
  assert.match(locales.zh.episode.sbOut.durationLocked, /\{s\}/)
  assert.match(locales.zh.episode.sbOut.fieldResultPlaceholder, /画面总人数与唯一性/)
  assert.match(locales.zh.episode.sbOut.fieldDescriptionPlaceholder, /【镜头1】/)
})
