import { useEffect, useRef, useSyncExternalStore } from 'react'

/**
 * The public build asks in the app's own dialog instead of the browser's confirm() box. The self-hosted build keeps
 * confirm(): confirmThen() calls it when __PUBLIC__ is false.
 */
export interface Ask {
  title: string
  text: string
  /** The yes button's words. */
  confirm: string
  cancel?: string
  /** A yes that removes something: the button is red. */
  danger?: boolean
}

interface Pending extends Ask {
  resolve: (ok: boolean) => void
}

let pending: Pending | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Shows the question and resolves true for the yes button; false for Cancel, Escape or a tap outside. */
export function askConfirm(ask: Ask): Promise<boolean> {
  return new Promise((resolve) => {
    // A newer question replaces one still open: the older one counts as a no.
    pending?.resolve(false)
    pending = { ...ask, resolve }
    emit()
  })
}

function answer(ok: boolean): void {
  const current = pending
  pending = null
  emit()
  current?.resolve(ok)
}

/**
 * `question` is the exact sentence the self-hosted build passes to confirm(). In the public build it becomes the dialog's text
 * unless `ask.text` says otherwise. `run` happens only on a yes.
 */
export function confirmThen(question: string, ask: Omit<Ask, 'text'> & { text?: string }, run: () => void): void {
  if (!__PUBLIC__) {
    if (window.confirm(question)) run()
    return
  }
  void askConfirm({ ...ask, text: ask.text ?? question }).then((ok) => {
    if (ok) run()
  })
}

/** Renders the open question, if any. Mounted once, in the public copy only (App.tsx). */
export function ConfirmHost() {
  const ask = useSyncExternalStore(subscribe, () => pending)
  const yes = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!ask) return
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null
    yes.current?.focus()
    // The question is on top: keys go to it alone (the drawing editor's Escape and Ctrl+Z wait). Enter and Space
    // still press the focused button, since only the event's travel is stopped, not its default.
    const onKey = (event: KeyboardEvent) => {
      event.stopPropagation()
      if (event.key === 'Escape') {
        event.preventDefault()
        answer(false)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      before?.focus()
    }
  }, [ask])

  if (!ask) return null
  return (
    <div className="modal-scrim confirm-scrim" onPointerDown={() => answer(false)}>
      <div
        className="modal modal-narrow"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-text"
        data-testid="confirm"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id="confirm-title">{ask.title}</h2>
        </div>
        <p className="modal-note confirm-text" id="confirm-text">
          {ask.text}
        </p>
        <div className="modal-actions">
          <button className="btn ghost" onClick={() => answer(false)} data-testid="confirm-cancel">
            {ask.cancel ?? 'Cancel'}
          </button>
          <button
            ref={yes}
            className={`btn ${ask.danger ? 'danger' : 'primary'}`}
            onClick={() => answer(true)}
            data-testid="confirm-ok"
          >
            {ask.confirm}
          </button>
        </div>
      </div>
    </div>
  )
}
