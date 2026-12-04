import {check,assert,finite} from './support.mjs';
import {circle,square,rectangle,triangle} from '../../src/glyph/engine/shapes.mjs';
import {Drawing,TouchDrawing,rawStroke} from '../../src/glyph/engine/drawing.mjs';
import {editStroke,knots,canRemovePoint} from '../../src/glyph/engine/edit.mjs';
import {distance,evaluate} from '../../src/glyph/engine/geometry.mjs';
import {readFileSync} from 'node:fs';
import {exportSVG} from '../../src/glyph/engine/renderer.mjs';
const clone=x=>structuredClone(x),json=x=>JSON.stringify(x);
const close=(a,b)=>assert.ok(distance(a,b)<=.001,`${json(a)} != ${json(b)}`);
const setup=s=>{const m=new Drawing({glyph:{strokes:[s]}}),t=new TouchDrawing(m);t.tool='edit';t.snap=false;t.editor.selection.stroke=0;return {m,t,e:t.editor};};
const drag=(t,a,b,cancel=false)=>{t.down(1,a,512);t.move(1,b,512);t.up(1,b,512,cancel);};
const closed=s=>{assert.equal(s.closed,true);close(s.segments[0].start,s.segments.at(-1).end);};
function history(m,action,steps=1){const before=json(m.glyph),n=m.past.length;action();const after=json(m.glyph);assert.equal(m.past.length,n+steps);if(steps){assert.notEqual(before,after);m.undo();assert.equal(json(m.glyph),before);m.redo();assert.equal(json(m.glyph),after);}else assert.equal(after,before);const reload=new Drawing(JSON.parse(json(m.snapshot())));assert.equal(json(reload.glyph),after);return reload;}

check('G10 R12 retained fixtures open and fixed point edits preserve JSON and Node SVG bytes',()=>{
 const read=(name,ext)=>readFileSync(new URL(`./fixtures/${name}.${ext}`,import.meta.url),'utf8');
 for(const name of ['empty','close-pair','crossing','curved-multi','edge','gap-0','gap-1_5','gap-1_999','gap-2_001','tiny']){
  const state=JSON.parse(read(name,'json')).glyphs[0],m=new Drawing(state);
  assert.equal(json(m.glyph),json(state.glyph));assert.equal(exportSVG(m.glyph),read('node-svg-reference/'+name,'svg'));
  if(name==='empty')continue;
  const p=knots(m.glyph.strokes[0])[0];m.change(g=>g.strokes[0]=editStroke(g.strokes[0],'point',{index:0,x:p.x+10,y:p.y+10}));
  assert.deepEqual(m.glyph,JSON.parse(read(name+'-edited','json')).glyphs[0].glyph);
  assert.equal(exportSVG(m.glyph),read('node-svg-reference/'+name+'-edited','svg'));
 }
});

check('G10 R9 odd brush values refuse wrong types and nonfinite inputs atomically',()=>{
 for(const value of ['',null,true,[],{},'10','\u2028',NaN,Infinity]){
  const {m,e}=setup(square(100,100,200,200)),before=json(m.snapshot());
  assert.throws(()=>e.apply('brush-width',{value}),/finite/);assert.equal(json(m.snapshot()),before);
 }
});

for(const make of [circle,square,rectangle,triangle])for(const delta of [0,.001,.1,1,20])check(`G10 R1 R10 ${make.name} anchor delta ${delta}`,()=>{
 const s=make(100,100,200,200),{m,t,e}=setup(s),before=knots(s),p=before[0];
 history(m,()=>drag(t,p,{x:p.x+delta,y:p.y-delta}),delta?1:0);
 close(knots(e.stroke)[0],{x:p.x+delta,y:p.y-delta});closed(e.stroke);
 for(let i=1;i<before.length;i++)close(knots(e.stroke)[i],before[i]);
 if(delta&&s.segments[0].type==='cubic'){
  close(e.stroke.segments[0].c1,{x:s.segments[0].c1.x+delta,y:s.segments[0].c1.y-delta});
  close(e.stroke.segments.at(-1).c2,{x:s.segments.at(-1).c2.x+delta,y:s.segments.at(-1).c2.y-delta});
 }
});
check('G10 R1 R12 exact joins, open endpoint and 1.5 gap retain endpoint semantics',()=>{
 for(const gap of [0,.0005,1.5,20]){
  const s=rawStroke([{x:100,y:100},{x:200,y:100},{x:200,y:200},{x:100+gap,y:100}],{baseWidth:4}),{m,t,e}=setup(s);
  history(m,()=>drag(t,{x:100,y:100},{x:110,y:95}));
  close(knots(e.stroke)[0],{x:110,y:95});close(knots(e.stroke).at(-1),gap<=.001?{x:110,y:95}:knots(s).at(-1));
  for(let i=1;i<3;i++)close(knots(e.stroke)[i],knots(s)[i]);
 }
});
for(let index=0;index<4;index++)for(const handle of ['c1','c2'])check(`G10 R2 R10 circle handle ${index} ${handle}`,()=>{
 for(const delta of [.001,.1,20,'anchor']){
  const s=circle(100,100,300,300),{m,t,e}=setup(s),p=s.segments[index][handle],q=delta==='anchor'?s.segments[index][handle==='c1'?'start':'end']:{x:p.x+delta,y:p.y};
  history(m,()=>drag(t,p,q));const result=e.stroke;
  assert.equal(knots(result).length,4);assert.deepEqual(knots(result),knots(s));
  for(let j=0;j<4;j++)for(const key of ['start','end','c1','c2'])close(result.segments[j][key],j===index&&key===handle?q:s.segments[j][key]);
  assert.equal(result.segments[index].type,'cubic');
 }
});
check('G10 R1 R2 R10 snap hold release return cancel and single history',()=>{
 for(const kind of ['point','handle']){
  const {m,t,e}=setup(circle(100,100,300,300));t.snap=true;
  m.glyph.strokes.push(rawStroke([{x:205,y:400},{x:205,y:450}],{baseWidth:4}));
  const p=kind==='point'?knots(e.stroke)[0]:e.stroke.segments[0].c1;
  const value=()=>kind==='point'?knots(e.stroke)[0]:e.stroke.segments[0].c1;
  const before=json(m.glyph);t.down(1,p,512);
  for(const [x,want] of [[261,256],[268,256],[268.001,268.001],[210,205],[217,205],[217.001,217.001],[257,256]]){
   t.move(1,{x,y:170},512);assert.ok(Math.abs(value().x-want)<1e-8);assert.equal(m.past.length,0);
  }
  t.up(1,{x:257,y:170},512);assert.equal(m.past.length,1);m.undo();assert.equal(json(m.glyph),before);m.redo();
  e.selection.stroke=0;const start=clone(value()),saved=json(m.glyph),n=m.past.length;drag(t,start,{x:350,y:350},true);assert.equal(json(m.glyph),saved);assert.equal(m.past.length,n);
 }
});
check('G10 R3 R10 segment toggles ordinary and closing, no-op and exact undo',()=>{
 for(const make of [circle,square])for(const index of [0,3]){
  const s=make(100,100,200,200),{m,e}=setup(s),curved=s.segments[index].type!=='cubic';
  history(m,()=>e.apply('segment',{index,curved}));
  assert.equal(knots(e.stroke).length,4);
  for(let j=0;j<4;j++){close(e.stroke.segments[j].start,s.segments[j].start);close(e.stroke.segments[j].end,s.segments[j].end);if(j!==index)assert.deepEqual(e.stroke.segments[j],s.segments[j]);}
  if(curved){close(e.stroke.segments[index].c1,evaluate(s.segments[index],1/3));close(e.stroke.segments[index].c2,evaluate(s.segments[index],2/3));}
  history(m,()=>e.apply('segment',{index,curved}),0);
  if(make===square){history(m,()=>e.apply('segment',{index,curved:false}));for(let j=0;j<4;j++)for(let k=0;k<=20;k++)close(evaluate(e.stroke.segments[j],k/20),evaluate(s.segments[j],k/20));}
 }
});
check('G10 R4 R10 subdivision preserves lines and curves, twice and closing',()=>{
 for(const make of [square,circle])for(const index of [0,3]){
  const {m,e}=setup(make(100,100,200,200));
  for(let repeat=0;repeat<2;repeat++){
   const before=clone(e.stroke),count=knots(before).length;
   history(m,()=>e.apply('add',{index,t:.5}));assert.equal(knots(e.stroke).length,count+1);closed(e.stroke);
   for(let k=0;k<=100;k++){const t=k/100;close(evaluate(before.segments[index],t),evaluate(e.stroke.segments[index+(t>.5?1:0)],t<=.5?t*2:t*2-1));}
  }
 }
 const {m,e}=setup(square(100,100,200,200));history(m,()=>e.apply('add',{index:0,t:.000001}),0);
 history(m,()=>e.apply('add',{index:0,t:.5}));close(knots(e.stroke)[1],{x:150,y:100});
 const short=rawStroke([{x:100,y:100},{x:100.5,y:100}],{baseWidth:4});const a=setup(short);history(a.m,()=>a.e.apply('add',{index:0,t:.5}));assert.equal(knots(a.e.stroke).length,3);
});
check('G10 R5 R10 closed join and nonjoin removal, triangle refusal and old open strokes',()=>{
 for(const make of [square,circle,triangle])for(const index of [0,1]){
  const {m,e}=setup(make(100,100,200,200)),count=knots(e.stroke).length;
  history(m,()=>e.apply('remove',{index}),count===3?0:1);assert.equal(knots(e.stroke).length,3);closed(e.stroke);
  history(m,()=>e.apply('remove',{index:0}),0);history(m,()=>e.apply('remove',{index:null}),0);
 }
 for(const gap of [1.5,20]){const s=rawStroke([{x:100,y:100},{x:200,y:100},{x:100+gap,y:100}],{baseWidth:4}),{m,e}=setup(s);history(m,()=>e.apply('remove',{index:0}));assert.equal(knots(e.stroke).length,2);close(knots(e.stroke)[0],{x:200,y:100});}
});
check('G10 R5 overlapping corners cannot bypass removal minimum (Tester sequence)',()=>{
 for(const gap of [0,.0005]){
  const {m,t,e}=setup(square(100,100,200,200));
  history(m,()=>e.apply('add',{index:0,t:.5}));
  history(m,()=>drag(t,{x:150,y:100},{x:200-gap,y:100}));
  history(m,()=>e.apply('remove',{index:3}));
  assert.equal(knots(e.stroke).length,4);
  for(const index of [0,3]){
   assert.equal(canRemovePoint(e.stroke,index),false);
   history(m,()=>e.apply('remove',{index}),0);closed(e.stroke);
  }
  // Removing one of the coincident anchors still leaves three distinct corners.
  assert.equal(canRemovePoint(e.stroke,1),true);
  history(m,()=>e.apply('remove',{index:1}));
  assert.equal(knots(e.stroke).length,3);closed(e.stroke);
 }
});
check('G10 R5 distinct-corner guard is shared by the Remove control',async()=>{
 const {paintEditing}=await import('../../src/glyph/engine/edit-display.mjs');
 const previous=Object.getOwnPropertyDescriptor(globalThis,'document'),elements=new Map();
 globalThis.document={getElementById(id){if(!elements.has(id))elements.set(id,{setAttribute(name,value){this[name]=value;}});return elements.get(id);}};
 try{
  const {t,e}=setup(square(100,100,200,200));
  e.apply('add',{index:0,t:.5});e.apply('point',{index:1,x:200,y:100});e.apply('remove',{index:3});
  const context=new Proxy({}, {get:()=>()=>{}}),canvas={width:512,height:512,getBoundingClientRect:()=>({width:512}),getContext:()=>context};
  for(const [index,disabled] of [[0,true],[3,true],[1,false],[null,true]]){
   e.selection.point=index;paintEditing(canvas,t);
   assert.equal(elements.get('remove-point').disabled,disabled);
  }
 }finally{if(previous)Object.defineProperty(globalThis,'document',previous);else Reflect.deleteProperty(globalThis,'document');}
});
check('G10 R6 R7 transforms matrix, inverse, full turns and below creation minimum',()=>{
 for(const make of [square,circle,triangle]){
  const s=make(100,100,200,200),{m,e}=setup(s),ns=knots(s),center={x:ns.reduce((a,p)=>a+p.x,0)/ns.length,y:ns.reduce((a,p)=>a+p.y,0)/ns.length};
  for(const args of [{scale:1.1},{angle:Math.PI/12}]){
   const a=setup(s);history(a.m,()=>a.e.apply('transform',args));const scale=args.scale??1,angle=args.angle??0;
   for(let j=0;j<s.segments.length;j++)for(const key of ['start','end','c1','c2'])if(s.segments[j][key]){const p=s.segments[j][key],x=p.x-center.x,y=p.y-center.y;close(a.e.stroke.segments[j][key],{x:center.x+scale*(x*Math.cos(angle)-y*Math.sin(angle)),y:center.y+scale*(x*Math.sin(angle)+y*Math.cos(angle))});}closed(a.e.stroke);
  }
  e.apply('transform',{scale:1.1});e.apply('transform',{scale:1/1.1});
  for(let j=0;j<24;j++)e.apply('transform',{angle:Math.PI/12});
  for(let j=0;j<45;j++)e.apply('transform',{angle:Math.PI/12});for(let j=0;j<45;j++)e.apply('transform',{angle:-Math.PI/12});
  for(let j=0;j<s.segments.length;j++)for(const key of ['start','end','c1','c2'])if(s.segments[j][key])close(e.stroke.segments[j][key],s.segments[j][key]);
  for(let j=0;j<40;j++)e.apply('transform',{scale:1/1.1});assert.ok(distance(knots(e.stroke)[0],knots(e.stroke)[1])<4);closed(e.stroke);finite(e.stroke);
 }
});
check('G10 R8 R10 duplicates independent, zero offset, no selection and undo redo',()=>{
 for(const [action,args] of [['point',{index:0,x:20,y:30}],['handle',{index:0,handle:'c1',x:20,y:30}],['transform',{scale:1.1}],['remove',{index:1}]]){
  const s=circle(450,450,550,550),{m,e}=setup(s);
  history(m,()=>e.apply('duplicate'));assert.equal(m.glyph.strokes.length,2);assert.equal(json(m.glyph.strokes[0]),json(m.glyph.strokes[1]));closed(e.stroke);
  history(m,()=>e.apply('duplicate'));assert.equal(m.glyph.strokes.length,3);e.apply(action,args);assert.equal(json(m.glyph.strokes[0]),json(s));assert.equal(json(m.glyph.strokes[1]),json(s));
  e.clear();history(m,()=>e.apply('duplicate'),0);
 }
});
check('G10 R9 R10 brush width selected only, limits and same-value no-op',()=>{
 const s=square(100,100,200,200);s.width.baseWidth=4;const {m,e}=setup(s);m.glyph.strokes.push(clone(s));
 for(const [value,want] of [[10,10],[1,1],[64,64],[100,64],[-1,1],[1,1]]){
  const before=clone(e.stroke),steps=before.width.baseWidth===want?0:1;history(m,()=>e.apply('brush-width',{value}),steps);assert.equal(e.stroke.width.baseWidth,want);assert.deepEqual(e.stroke.segments,before.segments);assert.deepEqual(e.stroke.points,before.points);assert.equal(m.glyph.strokes[1].width.baseWidth,4);
 }
});
check('G10 R11 body taps do not bend, no-op taps and 250 anchors / 500 targets',()=>{
 const {m,t,e}=setup(square(100,100,300,300));for(const delta of [0,2.9])history(m,()=>drag(t,{x:200,y:100},{x:200+delta,y:100}),0);assert.ok(e.stroke.segments.every(s=>s.type==='line'));
 const ps=Array.from({length:250},(_,i)=>({x:100+i,y:100+i%5})),large=rawStroke(ps,{baseWidth:4}),a=setup(large);a.t.snap=true;
 for(let i=0;i<500;i++)a.m.glyph.strokes.push(rawStroke([{x:i,y:400}],{baseWidth:4}));
 history(a.m,()=>drag(a.t,ps[0],{x:110,y:120}));assert.equal(knots(a.e.stroke).length,250);finite(a.e.stroke);
});
