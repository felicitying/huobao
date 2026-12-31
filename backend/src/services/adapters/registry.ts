/**
 * Provider Adapter 注册表
 * 按协议（内置厂商名即协议名，自定义厂商取 settings.protocol）返回对应的 Adapter 实例
 */
import { OpenAIImageAdapter } from './openai-image'
import { GeminiImageAdapter } from './gemini-image'
import { VolcEngineImageAdapter } from './volcengine-image'
import { VolcEngineVideoAdapter } from './volcengine-video'
import { MiniMaxVideoAdapter } from './minimax-video'
import { AliyunWanVideoAdapter } from './aliyun-wan-video'
import { SandaiVideoAdapter } from './sandai-video'
import { AgnesVideoAdapter } from './agnes-video'
import { HxyydsImageAdapter, HxyydsVideoAdapter } from './hxyyds'
import type { ImageProviderAdapter, VideoProviderAdapter } from './types'

// 图片 Adapter 注册表
export const imageAdapters: Record<string, ImageProviderAdapter> = {
  openai: new OpenAIImageAdapter(),
  gemini: new GeminiImageAdapter(),
  volcengine: new VolcEngineImageAdapter(),
  hxyyds: new HxyydsImageAdapter(),
}

// 视频 Adapter 注册表
export const videoAdapters: Record<string, VideoProviderAdapter> = {
  volcengine: new VolcEngineVideoAdapter(),
  minimax: new MiniMaxVideoAdapter(),
  aliyun: new AliyunWanVideoAdapter(),
  sandai: new SandaiVideoAdapter(),
  agnes: new AgnesVideoAdapter(),
  hxyyds: new HxyydsVideoAdapter(),
}

export function resolveImageAdapterKey(provider?: string | null, protocol?: string | null): string | null {
  const proto = String(protocol || '').trim().toLowerCase()
  if (proto && imageAdapters[proto]) return proto
  const name = String(provider || '').trim().toLowerCase()
  return imageAdapters[name] ? name : null
}

export function resolveVideoAdapterKey(provider?: string | null, protocol?: string | null): string | null {
  const proto = String(protocol || '').trim().toLowerCase()
  if (proto && videoAdapters[proto]) return proto
  const name = String(provider || '').trim().toLowerCase()
  return videoAdapters[name] ? name : null
}

/**
 * 获取图片 Adapter
 * @param provider 厂商名称（内置厂商名或用户自定义显示名）
 * @param protocol 接口协议（自定义厂商通过 settings.protocol 传入；缺省按 provider 解析）
 * @returns 对应的 Adapter
 */
export function getImageAdapter(provider: string, protocol?: string | null): ImageProviderAdapter {
  const key = resolveImageAdapterKey(provider, protocol)
  const adapter = key ? imageAdapters[key] : undefined
  if (!adapter) throw new Error(`Unsupported image provider: ${provider}`)
  return adapter
}

/**
 * 获取视频 Adapter
 * @param provider 厂商名称（内置厂商名或用户自定义显示名）
 * @param protocol 接口协议（自定义厂商通过 settings.protocol 传入；缺省按 provider 解析）
 * @returns 对应的 Adapter
 */
export function getVideoAdapter(provider: string, protocol?: string | null): VideoProviderAdapter {
  const key = resolveVideoAdapterKey(provider, protocol)
  const adapter = key ? videoAdapters[key] : undefined
  if (!adapter) throw new Error(`Unsupported video provider: ${provider}`)
  return adapter
}
