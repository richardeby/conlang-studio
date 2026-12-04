import { useEffect, useState } from 'react'
import { applyUpdate, checkWorker, newerBuild } from '../sync/update'

const CHECK_EVERY_MS = 10 * 60 * 1000

/**
 * Appears in the top bar when the laptop has a newer build than the one running.
 * It never reloads on its own: a drawing in progress is only ever lost by a tap you chose.
 */
export function UpdateChip() {
  const [ready, setReady] = useState(false)
  const [working, setWorking] = useState(false)

  useEffect(() => {
    if (!import.meta.env.PROD) return
    let cancelled = false
    const check = async () => {
      if (document.visibilityState !== 'visible') return
      checkWorker()
      const newer = await newerBuild()
      if (!cancelled) setReady(Boolean(newer))
    }
    const first = window.setTimeout(() => void check(), 2500)
    const every = window.setInterval(() => void check(), CHECK_EVERY_MS)
    const onVisible = () => void check()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onVisible)
    return () => {
      cancelled = true
      window.clearTimeout(first)
      window.clearInterval(every)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onVisible)
    }
  }, [])

  if (!ready) return null
  return (
    <button
      className="update-chip"
      data-testid="update-chip"
      disabled={working}
      title="A new version of ConLang Studio is on the laptop. Tap to switch to it."
      onClick={() => {
        setWorking(true)
        void applyUpdate()
      }}
    >
      <span className="update-dot" aria-hidden="true" />
      <span>{working ? 'Updating…' : 'Update'}</span>
    </button>
  )
}
