import { useEffect, useMemo, useState } from 'react'
import { assetUrlSync } from '../data/assets'
import type { ComponentRef, Entry, Visual } from '../data/types'
import { weightedStrokeUrl } from '../domain/strokeWeight'
import { useStore } from '../state/store'

const MAX_DEPTH = 3

export function GlyphView({
  visual,
  className = '',
  alt = '',
  depth = 0,
}: {
  visual: Visual
  className?: string
  alt?: string
  depth?: number
}) {
  if (visual.kind === 'composite') {
    return <CompositeGlyph visual={visual} className={className} depth={depth} />
  }
  const url = assetUrlSync(visual.assetId)
  if (!url) return <span className={`glyph glyph-missing ${className}`} />
  return (
    <img
      className={`glyph ${className}`}
      src={url}
      alt={alt}
      draggable={false}
      data-visual={visual.kind}
    />
  )
}

function CompositeGlyph({
  visual,
  className,
  depth,
}: {
  visual: Extract<Visual, { kind: 'composite' }>
  className: string
  depth: number
}) {
  const { entries } = useStore()
  const byId = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries])
  const weight = visual.strokeWeight ?? 1

  if (depth >= MAX_DEPTH) return <span className={`composite ${className}`} />

  return (
    <span className={`composite ${className}`} data-composite="true">
      {[...visual.components]
        .sort((a, b) => a.z - b.z)
        .map((component, index) => {
          const child = byId.get(component.entryId)
          if (!child) return null
          return (
            <CompositeLayer
              key={`${component.entryId}-${index}`}
              child={child}
              component={component}
              weight={weight}
              depth={depth}
            />
          )
        })}
    </span>
  )
}

/** One transformed layer of a combined symbol. Exported so the composer stage can reuse it. */
export function CompositeLayer({
  child,
  component,
  weight,
  depth,
  selected = false,
  onPointerDown,
}: {
  child: Entry
  component: ComponentRef
  weight: number
  depth: number
  selected?: boolean
  onPointerDown?: (event: React.PointerEvent<HTMLSpanElement>) => void
}) {
  const strokeAsset = child.visual.kind === 'stroke' ? child.visual.assetId : undefined
  const [url, setUrl] = useState<string | undefined>(undefined)

  useEffect(() => {
    if (!strokeAsset) {
      setUrl(undefined)
      return
    }
    let cancelled = false
    void weightedStrokeUrl(strokeAsset, weight).then((next) => {
      if (!cancelled) setUrl(next)
    })
    return () => {
      cancelled = true
    }
  }, [strokeAsset, weight])

  const style: React.CSSProperties = {
    left: `${component.x * 100}%`,
    top: `${component.y * 100}%`,
    width: `${component.scale * 100}%`,
    transform: `translate(-50%, -50%) rotate(${component.rotation}deg)`,
    zIndex: Math.round(component.z) + 1,
  }

  return (
    <span
      className={`comp-layer${selected ? ' sel' : ''}`}
      style={style}
      data-layer={child.id}
      onPointerDown={onPointerDown}
    >
      {strokeAsset && url ? (
        <img className="comp-glyph" src={url} alt="" draggable={false} data-visual="stroke" />
      ) : (
        <GlyphView visual={child.visual} className="comp-glyph" depth={depth + 1} />
      )}
    </span>
  )
}
