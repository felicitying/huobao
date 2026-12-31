/**
 * 本地资产管理路由
 *
 * GET    /api/v1/assets          → 本地图片/视频资产列表（支持 type / drama_id / episode_id / source_type / q / include_missing 过滤）
 * GET    /api/v1/assets/:id      → 单个资产详情
 * DELETE /api/v1/assets/:id?confirm=1 → 删除本地文件并清空引用（缺少 confirm=1 时拒绝，需二次确认）
 */
import { Hono } from 'hono'
import { badRequest, notFound, success } from '../utils/response.js'
import { AssetDeleteError, deleteAsset, getAsset, listAssets, type AssetMediaType } from '../services/asset-library.js'

const app = new Hono()

app.get('/', async (c) => {
  const rawType = c.req.query('type')
  const type: AssetMediaType | undefined = rawType === 'image' || rawType === 'video' ? rawType : undefined
  const dramaId = Number(c.req.query('drama_id'))
  const episodeId = Number(c.req.query('episode_id'))
  const includeMissingRaw = c.req.query('include_missing')
  const includeMissing = includeMissingRaw !== '0' && includeMissingRaw !== 'false'
  const data = await listAssets({
    type,
    sourceType: c.req.query('source_type') || undefined,
    dramaId: Number.isFinite(dramaId) && dramaId > 0 ? dramaId : undefined,
    episodeId: Number.isFinite(episodeId) && episodeId > 0 ? episodeId : undefined,
    q: c.req.query('q') || undefined,
    includeMissing,
  })
  return success(c, data)
})

app.get('/:id', async (c) => {
  const item = await getAsset(c.req.param('id'))
  if (!item) return notFound(c, '资产不存在')
  return success(c, item)
})

app.delete('/:id', async (c) => {
  const confirm = c.req.query('confirm')
  if (confirm !== '1' && confirm !== 'true') {
    return badRequest(c, '删除资产需要确认：请携带 confirm=1 再次请求')
  }
  try {
    const result = await deleteAsset(c.req.param('id'))
    return success(c, result)
  } catch (error) {
    if (error instanceof AssetDeleteError) {
      if (error.code === 'not_found') return notFound(c, error.message)
      return badRequest(c, error.message)
    }
    throw error
  }
})

export default app
