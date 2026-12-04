import { editStroke } from './engine/edit.mjs'
import { renderGlyph, SIZE } from './engine/renderer.mjs'
import type { VectorGlyph } from './types'
import { compactGlyph, toEngineGlyph } from './vector'

/**
 * Finding which Glyph Pad drawing a picture symbol came from, and lining its curves up with it.
 *
 * Glyphs drawn in Glyph Pad can reach ConLang as pictures: its PNGs brought in with Import image.
 * That framing step only ever scales and shifts the picture, so a drawing's own rendering,
 * moved onto the picture's ink box, covers the picture almost exactly.
 *
 * Two measures decide a match:
 * - overlap: shared ink over all ink, on a 4 px grid. Robust to resampling, but near-twins
 *   (a diamond with and without a dot) score almost the same, because a dot is little ink.
 * - extra: ink one side has with nothing at all near it on the other, on a 2 px grid. Zero for
 *   the same drawing however it was framed; a dot, a flag or a ring is many cells.
 */

/** Overlap grid: 512 / 4. */
const COARSE = 128
/** Extra-ink grid: 512 / 2, so a dot shrunk by framing still covers several cells. */
const FINE = 256

export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface Mask {
  /** Ink coverage on the 4 px grid, softened by one cell so a pixel of drift does not count. */
  cells: Float32Array
  /** Ink coverage on the 2 px grid. */
  fine: Float32Array
  /** The same, softened by one cell (2 px): "is there any ink near here". */
  fineSoft: Float32Array
  /** The ink's bounding box in 512 units, or null when there is no ink. */
  box: Box | null
}

/** p' = scale * p + (dx, dy), in 512 units. */
export interface Placement {
  scale: number
  dx: number
  dy: number
}

export const IDENTITY: Placement = { scale: 1, dx: 0, dy: 0 }

export const isIdentity = (place: Placement) => place.scale === 1 && place.dx === 0 && place.dy === 0

function canvas512(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = SIZE
  canvas.height = SIZE
  return canvas
}

/** Each cell keeps its own ink and gains a halo from its neighbours. */
function soften(cells: Float32Array, grid: number): Float32Array {
  const out = new Float32Array(cells.length)
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      let sum = 0
      let count = 0
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const xx = x + i
          const yy = y + j
          if (xx < 0 || yy < 0 || xx >= grid || yy >= grid) continue
          sum += cells[yy * grid + xx]
          count++
        }
      }
      out[y * grid + x] = Math.max(cells[y * grid + x], sum / count)
    }
  }
  return out
}

function readMask(canvas: HTMLCanvasElement): Mask {
  const empty = () => new Float32Array(COARSE * COARSE)
  const ctx = canvas.getContext('2d')
  if (!ctx) return { cells: empty(), fine: new Float32Array(FINE * FINE), fineSoft: new Float32Array(FINE * FINE), box: null }
  const { data } = ctx.getImageData(0, 0, SIZE, SIZE)
  const coarse = new Float32Array(COARSE * COARSE)
  const fine = new Float32Array(FINE * FINE)
  const coarseCell = SIZE / COARSE
  const fineCell = SIZE / FINE
  const coarseUnit = 1 / (coarseCell * coarseCell)
  const fineUnit = 1 / (fineCell * fineCell)
  let x0: number = SIZE
  let y0: number = SIZE
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < SIZE; y++) {
    const coarseRow = Math.floor(y / coarseCell) * COARSE
    const fineRow = Math.floor(y / fineCell) * FINE
    for (let x = 0; x < SIZE; x++) {
      if (data[(y * SIZE + x) * 4 + 3] <= 128) continue
      coarse[coarseRow + Math.floor(x / coarseCell)] += coarseUnit
      fine[fineRow + Math.floor(x / fineCell)] += fineUnit
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  return {
    cells: soften(coarse, COARSE),
    fine,
    fineSoft: soften(fine, FINE),
    box: x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 },
  }
}

/** A stored picture (any size) seen in the 512 square, as every view shows it. */
export async function pictureMask(blob: Blob): Promise<Mask> {
  const bitmap = await createImageBitmap(blob)
  const canvas = canvas512()
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx?.drawImage(bitmap, 0, 0, SIZE, SIZE)
  bitmap.close()
  return readMask(canvas)
}

/** Curves rendered exactly as their picture would be (Glyph Pad's renderer). */
export function curvesMask(vector: VectorGlyph): Mask {
  const canvas = canvas512()
  canvas.getContext('2d', { willReadFrequently: true })
  renderGlyph(canvas, toEngineGlyph(vector))
  return readMask(canvas)
}

/** The scale and shift that put the curves' ink box onto the picture's ink box. */
export function placementFor(picture: Box, curves: Box): Placement {
  const pw = picture.x1 - picture.x0
  const ph = picture.y1 - picture.y0
  const cw = curves.x1 - curves.x0
  const ch = curves.y1 - curves.y0
  const scale = (pw + ph) / Math.max(1, cw + ch)
  const dx = (picture.x0 + picture.x1) / 2 - (scale * (curves.x0 + curves.x1)) / 2
  const dy = (picture.y0 + picture.y1) / 2 - (scale * (curves.y0 + curves.y1)) / 2
  // A picture framed at 1:1 (the usual case) lands exactly: no needless nudge.
  if (Math.abs(scale - 1) < 0.015 && Math.abs(dx) < 2.5 && Math.abs(dy) < 2.5) return IDENTITY
  return { scale, dx, dy }
}

function sample(cells: Float32Array, grid: number, x: number, y: number): number {
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const fx = x - x0
  const fy = y - y0
  const at = (xx: number, yy: number) => (xx < 0 || yy < 0 || xx >= grid || yy >= grid ? 0 : cells[yy * grid + xx])
  return (
    at(x0, y0) * (1 - fx) * (1 - fy) +
    at(x0 + 1, y0) * fx * (1 - fy) +
    at(x0, y0 + 1) * (1 - fx) * fy +
    at(x0 + 1, y0 + 1) * fx * fy
  )
}

/** A grid after the placement. */
function moved(cells: Float32Array, grid: number, place: Placement): Float32Array {
  if (isIdentity(place)) return cells
  const cell = SIZE / grid
  const out = new Float32Array(grid * grid)
  for (let gy = 0; gy < grid; gy++) {
    for (let gx = 0; gx < grid; gx++) {
      const x = ((gx + 0.5) * cell - place.dx) / place.scale / cell - 0.5
      const y = ((gy + 0.5) * cell - place.dy) / place.scale / cell - 0.5
      out[gy * grid + gx] = sample(cells, grid, x, y)
    }
  }
  return out
}

/** Shared ink over all ink: 1 for the same drawing, falling as strokes differ. */
function overlapOf(a: Float32Array, b: Float32Array): number {
  let shared = 0
  let total = 0
  for (let i = 0; i < a.length; i++) {
    shared += Math.min(a[i], b[i])
    total += Math.max(a[i], b[i])
  }
  return total ? shared / total : 0
}

/** Cells of clear ink on one side with nothing at all near them on the other. */
function unexplained(raw: Float32Array, otherSoft: Float32Array): number {
  let count = 0
  for (let i = 0; i < raw.length; i++) if (raw[i] > 0.5 && otherSoft[i] < 0.05) count++
  return count
}

/** How fast extra ink lowers the score: a dot of a few fine cells already sinks a match. */
const EXTRA_SCALE = 3

export interface Comparison {
  place: Placement
  overlap: number
  /** 2 px cells of ink that only one of the two has (both directions). */
  extra: number
  /** 0 to 1. The same drawing scores about 0.85 or more; a near-twin far less. */
  score: number
}

/** How well the curves, moved onto the picture, explain the picture, and the picture the curves. */
export function compare(picture: Mask, curves: Mask): Comparison | null {
  if (!picture.box || !curves.box) return null
  const place = placementFor(picture.box, curves.box)
  if (place.scale < 0.25 || place.scale > 4) return null
  const overlap = overlapOf(picture.cells, moved(curves.cells, COARSE, place))
  // Soften after moving, so the "nothing near it" margin is 2 px on the picture whatever the
  // scale: a slightly different line weight is not missing ink; a dot or a flag still is.
  const movedFine = moved(curves.fine, FINE, place)
  const movedSoft = isIdentity(place) ? curves.fineSoft : soften(movedFine, FINE)
  const extra = unexplained(picture.fine, movedSoft) + unexplained(movedFine, picture.fineSoft)
  return { place, overlap, extra, score: overlap * Math.exp(-extra / EXTRA_SCALE) }
}

export interface Candidate {
  id: string
  mask: Mask
}

export interface Pair {
  pictureId: string
  /** Index into the glyph list given to pairUp. */
  glyph: number
  score: number
  place: Placement
}

/** The lowest score worth showing at all. */
export const SHOW_FROM = 0.5
/** The lowest score ticked without asking (below it the review says "check this one"). */
export const TRUST_FROM = 0.8

/**
 * One drawing per picture and one picture per drawing, best pairs first, so a picture
 * goes to its own drawing before a near-twin can claim it.
 */
export function pairUp(pictures: Candidate[], glyphs: Mask[], minimum = SHOW_FROM): Pair[] {
  const all: Pair[] = []
  for (const picture of pictures) {
    glyphs.forEach((glyph, index) => {
      const result = compare(picture.mask, glyph)
      if (result && result.score >= minimum) all.push({ pictureId: picture.id, glyph: index, score: result.score, place: result.place })
    })
  }
  all.sort((a, b) => b.score - a.score)
  const pictureTaken = new Set<string>()
  const glyphTaken = new Set<number>()
  const out: Pair[] = []
  for (const pair of all) {
    if (pictureTaken.has(pair.pictureId) || glyphTaken.has(pair.glyph)) continue
    pictureTaken.add(pair.pictureId)
    glyphTaken.add(pair.glyph)
    out.push(pair)
  }
  return out
}

/**
 * The curves moved onto the picture. With `scaleWidth` the brush widths scale with them (a picture
 * zoomed in Import image has its lines scaled too); without it they keep their pen width (a glyph
 * resized in Glyph Pad after its PNG was made).
 */
export function placeGlyph(vector: VectorGlyph, place: Placement, scaleWidth = true): VectorGlyph {
  if (isIdentity(place)) return vector
  const strokes = vector.strokes.map((stroke) => {
    const movedStroke = editStroke(stroke, 'transform', { dx: place.dx, dy: place.dy, scale: place.scale, center: { x: 0, y: 0 } })
    return scaleWidth ? editStroke(movedStroke, 'brush-width', { value: stroke.width.baseWidth * place.scale }) : movedStroke
  })
  return compactGlyph({ colour: vector.colour, strokes })
}

/**
 * The moved curves with the line weight that matches the picture. Which of the two cases made
 * the picture is not recorded anywhere, so both are drawn and the one covering it better wins.
 * Found on real glyphs: two were bigger in Glyph Pad than in their pictures,
 * at the same pen width, and scaling the width made their lines a third too thin.
 */
export function fitToPicture(vector: VectorGlyph, place: Placement, picture: Mask): VectorGlyph {
  if (isIdentity(place)) return vector
  const scaled = placeGlyph(vector, place, true)
  // Keeping the pen width: the ink boxes include half a line on every side, which does not scale,
  // so size the drawing by its geometry (box minus one line width) instead.
  const own = curvesMask(vector).box
  const pen = Math.max(...vector.strokes.map((stroke) => stroke.width.baseWidth))
  let keptPlace = place
  if (own && picture.box) {
    const p = picture.box
    const geometryPicture = p.x1 - p.x0 + (p.y1 - p.y0) - 2 * pen
    const geometryCurves = own.x1 - own.x0 + (own.y1 - own.y0) - 2 * pen
    if (geometryPicture > 0 && geometryCurves > 0) {
      const scale = geometryPicture / geometryCurves
      keptPlace = {
        scale,
        dx: (p.x0 + p.x1) / 2 - (scale * (own.x0 + own.x1)) / 2,
        dy: (p.y0 + p.y1) / 2 - (scale * (own.y0 + own.y1)) / 2,
      }
    }
  }
  const kept = placeGlyph(vector, keptPlace, false)
  const cover = (candidate: VectorGlyph) => overlapOf(picture.cells, curvesMask(candidate).cells)
  return cover(kept) > cover(scaled) ? kept : scaled
}
