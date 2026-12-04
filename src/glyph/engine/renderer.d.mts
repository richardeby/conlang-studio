// Types for renderer.mjs (Glyph Pad's engine, unchanged).
import type { EngineGlyph, Guides, View } from '../types.ts'
import type { SnapAxis } from './drawing.mjs'

export const SIZE: 512
export const SAFE_INSET: number
export function glyphPaths(glyph: EngineGlyph): { colour: string; paths: string[] }
export function renderGlyph(canvas: HTMLCanvasElement, glyph: EngineGlyph, options?: { view?: View; guides?: Guides }): void
export function exportPNG(glyph: EngineGlyph): Promise<Blob>
export function exportSVG(glyph: EngineGlyph): string

export interface GuideLine {
  orientation: 'vertical' | 'horizontal'
  position: number
  colour: string
}
export function smartGuides(state: { x?: SnapAxis | null; y?: SnapAxis | null } | undefined, colour: string): GuideLine[]
export function paintSmartGuides(canvas: HTMLCanvasElement, lines: GuideLine[], view: View): void
