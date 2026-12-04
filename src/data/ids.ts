/** Stable, opaque ids. Never derived from content, never reused after deletion. */
export function newId(prefix: string): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random()
          .toString(36)
          .slice(2)}`
  return `${prefix}_${raw.replace(/-/g, '').slice(0, 20)}`
}
