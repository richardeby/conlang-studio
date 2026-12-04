import { getAll, getAllByProject, get, putTracked, remove } from './db'
import type { Asset, Entry, Project, Rule, Sample } from './types'

/**
 * Every write here is a local edit, so it goes through putTracked and the laptop hears about it.
 * Deletions are tombstones (deletedAt), never removals: a removal cannot travel to another
 * device, and samples and ancestry may still need to resolve a removed record.
 */

export function nowIso(): string {
  return new Date().toISOString()
}

// ---------- projects ----------

export async function listProjects(): Promise<Project[]> {
  return getAll<Project>('projects')
}

export async function getProject(id: string): Promise<Project | undefined> {
  return get<Project>('projects', id)
}

export async function saveProject(project: Project): Promise<void> {
  await putTracked<Project>('projects', [project])
}

/** Marks the project and everything in it deleted. Assets are swept separately. */
export async function deleteProjectCascade(projectId: string): Promise<void> {
  const now = nowIso()
  const mark = <T extends { deletedAt?: string; updatedAt: string }>(items: T[]): T[] =>
    items.filter((item) => !item.deletedAt).map((item) => ({ ...item, deletedAt: now, updatedAt: now }))
  await putTracked<Entry>('entries', mark(await getAllByProject<Entry>('entries', projectId)))
  await putTracked<Sample>('samples', mark(await getAllByProject<Sample>('samples', projectId)))
  await putTracked<Rule>('rules', mark(await getAllByProject<Rule>('rules', projectId)))
  const project = await get<Project>('projects', projectId)
  if (project && !project.deletedAt) {
    await putTracked<Project>('projects', [{ ...project, deletedAt: now, updatedAt: now }])
  }
}

// ---------- entries ----------

export async function listEntries(projectId: string): Promise<Entry[]> {
  const all = await getAllByProject<Entry>('entries', projectId)
  return all.filter((entry) => !entry.deletedAt)
}

export async function listAllEntries(): Promise<Entry[]> {
  return getAll<Entry>('entries')
}

export async function getEntry(id: string): Promise<Entry | undefined> {
  return get<Entry>('entries', id)
}

export async function saveEntry(entry: Entry): Promise<void> {
  await putTracked<Entry>('entries', [entry])
}

export async function saveManyEntries(entries: Entry[]): Promise<void> {
  await putTracked<Entry>('entries', entries)
}

/** Tombstone: the record stays so samples and ancestry can still resolve it. */
export async function tombstoneEntry(entry: Entry): Promise<void> {
  const now = nowIso()
  await putTracked<Entry>('entries', [{ ...entry, deletedAt: now, updatedAt: now }])
}

// ---------- samples & rules ----------

export async function listSamples(projectId: string): Promise<Sample[]> {
  const all = await getAllByProject<Sample>('samples', projectId)
  return all.filter((sample) => !sample.deletedAt)
}

export async function getSample(id: string): Promise<Sample | undefined> {
  return get<Sample>('samples', id)
}

export async function saveSample(sample: Sample): Promise<void> {
  await putTracked<Sample>('samples', [sample])
}

/** A tombstone, so the delete reaches the other device. */
export async function deleteSampleRecord(id: string): Promise<void> {
  const sample = await get<Sample>('samples', id)
  if (!sample || sample.deletedAt) return
  const now = nowIso()
  await putTracked<Sample>('samples', [{ ...sample, deletedAt: now, updatedAt: now }])
}

export async function listRules(projectId: string): Promise<Rule[]> {
  const all = await getAllByProject<Rule>('rules', projectId)
  return all.filter((rule) => !rule.deletedAt)
}

export async function saveManySamples(samples: Sample[]): Promise<void> {
  await putTracked<Sample>('samples', samples)
}

export async function saveManyRules(rules: Rule[]): Promise<void> {
  await putTracked<Rule>('rules', rules)
}

export async function saveRule(rule: Rule): Promise<void> {
  await putTracked<Rule>('rules', [rule])
}

/** A tombstone, so the delete reaches the other device. */
export async function deleteRuleRecord(id: string): Promise<void> {
  const rule = await get<Rule>('rules', id)
  if (!rule || rule.deletedAt) return
  const now = nowIso()
  await putTracked<Rule>('rules', [{ ...rule, deletedAt: now, updatedAt: now }])
}

// ---------- assets ----------

export async function listAllAssets(): Promise<Asset[]> {
  return getAll<Asset>('assets')
}

export async function saveAssets(assets: Asset[]): Promise<void> {
  await putTracked<Asset>('assets', assets)
}

/**
 * Removes assets no record points at, on this device only (the laptop keeps its copy).
 * Tombstoned entries still count as references: a sample may point at a removed symbol.
 */
export async function sweepUnreferencedAssets(): Promise<number> {
  const entries = await getAll<Entry>('entries')
  const referenced = new Set<string>()
  for (const entry of entries) {
    const visual = entry.visual
    if (visual.kind === 'image' || visual.kind === 'stroke') referenced.add(visual.assetId)
  }
  const assets = await getAll<Asset>('assets')
  const dead = assets.filter((asset) => !referenced.has(asset.hash))
  for (const asset of dead) await remove('assets', asset.hash)
  return dead.length
}
