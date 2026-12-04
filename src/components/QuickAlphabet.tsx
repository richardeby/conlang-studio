import type { Entry } from '../data/types'
import { GlyphView } from './GlyphView'
import { Plus } from './icons'

/**
 * The rail's tiles: letters, then numbers, then punctuation, each in its own rows. Tapping one
 * writes it in the Canvas, or opens it in the Library.
 */
export function QuickAlphabet({
  groups,
  selectedId,
  onSelect,
  onImport,
}: {
  /** Letters first; the others show only once they have something. */
  groups: { id: string; label: string; entries: Entry[] }[]
  selectedId: string | null
  onSelect: (id: string) => void
  onImport: () => void
}) {
  const shown = groups.filter((group, index) => index === 0 || group.entries.length > 0)
  const total = groups.reduce((sum, group) => sum + group.entries.length, 0)
  return (
    <section className="palette" aria-label="Quick alphabet">
      <div className="palette-head">
        <h3>Quick Alphabet</h3>
        <span className="count">{total}</span>
      </div>

      <div className="palette-scroll">
        {shown.map((group, index) => (
          <div key={group.id} className="palette-group" data-group={group.id}>
            {index > 0 ? <h4 className="palette-sub">{group.label}</h4> : null}
            <div className="palette-grid">
              {group.entries.map((entry) => {
                const key = entry.keys?.[0] ?? ''
                return (
                  <button
                    key={entry.id}
                    className={`pal-tile${entry.id === selectedId ? ' on' : ''}`}
                    onClick={() => onSelect(entry.id)}
                    title={
                      entry.name || entry.meaning
                        ? `${entry.name ?? ''} ${entry.meaning ? `— ${entry.meaning}` : ''}`.trim()
                        : `Glyph #${String(entry.glyphNumber).padStart(3, '0')}`
                    }
                  >
                    <GlyphView visual={entry.visual} className="pal-glyph" />
                    <span className={`pal-key${key ? '' : ' empty'}`}>{key || '·'}</span>
                  </button>
                )
              })}

              {index === shown.length - 1 ? (
                <button className="pal-tile pal-add" onClick={onImport} title="Add a symbol from an image">
                  <Plus size={18} />
                  <span className="pal-key">Add</span>
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      <button className="pal-import" onClick={onImport}>
        Add symbol from image
      </button>
    </section>
  )
}
