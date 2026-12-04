// Font export, part 2: one project becomes an OpenType font (.otf). Spacing is a switch: squares
// suit languages written in whole-word glyphs, and fitted widths suit an alphabet.
//
// What the font carries, matching ConLang's own typing (src/domain/tokenize.ts):
//  - every symbol at a Private Use Area code: U+E000 + its number (numbers are never reused);
//  - one-character keys typed directly, capitals included (keys ignore case);
//  - keys of two or more characters as ligatures, longest first, so "sh" beats "s";
//  - Dictionary words typed as whole words only (capitals ignored): "there" stays letters even when
//    "the" is a word, and punctuation against a word ("Today.") doesn't hide it;
//  - "|" ends a key and shows nothing; the space follows the project's Between words setting.
// A key two symbols share, a phrase (its Typed as has a space) and a picture without curves are
// left out and listed, the way the app flags them instead of guessing.
import { Font, Glyph, Path } from 'opentype.js/dist/opentype.mjs'
import type { Entry, Project } from '../data/types'
import { contoursBox, entryContours, SQUARE, type Contour, type Pt } from './outline.ts'

export type Spacing = 'squares' | 'fitted'

export interface FontOptions {
  spacing: Spacing
  /** Fitted only: the space between two letters, as a share of the square (0.12 = 12%). */
  gap: number
}

export const DEFAULT_GAP = 0.12
export const UPM = 2048
const K = UPM / SQUARE
/** Where the font's baseline crosses the square: 15% up from its bottom edge. */
const BASELINE = SQUARE * 0.85
export const ASCENDER = Math.round(BASELINE * K)
export const DESCENDER = -Math.round((SQUARE - BASELINE) * K)
const SEPARATOR = /[\s|]/
const WORD_CHAR = /[\p{L}\p{N}]/u

export interface LeftOut {
  number: number
  label: string
  reason: string
}

export interface FontReport {
  /** Symbols drawn into the font. */
  symbols: number
  leftOut: LeftOut[]
  /** Keys claimed by two or more symbols: left out, as in the app. */
  sharedKeys: { key: string; numbers: number[] }[]
  /** Dictionary entries whose Typed as has a space: the app can't type them either. */
  phrases: { number: number; typedAs: string }[]
  /** Keys with "|" in them, which can never be typed. */
  untypeable: { number: number; key: string }[]
  /** Dictionary words typed as whole words. */
  words: number
  /** Keys of two or more characters. */
  longKeys: number
  /** Characters that show a box unless they finish a key or a word. */
  boxes: string[]
}

export interface BuiltFont {
  buffer: ArrayBuffer
  familyName: string
  fileName: string
  report: FontReport
}

export function puaCode(glyphNumber: number): number {
  return glyphNumber <= 0xf8ff - 0xe000 ? 0xe000 + glyphNumber : 0xf0000 + glyphNumber
}

function label(entry: Entry): string {
  return entry.name?.trim() || entry.meaning?.trim() || `#${String(entry.glyphNumber).padStart(3, '0')}`
}

function caseVariants(char: string): string[] {
  return [...new Set([char, char.toLowerCase(), char.toUpperCase()])].filter((c) => Array.from(c).length === 1)
}

/** The ink's width as a share of the square, for the starting spacing. */
function inkWidths(list: Contour[][]): number[] {
  return list.map((contours) => {
    const box = contoursBox(contours)
    return box ? (box.xMax - box.xMin) / SQUARE : 0
  })
}

function quantile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.round(q * (sorted.length - 1)))] : 0
}

/**
 * The starting spacing for a project. An alphabet whose letters vary a lot in width starts fitted;
 * whole-word glyphs (the Dictionary) and even widths start in squares, like Chinese characters.
 */
export function suggestSpacing(project: Project, entries: Entry[]): Spacing {
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  const live = entries.filter((entry) => entry.projectId === project.id && !entry.deletedAt)
  const letters = live.filter((entry) => !entry.dictionary && !entry.library)
  const words = live.filter((entry) => entry.dictionary)
  if (!letters.length || letters.length < words.length) return 'squares'
  const shapes = letters.map((entry) => entryContours(entry, byId)).filter((c): c is Contour[] => !!c)
  const widths = inkWidths(shapes)
  return quantile(widths, 0.9) - quantile(widths, 0.1) > 0.15 ? 'fitted' : 'squares'
}

interface Placed {
  path: Path
  advance: number
}

function place(contours: Contour[], spacing: Spacing, gap: number): Placed {
  const path = new Path()
  let shift = 0
  let advance = UPM
  if (spacing === 'fitted') {
    const box = contoursBox(contours)
    if (box) {
      shift = box.xMin - (gap * SQUARE) / 2
      advance = Math.round((box.xMax - box.xMin + gap * SQUARE) * K)
    } else advance = Math.round(gap * UPM)
  }
  const X = (p: Pt) => Math.round((p.x - shift) * K)
  const Y = (p: Pt) => Math.round((BASELINE - p.y) * K)
  for (const contour of contours) {
    if (!contour.segs.length) continue
    path.moveTo(X(contour.start), Y(contour.start))
    for (const seg of contour.segs) {
      if (seg.kind === 'line') path.lineTo(X(seg.to), Y(seg.to))
      else path.curveTo(X(seg.c1), Y(seg.c1), X(seg.c2), Y(seg.c2), X(seg.to), Y(seg.to))
    }
    path.close()
  }
  return { path, advance }
}

function boxPath(x0: number, y0: number, x1: number, y1: number, inset: number): Path {
  const path = new Path()
  path.moveTo(x0, y0)
  path.lineTo(x1, y0)
  path.lineTo(x1, y1)
  path.lineTo(x0, y1)
  path.close()
  path.moveTo(x0 + inset, y0 + inset)
  path.lineTo(x0 + inset, y1 - inset)
  path.lineTo(x1 - inset, y1 - inset)
  path.lineTo(x1 - inset, y0 + inset)
  path.close()
  return path
}

function slug(text: string): string {
  return (
    text
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/[\s_]+/g, '-')
      .toLowerCase() || 'conlang'
  )
}

type Coverage = { format: 1; glyphs: number[] }
const coverage = (glyphs: Iterable<number>): Coverage => ({ format: 1, glyphs: [...new Set(glyphs)].sort((a, b) => a - b) })

function ligatureSubtable(rules: { input: number[]; out: number }[]) {
  const sets = new Map<number, { input: number[]; out: number }[]>()
  for (const rule of rules) {
    const list = sets.get(rule.input[0]) ?? []
    list.push(rule)
    sets.set(rule.input[0], list)
  }
  const firsts = [...sets.keys()].sort((a, b) => a - b)
  return {
    substFormat: 1,
    coverage: { format: 1, glyphs: firsts },
    ligatureSets: firsts.map((first) =>
      sets
        .get(first)!
        .sort((a, b) => b.input.length - a.input.length)
        .map((rule) => ({ ligGlyph: rule.out, components: rule.input.slice(1) })),
    ),
  }
}

export function buildFont(project: Project, entries: Entry[], options: FontOptions): BuiltFont {
  const spacing = options.spacing
  const gap = Math.min(0.6, Math.max(0, Number.isFinite(options.gap) ? options.gap : DEFAULT_GAP))
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  const live = entries
    .filter((entry) => entry.projectId === project.id && !entry.deletedAt)
    .sort((a, b) => a.glyphNumber - b.glyphNumber)

  const report: FontReport = { symbols: 0, leftOut: [], sharedKeys: [], phrases: [], untypeable: [], words: 0, longKeys: 0, boxes: [] }
  const glyphs: Glyph[] = []
  const add = (glyph: Glyph): number => {
    glyphs.push(glyph)
    return glyphs.length - 1
  }

  const em = UPM
  add(new Glyph({ name: '.notdef', advanceWidth: Math.round(em * 0.5), path: boxPath(80, 0, Math.round(em * 0.42), Math.round(em * 0.7), 60) }))

  // Symbols, in number order, each at its Private Use Area code.
  const glyphOf = new Map<string, number>()
  const contoursOf = new Map<string, Contour[]>()
  for (const entry of live) {
    const contours = entryContours(entry, byId)
    if (!contours) {
      const reason =
        entry.visual.kind === 'image'
          ? 'A photo, not a drawing. Redraw it to put it in the font.'
          : entry.visual.kind === 'stroke'
            ? 'An older picture without curves. Redraw it to put it in the font.'
            : 'A Composer symbol with a layer that has no curves.'
      report.leftOut.push({ number: entry.glyphNumber, label: label(entry), reason })
      continue
    }
    contoursOf.set(entry.id, contours)
    const placed = place(contours, spacing, gap)
    glyphOf.set(
      entry.id,
      add(new Glyph({ name: `g${entry.glyphNumber}`, unicodes: [puaCode(entry.glyphNumber)], advanceWidth: placed.advance, path: placed.path })),
    )
    report.symbols += 1
  }

  // Space: the project's Between words.
  const between = project.betweenWords ?? { kind: 'space' }
  const spaceAdvance = spacing === 'squares' ? Math.round(em * 0.5) : Math.round(Math.max(em * 0.3, 2 * gap * em))
  const mark = between.kind === 'mark' ? contoursOf.get(between.entryId) : undefined
  if (mark) {
    const placed = place(mark, spacing, gap)
    add(new Glyph({ name: 'space', unicodes: [0x20], advanceWidth: placed.advance, path: placed.path }))
  } else {
    add(new Glyph({ name: 'space', unicodes: [0x20], advanceWidth: between.kind === 'none' ? 0 : spaceAdvance, path: new Path() }))
  }
  // "|" ends a key and shows nothing, as in the Canvas.
  add(new Glyph({ name: 'bar', unicodes: [0x7c], advanceWidth: 0, path: new Path() }))

  const charGlyph = new Map<string, number>()
  const claim = (char: string, glyph: number) => {
    for (const variant of caseVariants(char)) {
      if (charGlyph.has(variant) || variant === ' ' || variant === '|') continue
      charGlyph.set(variant, glyph)
      const cp = variant.codePointAt(0)!
      if (!glyphs[glyph].unicodes.includes(cp)) glyphs[glyph].unicodes.push(cp)
    }
  }
  const boxGlyph = (char: string): number => {
    const existing = charGlyph.get(char)
    if (existing !== undefined) return existing
    const cp = char.codePointAt(0)!
    const index = add(
      new Glyph({
        name: `box${cp.toString(16)}`,
        unicodes: [],
        advanceWidth: Math.round(em * 0.45),
        path: boxPath(Math.round(em * 0.07), 0, Math.round(em * 0.38), Math.round(em * 0.55), Math.round(em * 0.045)),
      }),
    )
    claim(char, index)
    report.boxes.push(char.toLowerCase())
    return index
  }

  // Keys, as the app reads them: trimmed, capitals ignored, and a key two symbols share is left out.
  const keyTable = (list: Entry[]) => {
    const table = new Map<string, Entry[]>()
    for (const entry of list) {
      for (const raw of entry.keys ?? []) {
        const key = raw.trim().toLowerCase()
        if (!key) continue
        const owners = table.get(key) ?? []
        if (!owners.some((owner) => owner.id === entry.id)) owners.push(entry)
        table.set(key, owners)
      }
    }
    return table
  }
  const inFont = live.filter((entry) => glyphOf.has(entry.id))
  const letters = keyTable(inFont.filter((entry) => !entry.dictionary))
  const words = keyTable(inFont.filter((entry) => entry.dictionary))

  const usable = new Map<string, Entry>()
  for (const [key, owners] of letters) {
    if (SEPARATOR.test(key)) {
      for (const owner of owners) report.untypeable.push({ number: owner.glyphNumber, key })
      continue
    }
    if (owners.length > 1) {
      report.sharedKeys.push({ key, numbers: owners.map((owner) => owner.glyphNumber) })
      continue
    }
    usable.set(key, owners[0])
  }
  // One-character keys first, so longer keys and words reuse those letters.
  for (const [key, owner] of usable) if (Array.from(key).length === 1) claim(key, glyphOf.get(owner.id)!)

  const letterLigatures: { input: number[]; out: number }[] = []
  for (const [key, owner] of usable) {
    const chars = Array.from(key)
    if (chars.length < 2) continue
    letterLigatures.push({ input: chars.map(boxGlyph), out: glyphOf.get(owner.id)! })
    report.longKeys += 1
  }

  const wordRules: { input: number[]; out: number }[] = []
  const seen = new Set<string>()
  for (const [key, owners] of words) {
    if (/\s/.test(key)) {
      for (const owner of owners) report.phrases.push({ number: owner.glyphNumber, typedAs: key })
      continue
    }
    if (key.includes('|')) {
      for (const owner of owners) report.untypeable.push({ number: owner.glyphNumber, key })
      continue
    }
    if (owners.length > 1) {
      report.sharedKeys.push({ key, numbers: owners.map((owner) => owner.glyphNumber) })
      continue
    }
    const input = Array.from(key).map(boxGlyph)
    const signature = input.join(',')
    if (seen.has(signature)) continue
    seen.add(signature)
    wordRules.push({ input, out: glyphOf.get(owners[0].id)! })
    report.words += 1
  }

  // Letters and digits mark the inside of a word; the space, "|" and punctuation don't.
  const wordChars = coverage([...charGlyph].filter(([char]) => WORD_CHAR.test(char)).map(([, glyph]) => glyph))

  const lookups: { lookupType: number; lookupFlag: number; subtables: object[] }[] = []
  const featureLookups: number[] = []
  if (wordRules.length) {
    const long = wordRules.filter((rule) => rule.input.length > 1)
    const single = wordRules.filter((rule) => rule.input.length === 1)
    let ligIndex = -1
    let singleIndex = -1
    if (long.length) {
      ligIndex = lookups.length
      lookups.push({ lookupType: 4, lookupFlag: 0, subtables: [ligatureSubtable(long)] })
    }
    if (single.length) {
      singleIndex = lookups.length
      const sorted = [...single].sort((a, b) => a.input[0] - b.input[0])
      lookups.push({
        lookupType: 1,
        lookupFlag: 0,
        subtables: [{ substFormat: 2, coverage: { format: 1, glyphs: sorted.map((rule) => rule.input[0]) }, substitute: sorted.map((rule) => rule.out) }],
      })
    }
    // Whole words only: skip a word with a letter or digit right before or after it. Longest first,
    // so "today" is tried before "to".
    const chain: object[] = []
    const ordered = [...wordRules].sort((a, b) => b.input.length - a.input.length || a.out - b.out)
    for (const rule of ordered) {
      const input = rule.input.map((glyph) => coverage([glyph]))
      if (wordChars.glyphs.length) {
        chain.push({ substFormat: 3, backtrackCoverage: [wordChars], inputCoverage: input, lookaheadCoverage: [], lookupRecords: [] })
        chain.push({ substFormat: 3, backtrackCoverage: [], inputCoverage: input, lookaheadCoverage: [wordChars], lookupRecords: [] })
      }
      chain.push({
        substFormat: 3,
        backtrackCoverage: [],
        inputCoverage: input,
        lookaheadCoverage: [],
        lookupRecords: [{ sequenceIndex: 0, lookupListIndex: rule.input.length > 1 ? ligIndex : singleIndex }],
      })
    }
    featureLookups.push(lookups.length)
    lookups.push({ lookupType: 6, lookupFlag: 0, subtables: chain })
  }
  if (letterLigatures.length) {
    featureLookups.push(lookups.length)
    lookups.push({ lookupType: 4, lookupFlag: 0, subtables: [ligatureSubtable(letterLigatures)] })
  }

  const familyName = `${project.name.trim() || 'ConLang'} ${spacing === 'squares' ? 'Squares' : 'Fitted'}`
  const postScriptName = (familyName.normalize('NFKD').replace(/[^A-Za-z0-9]/g, '') || 'ConLangFont').slice(0, 54) + '-Regular'
  const font = new Font({
    familyName,
    styleName: 'Regular',
    postScriptName,
    unitsPerEm: UPM,
    ascender: ASCENDER,
    descender: DESCENDER,
    glyphs,
    manufacturer: 'ConLang Studio',
    description: `${project.name}: ${report.symbols} symbols, ${spacing === 'squares' ? 'square cells' : 'fitted widths'}. Made with ConLang Studio.`,
    version: '1.0',
  })
  if (lookups.length) {
    const langSys = { reserved: 0, reqFeatureIndex: 0xffff, featureIndexes: [0, 1] }
    font.tables.gsub = {
      version: 1,
      scripts: ['DFLT', 'latn'].map((tag) => ({ tag, script: { defaultLangSys: { ...langSys }, langSysRecords: [] } })),
      features: ['liga', 'rlig'].map((tag) => ({ tag, feature: { featureParams: 0, lookupListIndexes: featureLookups } })),
      lookups,
    }
  }
  report.boxes = [...new Set(report.boxes)].sort()
  return { buffer: font.toArrayBuffer(), familyName, fileName: `${slug(project.name)}-${spacing}.otf`, report }
}
