/**
 * 通用请求扩展：把配置里的 extra_headers / extra_body 合并到适配器请求。
 * - extra_headers 合并进请求头（同名覆盖默认头）
 * - extra_body 仅合并进 JSON 对象请求体；FormData/multipart 请求跳过且不报错
 */
import type { AIConfig, ProviderRequest } from './types'

export function applyExtraHeaders<T extends Record<string, string>>(
  headers: T,
  extraHeaders?: Record<string, string> | null,
): Record<string, string> {
  if (!extraHeaders || typeof extraHeaders !== 'object' || Array.isArray(extraHeaders)) return { ...headers }
  const merged: Record<string, string> = { ...headers }
  for (const [key, value] of Object.entries(extraHeaders)) {
    if (!key.trim() || value === null || value === undefined) continue
    if (typeof value === 'object') continue
    merged[key] = String(value)
  }
  return merged
}

export function applyExtraBody(body: any, extraBody?: Record<string, any> | null): any {
  if (!extraBody || typeof extraBody !== 'object' || Array.isArray(extraBody)) return body
  if (typeof FormData !== 'undefined' && body instanceof FormData) return body
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body
  return { ...body, ...extraBody }
}

export function finalizeProviderRequest(request: ProviderRequest, config: AIConfig): ProviderRequest {
  return {
    ...request,
    headers: applyExtraHeaders(request.headers, config.extraHeaders),
    body: applyExtraBody(request.body, config.extraBody),
  }
}
