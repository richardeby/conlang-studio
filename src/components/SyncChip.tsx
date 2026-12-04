import { useSyncExternalStore } from 'react'
import { getSyncStatus, subscribeSync, syncNow, type SyncStatus } from '../sync/engine'
import { useStore } from '../state/store'

function describe(status: SyncStatus): { label: string; tone: string; title: string } {
  const time = status.lastSyncedAt
    ? new Date(status.lastSyncedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : null
  const waiting = `${status.pending} waiting`
  switch (status.state) {
    case 'starting':
    case 'syncing':
      return { label: 'Syncing…', tone: 'busy', title: 'Talking to the laptop' }
    case 'synced':
      return {
        label: 'Synced',
        tone: 'ok',
        title: time ? `In step with the laptop (last sync ${time}). Tap to sync now.` : 'In step with the laptop',
      }
    case 'waiting':
      return {
        label: status.pending ? waiting : 'Offline',
        tone: 'wait',
        title: 'No connection. Changes are saved on this device and go to the laptop when it can be reached.',
      }
    case 'unreachable':
      return {
        label: status.pending ? waiting : 'Laptop unreachable',
        tone: 'bad',
        title: "Can't reach the laptop over Tailscale. Changes are safe on this device and sync later. Tap to retry.",
      }
    case 'problem':
      return { label: 'Sync problem', tone: 'bad', title: status.detail || 'The laptop refused a change.' }
    default:
      return { label: '', tone: 'off', title: '' }
  }
}

/** Top-bar status for the laptop sync. Tap to sync now. Hidden when sync is off (dev server). */
export function SyncChip() {
  const status = useSyncExternalStore(subscribeSync, getSyncStatus)
  const { actions } = useStore()
  if (status.state === 'off') return null
  const { label, tone, title } = describe(status)

  const onTap = async () => {
    await syncNow()
    const after = getSyncStatus()
    if (after.state === 'synced') actions.notify('Synced with the laptop')
    else if (after.state === 'problem') actions.notify(after.detail || 'Sync problem', 'error')
    else actions.notify("Can't reach the laptop. Changes are safe here and sync later.", 'error')
  }

  return (
    <button
      type="button"
      className={`sync-chip sync-${tone}`}
      title={title}
      aria-label={`Sync: ${label}. ${title}`}
      data-testid="sync-chip"
      data-state={status.state}
      data-pending={status.pending}
      data-last={status.lastSyncedAt ?? ''}
      onClick={() => void onTap()}
    >
      <span className="sync-dot" aria-hidden="true" />
      <span className="sync-label">{label}</span>
    </button>
  )
}
