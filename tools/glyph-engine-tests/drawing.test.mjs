import {check,assert,finite} from './support.mjs';
import {Drawing,TouchDrawing,finishStroke,rawStroke} from '../../src/glyph/engine/drawing.mjs';
import {fitStroke,tolerances} from '../../src/glyph/engine/geometry.mjs';
import {outlineStroke,presets} from '../../src/glyph/engine/brush.mjs';
import {odd,shaky} from './strokes.mjs';
const width={baseWidth:12,preset:'Even',cap:'round'};
const draft=(points,tool='draw',smoothing='Normal')=>({points,tool,smoothing,width});
for(const [name,points] of Object.entries(odd))check('capture odd '+name,()=>{
  const model=new Drawing();model.draft=draft(points);model.commit();finite(model.snapshot());
  assert.equal(model.glyph.strokes.length,points.length?1:0);
  if(points.length)assert.deepEqual(model.glyph.strokes[0].source,points);
});
for(const [smoothing,tolerance] of Object.entries(tolerances))check('drawing smoothing '+smoothing,()=>{
  assert.equal(tolerance,{Loose:1,Normal:3,Tight:6}[smoothing]);
  const actual=finishStroke(draft(shaky,'draw',smoothing));
  assert.deepEqual(actual,{...fitStroke(shaky,{smoothing}),width});
});
for(const reverse of [false,true])check('straight drag '+reverse,()=>{
  const ps=[{x:420,y:33,time:0},{x:30,y:455,time:20}];if(reverse)ps.reverse();
  const result=finishStroke(draft([ps[0],{x:99,y:99},ps[1]],'line'));
  assert.equal(result.segments.length,1);assert.equal(result.segments[0].type,'line');
  assert.deepEqual(result.segments[0].start,ps[0]);assert.deepEqual(result.segments[0].end,ps[1]);
});
for(const preset of presets)for(const cap of ['round','flat'])check('capture brush '+preset+' '+cap,()=>{
  const model=new Drawing();model.draft={...draft([{x:10,y:10,time:0},{x:20,y:10,time:100},{x:200,y:10,time:101}]),width:{baseWidth:30,preset,cap}};
  model.commit();const saved=model.snapshot();model.draft={...draft([{x:4,y:8}]),width:{baseWidth:1,preset:'Even',cap:'round'}};model.commit();
  assert.deepEqual(model.glyph.strokes[0],saved.glyph.strokes[0]);
  const {samples}=outlineStroke(model.glyph.strokes[0],model.glyph.strokes[0].width);
  assert.ok(samples.every(p=>p.width>=1));if(preset==='Brush')assert.ok(samples[0].width>samples.at(-1).width);
});
check('100 step history, erase, reopen and branch',()=>{
  let model=new Drawing();const states=[model.snapshot().glyph];
  for(let i=0;i<60;i++){model.draft=draft([{x:i*4,y:30},{x:i*4,y:70}]);model.commit();states.push(model.snapshot().glyph);}
  for(let i=0;i<10;i++){assert.equal(model.erase({x:i*4,y:50},0),true);states.push(model.snapshot().glyph);}
  model=new Drawing(model.snapshot());
  for(let i=states.length-2;i>=0;i--){assert.equal(model.undo(),true);assert.deepEqual(model.glyph,states[i]);}
  assert.equal(model.undo(),false);
  for(let i=1;i<states.length;i++){assert.equal(model.redo(),true);assert.deepEqual(model.glyph,states[i]);}
  assert.equal(model.redo(),false);model.undo();model.draft=draft([{x:300,y:300}]);model.commit();assert.equal(model.redo(),false);
  const before=model.snapshot();assert.equal(model.erase({x:500,y:500},0),false);assert.deepEqual(model.snapshot(),before);
});
check('draft recovery preserves source and one undoable stroke',()=>{
  const model=new Drawing();model.draft=draft(shaky);const reopened=new Drawing(model.snapshot());reopened.commit();
  assert.deepEqual(reopened.glyph.strokes[0].source,shaky);assert.equal(reopened.past.length,1);assert.equal(reopened.draft,null);
});
check('two fingers cancel draft, lift separately, then map drawing',()=>{
  const model=new Drawing();let paints=0,saves=0;const input=new TouchDrawing(model,{paint:()=>paints++,changed:()=>saves++});
  assert.equal(input.smoothing,'Normal');
  input.down(1,{x:100,y:100,time:0},512);input.move(1,{x:150,y:100,time:10},512);
  assert.equal(model.draft.points.length,2);assert.equal(paints,2);
  input.down(2,{x:250,y:100,time:10},512);assert.equal(model.draft,null);
  input.move(2,{x:350,y:200,time:20},512);assert.ok(input.view.scale>1);
  input.up(2,{x:350,y:200},512);input.move(1,{x:200,y:100},512);input.up(1,{x:200,y:100},512);
  assert.equal(model.glyph.strokes.length,0);
  const p={x:230,y:170,time:100},mapped=input.map(p,512);input.down(3,p,512);input.up(3,p,512);
  assert.deepEqual(model.glyph.strokes[0].points[0],mapped);assert.ok(saves>=4);
});
check('pan keeps zoom, erase maps zoom, cancel restores and resize keeps tool',()=>{
  const model=new Drawing();const input=new TouchDrawing(model);input.tool='line';
  input.down(1,{x:100,y:100,time:0},512);input.move(1,{x:200,y:200,time:5},512);
  input.up(1,{x:200,y:200,time:5},512,true);assert.equal(model.glyph.strokes.length,0);
  input.down(1,{x:100,y:100,time:0},512);input.up(1,{x:200,y:200,time:5},512);
  input.down(2,{x:100,y:100},512);input.down(3,{x:200,y:100},512);
  input.move(2,{x:150,y:150},512);input.move(3,{x:250,y:150},512);
  assert.deepEqual(input.view,{x:50,y:50,scale:1});input.up(2,{x:150,y:150},512);input.up(3,{x:250,y:150},512);
  input.view={x:50,y:50,scale:2};input.tool='erase';input.down(4,{x:350,y:350},512);input.up(4,{x:350,y:350},512);
  assert.equal(model.glyph.strokes.length,0);model.undo();assert.equal(model.glyph.strokes.length,1);
  input.tool='line';input.down(5,{x:150,y:150},512);const first={...model.draft.points[0]};input.move(5,{x:350,y:350},1024);
  assert.deepEqual(model.draft.points[0],first);assert.equal(input.tool,'line');assert.deepEqual(input.view,{x:50,y:50,scale:2});
  assert.deepEqual(rawStroke(model.draft.points,width).points,model.draft.points);
});
