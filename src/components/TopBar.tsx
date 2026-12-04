import { lazy, Suspense, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, FontType, Info, Upload } from './icons'
import { SyncChip } from './SyncChip'
import { UpdateChip } from './UpdateChip'
import { useStore } from '../state/store'
import { AboutModal } from '../public/AboutModal'
import { HelpButton } from '../public/HelpModal'

// The font writer (opentype.js) is a quarter of the app's size, so it loads when Font is first
// opened, not on every launch. The service worker precaches it like the rest, so it works offline.
const FontExportModal = lazy(() => import('./FontExportModal').then((module) => ({ default: module.FontExportModal })))

function FontLoading() {
  return (
    <div className="modal-scrim">
      <div className="modal modal-font" role="dialog" aria-modal="true" aria-label="Export font">
        <div className="modal-head">
          <h2>Export font</h2>
        </div>
        <p className="modal-note">Loading…</p>
        <div className="modal-actions" />
      </div>
    </div>
  )
}

export function TopBar() {
  const { project, entries, busy, actions } = useStore()
  const fileInput = useRef<HTMLInputElement>(null)
  const [fontOpen, setFontOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          ◈
        </span>
        <span className="brand-name">ConLang Studio</span>
      </div>

      {project ? (
        <div className="top-project">
          <span className="top-project-name">{project.name}</span>
          <span className={`kind-chip kind-${project.kind}`}>
            {project.kind === 'documented' ? 'Documented' : 'Invented'}
          </span>
        </div>
      ) : (
        <div className="top-project">
          <span className="top-project-name muted">No project open</span>
        </div>
      )}

      <div className="spacer" />

      {busy ? <span className="busy">Working…</span> : null}

      {/* The public copy has no laptop: no new builds to offer and nothing to sync. */}
      {__PUBLIC__ ? null : <UpdateChip />}

      {__PUBLIC__ ? null : <SyncChip />}

      <button
        className="tb-btn"
        onClick={() => void actions.exportProject()}
        disabled={!project || busy}
        title={__PUBLIC__ ? 'Save this language to a file on your device' : 'Export this project as a portable bundle'}
        data-testid="save-file"
      >
        <Download size={15} />
        <span>{__PUBLIC__ ? 'Save to file' : 'Export'}</span>
      </button>

      <button
        className="tb-btn"
        onClick={() => setFontOpen(true)}
        disabled={!project || busy}
        title="Export this project as a font (.otf)"
        aria-label="Export font"
        data-testid="export-font"
      >
        <FontType size={15} />
        <span>Font</span>
      </button>

      <button
        className="tb-btn"
        onClick={() => fileInput.current?.click()}
        disabled={busy}
        title={
          __PUBLIC__
            ? 'Open a file saved from ConLang Studio: one language, or all of them'
            : 'Import a project bundle, or a Glyph Pad backup into this project'
        }
        data-testid="open-file"
      >
        <Upload size={15} />
        <span>{__PUBLIC__ ? 'Open file' : 'Import'}</span>
      </button>

      {/* Help keeps its own open state and panel (src/public/HelpModal.tsx), and shows only in a build with Help on
          (__PUBLIC_HELP__: npm run build:public:help, the build that goes live; npm run build:public hides it). Help
          and About sit in one branch, so the self-hosted build carries neither. */}
      {__PUBLIC__ ? (
        <>
          {__PUBLIC_HELP__ ? <HelpButton /> : null}
          <button
            className="tb-btn"
            onClick={() => setAboutOpen(true)}
            title="About, privacy and your data"
            aria-label="About, privacy and your data"
            data-testid="about"
          >
            <Info size={15} />
            <span>About</span>
          </button>
        </>
      ) : null}

      <input
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void actions.importProject(file)
        }}
      />

      <span className="sr-only" data-testid="entry-count">
        {entries.length}
      </span>

      {/* On document.body: the top bar's own stacking layer would sit under the panels. */}
      {fontOpen && project
        ? createPortal(
            <Suspense fallback={<FontLoading />}>
              <FontExportModal project={project} onClose={() => setFontOpen(false)} />
            </Suspense>,
            document.body,
          )
        : null}

      {__PUBLIC__ && aboutOpen
        ? createPortal(
            <AboutModal
              onClose={() => setAboutOpen(false)}
              onOpenFile={() => {
                setAboutOpen(false)
                fileInput.current?.click()
              }}
            />,
            document.body,
          )
        : null}
    </header>
  )
}
