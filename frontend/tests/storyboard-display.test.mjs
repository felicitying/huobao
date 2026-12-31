import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  assignShotTimeRanges,
  buildAllCopyText,
  buildSegmentCopyText,
  buildStoryboardCards,
  formatClock,
  formatOptimizedAt,
  formatSecondsLabel,
  normalizeSnapshotStoryboards,
  normalizeStoryboardItem,
  parseOptimizeState,
  parseResultLabels,
  parseShotContent,
  parseVideoPromptSegments,
  resolveStep01Lists,
  splitDescriptionShots,
  toDurationSec,
} from '../app/utils/storyboard-display.js'

const read = (relPath) => readFileSync(new URL(relPath, import.meta.url), 'utf8')

test('time helpers format clocks, seconds labels and optimize timestamps', () => {
  assert.equal(toDurationSec(12), 12)
  assert.equal(toDurationSec(0), 10)
  assert.equal(toDurationSec(null), 10)
  assert.equal(toDurationSec('abc'), 10)
  assert.equal(formatClock(0), '00:00')
  assert.equal(formatClock(12), '00:12')
  assert.equal(formatClock(168), '02:48')
  assert.equal(formatSecondsLabel(4.5), '4.5')
  assert.equal(formatSecondsLabel(0), '0.0')
  assert.equal(formatOptimizedAt('not-a-date'), '')
  assert.match(formatOptimizedAt('2026-12-31T04:15:00.000Z'), /^\d{2}-\d{2} \d{2}:\d{2}$/)
})

test('splitDescriptionShots splits inline 【镜头N】 markers and preserves leading text', () => {
  const { intro, shots } = splitDescriptionShots('开场白。【镜头1】堂屋内昏黄油灯下。周长安说：「睡吧。」【镜头2】顾婉儿猛地抬头。')
  assert.equal(intro, '开场白。')
  assert.equal(shots.length, 2)
  assert.equal(shots[0].index, '1')
  assert.match(shots[0].text, /^堂屋内昏黄油灯下。/)
  assert.equal(shots[1].index, '2')
  assert.match(shots[1].text, /^顾婉儿猛地抬头。/)

  const plain = splitDescriptionShots('没有镜头标记的一段纯描述')
  assert.equal(plain.intro, '')
  assert.deepEqual(plain.shots, [{ index: '1', text: '没有镜头标记的一段纯描述' }])
  assert.deepEqual(splitDescriptionShots(''), { intro: '', shots: [] })
})

test('parseShotContent extracts highlighted dialogues without losing description text', () => {
  const text = '堂屋内昏黄油灯下，墙角两个破瓦盆接满雨水正往外溢；周长安浑身湿透站在门口，挠了挠头。周长安说：「那个……三姨妹，今天晚上你就在我床上睡吧。」'
  const segments = parseShotContent(text, { speakers: ['周长安', '顾婉儿'] })
  assert.equal(segments.length, 2)
  assert.equal(segments[0].type, 'desc')
  assert.match(segments[0].text, /堂屋内昏黄油灯下/)
  assert.equal(segments[1].type, 'dialogue')
  assert.equal(segments[1].speaker, '周长安')
  assert.equal(segments[1].line, '那个……三姨妹，今天晚上你就在我床上睡吧。')

  const multi = parseShotContent('顾婉儿小声羞愧地道歉。顾婉儿说：「对……对不起，我刚才误会你了。」周长安笑了笑。周长安说：「没事，你刚到这里来。」', { speakers: ['周长安', '顾婉儿'] })
  assert.deepEqual(multi.map(s => s.type), ['desc', 'dialogue', 'desc', 'dialogue'])
  assert.equal(multi[1].speaker, '顾婉儿')
  assert.equal(multi[3].speaker, '周长安')
  assert.equal(multi[2].text, '周长安笑了笑。')

  // 说话人前有多余文字时按已知角色名裁剪，前缀不丢失
  const trimmed = parseShotContent('然后周长安说：「你想什么呢？」', { speakers: ['周长安'] })
  assert.equal(trimmed[0].type, 'desc')
  assert.equal(trimmed[0].text, '然后')
  assert.equal(trimmed[1].speaker, '周长安')

  // 旁白与已知角色无引号台词
  const narration = parseShotContent('夜色渐深。旁白：三年后，旧城改造。', { speakers: [] })
  assert.equal(narration[1].type, 'dialogue')
  assert.equal(narration[1].speaker, '旁白')
  assert.equal(narration[1].line, '三年后，旧城改造。')

  const plainLine = parseShotContent('周长安：你想什么呢？', { speakers: ['周长安'] })
  assert.equal(plainLine.length, 1)
  assert.equal(plainLine[0].type, 'dialogue')
  assert.equal(plainLine[0].speaker, '周长安')
  assert.equal(plainLine[0].line, '你想什么呢？')

  // 解析不到台词时保留原描述
  const noDialogue = parseShotContent('纯环境空镜头，雨水顺着茅草屋顶往下淌。', { speakers: ['周长安'] })
  assert.deepEqual(noDialogue, [{ type: 'desc', text: '纯环境空镜头，雨水顺着茅草屋顶往下淌。' }])
})

test('buildStoryboardCards computes cumulative ranges, bindings, lens and per-shot timing', () => {
  const storyboards = [
    {
      id: 20, storyboard_number: 1, scene_id: 1, title: '雨夜让房', location: '周家茅草屋堂屋', time: '深夜，油灯昏黄，暴雨',
      shot_type: '中景+特写', angle: '平视', movement: '固定+缓推', duration: 12,
      atmosphere: '昏黄油灯暖光与窗外冷青雨光对比。',
      description: '【镜头1】周长安站在门口。周长安说：「睡吧。」【镜头2】顾婉儿猛地抬头。顾婉儿说：「什么？」【镜头3】周长安一愣。',
      character_ids: [5, 8], prop_ids: [],
    },
    {
      id: 21, storyboard_number: 2, scene_id: 1, title: '误会解开', location: '周家茅草屋堂屋', time: '深夜，油灯昏黄，暴雨',
      shot_type: '中景+特写', angle: '平视', movement: '固定+摇镜', duration: 8,
      atmosphere: '', description: '纯环境空镜。', character_ids: [], prop_ids: [3],
    },
  ]
  const chars = [{ id: 5, name: '顾婉儿' }, { id: 8, name: '周长安' }]
  const scenes = [{ id: 1, location: '周家茅草屋院内', time: '夜晚（暴雨）' }]
  const props = [{ id: 3, name: '家族树' }]

  const cards = buildStoryboardCards(storyboards, { chars, scenes, props })
  assert.equal(cards.length, 2)

  const first = cards[0]
  assert.equal(first.no, 1)
  assert.equal(first.rangeLabel, '[00:00-00:12]')
  assert.equal(first.durationSec, 12)
  assert.deepEqual(first.characters, ['顾婉儿', '周长安'])
  assert.equal(first.sceneText, '周家茅草屋堂屋 · 深夜，油灯昏黄，暴雨')
  assert.deepEqual(first.props, [])
  assert.equal(first.lens, '中景+特写 · 平视 · 固定+缓推')
  assert.equal(first.hasOverall, true)
  assert.equal(first.shots.length, 3)
  assert.equal(first.shots[0].label, '1-1')
  assert.equal(first.shots[1].label, '1-2')
  assert.equal(first.shots[0].startText, '0.0')
  assert.equal(first.shots[0].endText, '4.0')
  assert.equal(first.shots[2].endText, '12.0')
  assert.equal(first.shots[0].segments[1].type, 'dialogue')
  assert.equal(first.shots[0].segments[1].speaker, '周长安')

  const second = cards[1]
  assert.equal(second.rangeLabel, '[00:12-00:20]')
  assert.deepEqual(second.props, ['家族树'])
  assert.equal(second.hasOverall, true)
  assert.equal(second.sceneText, '周家茅草屋堂屋 · 深夜，油灯昏黄，暴雨')
  assert.equal(second.shots[0].label, '2-1')

  // 没有绑定任何资产时整体设定不显示（不编造）
  const bare = buildStoryboardCards([{ storyboard_number: 1, description: '空镜', duration: 5 }], {})
  assert.equal(bare[0].hasOverall, false)
  assert.equal(bare[0].sceneText, '')
  assert.equal(bare[0].rangeLabel, '[00:00-00:05]')

  // 无描述时给出空内容标记
  const empty = buildStoryboardCards([{ storyboard_number: 1, description: '', duration: 5 }], {})
  assert.equal(empty[0].hasContent, false)
  assert.equal(empty[0].shots.length, 0)

  // 快照 camelCase 归一化 + 绑定按 id 解析 + 描述前导文字不丢失
  const snapshot = normalizeSnapshotStoryboards({
    storyboards: [
      { storyboardNumber: 2, sceneId: 1, shotType: '近景', angle: '俯视', movement: '推镜', duration: 6, description: '前导文字【镜头1】动作', characterIds: [8], propIds: [] },
      { storyboardNumber: 1, sceneId: 1, shotType: '远景', duration: 4, description: '【镜头1】开场', characterIds: [], propIds: [3] },
    ],
  })
  assert.equal(snapshot.length, 2)
  const snapCards = buildStoryboardCards(snapshot, { chars, scenes, props })
  assert.equal(snapCards[0].no, 1, 'cards should be sorted by storyboard number')
  assert.equal(snapCards[1].no, 2)
  assert.equal(snapCards[0].rangeLabel, '[00:00-00:04]')
  assert.equal(snapCards[1].rangeLabel, '[00:04-00:10]')
  assert.deepEqual(snapCards[1].characters, ['周长安'])
  assert.equal(snapCards[1].lens, '近景 · 俯视 · 推镜')
  assert.equal(snapCards[1].introSegments[0].text, '前导文字')

  const normalized = normalizeStoryboardItem({ storyboard_number: 3, duration: 0 })
  assert.equal(normalized.storyboardNumber, 3)
  assert.equal(normalized.duration, 10)
})

test('parseResultLabels splits labeled result into people/blocking/status card without inventing lines', () => {
  const labeled = parseResultLabels('状态：误会形成，两人僵在原地 ｜ 画面总人数与唯一性：2 人（周长安、顾婉儿），画面不出现其他人物 ｜ 走位轨迹与空间关系：周长安立于堂屋门口，顾婉儿缩在屋角，二人相对而立 ｜ 光影：昏黄油灯主光 + 窗外冷青轮廓光')
  assert.equal(labeled.people, '2 人（周长安、顾婉儿），画面不出现其他人物')
  assert.equal(labeled.blocking, '周长安立于堂屋门口，顾婉儿缩在屋角，二人相对而立')
  assert.equal(labeled.statusCard, '状态：误会形成，两人僵在原地 ｜ 光影：昏黄油灯主光 + 窗外冷青轮廓光')

  // 旧数据 / 未优化：无标签整段作为状态卡，不显示人数与走位两行
  const legacy = parseResultLabels('顾婉儿羞恼后退，周长安愣在原地，误会已经形成。')
  assert.equal(legacy.people, '')
  assert.equal(legacy.blocking, '')
  assert.equal(legacy.statusCard, '顾婉儿羞恼后退，周长安愣在原地，误会已经形成。')

  // 使用半角竖线分隔同样可解析；空值返回空行
  const ascii = parseResultLabels('状态：缓和 | 画面总人数与唯一性：1 人（顾婉儿） | 走位轨迹与空间关系：顾婉儿在屋角低头')
  assert.equal(ascii.people, '1 人（顾婉儿）')
  assert.equal(ascii.blocking, '顾婉儿在屋角低头')
  assert.equal(ascii.statusCard, '状态：缓和')
  assert.deepEqual(parseResultLabels(''), { people: '', blocking: '', statusCard: '' })
  assert.deepEqual(parseResultLabels(null), { people: '', blocking: '', statusCard: '' })
})

test('shot timing prefers video_prompt time prefixes and falls back to even split', () => {
  const segs = parseVideoPromptSegments('0-3秒：@周家茅草屋堂屋内，昏黄油灯下……\n3-6秒：@周长安语气别扭地开口。\n6-9秒：切至屋角特写。\n9-12秒：切回中景。')
  assert.deepEqual(segs, [{ start: 0, end: 3 }, { start: 3, end: 6 }, { start: 6, end: 9 }, { start: 9, end: 12 }])
  assert.deepEqual(parseVideoPromptSegments('没有时间前缀的提示词'), [])
  assert.deepEqual(parseVideoPromptSegments('6-9秒：倒序\n0-3秒：异常'), [])

  // 3 个子镜头 + 4 个 3 秒段：最长的子镜头分配 2 个连续段，时间范围来自 video_prompt
  const texts = ['堂屋内昏黄油灯下，墙角两个破瓦盆接满雨水正往外溢；周长安浑身湿透站在门口，头发贴在额头上，挠了挠头，语气别扭地开口。', '缩在屋角的顾婉儿猛地抬头。', '周长安一愣。']
  const ranges = assignShotTimeRanges(texts, 12, '0-3秒：A\n3-6秒：B\n6-9秒：C\n9-12秒：D')
  assert.deepEqual(ranges, [{ start: 0, end: 6 }, { start: 6, end: 9 }, { start: 9, end: 12 }])

  // 段数与子镜头数量一致时一一对应
  assert.deepEqual(assignShotTimeRanges(['a', 'b'], 10, '0-4秒：a\n4-10秒：b'), [{ start: 0, end: 4 }, { start: 4, end: 10 }])

  // 无 video_prompt / 数量不匹配 / 越界（>2 倍）→ 按 duration 平均分
  assert.deepEqual(assignShotTimeRanges(['a', 'b'], 10, ''), [{ start: 0, end: 5 }, { start: 5, end: 10 }])
  assert.deepEqual(assignShotTimeRanges(['a', 'b'], 10, '0-2秒：a\n2-4秒：b\n4-6秒：c\n6-8秒：d\n8-10秒：e'), [{ start: 0, end: 5 }, { start: 5, end: 10 }])

  // 卡片集成：result 标签行 + video_prompt 时间 + 底部景别·运镜
  const cards = buildStoryboardCards([{
    storyboard_number: 1, duration: 12, shot_type: '中景+特写', angle: '平视', movement: '固定+缓推',
    atmosphere: '昏黄压抑', result: '状态：误会形成 ｜ 画面总人数与唯一性：2 人（周长安、顾婉儿） ｜ 走位轨迹与空间关系：门口与屋角相对 ｜ 光影：暖黄主光',
    description: '【镜头1】堂屋内周长安站在门口。周长安说：「睡吧。」【镜头2】顾婉儿猛地抬头。顾婉儿说：「什么？」【镜头3】周长安一愣。',
    video_prompt: '0-3秒：堂屋内\n3-6秒：周长安开口\n6-9秒：顾婉儿特写\n9-12秒：切回中景',
  }], {})
  const card = cards[0]
  assert.equal(card.resultLabels.people, '2 人（周长安、顾婉儿）')
  assert.equal(card.resultLabels.blocking, '门口与屋角相对')
  assert.equal(card.resultLabels.statusCard, '状态：误会形成 ｜ 光影：暖黄主光')
  assert.deepEqual(card.shots.map(s => [s.startText, s.endText]), [['0.0', '6.0'], ['6.0', '9.0'], ['9.0', '12.0']])
  assert.equal(card.footLens, '中景+特写 · 固定+缓推')
  assert.equal(card.lens, '中景+特写 · 平视 · 固定+缓推')
  assert.equal(card.hasOverall, true)

  const legacyCard = buildStoryboardCards([{ storyboard_number: 1, duration: 6, result: '旧状态描述', description: '【镜头1】空镜' }], {})[0]
  assert.equal(legacyCard.resultLabels.people, '')
  assert.equal(legacyCard.resultLabels.blocking, '')
  assert.equal(legacyCard.resultLabels.statusCard, '旧状态描述')
})

test('copy text builders produce readable segment and full text', () => {
  const cards = buildStoryboardCards([
    {
      storyboard_number: 1, title: '雨夜让房', shot_type: '中景', angle: '平视', movement: '缓推', duration: 10, atmosphere: '压抑',
      result: '状态：误会形成 ｜ 画面总人数与唯一性：1 人（周长安） ｜ 走位轨迹与空间关系：周长安立于门口',
      description: '【镜头1】堂屋内。周长安说：「睡吧。」', character_ids: [8], scene_id: 1,
    },
  ], { chars: [{ id: 8, name: '周长安' }], scenes: [{ id: 1, location: '堂屋', time: '深夜' }] })
  const labels = {
    segment: 'Segment {n}',
    overall: '[Overall]',
    characters: 'Characters',
    scene: 'Scene',
    props: 'Props',
    people: 'People',
    blocking: 'Blocking',
    statusCard: 'Status',
    atmosphere: 'Atmosphere',
    shot: 'Shot {n}',
    shotTime: '[{start}-{end}s]',
    desc: 'Visual',
    dialogue: 'Dialogue',
  }
  const text = buildSegmentCopyText(cards[0], labels)
  assert.match(text, /^Segment 1 \[00:00-00:10\] 雨夜让房/)
  assert.match(text, /\[Overall\]/)
  assert.match(text, /Characters：周长安/)
  assert.match(text, /Scene：堂屋 · 深夜/)
  assert.match(text, /People：1 人（周长安）/)
  assert.match(text, /Blocking：周长安立于门口/)
  assert.match(text, /Status：状态：误会形成/)
  assert.match(text, /Shot 1-1 \[0\.0-10\.0s\] 中景 · 平视 · 缓推/)
  assert.match(text, /Visual：堂屋内。/)
  assert.match(text, /Dialogue：周长安：睡吧。/)
  assert.match(text, /Atmosphere：压抑/)

  const all = buildAllCopyText([...cards, ...cards], labels)
  assert.equal(all.split('\n\n').length, 2)
  // 默认中文标签
  const zh = buildSegmentCopyText(cards[0], {})
  assert.match(zh, /^第 1 段 \[00:00-00:10\]/)
  assert.match(zh, /【整体设定】/)
  assert.match(zh, /画面总人数与唯一性：1 人（周长安）/)
  assert.match(zh, /走位轨迹与空间关系：周长安立于门口/)
  assert.match(zh, /状态卡：状态：误会形成/)
  assert.match(zh, /台词：周长安：睡吧。/)
})

test('optimize state parsing and STEP 01 tab data source resolution', () => {
  assert.deepEqual(parseOptimizeState(null), { optimizedAt: '', summary: '', originalSnapshotId: null })
  assert.deepEqual(parseOptimizeState('{bad json'), { optimizedAt: '', summary: '', originalSnapshotId: null })
  assert.deepEqual(
    parseOptimizeState(JSON.stringify({ optimizedAt: '2026-12-31T04:15:00.000Z', summary: '统一景别', originalSnapshotId: 2 })),
    { optimizedAt: '2026-12-31T04:15:00.000Z', summary: '统一景别', originalSnapshotId: 2 },
  )
  assert.equal(parseOptimizeState({ optimizedAt: 'x', originalSnapshotId: 'abc' }).originalSnapshotId, null)

  const current = [{ storyboard_number: 1, description: '优化后' }]
  const original = [{ storyboardNumber: 1, description: '优化前' }]

  const unoptimized = resolveStep01Lists({ optimized: false, current, original })
  assert.equal(unoptimized.storyboardList, current, '未优化时分镜 tab 展示当前分镜')
  assert.deepEqual(unoptimized.optimizedList, [], '未优化时镜头优化 tab 为空（显示引导态）')

  const optimized = resolveStep01Lists({ optimized: true, current, original })
  assert.equal(optimized.storyboardList, original, '已优化时分镜 tab 读取优化前快照')
  assert.equal(optimized.optimizedList, current, '已优化时镜头优化 tab 展示当前分镜')

  const loading = resolveStep01Lists({ optimized: true, current, original: [], loadingOriginal: true })
  assert.deepEqual(loading.storyboardList, [], '优化前快照加载中不误用优化后版本')
  assert.equal(loading.optimizedList, current)

  const fallback = resolveStep01Lists({ optimized: true, current, original: [], loadingOriginal: false })
  assert.equal(fallback.storyboardList, current, '快照不可用时降级展示当前分镜')
})

test('STEP 01 output panel, script panel and workbench wire two tabs without jumping to STEP 03', () => {
  const episode = read('../app/views/drama/episode.vue')
  const scriptPanel = read('../app/components/episode/StageScriptPanel.vue')
  const outputPanel = read('../app/components/episode/StoryboardOutputPanel.vue')
  const card = read('../app/components/episode/StoryboardSegmentCard.vue')
  const api = read('../app/composables/useApi.ts')

  // 开始分镜：保存后留在 STEP 01，清空已优化标记、切到分镜 tab 并运行 storyboard_breaker
  const startFn = episode.slice(episode.indexOf('async function startStoryboard()'), episode.indexOf('/** 「分镜优化」'))
  assert.match(startFn, /await ensureRawSaved\(\)[\s\S]*?await ensureScriptSaved\(\)/)
  assert.match(startFn, /clearStep01Optimize\(\)/)
  assert.match(startFn, /step01OutputTab\.value = 'storyboard'/)
  assert.match(startFn, /void doBreakdown\(\)/)
  assert.doesNotMatch(startFn, /goMainStage\(/, '开始分镜不得自动跳转到 STEP 03 视频制作页')

  // doBreakdown 重拆时清空已优化标记（STEP 03 重新分镜同样回到未优化态）
  const breakdownFn = episode.slice(episode.indexOf('async function doBreakdown()'), episode.indexOf('/** 拆分完成后刷新'))
  assert.match(breakdownFn, /optimizeResult\.value = null\s*\n\s*clearStep01Optimize\(\)/)

  // 分镜优化：首次记录优化前快照 id，完成后写 localStorage 标记并切到镜头优化 tab
  const optimizeFn = episode.slice(episode.indexOf('async function optimizeStoryboards()'), episode.indexOf('async function onOptimizeDone'))
  assert.match(optimizeFn, /let originalSnapshotId = step01Optimize\.value\.originalSnapshotId/)
  assert.match(optimizeFn, /episodeAPI\.createSnapshot\(epId\.value, 'storyboards', t\('episode\.sb\.optimizeSnapshotLabel'\)\)/)
  assert.match(optimizeFn, /if \(!originalSnapshotId\) originalSnapshotId = snap\?\.id \|\| null/)
  assert.match(optimizeFn, /pendingOriginalSnapshotId = originalSnapshotId/)
  const doneFn = episode.slice(episode.indexOf('async function onOptimizeDone'), episode.indexOf('/** 历史快照回滚后'))
  assert.match(doneFn, /step01Optimize\.value = \{\s*optimizedAt: new Date\(\)\.toISOString\(\),\s*summary,\s*originalSnapshotId: pendingOriginalSnapshotId \?\? step01Optimize\.value\.originalSnapshotId \?\? null,?\s*\}/)
  assert.match(doneFn, /persistStep01Optimize\(\)/)
  assert.match(doneFn, /step01OutputTab\.value = 'optimized'/)
  assert.match(doneFn, /void loadStep01OriginalSnapshot\(\)/)

  // 已优化标记 key、快照读取与回滚清理
  assert.match(episode, /const step01OptimizeKey = id => `huobao:step01:optimize:\$\{id\}`/)
  assert.match(episode, /localStorage\.setItem\(step01OptimizeKey\(epId\.value\), JSON\.stringify\(step01Optimize\.value\)\)/)
  assert.match(episode, /localStorage\.removeItem\(step01OptimizeKey\(epId\.value\)\)/)
  assert.match(episode, /episodeAPI\.snapshotDetail\(id, snapshotId\)/)
  assert.match(episode, /step01OriginalSbs\.value = normalizeSnapshotStoryboards\(detail\?\.payload\)/)
  assert.match(episode, /if \(snapshotModal\.value\.type === 'storyboards'\) \{\s*clearStep01Optimize\(\)\s*step01OutputTab\.value = 'storyboard'\s*\}/)
  assert.match(api, /snapshotDetail: \(id: number, snapshotId: number\) => api\.get<any>\(`\/episodes\/\$\{id\}\/snapshots\/\$\{snapshotId\}`\)/)

  // 修改按钮：原地编辑，保存后只更新本地 sbs（同步 STEP 03），不再跳转
  assert.doesNotMatch(episode, /function editStoryboardFromStep01/)
  const savedFn = episode.slice(episode.indexOf('function onStep01StoryboardSaved'), episode.indexOf('// 按需为单个分镜生成视频提示词'))
  assert.match(savedFn, /sbs\.value\.find\(item => item\.id === id\)/)
  assert.match(savedFn, /Object\.assign\(sb, payload\)/)
  assert.doesNotMatch(savedFn, /goMainStage\(/, '原地编辑保存不得跳转到 STEP 03')

  // STEP 01 面板接线：两 tab 数据源、快照查看、原地编辑保存与时长锁定透传
  assert.match(episode, /:storyboard-list="step01Lists\.storyboardList"/)
  assert.match(episode, /:optimized-list="step01Lists\.optimizedList"/)
  assert.match(episode, /:optimized="step01Optimized"/)
  assert.match(episode, /:duration-locked="episodeDurationLocked"/)
  assert.match(episode, /:locked-duration="episodeSegmentDuration"/)
  assert.match(episode, /v-model:output-tab="step01OutputTab"/)
  assert.match(episode, /@view-snapshot="openSnapshots\('storyboards'\)"/)
  assert.match(episode, /@storyboard-saved="onStep01StoryboardSaved"/)
  assert.doesNotMatch(episode, /@edit-storyboard=/)
  assert.match(scriptPanel, /:duration-locked="Boolean\(durationLocked\)"/)
  assert.match(scriptPanel, /@saved="d => \$emit\('storyboardSaved', d\)"/)
  assert.match(scriptPanel, /<StoryboardOutputPanel/)
  // 方案 A（左右分栏）：左列上下两张卡（原始内容 + AI 标准分镜剧本），右列分镜输出区
  assert.match(scriptPanel, /class="script-workspace-grid"/)
  assert.match(scriptPanel, /class="script-col"/)
  assert.ok(scriptPanel.indexOf('class="script-col"') < scriptPanel.indexOf('<StoryboardOutputPanel'), '分镜输出区位于右列')
  const rawIdx = scriptPanel.indexOf('script-pane-card is-source')
  const targetIdx = scriptPanel.indexOf('script-pane-card is-target')
  assert.ok(rawIdx > 0 && targetIdx > rawIdx && targetIdx < scriptPanel.indexOf('<StoryboardOutputPanel'), '原始内容与 AI 标准分镜剧本上下排列在左列')

  // 输出区：胶囊 tab 分镜 / 镜头优化、摘要条、空态、运行态、复制全部
  assert.match(outputPanel, /class="sb-tabs" role="tablist"/)
  assert.match(outputPanel, /t\('episode\.sbOut\.tabStoryboard'\)/)
  assert.match(outputPanel, /t\('episode\.sbOut\.tabOptimized'\)/)
  assert.match(outputPanel, /:class="\{ on: tab === 'storyboard' \}"/)
  assert.match(outputPanel, /:class="\{ on: tab === 'optimized' \}"/)
  assert.match(outputPanel, /const activeList = computed\(\(\) => \(props\.tab === 'optimized' \? props\.optimizedList : props\.storyboardList\)\)/)
  assert.match(outputPanel, /class="sb-opt-summary"/)
  assert.match(outputPanel, /t\('episode\.sb\.optimizeViewSnapshot'\)/)
  assert.match(outputPanel, /class="sb-run-banner"/)
  assert.match(outputPanel, /t\('episode\.sbOut\.emptyStoryboardTitle'\)/)
  assert.match(outputPanel, /t\('episode\.sbOut\.emptyOptimizedTitle'\)/)
  assert.match(outputPanel, /t\('episode\.sbOut\.copyAll'\)/)
  assert.match(outputPanel, /buildSegmentCopyText\(card, copyLabels\.value\)/)
  assert.match(outputPanel, /buildAllCopyText\(cards\.value, copyLabels\.value\)/)

  // 分段卡片：标题/时间/修改复制/整体设定/镜头行/台词行
  assert.match(card, /t\('episode\.sbOut\.segment', \{ n: card\.no \}\)/)
  assert.match(card, /\{\{ card\.rangeLabel \}\}/)
  assert.match(card, /t\('episode\.sbOut\.edit'\)/)
  assert.match(card, /t\('episode\.sbOut\.copy'\)/)
  assert.match(card, /class="sb-overall"/)
  assert.match(card, /t\('episode\.sbOut\.overall'\)/)
  assert.match(card, /v-if="card\.characters\.length"/)
  assert.match(card, /v-if="card\.sceneText"/)
  assert.match(card, /v-if="card\.props\.length"/)
  assert.match(card, /v-if="card\.resultLabels\?\.people"[\s\S]*?t\('episode\.sbOut\.people'\)/)
  assert.match(card, /v-if="card\.resultLabels\?\.blocking"[\s\S]*?t\('episode\.sbOut\.blocking'\)/)
  assert.match(card, /v-if="card\.resultLabels\?\.statusCard"[\s\S]*?t\('episode\.sbOut\.statusCard'\)/)
  assert.match(card, /\{\{ card\.footLens \}\}/)
  assert.match(outputPanel, /people: t\('episode\.sbOut\.people'\)/)
  assert.match(outputPanel, /blocking: t\('episode\.sbOut\.blocking'\)/)
  assert.match(outputPanel, /statusCard: t\('episode\.sbOut\.statusCard'\)/)
  // 分镜优化提示词要求 result 改写为带标签分段格式
  assert.match(optimizeFn, /状态卡 result（改写为带标签的分段文本：「状态：… ｜ 画面总人数与唯一性：… ｜ 走位轨迹与空间关系：…」/)
  assert.match(card, /t\('episode\.sbOut\.shot', \{ n: shot\.label \}\)/)
  assert.match(card, /t\('episode\.sbOut\.shotTime', \{ start: shot\.startText, end: shot\.endText \}\)/)
  assert.match(card, /shot\.lens/)
  assert.match(card, /class="sb-dialogue"/)
  assert.match(card, /seg\.speaker/)
  assert.match(card, /seg\.line/)
  assert.match(card, /t\('episode\.sbOut\.atmosphere'\)/)

  // 样式：蓝色胶囊 tab + 卡片/整体设定/台词行，全部走主题变量
  const css = read('../app/assets/episode-studio.css')
  assert.match(css, /\.script-workspace-grid \{[\s\S]*?grid-template-columns: minmax\(340px, 0\.82fr\) minmax\(0, 1\.3fr\)/)
  assert.match(css, /\.script-col \{[\s\S]*?flex-direction: column;[\s\S]*?overflow-y: auto;/)
  assert.match(css, /\.sb-output-card \{[\s\S]*?min-height: 0;[\s\S]*?flex-direction: column;/)
  assert.match(css, /\.sb-output-scroll \{[\s\S]*?flex: 1;[\s\S]*?overflow-y: auto;/)
  assert.match(css, /\.sb-tab\.on \{[\s\S]*?background: var\(--accent\);[\s\S]*?color: #ffffff;/)
  assert.match(css, /\.sb-overall \{[\s\S]*?background: var\(--bg-1\)/)
  assert.match(css, /\.sb-dialogue \{[\s\S]*?background: var\(--accent-bg\)/)
  assert.match(css, /\.sb-seg-card \{[\s\S]*?background: var\(--bg-0\)/)
  assert.match(css, /@media \(max-width: 1120px\) \{[\s\S]*?\.studio-fullscreen \.script-workspace-grid \{[\s\S]*?grid-template-columns: minmax\(0, 1fr\)/)
})
