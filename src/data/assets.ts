import { get, put, putTracked } from './db'
import type { Asset } from './types'

const urlCache = new Map<string, string>()

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

export async function hashBlob(blob: Blob): Promise<string> {
  if (!crypto?.subtle) {
    throw new Error('This browser cannot hash images. Open the studio over https or localhost.')
  }
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return toHex(digest)
}

async function imageSize(blob: Blob): Promise<{ width: number; height: number }> {
  try {
    const bitmap = await createImageBitmap(blob)
    const size = { width: bitmap.width, height: bitmap.height }
    bitmap.close()
    return size
  } catch {
    return { width: 0, height: 0 }
  }
}

/** Content-addressed: identical bytes are stored once, no matter how many symbols use them. */
export async function storeImage(blob: Blob): Promise<Asset> {
  const hash = await hashBlob(blob)
  const existing = await get<Asset>('assets', hash)
  if (existing) return existing
  const { width, height } = await imageSize(blob)
  const asset: Asset = {
    hash,
    mime: blob.type || 'image/png',
    bytes: blob.size,
    width,
    height,
    blob,
    createdAt: new Date().toISOString(),
  }
  await putTracked<Asset>('assets', [asset])
  return asset
}

/** A picture that came from the laptop: stored here without queueing it to go back. */
export async function saveSyncedAsset(asset: Asset): Promise<void> {
  await put<Asset>('assets', asset)
}

export async function getAsset(hash: string): Promise<Asset | undefined> {
  return get<Asset>('assets', hash)
}

export async function assetUrl(hash: string): Promise<string | undefined> {
  const cached = urlCache.get(hash)
  if (cached) return cached
  const asset = await getAsset(hash)
  if (!asset) return undefined
  const url = URL.createObjectURL(asset.blob)
  urlCache.set(hash, url)
  return url
}

/** Only valid after ensureUrls() has run for the project's assets. */
export function assetUrlSync(hash: string): string | undefined {
  return urlCache.get(hash)
}

export async function ensureUrls(hashes: string[]): Promise<void> {
  await Promise.all(hashes.map((hash) => assetUrl(hash)))
}
