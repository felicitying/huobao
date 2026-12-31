/** 图片是否已落到本地 static 文件（image_url 为 static/ 或 /static/ 开头，且不是 http(s) 远程地址） */
export function isAssetImageLocal(item) {
  const raw = String(item?.image_url || item?.imageUrl || '').trim()
  if (!raw) return false
  if (/^(?:https?:)?\/\//i.test(raw)) return false
  return /^\/?static\//i.test(raw)
}
