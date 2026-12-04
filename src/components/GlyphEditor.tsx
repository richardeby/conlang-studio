import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { Drawing, TouchDrawing, rawStroke, type PointerPoint } from '../glyph/engine/drawing.mjs'
import { canRemovePoint, knots, nearestSegment, type EditAction } from '../glyph/engine/edit.mjs'
import { cutStroke, type Spot } from '../glyph/cut'
import { isFillable } from '../glyph/engine/fill.mjs'
import { evaluate } from '../glyph/engine/geometry.mjs'
import { exportPNG, glyphPaths, paintSmartGuides, renderGlyph, smartGuides } from '../glyph/engine/renderer.mjs'
import {
  boundsOf,
  deletePicked,
  duplicatePicked,
  flipPicked,
  isWholePiece,
  mergePicked,
  pieceOf,
  splitPicked,
  strokeAt,
  strokesIn,
  transformPicked,
  widthPicked,
  withMates,
  type Box,
  type Move,
} from '../glyph/arrange'
import { circle, rectangle, square, triangle } from '../glyph/engine/shapes.mjs'
import { readKeepEven, readSnap, writeKeepEven, writeSnap } from '../glyph/engine/storage.mjs'
import { askConfirm } from '../public/confirm'
import type {
  BrushCap,
  BrushPreset,
  EngineGlyph,
  GPoint,
  Guides,
  Segment,
  ShapeKind,
  Smoothing,
  Stroke,
  Tool,
  VectorGlyph,
  View,
} from '../glyph/types'
import { DEFAULT_COLOUR, compactGlyph, readVector, toEngineGlyph, vectorKey } from '../glyph/vector'
import { layoutGroups } from '../glyph/words'
import type { Entry } from '../data/types'
import { Close, Eraser, LineTool, More, Nodes, Pen, RedoArrow, SelectBox, Shapes, Trash, UndoArrow } from './icons'
import { PartPicker } from './PartPicker'

/**
 * The Draw tool: Glyph Pad's editor inside ConLang. The engine (src/glyph/engine) is
 * Glyph Pad's own code, unchanged; this file is only the screen around it.
 */

export interface DrawingResult {
  blob: Blob
  vector: VectorGlyph
  /**
   * Symbols brought in with "Add letters" whose strokes are still in the drawing, in the order they
   * were added (repeats kept). The caller adds them to "Made from".
   */
  added: string[]
}

/** Degrees kept within -180..180, so the Rotate slider can always show them. */
const wrapDegrees = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180

// ---------- remembered settings (per device) ----------

const SETTINGS_KEY = 'conlang.glyphEditor.v1'
const PRESETS: BrushPreset[] = ['Even', 'Taper', 'Taper start', 'Taper end', 'Brush']
const SMOOTHING: Smoothing[] = ['Loose', 'Normal', 'Tight']
const SHAPES: { kind: ShapeKind; label: string }[] = [
  { kind: 'circle', label: 'Circle' },
  { kind: 'square', label: 'Square' },
  { kind: 'rectangle', label: 'Rectangle' },
  { kind: 'triangle', label: 'Triangle' },
]

interface EditorSettings {
  smoothing: Smoothing
  baseWidth: number
  preset: BrushPreset
  cap: BrushCap
  shape: ShapeKind
  guides: Guides
}

// 16 matches the old Draw tool: thick enough to read in the small library tiles.
const DEFAULTS: EditorSettings = {
  smoothing: 'Normal',
  baseWidth: 16,
  preset: 'Even',
  cap: 'round',
  shape: 'circle',
  guides: {},
}

function readSettings(): EditorSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as Partial<EditorSettings> | null
    if (!raw || typeof raw !== 'object') return DEFAULTS
    const width = Number(raw.baseWidth)
    return {
      smoothing: SMOOTHING.includes(raw.smoothing as Smoothing) ? (raw.smoothing as Smoothing) : DEFAULTS.smoothing,
      baseWidth: Number.isFinite(width) ? Math.min(64, Math.max(1, Math.round(width))) : DEFAULTS.baseWidth,
      preset: PRESETS.includes(raw.preset as BrushPreset) ? (raw.preset as BrushPreset) : DEFAULTS.preset,
      cap: raw.cap === 'flat' ? 'flat' : 'round',
      shape: SHAPES.some((s) => s.kind === raw.shape) ? (raw.shape as ShapeKind) : DEFAULTS.shape,
      guides: {
        centre: raw.guides?.centre === true,
        grid: raw.guides?.grid === true,
        safe: raw.guides?.safe === true,
      },
    }
  } catch {
    return DEFAULTS
  }
}

function writeSettings(settings: EditorSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  } catch {
    /* storage blocked: the live settings still work */
  }
}

// ---------- layout: whichever arrangement gives the bigger canvas ----------

const PANEL = 340
const CONTEXT_ROW = 44
const TOOL_ROW = 50

interface Layout {
  mode: 'wide' | 'narrow'
  side: number
}

function chooseLayout(width: number, height: number): Layout {
  const wide = Math.min(height - 2 * 12, width - PANEL - 3 * 12)
  const narrow = Math.min(width - 2 * 8, height - CONTEXT_ROW - TOOL_ROW - 4 * 8)
  return wide >= narrow
    ? { mode: 'wide', side: Math.max(120, Math.floor(wide)) }
    : { mode: 'narrow', side: Math.max(120, Math.floor(narrow)) }
}

// ---------- canvas marks (display only, never saved) ----------

function traceSegment(ctx: CanvasRenderingContext2D, segment: Segment, map: (p: GPoint) => GPoint) {
  const a = map(segment.start)
  const b = map(segment.end)
  ctx.moveTo(a.x, a.y)
  if (segment.type === 'cubic') {
    const c1 = map(segment.c1)
    const c2 = map(segment.c2)
    ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, b.x, b.y)
  } else {
    ctx.lineTo(b.x, b.y)
  }
}

/** Glyph Pad's point and handle marks (edit-display.mjs), plus the segment Add point will split. */
function paintEditMarks(canvas: HTMLCanvasElement, input: TouchDrawing) {
  const editor = input.editor
  const stroke = editor.stroke
  if (input.tool !== 'edit' || !stroke) return
  const ctx = canvas.getContext('2d')
  const size = canvas.getBoundingClientRect().width
  if (!ctx || !size) return
  const k = size / 512
  const v = input.view
  const map = (p: GPoint) => ({ x: (p.x * v.scale + v.x) * k, y: (p.y * v.scale + v.y) * k })
  ctx.save()
  ctx.setTransform(canvas.width / size, 0, 0, canvas.height / size, 0, 0)
  const selection = editor.selection
  const segment = selection.segment !== null ? stroke.segments[selection.segment] : undefined
  if (segment) {
    ctx.strokeStyle = '#f0b64a'
    ctx.lineWidth = 3
    ctx.beginPath()
    traceSegment(ctx, segment, map)
    ctx.stroke()
    if (selection.t !== null) {
      const p = map(evaluate(segment, selection.t))
      ctx.fillStyle = '#f0b64a'
      ctx.beginPath()
      ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  ctx.strokeStyle = '#9b87ff'
  ctx.lineWidth = 2
  for (const h of editor.handles()) {
    const p = map(h.point)
    ctx.beginPath()
    if (h.kind === 'handle' && h.anchor) {
      const a = map(h.anchor)
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(p.x, p.y)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(p.x, p.y - 7)
      ctx.lineTo(p.x + 7, p.y)
      ctx.lineTo(p.x, p.y + 7)
      ctx.lineTo(p.x - 7, p.y)
      ctx.closePath()
    } else {
      ctx.arc(p.x, p.y, 8, 0, Math.PI * 2)
    }
    ctx.fillStyle = h.kind === 'point' && selection.point === h.index ? '#9b87ff' : '#13131b'
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
}

/** The Select tool's marks: picked strokes in purple inside a dashed box, and the box being dragged. */
function paintPicked(canvas: HTMLCanvasElement, view: View, strokes: Stroke[], picked: number[], dragging?: Box) {
  if (!picked.length && !dragging) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.save()
  ctx.setTransform(canvas.width / 512, 0, 0, canvas.height / 512, 0, 0)
  ctx.translate(view.x, view.y)
  ctx.scale(view.scale, view.scale)
  const unit = 1 / view.scale
  if (picked.length) {
    ctx.fillStyle = '#9b87ff'
    for (const index of picked) {
      const stroke = strokes[index]
      if (!stroke) continue
      try {
        for (const path of glyphPaths({ colour: '#9b87ff', strokes: [stroke] }).paths) if (path) ctx.fill(new Path2D(path))
      } catch {
        /* marks are never worth an error */
      }
    }
    const box = boundsOf(strokes, picked)
    if (box) {
      const pen = Math.max(...picked.map((index) => strokes[index]?.width.baseWidth ?? 0))
      const pad = pen / 2 + 8 * unit
      ctx.strokeStyle = '#9b87ff'
      ctx.lineWidth = 1.5 * unit
      ctx.setLineDash([6 * unit, 5 * unit])
      ctx.strokeRect(box.x0 - pad, box.y0 - pad, box.x1 - box.x0 + 2 * pad, box.y1 - box.y0 + 2 * pad)
    }
  }
  if (dragging) {
    const x = Math.min(dragging.x0, dragging.x1)
    const y = Math.min(dragging.y0, dragging.y1)
    const w = Math.abs(dragging.x1 - dragging.x0)
    const h = Math.abs(dragging.y1 - dragging.y0)
    ctx.fillStyle = 'rgba(240, 182, 74, 0.08)'
    ctx.fillRect(x, y, w, h)
    ctx.strokeStyle = '#f0b64a'
    ctx.lineWidth = 1.5 * unit
    ctx.setLineDash([5 * unit, 4 * unit])
    ctx.strokeRect(x, y, w, h)
  }
  ctx.restore()
}

/** Break (in Edit): the stroke being cut, its two cut spots, and which way round for a closed shape. */
interface CutState {
  stroke: number
  a?: Spot
  b?: Spot
  otherSide: boolean
}

/** Break's marks: the section that will be removed in red, and the cut spots. */
function paintCut(canvas: HTMLCanvasElement, view: View, strokes: Stroke[], cut: CutState) {
  const stroke = strokes[cut.stroke]
  const ctx = canvas.getContext('2d')
  if (!stroke || !ctx) return
  ctx.save()
  ctx.setTransform(canvas.width / 512, 0, 0, canvas.height / 512, 0, 0)
  ctx.translate(view.x, view.y)
  ctx.scale(view.scale, view.scale)
  const unit = 1 / view.scale
  if (cut.a && cut.b) {
    const result = cutStroke(stroke, cut.a, cut.b, cut.otherSide)
    if (result) {
      ctx.fillStyle = '#ff6b6b'
      try {
        for (const path of glyphPaths({ colour: '#ff6b6b', strokes: [result.removed] }).paths) if (path) ctx.fill(new Path2D(path))
      } catch {
        /* marks are never worth an error */
      }
    }
  }
  for (const spot of [cut.a, cut.b]) {
    if (!spot) continue
    const segment = stroke.segments[spot.index]
    if (!segment) continue
    const p = evaluate(segment, spot.t)
    ctx.beginPath()
    ctx.arc(p.x, p.y, 9 * unit, 0, Math.PI * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.lineWidth = 3 * unit
    ctx.strokeStyle = '#ff6b6b'
    ctx.stroke()
  }
  ctx.restore()
}

/** What one touch is doing in the Select tool (and in Break). */
interface SelectTouch {
  pointers: Map<number, PointerPoint>
  mode: 'pending' | 'box' | 'move' | 'gesture' | 'ignore'
  start: PointerPoint
  startQ: GPoint
  hit: number | null
  onPicked: boolean
  box?: Box
  before?: EngineGlyph
  anchor?: { x: number; y: number; d: number }
  startView?: View
}

/** Two fingers' midpoint (512 units) and spread: the same numbers Glyph Pad's engine pans and zooms with. */
function pairOf(pointers: Map<number, PointerPoint>, size: number) {
  const [a, b] = [...pointers.values()]
  return { x: ((a.x + b.x) * 256) / size, y: ((a.y + b.y) * 256) / size, d: Math.hypot(a.x - b.x, a.y - b.y) }
}

const newPieceId = () => `piece-${Math.random().toString(36).slice(2, 10)}`

// ---------- a slider that records one undo step per change, not per tick ----------

function CommitRange({
  label,
  value,
  min,
  max,
  step = 1,
  disabled = false,
  suffix = '',
  testId,
  format,
  active = false,
  onPress,
  onRelease,
  onLive,
  onCommit,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  disabled?: boolean
  suffix?: string
  testId?: string
  /** How the value reads beside the label (default: the number itself). */
  format?: (value: number) => string
  /** A finger (or the mouse) is on this slider right now. */
  active?: boolean
  onPress?: () => void
  onRelease?: () => void
  onLive?: (value: number) => void
  onCommit: (value: number) => void
}) {
  const ref = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<number | null>(null)
  const commitRef = useRef(onCommit)
  commitRef.current = onCommit
  const releaseRef = useRef(onRelease)
  releaseRef.current = onRelease

  useEffect(() => {
    const element = ref.current
    if (!element) return
    // The native change event fires once, on release; React's onChange fires on every tick.
    const onChange = () => {
      const next = Number(element.value)
      setDraft(null)
      commitRef.current(next)
      releaseRef.current?.()
    }
    element.addEventListener('change', onChange)
    return () => element.removeEventListener('change', onChange)
  }, [])

  const shown = draft ?? value
  return (
    <label className={`ge-range${disabled ? ' off' : ''}${active ? ' active' : ''}`}>
      <span>
        {label} · <output>{format ? format(shown) : step < 1 ? shown.toFixed(2) : shown}</output>
        {suffix}
      </span>
      <input
        ref={ref}
        type="range"
        min={min}
        max={max}
        step={step}
        value={shown}
        disabled={disabled}
        data-testid={testId}
        onPointerDown={() => onPress?.()}
        onPointerUp={() => onRelease?.()}
        onPointerCancel={() => onRelease?.()}
        onLostPointerCapture={() => onRelease?.()}
        onBlur={() => onRelease?.()}
        onChange={(event) => {
          // React also calls this for the native "change" on release, after the listener above has
          // committed and cleared the draft; taking it here would leave a stale draft showing.
          if (event.nativeEvent.type === 'change') return
          const next = Number(event.target.value)
          setDraft(next)
          onLive?.(next)
        }}
      />
    </label>
  )
}

// ---------- the editor ----------

export function GlyphEditor({
  title,
  subtitle,
  initial,
  newSymbol = false,
  startTool = 'draw',
  saveLabel = 'Save symbol',
  trace,
  onClose,
  onSave,
}: {
  title: string
  subtitle?: string
  /** The curves to reopen ("Edit drawing"). Absent for a new drawing. */
  initial?: VectorGlyph
  /**
   * `initial` is the starting point of a new symbol (a word laid out from its letters), not an
   * existing drawing: saving it unchanged still saves it.
   */
  newSymbol?: boolean
  /** The tool to open on (a new word opens on Select, to move its letters). */
  startTool?: Tool
  /** The save button's words ("Save word" for the Dictionary). */
  saveLabel?: string
  /** A picture to draw over, shown faintly. It is never part of the saved symbol. */
  trace?: string
  onClose: () => void
  onSave: (result: DrawingResult) => Promise<void>
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [settings, setSettings] = useState(readSettings)
  const [tool, setTool] = useState<Tool>(startTool)
  const [snap, setSnapState] = useState(readSnap)
  const [keepEven, setKeepEvenState] = useState(readKeepEven)
  const [moreOpen, setMoreOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [layout, setLayout] = useState<Layout>({ mode: 'wide', side: 400 })
  const [, bump] = useReducer((n: number) => n + 1, 0)
  // Select tool: which strokes are picked (indexes), and what the current touch is doing.
  const [picked, setPickedState] = useState<number[]>([])
  const pickedRef = useRef<number[]>([])
  // The Size and Rotate sliders show the change since these strokes were picked (100%, 0° at pick).
  const [turn, setTurn] = useState({ scale: 1, angle: 0 })
  const setPicked = useCallback((next: number[]) => {
    pickedRef.current = next
    setPickedState(next)
    setTurn({ scale: 1, angle: 0 })
  }, [])
  // On the folded phone the More panel covers the drawing; while a finger is on one of its sliders,
  // the panel steps aside and only that slider stays, so the change can be watched live.
  const [sliding, setSliding] = useState<string | null>(null)
  const fade = (key: string) => ({
    active: sliding === key,
    onPress: () => setSliding(key),
    onRelease: () => setSliding((now) => (now === key ? null : now)),
  })
  /** While a slider is being dragged: the drawing as it was when the drag began. */
  const slideRef = useRef<{ before: EngineGlyph; scale: number; angle: number } | null>(null)
  // Add letters: the picker, and which letters came in with which tag (for "Made from").
  const [addingLetters, setAddingLettersState] = useState(false)
  const addingRef = useRef(false)
  const setAddingLetters = useCallback((open: boolean) => {
    addingRef.current = open
    setAddingLettersState(open)
  }, [])
  const addedRef = useRef<{ tag: string; entryId: string }[]>([])
  const toolRef = useRef<Tool>(startTool)
  const selectTouch = useRef<SelectTouch | null>(null)
  // Break, inside Edit: marking two spots on the selected stroke.
  const [cut, setCutState] = useState<CutState | null>(null)
  const cutRef = useRef<CutState | null>(null)
  const setCut = useCallback((next: CutState | null) => {
    cutRef.current = next
    setCutState(next)
  }, [])
  const [cutMissed, setCutMissed] = useState(false)
  const selectPointerRef = useRef<(event: PointerEvent, p: PointerPoint, size: number) => void>(() => undefined)

  const guidesRef = useRef(settings.guides)
  guidesRef.current = settings.guides
  const signatureRef = useRef('')
  /** True while one colour pick is in progress (see setColour). */
  const colourPick = useRef(false)
  const colourInputRef = useRef<HTMLInputElement>(null)
  const initialKey = useRef<string | null>(null)
  if (initialKey.current === null) initialKey.current = vectorKey(toEngineGlyph(initial))

  const paintRef = useRef<() => void>(() => undefined)
  const changedRef = useRef<() => void>(() => undefined)
  const engine = useRef<{ model: Drawing; input: TouchDrawing } | null>(null)
  if (!engine.current) {
    const model = new Drawing({ glyph: toEngineGlyph(initial) })
    const input = new TouchDrawing(model, {
      changed: () => changedRef.current(),
      paint: () => paintRef.current(),
    })
    input.shapeFactory = { circle, square, rectangle, triangle }
    input.snap = readSnap()
    input.keepEven = readKeepEven()
    input.tool = startTool
    engine.current = { model, input }
  }
  const { model, input } = engine.current
  // Development builds only: lets the checks in tools/ read the engine's state.
  if (import.meta.env.DEV) (window as unknown as { __glyphEditor?: unknown }).__glyphEditor = engine.current

  // New strokes use the current brush. The engine copies it at touch-down.
  input.smoothing = settings.smoothing
  input.width = { baseWidth: settings.baseWidth, preset: settings.preset, cap: settings.cap }
  input.shape = settings.shape

  /** Re-render the controls only when something they show has changed. */
  const sync = useCallback(() => {
    const { model: m, input: i } = engine.current!
    const stroke = i.editor.stroke
    const sel = i.editor.selection
    const zoomed = i.view.scale !== 1 || i.view.x !== 0 || i.view.y !== 0
    const signature = [
      m.past.length,
      m.future.length,
      m.glyph.strokes.length,
      m.glyph.colour,
      m.draft ? 1 : 0,
      sel.stroke,
      sel.point,
      sel.segment,
      zoomed ? 1 : 0,
      stroke
        ? JSON.stringify([
            stroke.fill === true,
            stroke.closed,
            stroke.width?.baseWidth,
            stroke.segments.length,
            sel.segment !== null ? stroke.segments[sel.segment]?.type : '',
            sel.point !== null ? knots(stroke)[sel.point]?.widthFactor ?? 1 : '',
          ])
        : '',
    ].join('|')
    if (signature !== signatureRef.current) {
      signatureRef.current = signature
      bump()
    }
  }, [])

  const paint = useCallback(() => {
    const canvas = canvasRef.current
    const { model: m, input: i } = engine.current!
    if (canvas) {
      const bounds = canvas.getBoundingClientRect()
      const width = Math.max(1, Math.round(bounds.width * devicePixelRatio))
      const height = Math.max(1, Math.round(bounds.height * devicePixelRatio))
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      let value = m.glyph
      if (i.shapePreview) value = { ...value, strokes: [...value.strokes, i.shapePreview] }
      if (m.draft) {
        const d = m.draft
        const points = d.tool === 'line' && d.points.length > 1 ? [d.points[0], d.points[d.points.length - 1]] : d.points
        value = { ...value, strokes: [...value.strokes, rawStroke(points, d.width)] }
      }
      renderGlyph(canvas, value, { view: i.view, guides: guidesRef.current })
      paintEditMarks(canvas, i)
      if (toolRef.current === 'select') paintPicked(canvas, i.view, m.glyph.strokes, pickedRef.current, selectTouch.current?.box)
      if (cutRef.current) paintCut(canvas, i.view, m.glyph.strokes, cutRef.current)
      paintSmartGuides(canvas, i.snap ? smartGuides(i.activeSnap, m.glyph.colour ?? DEFAULT_COLOUR) : [], i.view)
    }
    sync()
  }, [sync])

  paintRef.current = paint
  changedRef.current = () => {
    colourPick.current = false
    sync()
  }

  useEffect(() => {
    const element = colourInputRef.current
    if (!element) return
    const end = () => {
      colourPick.current = false
    }
    element.addEventListener('change', end)
    return () => element.removeEventListener('change', end)
  }, [])

  // ----- layout -----
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (!body) return
    const measure = () => {
      const next = chooseLayout(body.clientWidth, body.clientHeight)
      setLayout((prev) => (prev.mode === next.mode && prev.side === next.side ? prev : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(body)
    return () => observer.disconnect()
  }, [])

  // ----- pointer input: the same wiring as Glyph Pad's app.mjs -----
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const { input: i } = engine.current!
    const position = (event: PointerEvent) => {
      const r = canvas.getBoundingClientRect()
      return { p: { x: event.clientX - r.left, y: event.clientY - r.top, time: event.timeStamp }, size: r.width }
    }
    const onPointer = (event: PointerEvent) => {
      // A stylus draws like a finger (no pressure). Only the left mouse button draws.
      if (event.pointerType === 'mouse' && event.button > 0) return
      event.preventDefault()
      const { p, size } = position(event)
      if (toolRef.current === 'select' || cutRef.current) {
        // Select and Break are ConLang's own: Glyph Pad's engine never sees these touches.
        if (event.type === 'pointerdown') {
          try {
            canvas.setPointerCapture(event.pointerId)
          } catch {
            /* capture is a nicety */
          }
        }
        selectPointerRef.current(event, p, size)
        return
      }
      if (event.type === 'pointerdown') {
        try {
          canvas.setPointerCapture(event.pointerId)
        } catch {
          /* capture is a nicety */
        }
        i.down(event.pointerId, p, size)
      } else if (event.type === 'pointermove') {
        const events = event.getCoalescedEvents?.() ?? []
        for (const e of events.length ? events : [event]) i.move(event.pointerId, position(e).p, size)
      } else {
        i.up(event.pointerId, p, size, event.type === 'pointercancel')
      }
    }
    const onTouchCancel = () => {
      if (i.shapeDrag) {
        i.cancelShape()
        i.pointers.clear()
        paintRef.current()
      }
    }
    const onLostCapture = (event: PointerEvent) => {
      if (toolRef.current === 'select' || cutRef.current) {
        const touch = selectTouch.current
        const last = touch?.pointers.get(event.pointerId)
        if (last) {
          selectPointerRef.current(new PointerEvent('pointercancel', { pointerId: event.pointerId }), last, canvas.getBoundingClientRect().width)
        }
        return
      }
      const p = i.pointers.get(event.pointerId)
      if (p) i.up(event.pointerId, p, canvas.getBoundingClientRect().width, true)
    }
    const types = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const
    for (const type of types) canvas.addEventListener(type, onPointer)
    canvas.addEventListener('touchcancel', onTouchCancel)
    canvas.addEventListener('lostpointercapture', onLostCapture)
    const repaint = () => paintRef.current()
    const observer = new ResizeObserver(repaint)
    observer.observe(canvas)
    window.addEventListener('resize', repaint)
    return () => {
      for (const type of types) canvas.removeEventListener(type, onPointer)
      canvas.removeEventListener('touchcancel', onTouchCancel)
      canvas.removeEventListener('lostpointercapture', onLostCapture)
      observer.disconnect()
      window.removeEventListener('resize', repaint)
    }
  }, [])

  useEffect(() => {
    paint()
  }, [paint, tool, settings.guides, layout])

  // ----- actions (each mirrors Glyph Pad's app.mjs) -----
  const settle = () => {
    input.cancelShape()
    input.editor.finish()
    input.editor.clear()
    model.commit()
    input.pointers.clear()
    input.gesture = false
  }

  const chooseTool = (next: Tool) => {
    colourPick.current = false
    input.editor.finish()
    input.editor.clear()
    input.cancelShape()
    input.tool = next
    toolRef.current = next
    selectTouch.current = null
    setPicked([])
    setCut(null)
    setTool(next)
    paint()
  }

  const undo = () => {
    colourPick.current = false
    setPicked([])
    setCut(null)
    input.editor.finish()
    input.editor.clear()
    model.commit()
    model.undo()
    paint()
  }

  const redo = () => {
    colourPick.current = false
    setPicked([])
    setCut(null)
    input.editor.finish()
    input.editor.clear()
    model.redo()
    paint()
  }

  const edit = (action: EditAction, args?: Record<string, unknown>) => {
    colourPick.current = false
    input.editor.apply(action, args)
    paint()
  }

  // ----- the Select tool -----
  /** One undo step that changes the picked strokes; `next` is the new pick (default: unchanged). */
  const arrange = (change: (strokes: Stroke[]) => Stroke[], next?: (strokes: Stroke[]) => number[]) => {
    colourPick.current = false
    model.change((glyph) => {
      glyph.strokes = change(glyph.strokes)
    })
    if (next) setPicked(next(model.glyph.strokes))
    paint()
  }
  const movePicked = (move: Move) => arrange((strokes) => transformPicked(strokes, pickedRef.current, move))
  const flipPick = (axis: 'h' | 'v') => arrange((strokes) => flipPicked(strokes, pickedRef.current, axis))
  const mergePick = () => {
    const pick = pickedRef.current
    arrange((strokes) => mergePicked(strokes, pick, newPieceId()), (strokes) => withMates(strokes, pick))
  }
  const splitPick = () => arrange((strokes) => splitPicked(strokes, pickedRef.current))
  const copyPick = () => {
    const result = duplicatePicked(model.glyph.strokes, pickedRef.current, newPieceId)
    arrange(() => result.strokes, () => result.picked)
  }
  const deletePick = () => arrange((strokes) => deletePicked(strokes, pickedRef.current), () => [])
  const widthPick = (value: number) => arrange((strokes) => widthPicked(strokes, pickedRef.current, value))

  // Smaller / Larger / Rotate ±15° move the sliders too, so both always agree.
  const nudgeScale = (factor: number) => {
    movePicked({ scale: factor })
    setTurn((now) => ({ ...now, scale: now.scale * factor }))
  }
  const nudgeAngle = (degrees: number) => {
    movePicked({ angle: (degrees * Math.PI) / 180 })
    setTurn((now) => ({ ...now, angle: wrapDegrees(now.angle + degrees) }))
  }
  /** The move from where the slider began to `to` (a size factor, or degrees). */
  const slideMove = (from: { scale: number; angle: number }, to: { scale?: number; angle?: number }): Move =>
    to.scale !== undefined ? { scale: to.scale / from.scale } : { angle: (((to.angle ?? from.angle) - from.angle) * Math.PI) / 180 }
  /** While dragging a slider: the picked strokes follow live, with no undo step yet. */
  const slideLive = (to: { scale?: number; angle?: number }) => {
    if (!slideRef.current) slideRef.current = { before: model.glyph, scale: turn.scale, angle: turn.angle }
    const start = slideRef.current
    model.glyph = { ...start.before, strokes: transformPicked(start.before.strokes, pickedRef.current, slideMove(start, to)) }
    paint()
  }
  /** On release: one undo step for the whole slide. */
  const slideCommit = (to: { scale?: number; angle?: number }) => {
    const start = slideRef.current ?? { before: model.glyph, scale: turn.scale, angle: turn.angle }
    slideRef.current = null
    const moved = transformPicked(start.before.strokes, pickedRef.current, slideMove(start, to))
    model.glyph = start.before
    colourPick.current = false
    if (moved !== start.before.strokes) {
      model.change((glyph) => {
        glyph.strokes = moved
      })
    }
    setTurn((now) => ({ scale: to.scale ?? now.scale, angle: to.angle ?? now.angle }))
    paint()
  }

  // ----- Add letters (duplicate E, then bring in the D to make "ED") -----
  /** Copies of the picked letters come in on top, full size, picked and ready to move. One undo step. */
  const addLetters = (parts: Entry[]) => {
    setAddingLetters(false)
    const usable = parts
      .map((entry) => ({ entry, vector: entry.visual.kind === 'stroke' ? readVector(entry.visual.vector) : null }))
      .filter((item): item is { entry: Entry; vector: VectorGlyph } => item.vector !== null)
    if (!usable.length) return
    const groups = layoutGroups(usable.map((item) => item.vector), newPieceId)
    const incoming: Stroke[] = []
    usable.forEach((item, index) => {
      const tag = `added-${addedRef.current.length}-${Math.random().toString(36).slice(2, 7)}`
      addedRef.current.push({ tag, entryId: item.entry.id })
      incoming.push(...groups[index].map((stroke) => ({ ...stroke, added: tag })))
    })
    if (!incoming.length) return
    chooseTool('select')
    const from = model.glyph.strokes.length
    arrange(
      (strokes) => [...strokes, ...incoming],
      (strokes) => strokes.map((_, index) => index).filter((index) => index >= from),
    )
  }

  selectPointerRef.current = (event, p, size) => {
    const { model: m, input: i } = engine.current!
    const t = selectTouch.current
    if (event.type === 'pointerdown') {
      if (!t) {
        const q = i.map(p, size)
        const hit = strokeAt(m.glyph.strokes, q, (10 * 512) / size / i.view.scale)
        const onPicked = hit !== null && pickedRef.current.includes(hit)
        selectTouch.current = {
          pointers: new Map([[event.pointerId, p]]),
          mode: 'pending',
          start: p,
          startQ: q,
          hit,
          onPicked,
          before: onPicked ? structuredClone(m.glyph) : undefined,
        }
        return
      }
      // A second finger pans and zooms, as in every other tool; whatever the first was doing stops.
      t.pointers.set(event.pointerId, p)
      if (t.pointers.size >= 2 && t.mode !== 'gesture') {
        if (t.mode === 'move' && t.before) m.glyph = t.before
        t.mode = 'gesture'
        t.box = undefined
        t.anchor = pairOf(t.pointers, size)
        t.startView = { ...i.view }
        paint()
      }
      return
    }
    if (!t || !t.pointers.has(event.pointerId)) return
    if (event.type === 'pointermove') {
      t.pointers.set(event.pointerId, p)
      if (t.mode === 'gesture') {
        if (t.pointers.size >= 2 && t.anchor && t.startView) {
          const now = pairOf(t.pointers, size)
          const a = t.anchor
          const v = t.startView
          const scale = Math.max(0.25, Math.min(8, v.scale * (a.d ? now.d / a.d : 1)))
          i.view = { scale, x: now.x - ((a.x - v.x) * scale) / v.scale, y: now.y - ((a.y - v.y) * scale) / v.scale }
          paint()
        }
        return
      }
      if (t.mode === 'pending' && Math.hypot(p.x - t.start.x, p.y - t.start.y) > 6) t.mode = cutRef.current ? 'ignore' : t.onPicked ? 'move' : 'box'
      const q = i.map(p, size)
      if (t.mode === 'box') {
        t.box = { x0: t.startQ.x, y0: t.startQ.y, x1: q.x, y1: q.y }
        paint()
      } else if (t.mode === 'move' && t.before) {
        m.glyph = { ...t.before, strokes: transformPicked(t.before.strokes, pickedRef.current, { dx: q.x - t.startQ.x, dy: q.y - t.startQ.y }) }
        paint()
      }
      return
    }
    // lifted, or cancelled
    t.pointers.delete(event.pointerId)
    if (t.mode === 'gesture') {
      if (!t.pointers.size) selectTouch.current = null
      paint()
      return
    }
    selectTouch.current = null
    const strokes = m.glyph.strokes
    const breaking = cutRef.current
    if (breaking) {
      if (event.type === 'pointerup' && t.mode === 'pending') {
        const target = strokes[breaking.stroke]
        const q = i.map(p, size)
        const nearest = target ? nearestSegment(target, q) : null
        const reach = (16 * 512) / size / i.view.scale + (target?.width.baseWidth ?? 8) / 2
        if (!target || !nearest || nearest.distance > reach) {
          setCutMissed(true)
        } else {
          setCutMissed(false)
          const spot = { index: nearest.index, t: nearest.t }
          // A second tap on the start spot (a double tap) is not the end: keep waiting for the end.
          const start = breaking.a && !breaking.b ? evaluate(target.segments[breaking.a.index], breaking.a.t) : null
          const here = evaluate(target.segments[spot.index], spot.t)
          const repeat = start !== null && (Math.hypot(here.x - start.x, here.y - start.y) * size * i.view.scale) / 512 < 8
          // First tap: where the cut starts; second: where it ends; a third starts over.
          if (!repeat) setCut(!breaking.a || breaking.b ? { ...breaking, a: spot, b: undefined } : { ...breaking, b: spot })
        }
      }
      paint()
      return
    }
    if (event.type === 'pointercancel') {
      if (t.mode === 'move' && t.before) m.glyph = t.before
    } else if (t.mode === 'move' && t.before) {
      // One undo step for the whole drag.
      const moved = m.glyph
      m.glyph = t.before
      if (moved !== t.before) {
        m.change((glyph) => {
          glyph.strokes = moved.strokes
        })
      }
    } else if (t.mode === 'box' && t.box) {
      const inside = withMates(strokes, strokesIn(strokes, t.box))
      setPicked([...new Set([...pickedRef.current, ...inside])].sort((a, b) => a - b))
    } else if (t.hit === null) {
      setPicked([])
    } else {
      // A tap adds a stroke (with its piece) to the pick, or takes it out again.
      const group = withMates(strokes, [t.hit])
      const current = pickedRef.current
      const already = group.every((index) => current.includes(index))
      setPicked(already ? current.filter((index) => !group.includes(index)) : [...new Set([...current, ...group])].sort((a, b) => a - b))
    }
    paint()
  }

  // ----- Break -----
  const startBreak = () => {
    const index = input.editor.selection.stroke
    if (index === null || !model.glyph.strokes[index]?.segments.length) return
    input.editor.finish()
    setCutMissed(false)
    setCut({ stroke: index, otherSide: false })
    paint()
  }
  const cancelBreak = () => {
    setCut(null)
    setCutMissed(false)
    paint()
  }
  const cutPreview = cut?.a && cut.b && model.glyph.strokes[cut.stroke] ? cutStroke(model.glyph.strokes[cut.stroke], cut.a, cut.b, cut.otherSide) : null
  const deleteSection = () => {
    const current = cutRef.current
    const target = current ? model.glyph.strokes[current.stroke] : undefined
    if (!current?.a || !current.b || !target) return
    const result = cutStroke(target, current.a, current.b, current.otherSide)
    if (!result) return
    colourPick.current = false
    model.change((glyph) => {
      glyph.strokes.splice(current.stroke, 1, ...result.kept)
    })
    setCut(null)
    input.editor.clear()
    // The first remaining part stays selected: its new ends are points to drag.
    if (result.kept.length) input.editor.selection.stroke = current.stroke
    paint()
  }

  const clearDrawing = () => {
    colourPick.current = false
    settle()
    model.change((glyph) => {
      glyph.strokes = []
    })
    paint()
  }

  /**
   * One undo step per colour choice. The picker sends a change on every tick while you drag it;
   * Glyph Pad recorded each one, which could push the whole drawing out of the 100-step history.
   * The first tick records the step; later ticks in the same pick only update it.
   */
  const setColour = (colour: string) => {
    if (colourPick.current && !input.editor.drag) {
      model.glyph.colour = colour
      paint()
      return
    }
    colourPick.current = true
    const drag = input.editor.drag
    if (drag) {
      // Record the colour against the pre-move shape so undoing the move cannot bring back a half-drag.
      const current = model.glyph
      model.glyph = drag.before
      model.change((glyph) => {
        glyph.colour = colour
      })
      drag.before = structuredClone(model.glyph)
      model.glyph = { ...current, colour }
    } else {
      model.change((glyph) => {
        glyph.colour = colour
      })
    }
    paint()
  }

  const updateSettings = (patch: Partial<EditorSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch }
      writeSettings(next)
      return next
    })
  }

  const toggleGuide = (key: keyof Guides) => updateSettings({ guides: { ...settings.guides, [key]: !settings.guides[key] } })

  const setSnap = (value: boolean) => {
    input.setSnap(value)
    writeSnap(value)
    setSnapState(value)
  }

  const setKeepEven = (value: boolean) => {
    input.keepEven = value
    writeKeepEven(value)
    setKeepEvenState(value)
  }

  const resetView = () => {
    input.view = { x: 0, y: 0, scale: 1 }
    paint()
  }

  const isDirty = () => vectorKey(model.glyph) !== initialKey.current

  const close = () => {
    settle()
    paint()
    if (isDirty()) {
      const question = initial && !newSymbol ? 'Discard your changes to this drawing?' : 'Discard this drawing?'
      // The public build asks in the app's own dialog; the self-hosted build keeps the browser's confirm().
      if (__PUBLIC__) {
        void askConfirm({ title: 'Unsaved drawing', text: question, confirm: 'Discard', cancel: 'Keep drawing', danger: true }).then(
          (ok) => {
            if (ok) onClose()
          },
        )
        return
      }
      if (!window.confirm(question)) return
    }
    onClose()
  }

  const save = async () => {
    if (saving) return
    settle()
    paint()
    const tagged = compactGlyph(model.glyph)
    const present = new Set(tagged.strokes.map((item) => item.added).filter(Boolean))
    const added = addedRef.current.filter((item) => present.has(item.tag)).map((item) => item.entryId)
    const vector: VectorGlyph = { ...tagged, strokes: tagged.strokes.map(({ added: _added, ...rest }) => rest as Stroke) }
    if (!vector.strokes.length) return
    if (initial && !newSymbol && vectorKey(vector) === initialKey.current) {
      onClose()
      return
    }
    setSaving(true)
    try {
      // The picture is made from the exact curves being stored.
      const blob = await exportPNG(toEngineGlyph(vector))
      await onSave({ blob, vector, added })
    } finally {
      setSaving(false)
    }
  }

  // Keyboard: Escape cancels the touch in progress (as in Glyph Pad); Ctrl+Z / Ctrl+Y undo and redo.
  const keysRef = useRef({ undo, redo, deletePick })
  keysRef.current = { undo, redo, deletePick }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const { input: i, model: m } = engine.current!
      if (addingRef.current) return
      if (event.key === 'Escape') {
        event.preventDefault()
        i.cancelShape()
        i.editor.cancel()
        m.draft = null
        i.pointers.clear()
        i.gesture = false
        i.clearSnap()
        setMoreOpen(false)
        const touch = selectTouch.current
        if (touch?.mode === 'move' && touch.before) m.glyph = touch.before
        selectTouch.current = null
        setPicked([])
        setCut(null)
        paintRef.current()
        return
      }
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      if ((event.key === 'Delete' || event.key === 'Backspace') && toolRef.current === 'select' && pickedRef.current.length) {
        event.preventDefault()
        keysRef.current.deletePick()
        return
      }
      const key = event.key.toLowerCase()
      if (!(event.ctrlKey || event.metaKey)) return
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault()
        keysRef.current.undo()
      } else if (key === 'y' || (key === 'z' && event.shiftKey)) {
        event.preventDefault()
        keysRef.current.redo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // The narrow layout's More sheet closes when you touch anything outside it.
  useEffect(() => {
    if (!moreOpen) return
    const onDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest('.ge-settings') || target?.closest('.ge-more-btn')) return
      setMoreOpen(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [moreOpen])

  // ----- what the controls show -----
  const hasInk = model.glyph.strokes.length > 0 || !!model.draft
  const stroke = tool === 'edit' ? input.editor.stroke : undefined
  const sel = input.editor.selection
  const segment = stroke && sel.segment !== null ? stroke.segments[sel.segment] : undefined
  const point = stroke && sel.point !== null ? knots(stroke)[sel.point] : undefined
  const zoomed = input.view.scale !== 1 || input.view.x !== 0 || input.view.y !== 0
  const colour = model.glyph.colour ?? DEFAULT_COLOUR

  const tools: { id: Tool; label: string; icon: ReactNode }[] = [
    { id: 'draw', label: 'Draw', icon: <Pen size={18} /> },
    { id: 'line', label: 'Line', icon: <LineTool size={18} /> },
    { id: 'shapes', label: 'Shapes', icon: <Shapes size={18} /> },
    { id: 'select', label: 'Select', icon: <SelectBox size={18} /> },
    { id: 'edit', label: 'Edit', icon: <Nodes size={18} /> },
    { id: 'erase', label: 'Erase', icon: <Eraser size={18} /> },
  ]

  let context: ReactNode
  if (tool === 'shapes') {
    context = (
      <div className="ge-row" role="group" aria-label="Shape">
        {SHAPES.map((shape) => (
          <button
            key={shape.kind}
            className={`ge-chip${settings.shape === shape.kind ? ' on' : ''}`}
            aria-pressed={settings.shape === shape.kind}
            onClick={() => updateSettings({ shape: shape.kind })}
          >
            {shape.label}
          </button>
        ))}
        <button
          className={`ge-chip${keepEven ? ' on' : ''}`}
          role="switch"
          aria-checked={keepEven}
          title="Circles and squares stay round and square"
          onClick={() => setKeepEven(!keepEven)}
        >
          Keep even
        </button>
      </div>
    )
  } else if (tool === 'edit' && cut) {
    context = (
      <div className="ge-row" role="group" aria-label="Break">
        {cut.a && cut.b && cutPreview ? (
          <>
            <button className="ge-chip ge-danger" data-testid="ge-cut-delete" onClick={deleteSection}>
              Delete section
            </button>
            {cutPreview.closed ? (
              <button className="ge-chip" data-testid="ge-cut-other" onClick={() => setCut({ ...cut, otherSide: !cut.otherSide })}>
                Other side
              </button>
            ) : null}
          </>
        ) : (
          <span className="ge-hint" data-testid="ge-cut-hint">
            {cutMissed ? 'Tap on the stroke itself.' : cut.a ? 'Now tap where the cut ends.' : 'Tap the stroke where the cut starts.'}
          </span>
        )}
        <button className="ge-chip" onClick={cancelBreak}>
          Cancel
        </button>
      </div>
    )
  } else if (tool === 'edit') {
    context = stroke ? (
      <div className="ge-row" role="group" aria-label="Selected point">
        <button
          className="ge-chip"
          disabled={sel.segment === null}
          title={sel.segment === null ? 'Tap the selected stroke to pick a segment' : undefined}
          onClick={() => edit('segment', { index: sel.segment, curved: segment?.type === 'line' })}
        >
          {segment?.type === 'line' ? 'Curved' : 'Straight'}
        </button>
        <button
          className="ge-chip"
          disabled={sel.segment === null}
          onClick={() => edit('add', { index: sel.segment, t: sel.t })}
        >
          Add point
        </button>
        <button
          className="ge-chip"
          disabled={!canRemovePoint(stroke, sel.point)}
          onClick={() => edit('remove', { index: sel.point })}
        >
          Remove point
        </button>
        <button
          className={`ge-chip${stroke.fill === true ? ' on' : ''}`}
          aria-pressed={stroke.fill === true}
          disabled={!isFillable(stroke)}
          title={isFillable(stroke) ? undefined : 'Only closed shapes can be filled'}
          onClick={() => edit('fill')}
        >
          Fill
        </button>
        <button
          className="ge-chip"
          data-testid="ge-break"
          disabled={!stroke.segments.length}
          title="Cut out a section between two points you tap"
          onClick={startBreak}
        >
          Break
        </button>
      </div>
    ) : (
      <p className="ge-hint">Tap a stroke to select it, then drag its points and handles.</p>
    )
  } else if (tool === 'select') {
    const strokes = model.glyph.strokes
    const whole = isWholePiece(strokes, picked)
    context = picked.length ? (
      <div className="ge-row" role="group" aria-label="Picked strokes">
        <span className="ge-row-label ge-picked" data-testid="ge-picked">
          {whole ? `Piece of ${picked.length}` : `${picked.length} picked`}
        </span>
        <button className="ge-chip" disabled={picked.length < 2 || whole} onClick={mergePick} title="Keep these together as one piece">
          Merge
        </button>
        <button
          className="ge-chip"
          disabled={!picked.some((index) => pieceOf(strokes[index]))}
          onClick={splitPick}
          title="Let these strokes go their own way again"
        >
          Split
        </button>
        <button className="ge-chip" onClick={copyPick}>
          Copy
        </button>
        <button className="ge-chip" onClick={deletePick}>
          Delete
        </button>
      </div>
    ) : (
      <div className="ge-row ge-select-idle">
        <button className="ge-chip" data-testid="ge-add-letters-row" onClick={() => setAddingLetters(true)}>
          + Add letters
        </button>
        <p className="ge-hint">Tap strokes to pick them, or drag a box. Drag what's picked to move it.</p>
      </div>
    )
  } else if (tool === 'erase') {
    context = <p className="ge-hint">Tap a stroke to remove it.</p>
  } else if (tool === 'line') {
    context = <p className="ge-hint">Drag to draw a straight line.</p>
  } else {
    context = (
      <div className="ge-row">
        <span className="ge-row-label">Smoothing</span>
        <div className="seg ge-seg" role="group" aria-label="Smoothing">
          {SMOOTHING.map((value) => (
            <button
              key={value}
              className={`seg-btn${settings.smoothing === value ? ' on' : ''}`}
              aria-pressed={settings.smoothing === value}
              onClick={() => {
                input.editor.finish()
                updateSettings({ smoothing: value })
              }}
            >
              {value}
            </button>
          ))}
        </div>
      </div>
    )
  }

  const editingWidth = !!stroke

  return (
    <div
      ref={rootRef}
      className={`ge modal-draw${moreOpen ? ' more-open' : ''}${sliding ? ' sliding' : ''}`}
      data-layout={layout.mode}
      data-tool={tool}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      style={{ '--side': `${layout.side}px` } as CSSProperties}
    >
      <header className="ge-head">
        <button className="icon-btn ge-x" onClick={close} title="Close" aria-label="Close">
          <Close size={17} />
        </button>
        <div className="ge-title">
          <h2>{title}</h2>
          {subtitle ? <span>{subtitle}</span> : null}
        </div>
        <div className="spacer" />
        <div className="draw-tools ge-actions">
          <button className="btn ghost ge-cancel" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => void save()} disabled={!hasInk || saving}>
            {saving ? 'Saving…' : saveLabel}
          </button>
        </div>
      </header>

      <div className="ge-body" ref={bodyRef}>
        <div className="ge-stage">
          {trace ? <img className="ge-trace" src={trace} alt="" draggable={false} /> : null}
          <canvas ref={canvasRef} className="draw-canvas ge-canvas" aria-label="Drawing canvas, 512 by 512" />
          {zoomed ? (
            <button className="ge-fit" onClick={resetView}>
              Reset zoom
            </button>
          ) : null}
        </div>

        <aside className="ge-panel">
          <div className="ge-tools" role="toolbar" aria-label="Drawing tools">
            {tools.map((item) => (
              <button
                key={item.id}
                className={`ge-tool${tool === item.id ? ' on' : ''}`}
                aria-pressed={tool === item.id}
                data-tool={item.id}
                onClick={() => chooseTool(item.id)}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
            <span className="ge-sep" aria-hidden="true" />
            <button className="ge-tool" onClick={undo} disabled={!model.past.length && !model.draft} aria-label="Undo" title="Undo (Ctrl+Z)">
              <UndoArrow size={18} />
              <span>Undo</span>
            </button>
            <button className="ge-tool" onClick={redo} disabled={!model.future.length} aria-label="Redo" title="Redo (Ctrl+Y)">
              <RedoArrow size={18} />
              <span>Redo</span>
            </button>
            <button
              className={`ge-tool ge-more-btn${moreOpen ? ' on' : ''}`}
              aria-expanded={moreOpen}
              aria-controls="ge-settings"
              onClick={() => setMoreOpen((open) => !open)}
            >
              <More size={18} />
              <span>More</span>
            </button>
          </div>

          <div className="ge-context">{context}</div>

          <div className="ge-settings" id="ge-settings">
            <section className="ge-sec" aria-label="Letters">
              <h3>Letters</h3>
              <button className="ge-chip ge-add-letters" data-testid="ge-add-letters" onClick={() => setAddingLetters(true)}>
                + Add letters
              </button>
              <p className="ge-note">Copies of your letters or words, on top of the drawing, picked and ready to move.</p>
            </section>
            {tool === 'select' && picked.length ? (
              <section className="ge-sec" aria-label="Picked strokes">
                <h3>Picked strokes</h3>
                <div className="ge-row ge-nudge">
                  <button className="ge-chip" aria-label="Move picked left" onClick={() => movePicked({ dx: -8 })}>←</button>
                  <button className="ge-chip" aria-label="Move picked right" onClick={() => movePicked({ dx: 8 })}>→</button>
                  <button className="ge-chip" aria-label="Move picked up" onClick={() => movePicked({ dy: -8 })}>↑</button>
                  <button className="ge-chip" aria-label="Move picked down" onClick={() => movePicked({ dy: 8 })}>↓</button>
                </div>
                <div className="ge-row">
                  <button className="ge-chip" onClick={() => nudgeScale(1 / 1.1)}>Smaller</button>
                  <button className="ge-chip" onClick={() => nudgeScale(1.1)}>Larger</button>
                  <button className="ge-chip" onClick={() => nudgeAngle(-15)}>Rotate −15°</button>
                  <button className="ge-chip" onClick={() => nudgeAngle(15)}>Rotate +15°</button>
                </div>
                {/* Size and Rotate sliders: 25% to 400%, -180° to 180°. */}
                <CommitRange
                  key={`size-${picked.join(',')}`}
                  label="Size"
                  value={Math.max(-2, Math.min(2, Math.log2(turn.scale)))}
                  min={-2}
                  max={2}
                  step={0.01}
                  testId="ge-picked-size"
                  {...fade('size')}
                  format={(value) => `${Math.round(2 ** value * 100)}%`}
                  onLive={(value) => slideLive({ scale: 2 ** value })}
                  onCommit={(value) => slideCommit({ scale: 2 ** value })}
                />
                <CommitRange
                  key={`turn-${picked.join(',')}`}
                  label="Rotate"
                  value={Math.round(turn.angle)}
                  min={-180}
                  max={180}
                  testId="ge-picked-rotate"
                  {...fade('rotate')}
                  format={(value) => `${value}°`}
                  onLive={(value) => slideLive({ angle: value })}
                  onCommit={(value) => slideCommit({ angle: value })}
                />
                <div className="ge-row">
                  <button className="ge-chip" onClick={() => flipPick('h')} title="Mirror left to right">Flip ↔</button>
                  <button className="ge-chip" onClick={() => flipPick('v')} title="Mirror top to bottom">Flip ↕</button>
                </div>
                <CommitRange
                  key={`pick-${picked.join(',')}`}
                  label="Line width (all picked)"
                  value={model.glyph.strokes[picked[0]]?.width.baseWidth ?? settings.baseWidth}
                  min={1}
                  max={64}
                  testId="ge-picked-width"
                  {...fade('picked-width')}
                  onCommit={widthPick}
                />
              </section>
            ) : null}
            {stroke ? (
              <section className="ge-sec" aria-label="Selected stroke">
                <h3>Selected stroke</h3>
                <CommitRange
                  key={`pw-${sel.stroke}-${sel.point}`}
                  label="Point width"
                  value={point?.widthFactor ?? 1}
                  min={0}
                  max={4}
                  step={0.05}
                  suffix="×"
                  disabled={sel.point === null}
                  testId="ge-point-width"
                  {...fade('point-width')}
                  onCommit={(factor) => edit('width', { index: sel.point, factor })}
                />
                <div className="ge-row ge-nudge">
                  <button className="ge-chip" aria-label="Move left" onClick={() => edit('transform', { dx: -8 })}>←</button>
                  <button className="ge-chip" aria-label="Move right" onClick={() => edit('transform', { dx: 8 })}>→</button>
                  <button className="ge-chip" aria-label="Move up" onClick={() => edit('transform', { dy: -8 })}>↑</button>
                  <button className="ge-chip" aria-label="Move down" onClick={() => edit('transform', { dy: 8 })}>↓</button>
                </div>
                <div className="ge-row">
                  <button className="ge-chip" onClick={() => edit('transform', { scale: 1 / 1.1 })}>Smaller</button>
                  <button className="ge-chip" onClick={() => edit('transform', { scale: 1.1 })}>Larger</button>
                  <button className="ge-chip" onClick={() => edit('transform', { angle: -Math.PI / 12 })}>Rotate −15°</button>
                  <button className="ge-chip" onClick={() => edit('transform', { angle: Math.PI / 12 })}>Rotate +15°</button>
                  <button className="ge-chip" onClick={() => edit('duplicate')}>Duplicate</button>
                </div>
              </section>
            ) : null}

            <section className="ge-sec" aria-label="Brush">
              <h3>Brush</h3>
              <CommitRange
                key={editingWidth ? `sw-${sel.stroke}` : 'brush'}
                label={editingWidth ? 'Width (this stroke)' : 'Width'}
                value={editingWidth ? stroke?.width?.baseWidth ?? settings.baseWidth : settings.baseWidth}
                min={1}
                max={64}
                testId="ge-width"
                {...fade('width')}
                onLive={(value) => {
                  if (!editingWidth) updateSettings({ baseWidth: value })
                }}
                onCommit={(value) => {
                  if (editingWidth) edit('brush-width', { value })
                  else updateSettings({ baseWidth: value })
                }}
              />
              <div className="ge-pair">
                <label className="ge-field">
                  <span>Brush shape</span>
                  <select
                    value={settings.preset}
                    onChange={(event) => {
                      input.editor.finish()
                      updateSettings({ preset: event.target.value as BrushPreset })
                    }}
                  >
                    {PRESETS.map((preset) => (
                      <option key={preset}>{preset}</option>
                    ))}
                  </select>
                </label>
                <div className="ge-field">
                  <span>Line ends</span>
                  <div className="seg ge-seg" role="group" aria-label="Line ends">
                    {(['round', 'flat'] as BrushCap[]).map((cap) => (
                      <button
                        key={cap}
                        className={`seg-btn${settings.cap === cap ? ' on' : ''}`}
                        aria-pressed={settings.cap === cap}
                        onClick={() => {
                          input.editor.finish()
                          updateSettings({ cap })
                        }}
                      >
                        {cap === 'round' ? 'Round' : 'Flat'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <label className="ge-field ge-colour">
                <span>Colour (whole symbol)</span>
                <input
                  type="color"
                  value={colour}
                  data-testid="ge-colour"
                  onChange={(event) => setColour(event.target.value)}
                  onBlur={() => {
                    colourPick.current = false
                  }}
                  ref={colourInputRef}
                />
              </label>
            </section>

            <section className="ge-sec" aria-label="Guides">
              <h3>Guides</h3>
              <div className="ge-row">
                {(
                  [
                    ['centre', 'Centre'],
                    ['grid', 'Grid'],
                    ['safe', 'Safe area'],
                  ] as [keyof Guides, string][]
                ).map(([key, label]) => (
                  <button
                    key={key}
                    className={`ge-chip${settings.guides[key] ? ' on' : ''}`}
                    aria-pressed={settings.guides[key] === true}
                    onClick={() => toggleGuide(key)}
                  >
                    {label}
                  </button>
                ))}
                <button
                  className={`ge-chip${snap ? ' on' : ''}`}
                  role="switch"
                  aria-checked={snap}
                  title="Line ends, shapes and edits snap to the centre, the safe area and other strokes"
                  onClick={() => setSnap(!snap)}
                >
                  Snap
                </button>
              </div>
            </section>

            <section className="ge-sec">
              <button className="btn ghost ge-clear" onClick={clearDrawing} disabled={!hasInk}>
                <Trash size={14} /> Clear drawing
              </button>
            </section>
          </div>
        </aside>
      </div>

      {addingLetters ? (
        <PartPicker
          title="Add letters"
          note="Pick letters (or words) in order. Copies come in on top of your drawing, full size and picked, ready to drag and resize. Your letters stay as they are."
          startTab="letters"
          testId="letter-picker"
          actionTestId="picker-add"
          actionLabel={(count) => (count > 1 ? `Add ${count}` : 'Add')}
          onCancel={() => setAddingLetters(false)}
          onDone={addLetters}
        />
      ) : null}
    </div>
  )
}
