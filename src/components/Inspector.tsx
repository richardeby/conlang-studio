import { useMemo, useState } from 'react'
import { dictionaryOf, entryLabel, isWord, pad, sectionNoun, sectionOf, symbolsOf, type SymbolSection } from '../domain/dictionary'
import { findDuplicateKeys } from '../domain/tokenize'
import type { Entry } from '../data/types'
import { useStore } from '../state/store'
import { confirmThen } from '../public/confirm'
import { EXAMPLES } from '../public/examples'
import { GlyphView } from './GlyphView'
import { Close, Copy, Pen, Plus, Trash } from './icons'

/** Suggestions for a word's type. Only suggestions: the field starts blank and takes anything. */
const WORD_TYPES = ['noun', 'verb', 'adjective', 'adverb', 'pronoun', 'preposition', 'conjunction', 'particle', 'phrase']

/** How a "Made from" chip names its letter or word. */
function partName(parent: Entry): string {
  const name = parent.dictionary ? parent.meaning || parent.keys?.[0] : parent.name || parent.keys?.[0]
  return `#${pad(parent.glyphNumber)}${name ? ` ${name}` : ''}`
}

export function Inspector({
  onClose,
  onEditDrawing,
}: {
  onClose: () => void
  /** Opens the Draw tool on this symbol's drawing. */
  onEditDrawing?: (entryId: string) => void
}) {
  const { project, entries, selectedId, rules, actions } = useStore()
  const [keyDraft, setKeyDraft] = useState('')
  const [tagLabel, setTagLabel] = useState('')
  const [tagDim, setTagDim] = useState('')

  const entry = entries.find((item) => item.id === selectedId) ?? null

  const dimensions = useMemo(() => {
    const found = new Set<string>(project?.seedDimensions ?? [])
    for (const item of entries) {
      for (const tag of item.tags) if (tag.dimension) found.add(tag.dimension)
    }
    return [...found]
  }, [entries, project?.seedDimensions])

  // Where a duplicate came from. Layers of a combined symbol are already shown as "Built from".
  const madeFrom = (entry?.derivedFrom ?? []).filter(
    (id) => !(entry?.ancestry ?? []).some((reference) => reference.entryId === id),
  )

  const duplicates = useMemo(() => {
    if (!entry) return []
    const own = new Set((entry.keys ?? []).map((key) => key.toLowerCase()))
    // Words clash with words: a whole typed word is matched apart from the rest. Letters, numbers
    // and marks clash with each other, since typing spells with all three.
    const side = isWord(entry) ? dictionaryOf(entries) : symbolsOf(entries)
    return findDuplicateKeys(side).filter((item) => own.has(item.key))
  }, [entries, entry])

  const wordTypes = useMemo(() => {
    const found = new Set(WORD_TYPES)
    for (const item of entries) if (item.wordType?.trim()) found.add(item.wordType.trim())
    return [...found]
  }, [entries])

  if (!entry) {
    return (
      <aside className="inspector" aria-label="Symbol inspector">
        <div className="insp-empty">
          <p>Select a symbol to name it, key it, or mark it known.</p>
        </div>
      </aside>
    )
  }

  const word = isWord(entry)
  const section = sectionOf(entry)
  const noun = sectionNoun(section)
  const number = section === 'numbers'
  const mark = section === 'punctuation'
  const tagged = new Map<string, string[]>()
  for (const tag of entry.tags) {
    const dimension = tag.dimension ?? ''
    const list = tagged.get(dimension) ?? []
    list.push(tag.label)
    tagged.set(dimension, list)
  }

  const addKey = () => {
    const value = keyDraft.trim()
    if (!value) return
    const current = entry.keys ?? []
    if (current.some((key) => key.toLowerCase() === value.toLowerCase())) {
      setKeyDraft('')
      return
    }
    actions.updateEntry(entry.id, { keys: [...current, value] })
    setKeyDraft('')
  }

  const removeKey = (key: string) => {
    actions.updateEntry(entry.id, { keys: (entry.keys ?? []).filter((item) => item !== key) })
  }

  const addTag = () => {
    const label = tagLabel.trim()
    if (!label) return
    const dimension = tagDim.trim()
    const exists = entry.tags.some(
      (tag) => tag.label.toLowerCase() === label.toLowerCase() && (tag.dimension ?? '') === dimension,
    )
    if (!exists) {
      actions.updateEntry(entry.id, {
        tags: [...entry.tags, dimension ? { dimension, label } : { label }],
      })
    }
    setTagLabel('')
  }

  return (
    <aside className="inspector open" aria-label="Symbol inspector">
      <div className="insp-head">
        <h2>{entryLabel(entry)}</h2>
        <button className="insp-close" onClick={onClose} title="Close inspector">
          <Close size={16} />
        </button>
      </div>

      <div className="insp-scroll">
        <div className="insp-preview">
          <GlyphView visual={entry.visual} className="insp-glyph" alt={entry.name ?? ''} />
        </div>

        <div className="insp-draw">
          <div className="insp-draw-buttons">
            {(entry.visual.kind === 'stroke' || entry.visual.kind === 'image') && onEditDrawing ? (
              <button className="btn ghost" onClick={() => onEditDrawing(entry.id)}>
                <Pen size={14} /> {entry.visual.kind === 'stroke' && entry.visual.vector ? 'Edit drawing' : 'Redraw'}
              </button>
            ) : null}
            <button
              className="btn ghost insp-duplicate"
              data-testid="duplicate"
              onClick={() => void actions.duplicateEntry(entry.id)}
              title={word ? 'A copy of this word, to change from there' : `A new ${noun} with the same name and glyph, to change from there`}
            >
              <Copy size={14} /> Duplicate
            </button>
          </div>
          {entry.visual.kind === 'image' ? (
              <span className="insp-draw-note">
                An imported picture. Redraw shows it faintly so you can trace it as curves; your drawing then
                replaces the picture.
              </span>
            ) : entry.visual.kind !== 'stroke' || entry.visual.vector ? null : (
              <span className="insp-draw-note">
                Drawn before curves were kept, so it is a picture. Redraw shows it faintly to trace over.
              </span>
            )}
        </div>

        {entry.ancestry?.length ? (
          <div className="field">
            <span className="field-label">Built from</span>
            <div className="chip-row">
              {entry.ancestry.map((reference, index) => {
                const child = entries.find((item) => item.id === reference.entryId)
                return (
                  <button
                    key={`${reference.entryId}-${index}`}
                    className="ancestor-chip"
                    disabled={!child}
                    title={child ? `Glyph #${String(child.glyphNumber).padStart(3, '0')}` : 'This symbol was removed'}
                    onClick={() => child && actions.selectEntry(child.id)}
                  >
                    {child
                      ? child.name || child.meaning || `#${String(child.glyphNumber).padStart(3, '0')}`
                      : 'removed'}
                    {child && child.revision > reference.revision ? (
                      <span className="stale-dot" title="Changed since this was composed" />
                    ) : null}
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}

        {madeFrom.length ? (
          <div className="field">
            <span className="field-label">Made from</span>
            <div className="chip-row">
              {madeFrom.map((id, index) => {
                const parent = entries.find((item) => item.id === id)
                return (
                  <button
                    key={`${id}-${index}`}
                    className="ancestor-chip"
                    data-testid="made-from"
                    disabled={!parent}
                    title={parent ? `Open the ${sectionNoun(sectionOf(parent))} this was made from` : 'That symbol was removed'}
                    onClick={() => parent && actions.selectEntry(parent.id)}
                  >
                    {parent ? partName(parent) : 'removed'}
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}

        {rules.some((rule) => rule.entryIds.includes(entry.id)) ? (
          <div className="field">
            <span className="field-label">Rules</span>
            <div className="chip-row">
              {rules
                .filter((rule) => rule.entryIds.includes(entry.id))
                .map((rule) => (
                  <button
                    key={rule.id}
                    className="rule-chip"
                    onClick={() => actions.openRule(rule.id)}
                    title="Open this rule in Grammar"
                  >
                    {rule.title}
                  </button>
                ))}
            </div>
          </div>
        ) : null}

        {word ? null : (
        <>
        <label className="field">
          <span className="field-label">Library</span>
          <select
            className="input select"
            data-testid="move-section"
            value={section}
            onChange={(event) => actions.moveToSection(entry.id, event.target.value as SymbolSection)}
          >
            <option value="alphabet">Alphabet</option>
            <option value="numbers">Numbers</option>
            <option value="punctuation">Punctuation</option>
          </select>
        </label>
        <div className="seg">
          <button
            className={`seg-btn${entry.status === 'known' ? ' on' : ''}`}
            onClick={() => actions.updateEntry(entry.id, { status: 'known' })}
          >
            Known
          </button>
          <button
            className={`seg-btn${entry.status === 'unknown' ? ' on' : ''}`}
            onClick={() => actions.updateEntry(entry.id, { status: 'unknown' })}
          >
            Unknown
          </button>
        </div>
        <p className="hint">
          {entry.status === 'unknown'
            ? 'Unknown symbols keep their meaning blank instead of guessing.'
            : 'Known: this symbol’s meaning is yours to state.'}
        </p>

        <label className="field">
          <span className="field-label">Name</span>
          <input
            className="input"
            value={entry.name ?? ''}
            // The example placeholders are in src/public/examples.ts.
            placeholder={number ? 'Five' : mark ? 'Full stop' : EXAMPLES.letterName}
            onChange={(event) => actions.updateEntry(entry.id, { name: event.target.value })}
          />
        </label>
        </>
        )}

        <label className="field">
          <span className="field-label">Meaning</span>
          <input
            className="input"
            value={entry.meaning ?? ''}
            placeholder={
              word
                ? 'What it means'
                : number
                  ? 'The number 5'
                  : mark
                    ? 'End of a sentence'
                    : EXAMPLES.letterMeaning
            }
            onChange={(event) => actions.updateEntry(entry.id, { meaning: event.target.value })}
          />
        </label>

        <label className="field">
          <span className="field-label">Pronunciation</span>
          <input
            className="input"
            value={entry.pronunciation ?? ''}
            placeholder={word || number || mark ? 'How it sounds' : EXAMPLES.letterPronunciation}
            onChange={(event) => actions.updateEntry(entry.id, { pronunciation: event.target.value })}
          />
        </label>

        {word ? (
          <label className="field">
            <span className="field-label">Word type</span>
            <input
              className="input"
              list="word-types"
              data-testid="word-type"
              value={entry.wordType ?? ''}
              placeholder="noun, verb, phrase…"
              onChange={(event) => actions.updateEntry(entry.id, { wordType: event.target.value })}
            />
            <datalist id="word-types">
              {wordTypes.map((type) => (
                <option key={type} value={type} />
              ))}
            </datalist>
          </label>
        ) : null}

        <div className="field">
          <span className="field-label">{word || number || mark ? 'Typed as' : 'Transliteration keys'}</span>
          <div className="chip-row">
            {(entry.keys ?? []).map((key) => (
              <span key={key} className="key-chip removable">
                {key}
                <button onClick={() => removeKey(key)} title={`Remove ${key}`}>
                  <Close size={11} />
                </button>
              </span>
            ))}
            {(entry.keys ?? []).length === 0 ? <span className="muted small">none yet</span> : null}
          </div>
          <div className="inline-add">
            <input
              className="input"
              value={keyDraft}
              placeholder={word ? 'what you type' : number ? '5' : mark ? '. or ?' : 'a, sh, ?'}
              data-testid="key-input"
              onChange={(event) => setKeyDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addKey()
                }
              }}
            />
            <button className="btn tiny" onClick={addKey} disabled={!keyDraft.trim()}>
              Add
            </button>
          </div>
          {word ? (
            <p className="hint" data-testid="typed-as-hint">
              {(entry.keys ?? []).some((key) => /\s/.test(key.trim()))
                ? 'Typing matches one word at a time, so text with a space can’t be typed. Put a phrase in with Replace with… in the Canvas.'
                : 'Type this as a whole word in the Canvas to put in this word. Left empty, typing gives the letters.'}
            </p>
          ) : number ? (
            <p className="hint" data-testid="typed-as-hint">
              The digit it stands for, like 5. Typing 25 gives your 2 then your 5, and Numbers are listed in counting order
              by this.
            </p>
          ) : mark ? (
            <p className="hint" data-testid="typed-as-hint">
              What you type for it: . or ? or, for a mark English doesn’t have, anything you pick, like ~. Typed against a
              word (Today.), the word is still found.
            </p>
          ) : null}
          {duplicates.length ? (
            <p className="warn">
              {duplicates
                .map((item) => `“${item.key}” is also claimed by ${item.entries.length - 1} other ${word ? 'word' : 'symbol'}(s)`)
                .join(' · ')}{' '}
              — typing it will be ambiguous, not guessed.
            </p>
          ) : null}
        </div>

        <label className="field">
          <span className="field-label">Notes</span>
          <textarea
            className="input textarea"
            rows={3}
            value={entry.notes ?? ''}
            placeholder={word ? 'Anything to remember' : EXAMPLES.letterNotes}
            onChange={(event) => actions.updateEntry(entry.id, { notes: event.target.value })}
          />
        </label>

        {word ? (
          <label className="field">
            <span className="field-label">Example sentences</span>
            <textarea
              className="input textarea"
              rows={3}
              data-testid="word-examples"
              value={entry.examples ?? ''}
              placeholder="One per line"
              onChange={(event) => actions.updateEntry(entry.id, { examples: event.target.value })}
            />
          </label>
        ) : null}

        {word ? null : (
        <div className="field">
          <span className="field-label">Categories</span>
          {[...tagged.entries()].map(([dimension, labels]) => (
            <div key={dimension || '__none'} className="tag-dim">
              <span className="tag-dim-name">{dimension || 'Uncategorised'}</span>
              <div className="chip-row">
                {labels.map((label) => (
                  <span key={label} className="tag-chip">
                    {label}
                    <button
                      onClick={() =>
                        actions.updateEntry(entry.id, {
                          tags: entry.tags.filter(
                            (tag) => !(tag.label === label && (tag.dimension ?? '') === dimension),
                          ),
                        })
                      }
                      title={`Remove ${label}`}
                    >
                      <Close size={11} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          ))}
          {(entry.tags?.length ?? 0) === 0 ? <p className="muted small">No categories yet.</p> : null}

          <div className="tag-add">
            <input
              className="input"
              value={tagLabel}
              placeholder="nature"
              onChange={(event) => setTagLabel(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addTag()
                }
              }}
            />
            <select
              className="input select"
              value={tagDim}
              onChange={(event) => setTagDim(event.target.value)}
              aria-label="Category dimension"
            >
              <option value="">No dimension</option>
              {dimensions.map((dimension) => (
                <option key={dimension} value={dimension}>
                  {dimension}
                </option>
              ))}
            </select>
            <button className="btn tiny" onClick={addTag} disabled={!tagLabel.trim()}>
              <Plus size={13} />
            </button>
          </div>
        </div>
        )}
      </div>

      <div className="insp-foot">
        <button
          className="btn danger"
          onClick={() => {
            confirmThen(
              `Remove ${entryLabel(entry)}?`,
              { title: `Remove ${entryLabel(entry)}`, confirm: 'Remove', danger: true },
              () => void actions.deleteEntry(entry.id),
            )
          }}
        >
          <Trash size={14} /> {word || number || mark ? `Remove ${noun}` : 'Remove symbol'}
        </button>
      </div>
    </aside>
  )
}
