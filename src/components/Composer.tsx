import { useEffect, useMemo, useRef, useState } from 'react'
import { newId } from '../data/ids'
import type { ComponentRef, Entry, Visual } from '../data/types'
import { applyLayout, LAYOUTS, snapPosition, type LayoutMode } from '../domain/composite'
import { useStore } from '../state/store'
import { CompositeLayer, GlyphView } from './GlyphView'
import { Close, Trash } from './icons'

interface LayerDraft extends ComponentRef {
  key: string
}

interface DragState {
  key: string
  startX: number
  startY: number
  originX: number
  originY: number
}

export function Composer({
  onClose,
  initial = [],
  onSaved,
}: {
  onClose: () => void
  initial?: Entry[]
  onSaved?: (entry: Entry) => void
}) {
  const { entries, actions } = useStore()
  const byId = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries])

  const [layers, setLayers] = useState<LayerDraft[]>(() => {
    if (!initial.length) return []
    const seed = initial.map((entry, index) => ({
      key: newId('layer'),
      entryId: entry.id,
      revision: entry.revision,
      x: 0.5,
      y: 0.5,
      scale: 0.9,
      rotation: 0,
      z: index,
    }))
    const laid = applyLayout(
      seed.map(({ key, ...rest }) => rest),
      'side',
    )
    return laid.map((component, index) => ({ ...component, key: seed[index].key }))
  })
  const [selected, setSelected] = useState<string | null>(null)

  useEffect(() => {
    if (!selected && layers.length) setSelected(layers[0].key)
    // Only on mount: the initial selection should be the first layer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [weight, setWeight] = useState(1)
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({})
  const [saving, setSaving] = useState(false)
  const stageRef = useRef<HTMLDivElement>(null)
  const drag = useRef<DragState | null>(null)

  const current = layers.find((layer) => layer.key === selected) ?? null
  const hasStroke = layers.some((layer) => byId.get(layer.entryId)?.visual.kind === 'stroke')

  const addLayer = (entry: Entry) => {
    const key = newId('layer')
    setLayers((prev) => [
      ...prev,
      {
        key,
        entryId: entry.id,
        revision: entry.revision,
        x: 0.5,
        y: 0.5,
        scale: prev.length ? 0.62 : 0.92,
        rotation: 0,
        z: prev.length,
      },
    ])
    setSelected(key)
  }

  const update = (key: string, patch: Partial<LayerDraft>) => {
    setLayers((prev) => prev.map((layer) => (layer.key === key ? { ...layer, ...patch } : layer)))
  }

  const remove = (key: string) => {
    setLayers((prev) =>
      prev
        .filter((layer) => layer.key !== key)
        .map((layer, index) => ({ ...layer, z: index })),
    )
    setSelected((prev) => (prev === key ? null : prev))
  }

  const restack = (key: string, direction: -1 | 1) => {
    setLayers((prev) => {
      const index = prev.findIndex((layer) => layer.key === key)
      const target = index + direction
      if (index < 0 || target < 0 || target >= prev.length) return prev
      const next = [...prev]
      const [moved] = next.splice(index, 1)
      next.splice(target, 0, moved)
      return next.map((layer, order) => ({ ...layer, z: order }))
    })
  }

  const setLayout = (mode: LayoutMode) => {
    setLayers((prev) => {
      const laid = applyLayout(
        prev.map(({ key, ...rest }) => rest),
        mode,
      )
      return laid.map((component, index) => ({ ...component, key: prev[index].key }))
    })
    setGuides({})
  }

  const onLayerPointerDown = (layer: LayerDraft) => (event: React.PointerEvent<HTMLSpanElement>) => {
    event.preventDefault()
    event.stopPropagation()
    setSelected(layer.key)
    const stage = stageRef.current
    if (!stage) return
    const rect = stage.getBoundingClientRect()
    drag.current = {
      key: layer.key,
      startX: (event.clientX - rect.left) / rect.width,
      startY: (event.clientY - rect.top) / rect.height,
      originX: layer.x,
      originY: layer.y,
    }
  }

  const onStagePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = drag.current
    const stage = stageRef.current
    if (!state || !stage) return
    const rect = stage.getBoundingClientRect()
    const pointX = (event.clientX - rect.left) / rect.width
    const pointY = (event.clientY - rect.top) / rect.height
    const layer = layers.find((item) => item.key === state.key)
    if (!layer) return

    const others = layers.filter((item) => item.key !== state.key)
    const snapped = snapPosition(
      state.originX + (pointX - state.startX),
      state.originY + (pointY - state.startY),
      layer,
      others,
    )
    setGuides({ x: snapped.guideX, y: snapped.guideY })
    update(state.key, { x: snapped.x, y: snapped.y })
  }

  const endDrag = () => {
    drag.current = null
    setGuides({})
  }

  const save = async () => {
    if (!layers.length || saving) return
    setSaving(true)
    const components: ComponentRef[] = layers.map(({ key, ...rest }, index) => ({ ...rest, z: index }))
    const visual: Visual = { kind: 'composite', components, strokeWeight: weight }
    const entry = await actions.addEntry(visual, {
      ancestry: components,
      derivedFrom: [...new Set(components.map((component) => component.entryId))],
    })
    setSaving(false)
    if (entry && onSaved) onSaved(entry)
    onClose()
  }

  return (
    <div className="modal-scrim" onPointerDown={onClose}>
      <div
        className="modal modal-compose"
        role="dialog"
        aria-modal="true"
        aria-label="Compose a symbol"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h2>Compose a symbol</h2>
          <div className="spacer" />
          <button className="icon-btn" onClick={onClose} title="Close">
            <Close size={16} />
          </button>
        </div>

        <div className="compose-body">
          <div className="compose-left">
            <div
              ref={stageRef}
              className="composer-stage"
              onPointerMove={onStagePointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onPointerLeave={endDrag}
            >
              {layers.map((layer) => {
                const child = byId.get(layer.entryId)
                if (!child) return null
                return (
                  <CompositeLayer
                    key={layer.key}
                    child={child}
                    component={layer}
                    weight={weight}
                    depth={0}
                    selected={layer.key === selected}
                    onPointerDown={onLayerPointerDown(layer)}
                  />
                )
              })}

              <span className="em-guide" aria-hidden="true" />
              {guides.x !== undefined ? (
                <span className="snap-line v" style={{ left: `${guides.x * 100}%` }} aria-hidden="true" />
              ) : null}
              {guides.y !== undefined ? (
                <span className="snap-line h" style={{ top: `${guides.y * 100}%` }} aria-hidden="true" />
              ) : null}

              {layers.length === 0 ? <span className="stage-hint">Add symbols from the panel →</span> : null}
            </div>

            <div className="compose-presets">
              {LAYOUTS.map((layout) => (
                <button
                  key={layout.mode}
                  className="btn ghost"
                  onClick={() => setLayout(layout.mode)}
                  disabled={!layers.length}
                >
                  {layout.label}
                </button>
              ))}
            </div>
            <p className="compose-hint">Drag to move. Snaps to the centre, the em edges, and other layers.</p>
          </div>

          <div className="compose-panel">
            <div className="field-label">Add a symbol</div>
            <div className="compose-picker">
              {entries.map((entry) => (
                <button
                  key={entry.id}
                  className="picker-tile"
                  onClick={() => addLayer(entry)}
                  title={entry.name || entry.meaning || `Glyph #${entry.glyphNumber}`}
                >
                  <GlyphView visual={entry.visual} className="picker-glyph" />
                </button>
              ))}
              {entries.length === 0 ? <p className="muted small">No symbols yet.</p> : null}
            </div>

            <div className="field-label compose-layers-label">Layers ({layers.length})</div>
            <ul className="layer-list">
              {[...layers]
                .slice()
                .reverse()
                .map((layer) => {
                  const child = byId.get(layer.entryId)
                  return (
                    <li
                      key={layer.key}
                      className={`layer-row${layer.key === selected ? ' on' : ''}`}
                      onClick={() => setSelected(layer.key)}
                    >
                      <span className="layer-name">
                        {child ? child.name || child.meaning || `Glyph #${child.glyphNumber}` : 'missing'}
                      </span>
                      <button
                        className="mini"
                        title="Bring forward"
                        onClick={(event) => {
                          event.stopPropagation()
                          restack(layer.key, 1)
                        }}
                      >
                        ↑
                      </button>
                      <button
                        className="mini"
                        title="Send back"
                        onClick={(event) => {
                          event.stopPropagation()
                          restack(layer.key, -1)
                        }}
                      >
                        ↓
                      </button>
                      <button
                        className="mini danger"
                        title="Remove layer"
                        onClick={(event) => {
                          event.stopPropagation()
                          remove(layer.key)
                        }}
                      >
                        <Trash size={12} />
                      </button>
                    </li>
                  )
                })}
              {layers.length === 0 ? <li className="muted small">Nothing added yet.</li> : null}
            </ul>

            {current ? (
              <div className="layer-controls">
                <label className="slider-row">
                  <span>Scale</span>
                  <input
                    type="range"
                    min={15}
                    max={130}
                    value={Math.round(current.scale * 100)}
                    onChange={(event) => update(current.key, { scale: Number(event.target.value) / 100 })}
                  />
                  <span className="slider-value">{Math.round(current.scale * 100)}%</span>
                </label>
                <label className="slider-row">
                  <span>Rotate</span>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    value={Math.round(current.rotation)}
                    onChange={(event) => update(current.key, { rotation: Number(event.target.value) })}
                  />
                  <span className="slider-value">{Math.round(current.rotation)}°</span>
                </label>
              </div>
            ) : null}

            <label className={`slider-row weight${hasStroke ? '' : ' disabled'}`}>
              <span>Weight</span>
              <input
                type="range"
                min={100}
                max={180}
                value={Math.round(weight * 100)}
                disabled={!hasStroke}
                onChange={(event) => setWeight(Number(event.target.value) / 100)}
              />
              <span className="slider-value">{weight.toFixed(1)}×</span>
            </label>
            <p className="compose-hint">
              {hasStroke
                ? 'Thickens drawn strokes only — imported images are left exactly as they are.'
                : 'Add a drawn symbol to use stroke weight. Imported images keep their own line.'}
            </p>
          </div>
        </div>

        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => void save()} disabled={!layers.length || saving}>
            Save symbol
          </button>
        </div>
      </div>
    </div>
  )
}
