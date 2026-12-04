/**
 * Pictures in the public copy are raster images only: PNG, JPEG, GIF, WebP, BMP or AVIF. An SVG (or anything else
 * under a picture's name) is refused before it is shown or stored. Both the declared type and the first bytes are
 * checked, so a renamed file is caught too. The CSP is the second guard.
 */

const RASTER_TYPES = new Set([
  'image/png',
  'image/apng',
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/x-ms-bmp',
  'image/avif',
])

/** For the picture input's accept list. */
export const RASTER_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,image/bmp,image/avif'

export const RASTER_PROBLEM = 'Pick a PNG, JPEG, GIF, WebP, BMP or AVIF picture.'

export function isRasterType(type: string): boolean {
  return RASTER_TYPES.has(type.trim().toLowerCase())
}

const ascii = (bytes: Uint8Array, from: number, text: string) =>
  [...text].every((char, index) => bytes[from + index] === char.charCodeAt(0))

/** True when the first bytes are a PNG, JPEG, GIF, WebP, BMP or AVIF signature. */
export function hasRasterSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte)
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  const gif = ascii(bytes, 0, 'GIF87a') || ascii(bytes, 0, 'GIF89a')
  const webp = ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')
  const bmp = ascii(bytes, 0, 'BM')
  const avif = ascii(bytes, 4, 'ftyp') && (ascii(bytes, 8, 'avif') || ascii(bytes, 8, 'avis'))
  return png || jpeg || gif || webp || bmp || avif
}

export async function isRasterImage(blob: Blob): Promise<boolean> {
  const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer())
  return hasRasterSignature(head)
}

/** Null when the file is a raster picture; otherwise what to tell the person. */
export async function checkPicture(file: File): Promise<string | null> {
  if (file.type && !isRasterType(file.type)) return RASTER_PROBLEM
  try {
    return (await isRasterImage(file)) ? null : RASTER_PROBLEM
  } catch {
    return RASTER_PROBLEM
  }
}
