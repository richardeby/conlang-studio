import { useMemo, useState, type ReactNode } from 'react'
import type { Entry } from '../data/types'
import { alphabetOf, dictionaryOf, hasCurves, numbersOf, pad, punctuationOf, symbolsOf } from '../domain/dictionary'
import { buildKeyTable, tokenizeWords } from '../domain/tokenize'
import { useStore } from '../state/store'
import { GlyphView } from './GlyphView'
import { Close } from './icons'

export type PickTab = 'letters' | 'numbers' | 'punctuation' | 'words'

/** What a part is called on its tile: a letter's key or name, a word's "Typed as" or meaning. */
export function tileLabel(entry: Entry): string {
  if (entry.dictionary) return entry.keys?.[0] || entry.meaning || `#${pad(entry.glyphNumber)}`
  return entry.keys?.[0] || entry.name || `#${pad(entry.glyphNumber)}`
}

/**
 * Picking letters (and dictionary words) in order: by tapping tiles or typing. Starts a word or a
 * phrase (WordMaker), and adds letters into a drawing that is open ("Add letters" in the editor:
 * duplicate E, then bring in the D to make "ED"). Only symbols with curves can be
 * picked, since what goes in is a copy of their curves.
 */
export function PartPicker({
  title,
  note,
  startTab,
  initial = [],
  testId,
  actionTestId,
  actionLabel,
  allowEmpty = false,
  typePlaceholder = 'or type its letters',
  onCancel,
  onDone,
}: {
  title: string
  note: ReactNode
  startTab: PickTab
  initial?: Entry[]
  testId: string
  actionTestId: string
  actionLabel: (count: number) => string
  /** Whether the action works with nothing picked (a word drawn from scratch). */
  allowEmpty?: boolean
  typePlaceholder?: string
  onCancel: () => void
  onDone: (parts: Entry[]) => void
}) {
  const { entries } = useStore()
  const letters = useMemo(() => alphabetOf(entries), [entries])
  const numbers = useMemo(() => numbersOf(entries), [entries])
  const marks = useMemo(() => punctuationOf(entries), [entries])
  const words = useMemo(() => dictionaryOf(entries), [entries])
  const byId = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries])
  // Typing spells with letters, numbers and marks alike, as in the Canvas.
  const letterTable = useMemo(() => buildKeyTable(symbolsOf(entries)), [entries])
  const wordTable = useMemo(() => buildKeyTable(words), [words])

  const [picked, setPicked] = useState<Entry[]>(initial)
  const [tab, setTab] = useState<PickTab>(startTab === 'words' && words.length ? 'words' : 'letters')
  const [text, setText] = useState('')
  const [missed, setMissed] = useState('')

  const add = (entry: Entry) => {
    if (!hasCurves(entry)) return
    setPicked((list) => [...list, entry])
    setMissed('')
  }
  const removeAt = (index: number) => setPicked((list) => list.filter((_, i) => i !== index))

  const addTyped = () => {
    const tokens = tokenizeWords(text, letterTable, wordTable)
    const found: Entry[] = []
    const unknown: string[] = []
    for (const token of tokens) {
      const entry = token.status === 'mapped' ? byId.get(token.entryIds[0]) : undefined
      if (entry && hasCurves(entry)) found.push(entry)
      else unknown.push(token.text)
    }
    if (found.length) setPicked((list) => [...list, ...found])
    setMissed(unknown.join(' '))
    setText('')
  }

  const lists: Record<PickTab, Entry[]> = { letters, numbers, punctuation: marks, words }
  // Numbers and Punctuation show only once there are some; Letters and Words always do.
  const tabs: { id: PickTab; label: string }[] = [
    { id: 'letters', label: 'Letters' },
    ...(numbers.length ? [{ id: 'numbers' as const, label: 'Numbers' }] : []),
    ...(marks.length ? [{ id: 'punctuation' as const, label: 'Punctuation' }] : []),
    { id: 'words', label: 'Words' },
  ]
  const source = lists[tab]
  return (
    <div className="modal-scrim" onPointerDown={onCancel}>
      <div
        className="modal modal-maker"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            onCancel()
          }
        }}
      >
        <div className="modal-head">
          <h2>{title}</h2>
          <div className="spacer" />
          <button className="icon-btn" onClick={onCancel} title="Close">
            <Close size={16} />
          </button>
        </div>

        <p className="modal-note">{note}</p>

        <div className="maker-picked" data-testid="maker-picked" aria-label="Picked, in order">
          {picked.length ? (
            picked.map((entry, index) => (
              <button
                key={`${entry.id}-${index}`}
                className="maker-part"
                onClick={() => removeAt(index)}
                title="Tap to take it out"
              >
                <GlyphView visual={entry.visual} className="maker-part-glyph" />
                <span className="pal-key">{tileLabel(entry)}</span>
              </button>
            ))
          ) : (
            <span className="muted small">Nothing picked yet.</span>
          )}
        </div>

        <div className="maker-type">
          <input
            className="input"
            value={text}
            placeholder={typePlaceholder}
            aria-label="Type to add"
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                addTyped()
              }
            }}
          />
          <button className="btn tiny" onClick={addTyped} disabled={!text.trim()}>
            Add
          </button>
          <button className="btn tiny ghost" onClick={() => removeAt(picked.length - 1)} disabled={!picked.length}>
            Backspace
          </button>
        </div>
        {missed ? <p className="maker-missed">Nothing in your Library is typed as “{missed}”.</p> : null}

        <div className="seg maker-tabs" role="tablist" aria-label="Pick from">
          {tabs.map((item) => (
            <button
              key={item.id}
              role="tab"
              aria-selected={tab === item.id}
              className={`seg-btn${tab === item.id ? ' on' : ''}`}
              data-tab={item.id}
              onClick={() => setTab(item.id)}
              disabled={item.id === 'words' && !words.length}
            >
              {item.label} <span className="seg-count">{lists[item.id].length}</span>
            </button>
          ))}
        </div>

        <div className="maker-grid" data-testid="maker-grid">
          {source.length ? (
            source.map((entry) => (
              <button
                key={entry.id}
                className="pal-tile maker-tile"
                disabled={!hasCurves(entry)}
                onClick={() => add(entry)}
                title={
                  hasCurves(entry)
                    ? `Add ${tileLabel(entry)}`
                    : 'This one is a picture without curves. Open it and use Redraw first.'
                }
              >
                <GlyphView visual={entry.visual} className="pal-glyph" />
                <span className="pal-key">{tileLabel(entry)}</span>
              </button>
            ))
          ) : (
            <p className="muted small">
              {tab === 'words'
                ? 'No words in the dictionary yet.'
                : tab === 'letters'
                  ? 'No letters yet. Draw some in the Alphabet first.'
                  : 'None yet.'}
            </p>
          )}
        </div>

        <div className="modal-actions">
          <button className="btn ghost" onClick={onCancel}>
            Cancel
          </button>
          <button
            className="btn primary"
            data-testid={actionTestId}
            disabled={!allowEmpty && !picked.length}
            onClick={() => onDone(picked)}
          >
            {actionLabel(picked.length)}
          </button>
        </div>
      </div>
    </div>
  )
}
