import { useEffect, useRef, useState } from 'react'
import { Close } from './icons'

const OUTPUT = 512

/** How far past "the image exactly fills the square" the image may be slid. */
const FREE = 0.5

export function FrameModal({
  file,
  onClose,
  onSave,
}: {
  file: File
  onClose: () => void
  onSave: (blob: Blob) => Promise<void>
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ x: number; y: number } | null>(null)
  const [image, setImage] = useState<HTMLImageElement | null>(null)
  const [stageSize, setStageSize] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const url = URL.createObjectURL(file)
    const next = new window.Image()
    next.onload = () => setImage(next)
    next.src = url
    // Revoking while the <img> is still decoding throws a benign blob fetch error,
    // so let the element disappear first.
    return () => {
      window.setTimeout(() => URL.revokeObjectURL(url), 2000)
    }
  }, [file])

  // The stage is a square whose width depends on the viewport, so measure it rather
  // than assuming a number: the drag limits and the saved crop must agree.
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const measure = () => setStageSize(el.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const stage = stageSize || 400
  const cover = image ? Math.max(stage / image.naturalWidth, stage / image.naturalHeight) : 1
  const drawWidth = image ? image.naturalWidth * cover * zoom : 0
  const drawHeight = image ? image.naturalHeight * cover * zoom : 0

  /**
   * At 1x the image covers the square exactly, which used to leave one axis with no
   * slack at all: the picture simply would not slide. Framing now allows the image to
   * be pushed until its edge reaches the centre of the square, so any glyph can be
   * centred. Empty space is visible in the preview and saved as transparency.
   */
  const clampPan = (next: { x: number; y: number }, forZoom = zoom) => {
    if (!image) return { x: 0, y: 0 }
    const width = image.naturalWidth * cover * forZoom
    const height = image.naturalHeight * cover * forZoom
    const slackX = Math.max(0, (width - stage) / 2) + stage * FREE
    const slackY = Math.max(0, (height - stage) / 2) + stage * FREE
    return {
      x: Math.min(slackX, Math.max(-slackX, next.x)),
      y: Math.min(slackY, Math.max(-slackY, next.y)),
    }
  }

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      /* not fatal */
    }
    dragRef.current = { x: event.clientX - pan.x, y: event.clientY - pan.y }
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = dragRef.current
    if (!start) return
    setPan(clampPan({ x: event.clientX - start.x, y: event.clientY - start.y }))
  }

  const onPointerUp = () => {
    dragRef.current = null
  }

  const save = () => {
    if (!image || saving) return
    setSaving(true)
    const size = stage
    const canvas = document.createElement('canvas')
    canvas.width = OUTPUT
    canvas.height = OUTPUT
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      setSaving(false)
      return
    }
    const k = OUTPUT / size
    ctx.drawImage(
      image,
      (size / 2 + pan.x - drawWidth / 2) * k,
      (size / 2 + pan.y - drawHeight / 2) * k,
      drawWidth * k,
      drawHeight * k,
    )
    canvas.toBlob((blob) => {
      if (!blob) {
        setSaving(false)
        return
      }
      void onSave(blob).finally(() => setSaving(false))
    }, 'image/png')
  }

  return (
    <div className="modal-scrim" onPointerDown={onClose}>
      <div
        className="modal modal-frame"
        role="dialog"
        aria-modal="true"
        aria-label="Frame a symbol from an image"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h2>Frame one symbol</h2>
          <div className="spacer" />
          <button className="icon-btn" onClick={onClose} title="Close">
            <Close size={16} />
          </button>
        </div>

        <p className="modal-note">
          Drag anywhere to place the glyph in the square; the square is exactly what gets saved. Zoom only when
          the glyph is too small — sliding never needs it.
          <span className="frame-file">{file.name}</span>
        </p>

        <div
          ref={stageRef}
          className="frame-stage"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {image ? (
            <img
              src={image.src}
              alt=""
              draggable={false}
              style={{
                width: `${drawWidth}px`,
                height: `${drawHeight}px`,
                transform: `translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px))`,
              }}
            />
          ) : (
            <span className="muted">Reading image…</span>
          )}
          <div className="stage-guide" aria-hidden="true" />
        </div>

        <div className="draw-tools frame-tools">
          <label className="brush">
            <span>Zoom</span>
            <input
              type="range"
              min={100}
              max={320}
              value={Math.round(zoom * 100)}
              onChange={(event) => {
                const next = Number(event.target.value) / 100
                setZoom(next)
                setPan((current) => clampPan(current, next))
              }}
            />
          </label>
          <button
            className="btn tiny ghost"
            onClick={() => setPan({ x: 0, y: 0 })}
            title="Reset the position"
          >
            Center
          </button>
          <div className="spacer" />
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={save} disabled={!image || saving}>
            Add symbol
          </button>
        </div>
      </div>
    </div>
  )
}
