import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { ensureUrls, getAsset, storeImage } from '../data/assets'
import { deleteDatabase, metaGet, metaSet } from '../data/db'
import { newId } from '../data/ids'
import {
  deleteProjectCascade,
  deleteRuleRecord,
  deleteSampleRecord,
  getEntry,
  getSample,
  listEntries,
  listProjects,
  listRules,
  listSamples,
  nowIso,
  saveAssets,
  saveEntry,
  saveManyEntries,
  saveManyRules,
  saveManySamples,
  saveProject,
  saveRule,
  saveSample,
  sweepUnreferencedAssets,
  tombstoneEntry,
} from '../data/repo'
import type {
  BetweenWords,
  ComponentRef,
  Entry,
  Project,
  ProjectKind,
  Rule,
  RuleExample,
  Sample,
  SampleToken,
  Visual,
} from '../data/types'
import {
  assetHashes,
  backupFilename,
  buildBackup,
  buildBundle,
  bundleFilename,
  downloadBundle,
  isStudioBackup,
  parseBundle,
  readBackup,
  type ImportedBundle,
} from '../domain/bundle'
import { askConfirm } from '../public/confirm'
import { keepStorage } from '../public/storage'
import { entryLabel, isSection, sectionLabel, sectionOf, symbolsOf, type Section, type SymbolSection } from '../domain/dictionary'
import { sampleHasContent } from '../domain/samples'
import { startSync } from '../sync/engine'
import { exportPNG } from '../glyph/engine/renderer.mjs'
import { isGlyphPadBackup, readGlyphPadBackup } from '../glyph/glyphPadBackup'
import { toEngineGlyph, vectorKey } from '../glyph/vector'
import { compare, curvesMask, fitToPicture, pairUp, pictureMask, TRUST_FROM } from '../glyph/match'
import type { VectorGlyph } from '../glyph/types'
import { clearJournalEntry, readJournal, writeJournal } from './journal'

export const DEFAULT_DIMENSIONS = ['Subject', 'Purpose', 'Grammar', 'Tone']

const ENTRY_JOURNAL = 'conlang-studio:journal'
const SAMPLE_JOURNAL = 'conlang-studio:journal-samples'
const SECTION_KEY = 'conlang-studio:section'

/** The Library tab this device showed last. A convenience only. */
function readSection(): Section {
  try {
    const saved = localStorage.getItem(SECTION_KEY)
    return isSection(saved) ? saved : 'alphabet'
  } catch {
    return 'alphabet'
  }
}

function writeSection(section: Section): void {
  try {
    localStorage.setItem(SECTION_KEY, section)
  } catch {
    /* storage off: the Library just opens on Alphabet next time */
  }
}

export interface Toast {
  id: string
  text: string
  tone: 'info' | 'error'
}

export type View = 'library' | 'canvas' | 'reference' | 'grammar'

export interface RuleInput {
  id?: string
  title: string
  kind?: string
  summary?: string
  body?: string
  examples: RuleExample[]
  entryIds: string[]
}

export interface Draft {
  id: string | null
  number: number | null
  tokens: SampleToken[]
  meaning: string
  notes: string
  selected: number[]
}

export function emptyDraft(): Draft {
  return { id: null, number: null, tokens: [], meaning: '', notes: '', selected: [] }
}

export interface AppState {
  ready: boolean
  projects: Project[]
  project: Project | null
  entries: Entry[]
  selectedId: string | null
  samples: Sample[]
  rules: Rule[]
  selectedRuleId: string | null
  draft: Draft
  view: View
  /** Which Library tab is showing: Alphabet, Numbers, Punctuation or the Dictionary. */
  section: Section
  busy: boolean
  toast: Toast | null
  /** A Glyph Pad backup waiting for you to confirm what it does (GlyphPadImportModal). */
  glyphPadReview: GlyphPadReview | null
}

export interface GlyphPadReview {
  projectName: string
  /**
   * Picture symbols this backup can give curves to: the Glyph Pad drawing each picture came from,
   * already moved onto the picture. `trusted` matches are ticked to begin with.
   */
  matches: {
    entryId: string
    glyphNumber: number
    name?: string
    assetId: string
    score: number
    trusted: boolean
    /**
     * attach: a picture gets its curves (picture kept). better: curves that fit the picture clearly
     * better than the symbol's own (picture kept). update: the drawing changed in Glyph Pad after the
     * picture was made; ticking it uses Glyph Pad's version, picture and all.
     */
    mode: GlyphPadMatchMode
    vector: VectorGlyph
  }[]
  /** Glyph Pad drawings that are not in the project. */
  fresh: { key: string; name?: string; vector: VectorGlyph }[]
  /** What was left out and why. */
  leftOut: string[]
  /** Whether the new drawings start ticked (only when nothing in the backup is already yours). */
  addByDefault: boolean
}

export type GlyphPadMatchMode = 'attach' | 'better' | 'update'

export interface GlyphPadChoice {
  /** Entry ids whose picture gets its curves. */
  attach: string[]
  /** Keys of the new drawings to add as symbols. */
  add: string[]
}

export interface StoreActions {
  selectProject(id: string): Promise<void>
  createProject(name: string, kind: ProjectKind): Promise<void>
  renameProject(id: string, name: string): Promise<void>
  deleteProject(id: string): Promise<void>
  selectEntry(id: string | null): void
  /** Shows one tab of the Library: Alphabet, Numbers, Punctuation or the Dictionary. */
  setSection(section: Section): void
  /**
   * `section` says which tab it goes in. Left out, a new symbol goes in the Library tab that is
   * open (Draw on Numbers makes a number), or the Alphabet when the Library is not showing or shows
   * the Dictionary. In the Dictionary it is a word or phrase: its meaning, pronunciation, type,
   * notes, examples and "Typed as" start blank, nothing filled in from its letters.
   */
  addEntry(
    visual: Visual,
    details?: { ancestry?: ComponentRef[]; derivedFrom?: string[]; name?: string; section?: Section },
  ): Promise<Entry | null>
  /** Moves a letter, number or mark to another of those tabs (one made in the wrong tab, say). */
  moveToSection(id: string, section: SymbolSection): void
  /** What goes between words in this project's writing: a space, nothing, or one of its marks. */
  setBetweenWords(value: BetweenWords): Promise<void>
  /**
   * A new symbol with the same name and glyph, remembering which symbol it was made from: the
   * start of a symbol's history.
   */
  duplicateEntry(id: string): Promise<Entry | null>
  updateEntry(id: string, patch: Partial<Entry>): void
  deleteEntry(id: string): Promise<void>
  exportProject(): Promise<void>
  /** Public copy: opens a saved language, or restores every language from a "Save all projects" file. */
  importProject(file: File): Promise<void>
  /** Public copy: every language in one file. */
  saveAllProjects(): Promise<void>
  /** Public copy: removes everything this app keeps in this browser, then starts afresh. */
  deleteAllData(): Promise<void>
  /** Carry out a reviewed Glyph Pad backup: curves for the ticked pictures, the ticked new symbols. */
  applyGlyphPadImport(choice: GlyphPadChoice): Promise<void>
  cancelGlyphPadImport(): void
  setView(view: View): void
  /** Palette tile: inserts a glyph on the canvas, selects it in the library. */
  paletteTap(entryId: string): void
  startSample(): void
  openSample(id: string): void
  appendTokens(tokens: SampleToken[]): void
  appendEntryToken(entry: Entry): void
  removeToken(index: number): void
  toggleToken(index: number): void
  clearTokenSelection(): void
  replaceTokens(indexes: number[], tokens: SampleToken[]): void
  setDraftMeaning(text: string): void
  setDraftNotes(text: string): void
  deleteSample(id: string): Promise<void>
  /** Re-pins every glyph token to the entry's current revision, clearing the stale flag. */
  markSampleReviewed(id: string): Promise<void>
  upsertRule(input: RuleInput): Promise<Rule | null>
  deleteRule(id: string): Promise<void>
  openRule(id: string): void
  notify(text: string, tone?: Toast['tone']): void
  dismissToast(): void
}

const StoreContext = createContext<(AppState & { actions: StoreActions }) | null>(null)

function byGlyph(a: Entry, b: Entry): number {
  return a.glyphNumber - b.glyphNumber
}

async function recoverEntryJournal(projects: Project[]): Promise<void> {
  const journal = readJournal<Entry>(ENTRY_JOURNAL)
  const ids = Object.keys(journal)
  if (!ids.length) return
  const liveProjects = new Set(projects.map((project) => project.id))
  for (const id of ids) {
    const entry = journal[id]
    if (!entry || !liveProjects.has(entry.projectId)) continue
    const stored = await getEntry(id)
    if (!stored || (stored.updatedAt ?? '') < (entry.updatedAt ?? '')) await saveEntry(entry)
  }
  writeJournal(ENTRY_JOURNAL, {})
}

async function recoverSampleJournal(projects: Project[]): Promise<void> {
  const journal = readJournal<Sample>(SAMPLE_JOURNAL)
  const ids = Object.keys(journal)
  if (!ids.length) return
  const liveProjects = new Set(projects.map((project) => project.id))
  for (const id of ids) {
    const sample = journal[id]
    if (!sample || !liveProjects.has(sample.projectId)) continue
    const stored = await getSample(id)
    if (!stored || (stored.updatedAt ?? '') < (sample.updatedAt ?? '')) await saveSample(sample)
  }
  writeJournal(SAMPLE_JOURNAL, {})
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppState>({
    ready: false,
    projects: [],
    project: null,
    entries: [],
    selectedId: null,
    samples: [],
    rules: [],
    selectedRuleId: null,
    draft: emptyDraft(),
    view: 'library',
    section: readSection(),
    busy: false,
    toast: null,
    glyphPadReview: null,
  })

  const stateRef = useRef(state)
  stateRef.current = state

  /** Latest in-memory copy per entry id, so rapid edits never read a stale render. */
  const live = useRef(new Map<string, Entry>())
  const draftRef = useRef<Draft>(state.draft)
  const samplesRef = useRef<Sample[]>([])

  /**
   * Writes start immediately and are serialised per record. No debounce: the whole
   * document is never rewritten, so a photo is never re-saved and a keystroke costs
   * one small record. It also means a reload cannot outrun the save.
   */
  const writes = useRef(new Map<string, Promise<void>>())
  const sampleWrites = useRef(new Map<string, Promise<void>>())

  const queueWrite = useCallback((entry: Entry) => {
    live.current.set(entry.id, entry)
    writeJournal(ENTRY_JOURNAL, { ...readJournal<Entry>(ENTRY_JOURNAL), [entry.id]: entry })
    const previous = writes.current.get(entry.id) ?? Promise.resolve()
    const next = previous
      .catch(() => undefined)
      .then(() => saveEntry(entry))
      .then(() => clearJournalEntry<Entry>(ENTRY_JOURNAL, entry.id, entry.updatedAt))
      .catch(() => undefined)
    writes.current.set(entry.id, next)
  }, [])

  const queueSampleWrite = useCallback((sample: Sample) => {
    writeJournal(SAMPLE_JOURNAL, { ...readJournal<Sample>(SAMPLE_JOURNAL), [sample.id]: sample })
    const previous = sampleWrites.current.get(sample.id) ?? Promise.resolve()
    const next = previous
      .catch(() => undefined)
      .then(() => saveSample(sample))
      .then(() => clearJournalEntry<Sample>(SAMPLE_JOURNAL, sample.id, sample.updatedAt))
      .catch(() => undefined)
    sampleWrites.current.set(sample.id, next)
  }, [])

  const flushAll = useCallback(async () => {
    await Promise.all([...writes.current.values(), ...sampleWrites.current.values()])
  }, [])

  useEffect(() => {
    const onHide = () => flushAll()
    window.addEventListener('pagehide', onHide)
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushAll()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', onHide)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [flushAll])

  // Ask the browser to keep this origin's storage out of eviction. A language is
  // not something to lose because the phone was low on space.
  // (The public copy asks later, once a language exists: keepStorage.)
  useEffect(() => {
    if (__PUBLIC__) return
    try {
      void navigator.storage?.persist?.().catch(() => undefined)
    } catch {
      /* not supported, or blocked */
    }
  }, [])

  const notify = useCallback((text: string, tone: Toast['tone'] = 'info') => {
    setState((prev) => ({ ...prev, toast: { id: newId('toast'), text, tone } }))
  }, [])

  const dismissToast = useCallback(() => {
    setState((prev) => ({ ...prev, toast: null }))
  }, [])

  useEffect(() => {
    if (!state.toast) return
    const id = state.toast.id
    const timer = window.setTimeout(() => {
      setState((prev) => (prev.toast?.id === id ? { ...prev, toast: null } : prev))
    }, 3600)
    return () => window.clearTimeout(timer)
  }, [state.toast])

  const adoptProject = useCallback(async (project: Project) => {
    const entries = (await listEntries(project.id)).sort(byGlyph)
    const samples = (await listSamples(project.id)).sort((a, b) => a.number - b.number)
    const rules = await listRules(project.id)
    await ensureUrls(assetHashes(entries))
    live.current = new Map(entries.map((entry) => [entry.id, entry]))
    samplesRef.current = samples
    draftRef.current = emptyDraft()
    await metaSet('activeProjectId', project.id)
    setState((prev) => ({
      ...prev,
      project,
      entries,
      selectedId: null,
      samples,
      rules,
      selectedRuleId: null,
      draft: emptyDraft(),
      ready: true,
    }))
  }, [])

  // ---------- boot ----------
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const projects = (await listProjects())
          .filter((project) => !project.deletedAt)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        await recoverEntryJournal(projects)
        await recoverSampleJournal(projects)
        const activeId = await metaGet<string>('activeProjectId', '')
        const project = projects.find((item) => item.id === activeId) ?? projects[0] ?? null
        if (cancelled) return
        if (__PUBLIC__ && project) keepStorage()
        if (project) {
          const entries = (await listEntries(project.id)).sort(byGlyph)
          const samples = (await listSamples(project.id)).sort((a, b) => a.number - b.number)
          const rules = await listRules(project.id)
          if (cancelled) return
          await ensureUrls(assetHashes(entries))
          if (cancelled) return
          live.current = new Map(entries.map((entry) => [entry.id, entry]))
          samplesRef.current = samples
          void metaSet('activeProjectId', project.id)
          setState((prev) => ({ ...prev, ready: true, projects, project, entries, samples, rules }))
        } else {
          setState((prev) => ({ ...prev, ready: true, projects }))
        }
      } catch (error) {
        if (cancelled) return
        setState((prev) => ({
          ...prev,
          ready: true,
          toast: {
            id: newId('toast'),
            text: `Could not open the workspace: ${(error as Error).message}`,
            tone: 'error',
          },
        }))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  // ---------- sync ----------
  /**
   * Re-reads the database onto the screen after the sync engine wrote records from the laptop.
   * Anything edited on this device more recently than what arrived (a write still landing) keeps
   * the local version, so typing is never interrupted. Selection, view, and the draft survive.
   */
  const reloadFromDb = useCallback(async () => {
    const projects = (await listProjects())
      .filter((project) => !project.deletedAt)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    const current = stateRef.current.project
    const fresh = current ? projects.find((project) => project.id === current.id) : undefined

    if (!current || !fresh) {
      // Nothing was open yet, or the open project was deleted on the other device.
      const activeId = await metaGet<string>('activeProjectId', '')
      const next = projects.find((project) => project.id === activeId) ?? projects[0] ?? null
      if (current) {
        samplesRef.current = []
        draftRef.current = emptyDraft()
        live.current = new Map()
        setState((prev) => ({
          ...prev,
          projects,
          project: null,
          entries: [],
          selectedId: null,
          samples: [],
          rules: [],
          selectedRuleId: null,
          draft: emptyDraft(),
        }))
        notify(`${current.name} was deleted on another device`)
      } else {
        setState((prev) => ({ ...prev, projects }))
      }
      if (next) await adoptProject(next)
      return
    }

    // Counters never move backwards on screen, even while a local save is still landing.
    const project: Project = {
      ...fresh,
      nextGlyphNumber: Math.max(fresh.nextGlyphNumber, current.nextGlyphNumber),
      nextSampleNumber: Math.max(fresh.nextSampleNumber ?? 1, current.nextSampleNumber ?? 1),
    }
    const entries = (await listEntries(project.id))
      .map((entry) => {
        const mine = live.current.get(entry.id)
        return mine && mine.updatedAt > entry.updatedAt ? mine : entry
      })
      .sort(byGlyph)
    const samples = (await listSamples(project.id))
      .map((sample) => {
        const mine = samplesRef.current.find((item) => item.id === sample.id)
        return mine && mine.updatedAt > sample.updatedAt ? mine : sample
      })
      .sort((a, b) => a.number - b.number)
    const rules = await listRules(project.id)
    await ensureUrls(assetHashes(entries))

    live.current = new Map(entries.map((entry) => [entry.id, entry]))
    samplesRef.current = samples
    const draftGone = draftRef.current.id !== null && !samples.some((sample) => sample.id === draftRef.current.id)
    if (draftGone) draftRef.current = emptyDraft()
    setState((prev) => ({
      ...prev,
      projects: projects.map((item) => (item.id === project.id ? project : item)),
      project,
      entries,
      samples,
      rules,
      selectedId: prev.selectedId && entries.some((entry) => entry.id === prev.selectedId) ? prev.selectedId : null,
      selectedRuleId:
        prev.selectedRuleId && rules.some((rule) => rule.id === prev.selectedRuleId) ? prev.selectedRuleId : null,
      draft: draftGone ? emptyDraft() : prev.draft,
    }))
  }, [adoptProject, notify])

  useEffect(() => {
    // The public copy has no laptop to sync with: everything stays in the visitor's browser.
    if (__PUBLIC__ || !state.ready) return
    return startSync({ flush: flushAll, reload: reloadFromDb })
  }, [state.ready, flushAll, reloadFromDb])

  // ---------- projects ----------
  const createProject = useCallback(
    async (name: string, kind: ProjectKind) => {
      const now = nowIso()
      const project: Project = {
        id: newId('prj'),
        name: name.trim() || 'Untitled Language',
        kind,
        seedDimensions: [...DEFAULT_DIMENSIONS],
        nextGlyphNumber: 1,
        nextSampleNumber: 1,
        createdAt: now,
        updatedAt: now,
      }
      await saveProject(project)
      setState((prev) => ({ ...prev, projects: [...prev.projects, project] }))
      await adoptProject(project)
      notify(`Created ${project.name}`)
      if (__PUBLIC__) keepStorage()
    },
    [adoptProject, notify],
  )

  const selectProject = useCallback(
    async (id: string) => {
      const project = stateRef.current.projects.find((item) => item.id === id)
      if (!project || project.id === stateRef.current.project?.id) return
      await flushAll()
      setState((prev) => ({ ...prev, busy: true }))
      await adoptProject(project)
      setState((prev) => ({ ...prev, busy: false }))
    },
    [adoptProject, flushAll],
  )

  const renameProject = useCallback(async (id: string, name: string) => {
    const trimmed = name.trim()
    if (!trimmed) return
    const project = stateRef.current.projects.find((item) => item.id === id)
    if (!project) return
    const next: Project = { ...project, name: trimmed, updatedAt: nowIso() }
    await saveProject(next)
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((item) => (item.id === id ? next : item)),
      project: prev.project?.id === id ? next : prev.project,
    }))
  }, [])

  const setBetweenWords = useCallback(async (value: BetweenWords) => {
    const project = stateRef.current.project
    if (!project) return
    const next: Project = { ...project, betweenWords: value, updatedAt: nowIso() }
    await saveProject(next)
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((item) => (item.id === next.id ? next : item)),
      project: prev.project?.id === next.id ? next : prev.project,
    }))
  }, [])

  const deleteProject = useCallback(
    async (id: string) => {
      const project = stateRef.current.projects.find((item) => item.id === id)
      if (!project) return
      await flushAll()
      await deleteProjectCascade(id)
      await sweepUnreferencedAssets()
      const remaining = stateRef.current.projects.filter((item) => item.id !== id)
      if (stateRef.current.project?.id === id) {
        const next = remaining[0] ?? null
        samplesRef.current = []
        draftRef.current = emptyDraft()
        setState((prev) => ({
          ...prev,
          projects: remaining,
          project: null,
          entries: [],
          selectedId: null,
          samples: [],
          rules: [],
          selectedRuleId: null,
          draft: emptyDraft(),
        }))
        if (next) await adoptProject(next)
        else await metaSet('activeProjectId', '')
      } else {
        setState((prev) => ({ ...prev, projects: remaining }))
      }
      notify(`Deleted ${project.name}`)
    },
    [adoptProject, flushAll, notify],
  )

  // ---------- entries ----------
  const selectEntry = useCallback((id: string | null) => {
    // Opening a symbol shows its tab: a word the Dictionary, a letter the Alphabet ("Made from").
    const entry = id ? live.current.get(id) : undefined
    const section: Section | null = entry ? sectionOf(entry) : null
    if (section) writeSection(section)
    setState((prev) => ({ ...prev, selectedId: id, section: section ?? prev.section }))
  }, [])

  const setSection = useCallback((section: Section) => {
    writeSection(section)
    setState((prev) => {
      const selected = prev.selectedId ? prev.entries.find((entry) => entry.id === prev.selectedId) : undefined
      const keep = selected && sectionOf(selected) === section
      return { ...prev, section, selectedId: keep ? prev.selectedId : null }
    })
  }, [])

  const addEntry = useCallback(
    async (
      visual: Visual,
      details?: { ancestry?: ComponentRef[]; derivedFrom?: string[]; name?: string; section?: Section },
    ): Promise<Entry | null> => {
      const project = stateRef.current.project
      if (!project) return null
      const now = nowIso()
      const glyphNumber = project.nextGlyphNumber
      // The open tab, so Draw on the Numbers tab makes a number. Elsewhere (the Canvas, say) a new
      // symbol is a letter, as it always was.
      const open = stateRef.current.view === 'library' && stateRef.current.section !== 'dictionary' ? stateRef.current.section : 'alphabet'
      const section: Section = details?.section ?? open
      const word = section === 'dictionary'
      const entry: Entry = {
        id: newId('sym'),
        projectId: project.id,
        glyphNumber,
        visual,
        ancestry: details?.ancestry,
        derivedFrom: details?.derivedFrom,
        ...(details?.name ? { name: details.name } : {}),
        ...(word ? { dictionary: true } : {}),
        ...(section === 'numbers' || section === 'punctuation' ? { library: section } : {}),
        // Your own words are yours to define; "unknown" is for an unread script's letters.
        status: word || project.kind !== 'documented' ? 'known' : 'unknown',
        tags: [],
        revision: 1,
        createdAt: now,
        updatedAt: now,
      }
      if (visual.kind === 'image' || visual.kind === 'stroke') {
        await ensureUrls([visual.assetId])
      }
      const nextProject: Project = {
        ...project,
        nextGlyphNumber: glyphNumber + 1,
        updatedAt: now,
      }
      await saveEntry(entry)
      await saveProject(nextProject)
      live.current.set(entry.id, entry)
      writeSection(section)
      setState((prev) => ({
        ...prev,
        project: nextProject,
        projects: prev.projects.map((item) => (item.id === nextProject.id ? nextProject : item)),
        entries: [...prev.entries, entry].sort(byGlyph),
        selectedId: entry.id,
        section,
      }))
      const noun = { alphabet: 'Glyph', numbers: 'number', punctuation: 'mark', dictionary: 'word' }[section]
      notify(`Added ${noun} #${String(glyphNumber).padStart(3, '0')}`)
      return entry
    },
    [notify],
  )

  const duplicateEntry = useCallback(
    async (id: string) => {
      const original = live.current.get(id)
      if (!original) return null
      // Name and glyph only; meaning, keys and categories start empty, as for any new symbol.
      // A combined symbol keeps its "Built from" too, since its glyph is those layers.
      const copy = await addEntry(structuredClone(original.visual), {
        name: original.name,
        derivedFrom: [original.id],
        // A copy stays in its tab: a copy of a word is a word, of a number a number, its meaning
        // and the rest blank like anything new.
        section: sectionOf(original),
        ...(original.visual.kind === 'composite' && original.ancestry ? { ancestry: structuredClone(original.ancestry) } : {}),
      })
      if (copy) {
        const pad = (n: number) => String(n).padStart(3, '0')
        const label = original.name ? `${original.name} (#${pad(original.glyphNumber)})` : entryLabel(original)
        notify(`Copied ${label} as ${entryLabel(copy)}`)
      }
      return copy
    },
    [addEntry, notify],
  )

  const updateEntry = useCallback(
    (id: string, patch: Partial<Entry>) => {
      const entry = live.current.get(id)
      if (!entry) return
      const next: Entry = { ...entry, ...patch, updatedAt: nowIso() }
      const coreChanged =
        patch.visual !== undefined ||
        (patch.name !== undefined && patch.name !== entry.name) ||
        (patch.meaning !== undefined && patch.meaning !== entry.meaning)
      if (coreChanged) next.revision = entry.revision + 1
      queueWrite(next)
      setState((prev) => ({
        ...prev,
        entries: prev.entries.map((item) => (item.id === id ? next : item)),
      }))
    },
    [queueWrite],
  )

  const moveToSection = useCallback(
    (id: string, section: SymbolSection) => {
      const entry = live.current.get(id)
      if (!entry || entry.dictionary || sectionOf(entry) === section) return
      // Only the tab changes: the drawing, its number and its revision stay, so nothing written
      // with it needs reviewing.
      const next: Entry = { ...entry, updatedAt: nowIso() }
      if (section === 'alphabet') delete next.library
      else next.library = section
      queueWrite(next)
      writeSection(section)
      setState((prev) => ({
        ...prev,
        entries: prev.entries.map((item) => (item.id === id ? next : item)),
        section,
      }))
      notify(`Moved #${String(entry.glyphNumber).padStart(3, '0')} to ${sectionLabel(section)}`)
    },
    [notify, queueWrite],
  )

  const deleteEntry = useCallback(
    async (id: string) => {
      const entry = live.current.get(id)
      if (!entry) return
      // Let any queued edits for this entry land before the tombstone.
      await (writes.current.get(id) ?? Promise.resolve()).catch(() => undefined)
      await tombstoneEntry(entry)
      live.current.delete(id)
      setState((prev) => ({
        ...prev,
        entries: prev.entries.filter((item) => item.id !== id),
        selectedId: prev.selectedId === id ? null : prev.selectedId,
      }))
      notify(`Removed ${entryLabel(entry)}`)
    },
    [notify],
  )

  // ---------- samples ----------
  const setView = useCallback((view: View) => {
    setState((prev) => ({ ...prev, view }))
  }, [])

  const persistDraft = useCallback(
    (next: Draft) => {
      draftRef.current = next
      setState((prev) => ({ ...prev, draft: next }))

      const project = stateRef.current.project
      if (!project || !sampleHasContent(next)) return
      const now = nowIso()

      if (!next.id || next.number === null) {
        const id = newId('smp')
        const number = project.nextSampleNumber ?? 1
        const created: Sample = {
          id,
          projectId: project.id,
          number,
          meaning: next.meaning,
          notes: next.notes,
          tokens: next.tokens,
          createdAt: now,
          updatedAt: now,
        }
        const nextProject: Project = {
          ...project,
          nextSampleNumber: number + 1,
          updatedAt: now,
        }
        samplesRef.current = [...samplesRef.current, created]
        draftRef.current = { ...next, id, number }
        setState((prev) => ({
          ...prev,
          project: nextProject,
          projects: prev.projects.map((item) => (item.id === nextProject.id ? nextProject : item)),
          samples: samplesRef.current,
          draft: { ...next, id, number },
        }))
        void saveProject(nextProject)
        queueSampleWrite(created)
        return
      }

      const existing = samplesRef.current.find((item) => item.id === next.id)
      if (!existing) return
      const updated: Sample = {
        ...existing,
        meaning: next.meaning,
        notes: next.notes,
        tokens: next.tokens,
        updatedAt: now,
      }
      samplesRef.current = samplesRef.current.map((item) => (item.id === updated.id ? updated : item))
      setState((prev) => ({
        ...prev,
        samples: prev.samples.map((item) => (item.id === updated.id ? updated : item)),
      }))
      queueSampleWrite(updated)
    },
    [queueSampleWrite],
  )

  const startSample = useCallback(() => {
    draftRef.current = emptyDraft()
    setState((prev) => ({ ...prev, draft: emptyDraft(), view: 'canvas' }))
  }, [])

  const openSample = useCallback((id: string) => {
    const sample = samplesRef.current.find((item) => item.id === id)
    if (!sample) return
    const draft: Draft = {
      id: sample.id,
      number: sample.number,
      tokens: sample.tokens,
      meaning: sample.meaning ?? '',
      notes: sample.notes ?? '',
      selected: [],
    }
    draftRef.current = draft
    setState((prev) => ({ ...prev, draft, view: 'canvas' }))
  }, [])

  const appendTokens = useCallback(
    (tokens: SampleToken[]) => {
      if (!tokens.length) return
      persistDraft({
        ...draftRef.current,
        tokens: [...draftRef.current.tokens, ...tokens],
        selected: [],
      })
    },
    [persistDraft],
  )

  const appendEntryToken = useCallback(
    (entry: Entry) => {
      persistDraft({
        ...draftRef.current,
        tokens: [
          ...draftRef.current.tokens,
          { kind: 'entry', entryId: entry.id, revision: entry.revision },
        ],
        selected: [],
      })
    },
    [persistDraft],
  )

  const removeToken = useCallback(
    (index: number) => {
      const draft = draftRef.current
      persistDraft({
        ...draft,
        tokens: draft.tokens.filter((_, itemIndex) => itemIndex !== index),
        selected: [],
      })
    },
    [persistDraft],
  )

  const toggleToken = useCallback(
    (index: number) => {
      const draft = draftRef.current
      const selected = draft.selected.includes(index)
        ? draft.selected.filter((item) => item !== index)
        : [...draft.selected, index].sort((a, b) => a - b)
      persistDraft({ ...draft, selected })
    },
    [persistDraft],
  )

  const clearTokenSelection = useCallback(() => {
    persistDraft({ ...draftRef.current, selected: [] })
  }, [persistDraft])

  const replaceTokens = useCallback(
    (indexes: number[], tokens: SampleToken[]) => {
      const draft = draftRef.current
      if (!indexes.length) {
        persistDraft({ ...draft, tokens: [...draft.tokens, ...tokens], selected: [] })
        return
      }
      const remove = new Set(indexes)
      const at = Math.min(...indexes)
      const before = draft.tokens.slice(0, at).filter((_, index) => !remove.has(index)).length
      const kept = draft.tokens.filter((_, index) => !remove.has(index))
      persistDraft({
        ...draft,
        tokens: [...kept.slice(0, before), ...tokens, ...kept.slice(before)],
        selected: [],
      })
    },
    [persistDraft],
  )

  const setDraftMeaning = useCallback(
    (text: string) => {
      persistDraft({ ...draftRef.current, meaning: text })
    },
    [persistDraft],
  )

  const setDraftNotes = useCallback(
    (text: string) => {
      persistDraft({ ...draftRef.current, notes: text })
    },
    [persistDraft],
  )

  const deleteSample = useCallback(
    async (id: string) => {
      const sample = samplesRef.current.find((item) => item.id === id)
      if (!sample) return
      await (sampleWrites.current.get(id) ?? Promise.resolve()).catch(() => undefined)
      await deleteSampleRecord(id)
      samplesRef.current = samplesRef.current.filter((item) => item.id !== id)
      setState((prev) => ({
        ...prev,
        samples: prev.samples.filter((item) => item.id !== id),
        draft: prev.draft.id === id ? emptyDraft() : prev.draft,
      }))
      if (draftRef.current.id === id) draftRef.current = emptyDraft()
      notify(`Deleted Sample #${String(sample.number).padStart(2, '0')}`)
    },
    [notify],
  )

  const markSampleReviewed = useCallback(
    async (id: string) => {
      const sample = samplesRef.current.find((item) => item.id === id)
      if (!sample) return
      const tokens = sample.tokens.map((token) =>
        token.kind === 'entry'
          ? { ...token, revision: live.current.get(token.entryId)?.revision ?? token.revision }
          : token,
      )
      const updated: Sample = { ...sample, tokens, updatedAt: nowIso() }
      samplesRef.current = samplesRef.current.map((item) => (item.id === id ? updated : item))
      if (draftRef.current.id === id) draftRef.current = { ...draftRef.current, tokens }
      setState((prev) => ({
        ...prev,
        samples: prev.samples.map((item) => (item.id === id ? updated : item)),
        draft: prev.draft.id === id ? { ...prev.draft, tokens } : prev.draft,
      }))
      queueSampleWrite(updated)
      notify(`Reviewed Sample #${String(sample.number).padStart(2, '0')}`)
    },
    [notify, queueSampleWrite],
  )

  const upsertRule = useCallback(
    async (input: RuleInput): Promise<Rule | null> => {
      const project = stateRef.current.project
      if (!project) return null
      const now = nowIso()
      const existing = input.id
        ? stateRef.current.rules.find((rule) => rule.id === input.id)
        : undefined
      const rule: Rule = {
        id: existing?.id ?? newId('rul'),
        projectId: project.id,
        title: input.title.trim() || 'Untitled rule',
        kind: input.kind?.trim() || undefined,
        summary: input.summary?.trim() || undefined,
        body: input.body?.trim() || undefined,
        examples: input.examples.filter((example) => example.text.trim() !== ''),
        entryIds: [...new Set(input.entryIds)],
        applied: false,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      }
      await saveRule(rule)
      setState((prev) => ({
        ...prev,
        rules: existing
          ? prev.rules.map((item) => (item.id === rule.id ? rule : item))
          : [...prev.rules, rule],
        selectedRuleId: rule.id,
      }))
      notify(`Saved rule “${rule.title}”`)
      return rule
    },
    [notify],
  )

  const deleteRule = useCallback(
    async (id: string) => {
      const rule = stateRef.current.rules.find((item) => item.id === id)
      if (!rule) return
      await deleteRuleRecord(id)
      setState((prev) => ({
        ...prev,
        rules: prev.rules.filter((item) => item.id !== id),
        selectedRuleId: prev.selectedRuleId === id ? null : prev.selectedRuleId,
      }))
      notify(`Deleted rule “${rule.title}”`)
    },
    [notify],
  )

  const openRule = useCallback((id: string) => {
    setState((prev) => ({ ...prev, selectedRuleId: id, view: 'grammar' }))
  }, [])

  const paletteTap = useCallback(    (entryId: string) => {
      const entry = live.current.get(entryId)
      if (!entry) return
      if (stateRef.current.view === 'canvas') appendEntryToken(entry)
      else setState((prev) => ({ ...prev, selectedId: entryId }))
    },
    [appendEntryToken],
  )

  // ---------- portable ----------
  const exportProject = useCallback(async () => {
    const { project, entries, samples, rules } = stateRef.current
    if (!project) return
    setState((prev) => ({ ...prev, busy: true }))
    try {
      await flushAll()
      const bundle = await buildBundle(project, entries, samples, rules)
      downloadBundle(bundle, bundleFilename(project))
      if (__PUBLIC__) {
        notify(`Saved ${project.name} to ${bundleFilename(project)}`)
      } else {
        notify(
          `Exported ${entries.length} symbol${entries.length === 1 ? '' : 's'} and ${samples.length} sample${
            samples.length === 1 ? '' : 's'
          }`,
        )
      }
    } catch (error) {
      notify((error as Error).message, 'error')
    } finally {
      setState((prev) => ({ ...prev, busy: false }))
    }
  }, [flushAll, notify])

  /**
   * Glyph Pad's "Export JSON backup": its glyphs become symbols in the open project,
   * curves and all. Drawings already here (same curves) and Glyph Pad's deleted or
   * blank glyphs are left out. Every picture is made before any symbol is written.
   */
  /**
   * Glyph Pad's "Export JSON backup". Each drawing is matched against the project's symbols by
   * its ink: a picture that came from it (Glyph Pad PNG through Import image) can get its curves;
   * a drawing that is already here is left out; the rest could be added as new symbols. Nothing
   * is written until the review is confirmed.
   */
  const importGlyphPad = useCallback(
    async (data: unknown) => {
      // Glyph Pad import is for the self-hosted build; the public build leaves it out (and drops this code).
      if (__PUBLIC__) return
      const project = stateRef.current.project
      if (!project) throw new Error('Open a project first, then import the Glyph Pad backup into it.')
      const backup = readGlyphPadBackup(data)
      // Glyph Pad holds single symbols. A dictionary word made from one letter is a near-copy of
      // it, so words are left out of the matching: a letter must pair with the letter, never with a
      // word. Numbers and punctuation are single symbols too (one moved to Numbers is still here).
      const entries = symbolsOf(stateRef.current.entries)
      // Exact curves already here (an earlier import) need no looking at.
      const known = new Set(
        entries.flatMap((entry) =>
          entry.visual.kind === 'stroke' && entry.visual.vector ? [vectorKey(entry.visual.vector)] : [],
        ),
      )
      let already = 0
      const unique = backup.glyphs.filter((glyph) => {
        const key = vectorKey(glyph.vector)
        if (known.has(key)) {
          already += 1
          return false
        }
        known.add(key)
        return true
      })
      if (unique.length) notify('Matching Glyph Pad drawings to your symbols…')

      const candidates: { entry: Entry; assetId: string; hasCurves: boolean }[] = []
      const masks = []
      for (const entry of entries) {
        if (!unique.length) break
        const visual = entry.visual
        if (visual.kind !== 'image' && visual.kind !== 'stroke') continue
        const asset = await getAsset(visual.assetId)
        if (!asset) continue
        candidates.push({ entry, assetId: visual.assetId, hasCurves: visual.kind === 'stroke' && !!visual.vector })
        masks.push({ id: entry.id, mask: await pictureMask(asset.blob) })
      }
      const pairs = pairUp(masks, unique.map((glyph) => curvesMask(glyph.vector)))
      const byId = new Map(candidates.map((candidate) => [candidate.entry.id, candidate]))
      const maskOf = new Map(masks.map((item) => [item.id, item.mask]))
      const matches: GlyphPadReview['matches'] = []
      const used = new Set<number>()
      for (const pair of pairs) {
        const candidate = byId.get(pair.pictureId)
        const pictureOf = maskOf.get(pair.pictureId)
        if (!candidate || !pictureOf) continue
        // A drawing that looks like one of your symbols is never offered as a new symbol.
        // (2026-11-21: A and B, changed in Glyph Pad after their pictures were made, came in twice.)
        used.add(pair.glyph)
        // The drawing as it would be stored (moved onto the picture, right line weight), judged
        // as it will be seen: laid over the picture.
        const original = unique[pair.glyph].vector
        const fitted = fitToPicture(original, pair.place, pictureOf)
        const score = compare(pictureOf, curvesMask(fitted))?.score ?? pair.score
        const visual = candidate.entry.visual
        const current = visual.kind === 'stroke' ? visual.vector : undefined
        let mode: GlyphPadMatchMode
        if (score >= TRUST_FROM) {
          if (!current) {
            mode = 'attach'
          } else {
            // Curves that fit the picture clearly better replace the ones there; otherwise it is already here.
            const currentScore = compare(pictureOf, curvesMask(current))?.score ?? 0
            if (vectorKey(fitted) === vectorKey(current) || score <= currentScore + 0.03) {
              already += 1
              continue
            }
            mode = 'better'
          }
        } else {
          // The drawing changed after the picture was made. Glyph Pad's version is offered as it is
          // (its own size, place and line), replacing the picture too: curves never sit under a
          // picture they do not match.
          if (current && vectorKey(current) === vectorKey(original)) {
            already += 1
            continue
          }
          mode = 'update'
        }
        matches.push({
          entryId: candidate.entry.id,
          glyphNumber: candidate.entry.glyphNumber,
          name: candidate.entry.name,
          assetId: candidate.assetId,
          score,
          trusted: mode !== 'update',
          mode,
          vector: mode === 'update' ? original : fitted,
        })
      }
      matches.sort((a, b) => a.glyphNumber - b.glyphNumber)
      const fresh = unique.flatMap((glyph, index) =>
        used.has(index) ? [] : [{ key: vectorKey(glyph.vector), name: glyph.name, vector: glyph.vector }],
      )
      // New drawings start ticked only for a fresh set; when the backup also holds your symbols,
      // extras start unticked so nothing is added by accident.
      const addByDefault = !already && !matches.length
      const leftOut = [
        already ? `${already} already in ${project.name}` : '',
        backup.deleted ? `${backup.deleted} deleted in Glyph Pad` : '',
        backup.empty ? `${backup.empty} blank` : '',
      ].filter(Boolean)
      if (!matches.length && !fresh.length) {
        notify(`Nothing new to add from that Glyph Pad backup.${leftOut.length ? ` Left out: ${leftOut.join(', ')}.` : ''}`)
        return
      }
      setState((prev) => ({
        ...prev,
        toast: null,
        glyphPadReview: { projectName: project.name, matches, fresh, leftOut, addByDefault },
      }))
    },
    [notify],
  )

  const applyGlyphPadImport = useCallback(
    async (choice: GlyphPadChoice) => {
      if (__PUBLIC__) return
      const review = stateRef.current.glyphPadReview
      const project = stateRef.current.project
      if (!review || !project) return
      setState((prev) => ({ ...prev, busy: true }))
      try {
        const now = nowIso()
        // Curves for existing symbols. The picture, number, name, keys and revision stay as they are:
        // nothing you see changes, so samples that use them have nothing to review.
        const attached: Entry[] = []
        const updated: Entry[] = []
        const newPictures: string[] = []
        for (const match of review.matches) {
          if (!choice.attach.includes(match.entryId)) continue
          const entry = live.current.get(match.entryId)
          if (!entry || (entry.visual.kind !== 'image' && entry.visual.kind !== 'stroke')) continue
          let assetId = entry.visual.assetId
          let revision = entry.revision
          if (match.mode === 'update') {
            // Glyph Pad's version as it is: a new picture from its curves, and a visible change.
            const asset = await storeImage(await exportPNG(toEngineGlyph(match.vector)))
            assetId = asset.hash
            newPictures.push(asset.hash)
            revision = entry.revision + 1
          }
          const next: Entry = {
            ...entry,
            visual: { kind: 'stroke', assetId, vector: match.vector },
            revision,
            updatedAt: now,
          }
          queueWrite(next)
          if (match.mode === 'update') updated.push(next)
          else attached.push(next)
        }
        await ensureUrls(newPictures)

        const chosen = review.fresh.filter((glyph) => choice.add.includes(glyph.key))
        const hashes: string[] = []
        for (const glyph of chosen) {
          const asset = await storeImage(await exportPNG(toEngineGlyph(glyph.vector)))
          hashes.push(asset.hash)
        }
        await ensureUrls(hashes)
        let number = project.nextGlyphNumber
        const added: Entry[] = chosen.map((glyph, index) => ({
          id: newId('sym'),
          projectId: project.id,
          glyphNumber: number++,
          visual: { kind: 'stroke', assetId: hashes[index], vector: glyph.vector },
          ...(glyph.name ? { name: glyph.name } : {}),
          status: project.kind === 'documented' ? 'unknown' : 'known',
          tags: [],
          revision: 1,
          createdAt: now,
          updatedAt: now,
        }))
        const nextProject: Project = added.length ? { ...project, nextGlyphNumber: number, updatedAt: now } : project
        if (added.length) {
          await saveManyEntries(added)
          await saveProject(nextProject)
          for (const entry of added) live.current.set(entry.id, entry)
        }
        const changed = new Map([...attached, ...updated].map((entry) => [entry.id, entry]))
        // New drawings from Glyph Pad are letters, so the Library shows the Alphabet with them.
        if (added.length) writeSection('alphabet')
        setState((prev) => ({
          ...prev,
          glyphPadReview: null,
          project: nextProject,
          projects: prev.projects.map((item) => (item.id === nextProject.id ? nextProject : item)),
          entries: [...prev.entries.map((entry) => changed.get(entry.id) ?? entry), ...added].sort(byGlyph),
          selectedId: added.length ? added[0].id : prev.selectedId,
          section: added.length ? 'alphabet' : prev.section,
        }))
        const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
        const pad = (n: number) => String(n).padStart(3, '0')
        const parts = [
          attached.length ? `Gave ${plural(attached.length, 'symbol')} their Glyph Pad curves` : '',
          updated.length ? `updated ${plural(updated.length, 'symbol')} to Glyph Pad's version` : '',
          added.length
            ? `added ${plural(added.length, 'new symbol')} (Glyph ${
                added.length === 1 ? `#${pad(added[0].glyphNumber)}` : `#${pad(added[0].glyphNumber)}–#${pad(number - 1)}`
              })`
            : '',
        ].filter(Boolean)
        const text = parts.join(', and ')
        notify(text.charAt(0).toUpperCase() + text.slice(1))
      } catch (error) {
        notify((error as Error).message, 'error')
      } finally {
        setState((prev) => ({ ...prev, busy: false }))
      }
    },
    [notify, queueWrite],
  )

  const cancelGlyphPadImport = useCallback(() => {
    setState((prev) => ({ ...prev, glyphPadReview: null }))
  }, [])

  /**
   * Public copy: a "Save all projects" file. Every language in it is checked before any is written, and a language
   * already in this browser is only copied again after a yes. Runs inside importProject (busy, errors, finally).
   */
  const restoreAll = useCallback(
    async (data: unknown) => {
      const restored: ImportedBundle[] = await readBackup(data)
      const originals = (data as { projects: { project?: { id?: unknown; name?: unknown } }[] }).projects
      const have = stateRef.current.projects
      const twins = restored.filter((item, index) =>
        have.some((project) => project.id === originals[index]?.project?.id || project.name === item.project.name),
      )
      if (twins.length) {
        const names = twins.map((item) => `“${item.project.name}”`)
        const listed = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
        const ok = await askConfirm({
          title: 'Already here',
          text:
            `This file holds ${restored.length} language${restored.length === 1 ? '' : 's'}. ` +
            `${listed} ${twins.length === 1 ? 'is' : 'are'} already in this browser, so restoring adds ` +
            `${twins.length === 1 ? 'a second, separate copy of it' : 'second, separate copies of them'}.`,
          confirm: 'Restore all',
        })
        if (!ok) return
      }
      for (const item of restored) {
        await saveAssets(item.assets)
        await saveProject(item.project)
        await saveManyEntries(item.entries)
        await saveManySamples(item.samples)
        await saveManyRules(item.rules)
      }
      setState((prev) => ({ ...prev, projects: [...prev.projects, ...restored.map((item) => item.project)] }))
      await adoptProject(restored[0].project)
      notify(`Restored ${restored.length} language${restored.length === 1 ? '' : 's'}`)
      keepStorage()
    },
    [adoptProject, notify],
  )

  const importProject = useCallback(
    async (file: File) => {
      setState((prev) => ({ ...prev, busy: true }))
      try {
        const text = await file.text()
        let data: unknown = null
        try {
          data = JSON.parse(text)
        } catch {
          /* parseBundle reports an unreadable file */
        }
        // The public build opens ConLang Studio files only; the self-hosted build also takes Glyph Pad backups.
        if (!__PUBLIC__ && isGlyphPadBackup(data)) {
          await importGlyphPad(data)
          return
        }
        // Public copy: a "Save all projects" file brings every language in it back.
        if (__PUBLIC__ && isStudioBackup(data)) {
          await restoreAll(data)
          return
        }
        const imported = await parseBundle(text)
        // Re-importing a project you already have makes a whole second copy. Say so first:
        // on 2026-11-21 a ConLang export picked in place of the Glyph Pad backup did exactly that.
        const originalId = (data as { project?: { id?: unknown } } | null)?.project?.id
        const twin = stateRef.current.projects.find(
          (project) => project.id === originalId || project.name === imported.project.name,
        )
        if (twin) {
          const ok = __PUBLIC__
            ? await askConfirm({
                title: 'Already here',
                text:
                  `This file is a saved copy of “${imported.project.name}”, which is already in this browser.\n\n` +
                  'Opening it adds a second, separate copy of the whole language.',
                confirm: 'Add a second copy',
              })
            : window.confirm(
                `This file is a ConLang export of “${imported.project.name}”, which you already have.\n\n` +
                  'Importing it makes a second, separate copy of the whole project.\n\n' +
                  'If you meant to bring in drawings from Glyph Pad, pick the backup Glyph Pad makes instead ' +
                  '(Glyph Pad: Library → Export JSON backup, a file called glyph-pad-backup.json).\n\n' +
                  'Make a second copy?',
              )
          if (!ok) return
        }
        await saveAssets(imported.assets)
        await saveProject(imported.project)
        await saveManyEntries(imported.entries)
        await saveManySamples(imported.samples)
        await saveManyRules(imported.rules)
        setState((prev) => ({ ...prev, projects: [...prev.projects, imported.project] }))
        await adoptProject(imported.project)
        notify(
          `${__PUBLIC__ ? 'Opened' : 'Imported'} ${imported.project.name} — ${imported.entries.length} symbol${
            imported.entries.length === 1 ? '' : 's'
          }, ${imported.samples.length} sample${imported.samples.length === 1 ? '' : 's'}`,
        )
        if (__PUBLIC__) keepStorage()
      } catch (error) {
        notify((error as Error).message, 'error')
      } finally {
        setState((prev) => ({ ...prev, busy: false }))
      }
    },
    [adoptProject, importGlyphPad, notify, restoreAll],
  )

  /**
   * Public copy: every language in one file. The open language comes from the screen's copy (as Save to file
   * does), the others from the database, after any edit still landing has landed.
   */
  const saveAllProjects = useCallback(async () => {
    setState((prev) => ({ ...prev, busy: true }))
    try {
      await flushAll()
      const open = stateRef.current
      const projects = (await listProjects())
        .filter((project) => !project.deletedAt)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      if (!projects.length) {
        notify('There are no languages to save yet.')
        return
      }
      const bundles = []
      for (const stored of projects) {
        if (open.project && stored.id === open.project.id) {
          bundles.push(await buildBundle(open.project, open.entries, open.samples, open.rules))
        } else {
          const entries = (await listEntries(stored.id)).sort(byGlyph)
          const samples = (await listSamples(stored.id)).sort((a, b) => a.number - b.number)
          bundles.push(await buildBundle(stored, entries, samples, await listRules(stored.id)))
        }
      }
      const name = backupFilename()
      downloadBundle(buildBackup(bundles), name)
      notify(`Saved ${bundles.length} language${bundles.length === 1 ? '' : 's'} to ${name}`)
    } catch (error) {
      notify((error as Error).message, 'error')
    } finally {
      setState((prev) => ({ ...prev, busy: false }))
    }
  }, [flushAll, notify])

  /** Public copy: the database, the journal and every setting go; the page then starts as on a first visit. */
  const deleteAllData = useCallback(async () => {
    setState((prev) => ({ ...prev, busy: true }))
    try {
      await flushAll()
      await deleteDatabase()
      try {
        localStorage.clear()
        sessionStorage.clear()
      } catch {
        /* storage blocked: nothing kept there either */
      }
      window.location.reload()
    } catch (error) {
      notify((error as Error).message, 'error')
      setState((prev) => ({ ...prev, busy: false }))
    }
  }, [flushAll, notify])

  const actions = useMemo<StoreActions>(
    () => ({
      selectProject,
      createProject,
      renameProject,
      deleteProject,
      selectEntry,
      setSection,
      addEntry,
      moveToSection,
      setBetweenWords,
      duplicateEntry,
      updateEntry,
      deleteEntry,
      exportProject,
      importProject,
      saveAllProjects,
      deleteAllData,
      applyGlyphPadImport,
      cancelGlyphPadImport,
      setView,
      paletteTap,
      startSample,
      openSample,
      appendTokens,
      appendEntryToken,
      removeToken,
      toggleToken,
      clearTokenSelection,
      replaceTokens,
      setDraftMeaning,
      setDraftNotes,
      deleteSample,
      markSampleReviewed,
      upsertRule,
      deleteRule,
      openRule,
      notify,
      dismissToast,
    }),
    [
      selectProject,
      createProject,
      renameProject,
      deleteProject,
      selectEntry,
      setSection,
      addEntry,
      moveToSection,
      setBetweenWords,
      duplicateEntry,
      updateEntry,
      deleteEntry,
      exportProject,
      importProject,
      saveAllProjects,
      deleteAllData,
      applyGlyphPadImport,
      cancelGlyphPadImport,
      setView,
      paletteTap,
      startSample,
      openSample,
      appendTokens,
      appendEntryToken,
      removeToken,
      toggleToken,
      clearTokenSelection,
      replaceTokens,
      setDraftMeaning,
      setDraftNotes,
      deleteSample,
      markSampleReviewed,
      upsertRule,
      deleteRule,
      openRule,
      notify,
      dismissToast,
    ],
  )

  const value = useMemo(() => ({ ...state, actions }), [state, actions])

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore() {
  const value = useContext(StoreContext)
  if (!value) throw new Error('useStore must be used inside StoreProvider')
  return value
}
