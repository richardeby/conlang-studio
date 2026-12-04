// Pure snapping model; no screen wiring.
import {SIZE, SAFE_INSET} from './renderer.mjs';

function point(p, source, field) {
  for (const axis of ['x', 'y']) {
    if (typeof p?.[axis] !== 'number' || !Number.isFinite(p[axis])) {
      throw new Error(`Stroke ${source}: ${field}.${axis} must be a finite number`);
    }
  }
  return p;
}

function anchors(stroke) {
  // Explicit knots retain even coincident anchors. Segment-only v1 strokes
  // include the closing endpoint; sampled source points are not curve anchors.
  if (stroke.knots) return stroke.knots;
  if (stroke.segments?.length) return [stroke.segments[0].start, ...stroke.segments.map(s => s.end)];
  return stroke.points ?? [];
}

function extremes(a, b, c, d) {
  // Derivative / 3 = A*t*t + B*t + C. Scale before solving.
  const scale = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d), 1);
  const [p,q,r,s] = [a,b,c,d].map(v => v / scale);
  const A = -p+3*q-3*r+s, B = 2*(p-2*q+r), C = q-p;
  let roots;
  if (A === 0) roots = B === 0 ? [] : [-C/B];
  else {
    const disc = B*B-4*A*C;
    if (disc < 0) roots = [];
    else {
      const h = -0.5*(B + (B >= 0 ? 1 : -1)*Math.sqrt(disc));
      roots = h === 0 ? [-B/(2*A)] : [h/A, C/h];
    }
  }
  return roots.filter(t => t > 0 && t < 1).map(t => {
    const u = 1-t;
    return u*u*u*a+3*u*u*t*b+3*u*t*t*c+t*t*t*d;
  });
}

export function trueExtent(stroke, source = 0) {
  const ps = anchors(stroke);
  if (!ps.length) return null;
  let minX=Infinity, minY=Infinity, maxX=-Infinity, maxY=-Infinity;
  const include = p => {
    minX=Math.min(minX,p.x); maxX=Math.max(maxX,p.x);
    minY=Math.min(minY,p.y); maxY=Math.max(maxY,p.y);
  };
  ps.forEach((p,i) => include(point(p,source,`anchors[${i}]`)));
  (stroke.segments ?? []).forEach((s,i) => {
    const field=`segments[${i}]`;
    include(point(s.start,source,`${field}.start`));
    include(point(s.end,source,`${field}.end`));
    if (s.type !== 'cubic') return;
    point(s.c1,source,`${field}.c1`); point(s.c2,source,`${field}.c2`);
    for (const x of extremes(s.start.x,s.c1.x,s.c2.x,s.end.x)) {
      minX=Math.min(minX,x); maxX=Math.max(maxX,x);
    }
    for (const y of extremes(s.start.y,s.c1.y,s.c2.y,s.end.y)) {
      minY=Math.min(minY,y); maxY=Math.max(maxY,y);
    }
  });
  return {minX,minY,maxX,maxY};
}

// Identity is stroke.id when present, otherwise its glyph index.
// Point targets carry strokeId; axis-only line targets have only x or y.
export function buildSnapTargets(strokes, excluded = []) {
  if (excluded == null) excluded = [];
  if (!Array.isArray(excluded) && !(excluded instanceof Set)) {
    throw new TypeError('Excluded strokes must be an array or Set of stroke ids (or indexes)');
  }
  const omitted = new Set(excluded), targets=[];
  (strokes ?? []).forEach((stroke,index) => {
    const strokeId=stroke.id ?? index;
    if (omitted.has(strokeId)) return;
    const box=trueExtent(stroke,`${index} (${String(strokeId)})`);
    if (!box) return;
    const ps=anchors(stroke);
    ps.forEach((p,i) => targets.push({kind:i===0 || i===ps.length-1?'end':'anchor',strokeId,x:p.x,y:p.y}));
    targets.push({kind:'centre',strokeId,x:box.minX/2+box.maxX/2,y:box.minY/2+box.maxY/2});
  });
  targets.push({kind:'canvasCentre',x:SIZE/2},{kind:'canvasCentre',y:SIZE/2});
  for (const axis of ['x','y']) for (const value of [SAFE_INSET,SIZE-SAFE_INSET]) {
    targets.push({kind:'safeArea',[axis]:value});
  }
  return targets;
}

const AXES = ['x', 'y'];
const TIE = 1e-9; // CSS pixels, used only for ranking, never for thresholds.

function validate(targets, zoom) {
  if (!Number.isFinite(zoom) || zoom <= 0) throw new RangeError('zoom must be finite and positive');
  for (const target of targets) for (const axis of AXES) {
    if (Object.hasOwn(target, axis) &&
        (typeof target[axis] !== 'number' || !Number.isFinite(target[axis]))) {
      throw new TypeError(`Target ${axis} must be a finite number`);
    }
  }
}

function choose(values, targets, axis, zoom, held) {
  const lines = targets.filter(t => Object.hasOwn(t, axis)).map(t => t[axis]);
  if (held && held.index < values.length && lines.includes(held.target)) {
    const shift = held.target - values[held.index];
    if (Math.abs(shift) * zoom <= 12) return {...held, shift};
  }
  const pairs = [];
  values.forEach((value, index) => lines.forEach(target => {
    const shift = target - value, distance = Math.abs(shift) * zoom;
    if (distance <= 8) pairs.push({index, target, shift, distance});
  }));
  if (!pairs.length) return null;
  // Compare against the absolute minimum to avoid order-dependent epsilon chains.
  // Scan rather than spreading candidates into function arguments: dense
  // strokes can produce more pairs than the engine's argument limit.
  let minimum = Infinity;
  for (const pair of pairs) minimum = Math.min(minimum, pair.distance);
  const tied = pairs.filter(p => p.distance - minimum <= TIE);
  tied.sort((a,b) => Number(b.target === SIZE/2) - Number(a.target === SIZE/2) ||
    a.shift - b.shift || a.target - b.target || a.index - b.index);
  const {index, target, shift} = tied[0];
  return {index, target, shift};
}

// Feed back state from the preceding call; coordinates always describe raw input.
export function snapPoint(raw, targets, zoom, state = {}) {
  validate(targets, zoom);
  point(raw, 'moving', 'point');
  const result = {...raw}, next = {};
  for (const axis of AXES) {
    next[axis] = choose([raw[axis]], targets, axis, zoom, state[axis]);
    if (next[axis]) result[axis] = next[axis].target;
  }
  return {point: result, state: next};
}

// State identifies a feature by its index; keep topology fixed during a drag.
// The returned copy translates anchors, source samples and curve handles equally.
export function snapStroke(raw, targets, zoom, state = {}) {
  validate(targets, zoom);
  const box = trueExtent(raw), features = [...anchors(raw)];
  if (box) features.push({x:box.minX/2+box.maxX/2, y:box.minY/2+box.maxY/2});
  const shift = {x:0,y:0}, next = {};
  for (const axis of AXES) {
    next[axis] = choose(features.map(p => p[axis]), targets, axis, zoom, state[axis]);
    if (next[axis]) shift[axis] = next[axis].shift;
  }
  const translated = structuredClone(raw);
  const move = p => ({...p,x:p.x+shift.x,y:p.y+shift.y});
  for (const field of ['points','knots']) if (translated[field]) translated[field] = translated[field].map(move);
  if (translated.segments) translated.segments = translated.segments.map(s => {
    for (const field of ['start','end','c1','c2']) if (s[field]) s[field] = move(s[field]);
    return s;
  });
  return {stroke:translated, shift, state:next};
}
