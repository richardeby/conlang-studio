// Types for shapes.mjs (Glyph Pad's engine, unchanged).
import type { Stroke } from '../types.ts'

export function isShapeSizeValid(x1: number, y1: number, x2: number, y2: number): boolean
export function circle(x1: number, y1: number, x2: number, y2: number, keepEven: boolean): Stroke | null
export function square(x1: number, y1: number, x2: number, y2: number, keepEven: boolean): Stroke | null
export function rectangle(x1: number, y1: number, x2: number, y2: number, keepEven: boolean): Stroke | null
export function triangle(x1: number, y1: number, x2: number, y2: number, keepEven: boolean): Stroke | null
