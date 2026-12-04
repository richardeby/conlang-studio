import {check,assert,finite} from './support.mjs';
import {Drawing,TouchDrawing,finishStroke} from '../../src/glyph/engine/drawing.mjs';
import {editStroke,knots} from '../../src/glyph/engine/edit.mjs';
import {evaluate,distance,line} from '../../src/glyph/engine/geometry.mjs';
import {outlineStroke,presets} from '../../src/glyph/engine/brush.mjs';
const clone=x=>structuredClone(x);
export const curve=()=>({points:[{x:60,y:90,time:0},{x:240,y:260,time:10},{x:420,y:120,time:100}],segments:[{type:'cubic',start:{x:60,y:90},c1:{x:140,y:30},c2:{x:300,y:360},end:{x:420,y:120}}],closed:false,width:{baseWidth:14,preset:'Even',cap:'round',pointFactors:[.5,2,1]}});
const actions=[['point',{index:0,x:-30,y:60}],['handle',{index:0,handle:'c1',x:120,y:180}],['segment',{index:0,curved:false}],['add',{index:0,t:.4}],['remove',{index:1}],['width',{index:0,factor:.5}],['transform',{dx:24,dy:-10}],['transform',{scale:1.7}],['transform',{angle:Math.PI/3}],['duplicate',{}]];
for(const preset of presets)for(const cap of ['round','flat'])check(`G4 every edit preserves ${preset}/${cap}, exact undo redo`,()=>{
  for(const [action,args]of actions){let s=curve();s.width.preset=preset;s.width.cap=cap;s=editStroke(s,'add',{index:0,t:.5});s=editStroke(s,'width',{index:0,factor:.7});
    const m=new Drawing({glyph:{strokes:[s,curve()]}}),input=new TouchDrawing(m),e=input.editor;e.selection.stroke=0;
    const before=clone(m.glyph);e.apply(action,args);const after=clone(m.glyph);assert.notDeepEqual(after,before);assert.equal(m.past.length,1);
    const edited=after.strokes[action==='duplicate'?2:0];assert.deepEqual(edited.width,s.width);assert.deepEqual(after.strokes[1],before.strokes[1]);finite(edited);outlineStroke(edited,edited.width);
    if(action!=='width')assert.equal(knots(edited)[0].widthFactor,.7);
    m.undo();assert.deepEqual(m.glyph,before);m.redo();assert.deepEqual(m.glyph,after);
  }
});
check('G4 affine transform matches controls and knots; width profile unchanged',()=>{
  const s=curve(),args={dx:8,dy:-9,scale:2,angle:Math.PI/2,center:{x:100,y:100}},out=editStroke(s,'transform',args);
  const expected=p=>({x:100-2*(p.y-100)+8,y:100+2*(p.x-100)-9});
  for(const key of ['start','end','c1','c2']){const p=expected(s.segments[0][key]);assert.ok(distance(out.segments[0][key],p)<1e-9);}
  assert.deepEqual(out.points,s.points);assert.deepEqual(out.width,s.width);
});
check('G4 exact de Casteljau insertion and straight/curve endpoints',()=>{
  const s=curve(),out=editStroke(s,'add',{index:0,t:.4});assert.equal(knots(out).length,3);
  for(let i=0;i<=100;i++){const t=i/100,p=evaluate(s.segments[0],t),q=t<=.4?evaluate(out.segments[0],t/.4):evaluate(out.segments[1],(t-.4)/.6);assert.ok(distance(p,q)<1e-9);}
  const straight=editStroke(s,'segment',{index:0,curved:false});assert.equal(straight.segments[0].type,'line');
  const curved=editStroke(straight,'segment',{index:0,curved:true});assert.equal(curved.segments[0].type,'cubic');
  assert.deepEqual(curved.segments[0].start,s.segments[0].start);assert.deepEqual(curved.segments[0].end,s.segments[0].end);
});
check('G4 widths follow actual curve knots smoothly, defaults, zero and closed seam',()=>{
  const ps=[{x:0,y:0},{x:100,y:0},{x:100,y:100}],s={points:ps,segments:[line(ps[0],ps[1]),line(ps[1],ps[2]),line(ps[2],ps[0])],closed:true};
  const a=editStroke(editStroke(s,'width',{index:0,factor:.5}),'width',{index:1,factor:2});
  const samples=outlineStroke(a,{baseWidth:10}).samples;assert.equal(samples[0].width,5);assert.equal(samples[200].width,20);assert.equal(samples[100].width,12.5);assert.deepEqual(samples[0],samples.at(-1));
  for(let i=1;i<samples.length;i++)assert.ok(Math.abs(samples[i].width-samples[i-1].width)<.2);
  const zero=editStroke(s,'width',{index:0,factor:0});assert.equal(outlineStroke(zero,{baseWidth:10}).samples[0].width,1);
  const one=editStroke(s,'width',{index:0,factor:1});assert.deepEqual(outlineStroke(one),outlineStroke(s));
});
check('G4 touch selection is inert, 44px targets, drag once, pan zoom, cancel on second finger',()=>{
  const m=new Drawing({glyph:{strokes:[curve(),curve()]}}),input=new TouchDrawing(m);input.tool='edit';const e=input.editor;
  const tap=p=>{input.down(1,p,512);input.up(1,p,512);};const before=clone(m.glyph);tap(evaluate(curve().segments[0],.5));assert.equal(e.selection.stroke,1);assert.deepEqual(m.glyph,before);assert.equal(m.past.length,0);
  tap(evaluate(curve().segments[0],.5));assert.equal(e.selection.segment,0);assert.equal(m.past.length,0);
  input.view={scale:1.5,x:-30,y:20};const p=knots(e.stroke)[0],css={x:p.x*1.5-30+21,y:p.y*1.5+20+21};
  input.down(1,css,512);input.move(1,{x:css.x+30,y:css.y+15},512);input.up(1,{x:css.x+30,y:css.y+15},512);
  assert.equal(m.past.length,1);assert.equal(knots(e.stroke)[0].x,p.x+20);assert.equal(knots(e.stroke)[0].y,p.y+10);assert.deepEqual(m.glyph.strokes[0],before.strokes[0]);
  const completed=clone(m.glyph),h=e.handles().find(h=>h.kind==='handle'),hp={x:h.point.x*1.5-30,y:h.point.y*1.5+20};
  input.down(1,hp,512);input.move(1,{x:hp.x+50,y:hp.y},512);assert.deepEqual(e.snapshot().glyph,completed);
  input.down(2,{x:350,y:350},512);assert.deepEqual(m.glyph,completed);input.up(1,hp,512);input.up(2,{x:350,y:350},512);assert.equal(m.past.length,1);
});
check('G4 duplicate independent, 60 edits survive snapshot and replay',()=>{
 const m=new Drawing({glyph:{strokes:[curve()]}}),input=new TouchDrawing(m),e=input.editor;e.selection.stroke=0;e.apply('duplicate');assert.equal(m.glyph.strokes.length,2);assert.deepEqual(m.glyph.strokes[0],m.glyph.strokes[1]);
 const original=clone(m.glyph.strokes[0]),states=[clone(m.glyph)];for(let i=0;i<60;i++){e.apply('point',{index:0,x:i,y:80});states.push(clone(m.glyph));}assert.deepEqual(m.glyph.strokes[0],original);
 const reopened=new Drawing(m.snapshot());for(let i=59;i>=0;i--){assert.ok(reopened.undo());assert.deepEqual(reopened.glyph,states[i]);}for(let i=1;i<=60;i++){assert.ok(reopened.redo());assert.deepEqual(reopened.glyph,states[i]);}
});
check('G4 odd strokes remain finite and remove only to minimum',()=>{
 const cases=[[],[{x:60,y:60}],[{x:-50,y:30},{x:600,y:200}],Array.from({length:1000},(_,i)=>({x:i,y:100,time:i})),[{x:0,y:0},{x:200,y:200},{x:0,y:200},{x:200,y:0}]];
 for(const points of cases){let s=finishStroke({points,tool:'draw',smoothing:'Normal',width:{baseWidth:9,preset:'Brush',cap:'flat'}});const count=knots(s).length;for(let i=0;i<count+2;i++)s=editStroke(s,'remove',{index:0});finite(s);finite(outlineStroke(s,s.width));assert.ok(knots(s).length<=(s.closed?3:1));if(points.length)assert.ok(knots(s).length>=1);}
 assert.throws(()=>editStroke(curve(),'point',{index:0,x:Infinity,y:1}),/finite/);assert.throws(()=>editStroke(curve(),'width',{index:0,factor:-1}),/nonnegative/);
});
check('G4 dragging an unselected stroke never changes selection or data',()=>{
 const m=new Drawing({glyph:{strokes:[curve()]}}),input=new TouchDrawing(m);input.tool='edit';const p=evaluate(curve().segments[0],.5),before=clone(m.glyph);
 input.down(1,p,512);input.move(1,{x:p.x+7,y:p.y},512);input.up(1,{x:p.x+7,y:p.y},512);
 assert.equal(input.editor.selection.stroke,null);assert.deepEqual(m.glyph,before);assert.equal(m.past.length,0);
 input.editor.selection.stroke=0;assert.throws(()=>input.editor.apply('width',{index:0,factor:NaN}),/finite/);assert.deepEqual(m.glyph,before);assert.equal(m.past.length,0);
});
