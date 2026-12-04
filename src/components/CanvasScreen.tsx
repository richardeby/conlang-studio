import { useMemo, useState } from 'react'
import type { Entry, SampleToken } from '../data/types'
import { alphabetOf, dictionaryOf, entryLabel, hasCurves, isWord, numbersOf, punctuationOf, symbolsOf } from '../domain/dictionary'
import { buildKeyTable, tokenizeWords } from '../domain/tokenize'
import { glyphCount, staleTokenIndexes } from '../domain/staleness'
import { useStore } from '../state/store'
import { EXAMPLES } from '../public/examples'
import { Composer } from './Composer'
import { GlyphView } from './GlyphView'
import { Close } from './icons'
import { WordMaker } from './WordMaker'

export function CanvasScreen({ onOpenSamples }: { onOpenSamples: () => void }) {
  const { project, entries, draft, actions } = useStore()
  const [translit, setTranslit] = useState(false)
  const [text, setText] = useState('')
  const [composing, setComposing] = useState<{ initial: Entry[]; indexes: number[] } | null>(null)
  const [picking, setPicking] = useState(false)
  const [making, setMaking] = useState<{ parts: Entry[]; indexes: number[] } | null>(null)

  const byId = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries])
  // Letters, numbers and marks spell; a whole typed word that is a dictionary word's "Typed as"
  // becomes that word, punctuation typed against it or not.
  const table = useMemo(() => buildKeyTable(symbolsOf(entries)), [entries])
  const wordTable = useMemo(() => buildKeyTable(dictionaryOf(entries)), [entries])
  const preview = useMemo(() => tokenizeWords(text, table, wordTable), [text, table, wordTable])
  const stale = useMemo(() => staleTokenIndexes(draft.tokens, byId), [draft.tokens, byId])

  const selectedEntries = draft.selected
    .map((index) => draft.tokens[index])
    .filter((token): token is Extract<SampleToken, { kind: 'entry' }> => token?.kind === 'entry')
    .map((token) => byId.get(token.entryId))
    .filter((entry): entry is Entry => Boolean(entry))

  const canCombine = selectedEntries.length >= 2
  const canMakeWord = selectedEntries.some(hasCurves)

  const commitText = (withBreak = false) => {
    const typed: SampleToken[] = preview.map((token) => {
      if (token.status === 'mapped') {
        const entry = byId.get(token.entryIds[0])
        if (entry) return { kind: 'entry', entryId: entry.id, revision: entry.revision }
      }
      if (token.status === 'ambiguous') {
        return { kind: 'ambiguous', text: token.text, entryIds: token.entryIds }
      }
      return { kind: 'unmapped', text: token.text }
    })
    const next: SampleToken[] = [...typed]
    const line = [...draft.tokens, ...typed]
    if (withBreak && line.length > 0 && line[line.length - 1]?.kind !== 'break') {
      next.push({ kind: 'break' })
    }
    if (!next.length) return
    actions.appendTokens(next)
    setText('')
  }

  const addBreak = () => {
    if (!draft.tokens.length || draft.tokens[draft.tokens.length - 1].kind === 'break') return
    actions.appendTokens([{ kind: 'break' }])
  }

  let subtitle = 'New sample'
  if (draft.id && draft.number !== null) {
    subtitle = `Sample #${String(draft.number).padStart(2, '0')} · ${glyphCount(draft.tokens)} glyphs`
  }

  // How a word break is drawn, from the project's Between words (a space unless set otherwise; a
  // mark that was removed since falls back to a space).
  const between = project?.betweenWords
  const breakMark = between?.kind === 'mark' ? byId.get(between.entryId) : undefined
  const breakKind = between?.kind === 'none' ? 'none' : breakMark ? 'mark' : 'space'

  return (
    <main className="main canvas-main">
      <div className="lib-head canvas-head">
        <div className="lib-title">
          <h2>Writing Canvas</h2>
          <span className="count">{subtitle}</span>
        </div>
        <div className="spacer" />
        <div className="seg toggle" role="group" aria-label="Rendering mode">
          <button className={`seg-btn${!translit ? ' on' : ''}`} onClick={() => setTranslit(false)}>
            Literal
          </button>
          <button className={`seg-btn${translit ? ' on' : ''}`} onClick={() => setTranslit(true)}>
            Transliterated
          </button>
        </div>
        <button className="tb-btn samples-btn" onClick={onOpenSamples}>
          Samples
        </button>
      </div>

      <div className="canvas-scroll">
        {stale.length > 0 && draft.id ? (
          <div className="stale-banner">
            <span className="stale-dot" />
            <span>
              {stale.length} glyph{stale.length === 1 ? '' : 's'} changed since this was written
            </span>
            <div className="spacer" />
            <button className="btn tiny" onClick={() => void actions.markSampleReviewed(draft.id as string)}>
              Mark reviewed
            </button>
          </div>
        ) : null}

        <div className="script-line" data-testid="script-line">
          {draft.tokens.length === 0 ? (
            <p className="canvas-empty">
              This sample is empty. Type with your transliteration keys, or tap a tile in the Quick Alphabet
              to place a glyph exactly.
            </p>
          ) : (
            draft.tokens.map((token, index) =>
              token.kind === 'break' ? (
                <span
                  key={`break-${index}`}
                  className={`token-break ${breakKind}`}
                  data-index={index}
                  title={breakKind === 'none' ? 'Word break (nothing is written between words)' : 'Word break'}
                >
                  {breakKind === 'mark' && breakMark ? (
                    <GlyphView visual={breakMark.visual} className="token-glyph" />
                  ) : null}
                  <button className="token-break-remove" onClick={() => actions.removeToken(index)} title="Remove word break">
                    ×
                  </button>
                </span>
              ) : (
                <TokenChip
                  key={index}
                  token={token}
                  index={index}
                  entry={token.kind === 'entry' ? byId.get(token.entryId) : undefined}
                  selected={draft.selected.includes(index)}
                  stale={stale.includes(index)}
                  translit={translit}
                  onToggle={actions.toggleToken}
                  onRemove={actions.removeToken}
                />
              ),
            )
          )}
        </div>

        <div className="canvas-actions">
          <button
            className="btn ghost"
            disabled={!draft.tokens.length}
            onClick={() => actions.removeToken(draft.tokens.length - 1)}
          >
            Backspace
          </button>
          <button className="btn ghost" disabled={!draft.tokens.length} onClick={addBreak}>
            Word break
          </button>
          <button
            className="btn ghost"
            disabled={!draft.tokens.length}
            onClick={() => actions.replaceTokens(draft.tokens.map((_, index) => index), [])}
          >
            Clear line
          </button>
          <span className="muted small">Tap a glyph to select it; select a run to combine or replace.</span>
        </div>

        {draft.selected.length > 0 ? (
          <div className="selection-bar">
            <span className="selection-count">{draft.selected.length} selected</span>
            <button
              className="btn tiny primary"
              data-testid="canvas-make-word"
              disabled={!canMakeWord}
              title={
                canMakeWord
                  ? 'Shape copies of these into a word for the Dictionary; it takes their place here'
                  : 'Select glyphs drawn with curves'
              }
              onClick={() => setMaking({ parts: selectedEntries, indexes: [...draft.selected] })}
            >
              Make word
            </button>
            <button
              className="btn tiny"
              disabled={!canCombine}
              title={canCombine ? 'Open the composer with these layers' : 'Select at least two glyphs'}
              onClick={() => setComposing({ initial: selectedEntries, indexes: [...draft.selected] })}
            >
              Combine into a symbol
            </button>
            <button className="btn tiny" onClick={() => setPicking(true)}>
              Replace with…
            </button>
            <button className="btn tiny ghost" onClick={actions.clearTokenSelection}>
              Cancel
            </button>
          </div>
        ) : null}

        <div className="type-bar">
          <input
            className="input"
            value={text}
            placeholder="Type with your keys…"
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === ' ') {
                event.preventDefault()
                commitText(true)
              } else if (event.key === 'Enter') {
                event.preventDefault()
                commitText(false)
              }
            }}
          />
          <button className="btn primary" onClick={() => commitText(false)} disabled={!preview.length}>
            Add
          </button>
        </div>

        <div className="type-preview" aria-live="polite">
          {text ? (
            preview.map((token, index) => (
              <span key={`${token.text}-${index}`} className={`preview-token ${token.status}${token.word ? ' word' : ''}`}>
                {token.status === 'mapped'
                  ? byId.get(token.entryIds[0])?.keys?.[0] ?? token.text
                  : `[? ${token.text}]`}
              </span>
            ))
          ) : (
            <span className="muted small">
              Longest match wins; space or Enter commits. A whole word typed as a dictionary word goes in as that
              word, punctuation against it or not (Today.). Unmapped and ambiguous input is flagged, never guessed.
            </span>
          )}
        </div>

        <div className="sample-fields">
          <label className="field">
            <span className="field-label">Meaning</span>
            <input
              className="input"
              value={draft.meaning}
              // The example placeholders are in src/public/examples.ts.
              placeholder={EXAMPLES.sampleMeaning}
              onChange={(event) => actions.setDraftMeaning(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">Notes</span>
            <textarea
              className="input textarea"
              rows={2}
              value={draft.notes}
              placeholder={EXAMPLES.sampleNotes}
              onChange={(event) => actions.setDraftNotes(event.target.value)}
            />
          </label>
        </div>
      </div>

      {composing ? (
        <Composer
          initial={composing.initial}
          onClose={() => setComposing(null)}
          onSaved={(entry) => {
            actions.replaceTokens(composing.indexes, [
              { kind: 'entry', entryId: entry.id, revision: entry.revision },
            ])
          }}
        />
      ) : null}

      {making ? (
        <WordMaker
          mode={making.parts.some(isWord) ? 'phrase' : 'word'}
          parts={making.parts}
          onClose={() => setMaking(null)}
          onSaved={(entry) => {
            actions.replaceTokens(making.indexes, [{ kind: 'entry', entryId: entry.id, revision: entry.revision }])
          }}
        />
      ) : null}

      {picking ? (
        <ReplacePicker
          onClose={() => setPicking(false)}
          onPick={(entry) => {
            actions.replaceTokens(draft.selected, [
              { kind: 'entry', entryId: entry.id, revision: entry.revision },
            ])
            setPicking(false)
          }}
        />
      ) : null}
    </main>
  )
}

type WrittenToken = Exclude<SampleToken, { kind: 'break' }>

function TokenChip({
  token,
  index,
  entry,
  selected,
  stale,
  translit,
  onToggle,
  onRemove,
}: {
  token: WrittenToken
  index: number
  entry: Entry | undefined
  selected: boolean
  stale: boolean
  translit: boolean
  onToggle: (index: number) => void
  onRemove: (index: number) => void
}) {
  const remove = (
    <button className="token-remove" onClick={() => onRemove(index)} title="Remove this glyph">
      ×
    </button>
  )
  const staleDot = stale ? (
    <span className="token-stale stale-dot" title="Changed since this sample was written" />
  ) : null

  if (token.kind === 'entry') {
    if (!entry) {
      return (
        <div className={`token flag${selected ? ' sel' : ''}`} data-index={index}>
          {staleDot}
          <button className="token-main" onClick={() => onToggle(index)}>
            <span className="token-flag-text">[? removed]</span>
          </button>
          {remove}
        </div>
      )
    }
    return (
      <div className={`token${selected ? ' sel' : ''}`} data-index={index}>
        {staleDot}
        <button
          className="token-main"
          onClick={() => onToggle(index)}
          title={entry.name || entry.meaning || entryLabel(entry)}
        >
          <GlyphView visual={entry.visual} className="token-glyph" />
          {translit ? <span className="token-key">{entry.keys?.[0] ?? '·'}</span> : null}
        </button>
        {remove}
      </div>
    )
  }

  const ambiguous = token.kind === 'ambiguous'
  return (
    <div
      className={`token flag${ambiguous ? ' ambiguous' : ''}${selected ? ' sel' : ''}`}
      data-index={index}
    >
      <button
        className="token-main"
        onClick={() => onToggle(index)}
        title={
          ambiguous
            ? `Ambiguous: ${token.entryIds.length} symbols claim this key`
            : 'No symbol claims this text yet'
        }
      >
        <span className="token-flag-text">[? {token.text}]</span>
        {translit ? (
          <span className="token-key">{ambiguous ? 'ambiguous' : 'unmapped'}</span>
        ) : null}
      </button>
      {remove}
    </div>
  )
}

function ReplacePicker({
  onClose,
  onPick,
}: {
  onClose: () => void
  onPick: (entry: Entry) => void
}) {
  const { entries } = useStore()
  // Words and phrases first: putting a phrase in place of its words is what this is mostly for.
  const groups = [
    { label: 'Dictionary', list: dictionaryOf(entries) },
    { label: 'Alphabet', list: alphabetOf(entries) },
    { label: 'Numbers', list: numbersOf(entries) },
    { label: 'Punctuation', list: punctuationOf(entries) },
  ].filter((group) => group.list.length)
  return (
    <div className="modal-scrim" onPointerDown={onClose}>
      <div
        className="modal modal-narrow"
        role="dialog"
        aria-modal="true"
        aria-label="Replace selection"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h2>Replace selection with</h2>
          <div className="spacer" />
          <button className="icon-btn" onClick={onClose} title="Close">
            <Close size={16} />
          </button>
        </div>
        <div className="picker-list">
          {groups.map((group) => (
            <div key={group.label} className="picker-group">
              {groups.length > 1 ? <h3 className="picker-group-head">{group.label}</h3> : null}
              {group.list.map((entry) => (
                <button key={entry.id} className="picker-row" onClick={() => onPick(entry)}>
                  <GlyphView visual={entry.visual} className="picker-row-glyph" />
                  <span className="picker-row-label">{entry.name || entry.meaning || entryLabel(entry)}</span>
                  {entry.keys?.[0] ? <span className="key-chip">{entry.keys[0]}</span> : null}
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
