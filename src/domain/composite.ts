import type { ComponentRef } from '../data/types'

export type LayoutMode = 'side' | 'stack' | 'overlay'

export const LAYOUTS: { mode: LayoutMode; label: string }[] = [
  { mode: 'side', label: 'Side-by-Side' },
  { mode: 'stack', label: 'Stack' },
  { mode: 'overlay', label: 'Overlay' },
]

/**
 * Starting layouts only. They set transforms once and every layer stays freely
 * movable, scalable, and rotatable afterwards.
 */
export function applyLayout(components: ComponentRef[], mode: LayoutMode): ComponentRef[] {
  const count = Math.max(1, components.length)
  const scale = mode === 'overlay' ? 0.96 : Math.min(0.94 / count, 0.72)
  return components.map((component, index) => {
    if (mode === 'overlay') {
      return { ...component, x: 0.5, y: 0.5, scale, rotation: 0, z: index }
    }
    if (mode === 'side') {
      return { ...component, x: (index + 0.5) / count, y: 0.5, scale, rotation: 0, z: index }
    }
    return { ...component, x: 0.5, y: (index + 0.5) / count, scale, rotation: 0, z: index }
  })
}

export interface SnapOutcome {
  x: number
  y: number
  guideX?: number
  guideY?: number
}

function nearest(value: number, targets: number[], threshold: number): number | undefined {
  let best: number | undefined
  let bestDistance = threshold
  for (const target of targets) {
    const distance = Math.abs(value - target)
    if (distance <= bestDistance) {
      best = target
      bestDistance = distance
    }
  }
  return best
}

/**
 * Snaps to the em centre, other layer centres, and the em edges. The caller draws a
 * line at the returned guide coordinate so snapping is visible while dragging.
 */
export function snapPosition(
  x: number,
  y: number,
  moving: ComponentRef,
  others: ComponentRef[],
  threshold = 0.022,
): SnapOutcome {
  const half = moving.scale / 2
  const xTargets = [0.5, half, 1 - half, ...others.map((item) => item.x)]
  const yTargets = [0.5, half, 1 - half, ...others.map((item) => item.y)]

  const snapX = nearest(x, xTargets, threshold)
  const snapY = nearest(y, yTargets, threshold)

  return {
    x: snapX ?? Math.min(1, Math.max(0, x)),
    y: snapY ?? Math.min(1, Math.max(0, y)),
    guideX: snapX,
    guideY: snapY,
  }
}
