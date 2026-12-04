import { getAsset, hashBlob } from '../data/assets'
import { newId } from '../data/ids'
import { readVector } from '../glyph/vector'
import { isRasterImage, isRasterType } from '../public/raster'
import type {
  Asset,
  BundleAsset,
  ComponentRef,
  Entry,
  Project,
  ProjectBundle,
  Rule,
  Sample,
  SampleToken,
} from '../data/types'

export const FORMAT_VERSION = 1
export const BUNDLE_KIND = 'conlang-project-bundle'

export interface ImportedBundle {
  project: Project
  entries: Entry[]
  samples: Sample[]
  rules: Rule[]
  assets: Asset[]
}

export function assetHashes(entries: Entry[]): string[] {
  const hashes = new Set<string>()
  for (const entry of entries) {
    const visual = entry.visual
    if (visual.kind === 'image' || visual.kind === 'stroke') hashes.add(visual.assetId)
  }
  return [...hashes]
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary)
}

function base64ToBlob(data: string, mime: string): Blob {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mime || 'application/octet-stream' })
}

export async function buildBundle(
  project: Project,
  entries: Entry[],
  samples: Sample[] = [],
  rules: Rule[] = [],
): Promise<ProjectBundle> {
  const assets: BundleAsset[] = []
  for (const hash of assetHashes(entries)) {
    const asset = await getAsset(hash)
    if (!asset) {
      throw new Error(
        'A symbol is missing its image, so the export was stopped rather than saved incomplete.',
      )
    }
    assets.push({
      hash,
      mime: asset.mime,
      width: asset.width,
      height: asset.height,
      dataBase64: await blobToBase64(asset.blob),
    })
  }
  return {
    formatVersion: FORMAT_VERSION,
    kind: BUNDLE_KIND,
    exportedAt: new Date().toISOString(),
    project,
    entries,
    samples,
    rules,
    assets,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function fail(message: string): never {
  throw new Error(message)
}

/** The self-hosted build's words, or the public build's (where these are "files" you save and open). */
const say = (mine: string, open: string) => (__PUBLIC__ ? open : mine)

/**
 * Validates everything before writing anything: version, shape, and every asset
 * against its recorded hash. A half-imported project is worse than a refusal.
 */
export async function parseBundle(text: string): Promise<ImportedBundle> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    fail('That file is not valid JSON.')
  }
  return readBundle(raw)
}

/** parseBundle for data already read from JSON (one project bundle, or one inside a file of all of them). */
export async function readBundle(raw: unknown): Promise<ImportedBundle> {
  if (!isRecord(raw)) fail(say('That file is not a project bundle.', 'That file is not a ConLang Studio file.'))
  if (raw.kind !== BUNDLE_KIND) fail(say('That file is not a ConLang Studio project bundle.', 'That file is not a ConLang Studio file.'))
  if (raw.formatVersion !== FORMAT_VERSION) {
    fail(
      `${say('This bundle', 'This file')} is format ${String(raw.formatVersion)}; this studio reads format ${FORMAT_VERSION}.`,
    )
  }
  if (!isRecord(raw.project) || typeof raw.project.name !== 'string') {
    fail(say('The bundle has no readable project.', 'The file has no readable language.'))
  }
  if (!Array.isArray(raw.entries)) fail(say('The bundle has no entries list.', 'The file has no list of symbols.'))

  const assets: Asset[] = []
  const incomingAssets = Array.isArray(raw.assets) ? raw.assets : []
  for (const item of incomingAssets) {
    if (!isRecord(item) || typeof item.hash !== 'string' || typeof item.dataBase64 !== 'string') {
      fail(say('One of the bundle images is unreadable.', 'One of the pictures in that file is unreadable.'))
    }
    const mime = typeof item.mime === 'string' ? item.mime : 'image/png'
    // The public copy takes raster pictures only (PNG, JPEG, GIF, WebP, BMP, AVIF), by type and by first bytes.
    if (__PUBLIC__ && !isRasterType(mime)) {
      fail('One of the pictures in that file is not a PNG, JPEG, GIF, WebP, BMP or AVIF image, so nothing was opened.')
    }
    const blob = base64ToBlob(item.dataBase64, mime)
    if (__PUBLIC__ && !(await isRasterImage(blob))) {
      fail('One of the pictures in that file is not a PNG, JPEG, GIF, WebP, BMP or AVIF image, so nothing was opened.')
    }
    const actual = await hashBlob(blob)
    if (actual !== item.hash) {
      fail(say('One of the bundle images failed its checksum, so nothing was imported.', 'One of the pictures in that file failed its checksum, so nothing was opened.'))
    }
    assets.push({
      hash: actual,
      mime,
      bytes: blob.size,
      width: typeof item.width === 'number' ? item.width : 0,
      height: typeof item.height === 'number' ? item.height : 0,
      blob,
      createdAt: new Date().toISOString(),
    })
  }

  const incomingProject = raw.project
  const projectName: string = raw.project.name
  const idMap = new Map<string, string>()
  const incomingEntries = raw.entries as Entry[]
  for (const entry of incomingEntries) {
    if (!entry || typeof entry.id !== 'string') fail(say('One of the bundle symbols is unreadable.', 'One of the symbols in that file is unreadable.'))
    idMap.set(entry.id, newId('sym'))
  }

  const incomingSamples: Sample[] = Array.isArray(raw.samples) ? (raw.samples as Sample[]) : []
  const highestSample = incomingSamples.reduce(
    (max, sample) => Math.max(max, typeof sample.number === 'number' ? sample.number : 0),
    0,
  )
  const storedNextSample =
    typeof incomingProject.nextSampleNumber === 'number' ? incomingProject.nextSampleNumber : 1

  const mapComponent = (component: ComponentRef): ComponentRef => ({
    ...component,
    entryId: idMap.get(component.entryId) ?? component.entryId,
  })

  const highestGlyph = incomingEntries.reduce(
    (max, entry) => Math.max(max, typeof entry.glyphNumber === 'number' ? entry.glyphNumber : 0),
    0,
  )
  const storedNext =
    typeof incomingProject.nextGlyphNumber === 'number' ? incomingProject.nextGlyphNumber : 1

  const now = new Date().toISOString()
  const project: Project = {
    id: newId('prj'),
    name: projectName,
    kind: incomingProject.kind === 'documented' ? 'documented' : 'invented',
    brief: typeof incomingProject.brief === 'string' ? incomingProject.brief : undefined,
    seedDimensions: Array.isArray(incomingProject.seedDimensions)
      ? (incomingProject.seedDimensions as string[]).filter((d) => typeof d === 'string')
      : [],
    nextGlyphNumber: Math.max(storedNext, highestGlyph + 1),
    nextSampleNumber: Math.max(storedNextSample, highestSample + 1),
    createdAt: now,
    updatedAt: now,
  }

  const entries: Entry[] = incomingEntries.map((entry) => {
    // A combined symbol points at its layers by id, so those ids must be remapped too.
    let visual: Entry['visual'] =
      entry.visual?.kind === 'composite'
        ? { ...entry.visual, components: entry.visual.components.map(mapComponent) }
        : entry.visual
    if (visual?.kind === 'stroke' && visual.vector !== undefined) {
      // Curves that fail Glyph Pad's checks are dropped; the symbol keeps its picture.
      const vector = readVector(visual.vector)
      const { vector: _dropped, ...picture } = visual
      visual = vector ? { ...picture, vector } : picture
    }
    return {
      ...entry,
      id: idMap.get(entry.id) as string,
      projectId: project.id,
      visual,
      // Imported symbols arrive live, never tombstoned.
      deletedAt: undefined,
      ancestry: entry.ancestry?.map(mapComponent),
      derivedFrom: entry.derivedFrom?.map((id) => idMap.get(id) ?? id),
      tags: Array.isArray(entry.tags) ? entry.tags : [],
      revision: typeof entry.revision === 'number' ? entry.revision : 1,
      createdAt: entry.createdAt ?? now,
      updatedAt: now,
    }
  })

  // Sample tokens point at entries too, so they are remapped in the same pass.
  const mapToken = (token: SampleToken): SampleToken => {
    if (token.kind === 'entry') return { ...token, entryId: idMap.get(token.entryId) ?? token.entryId }
    if (token.kind === 'ambiguous') {
      return { ...token, entryIds: token.entryIds.map((id) => idMap.get(id) ?? id) }
    }
    return token
  }

  const samples: Sample[] = incomingSamples
    .filter((sample) => sample && Array.isArray(sample.tokens))
    .map((sample) => ({
      ...sample,
      id: newId('smp'),
      projectId: project.id,
      number: typeof sample.number === 'number' ? sample.number : 1,
      tokens: sample.tokens.map(mapToken),
      deletedAt: undefined,
      createdAt: sample.createdAt ?? now,
      updatedAt: now,
    }))

  // Rules link to entries, so their id lists are remapped in the same pass.
  const incomingRules: Rule[] = Array.isArray(raw.rules) ? (raw.rules as Rule[]) : []
  const rules: Rule[] = incomingRules
    .filter((rule) => rule && typeof rule.title === 'string')
    .map((rule) => ({
      ...rule,
      id: newId('rul'),
      projectId: project.id,
      examples: Array.isArray(rule.examples) ? rule.examples : [],
      entryIds: Array.isArray(rule.entryIds)
        ? rule.entryIds.map((id) => idMap.get(id) ?? id)
        : [],
      applied: false,
      createdAt: rule.createdAt ?? now,
      updatedAt: now,
    }))

  return { project, entries, samples, rules, assets }
}

export function downloadBundle(bundle: ProjectBundle | StudioBackup, filename: string): void {
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

export function bundleFilename(project: Project): string {
  const slug =
    project.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'project'
  return `${slug}.conlang.json`
}

// ---------- every project in one file (the public copy's "Save all projects") ----------

export const BACKUP_KIND = 'conlang-studio-backup'

/** Every language in one file: each one is an ordinary project bundle, checked the same way on the way back in. */
export interface StudioBackup {
  formatVersion: number
  kind: typeof BACKUP_KIND
  exportedAt: string
  projects: ProjectBundle[]
}

export function isStudioBackup(value: unknown): boolean {
  return isRecord(value) && value.kind === BACKUP_KIND
}

export function buildBackup(projects: ProjectBundle[]): StudioBackup {
  return { formatVersion: FORMAT_VERSION, kind: BACKUP_KIND, exportedAt: new Date().toISOString(), projects }
}

/** Reads every language in the file and checks all of them (shape, pictures, checksums) before anything is written. */
export async function readBackup(raw: unknown): Promise<ImportedBundle[]> {
  if (!isRecord(raw) || raw.kind !== BACKUP_KIND) fail('That file is not a ConLang Studio file.')
  if (raw.formatVersion !== FORMAT_VERSION) {
    fail(`This file is format ${String(raw.formatVersion)}; this studio reads format ${FORMAT_VERSION}.`)
  }
  if (!Array.isArray(raw.projects) || raw.projects.length === 0) fail('That file holds no languages.')
  const read: ImportedBundle[] = []
  for (const item of raw.projects) read.push(await readBundle(item))
  return read
}

/** all-languages-2026-12-03.conlang.json, by the local date. */
export function backupFilename(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `all-languages-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.conlang.json`
}
