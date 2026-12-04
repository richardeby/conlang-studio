import { useRef, useState } from 'react'
import { assetUrlSync, ensureUrls, storeImage } from './data/assets'
import { CanvasScreen } from './components/CanvasScreen'
import { Composer } from './components/Composer'
import { GlyphEditor, type DrawingResult } from './components/GlyphEditor'
import { GlyphPadImportModal } from './components/GlyphPadImportModal'
import { FrameModal } from './components/FrameModal'
import { GrammarScreen } from './components/GrammarScreen'
import { Inspector } from './components/Inspector'
import { NewProjectModal } from './components/NewProjectModal'
import { ReferenceScreen } from './components/ReferenceScreen'
import { RuleModal } from './components/RuleModal'
import { Rail } from './components/Rail'
import { SamplesPanel } from './components/SamplesPanel'
import { SymbolGrid } from './components/SymbolGrid'
import { TopBar } from './components/TopBar'
import { WordMaker, type MakerMode } from './components/WordMaker'
import { entryLabel, sectionNoun } from './domain/dictionary'
import { StoreProvider, useStore } from './state/store'
import type { Entry, Rule, Visual } from './data/types'
import { readVector } from './glyph/vector'
import { ConfirmHost } from './public/confirm'
import { checkPicture, RASTER_ACCEPT } from './public/raster'

type Modal =
  /** A new drawing, or (with entryId) the drawing of an existing symbol. */
  | { kind: 'draw'; entryId?: string }
  | { kind: 'frame'; file: File }
  | { kind: 'newProject' }
  | { kind: 'compose' }
  /** A new word or phrase for the Dictionary: pick its parts, then shape them. */
  | { kind: 'word'; mode: MakerMode }
  | { kind: 'rule'; rule?: Rule }
  | null

function Shell() {
  const { ready, selectedId, entries, toast, view, section, glyphPadReview, actions } = useStore()
  const [modal, setModal] = useState<Modal>(null)
  const [showSamples, setShowSamples] = useState(false)
  const imageInput = useRef<HTMLInputElement>(null)

  const pickImage = () => imageInput.current?.click()

  const saveImage = async (blob: Blob) => {
    try {
      const asset = await storeImage(blob)
      await actions.addEntry({ kind: 'image', assetId: asset.hash })
      setModal(null)
    } catch (error) {
      actions.notify((error as Error).message, 'error')
    }
  }

  const saveDrawing = async ({ blob, vector, added }: DrawingResult, targetId?: string) => {
    try {
      const asset = await storeImage(blob)
      const visual: Visual = { kind: 'stroke', assetId: asset.hash, vector }
      const target = targetId ? entries.find((entry) => entry.id === targetId) : undefined
      if (target) {
        await ensureUrls([asset.hash])
        // Letters brought in with Add letters join its history ("ED" is made from E and D).
        actions.updateEntry(target.id, {
          visual,
          ...(added.length ? { derivedFrom: [...(target.derivedFrom ?? []), ...added] } : {}),
        })
        actions.notify(`Saved ${entryLabel(target)}`)
      } else {
        const made = await actions.addEntry(visual, added.length ? { derivedFrom: added } : undefined)
        // The symbol being edited was deleted meanwhile (on another device): keep the work as a new one.
        if (made && targetId) actions.notify('That symbol was deleted on another device, so this was saved as a new symbol.')
      }
      setModal(null)
    } catch (error) {
      actions.notify((error as Error).message, 'error')
    }
  }

  const drawTarget: Entry | undefined =
    modal?.kind === 'draw' && modal.entryId ? entries.find((entry) => entry.id === modal.entryId) : undefined
  // A drawing reopens its curves; any other picture (an old drawing or an imported image) is traced over.
  const drawVisual =
    drawTarget?.visual.kind === 'stroke' || drawTarget?.visual.kind === 'image' ? drawTarget.visual : undefined
  const drawInitial =
    drawVisual?.kind === 'stroke' && drawVisual.vector ? readVector(drawVisual.vector) ?? undefined : undefined

  if (!ready) {
    return (
      <div className="boot">
        <span className="brand-mark">◈</span>
        <span>Opening studio…</span>
      </div>
    )
  }

  return (
    <div className="app">
      <TopBar />

      <div
        className={`workspace${selectedId && view === 'library' ? ' has-selection' : ''}${
          view === 'reference' || view === 'grammar' ? ' no-insp' : ''
        }`}
        data-testid="workspace"
      >
        <Rail onCreate={() => setModal({ kind: 'newProject' })} onImportImage={pickImage} />

        {view === 'canvas' ? (
          <CanvasScreen onOpenSamples={() => setShowSamples(true)} />
        ) : view === 'reference' ? (
          <ReferenceScreen />
        ) : view === 'grammar' ? (
          <GrammarScreen
            onNew={() => setModal({ kind: 'rule' })}
            onEdit={(rule) => setModal({ kind: 'rule', rule })}
          />
        ) : (
          <SymbolGrid
            onDraw={() => setModal({ kind: 'draw' })}
            onImportImage={pickImage}
            onCompose={() => setModal({ kind: 'compose' })}
            onNewWord={() => setModal({ kind: 'word', mode: 'word' })}
            onNewPhrase={() => setModal({ kind: 'word', mode: 'phrase' })}
          />
        )}

        {view === 'canvas' ? (
          <SamplesPanel open={showSamples} onClose={() => setShowSamples(false)} />
        ) : view === 'reference' || view === 'grammar' ? null : (
          <Inspector
            onClose={() => actions.selectEntry(null)}
            onEditDrawing={(entryId) => setModal({ kind: 'draw', entryId })}
          />
        )}
      </div>

      <input
        ref={imageInput}
        type="file"
        accept={__PUBLIC__ ? RASTER_ACCEPT : 'image/*'}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          // The public copy takes raster pictures only (an SVG never reaches the screen or the database).
          if (__PUBLIC__ && file) {
            void checkPicture(file).then((problem) =>
              problem ? actions.notify(problem, 'error') : setModal({ kind: 'frame', file }),
            )
            return
          }
          if (file) setModal({ kind: 'frame', file })
        }}
      />

      {modal?.kind === 'draw' ? (
        <GlyphEditor
          key={modal.entryId ?? 'new'}
          // A new drawing goes in the open Library tab: "Draw a number" on Numbers.
          title={
            drawTarget
              ? drawInitial
                ? 'Edit drawing'
                : 'Redraw'
              : `Draw a ${view === 'library' && section !== 'dictionary' ? sectionNoun(section) : 'symbol'}`
          }
          subtitle={
            drawTarget
              ? `${entryLabel(drawTarget)}${(drawTarget.dictionary ? drawTarget.meaning : drawTarget.name) ? ` · ${drawTarget.dictionary ? drawTarget.meaning : drawTarget.name}` : ''}`
              : undefined
          }
          initial={drawInitial}
          trace={drawVisual && !drawInitial ? assetUrlSync(drawVisual.assetId) : undefined}
          onClose={() => setModal(null)}
          onSave={(result) => saveDrawing(result, modal.entryId)}
        />
      ) : null}

      {modal?.kind === 'frame' ? (
        <FrameModal
          file={modal.file}
          onClose={() => setModal(null)}
          onSave={saveImage}
        />
      ) : null}

      {modal?.kind === 'newProject' ? <NewProjectModal onClose={() => setModal(null)} /> : null}

      {modal?.kind === 'compose' ? <Composer onClose={() => setModal(null)} /> : null}

      {modal?.kind === 'word' ? <WordMaker mode={modal.mode} onClose={() => setModal(null)} /> : null}

      {modal?.kind === 'rule' ? <RuleModal rule={modal.rule} onClose={() => setModal(null)} /> : null}

      {!__PUBLIC__ && glyphPadReview ? <GlyphPadImportModal review={glyphPadReview} /> : null}

      {/* The public copy's own yes/no dialog, in place of the browser's confirm(). */}
      {__PUBLIC__ ? <ConfirmHost /> : null}

      {toast ? (
        <div className={`toast ${toast.tone}`} role="status" onClick={actions.dismissToast}>
          {toast.text}
        </div>
      ) : null}
    </div>
  )
}

export default function App() {
  return (
    <StoreProvider>
      <Shell />
    </StoreProvider>
  )
}
