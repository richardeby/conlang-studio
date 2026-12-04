import { getAsset } from '../data/assets'

/**
 * Drawn symbols are stored as 512² PNGs, so there is no vector weight to change.
 * For the composer's global weight we dilate the stroke raster (draw it repeatedly
 * around a small circle), which thickens the ink without touching the geometry.
 * Imported photographs never go through this path.
 */
const cache = new Map<string, Promise<string | undefined>>()

export function weightedStrokeUrl(assetId: string, weight: number): Promise<string | undefined> {
  const clamped = Math.min(2, Math.max(1, weight))
  const key = `${assetId}@${clamped.toFixed(2)}`
  const hit = cache.get(key)
  if (hit) return hit
  const task = render(assetId, clamped).catch(() => undefined)
  cache.set(key, task)
  return task
}

async function render(assetId: string, weight: number): Promise<string | undefined> {
  const asset = await getAsset(assetId)
  const objectUrl = URL.createObjectURL(asset?.blob ?? new Blob())
  if (!asset) return objectUrl
  if (weight <= 1.001) return objectUrl

  const bitmap = await createImageBitmap(asset.blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return objectUrl

  const radius = (weight - 1) * Math.max(bitmap.width, bitmap.height) * 0.035
  const steps = 18
  ctx.drawImage(bitmap, 0, 0)
  for (let step = 0; step < steps; step += 1) {
    const angle = (step / steps) * Math.PI * 2
    ctx.drawImage(bitmap, Math.cos(angle) * radius, Math.sin(angle) * radius)
  }
  bitmap.close()

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  URL.revokeObjectURL(objectUrl)
  return blob ? URL.createObjectURL(blob) : undefined
}
