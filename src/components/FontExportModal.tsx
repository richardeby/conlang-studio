import { useEffect, useMemo, useRef, useState } from 'react'
import type { Entry, Project } from '../data/types'
import { DEFAULT_GAP, buildFont, puaCode, suggestSpacing, type BuiltFont, type Spacing } from '../font/build.ts'
import { useStore } from '../state/store'

/**
 * Export font: the spacing is a switch, chosen by looking. Both fonts are built and shown on the
 * same text; the one you pick is downloaded as an .otf.
 */

const MEMORY = 'conlang.fontExport.v1'

interface Remembered {
  spacing?: Spacing
  gap?: number
}

function remembered(projectId: string): Remembered {
  try {
    return (JSON.parse(localStorage.getItem(MEMORY) ?? '{}') as Record<string, Remembered>)[projectId] ?? {}
  } catch {
    return {}
  }
}

function remember(projectId: string, value: Remembered): void {
  try {
    const all = JSON.parse(localStorage.getItem(MEMORY) ?? '{}') as Record<string, Remembered>
    all[projectId] = value
    localStorage.setItem(MEMORY, JSON.stringify(all))
  } catch {
    // Private windows can refuse storage; the choice just isn't remembered.
  }
}

const firstKey = (entry: Entry) => (entry.keys ?? []).map((key) => key.trim()).find((key) => key && !/[\s|]/.test(key))

/** A few words by their Typed as, then letters kept apart by "|" (which shows nothing). */
export function sampleText(entries: Entry[]): string {
  const live = entries.filter((entry) => !entry.deletedAt).sort((a, b) => a.glyphNumber - b.glyphNumber)
  const words = live.filter((entry) => entry.dictionary).map(firstKey).filter((key): key is string => !!key).slice(0, 6)
  const letters = live
    .filter((entry) => !entry.dictionary && !entry.library)
    .map(firstKey)
    .filter((key): key is string => !!key)
    .slice(0, 14)
  const parts = [...words]
  if (letters.length) parts.push(letters.join('|'))
  if (parts.length) return parts.join(' ')
  return live
    .slice(0, 12)
    .map((entry) => String.fromCodePoint(puaCode(entry.glyphNumber)))
    .join('')
}

let faceCount = 0

/** Loads a built font into the page under a fresh name, for the preview. */
async function loadFace(built: BuiltFont): Promise<FontFace> {
  faceCount += 1
  const face = new FontFace(`cls-font-${faceCount}`, built.buffer)
  await face.load()
  document.fonts.add(face)
  return face
}

function download(built: BuiltFont): void {
  const url = URL.createObjectURL(new Blob([built.buffer], { type: 'font/otf' }))
  const link = document.createElement('a')
  link.href = url
  link.download = built.fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** One plain sentence on what goes in and how it types. */
function summary(report: BuiltFont['report']): string {
  const typing = [
    report.words ? `${plural(report.words, 'word')} type as whole words` : '',
    report.longKeys ? `${plural(report.longKeys, 'key')} of two or more letters work` : '',
  ].filter(Boolean)
  return `${plural(report.symbols, 'symbol')} go in, each also at its own code.${typing.length ? ` ${typing.join(', and ')}.` : ''}`.replace(
    /^1 symbol go in/,
    '1 symbol goes in',
  )
}

interface Option {
  built: BuiltFont
  face: FontFace
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 20))

export function FontExportModal({ project, onClose }: { project: Project; onClose: () => void }) {
  const { entries } = useStore()
  const mine = useMemo(() => entries.filter((entry) => entry.projectId === project.id), [entries, project.id])
  const start = useMemo(() => remembered(project.id), [project.id])
  const [spacing, setSpacing] = useState<Spacing>(() => start.spacing ?? suggestSpacing(project, mine))
  const [gap, setGap] = useState(() => start.gap ?? DEFAULT_GAP)
  const [text, setText] = useState(() => sampleText(mine))
  const [squares, setSquares] = useState<Option | null>(null)
  const [fitted, setFitted] = useState<Option | null>(null)
  const [error, setError] = useState('')
  /** Said in the screen, not as a toast: on the folded phone a toast covers these buttons. */
  const [saved, setSaved] = useState('')
  const faces = useRef<FontFace[]>([])

  const keep = (face: FontFace) => {
    faces.current.push(face)
    return face
  }

  // Square cells don't depend on the gap: build them once.
  useEffect(() => {
    let live = true
    void (async () => {
      await pause()
      try {
        const built = buildFont(project, mine, { spacing: 'squares', gap })
        const face = keep(await loadFace(built))
        if (live) setSquares({ built, face })
      } catch (err) {
        if (live) setError((err as Error).message)
      }
    })()
    return () => {
      live = false
    }
  }, [project, mine])

  // Fitted widths follow the gap slider, a moment after it stops.
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const built = buildFont(project, mine, { spacing: 'fitted', gap })
          const face = keep(await loadFace(built))
          if (live) setFitted({ built, face })
        } catch (err) {
          if (live) setError((err as Error).message)
        }
      })()
    }, 220)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [project, mine, gap])

  useEffect(() => {
    remember(project.id, { spacing, gap })
    setSaved('')
  }, [project.id, spacing, gap])

  useEffect(
    () => () => {
      for (const face of faces.current) document.fonts.delete(face)
    },
    [],
  )

  const chosen = spacing === 'squares' ? squares : fitted
  const report = (squares ?? fitted)?.built.report

  const card = (kind: Spacing, title: string, desc: string, option: Option | null) => (
    <label className={`radio-card font-option${spacing === kind ? ' on' : ''}`} data-testid={`font-${kind}`}>
      <input type="radio" name="font-spacing" checked={spacing === kind} onChange={() => setSpacing(kind)} />
      <strong>{title}</strong>
      <span>{desc}</span>
      <div className="font-preview" style={option ? { fontFamily: `"${option.face.family}"` } : undefined} aria-live="polite">
        {option ? text || ' ' : <em className="muted">Building…</em>}
      </div>
    </label>
  )

  return (
    <div className="modal-scrim" onPointerDown={onClose}>
      <div
        className="modal modal-font"
        role="dialog"
        aria-modal="true"
        aria-labelledby="font-export-title"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id="font-export-title">Export font: {project.name}</h2>
        </div>

        <div className="font-body">
          {!mine.some((entry) => !entry.deletedAt) ? (
            <p className="modal-note">Draw some symbols first.</p>
          ) : (
            <>
              <label className="field">
                <span className="field-label">Preview text</span>
                <input
                  className="input"
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  placeholder="Type with your keys"
                  data-testid="font-text"
                />
              </label>

              <fieldset className="radio-set font-options">
                <legend className="field-label">Spacing</legend>
                {card('squares', 'Squares', 'Every symbol the same width, as the Canvas shows them.', squares)}
                {card('fitted', 'Fitted', 'Each symbol as wide as its drawing, plus the gap below.', fitted)}
              </fieldset>

              <label className={`slider-row font-gap${spacing === 'fitted' ? '' : ' disabled'}`}>
                <span>Gap between letters</span>
                <input
                  type="range"
                  min={0}
                  max={30}
                  value={Math.round(gap * 100)}
                  disabled={spacing !== 'fitted'}
                  onChange={(event) => setGap(Number(event.target.value) / 100)}
                  data-testid="font-gap"
                />
                <span className="slider-value">{Math.round(gap * 100)}%</span>
              </label>

              {error ? <p className="font-error">Couldn't build the font: {error}</p> : null}

              {report ? (
                <div className="font-report" data-testid="font-report">
                  <p>{summary(report)}</p>
                  {report.leftOut.length ? (
                    <div>
                      <strong>Left out</strong>
                      <ul>
                        {report.leftOut.map((item) => (
                          <li key={item.number}>
                            #{String(item.number).padStart(3, '0')} {item.label}: {item.reason}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {report.sharedKeys.length ? (
                    <div>
                      <strong>Keys two symbols share</strong> (they type nothing until each has its own):
                      <ul>
                        {report.sharedKeys.map((item) => (
                          <li key={item.key}>
                            "{item.key}": {item.numbers.map((n) => `#${String(n).padStart(3, '0')}`).join(', ')}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {report.phrases.length ? (
                    <p>
                      <strong>Phrases</strong> can't be typed, the same as in the Canvas, but they're in the font:{' '}
                      {report.phrases.map((item) => `"${item.typedAs}"`).join(', ')}.
                    </p>
                  ) : null}
                  {report.untypeable.length ? (
                    <p>
                      <strong>Keys with "|"</strong> can't be typed: {report.untypeable.map((item) => `"${item.key}"`).join(', ')}.
                    </p>
                  ) : null}
                  {report.boxes.length ? (
                    <p>
                      These letters show a box unless they finish a key or a word: <span className="font-boxes">{report.boxes.join(' ')}</span>
                    </p>
                  ) : null}
                  <p className="muted">
                    {__PUBLIC__ ? 'On a computer' : 'On the laptop'}, open the file and press Install. In Word, set Ligatures to Standard (Font, Advanced) so
                    keys like "sh" and words join up. Phones mostly can't install a font for every app.
                  </p>
                </div>
              ) : null}
            </>
          )}
        </div>

        <div className="modal-actions">
          {saved ? (
            <span className="font-saved" role="status" data-testid="font-saved">
              Downloaded {saved}
            </span>
          ) : null}
          <button className="btn ghost" onClick={onClose}>
            Close
          </button>
          <button
            className="btn primary"
            disabled={!chosen}
            data-testid="font-download"
            onClick={() => {
              if (!chosen) return
              download(chosen.built)
              setSaved(chosen.built.fileName)
            }}
          >
            Download font
          </button>
        </div>
      </div>
    </div>
  )
}
