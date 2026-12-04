import { editStroke } from './engine/edit.mjs'
import { trueExtent } from './engine/snapping.mjs'
import { compactGlyph, DEFAULT_COLOUR } from './vector.ts'
import type { Stroke, VectorGlyph } from './types.ts'

/**
 * Starting a word (or a phrase) from its parts: the letters' (or words') own curves, copied and laid
 * side by side in one 512 square, ready to be reshaped in the drawing editor: joined and changed in
 * different ways, some overlapping, some side by side. Any edit belongs to the word alone: these are
 * copies, so nothing here touches the letters.
 */

const SIZE = 512
/** The space between two parts, as a share of the tallest part. */
export const WORD_GAP = 0.12
/** How much of the square's width a row of parts may fill. */
export const WORD_FILL = 0.9

let counter = 0
/** A fresh piece id, so each part moves as one in the Select tool. */
export const newPart = (): string => `part-${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`

interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

/** The part's box from its curves, with half the widest line added on every side. */
function inkBox(strokes: Stroke[]): Box | null {
  let box: Box | null = null
  let pen = 0
  for (const stroke of strokes) {
    const extent = trueExtent(stroke)
    if (!extent) continue
    pen = Math.max(pen, stroke.width?.baseWidth ?? 0)
    box = box
      ? { x0: Math.min(box.x0, extent.minX), y0: Math.min(box.y0, extent.minY), x1: Math.max(box.x1, extent.maxX), y1: Math.max(box.y1, extent.maxY) }
      : { x0: extent.minX, y0: extent.minY, x1: extent.maxX, y1: extent.maxY }
  }
  if (!box) return null
  const half = pen / 2
  return { x0: box.x0 - half, y0: box.y0 - half, x1: box.x1 + half, y1: box.y1 + half }
}

/**
 * Lays the parts left to right, in order:
 * - one shared scale (at most 1) so the row fits the square, like letters set in one size;
 * - each part keeps its height in the square (scaled toward the middle), so marks drawn high or low
 *   stay high or low;
 * - line widths are kept, so a word is drawn with the same pen as its letters;
 * - each part with more than one stroke becomes one piece, so Select picks up a whole letter.
 * A single part is copied exactly as drawn.
 */
export function layoutParts(parts: VectorGlyph[], piece: () => string = newPart): VectorGlyph {
  const colour = parts.find((part) => part.strokes?.length)?.colour ?? parts[0]?.colour ?? DEFAULT_COLOUR
  return compactGlyph({ colour, strokes: layoutGroups(parts, piece).flat() })
}

/**
 * The same layout, one stroke list per part, in the parts' order (a part with nothing drawn gives an
 * empty list), so each added letter can be told apart ("Add letters" in the editor).
 */
export function layoutGroups(parts: VectorGlyph[], piece: () => string = newPart): Stroke[][] {
  const measured = parts
    .map((part) => structuredClone(part.strokes ?? []) as Stroke[])
    .map((strokes) => ({ strokes, box: inkBox(strokes) }))
  const usable = measured.filter((part): part is { strokes: Stroke[]; box: Box } => part.box !== null)

  const label = (strokes: Stroke[]): Stroke[] => {
    if (strokes.length < 2) return strokes.map(({ piece: _piece, ...rest }) => rest as Stroke)
    const id = piece()
    return strokes.map((stroke) => ({ ...stroke, piece: id }))
  }

  if (usable.length <= 1) return measured.map((part) => (part.box ? label(part.strokes) : []))

  const widths = usable.map((part) => part.box.x1 - part.box.x0)
  const tallest = Math.max(...usable.map((part) => part.box.y1 - part.box.y0))
  const gap = WORD_GAP * tallest
  const total = widths.reduce((sum, width) => sum + width, 0) + gap * (usable.length - 1)
  const scale = Math.min(1, (SIZE * WORD_FILL) / total)

  const placed = new Map<(typeof usable)[number], Stroke[]>()
  let left = SIZE / 2 - (total * scale) / 2
  usable.forEach((part, index) => {
    const dx = left - part.box.x0 * scale
    const dy = SIZE / 2 - (SIZE / 2) * scale
    const moved = part.strokes.map((stroke) =>
      scale === 1 && dx === 0 && dy === 0
        ? stroke
        : (editStroke(stroke, 'transform', { dx, dy, scale, center: { x: 0, y: 0 } }) as Stroke),
    )
    placed.set(part, label(moved))
    left += (widths[index] + gap) * scale
  })
  return measured.map((part) => (part.box ? placed.get(part as (typeof usable)[number]) ?? [] : []))
}
