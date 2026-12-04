/**
 * Synchronous safety net for edits that have not reached IndexedDB yet.
 * IndexedDB writes can be aborted when a tab closes mid-transaction; localStorage
 * cannot, so boot re-applies anything newer than what the database holds.
 */
export function readJournal<T>(key: string): Record<string, T> {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as Record<string, T>) : {}
  } catch {
    return {}
  }
}

export function writeJournal<T>(key: string, journal: Record<string, T>): void {
  try {
    if (Object.keys(journal).length === 0) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(journal))
  } catch {
    /* blocked or full: the IndexedDB write is still the source of truth */
  }
}

/** Keeps the journal entry only while it is still the newest version of the record. */
export function clearJournalEntry<T extends { updatedAt?: string }>(
  key: string,
  id: string,
  updatedAt: string | undefined,
): void {
  const journal = readJournal<T>(key)
  if (journal[id]?.updatedAt === updatedAt) {
    delete journal[id]
    writeJournal(key, journal)
  }
}
