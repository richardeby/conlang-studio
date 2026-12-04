import {Drawing} from './drawing.mjs';
export const RESTORE_MS=30*24*60*60*1000;
export const newId=()=>crypto.randomUUID();
export const activeStates=states=>states.filter(s=>s.deletedAt==null).sort((a,b)=>(b.updatedAt??0)-(a.updatedAt??0));
export const restorable=(state,now=Date.now())=>state.deletedAt!=null&&now-state.deletedAt<RESTORE_MS;
export function blankState(name='Untitled glyph',now=Date.now()){
  if(typeof name!=='string')throw new TypeError('Glyph name must be text');
  return {...new Drawing({glyph:{id:newId(),name,colour:'#f1f1f5',strokes:[]}}).snapshot(),updatedAt:now};
}
export function copyState(state,id=newId(),now=Date.now()){
  const result=structuredClone(state);result.glyph.id=id;
  for(const g of [...result.past,...result.future])g.id=id;
  result.updatedAt=now;delete result.deletedAt;return result;
}
function object(value,label){if(!value||typeof value!=='object'||Array.isArray(value))throw new TypeError(label+' must be an object');}
function number(value,label){if(typeof value!=='number'||!Number.isFinite(value))throw new TypeError(label+' must be finite');}
function point(p){object(p,'Point');number(p.x,'Point x');number(p.y,'Point y');if(p.time!==undefined)number(p.time,'Point time');if(p.widthFactor!==undefined){number(p.widthFactor,'Point width');if(p.widthFactor<0)throw Error('Negative point width');}}
function width(w){object(w,'Width');number(w.baseWidth,'Base width');if(w.baseWidth<1||w.baseWidth>64)throw Error('Base width must be 1–64');if(!['Even','Taper','Taper start','Taper end','Brush'].includes(w.preset)||!['round','flat'].includes(w.cap))throw Error('Invalid brush settings');}
function points(p){if(!Array.isArray(p)||!p.length)throw Error('Stroke points must be a nonempty array');p.forEach(point);}
function glyph(g){
  object(g,'Glyph');if(typeof g.id!=='string'||!g.id||g.id==='@active')throw Error('Glyph ID must be nonempty text');
  if(typeof g.name!=='string')throw Error('Glyph name must be text');
  if(typeof g.colour!=='string'||!/^#[0-9a-f]{6}$/i.test(g.colour))throw Error('Invalid glyph colour');
  if(!Array.isArray(g.strokes))throw Error('Glyph strokes must be an array');
  for(const s of g.strokes){object(s,'Stroke');points(s.points);width(s.width);
    if(s.source!==undefined)points(s.source);if(s.knots!==undefined)points(s.knots);
    if(s.width.pointFactors!==undefined){if(!Array.isArray(s.width.pointFactors)||s.width.pointFactors.length!==s.points.length)throw Error('Point factors must match points');for(const f of s.width.pointFactors){number(f,'Point factor');if(f<0)throw Error('Negative point factor');}}
    if(!Array.isArray(s.segments))throw Error('Stroke segments must be an array');
    if(s.knots&&s.knots.length!==(s.segments.length?(s.closed?s.segments.length:s.segments.length+1):1))throw Error('Knots must match segments');
    for(const segment of s.segments){object(segment,'Segment');if(!['line','cubic'].includes(segment.type))throw Error('Invalid segment');point(segment.start);point(segment.end);if(segment.type==='cubic'){point(segment.c1);point(segment.c2);}}
  }
}
export function validateState(s){
  object(s,'Saved glyph');glyph(s.glyph);
  for(const key of ['past','future']){if(!Array.isArray(s[key]))throw Error('Invalid glyph history');s[key].forEach(glyph);if(s[key].some(g=>g.id!==s.glyph.id))throw Error('History belongs to another glyph');}
  number(s.updatedAt,'Last changed date');if(s.deletedAt!=null)number(s.deletedAt,'Deletion date');
  if(s.draft!==null){object(s.draft,'Draft');points(s.draft.points);width(s.draft.width);if(!['draw','line'].includes(s.draft.tool)||!['Loose','Normal','Tight'].includes(s.draft.smoothing))throw Error('Invalid draft');}
  return s;
}
// Legacy G1–G4 records did not require a name or modification date.
export function normalizeState(state){
  const s=structuredClone(state);s.updatedAt??=0;s.glyph.id??='current';s.glyph.name??='Untitled glyph';
  s.past??=[];s.future??=[];s.draft??=null;
  for(const g of [...s.past,...s.future]){g.id=s.glyph.id;g.name??=s.glyph.name;}
  return s;
}
export function backupText(states){return JSON.stringify({format:'glyph-pad',version:1,glyphs:states.map(normalizeState)},null,2);}
function canonical(value){if(Array.isArray(value))return value.map(canonical);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));return value;}
function content(state){const s=structuredClone(state);delete s.updatedAt;delete s.glyph.id;for(const g of [...s.past,...s.future])delete g.id;return JSON.stringify(canonical(s));}
export function importStates(text,existing){
  let data;try{data=JSON.parse(text);}catch{throw Error('Invalid JSON backup');}
  object(data,'Backup');if(data.format!=='glyph-pad'||data.version!==1||!Array.isArray(data.glyphs))throw Error('Unsupported Glyph Pad backup');
  data.glyphs.forEach(validateState); // Validate the ENTIRE file before writing anything.
  const known=existing.map(normalizeState),added=[];let skipped=0;
  for(const original of data.glyphs){let state=structuredClone(original);const match=known.find(s=>s.glyph.id===state.glyph.id);
    if(match){if(known.some(s=>content(s)===content(state))){skipped++;continue;}
      const deletedAt=state.deletedAt;state=copyState(state);if(deletedAt!=null)state.deletedAt=deletedAt;}
    known.push(state);added.push(state);
  }
  return {added,skipped};
}
