/**
 * 文件存储工具 — 下载远程文件到本地
 */
import fs from 'fs'
import path from 'path'
import sharp from 'sharp'
import { v4 as uuid } from 'uuid'
import { STORAGE_ROOT } from './paths.js'
import { fetchWithConnectRetry } from './http-client.js'

export class FileDownloadError extends Error {
  constructor(message: string, public readonly retryable: boolean, public readonly status?: number) {
    super(message)
    this.name = 'FileDownloadError'
  }
}

export interface DownloadFileOptions {
  /** 最大尝试次数（默认 3） */
  attempts?: number
  /** 单次请求超时毫秒（默认 60s） */
  timeoutMs?: number
  /** 首次重试退避毫秒（默认 500ms，之后指数递增） */
  retryDelayMs?: number
  /** 单文件大小上限（默认 100MB） */
  maxBytes?: number
}

const DEFAULT_DOWNLOAD_ATTEMPTS = 3
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 60_000
const DEFAULT_DOWNLOAD_RETRY_DELAY_MS = 500
const DEFAULT_DOWNLOAD_MAX_BYTES = 100 * 1024 * 1024

function detectImageExtFromMagic(buf: Buffer): string | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return '.png'
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg'
  if (buf.length >= 6 && buf.toString('ascii', 0, 4) === 'GIF8') return '.gif'
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return '.webp'
  if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) return '.bmp'
  if (buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp' && /^(avif|avis)$/.test(buf.toString('ascii', 8, 12))) return '.avif'
  return null
}

function extFromContentType(contentType: string | null): string | null {
  const mime = String(contentType || '').split(';')[0].trim().toLowerCase()
  const map: Record<string, string> = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'image/bmp': '.bmp',
    'image/avif': '.avif',
  }
  return map[mime] || null
}

function isRetryableDownloadError(err: unknown): boolean {
  if (err instanceof FileDownloadError) return err.retryable
  const name = (err as { name?: string } | null)?.name
  return err instanceof TypeError || name === 'TimeoutError' || name === 'AbortError'
}

/**
 * 下载远程文件到本地存储（流式校验、原子落盘、超时与重试）
 *
 * - 单次请求超时默认 60s；网络错误 / 超时 / 408 / 429 / 5xx 自动指数退避重试（默认最多 3 次）
 * - 写入同目录临时文件，校验非空与大小上限后原子改名，失败不留半截文件
 * - 图片按魔数识别真实扩展名（第三方 URL 无扩展名或带查询串时也能被 <img> 正确加载）
 * - 失败抛出带明确原因的 FileDownloadError（HTTP 状态 / 超时 / 空响应 / 过大）
 */
export async function downloadFile(url: string, subDir: string, options: DownloadFileOptions = {}): Promise<string> {
  const dir = path.join(STORAGE_ROOT, subDir)
  fs.mkdirSync(dir, { recursive: true })

  const attempts = Math.max(1, Math.floor(options.attempts ?? DEFAULT_DOWNLOAD_ATTEMPTS))
  const timeoutMs = options.timeoutMs ?? DEFAULT_DOWNLOAD_TIMEOUT_MS
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_DOWNLOAD_RETRY_DELAY_MS
  const maxBytes = options.maxBytes ?? DEFAULT_DOWNLOAD_MAX_BYTES

  let lastError: FileDownloadError | null = null
  let attemptsMade = 0
  for (let attempt = 0; attempt < attempts; attempt++) {
    attemptsMade += 1
    const tempPath = path.join(dir, `.download-${uuid()}.part`)
    try {
      let resp: Response
      try {
        resp = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
      } catch (err: any) {
        const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError'
        throw new FileDownloadError(
          timedOut ? `Download failed: timeout after ${timeoutMs}ms` : `Download failed: ${err?.message || 'network error'}`,
          true,
        )
      }
      if (!resp.ok) {
        await resp.body?.cancel().catch(() => {})
        throw new FileDownloadError(
          `Download failed: HTTP ${resp.status}`,
          [408, 425, 429].includes(resp.status) || resp.status >= 500,
          resp.status,
        )
      }
      const declared = Number(resp.headers.get('content-length') || 0)
      if (Number.isFinite(declared) && declared > maxBytes) {
        await resp.body?.cancel().catch(() => {})
        throw new FileDownloadError(`Download failed: file too large (${declared} bytes > ${maxBytes})`, false)
      }
      const buffer = Buffer.from(await resp.arrayBuffer())
      if (!buffer.length) throw new FileDownloadError('Download failed: empty response body', true)
      if (buffer.length > maxBytes) {
        throw new FileDownloadError(`Download failed: file too large (${buffer.length} bytes > ${maxBytes})`, false)
      }
      fs.writeFileSync(tempPath, buffer)
      const ext = detectImageExtFromMagic(buffer)
        || getExtFromUrl(url)
        || extFromContentType(resp.headers.get('content-type'))
        || '.bin'
      const filename = `${uuid()}${ext}`
      fs.renameSync(tempPath, path.join(dir, filename))
      // 返回相对路径（供 API 返回给前端）
      return `static/${subDir}/${filename}`
    } catch (err: any) {
      try { fs.rmSync(tempPath, { force: true }) } catch {}
      const wrapped = err instanceof FileDownloadError
        ? err
        : new FileDownloadError(`Download failed: ${err?.message || 'unknown error'}`, isRetryableDownloadError(err))
      lastError = wrapped
      if (!wrapped.retryable || attempt === attempts - 1) break
      await new Promise(resolve => setTimeout(resolve, retryDelayMs * 2 ** attempt))
    }
  }
  const base = lastError?.message || 'Download failed: unknown error'
  throw new FileDownloadError(attemptsMade > 1 ? `${base} (after ${attemptsMade} attempts)` : base, false, lastError?.status)
}

/**
 * 保存上传的文件
 */
export async function saveUploadedFile(data: ArrayBuffer, subDir: string, originalName: string): Promise<string> {
  const dir = path.join(STORAGE_ROOT, subDir)
  fs.mkdirSync(dir, { recursive: true })

  const ext = path.extname(originalName) || '.bin'
  const filename = `${uuid()}${ext}`
  const filePath = path.join(dir, filename)

  fs.writeFileSync(filePath, Buffer.from(data))
  return `static/${subDir}/${filename}`
}

function getExtFromUrl(url: string): string {
  try {
    const pathname = new URL(url).pathname
    const ext = path.extname(pathname).toLowerCase()
    if (/^\.[a-z0-9]{1,5}$/.test(ext)) return ext
  } catch {}
  return '.bin'
}

/**
 * 获取本地文件的绝对路径
 */
export function getAbsolutePath(relativePath: string): string {
  if (relativePath.startsWith('static/')) {
    return path.join(STORAGE_ROOT, relativePath.slice('static/'.length))
  }
  return path.join(STORAGE_ROOT, relativePath)
}

/**
 * 保存 Base64 编码的图片数据到本地存储
 * 用于 Gemini 等只返回 base64 数据的厂商
 */
export async function saveBase64Image(base64Data: string, mimeType: string, subDir: string): Promise<string> {
  const dir = path.join(STORAGE_ROOT, subDir)
  fs.mkdirSync(dir, { recursive: true })

  // 兼容 data URL 前缀与换行空白；空数据直接报错，不落空文件
  let raw = String(base64Data || '').trim()
  const parsed = raw.startsWith('data:') ? parseDataUrl(raw) : null
  if (parsed) {
    raw = parsed.data
    mimeType = parsed.mimeType || mimeType
  }
  raw = raw.replace(/\s+/g, '')
  const buffer = Buffer.from(raw, 'base64')
  if (!buffer.length) throw new Error('Save base64 image failed: empty image data')

  // 优先按文件魔数识别真实格式，其次回退 mimeType
  const ext = detectImageExtFromMagic(buffer) || mimeTypeToExt(mimeType)
  const filename = `${uuid()}${ext}`
  const tempPath = path.join(dir, `.base64-${uuid()}.part`)
  fs.writeFileSync(tempPath, buffer)
  fs.renameSync(tempPath, path.join(dir, filename))

  return `static/${subDir}/${filename}`
}

/** 由图片相对路径推导缩略图路径：static/images/x.png → static/images/x_thumb.webp */
export function thumbPathFor(relativePath: string): string {
  return relativePath.replace(/\.[^./]+$/, '_thumb.webp')
}

/**
 * 为已落盘图片生成列表页缩略图（宽 400 WebP，与原图同目录）。
 * 失败（文件损坏/格式异常等）返回 null，不阻断主流程。
 */
export async function generateImageThumb(relativePath: string): Promise<string | null> {
  try {
    const thumbRel = thumbPathFor(relativePath)
    // 经 Node Buffer 读写而非把文件路径直接传给 libvips：规避 Windows 中文路径编码差异与文件句柄占用
    const inputBuffer = fs.readFileSync(getAbsolutePath(relativePath))
    const thumbBuffer = await sharp(inputBuffer)
      .rotate()
      .resize({ width: 400, withoutEnlargement: true })
      .webp({ quality: 78 })
      .toBuffer()
    fs.writeFileSync(getAbsolutePath(thumbRel), thumbBuffer)
    return thumbRel
  } catch (err) {
    console.warn(`[storage] 缩略图生成失败 ${relativePath}:`, (err as Error).message)
    return null
  }
}

export function readImageAsDataUrl(relativePath: string): string {
  const filePath = getAbsolutePath(relativePath)
  const buffer = fs.readFileSync(filePath)
  const ext = path.extname(filePath).toLowerCase()
  const mimeType = extToMimeType(ext)
  return `data:${mimeType};base64,${buffer.toString('base64')}`
}

export async function readImageAsCompressedDataUrl(
  relativePath: string,
  options: {
    maxWidth?: number
    maxHeight?: number
    quality?: number
  } = {},
): Promise<string> {
  return compressImageAsDataUrl(fs.readFileSync(getAbsolutePath(relativePath)), options)
}

/**
 * 下载远程图片并压缩为 data URL（远程参考图归一化，供 multipart/base64 上传类厂商使用）
 */
export async function fetchImageAsCompressedDataUrl(
  url: string,
  options: {
    maxWidth?: number
    maxHeight?: number
    quality?: number
  } = {},
): Promise<string> {
  const resp = await fetchWithConnectRetry(
    url,
    { signal: AbortSignal.timeout(30_000) },
    { maxRetries: 1, backoffMs: [600], allowFiremuxFailover: false },
  )
  if (!resp.ok) throw new Error(`下载参考图失败: HTTP ${resp.status}`)
  return compressImageAsDataUrl(Buffer.from(await resp.arrayBuffer()), options)
}

/** sharp 输入 → 压缩 JPEG data URL（本地路径与远程下载共享同一压缩管线） */
async function compressImageAsDataUrl(
  input: string | Buffer,
  options: {
    maxWidth?: number
    maxHeight?: number
    quality?: number
  } = {},
): Promise<string> {
  const maxWidth = options.maxWidth ?? 768
  const maxHeight = options.maxHeight ?? 768
  const quality = options.quality ?? 68

  const resized = sharp(input).rotate().resize({
    width: maxWidth,
    height: maxHeight,
    fit: 'inside',
    withoutEnlargement: true,
  })
  const metadata = await resized.metadata()
  const output = metadata.hasAlpha
    ? await resized.flatten({ background: '#ffffff' }).jpeg({ quality, mozjpeg: true }).toBuffer()
    : await resized.jpeg({ quality, mozjpeg: true }).toBuffer()
  const mimeType = 'image/jpeg'
  return `data:${mimeType};base64,${output.toString('base64')}`
}

export function parseDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const match = String(dataUrl || '').match(/^data:([^;]+);base64,(.+)$/)
  if (!match) return null
  return {
    mimeType: match[1],
    data: match[2],
  }
}

function mimeTypeToExt(mimeType: string): string {
  const map: Record<string, string> = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/webp': '.webp',
    'image/gif': '.gif',
  }
  return map[mimeType] || '.png'
}

function extToMimeType(ext: string): string {
  const map: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
  }
  return map[ext] || 'image/png'
}
