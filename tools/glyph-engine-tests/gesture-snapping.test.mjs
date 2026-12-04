import {check,assert} from './support.mjs';
import {Drawing,TouchDrawing,rawStroke} from '../../src/glyph/engine/drawing.mjs';
import {editStroke,knots} from '../../src/glyph/engine/edit.mjs';
const width={baseWidth:8,preset:'Even',cap:'round'};
const stroke=(ps)=>rawStroke(ps,width);
const setup=(strokes=[],tool='line',zoom=1,size=512)=>{
 const m=new Drawing({glyph:{strokes}}),t=new TouchDrawing(m);t.tool=tool;t.view.scale=zoom;
 const p=(x,y)=>({x:x*zoom*size/512,y:y*zoom*size/512});
 return {m,t,p,down:(x,y)=>t.down(1,p(x,y),size),move:(x,y)=>t.move(1,p(x,y),size),up:(x,y,c=false)=>t.up(1,p(x,y),size,c)};
};
const target=()=>stroke([{x:100,y:100},{x:100,y:180}]);
for(const zoom of [.5,1,4])for(const size of [256,512])for(const delta of [8,8.001,9])check(`R1 screen boundary ${zoom}/${size}/${delta}`,()=>{
 const a=setup([target()],'line',zoom,size),k=zoom*size/512;
 a.down(100+delta/k,120);assert.equal(a.m.draft.points[0].x,delta===8?100:100+delta/k);
 a.up(350,350);assert.equal(a.m.past.length,1);
});
check('R1 independent ends, empty targets, short and coincident lines',()=>{
 const a=setup([target()]);a.down(104,95);assert.deepEqual(a.m.draft.points[0],{x:100,y:100,time:undefined});a.up(105,120);
 assert.equal(a.m.glyph.strokes[1].segments[0].end.x,100);assert.equal(a.m.glyph.strokes[1].segments[0].end.y,120);
 for(const x of [40.96,256,471.04]){const b=setup();b.down(x+2,350);b.up(x+1,350);assert.equal(b.m.glyph.strokes[0].points[0].x,x);assert.equal(b.m.glyph.strokes[0].points.at(-1).x,x);}
});
check('R2 freehand raw samples and smoothing remain untouched',()=>{
 for(const noise of [.001,.1,1]){const a=setup([target()],'draw');a.down(100,100);a.move(256+noise,190);assert.equal(a.m.draft.points[1].x,256+noise);a.up(256+noise,220);assert.equal(a.m.glyph.strokes[1].source[1].x,256+noise);}
});
check('R3 anchor excludes self, preserves offsets and joins exact ends',()=>{
 const s=editStroke(stroke([{x:80,y:170},{x:350,y:170}]),'segment',{index:0,curved:true});
 const a=setup([s,target()],'edit');a.t.editor.selection.stroke=0;a.down(80,170);a.move(106,210);
 assert.equal(knots(a.t.editor.stroke)[0].x,100);assert.equal(knots(a.t.editor.stroke)[0].y,210);assert.equal(a.t.editor.stroke.segments[0].c1.x,s.segments[0].c1.x+20);
 a.up(106,210);assert.equal(a.m.past.length,1);
 const b=setup([stroke([{x:80,y:170},{x:350,y:300},{x:80,y:170}]),target()],'edit');b.t.editor.selection.stroke=0;b.down(80,170);b.up(106,210);assert.equal(knots(b.t.editor.stroke)[0].x,100);assert.deepEqual(knots(b.t.editor.stroke)[0],knots(b.t.editor.stroke).at(-1));
});
check('G10 R2 handles snap and gesture type stays fixed',()=>{
 const s=editStroke(stroke([{x:80,y:170},{x:350,y:170}]),'segment',{index:0,curved:true});
 for(const x of [253,256]){const a=setup([s,target()],'edit');a.t.editor.selection.stroke=0;const h=s.segments[0].c1;a.down(h.x,h.y);a.up(x,230);assert.deepEqual(a.t.editor.stroke,editStroke(s,'handle',{index:0,handle:'c1',x:256,y:230}));}
});
for(const tool of ['line','point','body'])check(`R5 R6 R7 ${tool} holds, releases, history, cancellation`,()=>{
 const moving=stroke([{x:80,y:180},{x:180,y:180}]),b=stroke([{x:260,y:350},{x:260,y:400}]);
 const a=setup(tool==='line'?[b]:[moving,b],tool==='line'?'line':'edit');a.t.editor.selection.stroke=0;
 const start=tool==='body'?130:80;const before=JSON.stringify(a.m.glyph);a.down(start,180);
 const raw=x=>tool==='body'?x+50:x;
 const xvalue=()=>tool==='line'?a.m.draft.points.at(-1).x:knots(a.t.editor.stroke)[0].x;
 for(const x of [251,256.001,256.1,257,262,268]){a.move(raw(x),180);assert.equal(xvalue(),256);}
 a.move(raw(268.001),180);assert.equal(xvalue(),268.001);
 a.move(raw(266),180);assert.equal(xvalue(),260);
 a.up(raw(266),180);const after=JSON.stringify(a.m.glyph);assert.equal(a.m.past.length,1);assert.equal(a.t.hold,null);assert.equal(a.t.editor.drag,null);
 a.m.undo();assert.equal(JSON.stringify(a.m.glyph),before);a.m.redo();assert.equal(JSON.stringify(a.m.glyph),after);
 a.down(start,180);a.move(300,300);a.up(300,300,true);assert.equal(JSON.stringify(a.m.glyph),after);assert.equal(a.m.past.length,1);
});
for(const mode of ['point','body'])check(`R6 R7 ${mode} hold survives return through touch-down`,()=>{
 const a=setup([stroke([{x:250,y:180},{x:350,y:180}])],'edit');a.t.editor.selection.stroke=0;
 const offset=mode==='body'?50:0,before=JSON.stringify(a.m.glyph);
 a.down(250+offset,180);
 for(const x of [254,250.1,250,250.1,249.999,249.9,249,250]){
  a.move(x+offset,180);
  assert.equal(knots(a.t.editor.stroke)[0].x,256);
  assert.equal(a.t.editor.drag.hold.x.target,256);
  assert.equal(a.m.past.length,0);
 }
 a.up(250+offset,180);
 const after=JSON.stringify(a.m.glyph);assert.notEqual(after,before);assert.equal(a.m.past.length,1);
 a.m.undo();assert.equal(JSON.stringify(a.m.glyph),before);
 a.m.redo();assert.equal(JSON.stringify(a.m.glyph),after);
});
check('R5 whole stroke translates every stored coordinate, body tap stays selection',()=>{
 const s=stroke([{x:80,y:180},{x:180,y:180}]),a=setup([s],'edit');a.t.editor.selection.stroke=0;a.down(130,180);a.up(132,180);assert.equal(a.t.editor.selection.segment,0);assert.equal(a.m.past.length,0);
 a.down(130,180);a.up(301,210);const out=a.t.editor.stroke;
 for(const field of ['points','source'])for(let i=0;i<s[field].length;i++){assert.equal(out[field][i].x-s[field][i].x,176);assert.equal(out[field][i].y-s[field][i].y,30);}
});
check('R6 R7 unchanged, return, second finger, fresh holds and button nudges',()=>{
 const a=setup([stroke([{x:80,y:180},{x:180,y:180}])],'edit');a.t.editor.selection.stroke=0;const before=JSON.stringify(a.m.glyph);
 a.down(80,180);a.up(80,180);assert.equal(a.m.past.length,0);
 a.down(80,180);a.move(251,180);a.up(80,180);assert.equal(JSON.stringify(a.m.glyph),before);assert.equal(a.m.past.length,0);
 a.down(80,180);a.move(251,180);a.t.down(2,{x:400,y:400},512);assert.equal(JSON.stringify(a.m.glyph),before);assert.equal(a.t.editor.drag,null);a.t.up(2,{x:400,y:400},512);a.up(251,180);
 a.t.editor.apply('transform',{dx:8});assert.equal(knots(a.t.editor.stroke)[0].x,88);assert.equal(a.m.past.length,1);
});
check('R5 R9 dense gestures and degenerate anchors use unchanged engine',()=>{
 const many=stroke(Array.from({length:250},(_,i)=>({x:80+i/10,y:180}))),targets=Array.from({length:500},(_,i)=>stroke([{x:300+i/100,y:350}]));
 const a=setup([many,...targets],'edit');a.t.editor.selection.stroke=0;a.down(80,180);a.up(296,200);assert.equal(knots(a.t.editor.stroke)[0].x,300);
 for(const ps of [[{x:80,y:180}],[{x:80,y:180},{x:80,y:180}]]){const b=setup([stroke(ps)],'edit');b.t.editor.selection.stroke=0;b.down(80,180);b.up(251,200);assert.equal(knots(b.t.editor.stroke)[0].x,256);}
});
check('R5 whole-stroke true curve centre wins over anchors',()=>{
 const s=stroke([{x:80,y:180},{x:180,y:180}]);s.segments=[{type:'cubic',start:{x:80,y:180},c1:{x:80,y:300},c2:{x:180,y:300},end:{x:180,y:180}}];
 const a=setup([s],'edit');a.t.editor.selection.stroke=0;a.down(130,270);assert.equal(a.t.editor.drag.body,true);a.up(130,295);
 assert.equal(a.t.editor.stroke.segments[0].start.y,211); // extent centre 225 + raw 25 snaps to 256
});
check('R6 immediate reacquisition and independent axes, fresh gesture',()=>{
 const b=stroke([{x:264,y:350},{x:264,y:400}]),a=setup([b]);a.down(80,180);a.move(251,251);a.move(268.001,262);
 assert.equal(a.m.draft.points.at(-1).x,264);assert.equal(a.m.draft.points.at(-1).y,256);a.up(268.001,262,true);
 a.down(262,180);assert.equal(a.m.draft.points[0].x,264);
});
for(const mode of ['line','point','body'])check(`R6 R7 ${mode} three snaps and two releases in one gesture`,()=>{
 const moving=stroke([{x:80,y:180},{x:180,y:180}]),b=stroke([{x:260,y:350},{x:260,y:400}]);
 const a=setup(mode==='line'?[b]:[moving,b],mode==='line'?'line':'edit');a.t.editor.selection.stroke=0;
 const offset=mode==='body'?50:0,before=JSON.stringify(a.m.snapshot().glyph);
 a.down(80+offset,180);
 // Both releases occur strictly beyond 12 CSS px; the boundary itself holds.
 for(const [raw,expected] of [[251,256],[268,256],[268.001,268.001],[266,260],[272,260],[272.001,272.001],[466,471.04]]){
  a.move(raw+offset,180);
  const actual=mode==='line'?a.m.draft.points.at(-1).x:knots(a.t.editor.stroke)[0].x;
  assert.equal(actual,expected,`raw x=${raw}`);
  assert.equal(a.m.past.length,0);
 }
 a.up(466+offset,180);const after=JSON.stringify(a.m.snapshot().glyph);
 assert.equal(a.m.past.length,1);assert.notEqual(after,before);
 a.m.undo();assert.equal(JSON.stringify(a.m.snapshot().glyph),before);
 a.m.redo();assert.equal(JSON.stringify(a.m.snapshot().glyph),after);
});
for(const mode of ['point','body'])check(`R7 ${mode} two snapped moves undo to both preceding states`,()=>{
 const a=setup([stroke([{x:80,y:180},{x:180,y:180}]),target()],'edit');a.t.editor.selection.stroke=0;
 const offset=mode==='body'?50:0,before=JSON.stringify(a.m.snapshot().glyph);
 a.down(80+offset,180);a.up(105+offset,210);
 assert.equal(knots(a.t.editor.stroke)[0].x,100);
 const first=JSON.stringify(a.m.snapshot().glyph);assert.equal(a.m.past.length,1);
 a.down(100+offset,210);a.up(251+offset,240);
 assert.equal(knots(a.t.editor.stroke)[0].x,256);
 const second=JSON.stringify(a.m.snapshot().glyph);assert.equal(a.m.past.length,2);
 assert.notEqual(first,before);assert.notEqual(second,first);
 a.m.undo();assert.equal(JSON.stringify(a.m.snapshot().glyph),first);
 a.m.undo();assert.equal(JSON.stringify(a.m.snapshot().glyph),before);
 a.m.redo();assert.equal(JSON.stringify(a.m.snapshot().glyph),first);
 a.m.redo();assert.equal(JSON.stringify(a.m.snapshot().glyph),second);
});
