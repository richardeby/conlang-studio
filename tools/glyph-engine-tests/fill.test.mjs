import {check,assert} from './support.mjs';
import {isFillable,fillPath} from '../../src/glyph/engine/fill.mjs';
import {fitStroke,line} from '../../src/glyph/engine/geometry.mjs';
import * as shapes from '../../src/glyph/engine/shapes.mjs';
import {glyphPaths,exportSVG,renderGlyph} from '../../src/glyph/engine/renderer.mjs';
import {editStroke} from '../../src/glyph/engine/edit.mjs';
import {Drawing,TouchDrawing} from '../../src/glyph/engine/drawing.mjs';
import {readFileSync,readdirSync} from 'node:fs';
import {outlineStroke} from '../../src/glyph/engine/brush.mjs';
const p=(x,y)=>({x,y});
check('G11 Note 6 closed circle outline has independent opposite-winding contours, filled or not',()=>{
 const stroke=shapes.circle(100,100,300,300);
 for(const preset of ['Even','Taper','Taper start','Taper end','Brush']){
  stroke.width={baseWidth:8,preset};
  const plain=glyphPaths({strokes:[stroke]}).paths[0];
  assert.equal(glyphPaths({strokes:[{...stroke,fill:true}]}).paths.at(-1),plain);
  const contours=plain.match(/M[^M]+ Z/g);
  assert.equal(contours.length,2,'two closed contours; no bridge across the brush');
  const vertices=contours.map(d=>d.slice(1,-2).split(' L').map(s=>s.split(',').map(Number)));
  const {outline,samples}=outlineStroke(stroke,stroke.width);
  assert.deepEqual(vertices.flat(),outline.slice(0,-1).map(p=>[p.x,p.y]),'retain every brush boundary vertex');
  assert.equal(vertices[0].length,samples.length);assert.equal(vertices[1].length,samples.length);
  const area=ps=>ps.reduce((sum,p,i)=>{const q=ps[(i+1)%ps.length];return sum+p[0]*q[1]-p[1]*q[0];},0);
  assert.ok(area(vertices[0])*area(vertices[1])<0,'opposite winding preserves the outline hole');
 }
});
check('G11 R1 R5 R9 settled stored closure, not raw endpoint gaps',()=>{
 for(const gap of [0,.001,.1,1,1.5,2,2.001,2.5,5]){
  const s=fitStroke([p(100,100),p(200,100),p(200,200),p(100,200),p(100+gap,100)]);
  assert.equal(s.closed,true);assert.equal(isFillable(s),true);
  assert.equal(isFillable({...s,closed:false}),false);
 }
 for(const value of [undefined,null,1,true,'yes',[],{}, {closed:1},{closed:'true'}])assert.equal(isFillable(value),false);
 for(const points of [[],[p(0,0)],[p(0,0),p(1,0)]])assert.equal(isFillable(fitStroke(points)),false);
 const tiny=fitStroke(Array.from({length:41},(_,i)=>p(100+Math.cos(i*Math.PI/20),100+Math.sin(i*Math.PI/20))));assert.equal(tiny.closed,true);assert.equal(isFillable(tiny),true);
 for(const name of ['circle','square','rectangle','triangle'])assert.equal(isFillable(shapes[name](100,100,200,200)),true);
 const points=Array.from({length:5000},(_,i)=>p(i,i));
 for(let i=0;i<500;i++)assert.equal(isFillable({closed:true,points}),true);
});
check('G11 R2 R6 true only, no mutation, unchanged outline and brush paths',()=>{
 const s=shapes.circle(100,100,300,300),g={strokes:[s]},original=exportSVG(g);
 for(const fill of [undefined,false,'yes',1,null,[],{},true]){
  const stroke={...s,fill},before=structuredClone(stroke),paths=glyphPaths({strokes:[stroke]}).paths;
  assert.equal(paths.length,fill===true?2:1);assert.deepEqual(stroke,before);
  assert.equal(paths.at(-1),glyphPaths(g).paths[0]);
  if(fill!==true)assert.equal(exportSVG({strokes:[stroke]}),original);
 }
});
check('G11 R2 toggle single history, no selection/open no-op, reload',()=>{
 const model=new Drawing({glyph:{strokes:[shapes.triangle(100,100,300,300),fitStroke([p(0,0),p(100,0)])]}}),t=new TouchDrawing(model),e=t.editor;
 assert.equal(e.apply('fill'),false);assert.equal(model.past.length,0);
 e.selection.stroke=1;assert.equal(e.apply('fill'),false);assert.equal(model.past.length,0);
 e.selection.stroke=0;const initial=model.snapshot();
 for(const expected of [true,false,true]){e.apply('fill');assert.equal(model.glyph.strokes[0].fill,expected);assert.deepEqual(model.glyph.strokes[1],initial.glyph.strokes[1]);}
 assert.equal(model.past.length,3);
 const restored=new Drawing(JSON.parse(JSON.stringify(model.snapshot())));assert.equal(restored.glyph.strokes[0].fill,true);
 for(const expected of [false,true,undefined]){model.undo();assert.equal(model.glyph.strokes[0].fill,expected);}
 for(const expected of [true,false,true]){model.redo();assert.equal(model.glyph.strokes[0].fill,expected);}
});
check('G11 R3 fill exact curves before unchanged brush; nonzero default',()=>{
 const names=['circle','square','rectangle','triangle'];
 for(const name of names){
  const s={...shapes[name](100,100,300,300),fill:true},paths=glyphPaths({strokes:[s]}).paths;
  assert.equal(paths[0],fillPath(s));assert.ok(paths[0].endsWith(' Z'));assert.equal(paths[0].includes(' C'),name==='circle');
  const old=globalThis.Path2D,calls=[];globalThis.Path2D=class{constructor(d){this.d=d;}};
  try{const ctx=new Proxy({fill:path=>calls.push(path.d)},{get:(o,k)=>o[k]??(()=>{})});renderGlyph({width:512,height:512,getContext:()=>ctx},{strokes:[s]});assert.deepEqual(calls,paths);}finally{globalThis.Path2D=old;}
  assert.ok(!exportSVG({strokes:[s]}).includes('evenodd'));
 }
 for(const points of [[p(100,100),p(200,100),p(200,101),p(100,101),p(100,100)],[p(100,100),p(200,100),p(100,100)]]){
  const s={closed:true,fill:true,points,segments:points.slice(1).map((q,i)=>line(points[i],q))};assert.ok(!exportSVG({strokes:[s]}).includes('NaN'));
 }
});
check('G11 R6 old fixture SVG identity and no fill field insertion',()=>{
 const root=new URL('./fixtures/',import.meta.url);
 const files=readdirSync(root).filter(n=>n.endsWith('.json')&&n!=='source-hashes.json');assert.equal(files.length,19);
 for(const name of files){const g=JSON.parse(readFileSync(new URL(name,root))).glyphs[0].glyph,before=JSON.stringify(g);
 assert.ok(g.strokes.every(s=>s.fill!==true));
 const expected=readFileSync(new URL('node-svg-reference/'+name.replace('.json','.svg'),root),'utf8');
 assert.equal(exportSVG(g),expected.trim());assert.equal(JSON.stringify(g),before);
 }
});
check('G11 R3 R4 SVG paints fill then the entire unchanged brush without clipping',()=>{
 for(const kind of ['circle','square','rectangle','triangle'])for(const preset of ['Even','Taper','Taper start','Taper end','Brush'])for(const cap of ['round','flat']){
  const stroke={...shapes[kind](100,100,300,300),width:{baseWidth:18,preset,cap}};
  const outline=glyphPaths({strokes:[stroke]}).paths[0];
  const filled={...stroke,fill:true},glyph={colour:'#36a9e1',strokes:[filled]};
  const paths=glyphPaths(glyph).paths;
  assert.deepEqual(paths,[fillPath(filled),outline]);
  const svg=exportSVG(glyph);
  assert.ok(svg.includes(`<g fill="#36a9e1"><path d="${paths[0]}"/><path d="${outline}"/></g>`));
  assert.doesNotMatch(svg,/<clipPath|<mask|clip-path=|mask=|evenodd/);
 }
});
