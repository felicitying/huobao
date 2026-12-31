/**
 * 视频单次时长策略与自动分段规划（单一事实来源）
 *
 * 与各视频适配器 normalizeDuration / normalizeSeconds / pickHxySeconds 的钳制规则保持一致：
 * - 分镜粒度仍是用户设定的整段时长（10/15/30/45 秒）
 * - 当整段时长超过当前视频模型单次生成上限时，按 video_prompt 的 3 秒时间行边界切成多条
 *   分段生成，全部完成后由 FFmpeg 拼接回完整分镜
 */

export const VIDEO_SEGMENT_DURATIONS = [10, 15, 30, 45] as const

export function isValidSegmentDuration(value: unknown): boolean {
  const n = Number(value)
  return (VIDEO_SEGMENT_DURATIONS as readonly number[]).includes(n)
}

export interface VideoDurationPolicy {
  min: number
  max: number | null
  mode: 'range' | 'catalog' | 'passthrough'
  supported?: number[]
}

export interface VideoPart {
  index: number
  startSec: number
  endSec: number
  duration: number
}

export interface VideoSplitPlan {
  needsSplit: boolean
  parts: VideoPart[]
  grid: number[]
  policy: VideoDurationPolicy
}

export interface ResolveVideoDurationPolicyInput {
  protocol?: string | null
  provider?: string | null
  model?: string | null
  catalogSeconds?: number[] | null
}

const PASSTHROUGH: VideoDurationPolicy = { min: 1, max: null, mode: 'passthrough' }

/** 把散落在各适配器里的时长钳制规则收敛为纯函数，规划与发送时钳制永不漂移 */
export function resolveVideoDurationPolicy(input: ResolveVideoDurationPolicyInput): VideoDurationPolicy {
  const proto = String(input.protocol || input.provider || '').trim().toLowerCase()
  const model = String(input.model || '').trim()

  if (proto === 'agnes') return { min: 4, max: 12, mode: 'range' }
  if (proto === 'volcengine') {
    if (/^doubao-seedance-2-5/i.test(model)) return { min: 4, max: 30, mode: 'range' }
    if (/^doubao-seedance-2-0/i.test(model)) return { min: 4, max: 15, mode: 'range' }
    return { ...PASSTHROUGH }
  }
  if (proto === 'minimax') {
    if (/^minimax-h3-fire$/i.test(model)) return { min: 4, max: 30, mode: 'range' }
    if (/^minimax-h3-max$/i.test(model)) return { min: 5, max: 15, mode: 'range' }
    if (/^minimax-h3/i.test(model)) return { min: 4, max: 15, mode: 'range' }
    return { ...PASSTHROUGH }
  }
  if (proto === 'aliyun') {
    if (/^happywan(?:-prime)?$/i.test(model)) return { min: 2, max: 45, mode: 'range' }
    if (/^wan3\.0-video(?:-prime)?$/i.test(model)) return { min: 2, max: 30, mode: 'range' }
    return { ...PASSTHROUGH }
  }
  if (proto === 'sandai') {
    if (/^magi-2/i.test(model)) return { min: 4, max: 30, mode: 'range' }
    return { ...PASSTHROUGH }
  }
  if (proto === 'hxyyds') {
    const supported = Array.from(new Set(
      (input.catalogSeconds || [])
        .map(n => Math.round(Number(n)))
        .filter(n => Number.isFinite(n) && n > 0),
    )).sort((a, b) => a - b)
    if (supported.length) {
      return { min: supported[0], max: supported[supported.length - 1], mode: 'catalog', supported }
    }
    return { ...PASSTHROUGH }
  }
  return { ...PASSTHROUGH }
}

/** video_prompt 时间行边界：10 秒为 3/6/10；其余每 3 秒一个边界直至总时长 */
export function buildTimelineGrid(totalSeconds: number): number[] {
  const total = Math.max(1, Math.round(Number(totalSeconds) || 0))
  if (total === 10) return [3, 6, 10]
  const cuts: number[] = []
  for (let t = 3; t < total; t += 3) cuts.push(t)
  cuts.push(total)
  return cuts
}

function normalizeGrid(grid: number[] | undefined, total: number): number[] {
  if (!Array.isArray(grid) || !grid.length) return buildTimelineGrid(total)
  const cuts = Array.from(new Set(
    grid.map(n => Number(n)).filter(n => Number.isFinite(n) && n > 0 && n < total),
  )).sort((a, b) => a - b)
  cuts.push(total)
  return cuts
}

function toParts(lengths: number[]): VideoPart[] {
  let cursor = 0
  return lengths.map((duration, i) => {
    const startSec = cursor
    cursor += duration
    return { index: i + 1, startSec, endSec: cursor, duration }
  })
}

function singlePart(total: number): VideoPart[] {
  return [{ index: 1, startSec: 0, endSec: total, duration: total }]
}

function buildPlan(total: number, cuts: number[], policy: VideoDurationPolicy, lengths: number[]): VideoSplitPlan {
  const parts = lengths.length ? toParts(lengths) : singlePart(total)
  return {
    needsSplit: parts.length > 1,
    parts,
    grid: cuts,
    policy,
  }
}

interface PartitionSearchContext {
  total: number
  boundaries: number[]
  min: number
  max: number
}

/** 给定条数 k 下，在时间网格上寻找一个合法切分（每条 ∈ [min,max]） */
function greedyPartitionLengths(ctx: PartitionSearchContext, k: number): number[] | null {
  const { total, boundaries, min, max } = ctx
  const canMemo = new Map<string, boolean>()

  const can = (idx: number, partsLeft: number): boolean => {
    const key = `${idx}:${partsLeft}`
    const cached = canMemo.get(key)
    if (cached !== undefined) return cached
    let ok = false
    if (partsLeft === 1) {
      const len = total - boundaries[idx]
      ok = len >= min && len <= max
    } else {
      for (let j = idx + 1; j < boundaries.length; j++) {
        const len = boundaries[j] - boundaries[idx]
        if (len > max) break
        if (len < min) continue
        if (can(j, partsLeft - 1)) { ok = true; break }
      }
    }
    canMemo.set(key, ok)
    return ok
  }

  if (!can(0, k)) return null
  const lengths: number[] = []
  let idx = 0
  for (let left = k; left > 1; left--) {
    for (let j = boundaries.length - 1; j > idx; j--) {
      const len = boundaries[j] - boundaries[idx]
      if (len > max) continue
      if (len < min) break
      if (can(j, left - 1)) {
        lengths.push(len)
        idx = j
        break
      }
    }
  }
  lengths.push(total - boundaries[idx])
  return lengths
}

/** 给定条数 k 下，尽量均分（同条数下优先前面的段更长） */
function balancedPartitionLengths(ctx: PartitionSearchContext, k: number): number[] | null {
  const { total, boundaries, min, max } = ctx
  const ideal = total / k
  const memo = new Map<string, { lengths: number[]; score: number } | null>()

  const lexGreater = (a: number[], b: number[]): boolean => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      if (a[i] !== b[i]) return a[i] > b[i]
    }
    return a.length > b.length
  }

  const solve = (idx: number, partsLeft: number): { lengths: number[]; score: number } | null => {
    const key = `${idx}:${partsLeft}`
    if (memo.has(key)) return memo.get(key) ?? null
    let best: { lengths: number[]; score: number } | null = null
    if (partsLeft === 1) {
      const len = total - boundaries[idx]
      if (len >= min && len <= max) {
        best = { lengths: [len], score: (len - ideal) ** 2 }
      }
    } else {
      for (let j = idx + 1; j < boundaries.length; j++) {
        const len = boundaries[j] - boundaries[idx]
        if (len > max) break
        if (len < min) continue
        const rest = solve(j, partsLeft - 1)
        if (!rest) continue
        const candidate = { lengths: [len, ...rest.lengths], score: (len - ideal) ** 2 + rest.score }
        if (!best
          || candidate.score < best.score - 1e-9
          || (Math.abs(candidate.score - best.score) <= 1e-9 && lexGreater(candidate.lengths, best.lengths))) {
          best = candidate
        }
      }
    }
    memo.set(key, best)
    return best
  }

  return solve(0, k)?.lengths ?? null
}

function planRangeLengths(total: number, min: number, max: number, cuts: number[]): number[] | null {
  if (total <= max && total >= min) return [total]
  const boundaries = [0, ...cuts]
  const ctx: PartitionSearchContext = { total, boundaries, min, max }
  const maxParts = Math.max(1, Math.floor(total / Math.max(1, min)))
  for (let k = 2; k <= maxParts; k++) {
    const greedy = greedyPartitionLengths(ctx, k)
    if (!greedy) continue
    const last = greedy[greedy.length - 1]
    if (k >= 3 && last <= max / 2) {
      const balanced = balancedPartitionLengths(ctx, k)
      if (balanced) return balanced
    }
    return greedy
  }
  return null
}

function planCatalogLengths(total: number, policy: VideoDurationPolicy, cuts: number[]): number[] | null {
  const supported = (policy.supported || []).filter(n => n > 0).sort((a, b) => a - b)
  if (!supported.length) return null
  if (supported.includes(total)) return [total]
  const maxCoin = supported[supported.length - 1]
  const cap = Math.max(total, Math.min(total + maxCoin, total + maxCoin))
  // dp[sum] = 用最少条数凑出 sum 的长度数组（同条数优先前面更长）
  const dp: (number[] | null)[] = new Array(cap + 1).fill(null)
  dp[0] = []
  const lexGreater = (a: number[], b: number[]): boolean => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      if (a[i] !== b[i]) return a[i] > b[i]
    }
    return a.length > b.length
  }
  for (let sum = 0; sum <= cap; sum++) {
    const current = dp[sum]
    if (!current) continue
    for (let i = supported.length - 1; i >= 0; i--) {
      const coin = supported[i]
      const next = sum + coin
      if (next > cap) continue
      const candidate = [...current, coin]
      const existing = dp[next]
      if (!existing || candidate.length < existing.length || (candidate.length === existing.length && lexGreater(candidate, existing))) {
        dp[next] = candidate
      }
    }
  }
  if (dp[total]?.length) return dp[total]
  for (let sum = total - 1; sum > 0; sum--) {
    if (dp[sum]?.length) return dp[sum]
  }
  return null
}

/**
 * 规划一个分镜整段时长要如何生成：
 * - 模型上限未知（passthrough）或时长不超过上限：不拆，走现有单任务路径
 * - range 模式：在时间网格上切成最少条，每条 ∈ [min,max]，同条数优先前面的段更长
 * - catalog 模式（hxyyds）：用目录 seconds 列表凑出最接近的总时长
 */
export function planVideoParts(
  totalSeconds: number,
  policy: VideoDurationPolicy,
  grid?: number[],
): VideoSplitPlan {
  const total = Math.max(1, Math.round(Number(totalSeconds) || 0))
  const cuts = normalizeGrid(grid, total)
  if (!policy || policy.mode === 'passthrough' || policy.max == null) {
    return buildPlan(total, cuts, policy || PASSTHROUGH, [total])
  }
  if (policy.mode === 'catalog') {
    const lengths = planCatalogLengths(total, policy, cuts)
    return buildPlan(total, cuts, policy, lengths || [total])
  }
  if (total <= policy.max) return buildPlan(total, cuts, policy, [total])
  const lengths = planRangeLengths(total, policy.min, policy.max, cuts)
  return buildPlan(total, cuts, policy, lengths || [total])
}
