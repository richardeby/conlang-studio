// Just what the font export uses from opentype.js 2.0.0 (MIT), which ships no types. The ESM file is
// imported directly: the package's main entry is CommonJS, which Node can't take named imports from.
declare module 'opentype.js/dist/opentype.mjs' {
  export class Path {
    moveTo(x: number, y: number): void
    lineTo(x: number, y: number): void
    curveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void
    close(): void
    commands: { type: string; x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number }[]
  }
  export interface GlyphOptions {
    name: string
    unicode?: number
    unicodes?: number[]
    advanceWidth: number
    path?: Path
  }
  export class Glyph {
    constructor(options: GlyphOptions)
    name: string
    index: number
    unicode?: number
    unicodes: number[]
    advanceWidth: number
    path: Path
    getPath(x?: number, y?: number, fontSize?: number): Path
  }
  export interface FontOptions {
    familyName: string
    styleName: string
    unitsPerEm: number
    ascender: number
    descender: number
    glyphs: Glyph[]
    postScriptName?: string
    fullName?: string
    designer?: string
    manufacturer?: string
    description?: string
    version?: string
  }
  export class Font {
    constructor(options: FontOptions)
    glyphs: { length: number; get(index: number): Glyph }
    tables: Record<string, any>
    unitsPerEm: number
    ascender: number
    descender: number
    toArrayBuffer(): ArrayBuffer
    charToGlyph(char: string): Glyph
  }
  export function parse(buffer: ArrayBuffer): Font
}
