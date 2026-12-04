import {check,assert} from './support.mjs';
import * as shapes from '../../src/glyph/engine/shapes.mjs';
import {fitStroke} from '../../src/glyph/engine/geometry.mjs';
import {knots} from '../../src/glyph/engine/edit.mjs';
import {Drawing,TouchDrawing} from '../../src/glyph/engine/drawing.mjs';
import {fillPath,isFillable} from '../../src/glyph/engine/fill.mjs';
import {glyphPaths,exportSVG} from '../../src/glyph/engine/renderer.mjs';

const sources=()=>Object.fromEntries([
 ...['circle','square','rectangle','triangle'].map(k=>[k,shapes[k](100,100,300,300)]),
 ['freehand',fitStroke(Array.from({length:41},(_,i)=>({x:200+90*Math.cos(i*Math.PI/20),y:200+90*Math.sin(i*Math.PI/20)})))]
]);
// G12 Note 1 R1 replaces the superseded distance-based R1-R8.
export const actions=[['move point','point',{index:0,x:120,y:80}],['bend','handle',{index:0,handle:'c1',x:160,y:70}],['straight','segment',{index:0,curved:false}],['curved','segment',{index:0,curved:true}],['add','add',{index:0,t:.5}],['remove','remove',{index:0}],['move','transform',{dx:8}],['scale','transform',{scale:1.08}],['rotate','transform',{angle:.15}],['duplicate','duplicate',{}],['brush width','brush-width',{value:20}]];
for(const [kind,source] of Object.entries(sources()))for(const [label,action,args] of actions){
 check(`G12 Note 1 R1 ${kind} filled ${label} one undo and redo`,()=>{
  let stroke={...source,fill:true};
  // Make each requested edit meaningful, including removal from a triangle.
  const setup=new Drawing({glyph:{strokes:[stroke]}}),se=new TouchDrawing(setup).editor;se.selection.stroke=0;
  if(action==='handle'||label==='straight')se.apply('segment',{index:0,curved:true});
  if(label==='curved')se.apply('segment',{index:0,curved:false});
  if(action==='remove')se.apply('add',{index:0,t:.5});
  stroke=structuredClone(setup.glyph.strokes[0]);
  const model=new Drawing({glyph:{strokes:[stroke]}}),editor=new TouchDrawing(model).editor;editor.selection.stroke=0;
  const before=structuredClone(model.glyph),svg=exportSVG(before);
  editor.apply(action,args);const after=structuredClone(model.glyph);
  assert.notDeepEqual(after,before);assert.equal(model.past.length,1);
  for(const s of after.strokes){assert.equal(s.closed,true);assert.equal(s.fill,true);assert.equal(isFillable(s),true);assert.ok(fillPath(s));assert.ok(glyphPaths({strokes:[s]}).paths.includes(fillPath(s)));assert.deepEqual(s.segments.at(-1).end,s.segments[0].start);}
  model.undo();assert.deepEqual(model.glyph,before);assert.equal(exportSVG(model.glyph),svg);
  model.redo();assert.deepEqual(model.glyph,after);
 });
}
check('G12 Note 1 R2 stored-open fill retained but unavailable, regardless of anchor gap',()=>{
 for(const closed of [false,true])for(const gap of [0,.001,.1,1,2,2.0001,2.001,3.5]){
  const s={...shapes.square(100,100,300,300),closed,fill:true};s.segments.at(-1).end={x:100+gap,y:100};
  assert.equal(isFillable(s),closed);assert.equal(Boolean(fillPath(s)),closed);
 }
 const m=new Drawing({glyph:{strokes:[{...shapes.square(100,100,300,300),closed:false,fill:true}]}}),e=new TouchDrawing(m).editor;e.selection.stroke=0;
 const before=m.snapshot();assert.equal(e.apply('fill'),false);assert.deepEqual(m.snapshot(),before);assert.equal(m.past.length,0);
});
