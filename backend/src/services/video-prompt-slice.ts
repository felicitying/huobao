/**
 * 视频提示词按时间行切片（用于长分镜自动分段生成）
 *
 * 兼容两种时间行格式：
 * - 旧格式：`0-3秒：@角色 …`
 * - 新格式：`[0-3秒][镜头1·近景·平视·固定] @场景，@角色 …`
 * 切片后把行首时间标签重基为从 0 秒开始，并加上续段说明头。
 * 找不到时间行时退化为按非空行数比例切分，保证仍能分段生成。
 */
import type { VideoPart } from './video-duration.js'

export interface VideoPromptSlicePart {
  index: number
  total: number
  startSec: number
  endSec: number
  totalDuration: number
}

export interface VideoPromptSliceResult {
  prompt: string
  timed: boolean
  fallback: boolean
  lineCount: number
}

const TIMED_LINE_RE = /^\s*(\[?)\s*(\d+(?:\.\d+)?)\s*[-–—~～至]\s*(\d+(?:\.\d+)?)\s*(?:秒|s)\s*\]?\s*[：:]?\s*(.*)$/i

interface ParsedTimedLine {
  start: number
  end: number
  bracket: boolean
  rest: string
}

interface ParsedPrompt {
  headerLines: string[]
  timedLines: ParsedTimedLine[]
  nonEmptyLines: string[]
}

function formatSeconds(value: number): string {
  const rounded = Math.round(value * 10) / 10
  return Number.isInteger(rounded) ? String(rounded) : String(rounded)
}

export function parseVideoPromptTimedLines(prompt: string): { headerLines: string[]; timedLines: ParsedTimedLine[] } {
  const lines = String(prompt || '').split(/\r?\n/)
  const headerLines: string[] = []
  const timedLines: ParsedTimedLine[] = []
  let seenTimed = false
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue
    const match = line.match(TIMED_LINE_RE)
    if (match) {
      const start = Number(match[2])
      const end = Number(match[3])
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        seenTimed = true
        timedLines.push({
          start,
          end,
          bracket: match[1] === '[',
          rest: (match[4] || '').trim(),
        })
        continue
      }
    }
    if (!seenTimed) headerLines.push(line)
  }
  return { headerLines, timedLines }
}

function parsePrompt(prompt: string): ParsedPrompt {
  const { headerLines, timedLines } = parseVideoPromptTimedLines(prompt)
  const nonEmptyLines = String(prompt || '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
  return { headerLines, timedLines, nonEmptyLines }
}

export function buildContinuationHeader(part: VideoPromptSlicePart): string {
  const total = Math.max(1, part.total)
  const index = Math.min(total, Math.max(1, part.index))
  const start = formatSeconds(part.startSec)
  const end = formatSeconds(part.endSec)
  const duration = formatSeconds(part.totalDuration)
  if (total <= 1) return ''
  if (index === 1) {
    return `本段为完整分镜的第 1/${total} 段（原片 0–${end} 秒），后续还有续段，结尾请保持动作/视线/光影可衔接。`
  }
  if (index === total) {
    return `本段为完整分镜的第 ${index}/${total} 段（原片 ${start}–${duration} 秒），承接上一段结尾状态，完成本分镜收尾。`
  }
  return `本段为完整分镜的第 ${index}/${total} 段（原片 ${start}–${end} 秒），承接上一段结尾的人物站位、动作、服装与光影，保持角色/场景/光线一致，结尾为下一段留衔接。`
}

function rebaseTimedLine(line: ParsedTimedLine, partStart: number): string {
  const start = Math.max(0, Math.round((line.start - partStart) * 10) / 10)
  const end = Math.max(start, Math.round((line.end - partStart) * 10) / 10)
  const label = `${formatSeconds(start)}-${formatSeconds(end)}秒`
  if (line.bracket) {
    return `[${label}]${line.rest ? (line.rest.startsWith('[') ? line.rest : ` ${line.rest}`) : ''}`
  }
  return `${label}：${line.rest}`
}

function sliceByTimedLines(parsed: ParsedPrompt, part: VideoPromptSlicePart): string[] | null {
  const eps = 0.05
  const selected = parsed.timedLines.filter(line =>
    line.end > part.startSec + eps && line.start < part.endSec - eps
    || (Math.abs(line.start - part.startSec) <= eps && Math.abs(line.end - part.endSec) <= eps),
  )
  if (!selected.length) return null
  return selected.map(line => rebaseTimedLine(line, part.startSec))
}

function sliceByLineProportion(parsed: ParsedPrompt, part: VideoPromptSlicePart): string[] {
  const lines = parsed.nonEmptyLines
  if (!lines.length) return []
  if (lines.length === 1) return [lines[0]]
  const total = Math.max(1, part.totalDuration)
  const startRatio = Math.max(0, Math.min(1, part.startSec / total))
  const endRatio = Math.max(0, Math.min(1, part.endSec / total))
  let from = Math.floor(startRatio * lines.length + 1e-6)
  let to = Math.ceil(endRatio * lines.length - 1e-6)
  if (part.index === 1) from = 0
  if (part.index === part.total) to = lines.length
  if (to <= from) to = Math.min(lines.length, from + 1)
  from = Math.max(0, Math.min(lines.length - 1, from))
  return lines.slice(from, Math.max(from + 1, to))
}

/** 为一个分段生成独立提示词：风格/信息头（若有）+ 续段说明头 + 重基后的时间行 */
export function sliceVideoPromptForPart(
  prompt: string,
  part: VideoPromptSlicePart,
): VideoPromptSliceResult {
  const parsed = parsePrompt(prompt)
  const header = buildContinuationHeader(part)
  const timedSelection = parsed.timedLines.length ? sliceByTimedLines(parsed, part) : null
  if (timedSelection && timedSelection.length) {
    const body = [
      ...(header ? [header] : []),
      ...parsed.headerLines,
      ...timedSelection,
    ].join('\n')
    return { prompt: body, timed: true, fallback: false, lineCount: timedSelection.length }
  }
  const fallbackLines = sliceByLineProportion(parsed, part)
  const body = [
    ...(header ? [header] : []),
    ...fallbackLines,
  ].join('\n')
  return { prompt: body, timed: false, fallback: true, lineCount: fallbackLines.length }
}

/** 便捷入口：按 VideoPart[] 逐段切片 */
export function sliceVideoPromptForParts(
  prompt: string,
  parts: Pick<VideoPart, 'index' | 'startSec' | 'endSec' | 'duration'>[],
  totalDuration: number,
): VideoPromptSliceResult[] {
  return parts.map(part => sliceVideoPromptForPart(prompt, {
    index: part.index,
    total: parts.length,
    startSec: part.startSec,
    endSec: part.endSec,
    totalDuration,
  }))
}
