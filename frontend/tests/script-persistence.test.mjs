import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveServerSyncAction,
  hasUnsavedValue,
  createDebouncedTask,
} from '../app/utils/script-persistence.js'

const read = (relPath) => readFileSync(new URL(relPath, import.meta.url), 'utf8')
const episode = read('../app/views/drama/episode.vue')
const scriptPanel = read('../app/components/episode/StageScriptPanel.vue')

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

test('resolveServerSyncAction syncs on first load and episode switch', () => {
  // 首次加载：服务端有内容 → 同步
  assert.equal(resolveServerSyncAction({ prevKey: null, key: '1', serverValue: '原文', localValue: '', lastServerValue: '' }), 'sync')
  // 首次加载：服务端为空但本地已有输入 → 保留本地，避免清空用户输入
  assert.equal(resolveServerSyncAction({ prevKey: null, key: '1', serverValue: '', localValue: '用户刚粘贴的原文', lastServerValue: '' }), 'keep')
  // 切换剧集：以新剧集服务端内容为准（即使为空）
  assert.equal(resolveServerSyncAction({ prevKey: '1', key: '2', serverValue: '', localValue: '上一集的原文', lastServerValue: '上一集的原文' }), 'sync')
})

test('resolveServerSyncAction keeps unsaved local edits when server is unchanged or empty', () => {
  // 服务端内容未变化：refresh() 后保留本地未保存输入
  assert.equal(resolveServerSyncAction({ prevKey: '1', key: '1', serverValue: '旧内容', localValue: '用户正在编辑的新内容', lastServerValue: '旧内容' }), 'keep')
  // 服务端被清空（例如历史数据 content 为 NULL）：本地非空时绝不清空
  assert.equal(resolveServerSyncAction({ prevKey: '1', key: '1', serverValue: '', localValue: '本地内容', lastServerValue: '旧内容' }), 'keep')
  // 服务端被清空且本地也为空：同步为空
  assert.equal(resolveServerSyncAction({ prevKey: '1', key: '1', serverValue: '', localValue: '', lastServerValue: '旧内容' }), 'sync')
})

test('resolveServerSyncAction syncs when server content is updated externally', () => {
  assert.equal(resolveServerSyncAction({ prevKey: '1', key: '1', serverValue: 'AI 新剧本', localValue: '旧剧本', lastServerValue: '旧剧本' }), 'sync')
})

test('hasUnsavedValue compares stringified values', () => {
  assert.equal(hasUnsavedValue('abc', 'abc'), false)
  assert.equal(hasUnsavedValue('abc', ''), true)
  assert.equal(hasUnsavedValue(undefined, ''), false)
  assert.equal(hasUnsavedValue(null, ''), false)
})

test('createDebouncedTask coalesces calls and flushes latest arguments', async () => {
  const calls = []
  const task = createDebouncedTask(async (value) => { calls.push(value) }, 10)
  task.schedule('a')
  task.schedule('b')
  assert.equal(task.isPending(), true)
  await sleep(30)
  assert.deepEqual(calls, ['b'])
  assert.equal(task.isPending(), false)

  task.schedule('c')
  await task.flush()
  assert.deepEqual(calls, ['b', 'c'])
  assert.equal(task.isPending(), false)

  task.schedule('d')
  task.cancel()
  await sleep(30)
  assert.deepEqual(calls, ['b', 'c'])
})

test('episode page persists raw content before any workflow/refresh-triggering action', () => {
  // 同步逻辑改为纯函数，不再无条件用服务端值覆盖本地输入
  assert.match(episode, /import \{ resolveServerSyncAction, hasUnsavedValue, createDebouncedTask \} from '~\/utils\/script-persistence'/)
  assert.match(episode, /watch\(rawContent, v => syncLocalFromServer\(rawSyncState, v, localRaw\), \{ immediate: true \}\)/)
  assert.doesNotMatch(episode, /watch\(rawContent, v => \{ localRaw\.value = v \}/)
  assert.doesNotMatch(episode, /watch\(scriptContent, v => \{ localScript\.value = v \}/)

  // saveRaw / saveScr 等待 PUT 完成后再更新本地状态
  assert.match(episode, /async function saveRaw\(\)[\s\S]*?await task/)
  assert.match(episode, /async function saveScr\(\)[\s\S]*?await task/)
  assert.match(episode, /async function ensureRawSaved\(\)/)
  assert.match(episode, /async function ensureScriptsSaved\(\)[\s\S]*?await ensureRawSaved\(\)[\s\S]*?await ensureScriptSaved\(\)/)

  // 原始内容防抖自动保存 + 离开页面 flush
  assert.match(episode, /const rawAutoSave = createDebouncedTask\([\s\S]*?saveRaw\(\)/)
  assert.match(episode, /watch\(localRaw, \(\) => \{[\s\S]*?rawAutoSave\.schedule\(\)/)
  assert.match(episode, /void rawAutoSave\.flush\(\)\.catch\(\(\) => \{\}\)/)

  // 各离开/刷新场景前都先落盘
  assert.match(episode, /async function skipRewrite\(\)[\s\S]*?await ensureRawSaved\(\)[\s\S]*?await saveScr\(\)/)
  assert.match(episode, /async function onNextStep\(\)[\s\S]*?await ensureScriptsSaved\(\)/)
  assert.match(episode, /async function doRewrite\(\)[\s\S]*?await ensureRawSaved\(\)[\s\S]*?runAgent\('script_rewriter'/)
  assert.match(episode, /async function doExtract\(target\)[\s\S]*?await ensureScriptsSaved\(\)/)
  assert.match(episode, /async function doBreakdown\(\)[\s\S]*?await ensureScriptsSaved\(\)/)
  assert.match(episode, /async function startStoryboard\(\)[\s\S]*?await ensureRawSaved\(\)[\s\S]*?await ensureScriptSaved\(\)/)
  assert.match(episode, /async function optimizeStoryboards\(\)[\s\S]*?await ensureScriptsSaved\(\)/)

  // 模板事件改为调用带落盘的处理器
  assert.match(episode, /@save-raw="onSaveRaw"/)
  assert.match(episode, /@save-script="onSaveScript"/)
  assert.match(episode, /@next-step="onNextStep"/)
  assert.match(episode, /@skip-rewrite="skipRewrite"/)
})

test('raw textarea saves on blur and shows autosave hint', () => {
  assert.match(scriptPanel, /@blur="\$emit\('saveRaw'\)"/)
  assert.match(scriptPanel, /t\('episode\.script\.autosaveHint'\)/)
})
