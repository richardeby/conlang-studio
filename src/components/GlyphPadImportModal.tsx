import { useEffect, useRef, useState } from 'react'
import { assetUrlSync } from '../data/assets'
import { renderGlyph } from '../glyph/engine/renderer.mjs'
import type { VectorGlyph } from '../glyph/types'
import { toEngineGlyph } from '../glyph/vector'
import { useStore, type GlyphPadReview } from '../state/store'
import { Close } from './icons'

/** Curves drawn into a small canvas, in a chosen colour. */
function CurvesThumb({ vector, colour, className }: { vector: VectorGlyph; colour?: string; className: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    canvas.width = 128
    canvas.height = 128
    try {
      renderGlyph(canvas, { ...toEngineGlyph(vector), ...(colour ? { colour } : {}) })
    } catch {
      /* a thumbnail is never worth an error */
    }
  }, [vector, colour])
  return <canvas ref={ref} className={className} aria-hidden="true" />
}

const pad = (n: number) => String(n).padStart(3, '0')
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

function buttonLabel(attach: number, update: number, add: number): string {
  const parts = [
    attach ? (update || add ? `Add curves to ${attach}` : `Add curves to ${plural(attach, 'symbol')}`) : '',
    update ? (attach || add ? `update ${update}` : `Update ${plural(update, 'symbol')}`) : '',
    add ? (attach || update ? `add ${add} new` : `Add ${plural(add, 'new symbol')}`) : '',
  ].filter(Boolean)
  if (!parts.length) return 'Nothing ticked'
  const text = parts.join(' · ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * What a Glyph Pad backup will do, before it does anything: which picture symbols get their
 * curves (the Glyph Pad drawing shown in purple over the picture), and which drawings are new.
 */
export function GlyphPadImportModal({ review }: { review: GlyphPadReview }) {
  const { busy, actions } = useStore()
  const [attach, setAttach] = useState<Set<string>>(
    () => new Set(review.matches.filter((match) => match.mode !== 'update').map((match) => match.entryId)),
  )
  // A backup with nothing to match is a plain import: everything starts ticked. When it also
  // matches pictures, extra drawings start unticked, so nothing is added by accident.
  const [add, setAdd] = useState<Set<string>>(
    () => new Set(review.addByDefault ? review.fresh.map((glyph) => glyph.key) : []),
  )
  const updates = review.matches.filter((match) => match.mode === 'update' && attach.has(match.entryId)).length

  const toggle = <T,>(set: Set<T>, value: T, update: (next: Set<T>) => void) => {
    const next = new Set(set)
    if (next.has(value)) next.delete(value)
    else next.add(value)
    update(next)
  }

  return (
    <div className="modal-scrim">
      <div className="modal modal-gp" role="dialog" aria-modal="true" aria-label="Glyph Pad backup">
        <div className="modal-head">
          <h2>Glyph Pad backup</h2>
          <div className="spacer" />
          <button className="icon-btn" onClick={actions.cancelGlyphPadImport} title="Close without changing anything">
            <Close size={16} />
          </button>
        </div>

        <div className="gp-body">
          {review.matches.length ? (
            <section className="gp-section" aria-label="Symbols that can get their curves">
              <h3>
                {review.matches.every((match) => match.mode === 'better')
                  ? 'Better curves for these symbols'
                  : review.matches.every((match) => match.mode === 'update')
                    ? 'Changed in Glyph Pad'
                    : 'Give these symbols their curves'}
              </h3>
              <p className="gp-note">
                Each keeps its number, name and keys. Purple is the Glyph Pad drawing, laid over your picture.
                {review.matches.some((match) => match.mode === 'update')
                  ? " Ticking a changed one replaces its picture with Glyph Pad's version."
                  : ' Pictures stay as they are.'}
              </p>
              {review.matches.map((match) => (
                <label key={match.entryId} className="gp-row" data-testid="gp-match">
                  <input
                    type="checkbox"
                    checked={attach.has(match.entryId)}
                    onChange={() => toggle(attach, match.entryId, setAttach)}
                  />
                  <span className="gp-thumb">
                    {assetUrlSync(match.assetId) ? (
                      <img className="gp-picture" src={assetUrlSync(match.assetId)} alt="" draggable={false} />
                    ) : null}
                    <CurvesThumb vector={match.vector} colour="#9b87ff" className="gp-curves" />
                  </span>
                  <span className="gp-text">
                    <strong>
                      #{pad(match.glyphNumber)}
                      {match.name ? ` · ${match.name}` : ''}
                    </strong>
                    <small className={match.mode === 'update' ? 'gp-check' : ''}>
                      {match.mode === 'update'
                        ? "Changed in Glyph Pad: tick to use that version"
                        : `${match.mode === 'better' ? 'Better fit than its curves now' : 'Same drawing'} · ${Math.round(match.score * 100)}%`}
                    </small>
                  </span>
                </label>
              ))}
            </section>
          ) : null}

          {review.fresh.length ? (
            <section className="gp-section" aria-label="New drawings">
              <h3>{review.matches.length ? `Not in ${review.projectName} yet` : `Add to ${review.projectName}`}</h3>
              <p className="gp-note">
                {review.matches.length
                  ? 'Tick any you want as new symbols.'
                  : 'Each becomes a new symbol with its curves.'}
              </p>
              {review.fresh.map((glyph) => (
                <label key={glyph.key} className="gp-row" data-testid="gp-new">
                  <input type="checkbox" checked={add.has(glyph.key)} onChange={() => toggle(add, glyph.key, setAdd)} />
                  <span className="gp-thumb">
                    <CurvesThumb vector={glyph.vector} className="gp-curves" />
                  </span>
                  <span className="gp-text">
                    <strong>{glyph.name ?? 'Untitled glyph'}</strong>
                    <small>New symbol</small>
                  </span>
                </label>
              ))}
            </section>
          ) : null}

          {review.leftOut.length ? <p className="gp-note gp-left">Left out: {review.leftOut.join(', ')}.</p> : null}
        </div>

        <div className="modal-actions">
          <button className="btn ghost" onClick={actions.cancelGlyphPadImport}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={busy || (!attach.size && !add.size)}
            onClick={() => void actions.applyGlyphPadImport({ attach: [...attach], add: [...add] })}
          >
            {buttonLabel(attach.size - updates, updates, add.size)}
          </button>
        </div>
      </div>
    </div>
  )
}
