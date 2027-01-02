import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (relPath) => readFileSync(new URL(relPath, import.meta.url), 'utf8')
const episode = read('../app/views/drama/episode.vue')
const scriptPanel = read('../app/components/episode/StageScriptPanel.vue')
const settings = read('../app/pages/settings.vue')
const useAgent = read('../app/composables/useAgent.ts')

test('STEP 01 script panel exposes 开始分镜 action and keeps removed footer buttons out', () => {
  assert.match(scriptPanel, /hasStoryboards\?: boolean/)
  assert.match(scriptPanel, /\(e: 'startStoryboard'\): void/)
  assert.match(scriptPanel, /\(e: 'optimizeStoryboards'\): void/)
  assert.match(scriptPanel, /\(e: 'skipRewrite'\): void/)
  assert.match(scriptPanel, /const canStartStoryboard = computed\(\(\) => Boolean\(props\.localScript\?\.trim\(\) \|\| props\.scriptContent\?\.trim\(\) \|\| props\.localRaw\?\.trim\(\)\)\)/)
  assert.match(scriptPanel, /@click="\$emit\('startStoryboard'\)"/)
  assert.match(scriptPanel, /t\('episode\.sb\.start'\)/)
  assert.match(scriptPanel, /:disabled="!canStartStoryboard \|\| running"/)
  assert.match(scriptPanel, /runningType === 'storyboard_optimizer'/)
  assert.match(scriptPanel, /runningType === 'storyboard_breaker'/)
  assert.match(scriptPanel, /workflowRunning/)

  // 标准分镜剧本卡底部 footer：只剩「开始分镜」（主按钮），不再有 分镜优化 / 保存并进入下一步
  const workflowStart = scriptPanel.indexOf('class="script-workflow-actions"')
  const workflowEnd = scriptPanel.indexOf('</footer>', workflowStart)
  const workflow = scriptPanel.slice(workflowStart, workflowEnd)
  assert.ok(workflowStart >= 0 && workflowEnd > workflowStart, 'workflow footer should exist')
  assert.match(workflow, /@click="\$emit\('startStoryboard'\)"/)
  assert.match(workflow, /class="btn btn-primary btn-sm"/, '开始分镜 should be the primary button')
  assert.equal((workflow.match(/<button/g) || []).length, 1, 'workflow footer should only keep 开始分镜 button')
  assert.doesNotMatch(workflow, /optimizeStoryboards|分镜优化|episode\.sb\.optimize/, 'workflow footer should no longer expose 分镜优化')
  assert.doesNotMatch(workflow, /@click="\$emit\('nextStep'\)"|保存并进入下一步/, 'workflow footer should no longer expose 保存并进入下一步')
  assert.doesNotMatch(scriptPanel, /保存并进入下一步/, '保存并进入下一步 copy should be removed from STEP 01')
  assert.doesNotMatch(scriptPanel, /@click="\$emit\('optimizeStoryboards'\)"/, 'STEP 01 panel should no longer emit optimizeStoryboards')
  assert.doesNotMatch(scriptPanel, /t\('episode\.sb\.optimize'\)/, 'STEP 01 panel should no longer render 分镜优化 copy')

  // 原始内容卡底部仅保留「重新改写」与自动保存提示
  const rawFootStart = scriptPanel.indexOf('<footer class="script-card-foot">')
  const rawFootEnd = scriptPanel.indexOf('</footer>', rawFootStart)
  const rawFoot = scriptPanel.slice(rawFootStart, rawFootEnd)
  assert.ok(rawFootStart >= 0 && rawFootEnd > rawFootStart, 'raw card footer should exist')
  assert.match(rawFoot, /@click="\$emit\('rewrite'\)"/)
  assert.doesNotMatch(rawFoot, /skipRewrite|直接使用原文/, 'raw card footer should no longer expose 直接使用原文进入下一步')
  assert.equal((rawFoot.match(/<button/g) || []).length, 1, 'raw card footer should only keep 重新改写 button')

  // 头部 wizard-step-actions 仍保留 专注剧本 / 历史快照 / 下一步：角色与场景
  const headerActions = scriptPanel.slice(scriptPanel.indexOf('class="wizard-step-actions"'), scriptPanel.indexOf('<!-- Layout A'))
  assert.match(headerActions, /rawCollapsed = !rawCollapsed/)
  assert.match(headerActions, /@click="\$emit\('openSnapshots'\)"/)
  assert.match(headerActions, /@click="\$emit\('nextStep'\)"/)
  assert.match(headerActions, /\{\{ isZh \? '下一步：角色与场景' : t\('episode\.prod\.assets'\) \}\}/)
})

test('STEP 01 header stays free of the removed 分镜与视频 shortcut', () => {
  const actions = scriptPanel.slice(scriptPanel.indexOf('class="wizard-step-actions"'), scriptPanel.indexOf('<!-- Layout A'))
  const nextStepIdx = actions.indexOf('@click="$emit(\'nextStep\')"')
  assert.ok(nextStepIdx >= 0, 'header actions should keep nextStep')
  assert.doesNotMatch(actions, /goVideos|go-videos|script-go-videos-btn/, 'header actions should not expose the removed shortcut')
  assert.doesNotMatch(scriptPanel, /\(e: 'goVideos'\): void/)
  assert.doesNotMatch(episode, /@go-videos=/)
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const parsed = JSON.parse(read(`../app/locales/${lang}.json`))
    assert.equal(parsed?.episode?.script?.goVideos, undefined, `${lang} should not keep episode.script.goVideos`)
  }
})

test('STEP 03 toolbar 剧本总览 re-runs storyboard breakdown instead of jumping back to STEP 01', () => {
  const panelStart = episode.indexOf('class="prod-content prod-videos-panel"')
  const toolbarStart = episode.indexOf('class="wizard-step-actions"', panelStart)
  const toolbarEnd = episode.indexOf('<div v-if="optimizeResult"', toolbarStart)
  assert.ok(panelStart >= 0 && toolbarStart > panelStart && toolbarEnd > toolbarStart, 'STEP 03 toolbar should exist')
  const toolbar = episode.slice(toolbarStart, toolbarEnd)
  const overviewIdx = toolbar.indexOf("t('episode.sb.scriptOverview')")
  const snapshotIdx = toolbar.indexOf("openSnapshots('storyboards')")
  assert.ok(overviewIdx >= 0 && snapshotIdx >= 0, 'STEP 03 toolbar should contain overview and snapshot buttons')
  assert.ok(overviewIdx < snapshotIdx, '剧本总览 should sit left of 分镜快照')

  const block = toolbar.slice(toolbar.lastIndexOf('<button', overviewIdx), toolbar.indexOf('</button>', overviewIdx))
  assert.match(block, /class="btn btn-sm script-overview-btn"/)
  assert.match(block, /@click="doBreakdown"/, '剧本总览 should trigger storyboard breakdown')
  assert.doesNotMatch(block, /goMainStage\(/, '剧本总览 must not navigate away from STEP 03')
  assert.doesNotMatch(block, /optimizeStoryboards|openSnapshots|startStoryboard|openAssetDetail/, '剧本总览 must only trigger storyboard breakdown')
  assert.match(block, /:disabled="rn"/, '剧本总览 should be disabled while an agent is running')
  assert.match(block, /<Loader2 v-if="rt === 'storyboard_breaker'" :size="11" class="animate-spin" \/>/, '剧本总览 should spin while storyboard_breaker runs')
  assert.match(block, /<BookOpen v-else :size="11" \/>/)
  assert.match(block, /:title="t\('episode\.sb\.scriptOverviewHint'\)"/)
  assert.match(episode, /import \{[\s\S]*?BookOpen[\s\S]*?\} from 'lucide-vue-next'/)

  // 与「重新分镜」同一动作：同一 @click 处理、同一运行态
  const rebreakIdx = toolbar.indexOf("t('episode.sb.rebreak')")
  const rebreakBlock = toolbar.slice(toolbar.lastIndexOf('<button', rebreakIdx), toolbar.indexOf('</button>', rebreakIdx))
  assert.match(rebreakBlock, /@click="doBreakdown"/)
  assert.match(rebreakBlock, /:disabled="rn"/)
  assert.match(rebreakBlock, /<Loader2 v-if="rt === 'storyboard_breaker'" :size="11" class="animate-spin" \/>/)
  const breakdownBody = episode.slice(episode.indexOf('async function doBreakdown()'), episode.indexOf('/** 拆分完成后刷新'))
  assert.match(breakdownBody, /runAgent\('storyboard_breaker'/)
  assert.match(breakdownBody, /clearStep01Optimize\(\)/)

  const order = [
    "t('episode.sb.scriptOverview')",
    "openSnapshots('storyboards')",
    "t('episode.sb.optimize')",
    "t('episode.sb.rebreak')",
    "t('episode.stage.mergeExport')",
  ].map(key => toolbar.indexOf(key))
  assert.ok(order.every(i => i >= 0), 'STEP 03 toolbar should keep all existing actions')
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'STEP 03 toolbar order should stay overview -> snapshots -> optimize -> rebreak -> next')

  const stageBody = episode.slice(episode.indexOf('function goMainStage(stageId)'), episode.indexOf('const activeSubStepKey'))
  assert.match(stageBody, /if \(stageId === 'script'\) \{\s*panel\.value = 'script'\s*scriptStep\.value = Math\.min\(scriptStep\.value, 1\)\s*return\s*\}/)
  assert.doesNotMatch(stageBody, /doBreakdown|startStoryboard|runAgent|optimizeStoryboards/)
  assert.doesNotMatch(episode, /@click="goMainStage\('script'\)"/, '剧本总览 should no longer jump back to STEP 01')

  const expected = { zh: '剧本总览', en: 'Script Overview', ja: '脚本概要', ko: '대본 개요' }
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const parsed = JSON.parse(read(`../app/locales/${lang}.json`))
    assert.equal(parsed?.episode?.sb?.scriptOverview, expected[lang], `${lang} missing episode.sb.scriptOverview`)
    assert.ok(typeof parsed?.episode?.sb?.scriptOverviewHint === 'string' && parsed.episode.sb.scriptOverviewHint.trim().length > 0, `${lang} missing episode.sb.scriptOverviewHint`)
  }
  const zh = JSON.parse(read('../app/locales/zh.json'))
  assert.equal(zh.episode.sb.scriptOverviewHint, '重新制作当前页面的内容：按当前剧本重新拆分整集分镜（会先自动备份现有分镜）')
})

test('STEP 02 next button uses 视频制作 copy while keeping primary style and videos navigation', () => {
  const panelStart = episode.indexOf('v-if="prodTab === \'assets\'"')
  const toolbarStart = episode.indexOf('class="wizard-step-actions asset-bar-actions"', panelStart)
  const btnIdx = episode.indexOf('@click="goMainStage(\'videos\')"', toolbarStart)
  assert.ok(panelStart >= 0 && toolbarStart > panelStart && btnIdx > toolbarStart, 'STEP 02 toolbar next button should exist')
  const block = episode.slice(episode.lastIndexOf('<button', btnIdx), episode.indexOf('</button>', btnIdx))
  assert.match(block, /class="btn btn-primary btn-sm"/)
  assert.match(block, /\{\{ t\('episode\.prod\.videos'\) \}\}/)
  assert.doesNotMatch(block, /下一步：分镜与视频/, 'STEP 02 next button should not use the old long copy')
  assert.match(block, /<ArrowRight :size="14" \/>/)

  assert.match(scriptPanel, /\{\{ isZh \? '下一步：角色与场景' : t\('episode\.prod\.assets'\) \}\}/, 'STEP 01 next button copy should stay unchanged')
  const expected = { zh: '视频制作', en: 'Video Production', ja: '動画制作', ko: '영상 제작' }
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const parsed = JSON.parse(read(`../app/locales/${lang}.json`))
    assert.equal(parsed?.episode?.prod?.videos, expected[lang], `${lang} episode.prod.videos copy changed unexpectedly`)
  }
})

test('episode workbench wires 开始分镜 and 分镜优化 flows', () => {
  assert.match(episode, /:has-storyboards="sbs\.length > 0"/)
  assert.match(episode, /@start-storyboard="startStoryboard"/)
  assert.match(episode, /@optimize-storyboards="optimizeStoryboards"/)

  // 开始分镜：先保存原始内容与剧本 → 留在 STEP 01 复用 storyboard_breaker 拆分流程（不再跳转 STEP 03）
  const startStoryboardBody = episode.slice(episode.indexOf('async function startStoryboard()'), episode.indexOf('/** 「分镜优化」'))
  assert.match(startStoryboardBody, /await ensureRawSaved\(\)[\s\S]*?await ensureScriptSaved\(\)[\s\S]*?void doBreakdown\(\)/)
  assert.doesNotMatch(startStoryboardBody, /goMainStage\(/, '开始分镜不得自动跳到视频制作页')
  assert.match(startStoryboardBody, /step01OutputTab\.value = 'storyboard'/)

  // 分镜优化：无分镜时提示先开始分镜；先创建快照；调用新 agent；完成后刷新并展示摘要
  assert.match(episode, /async function optimizeStoryboards\(\)[\s\S]*?if \(!sbs\.value\.length\) \{[\s\S]*?toast\.warning\(t\('episode\.sb\.optimizeNeedStoryboards'\)\)/)
  assert.match(episode, /episodeAPI\.createSnapshot\(epId\.value, 'storyboards', t\('episode\.sb\.optimizeSnapshotLabel'\)\)/)
  assert.match(episode, /runAgent\('storyboard_optimizer',[\s\S]*?effectiveVideoModelLabel\.value[\s\S]*?onOptimizeDone[\s\S]*?chatModelOverride\(\), chatConfigId\(\), \(\) => refresh\(\)\)/)
  assert.match(episode, /async function onOptimizeDone\(result\) \{[\s\S]*?await refresh\(\)[\s\S]*?optimizeResult\.value = \{ count: sbs\.value\.length, summary \}[\s\S]*?toast\.success\(t\('episode\.sb\.optimizeDone'/)
  assert.match(episode, /const optimizeResult = ref\(null\)/)

  // STEP 03 工具栏：分镜优化按钮与 开始分镜/重新分镜 并列
  assert.match(episode, /@click="optimizeStoryboards"[\s\S]*?t\('episode\.sb\.optimize'\)/)
  assert.match(episode, /\{\{ sbs\.length \? t\('episode\.sb\.rebreak'\) : t\('episode\.sb\.startBreak'\) \}\}/)
  assert.match(episode, /class="sb-optimize-banner"/)
  assert.match(episode, /t\('episode\.sb\.optimizeViewSnapshot'\)/)
  assert.match(episode, /rt === 'storyboard_breaker' \|\| rt === 'storyboard_optimizer'/)
})

test('useAgent exposes optimizer step labels and returns final text to onDone', () => {
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const parsed = JSON.parse(read(`../app/locales/${lang}.json`))
    assert.ok(parsed?.composables?.agent?.streamInterrupted, `${lang}.json should keep composables.agent keys`)
  }
  assert.match(useAgent, /optimizing_storyboard: '正在优化分镜…'/)
  assert.match(useAgent, /optimizing_storyboard: 'Optimizing storyboards…'/)
  assert.match(useAgent, /optimizing_storyboard: '絵コンテを最適化中…'/)
  assert.match(useAgent, /optimizing_storyboard: '스토리보드를 최적화하는 중…'/)
  assert.match(useAgent, /if \(typeof parsed\?\.text === 'string'\) finalText = parsed\.text/)
  assert.match(useAgent, /return \{ ok: true, cost: finalCost, partialSaved: mutated, text: finalText \}/)
  assert.match(useAgent, /await Promise\.resolve\(onDone\?\.\(result\)\)/)
})

test('settings page lists storyboard_optimizer in Agent configuration', () => {
  assert.match(settings, /\{ type: 'storyboard_optimizer', label: t\('settings\.agents\.storyboardOptimizer'\), icon: '✨' \}/)
})

test('all four locales define 开始分镜 and 分镜优化 copy', () => {
  const requiredSb = [
    'start', 'startBreak', 'rebreak', 'optimize', 'optimizeNeedStoryboards',
    'optimizeDone', 'optimizeSnapshotLabel', 'optimizeViewSnapshot', 'optimizing',
  ]
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const parsed = JSON.parse(read(`../app/locales/${lang}.json`))
    assert.ok(parsed?.episode?.script?.autosaveHint, `${lang} missing episode.script.autosaveHint`)
    assert.ok(parsed?.settings?.agents?.storyboardOptimizer, `${lang} missing settings.agents.storyboardOptimizer`)
    for (const key of requiredSb) {
      assert.ok(parsed?.episode?.sb?.[key], `${lang} missing episode.sb.${key}`)
    }
  }
  const zh = JSON.parse(read('../app/locales/zh.json'))
  assert.equal(zh.episode.sb.start, '开始分镜')
  assert.equal(zh.episode.sb.startBreak, '开始分镜')
  assert.equal(zh.episode.sb.rebreak, '重新分镜')
  assert.equal(zh.episode.sb.optimize, '分镜优化')
  assert.equal(zh.episode.sb.optimizeSnapshotLabel, '分镜优化前自动备份')
  assert.equal(zh.settings.agents.storyboardOptimizer, '分镜优化')
})

test('all four locales define STEP 01 storyboard output copy', () => {
  const requiredOut = [
    'title', 'workbenchDesc', 'subtitle', 'stat', 'statEmpty', 'statOptimizedEmpty', 'tabStoryboard', 'tabOptimized', 'tabListLabel',
    'copyAll', 'copiedAll', 'copiedSegment', 'copyFailed', 'edit', 'editHint', 'copy', 'segment', 'durationSec',
    'overall', 'characters', 'scene', 'props', 'people', 'blocking', 'statusCard', 'atmosphere', 'shot', 'shotTime', 'desc', 'dialogue', 'noDescription',
    'emptyStoryboardTitle', 'emptyStoryboardDesc', 'emptyOptimizedTitle', 'emptyOptimizedDesc', 'emptyOptimizedNeedStoryboard',
    'optimizeSummary', 'optimizedAt', 'optimizedBadge', 'originalVersion', 'optimizedVersion', 'loadingOriginal',
  ]
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const parsed = JSON.parse(read(`../app/locales/${lang}.json`))
    for (const key of requiredOut) {
      assert.ok(parsed?.episode?.sbOut?.[key], `${lang} missing episode.sbOut.${key}`)
    }
  }
  const zh = JSON.parse(read('../app/locales/zh.json'))
  assert.equal(zh.episode.sbOut.title, '分镜输出区')
  assert.equal(zh.episode.sbOut.tabStoryboard, '分镜')
  assert.equal(zh.episode.sbOut.tabOptimized, '镜头优化')
})

test('every literal t() key used by STEP 01 components and episode workbench exists in all four locales', () => {
  const files = [
    '../app/components/episode/StageScriptPanel.vue',
    '../app/components/episode/StoryboardOutputPanel.vue',
    '../app/components/episode/StoryboardSegmentCard.vue',
    '../app/views/drama/episode.vue',
  ]
  const locales = Object.fromEntries(
    ['zh', 'en', 'ja', 'ko'].map(lang => [lang, JSON.parse(read(`../app/locales/${lang}.json`))]),
  )
  const get = (obj, key) => key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj)
  for (const rel of files) {
    const src = read(rel)
    const keys = new Set()
    for (const m of src.matchAll(/(?:\$t|\bt)\(\s*['"]([^'"]+)['"]/g)) keys.add(m[1])
    assert.ok(keys.size > 0, `${rel} should use i18n keys`)
    for (const lang of ['zh', 'en', 'ja', 'ko']) {
      const missing = [...keys].filter(key => get(locales[lang], key) === undefined)
      assert.deepEqual(missing, [], `${rel} uses keys missing from ${lang}.json: ${missing.join(', ')}`)
    }
  }
})

test('episode topbar exposes a 配置 button linking to /settings without changing existing actions', () => {
  const topbar = read('../app/components/episode/StudioTopbar.vue')
  assert.match(topbar, /<NuxtLink to="\/settings" class="btn btn-sm config-btn" :title="t\('episode\.topbar\.config'\)">/)
  assert.match(topbar, /<Settings :size="14" :stroke-width="1\.9" \/>/)
  assert.match(topbar, /\{\{ t\('episode\.topbar\.config'\) \}\}/)

  const actions = topbar.slice(topbar.indexOf('class="studio-actions"'), topbar.indexOf('</header>'))
  const order = ['<ThemeToggle', '<LocaleSwitcher', 'tour-help-btn', 'config-btn', 'task-drawer-trigger'].map(s => actions.indexOf(s))
  assert.ok(order.every(i => i >= 0), 'topbar actions should keep all five controls')
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'topbar actions order should stay ThemeToggle -> LocaleSwitcher -> help -> config -> tasks')

  const expected = { zh: '配置', en: 'Settings', ja: '設定', ko: '설정' }
  const locales = Object.fromEntries(
    ['zh', 'en', 'ja', 'ko'].map(lang => [lang, JSON.parse(read(`../app/locales/${lang}.json`))]),
  )
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    assert.equal(locales[lang]?.episode?.topbar?.config, expected[lang], `${lang} missing episode.topbar.config`)
  }
  const get = (obj, key) => key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj)
  const keys = new Set()
  for (const m of topbar.matchAll(/(?:\$t|\bt)\(\s*['"]([^'"]+)['"]/g)) keys.add(m[1])
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const missing = [...keys].filter(key => get(locales[lang], key) === undefined)
    assert.deepEqual(missing, [], `StudioTopbar.vue uses keys missing from ${lang}.json: ${missing.join(', ')}`)
  }
})

import { canMatchFrame, sheetRequest, gridVideoRequest, timelineIssues } from '../app/utils/shot-production.js'
test('continuity rules apply to unrelated styles without leaking pilot details', () => {
  const seed=JSON.parse(read('../app/public/jade/project.json'))
  for (const b of seed.boards) assert.deepEqual(timelineIssues(b),[])
  assert.equal(canMatchFrame(seed.boards[0],seed.boards[1],'hxyyds'),false)
  assert.equal(canMatchFrame(seed.boards[1],seed.boards[2],'hxyyds'),false)
  for (const [name,ratio] of [['校园清晨','9:16'],['雨夜修车铺','16:9'],['荒原驿站','9:16']]){
    const s={id:3,scene_id:4,duration:10,description:name,video_prompt:'[0-3秒]推门\n[3-6秒]停步\n[6-10秒]抬头'}
    const grid=sheetRequest(1,s,['a','b'])
    assert.equal(grid.size,'1920x1080')
    assert.equal(grid.frame_type,'storyboard_grid')
    assert.ok(grid.prompt.includes(name))
    assert.deepEqual(timelineIssues(s),[])
    assert.ok(timelineIssues({...s,video_prompt:'[0-3秒]走\n[5-10秒]停'}).length)
    assert.ok(timelineIssues({...s,video_prompt:'[0-3秒]走\n[2-10秒]停'}).length)
    assert.equal(canMatchFrame(s,s,'hxyyds'),true)
    assert.equal(canMatchFrame(s,{...s,time:'翌日',description:'时间跳切'},'hxyyds'),false)
    const video=gridVideoRequest(1,s,'sheet.webp',ratio,true)
    assert.equal(video.aspect_ratio,ratio)
    assert.deepEqual(video.reference_image_urls,['sheet.webp'])
    assert.doesNotMatch(grid.prompt+video.prompt,/哪吒|青玉|莲花/)
  }
})
