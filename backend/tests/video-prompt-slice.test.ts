import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseVideoPromptTimedLines,
  buildContinuationHeader,
  sliceVideoPromptForPart,
  sliceVideoPromptForParts,
} from '../src/services/video-prompt-slice.ts'
import { resolveVideoDurationPolicy, planVideoParts } from '../src/services/video-duration.ts'

const timedPrompt = (total: number) => {
  const lines: string[] = []
  for (let t = 0; t < total; t += 3) {
    const end = Math.min(total, t + 3)
    lines.push(`${t}-${end}秒：镜头${lines.length + 1} 画面与台词`)
  }
  return lines.join('\n')
}

test('parseVideoPromptTimedLines accepts colon format and bracket format with header lines', () => {
  const legacy = parseVideoPromptTimedLines('风格：霓虹冷光\n0-3秒：A\n3-6秒：B')
  assert.deepEqual(legacy.headerLines, ['风格：霓虹冷光'])
  assert.equal(legacy.timedLines.length, 2)
  assert.deepEqual(legacy.timedLines[0], { start: 0, end: 3, bracket: false, rest: 'A' })

  const bracket = parseVideoPromptTimedLines('[0-3秒][镜头1·近景·平视·固定] @林深抬头\n[3-6秒][镜头2·中景·平视·慢推] @苏晚递信')
  assert.equal(bracket.headerLines.length, 0)
  assert.equal(bracket.timedLines.length, 2)
  assert.deepEqual(bracket.timedLines[0], { start: 0, end: 3, bracket: true, rest: '[镜头1·近景·平视·固定] @林深抬头' })
  assert.deepEqual(bracket.timedLines[1], { start: 3, end: 6, bracket: true, rest: '[镜头2·中景·平视·慢推] @苏晚递信' })

  const mixed = parseVideoPromptTimedLines('0-3秒：A\n[3-6秒][镜头2] B\n6-9s: C')
  assert.equal(mixed.timedLines.length, 3)
  assert.equal(mixed.timedLines[2].rest, 'C')
})

test('continuation headers describe first, middle and last part in Chinese', () => {
  assert.equal(buildContinuationHeader({ index: 1, total: 1, startSec: 0, endSec: 10, totalDuration: 10 }), '')
  const first = buildContinuationHeader({ index: 1, total: 3, startSec: 0, endSec: 12, totalDuration: 30 })
  assert.match(first, /第 1\/3 段/)
  assert.match(first, /原片 0–12 秒/)
  assert.match(first, /后续还有续段/)
  const mid = buildContinuationHeader({ index: 2, total: 3, startSec: 12, endSec: 21, totalDuration: 30 })
  assert.match(mid, /第 2\/3 段/)
  assert.match(mid, /原片 12–21 秒/)
  assert.match(mid, /承接上一段结尾/)
  const last = buildContinuationHeader({ index: 3, total: 3, startSec: 21, endSec: 30, totalDuration: 30 })
  assert.match(last, /第 3\/3 段/)
  assert.match(last, /原片 21–30 秒/)
  assert.match(last, /收尾/)
})

test('30s prompt slices into 12+9+9 parts with rebased time lines and headers', () => {
  const agnes = resolveVideoDurationPolicy({ protocol: 'agnes' })
  const plan = planVideoParts(30, agnes)
  assert.deepEqual(plan.parts.map(p => p.duration), [12, 9, 9])
  const prompt = `风格：霓虹冷光\n${timedPrompt(30)}`
  const slices = sliceVideoPromptForParts(prompt, plan.parts, 30)
  assert.equal(slices.length, 3)

  assert.equal(slices[0].timed, true)
  assert.equal(slices[0].fallback, false)
  assert.equal(slices[0].lineCount, 4)
  const p1 = slices[0].prompt.split('\n')
  assert.match(p1[0], /第 1\/3 段（原片 0–12 秒）/)
  assert.equal(p1[1], '风格：霓虹冷光')
  assert.equal(p1[2], '0-3秒：镜头1 画面与台词')
  assert.equal(p1[5], '9-12秒：镜头4 画面与台词')

  assert.equal(slices[1].lineCount, 3)
  const p2 = slices[1].prompt.split('\n')
  assert.match(p2[0], /第 2\/3 段（原片 12–21 秒）/)
  assert.equal(p2[2], '0-3秒：镜头5 画面与台词')
  assert.equal(p2[3], '3-6秒：镜头6 画面与台词')
  assert.equal(p2[4], '6-9秒：镜头7 画面与台词')

  assert.equal(slices[2].lineCount, 3)
  const p3 = slices[2].prompt.split('\n')
  assert.match(p3[0], /第 3\/3 段（原片 21–30 秒）/)
  assert.equal(p3[2], '0-3秒：镜头8 画面与台词')
  assert.equal(p3[4], '6-9秒：镜头10 画面与台词')
})

test('bracket format keeps shot labels and rebases per part', () => {
  const agnes = resolveVideoDurationPolicy({ protocol: 'agnes' })
  const plan = planVideoParts(15, agnes)
  assert.deepEqual(plan.parts.map(p => p.duration), [9, 6])
  const lines: string[] = []
  for (let t = 0; t < 15; t += 3) {
    lines.push(`[${t}-${t + 3}秒][镜头${lines.length + 1}·近景·平视·固定] @林深说：「台词${lines.length + 1}」`)
  }
  const slices = sliceVideoPromptForParts(lines.join('\n'), plan.parts, 15)
  assert.equal(slices.length, 2)
  assert.equal(slices[0].lineCount, 3)
  const p1 = slices[0].prompt.split('\n')
  assert.match(p1[0], /第 1\/2 段（原片 0–9 秒）/)
  assert.equal(p1[1], '[0-3秒][镜头1·近景·平视·固定] @林深说：「台词1」')
  assert.equal(p1[3], '[6-9秒][镜头3·近景·平视·固定] @林深说：「台词3」')
  const p2 = slices[1].prompt.split('\n')
  assert.match(p2[0], /第 2\/2 段（原片 9–15 秒）/)
  assert.equal(p2[1], '[0-3秒][镜头4·近景·平视·固定] @林深说：「台词4」')
  assert.equal(p2[2], '[3-6秒][镜头5·近景·平视·固定] @林深说：「台词5」')
})

test('prompt without time lines falls back to proportional line slicing', () => {
  const prompt = '第一行画面\n第二行画面\n第三行画面\n第四行画面'
  const slices = sliceVideoPromptForParts(prompt, [
    { index: 1, startSec: 0, endSec: 5, duration: 5 },
    { index: 2, startSec: 5, endSec: 10, duration: 5 },
  ], 10)
  assert.equal(slices.length, 2)
  assert.equal(slices[0].timed, false)
  assert.equal(slices[0].fallback, true)
  assert.match(slices[0].prompt, /第一行画面[\s\S]*第二行画面/)
  assert.doesNotMatch(slices[0].prompt, /第三行画面/)
  assert.match(slices[1].prompt, /第三行画面[\s\S]*第四行画面/)
  assert.doesNotMatch(slices[1].prompt, /第一行画面/)

  const single = sliceVideoPromptForParts('只有一行提示词', [
    { index: 1, startSec: 0, endSec: 4, duration: 4 },
    { index: 2, startSec: 4, endSec: 8, duration: 4 },
  ], 8)
  for (const slice of single) {
    assert.match(slice.prompt, /只有一行提示词/)
    assert.equal(slice.fallback, true)
  }
  assert.match(single[0].prompt, /第 1\/2 段/)
  assert.match(single[1].prompt, /第 2\/2 段/)

  const empty = sliceVideoPromptForPart('', { index: 1, total: 2, startSec: 0, endSec: 5, totalDuration: 10 })
  assert.equal(empty.prompt, buildContinuationHeader({ index: 1, total: 2, startSec: 0, endSec: 5, totalDuration: 10 }))
  assert.equal(empty.fallback, true)
})
