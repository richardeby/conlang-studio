import { useEffect } from 'react'
import { Download, Trash, Upload } from '../components/icons'
import { useStore } from '../state/store'
import { askConfirm } from './confirm'

export const HOME_URL = 'https://thecodingrecruiter.com'

/**
 * The public copy's About panel (TopBar → About): where the work is kept and how to save it, what the app is,
 * privacy, Delete my data, and the licences. Built from the app's own modal, button and text styles.
 */
export function AboutModal({ onClose, onOpenFile }: { onClose: () => void; onOpenFile: () => void }) {
  const { projects, busy, actions } = useStore()

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const deleteEverything = async () => {
    const ok = await askConfirm({
      title: 'Delete my data',
      text:
        'This removes every language, symbol, picture and setting this app keeps in this browser on this device. ' +
        'Files you saved are not touched.\n\nThis can’t be undone.',
      confirm: 'Delete everything',
      danger: true,
    })
    if (ok) await actions.deleteAllData()
  }

  return (
    <div className="modal-scrim" onPointerDown={onClose}>
      <div
        className="modal modal-about"
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-title"
        data-testid="about-modal"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <span className="brand-mark" aria-hidden="true">
            ◈
          </span>
          <h2 id="about-title">ConLang Studio</h2>
        </div>

        <div className="about-body">
          <section className="about-sec about-keep" aria-label="Your work">
            <p className="about-lead">Your work stays in this browser. Save a file to keep it.</p>
            <p>
              Save to file keeps the open language. Save all projects keeps every language in one file. Open file
              brings either one back.
            </p>
            <div className="about-actions">
              <button
                className="btn primary"
                disabled={busy || projects.length === 0}
                onClick={() => void actions.saveAllProjects()}
                data-testid="save-all"
              >
                <Download size={15} /> <span>Save all projects</span>
              </button>
              <button className="btn ghost" disabled={busy} onClick={onOpenFile} data-testid="about-open">
                <Upload size={15} /> <span>Open file</span>
              </button>
            </div>
          </section>

          <section className="about-sec">
            <h3>About</h3>
            <p>
              A free workshop for invented languages and undeciphered scripts: draw symbols, build words from your
              letters, write with your own keys and export a font. Part of{' '}
              <a href={HOME_URL} target="_blank" rel="noopener noreferrer" data-testid="home-link">
                thecodingrecruiter.com
              </a>
              .
            </p>
          </section>

          <section className="about-sec">
            <h3>Privacy</h3>
            <p>
              Nothing you make leaves this browser. There are no accounts and no tracking. Your languages are kept on
              this device, in this browser only, and the files you save go where you put them.
            </p>
          </section>

          <section className="about-sec">
            <h3>Delete my data</h3>
            <p>Removes every language, picture and setting this app keeps in this browser. Files you saved are not touched.</p>
            <div className="about-actions">
              <button className="btn danger" disabled={busy} onClick={() => void deleteEverything()} data-testid="delete-data">
                <Trash size={14} /> <span>Delete my data</span>
              </button>
            </div>
          </section>

          <section className="about-sec about-licences">
            <h3>Licences</h3>
            <p>
              Fonts are written with opentype.js (MIT License, © 2020 Frederik De Bleser), which includes tiny-inflate
              (MIT License, © 2015-present Devon Govett). The screens use React (MIT License, © Facebook, Inc. and its
              affiliates).{' '}
              <a href="licenses.txt" target="_blank" rel="noopener" data-testid="licences-link">
                Full licence texts
              </a>
            </p>
          </section>
        </div>

        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
