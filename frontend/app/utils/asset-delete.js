export function assetImageUrl(item) {
  return item?.image_url || item?.imageUrl || ''
}

export function assetImageLocalPath(item) {
  return item?.local_path || item?.localPath || ''
}

export function assetHasGeneratedImage(type, item) {
  if (!item) return false
  if (assetImageUrl(item)) return true
  if (type === 'character' && Array.isArray(item.stylings)) {
    return item.stylings.some(st => !!assetImageUrl(st))
  }
  return false
}

export function collectStylingImageIds(item) {
  return (item?.stylings || [])
    .filter(st => st && (assetImageUrl(st) || assetImageLocalPath(st)))
    .map(st => st.id)
}

export function assetImageClearPayload() {
  return { image_url: null, local_path: null }
}
