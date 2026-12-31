/**
 * STEP 01 分镜输出区展示逻辑（纯函数，供组件与单测共用）
 */

const DEFAULT_DURATION = 10
const SHOT_MARK_RE = /【\s*镜头\s*(\d+)\s*】/g
const NON_SPEAKER_RE = /^(镜头\d+|画面|动作|环境|氛围|音效|BGM|景别)$/i
const QUOTED_DIALOGUE_RE = /([^\s，。！？；：、【】\[\]()（）「」“”"'\n]{1,20}?)(?:（[^）]*）)?(?:轻声|大声|冷声|低声|颤声|沉声|微笑着|冷笑|怒吼道|开口道|开口)?(?:说|道|喊|问|答)?\s*[：:]\s*[「“"]([^」”"\n]+)[」”"]/g
const NARRATION_RE = /(?:旁白|画外音|OS)\s*[：:]\s*[「“"]?([^」”"\n。！？!?]+[。！？!?]?)[」”"]?/gi

export function toDurationSec(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_DURATION
}

export function formatClock(totalSec) {
  const sec = Math.max(0, Math.round(Number(totalSec) || 0))
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function formatSecondsLabel(sec) {
  const n = Number(sec) || 0
  return (Math.round(n * 10) / 10).toFixed(1)
}

export function formatOptimizedAt(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function uniqueStrings(list) {
  return [...new Set(list.map(v => String(v || '').trim()).filter(Boolean))]
}

export function normalizeStoryboardItem(raw, index = 0) {
  const pick = (snake, camel) => raw?.[snake] ?? raw?.[camel]
  const num = Number(pick('storyboard_number', 'storyboardNumber'))
  const sceneId = pick('scene_id', 'sceneId')
  const charIds = pick('character_ids', 'characterIds')
  const propIds = pick('prop_ids', 'propIds')
  return {
    id: raw?.id ?? null,
    storyboardNumber: Number.isFinite(num) && num > 0 ? num : index + 1,
    sceneId: sceneId ?? null,
    title: raw?.title || '',
    location: raw?.location || '',
    time: raw?.time || '',
    shotType: pick('shot_type', 'shotType') || '',
    angle: raw?.angle || '',
    movement: raw?.movement || '',
    atmosphere: raw?.atmosphere || '',
    result: raw?.result || '',
    description: raw?.description || '',
    videoPrompt: pick('video_prompt', 'videoPrompt') || '',
    duration: toDurationSec(raw?.duration),
    characterIds: Array.isArray(charIds) ? charIds : [],
    propIds: Array.isArray(propIds) ? propIds : [],
  }
}

export function normalizeSnapshotStoryboards(payload) {
  const list = Array.isArray(payload?.storyboards)
    ? payload.storyboards
    : (Array.isArray(payload) ? payload : [])
  return list.map(normalizeStoryboardItem)
}

/** 按【镜头N】标记切分描述；无标记时整段作为镜头 1，标记前的文字放入 intro，保证不丢内容 */
export function splitDescriptionShots(description) {
  const text = String(description || '')
  const matches = [...text.matchAll(new RegExp(SHOT_MARK_RE.source, 'g'))]
  if (!matches.length) {
    const trimmed = text.trim()
    return { intro: '', shots: trimmed ? [{ index: '1', text: trimmed }] : [] }
  }
  const intro = text.slice(0, matches[0].index).trim()
  const shots = matches.map((m, i) => {
    const start = m.index + m[0].length
    const end = i + 1 < matches.length ? matches[i + 1].index : text.length
    return { index: m[1] || String(i + 1), text: text.slice(start, end).trim() }
  })
  return { intro, shots }
}

function collectPlainTailMatches(tail, speakers) {
  const matches = []
  for (const m of tail.matchAll(new RegExp(NARRATION_RE.source, 'gi'))) {
    const line = String(m[1] || '').trim()
    if (!line) continue
    matches.push({ start: m.index, end: m.index + m[0].length, speaker: '旁白', line })
  }
  if (speakers.length) {
    const alt = speakers.slice().sort((a, b) => b.length - a.length).map(escapeRegExp).join('|')
    const plainRe = new RegExp(`(?:^|[。！？；\\n])\\s*(${alt})\\s*[：:]\\s*([^\\n]+)`, 'g')
    for (const m of tail.matchAll(plainRe)) {
      const line = String(m[2] || '').trim()
      if (!line) continue
      const speaker = String(m[1] || '').trim()
      const speakerOffset = m[0].indexOf(speaker)
      const start = m.index + Math.max(0, speakerOffset)
      if (matches.some(x => start < x.end && m.index + m[0].length > x.start)) continue
      matches.push({ start, end: m.index + m[0].length, speaker, line })
    }
  }
  return matches.sort((a, b) => a.start - b.start)
}

/** 把单个镜头文本解析为有序片段：画面描述段落 + 高亮台词行（不丢原文） */
export function parseShotContent(text, options = {}) {
  const raw = String(text || '')
  if (!raw.trim()) return []
  const speakers = uniqueStrings(Array.isArray(options.speakers) ? options.speakers : [])
  const segments = []
  const pushDesc = (chunk) => {
    const cleaned = String(chunk || '').replace(/\s+/g, ' ').trim()
    if (cleaned) segments.push({ type: 'desc', text: cleaned })
  }
  const pushTail = (tail) => {
    if (!tail.trim()) return
    const tailMatches = collectPlainTailMatches(tail, speakers)
    let cursor = 0
    for (const m of tailMatches) {
      pushDesc(tail.slice(cursor, m.start))
      segments.push({ type: 'dialogue', speaker: m.speaker, line: m.line })
      cursor = m.end
    }
    pushDesc(tail.slice(cursor))
  }

  let cursor = 0
  for (const m of raw.matchAll(new RegExp(QUOTED_DIALOGUE_RE.source, 'g'))) {
    let rawSpeaker = String(m[1] || '').trim()
    const line = String(m[2] || '').trim()
    if (!line || !rawSpeaker || NON_SPEAKER_RE.test(rawSpeaker)) continue
    let prefix = ''
    if (speakers.length) {
      const known = speakers
        .filter(name => rawSpeaker.endsWith(name))
        .sort((a, b) => b.length - a.length)[0]
      if (known && rawSpeaker !== known) {
        prefix = rawSpeaker.slice(0, rawSpeaker.length - known.length)
        rawSpeaker = known
      }
    }
    const before = raw.slice(cursor, m.index) + prefix
    if (prefix) pushDesc(before)
    else pushTail(before)
    segments.push({ type: 'dialogue', speaker: rawSpeaker, line })
    cursor = m.index + m[0].length
  }
  pushTail(raw.slice(cursor))
  return segments
}

const RESULT_PEOPLE_RE = /^(?:画面总人数与唯一性|总人数与唯一性)\s*[：:]\s*([\s\S]+)$/
const RESULT_BLOCKING_RE = /^(?:走位轨迹与空间关系|走位轨迹|空间关系)\s*[：:]\s*([\s\S]+)$/

/**
 * 解析分镜 result（状态卡）：优化后为「 ｜ 」分隔的带标签分段文本，
 * 含「画面总人数与唯一性：」「走位轨迹与空间关系：」的段单独成行，其余段合并为状态卡；
 * 没有标签（旧数据/未优化）时整段作为状态卡，不编造额外行
 */
export function parseResultLabels(result) {
  const raw = String(result || '').trim()
  if (!raw) return { people: '', blocking: '', statusCard: '' }
  const parts = raw.split(/[｜|]/).map(s => s.trim()).filter(Boolean)
  let people = ''
  let blocking = ''
  const rest = []
  for (const part of parts) {
    const pm = part.match(RESULT_PEOPLE_RE)
    if (pm && !people) {
      people = pm[1].trim()
      continue
    }
    const bm = part.match(RESULT_BLOCKING_RE)
    if (bm && !blocking) {
      blocking = bm[1].trim()
      continue
    }
    rest.push(part)
  }
  return { people, blocking, statusCard: rest.join(' ｜ ') }
}

/** 解析 video_prompt 行首的「0-3秒：」「3-6秒：」时间前缀（按出现顺序返回） */
export function parseVideoPromptSegments(videoPrompt) {
  const text = String(videoPrompt || '')
  const segs = []
  const re = /(\d+(?:\.\d+)?)\s*[-–—~～至]\s*(\d+(?:\.\d+)?)\s*(?:秒|s)\s*(?:[：:]|(?=[\]\[【]))/gi
  for (const m of text.matchAll(re)) {
    const start = Number(m[1])
    const end = Number(m[2])
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue
    segs.push({ start, end })
  }
  for (let i = 1; i < segs.length; i++) {
    if (segs[i].start < segs[i - 1].start) return []
  }
  return segs
}

/**
 * 子镜头时间范围：优先把 description 的【镜头N】与 video_prompt 的时间段按顺序对应
 * （1 个子镜头对应 1-2 个连续段，多出的段按子镜头文本长度优先分配）；
 * 解析不出时间前缀或数量不匹配时按 duration 平均分（原型做法）
 */
export function assignShotTimeRanges(shotTexts, durationSec, videoPrompt) {
  const texts = Array.isArray(shotTexts) ? shotTexts : []
  const k = texts.length
  if (!k) return []
  const even = texts.map((_, i) => ({
    start: durationSec * i / k,
    end: durationSec * (i + 1) / k,
  }))
  const segs = parseVideoPromptSegments(videoPrompt)
  if (!segs.length || segs.length < k || segs.length > k * 2) return even
  const counts = new Array(k).fill(1)
  const extra = segs.length - k
  if (extra > 0) {
    const order = texts
      .map((text, i) => ({ i, len: String(text || '').length }))
      .sort((a, b) => b.len - a.len || a.i - b.i)
    for (let e = 0; e < extra; e++) counts[order[e % k].i] += 1
  }
  const ranges = []
  let cursor = 0
  for (let i = 0; i < k; i++) {
    const first = segs[cursor]
    const last = segs[cursor + counts[i] - 1]
    ranges.push({ start: first.start, end: last.end })
    cursor += counts[i]
  }
  for (let i = 0; i < ranges.length; i++) {
    if (!(ranges[i].end > ranges[i].start)) return even
    if (i > 0 && ranges[i].start < ranges[i - 1].start) return even
  }
  return ranges
}

/** 归一化单条分镜（兼容 API snake_case 与快照 camelCase），构建卡片视图模型 */
export function buildStoryboardCards(storyboards, ctx = {}) {
  const list = (Array.isArray(storyboards) ? storyboards : [])
    .map((raw, i) => normalizeStoryboardItem(raw, i))
    .sort((a, b) => a.storyboardNumber - b.storyboardNumber)
  const chars = Array.isArray(ctx.chars) ? ctx.chars : []
  const scenes = Array.isArray(ctx.scenes) ? ctx.scenes : []
  const props = Array.isArray(ctx.props) ? ctx.props : []
  const charById = new Map(chars.map(c => [String(c.id), c]))
  const sceneById = new Map(scenes.map(s => [String(s.id), s]))
  const propById = new Map(props.map(p => [String(p.id), p]))
  const speakers = uniqueStrings(chars.map(c => c.name))

  let cursor = 0
  return list.map((sb, index) => {
    const startSec = cursor
    const endSec = cursor + sb.duration
    cursor = endSec
    const characters = uniqueStrings(sb.characterIds.map(id => charById.get(String(id))?.name))
    const scene = sb.sceneId != null ? sceneById.get(String(sb.sceneId)) : null
    const sceneLocation = sb.location || scene?.location || ''
    const sceneTime = sb.time || scene?.time || ''
    const sceneText = [sceneLocation, sceneTime].filter(Boolean).join(' · ')
    const propNames = uniqueStrings(sb.propIds.map(id => propById.get(String(id))?.name))
    const lens = [sb.shotType, sb.angle, sb.movement].map(v => String(v || '').trim()).filter(Boolean).join(' · ')
    const footLens = [sb.shotType, sb.movement].map(v => String(v || '').trim()).filter(Boolean).join(' · ')
    const resultLabels = parseResultLabels(sb.result)
    const { intro, shots: rawShots } = splitDescriptionShots(sb.description)
    const timeRanges = assignShotTimeRanges(rawShots.map(s => s.text), sb.duration, sb.videoPrompt)
    const shots = rawShots.map((shot, i) => {
      const range = timeRanges[i] || { start: 0, end: sb.duration }
      return {
        label: `${sb.storyboardNumber}-${shot.index}`,
        startSec: range.start,
        endSec: range.end,
        startText: formatSecondsLabel(range.start),
        endText: formatSecondsLabel(range.end),
        lens,
        segments: parseShotContent(shot.text, { speakers }),
      }
    })
    const introSegments = intro ? parseShotContent(intro, { speakers }) : []
    const clockStart = formatClock(startSec)
    const clockEnd = formatClock(endSec)
    return {
      key: `${sb.storyboardNumber}-${sb.id ?? index}`,
      id: sb.id,
      no: sb.storyboardNumber,
      storyboardNumber: sb.storyboardNumber,
      startSec,
      endSec,
      clockStart,
      clockEnd,
      rangeLabel: `[${clockStart}-${clockEnd}]`,
      title: sb.title,
      durationSec: sb.duration,
      shotType: sb.shotType,
      angle: sb.angle,
      movement: sb.movement,
      result: sb.result,
      description: sb.description,
      atmosphere: sb.atmosphere,
      videoPrompt: sb.videoPrompt,
      characters,
      sceneText,
      props: propNames,
      lens,
      footLens,
      resultLabels,
      introSegments,
      shots,
      hasOverall: Boolean(
        characters.length || sceneText || propNames.length
        || resultLabels.people || resultLabels.blocking || resultLabels.statusCard,
      ),
      hasContent: Boolean(introSegments.length || shots.length),
    }
  })
}

/** STEP 01 卡片原地编辑可提交的文本字段（与 PUT /storyboards/:id 的 snake_case 字段一致） */
export const STORYBOARD_EDIT_FIELDS = ['title', 'shot_type', 'angle', 'movement', 'result', 'description', 'atmosphere', 'video_prompt']

/** 从卡片视图模型生成原地编辑草稿；锁定每段时长的集时长只读展示锁定值 */
export function storyboardToEditDraft(card, options = {}) {
  const lockedDuration = Number(options.lockedDuration)
  const durationLocked = Boolean(options.durationLocked)
  return {
    title: String(card?.title || ''),
    duration: durationLocked && Number.isFinite(lockedDuration) && lockedDuration > 0
      ? lockedDuration
      : toDurationSec(card?.durationSec ?? card?.duration),
    shot_type: String(card?.shotType || ''),
    angle: String(card?.angle || ''),
    movement: String(card?.movement || ''),
    result: String(card?.result || ''),
    description: String(card?.description || ''),
    atmosphere: String(card?.atmosphere || ''),
    video_prompt: String(card?.videoPrompt || card?.video_prompt || ''),
  }
}

/**
 * 构建原地编辑保存 payload：
 * - 文本字段裁剪首尾空白后全部提交（允许清空可选字段）
 * - 未锁定集 duration 必须是正数（保留 1 位小数）；锁定集不提交 duration（后端拒绝改动）
 * 返回 { payload, error }，error 为空或 'duration_invalid'
 */
export function buildStoryboardEditPayload(draft, options = {}) {
  const payload = {}
  for (const key of STORYBOARD_EDIT_FIELDS) {
    payload[key] = String(draft?.[key] ?? '').trim()
  }
  if (!options.durationLocked) {
    const n = Number(draft?.duration)
    if (!Number.isFinite(n) || n <= 0) return { payload: null, error: 'duration_invalid' }
    payload.duration = Math.round(n * 10) / 10
  }
  return { payload, error: '' }
}

export function buildSegmentCopyText(card, labels = {}) {
  const L = {
    segment: '第 {n} 段',
    overall: '【整体设定】',
    characters: '人物',
    scene: '场景',
    props: '道具',
    people: '画面总人数与唯一性',
    blocking: '走位轨迹与空间关系',
    statusCard: '状态卡',
    atmosphere: '氛围',
    shot: '镜头 {n}',
    shotTime: '[{start}-{end}秒]',
    desc: '画面描述',
    dialogue: '台词',
    ...labels,
  }
  const fmt = (tpl, vars) => String(tpl ?? '').replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''))
  const lines = []
  const head = [fmt(L.segment, { n: card.no }), card.rangeLabel, card.title].filter(Boolean).join(' ')
  lines.push(head)
  if (card.hasOverall) {
    lines.push(L.overall)
    if (card.characters?.length) lines.push(`${L.characters}：${card.characters.join('、')}`)
    if (card.sceneText) lines.push(`${L.scene}：${card.sceneText}`)
    if (card.props?.length) lines.push(`${L.props}：${card.props.join('、')}`)
    if (card.resultLabels?.people) lines.push(`${L.people}：${card.resultLabels.people}`)
    if (card.resultLabels?.blocking) lines.push(`${L.blocking}：${card.resultLabels.blocking}`)
    if (card.resultLabels?.statusCard) lines.push(`${L.statusCard}：${card.resultLabels.statusCard}`)
  }
  const pushSegments = (segments) => {
    for (const seg of segments || []) {
      if (seg.type === 'dialogue') lines.push(`${L.dialogue}：${seg.speaker}：${seg.line}`)
      else lines.push(`${L.desc}：${seg.text}`)
    }
  }
  pushSegments(card.introSegments)
  for (const shot of card.shots || []) {
    const time = fmt(L.shotTime, { start: shot.startText, end: shot.endText })
    lines.push([fmt(L.shot, { n: shot.label }), time, shot.lens].filter(Boolean).join(' '))
    pushSegments(shot.segments)
  }
  if (card.atmosphere) lines.push(`${L.atmosphere}：${card.atmosphere}`)
  return lines.join('\n')
}

export function buildAllCopyText(cards, labels = {}) {
  return (cards || []).map(card => buildSegmentCopyText(card, labels)).join('\n\n')
}

/** 已优化标记（localStorage 持久化内容）归一化 */
export function parseOptimizeState(raw) {
  const empty = { optimizedAt: '', summary: '', originalSnapshotId: null }
  if (!raw) return empty
  try {
    const p = typeof raw === 'string' ? JSON.parse(raw) : raw
    const id = Number(p?.originalSnapshotId)
    return {
      optimizedAt: typeof p?.optimizedAt === 'string' ? p.optimizedAt : '',
      summary: typeof p?.summary === 'string' ? p.summary : '',
      originalSnapshotId: Number.isFinite(id) && id > 0 ? id : null,
    }
  } catch {
    return empty
  }
}

/** STEP 01 分镜输出区两个 tab 的数据来源：分镜 = 已优化时读优化前快照，否则当前分镜；镜头优化 = 已优化时读当前分镜，否则空 */
export function resolveStep01Lists({ optimized, current, original, loadingOriginal = false }) {
  const cur = Array.isArray(current) ? current : []
  const orig = Array.isArray(original) ? original : []
  if (!optimized) return { storyboardList: cur, optimizedList: [] }
  return {
    storyboardList: orig.length ? orig : (loadingOriginal ? [] : cur),
    optimizedList: cur,
  }
}
