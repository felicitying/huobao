/**
 * 前端视频单次时长策略与分段规划（与 backend/src/services/video-duration.ts 保持一致）
 * 用于 STEP 03 / 批量确认弹窗即时展示「当前模型单次上限 → 将自动拆为几条」与费用预估。
 */
export const VIDEO_SEGMENT_DURATIONS = [10, 15, 30, 45]

export function resolveVideoDurationPolicy({ protocol, provider, model, catalogSeconds } = {}) {
  const proto = String(protocol || provider || '').trim().toLowerCase()
  const name = String(model || '').trim()
  if (proto === 'agnes') return { min: 4, max: 12, mode: 'range' }
  if (proto === 'volcengine') {
    if (/^doubao-seedance-2-5/i.test(name)) return { min: 4, max: 30, mode: 'range' }
    if (/^doubao-seedance-2-0/i.test(name)) return { min: 4, max: 15, mode: 'range' }
    return { min: 1, max: null, mode: 'passthrough' }
  }
  if (proto === 'minimax') {
    if (/^minimax-h3-fire$/i.test(name)) return { min: 4, max: 30, mode: 'range' }
    if (/^minimax-h3-max$/i.test(name)) return { min: 5, max: 15, mode: 'range' }
    if (/^minimax-h3/i.test(name)) return { min: 4, max: 15, mode: 'range' }
    return { min: 1, max: null, mode: 'passthrough' }
  }
  if (proto === 'aliyun') {
    if (/^happywan(?:-prime)?$/i.test(name)) return { min: 2, max: 45, mode: 'range' }
    if (/^wan3\.0-video(?:-prime)?$/i.test(name)) return { min: 2, max: 30, mode: 'range' }
    return { min: 1, max: null, mode: 'passthrough' }
  }
  if (proto === 'sandai') {
    if (/^magi-2/i.test(name)) return { min: 4, max: 30, mode: 'range' }
    return { min: 1, max: null, mode: 'passthrough' }
  }
  if (proto === 'hxyyds') {
    const supported = Array.from(new Set(
      (catalogSeconds || []).map(n => Math.round(Number(n))).filter(n => Number.isFinite(n) && n > 0),
    )).sort((a, b) => a - b)
    if (supported.length) return { min: supported[0], max: supported[supported.length - 1], mode: 'catalog', supported }
    return { min: 1, max: null, mode: 'passthrough' }
  }
  return { min: 1, max: null, mode: 'passthrough' }
}

export function buildTimelineGrid(totalSeconds) {
  const total = Math.max(1, Math.round(Number(totalSeconds) || 0))
  if (total === 10) return [3, 6, 10]
  const cuts = []
  for (let t = 3; t < total; t += 3) cuts.push(t)
  cuts.push(total)
  return cuts
}

function normalizeGrid(grid, total) {
  if (!Array.isArray(grid) || !grid.length) return buildTimelineGrid(total)
  const cuts = Array.from(new Set(
    grid.map(Number).filter(n => Number.isFinite(n) && n > 0 && n < total),
  )).sort((a, b) => a - b)
  cuts.push(total)
  return cuts
}

function toParts(lengths) {
  let cursor = 0
  return lengths.map((duration, i) => {
    const startSec = cursor
    cursor += duration
    return { index: i + 1, startSec, endSec: cursor, duration }
  })
}

function greedyPartitionLengths(total, boundaries, min, max, k) {
  const memo = new Map()
  const can = (idx, partsLeft) => {
    const key = `${idx}:${partsLeft}`
    if (memo.has(key)) return memo.get(key)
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
    memo.set(key, ok)
    return ok
  }
  if (!can(0, k)) return null
  const lengths = []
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

function balancedPartitionLengths(total, boundaries, min, max, k) {
  const ideal = total / k
  const memo = new Map()
  const lexGreater = (a, b) => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      if (a[i] !== b[i]) return a[i] > b[i]
    }
    return a.length > b.length
  }
  const solve = (idx, partsLeft) => {
    const key = `${idx}:${partsLeft}`
    if (memo.has(key)) return memo.get(key)
    let best = null
    if (partsLeft === 1) {
      const len = total - boundaries[idx]
      if (len >= min && len <= max) best = { lengths: [len], score: (len - ideal) ** 2 }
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

function planRangeLengths(total, min, max, cuts) {
  if (total <= max && total >= min) return [total]
  const boundaries = [0, ...cuts]
  const maxParts = Math.max(1, Math.floor(total / Math.max(1, min)))
  for (let k = 2; k <= maxParts; k++) {
    const greedy = greedyPartitionLengths(total, boundaries, min, max, k)
    if (!greedy) continue
    const last = greedy[greedy.length - 1]
    if (k >= 3 && last <= max / 2) {
      const balanced = balancedPartitionLengths(total, boundaries, min, max, k)
      if (balanced) return balanced
    }
    return greedy
  }
  return null
}

function planCatalogLengths(total, policy) {
  const supported = (policy.supported || []).filter(n => n > 0).sort((a, b) => a - b)
  if (!supported.length) return null
  if (supported.includes(total)) return [total]
  const maxCoin = supported[supported.length - 1]
  const cap = total + maxCoin
  const dp = new Array(cap + 1).fill(null)
  dp[0] = []
  const lexGreater = (a, b) => {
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

export function planVideoParts(totalSeconds, policy, grid) {
  const total = Math.max(1, Math.round(Number(totalSeconds) || 0))
  const cuts = normalizeGrid(grid, total)
  const single = { needsSplit: false, parts: toParts([total]), grid: cuts, policy }
  if (!policy || policy.mode === 'passthrough' || policy.max == null) return single
  if (policy.mode === 'catalog') {
    const lengths = planCatalogLengths(total, policy)
    if (!lengths) return single
    const parts = toParts(lengths)
    return { needsSplit: parts.length > 1, parts, grid: cuts, policy }
  }
  if (total <= policy.max) return single
  const lengths = planRangeLengths(total, policy.min, policy.max, cuts)
  if (!lengths) return single
  const parts = toParts(lengths)
  return { needsSplit: parts.length > 1, parts, grid: cuts, policy }
}

export function formatPartsDuration(parts) {
  return (parts || []).map(p => `${p.duration}s`).join(' + ')
}
