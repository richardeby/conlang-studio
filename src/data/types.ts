import type { VectorGlyph } from '../glyph/types'

export type ID = string

export type ProjectKind = 'invented' | 'documented'

/**
 * What goes between words when you write: a space, a mark, or nothing at all. The samples keep
 * their word breaks either way; this is only how a break is drawn.
 */
export type BetweenWords = { kind: 'space' } | { kind: 'none' } | { kind: 'mark'; entryId: ID }

export interface Project {
  id: ID
  name: string
  kind: ProjectKind
  brief?: string
  /** Absent means a space. Older builds ignore it and show a space. */
  betweenWords?: BetweenWords
  /** Starter dimension names. Purely a UI hint: tags carry their own dimension string. */
  seedDimensions: string[]
  /** Monotonic display counter. Never decremented, never reused. */
  nextGlyphNumber: number
  /** Monotonic sample counter. Absent on projects created before samples existed. */
  nextSampleNumber?: number
  createdAt: string
  updatedAt: string
  deletedAt?: string
}

/** A tag is flat to store and dimensioned to display. No dimension table exists. */
export interface Tag {
  dimension?: string
  label: string
}

export interface ComponentRef {
  entryId: ID
  /** Pinned: the revision of the component when this link was made. */
  revision: number
  x: number
  y: number
  scale: number
  rotation: number
  z: number
}

export type Visual =
  | { kind: 'image'; assetId: string }
  | {
      kind: 'stroke'
      /** The picture every view shows. For a drawing with curves it is made from `vector`. */
      assetId: string
      /**
       * The editable curves (Glyph Pad's engine) behind the picture. Drawings made before
       * the Glyph Pad editor have none and stay pictures. Older builds ignore this field.
       */
      vector?: VectorGlyph
    }
  | {
      kind: 'composite'
      components: ComponentRef[]
      /**
       * Thickens drawn stroke layers only. Imported image layers are never altered,
       * because their "weight" is a property of the photograph, not of the script.
       */
      strokeWeight?: number
    }

export type EntryStatus = 'known' | 'unknown'

export interface Entry {
  id: ID
  projectId: ID
  /** Display only, e.g. "Glyph #014". Never used as a key, never reused. */
  glyphNumber: number
  visual: Visual
  /** Where the symbol came from. Survives redrawing; never used to render. */
  ancestry?: ComponentRef[]
  derivedFrom?: ID[]
  name?: string
  meaning?: string
  pronunciation?: string
  notes?: string
  status: EntryStatus
  tags: Tag[]
  /**
   * Transliteration keys that produce this symbol, e.g. ['sh', 'S']. For a dictionary word these
   * are what you type to put the word in ("Typed as"), matched as whole words only.
   */
  keys?: string[]
  /**
   * A word or phrase in the Dictionary rather than a letter of the alphabet: letters combined and
   * edited into a word or phrase get a library of their own. Absent means a letter. Older builds
   * ignore it.
   */
  dictionary?: boolean
  /**
   * The Library tab a single symbol sits in, when it is not the Alphabet: numbers and punctuation,
   * kept apart the way letters and words are. Absent means the Alphabet. Older builds ignore it and
   * show it there.
   */
  library?: 'numbers' | 'punctuation'
  /** Dictionary only: noun, verb, phrase… free text, blank until you fill it. */
  wordType?: string
  /** Dictionary only: example sentences, free text. */
  examples?: string
  /** Bumped when visual / name / meaning change. Samples and ancestry pin it. */
  revision: number
  createdAt: string
  updatedAt: string
  deletedAt?: string
}

export type SampleToken =
  | { kind: 'entry'; entryId: ID; revision: number }
  | { kind: 'unmapped'; text: string }
  | { kind: 'ambiguous'; text: string; entryIds: ID[] }
  /** Spacing is content, not CSS: a word break survives export and re-rendering. */
  | { kind: 'break' }

export interface Sample {
  id: ID
  projectId: ID
  /** Display only, e.g. "Sample #03". Never reused. */
  number: number
  /** Optional: an undeciphered sample may have notes and nothing else. */
  meaning?: string
  notes?: string
  tokens: SampleToken[]
  createdAt: string
  updatedAt: string
  deletedAt?: string
}

export interface RuleExample {
  /** The example as written — transliteration, a fragment, or a note. */
  text: string
  /** English, if the creator has one. */
  gloss?: string
}

export interface Rule {
  id: ID
  projectId: ID
  title: string
  /** Structured header: what kind of rule this is. Free text, creator-defined. */
  kind?: string
  /** One-line statement of the rule. */
  summary?: string
  /** Freeform detail: exceptions, history, open questions. */
  body?: string
  examples: RuleExample[]
  entryIds: ID[]
  /** V1 records rules; it never executes them. */
  applied: false
  createdAt: string
  updatedAt: string
  /** Tombstone, so a delete can travel to the other device. */
  deletedAt?: string
}

export interface Asset {
  /** SHA-256 of the bytes, and the primary key. */
  hash: string
  mime: string
  bytes: number
  width: number
  height: number
  blob: Blob
  createdAt: string
}

export interface BundleAsset {
  hash: string
  mime: string
  width: number
  height: number
  dataBase64: string
}

export interface ProjectBundle {
  formatVersion: number
  kind: 'conlang-project-bundle'
  exportedAt: string
  project: Project
  entries: Entry[]
  samples: Sample[]
  rules: Rule[]
  assets: BundleAsset[]
}
