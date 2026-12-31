import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  VIDEO_SEGMENT_DURATIONS,
  isValidSegmentDuration,
  resolveVideoDurationPolicy,
  buildTimelineGrid,
  planVideoParts,
} from '../src/services/video-duration.ts'

test('segment duration tiers are exactly 10/15/30/45', () => {
  assert.deepEqual([...VIDEO_SEGMENT_DURATIONS], [10, 15, 30, 45])
  for (const ok of [10, 15, 30, 45]) assert.equal(isValidSegmentDuration(ok), true)
  for (const bad of [0, 5, 8, 12, 20, 60, 15.5, 'abc', null, undefined]) {
    assert.equal(isValidSegmentDuration(bad), false, `${String(bad)} should be rejected`)
  }
})

test('resolveVideoDurationPolicy matches every adapter single-generation limit', () => {
  const cases: [any, { min: number; max: number | null; mode: string }][] = [
    [{ protocol: 'agnes', model: 'agnes-video-2.5' }, { min: 4, max: 12, mode: 'range' }],
    [{ protocol: 'volcengine', model: 'doubao-seedance-2-5-pro' }, { min: 4, max: 30, mode: 'range' }],
    [{ protocol: 'volcengine', model: 'doubao-seedance-2-0' }, { min: 4, max: 15, mode: 'range' }],
    [{ protocol: 'volcengine', model: 'other-model' }, { min: 1, max: null, mode: 'passthrough' }],
    [{ protocol: 'minimax', model: 'MiniMax-H3-Fire' }, { min: 4, max: 30, mode: 'range' }],
    [{ protocol: 'minimax', model: 'MiniMax-H3-Max' }, { min: 5, max: 15, mode: 'range' }],
    [{ protocol: 'minimax', model: 'MiniMax-H3' }, { min: 4, max: 15, mode: 'range' }],
    [{ protocol: 'minimax', model: 'other' }, { min: 1, max: null, mode: 'passthrough' }],
    [{ protocol: 'aliyun', model: 'wan3.0-video' }, { min: 2, max: 30, mode: 'range' }],
    [{ protocol: 'aliyun', model: 'wan3.0-video-prime' }, { min: 2, max: 30, mode: 'range' }],
    [{ protocol: 'aliyun', model: 'happywan' }, { min: 2, max: 45, mode: 'range' }],
    [{ protocol: 'aliyun', model: 'happywan-prime' }, { min: 2, max: 45, mode: 'range' }],
    [{ protocol: 'aliyun', model: 'unknown' }, { min: 1, max: null, mode: 'passthrough' }],
    [{ protocol: 'sandai', model: 'magi-2' }, { min: 4, max: 30, mode: 'range' }],
    [{ protocol: 'sandai', model: 'other' }, { min: 1, max: null, mode: 'passthrough' }],
    [{ protocol: 'hxyyds', model: 'hxy-video', catalogSeconds: [10, 5] }, { min: 5, max: 10, mode: 'catalog' }],
    [{ protocol: 'hxyyds', model: 'hxy-video', catalogSeconds: [] }, { min: 1, max: null, mode: 'passthrough' }],
    [{ protocol: 'unknown', model: 'x' }, { min: 1, max: null, mode: 'passthrough' }],
  ]
  for (const [input, expected] of cases) {
    const policy = resolveVideoDurationPolicy(input)
    assert.equal(policy.min, expected.min, `${JSON.stringify(input)} min`)
    assert.equal(policy.max, expected.max, `${JSON.stringify(input)} max`)
    assert.equal(policy.mode, expected.mode, `${JSON.stringify(input)} mode`)
  }
  const catalog = resolveVideoDurationPolicy({ protocol: 'hxyyds', catalogSeconds: [10, 5, 10] })
  assert.deepEqual(catalog.supported, [5, 10])
})

test('timeline grid and split plans match the approved table', () => {
  assert.deepEqual(buildTimelineGrid(10), [3, 6, 10])
  assert.deepEqual(buildTimelineGrid(15), [3, 6, 9, 12, 15])
  assert.deepEqual(buildTimelineGrid(30), [3, 6, 9, 12, 15, 18, 21, 24, 27, 30])

  const agnes = resolveVideoDurationPolicy({ protocol: 'agnes', model: 'agnes-video-2.5' })
  const max15 = resolveVideoDurationPolicy({ protocol: 'minimax', model: 'MiniMax-H3' })
  const max30 = resolveVideoDurationPolicy({ protocol: 'aliyun', model: 'wan3.0-video' })
  const max45 = resolveVideoDurationPolicy({ protocol: 'aliyun', model: 'happywan' })
  const catalog = resolveVideoDurationPolicy({ protocol: 'hxyyds', catalogSeconds: [5, 10] })
  const passthrough = resolveVideoDurationPolicy({ protocol: 'unknown', model: 'x' })

  const lengths = (policy: any, dur: number) => planVideoParts(dur, policy).parts.map(p => p.duration)
  const check = (policy: any, expected: Record<number, number[]>) => {
    for (const [dur, parts] of Object.entries(expected)) {
      const d = Number(dur)
      const plan = planVideoParts(d, policy)
      assert.deepEqual(plan.parts.map(p => p.duration), parts, `duration ${d}`)
      assert.equal(plan.needsSplit, parts.length > 1, `needsSplit ${d}`)
      assert.equal(plan.parts.reduce((s, p) => s + p.duration, 0), d, `sum ${d}`)
      assert.equal(plan.parts[0].startSec, 0)
      assert.equal(plan.parts[plan.parts.length - 1].endSec, d)
      for (let i = 1; i < plan.parts.length; i++) {
        assert.equal(plan.parts[i].startSec, plan.parts[i - 1].endSec)
        assert.equal(plan.parts[i].index, i + 1)
      }
    }
  }

  check(agnes, { 10: [10], 15: [9, 6], 30: [12, 9, 9], 45: [12, 12, 12, 9] })
  check(max15, { 10: [10], 15: [15], 30: [15, 15], 45: [15, 15, 15] })
  check(max30, { 10: [10], 15: [15], 30: [30], 45: [30, 15] })
  check(max45, { 10: [10], 15: [15], 30: [30], 45: [45] })
  check(catalog, { 10: [10], 15: [10, 5], 30: [10, 10, 10], 45: [10, 10, 10, 10, 5] })
  check(passthrough, { 10: [10], 15: [15], 30: [30], 45: [45] })
  assert.deepEqual(lengths(passthrough, 45), [45])
  assert.equal(planVideoParts(45, passthrough).needsSplit, false)
})

test('split parts start/end are contiguous and align with timeline grid', () => {
  const agnes = resolveVideoDurationPolicy({ protocol: 'agnes' })
  const plan = planVideoParts(30, agnes)
  assert.deepEqual(plan.parts, [
    { index: 1, startSec: 0, endSec: 12, duration: 12 },
    { index: 2, startSec: 12, endSec: 21, duration: 9 },
    { index: 3, startSec: 21, endSec: 30, duration: 9 },
  ])
  // 自定义时间网格：切点必须落在网格边界上
  const custom = planVideoParts(30, agnes, [5, 10, 15, 20, 25, 30])
  for (const part of custom.parts.slice(0, -1)) {
    assert.ok([5, 10, 15, 20, 25].includes(part.endSec), `cut ${part.endSec} must be on grid`)
  }
  // 单段不拆时保留单 part
  const single = planVideoParts(10, agnes)
  assert.equal(single.needsSplit, false)
  assert.deepEqual(single.parts, [{ index: 1, startSec: 0, endSec: 10, duration: 10 }])
})
