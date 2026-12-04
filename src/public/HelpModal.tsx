import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Help } from '../components/icons'
import { HELP, type HelpEntry } from './helpText'

/**
 * The public copy's Help button (top bar, beside About) and its panel. Only the public build renders it (TopBar), so
 * the self-hosted build drops all of it. The panel is built like About: the same modal, sections and type, with the words in
 * ./helpText.ts.
 */
export function HelpButton() {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)

  const close = () => {
    setOpen(false)
    // Back to the button, so the keyboard carries on where it was.
    button.current?.focus({ preventScroll: true })
  }

  return (
    <>
      <button
        ref={button}
        className="tb-btn"
        onClick={() => setOpen(true)}
        title={HELP.button.title}
        aria-label={HELP.button.label}
        aria-haspopup="dialog"
        data-testid="help"
      >
        <Help size={15} />
        <span>{HELP.button.label}</span>
      </button>

      {/* On document.body, as About: the top bar's own stacking layer would sit under the panels. */}
      {open ? createPortal(<HelpModal onClose={close} />, document.body) : null}
    </>
  )
}

function Entries({ items, className }: { items: HelpEntry[]; className: string }) {
  return (
    <dl className={className}>
      {items.map((item) => (
        <div key={item.title} className="help-item">
          <dt>{item.title}</dt>
          <dd>{item.text}</dd>
        </div>
      ))}
    </dl>
  )
}

function HelpModal({ onClose }: { onClose: () => void }) {
  const body = useRef<HTMLDivElement>(null)
  // The top bar re-renders with the store; the latest close is read when a key comes, so focus is set only once.
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  /**
   * A tap outside the panel closes it once the tap is complete (down and up on the dimmed page). Closing on the
   * press itself, as the app's other panels do, lets the tap's click land on whatever was underneath: on a touch
   * screen that pressed the button there too. A press inside the panel that ends outside it (selecting text) doesn't
   * close it.
   */
  const pressedOutside = useRef(false)

  useEffect(() => {
    // The words take the keyboard at once: arrows and Page Down scroll them, Escape closes.
    body.current?.focus({ preventScroll: true })
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div
      className="modal-scrim"
      data-testid="help-scrim"
      onPointerDown={(event) => {
        pressedOutside.current = event.target === event.currentTarget
      }}
      onClick={(event) => {
        if (pressedOutside.current && event.target === event.currentTarget) onClose()
        pressedOutside.current = false
      }}
    >
      <div
        className="modal modal-about modal-help"
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-title"
        data-testid="help-modal"
      >
        <div className="modal-head">
          <span className="brand-mark" aria-hidden="true">
            ◈
          </span>
          <h2 id="help-title">{HELP.title}</h2>
        </div>

        <div className="about-body help-body" ref={body} tabIndex={-1} data-testid="help-body">
          <section className="about-sec" aria-labelledby="help-start">
            <h3 id="help-start">{HELP.start.title}</h3>
            <ol className="help-steps">
              {HELP.start.steps.map((step, index) => (
                <li key={step.title}>
                  <span className="help-step-n" aria-hidden="true">
                    {index + 1}
                  </span>
                  <div className="help-step">
                    <span className="help-term">{step.title}</span>
                    <p>{step.text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <section className="about-sec" aria-labelledby="help-areas">
            <h3 id="help-areas">{HELP.areas.title}</h3>
            <dl className="help-list">
              {HELP.areas.items.map((area) => (
                <div key={area.title} className="help-item">
                  <dt>{area.title}</dt>
                  <dd>
                    {area.text}
                    {area.tools ? <Entries items={area.tools} className="help-list help-tools" /> : null}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="about-sec" aria-labelledby="help-trouble">
            <h3 id="help-trouble">{HELP.trouble.title}</h3>
            <Entries items={HELP.trouble.items} className="help-list" />
          </section>
        </div>

        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose} data-testid="help-close">
            {HELP.close}
          </button>
        </div>
      </div>
    </div>
  )
}
