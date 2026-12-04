import { useState } from 'react'
import type { Entry } from '../data/types'
import { alphabetOf, dictionaryOf, numbersOf, punctuationOf } from '../domain/dictionary'
import { useStore } from '../state/store'
import { GlyphView } from './GlyphView'

export function ReferenceScreen() {
  const { project, entries } = useStore()
  const [reveal, setReveal] = useState(false)
  const [showKeys, setShowKeys] = useState(true)

  if (!project) {
    return (
      <main className="main">
        <div className="empty-state">
          <h1>No project open</h1>
          <p>Create a language to see its reference.</p>
        </div>
      </main>
    )
  }

  // The alphabet sections are letters; numbers (in counting order) and punctuation have their own;
  // Vocabulary takes everything with a meaning.
  const letters = alphabetOf(entries)
  const numbers = numbersOf(entries)
  const marks = punctuationOf(entries)
  const words = dictionaryOf(entries)
  const known = letters.filter((entry) => entry.status === 'known')
  const unread = letters.filter((entry) => entry.status === 'unknown')
  const vocabulary = entries.filter(
    (entry) => Boolean(entry.meaning) && (entry.status === 'known' || reveal),
  )
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

  return (
    <main className="main reference-main">
      <div className="lib-head">
        <div className="lib-title">
          <h2>Reference</h2>
          <span className="count">
            {plural(letters.length, 'symbol')}
            {numbers.length ? ` · ${plural(numbers.length, 'number')}` : ''}
            {marks.length ? ` · ${plural(marks.length, 'mark')}` : ''}
            {words.length ? ` · ${plural(words.length, 'word')}` : ''}
          </span>
        </div>
        <div className="spacer" />
        <button className="tb-btn print-btn" onClick={() => window.print()} title="Print or save as PDF">
          Print
        </button>
        <button
          className={`tb-btn${reveal ? ' on' : ''}`}
          onClick={() => setReveal((value) => !value)}
          title={
            reveal
              ? 'Study mode is off: unread meanings are visible'
              : 'Study mode is on: unread meanings are hidden'
          }
        >
          {reveal ? 'Hide meanings' : 'Show meanings'}
        </button>
        <button className="tb-btn" onClick={() => setShowKeys((value) => !value)}>
          {showKeys ? 'Hide keys' : 'Show keys'}
        </button>
      </div>

      <div className="lib-scroll reference-scroll">
        <section>
          <h3 className="ref-heading">Alphabet</h3>
          {known.length === 0 ? (
            <p className="muted small">
              {unread.length
                ? 'Nothing deciphered yet — every symbol is listed under Unread.'
                : 'No symbols yet.'}
            </p>
          ) : (
            <div className="ref-grid">
              {known.map((entry) => (
                <RefTile key={entry.id} entry={entry} reveal={reveal} showKeys={showKeys} />
              ))}
            </div>
          )}
        </section>

        {numbers.length ? (
          <section data-testid="ref-numbers">
            <h3 className="ref-heading">Numbers</h3>
            <div className="ref-grid">
              {numbers.map((entry) => (
                <RefTile key={entry.id} entry={entry} reveal={reveal} showKeys={showKeys} />
              ))}
            </div>
          </section>
        ) : null}

        {marks.length ? (
          <section data-testid="ref-punctuation">
            <h3 className="ref-heading">Punctuation</h3>
            <div className="ref-grid">
              {marks.map((entry) => (
                <RefTile key={entry.id} entry={entry} reveal={reveal} showKeys={showKeys} />
              ))}
            </div>
          </section>
        ) : null}

        <section>
          <h3 className="ref-heading">Vocabulary</h3>
          {vocabulary.length === 0 ? (
            <p className="muted small">
              {reveal ? 'No meanings recorded yet.' : 'No known meanings yet — unread symbols are hidden in study mode.'}
            </p>
          ) : (
            <div className="ref-table-wrap">
              <table className="ref-table">
              <thead>
                <tr>
                  <th aria-label="Glyph" />
                  <th>Name</th>
                  <th>Meaning</th>
                  <th>Pronunciation</th>
                  <th>Keys</th>
                  <th>Categories</th>
                </tr>
              </thead>
              <tbody>
                {vocabulary.map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      <GlyphView visual={entry.visual} className="ref-row-glyph" />
                    </td>
                    <td>{entry.name ?? '—'}</td>
                    <td>{entry.meaning ?? '—'}</td>
                    <td className="mono">{entry.pronunciation ?? '—'}</td>
                    <td>{entry.keys?.join(' · ') ?? '—'}</td>
                    <td>
                      {entry.tags.length
                        ? entry.tags.map((tag) => tag.label).join(' · ')
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </section>

        {unread.length ? (
          <section>
            <h3 className="ref-heading">
              Unread
              <span className="count">{unread.length}</span>
            </h3>
            <div className="ref-grid">
              {unread.map((entry) => (
                <RefTile key={entry.id} entry={entry} reveal={reveal} showKeys={showKeys} />
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </main>
  )
}

function RefTile({ entry, reveal, showKeys }: { entry: Entry; reveal: boolean; showKeys: boolean }) {
  const hidden = entry.status === 'unknown' && !reveal
  return (
    <div className="ref-tile">
      <div className="ref-visual">
        <GlyphView visual={entry.visual} className="ref-glyph" />
      </div>
      {showKeys && entry.keys?.length ? <span className="ref-key">{entry.keys.join(' · ')}</span> : null}
      <span className={`ref-name${hidden ? ' muted' : ''}`}>
        {hidden ? '—' : entry.name || entry.meaning || '—'}
      </span>
    </div>
  )
}
