let asked = false

/**
 * The public copy asks the browser to keep this site's storage only once a language exists (made, opened or
 * already there), never on a first visit: some browsers show a prompt for it, and an empty visit has nothing to
 * keep. The self-hosted build asks at start (store.tsx).
 */
export function keepStorage(): void {
  if (asked) return
  asked = true
  try {
    void navigator.storage
      ?.persisted?.()
      .then((already) => (already ? undefined : navigator.storage.persist()))
      .catch(() => undefined)
  } catch {
    /* not supported, or blocked */
  }
}
