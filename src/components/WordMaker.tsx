import { useMemo, useState } from 'react'
import { storeImage } from '../data/assets'
import type { Entry, Visual } from '../data/types'
import { dictionaryOf, hasCurves } from '../domain/dictionary'
import type { VectorGlyph } from '../glyph/types'
import { readVector } from '../glyph/vector'
import { layoutParts } from '../glyph/words'
import { useStore } from '../state/store'
import { GlyphEditor, type DrawingResult } from './GlyphEditor'
import { PartPicker, tileLabel } from './PartPicker'

export type MakerMode = 'word' | 'phrase'

/** The parts' own curves, laid side by side: copies, so the letters themselves never change. */
function startFrom(parts: Entry[]): VectorGlyph {
  const vectors = parts
    .map((entry) => (entry.visual.kind === 'stroke' ? readVector(entry.visual.vector) : null))
    .filter((vector): vector is VectorGlyph => vector !== null)
  return layoutParts(vectors)
}

/**
 * Making a word or a phrase for the Dictionary: pick its parts in order (letters
 * for a word, dictionary words for a phrase), then reshape copies of them in the drawing editor,
 * with Select, Break, merge and everything else. It is saved with every field blank. From the
 * Canvas, `parts` are the selected glyphs and the picker is skipped.
 */
export function WordMaker({
  mode,
  parts,
  onClose,
  onSaved,
}: {
  mode: MakerMode
  parts?: Entry[]
  onClose: () => void
  onSaved?: (entry: Entry) => void
}) {
  const { entries, actions } = useStore()
  const words = useMemo(() => dictionaryOf(entries), [entries])
  const [picked, setPicked] = useState<Entry[]>(() => (parts ?? []).filter(hasCurves))
  const [start, setStart] = useState<VectorGlyph | null>(() => (parts ? startFrom(parts.filter(hasCurves)) : null))

  const noun = mode === 'phrase' ? 'phrase' : 'word'
  const title = `New ${noun}`

  const save = async ({ blob, vector, added }: DrawingResult) => {
    try {
      const asset = await storeImage(blob)
      const visual: Visual = { kind: 'stroke', assetId: asset.hash, vector }
      // Its letters, in order, then any letters added while it was being drawn.
      const from = [...picked.map((part) => part.id), ...added]
      const entry = await actions.addEntry(visual, { section: 'dictionary', ...(from.length ? { derivedFrom: from } : {}) })
      if (entry) onSaved?.(entry)
      onClose()
    } catch (error) {
      actions.notify((error as Error).message, 'error')
    }
  }

  if (start) {
    const madeFrom = picked.map(tileLabel).join(' · ')
    return (
      <GlyphEditor
        title={title}
        subtitle={madeFrom ? `Made from ${madeFrom}` : undefined}
        initial={start.strokes.length ? start : undefined}
        newSymbol
        saveLabel={`Save ${noun}`}
        startTool={start.strokes.length ? 'select' : 'draw'}
        // From the picker, closing the drawing goes back to the picker; from the Canvas, it ends.
        onClose={() => (parts ? onClose() : setStart(null))}
        onSave={save}
      />
    )
  }

  return (
    <PartPicker
      title={title}
      note={
        <>
          {mode === 'phrase' ? 'Tap the words of the phrase in order' : 'Tap its letters in order'}, then shape them in
          the drawing editor. You get copies: your {mode === 'phrase' ? 'words' : 'letters'} stay as they are.
        </>
      }
      startTab={mode === 'phrase' && words.length ? 'words' : 'letters'}
      initial={picked}
      testId="word-maker"
      actionTestId="maker-start"
      actionLabel={(count) => (count ? 'Start drawing' : 'Draw from scratch')}
      allowEmpty
      typePlaceholder={mode === 'phrase' ? 'or type it' : 'or type its letters'}
      onCancel={onClose}
      onDone={(chosen) => {
        setPicked(chosen)
        setStart(startFrom(chosen))
      }}
    />
  )
}
