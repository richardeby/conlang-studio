import { useMemo } from 'react'
import { sampleLabel } from '../domain/samples'
import { glyphCount, staleSampleCount } from '../domain/staleness'
import { useStore } from '../state/store'
import { confirmThen } from '../public/confirm'
import { Close, Plus, Trash } from './icons'

export function SamplesPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { samples, draft, entries, actions } = useStore()
  const byId = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries])

  return (
    <aside className={`inspector samples-panel${open ? ' open' : ''}`} aria-label="Samples">
      <div className="insp-head">
        <h2>Samples</h2>
        <div className="spacer" />
        <button className="mini-add" onClick={actions.startSample} title="New sample">
          <Plus size={15} />
        </button>
        <button className="insp-close" onClick={onClose} title="Close">
          <Close size={16} />
        </button>
      </div>

      <div className="insp-scroll">
        {samples.length === 0 ? (
          <p className="insp-empty">
            No saved samples yet. Write a line on the canvas and it saves itself.
          </p>
        ) : (
          <ul className="sample-list">
            {samples.map((sample) => {
              const stale = staleSampleCount(sample, byId)
              const glyphs = glyphCount(sample.tokens)
              return (
                <li
                  key={sample.id}
                  className={`sample-row${draft.id === sample.id ? ' on' : ''}`}
                  onClick={() => {
                    actions.openSample(sample.id)
                    onClose()
                  }}
                >
                  <span className="sample-num">#{String(sample.number).padStart(2, '0')}</span>
                  <span className="sample-body">
                    <span className="sample-label">{sampleLabel(sample)}</span>
                    <span className="sample-meta">
                      {glyphs} glyph{glyphs === 1 ? '' : 's'}
                    </span>
                  </span>
                  {stale > 0 ? (
                    <button
                      className="sample-review"
                      title={`${stale} changed since writing — mark reviewed`}
                      onClick={(event) => {
                        event.stopPropagation()
                        void actions.markSampleReviewed(sample.id)
                      }}
                    >
                      <span className="stale-dot" />
                      {stale}
                    </button>
                  ) : null}
                  <button
                    className="project-del"
                    title="Delete this sample"
                    onClick={(event) => {
                      event.stopPropagation()
                      confirmThen(
                        `Delete Sample #${String(sample.number).padStart(2, '0')}?`,
                        { title: 'Delete sample', confirm: 'Delete', danger: true },
                        () => void actions.deleteSample(sample.id),
                      )
                    }}
                  >
                    <Trash size={13} />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <div className="insp-foot">
        <button className="btn primary" onClick={actions.startSample}>
          New sample
        </button>
      </div>
    </aside>
  )
}
