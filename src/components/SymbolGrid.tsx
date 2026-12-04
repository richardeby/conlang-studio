import { useMemo, useState } from 'react'
import type { BetweenWords, Entry, Tag } from '../data/types'
import { inSection, isWord, pad, punctuationOf, SECTIONS, sectionNoun, sectionOf, type Section } from '../domain/dictionary'
import { useStore } from '../state/store'
import { GlyphView } from './GlyphView'
import { Image, Layers, Pen, Plus } from './icons'
import { HOME_URL } from '../public/AboutModal'

function tagKey(tag: Tag): string {
  return `${tag.dimension ?? ''}::${tag.label}`
}

const PLACEHOLDER: Record<Section, string> = {
  alphabet: 'Filter by name, meaning, key…',
  numbers: 'Filter by name, typed as…',
  punctuation: 'Filter by name, typed as…',
  dictionary: 'Filter by meaning, type, typed as…',
}

/** The Between words choice as a value the select can hold. */
const betweenValue = (between: BetweenWords | undefined): string =>
  between?.kind === 'mark' ? `mark:${between.entryId}` : between?.kind === 'none' ? 'none' : 'space'

function readBetween(value: string): BetweenWords {
  if (value.startsWith('mark:')) return { kind: 'mark', entryId: value.slice(5) }
  return value === 'none' ? { kind: 'none' } : { kind: 'space' }
}

/**
 * The Library: the Alphabet, Numbers and Punctuation (single symbols) and the Dictionary of words and
 * phrases built from them.
 */
export function SymbolGrid({
  onDraw,
  onImportImage,
  onCompose,
  onNewWord,
  onNewPhrase,
}: {
  onDraw: () => void
  onImportImage: () => void
  onCompose: () => void
  onNewWord: () => void
  onNewPhrase: () => void
}) {
  const { project, entries: everything, selectedId, section, actions } = useStore()
  const [query, setQuery] = useState('')
  const [activeTags, setActiveTags] = useState<string[]>([])

  const counts = useMemo(() => {
    const tally: Record<Section, number> = { alphabet: 0, numbers: 0, punctuation: 0, dictionary: 0 }
    for (const entry of everything) tally[sectionOf(entry)] += 1
    return tally
  }, [everything])
  const marks = useMemo(() => punctuationOf(everything), [everything])
  const dictionary = section === 'dictionary'
  // Everything below lists one tab of the Library only (numbers in counting order).
  const entries = useMemo(() => inSection(everything, section), [everything, section])
  const noun = sectionNoun(section)
  // A chosen mark that was removed since shows as a space, as the Canvas draws it.
  const between = project?.betweenWords
  const betweenShown =
    between?.kind === 'mark' && !marks.some((mark) => mark.id === between.entryId) ? 'space' : betweenValue(between)

  const switchTo = (next: Section) => {
    if (next === section) return
    setQuery('')
    setActiveTags([])
    actions.setSection(next)
  }

  const allTags = useMemo(() => {
    const map = new Map<string, Tag>()
    for (const entry of entries) {
      for (const tag of entry.tags) map.set(tagKey(tag), tag)
    }
    return [...map.entries()].sort((a, b) => a[1].label.localeCompare(b[1].label))
  }, [entries])

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return entries.filter((entry) => {
      if (activeTags.length) {
        const keys = new Set(entry.tags.map(tagKey))
        if (!activeTags.every((key) => keys.has(key))) return false
      }
      if (!needle) return true
      const haystack = [
        entry.name,
        entry.meaning,
        entry.pronunciation,
        entry.notes,
        entry.wordType,
        entry.examples,
        ...(entry.keys ?? []),
        `#${entry.glyphNumber}`,
        ...entry.tags.map((tag) => tag.label),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return haystack.includes(needle)
    })
  }, [entries, activeTags, query])

  const filtering = query.trim() !== '' || activeTags.length > 0

  if (!project) {
    return (
      <main className="main">
        <div className="empty-state">
          <h1>ConLang Studio</h1>
          <p>
            A workshop for invented languages and undeciphered scripts. Start a language, add symbols, and give
            them keys only when you know them.
          </p>
          {__PUBLIC__ ? (
            <>
              <p className="public-keep">Your work stays in this browser. Save a file to keep it.</p>
              <p className="public-small">
                Free for anyone. No accounts, no tracking. Part of{' '}
                <a href={HOME_URL} target="_blank" rel="noopener noreferrer">
                  thecodingrecruiter.com
                </a>
              </p>
            </>
          ) : null}
        </div>
      </main>
    )
  }

  const toggleTag = (key: string) => {
    setActiveTags((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]))
  }

  return (
    <main className="main">
      <div className="lib-head">
        <div className="seg lib-sections" role="tablist" aria-label="Library">
          {SECTIONS.map((item) => (
            <button
              key={item.id}
              role="tab"
              aria-selected={section === item.id}
              className={`seg-btn${section === item.id ? ' on' : ''}`}
              data-testid={`section-${item.id}`}
              onClick={() => switchTo(item.id)}
            >
              {item.label} <span className="seg-count">{counts[item.id]}</span>
            </button>
          ))}
        </div>
        {/* When the tabs and these do not fit on one line, these move to the next, on the right. */}
        <div className="lib-actions">
          {dictionary ? (
            <>
              {/* These two keep their words on the folded phone: two icons alone would look alike. */}
              <button
                className="btn ghost lib-word-btn"
                data-testid="new-phrase"
                onClick={onNewPhrase}
                title="Make a phrase from your words"
              >
                <Plus size={14} /> <span><span className="lbl-new">New </span>phrase</span>
              </button>
              <button
                className="btn primary lib-word-btn"
                data-testid="new-word"
                onClick={onNewWord}
                title="Make a word from your letters"
              >
                <Plus size={14} /> <span><span className="lbl-new">New </span>word</span>
              </button>
            </>
          ) : (
            <>
              {section === 'punctuation' ? (
                <label className="between-words" title="What goes between words when you write">
                  <span>Between words</span>
                  <select
                    className="input select"
                    data-testid="between-words"
                    value={betweenShown}
                    onChange={(event) => void actions.setBetweenWords(readBetween(event.target.value))}
                  >
                    <option value="space">Space</option>
                    <option value="none">Nothing</option>
                    {marks.map((mark) => (
                      <option key={mark.id} value={`mark:${mark.id}`}>
                        {mark.keys?.[0] || mark.name || `Mark #${pad(mark.glyphNumber)}`}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {/* Labels sit in spans so the folded-phone layout can hide them (icon-only buttons there). */}
              <button className="btn ghost" onClick={onCompose} disabled={everything.length === 0} title={`Combine symbols into a new ${noun}`}>
                <Layers size={15} /> <span>Compose</span>
              </button>
              <button className="btn ghost" onClick={onDraw} title={`Draw a ${noun}`}>
                <Pen size={15} /> <span>Draw</span>
              </button>
              <button className="btn primary" onClick={onImportImage} title={`Import an image as a ${noun}`}>
                <Image size={15} /> <span>Import image</span>
              </button>
            </>
          )}
        </div>
      </div>

      {entries.length > 0 ? (
        <div className="filter-bar">
          <input
            className="input filter-search"
            value={query}
            placeholder={PLACEHOLDER[section]}
            onChange={(event) => setQuery(event.target.value)}
          />
          {allTags.length ? (
            <div className="filter-tags">
              {allTags.map(([key, tag]) => (
                <button
                  key={key}
                  className={`tag-chip filter-chip${activeTags.includes(key) ? ' on' : ''}`}
                  onClick={() => toggleTag(key)}
                  title={tag.dimension ?? 'No dimension'}
                >
                  {tag.dimension ? <span className="chip-dim">{tag.dimension}</span> : null}
                  {tag.label}
                </button>
              ))}
            </div>
          ) : null}
          {filtering ? (
            <>
              <span className="count">
                {visible.length} of {entries.length}
              </span>
              <button
                className="btn tiny ghost"
                onClick={() => {
                  setQuery('')
                  setActiveTags([])
                }}
              >
                Clear
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      <div className="lib-scroll">
        {entries.length === 0 ? (
          dictionary ? (
            <div className="empty-state small" data-testid="dictionary-empty">
              <h3>No words yet</h3>
              <p>
                Tap New word, pick its letters in order, then shape them in the drawing editor: overlap them, resize,
                break, merge, add strokes. Your letters stay as they are. Meaning, pronunciation and the rest start
                blank, for you to fill in.
              </p>
            </div>
          ) : section === 'numbers' ? (
            <div className="empty-state small" data-testid="numbers-empty">
              <h3>No numbers yet</h3>
              <p>
                Draw one here, or photograph your paper ones and use Import image, then Redraw to trace them. Give each
                its digit in “Typed as”: typing 25 then gives your 2 and your 5, and this list goes in counting order.
              </p>
            </div>
          ) : section === 'punctuation' ? (
            <div className="empty-state small" data-testid="punctuation-empty">
              <h3>No punctuation yet</h3>
              <p>
                Draw a mark here, or photograph your paper ones and use Import image. Give it what you type for it in
                “Typed as”: . or ? or, for a mark English doesn’t have, anything you pick, like ~. Typed against a word
                (Today.), the word is still found.
              </p>
            </div>
          ) : (
            <div className="empty-state small">
              <h3>No symbols yet</h3>
              <p>
                Draw one, or import a photo and frame a single glyph out of it. Only the visual and its glyph number
                are required — name, meaning, and pronunciation can stay empty for a script you have not read yet.
              </p>
            </div>
          )
        ) : visible.length === 0 ? (
          <div className="empty-state small">
            <h3>No {noun}s match</h3>
            <p>Clear the filter, or search a different word.</p>
          </div>
        ) : (
          <div className="lib-grid">
            {visible.map((entry) => (
              <SymbolCard
                key={entry.id}
                entry={entry}
                selected={entry.id === selectedId}
                onSelect={() => actions.selectEntry(entry.id)}
              />
            ))}
          </div>
        )}
      </div>
    </main>
  )
}

function SymbolCard({
  entry,
  selected,
  onSelect,
}: {
  entry: Entry
  selected: boolean
  onSelect: () => void
}) {
  const word = isWord(entry)
  const label = word ? entry.meaning || '' : entry.name || entry.meaning || ''
  const unknown = entry.status === 'unknown'
  return (
    <button
      className={`sym-card${selected ? ' on' : ''}`}
      data-word={word ? '' : undefined}
      data-section={sectionOf(entry)}
      onClick={onSelect}
    >
      <div className="sym-visual">
        <GlyphView visual={entry.visual} className="sym-glyph" alt={label} />
      </div>
      <div className="sym-meta">
        <span className="sym-id">#{String(entry.glyphNumber).padStart(3, '0')}</span>
        {label ? (
          <span className="sym-label">{label}</span>
        ) : (
          <span className="sym-label muted">{word ? 'No meaning' : unknown ? 'Unknown' : 'Unnamed'}</span>
        )}
      </div>
      {entry.keys?.length ? (
        <div className="sym-keys">
          {entry.keys.slice(0, 3).map((key) => (
            <span key={key} className="key-chip">
              {key}
            </span>
          ))}
        </div>
      ) : null}
    </button>
  )
}
