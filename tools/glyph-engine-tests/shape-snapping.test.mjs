import {check,assert} from './support.mjs';
import {Drawing,TouchDrawing,rawStroke} from '../../src/glyph/engine/drawing.mjs';
import {buildSnapTargets,snapPoint,trueExtent} from '../../src/glyph/engine/snapping.mjs';
import * as shapes from '../../src/glyph/engine/shapes.mjs';
const p=(x,y)=>({x,y});
function setup(targets=[p(200,300)],snap=true,even=false,shape='rectangle',zoom=1){
 const m=new Drawing();m.glyph.strokes=targets.map(q=>rawStroke([q],{baseWidth:8,preset:'Even',cap:'round'}));
 const t=new TouchDrawing(m);Object.assign(t,{tool:'shapes',shapeFactory:shapes,shape,keepEven:even,snap});t.view.scale=zoom;
 const send=(method,q,cancel=false)=>t[method](1,p(q.x*zoom,q.y*zoom),512,cancel);
 return {m,t,send};
}
check('G9 R1 thresholds zoom independent axes fixed start backwards noise stress and ties',()=>{
 for(const zoom of [1,2.5])for(const distance of [8,8.01,7.5,8.5]){
  const {t,send}=setup(undefined,true,false,'rectangle',zoom);send('down',p(100,100));send('move',p(200-distance/zoom,280));
  assert.equal(trueExtent(t.shapePreview).maxX,distance<=8?200:200-distance/zoom);assert.equal(trueExtent(t.shapePreview).maxY,280);
 }
 for(const noise of [0,.001,-.001,.1,-.1]){const {t,send}=setup();send('down',p(100,100));send('move',p(197+noise,298+noise));assert.deepEqual(t.shapePreview,shapes.rectangle(100,100,200,300));}
 for(const start of [p(100,100),p(350,400)]){const {t,send}=setup([p(200,300),p(start.x+3,start.y+3)]);send('down',start);send('move',p(197,298));assert.deepEqual(t.shapePreview,shapes.rectangle(start.x,start.y,200,300));}
 const many=Array.from({length:500},(_,i)=>({points:[p(i,i+20),p(i+1,i+21),p(i+2,i+22)]}));
 const {t,m,send}=setup();m.glyph.strokes=many;send('down',p(100,100));assert.ok(t.targets.length>=2000);
 for(const raw of [p(197,298),p(204,304),p(204,304)]){const expected=snapPoint(raw,t.targets,1,t.hold);send('move',raw);assert.deepEqual(t.hold,expected.state);assert.deepEqual(t.shapePreview,shapes.rectangle(100,100,expected.point.x,expected.point.y));}
});
check('G9 R2 R3 all shapes snap then even final guides',()=>{
 for(const shape of ['circle','square','rectangle','triangle'])for(const even of [false,true])for(const [targets,raw,corner] of [
 [[p(162,350)],p(160,196),p(162,196)],[[p(200,350)],p(197,150),p(200,150)],[[p(162,162)],p(160,150),p(162,150)],[[p(50,60)],p(53,62),p(50,60)],[[p(100,300)],p(102,297),p(100,300)]]){
  const {t,send}=setup(targets,true,even,shape);send('down',p(100,100));send('move',raw);assert.deepEqual(t.shapePreview,shapes[shape](100,100,corner.x,corner.y,even));
  if(t.shapePreview){const b=trueExtent(t.shapePreview),final={x:corner.x<100?b.minX:b.maxX,y:corner.y<100?b.minY:b.maxY};for(const axis of ['x','y'])assert.equal(!!t.activeSnap[axis],t.targets.some(q=>Math.abs(q[axis]-final[axis])<=.001));}
 }
 for(const value of [256,40.96,471.04]){const {t,send}=setup([]);send('down',p(100,100));send('move',p(value+1,value+1));assert.equal(t.activeSnap.x.target,value);assert.equal(t.activeSnap.y.target,value);send('up',p(value+1,value+1));assert.deepEqual(t.activeSnap,{});}
});
check('G9 R4 raw hysteresis three snaps two releases and held target precedence',()=>{
 for(const even of [false,true]){const {t,send}=setup([p(200,350)],true,even);send('down',p(100,100));
 for(const [x,want] of [[197,200],[194,200],[189,200],[188,200],[187.99,187.99],[191,191],[193,200],[187.99,187.99],[193,200],[193.1,200],[193.001,200]]){send('move',p(x,310));assert.equal(t.hold.x?.target??x,want);}
 send('up',p(193,310));send('down',p(100,100));send('move',p(191,310));assert.equal(t.hold.x,null);
 }
 const {t,send}=setup([p(200,350),p(205,350)]);send('down',p(100,100));for(const x of [197,204,204,204.1,212,212.01]){const expected=snapPoint(p(x,300),t.targets,1,t.hold);send('move',p(x,300));assert.deepEqual(t.hold,expected.state);}assert.equal(t.hold.x.target,205);
});
check('G9 R4 R5 returning to touch-down retains established hold and commits once',()=>{
 for(const even of [false,true]){
  const {m,t,send}=setup(undefined,true,even);
  const before=structuredClone(m.glyph);
  send('down',p(195,295));
  send('move',p(197,298));
  const preview=structuredClone(t.shapePreview);
  assert.deepEqual(preview,shapes.rectangle(195,295,200,300,even));
  for(let i=0;i<3;i++){
   const expected=snapPoint(p(195,295),t.targets,1,t.hold);
   send('move',p(195,295));
   assert.deepEqual(t.hold,expected.state);
   assert.deepEqual(t.shapePreview,preview);
   assert.equal(t.activeSnap.x.target,200);
   assert.equal(t.activeSnap.y.target,300);
  }
  send('up',p(195,295));
  assert.equal(m.past.length,1);
  assert.deepEqual(m.glyph.strokes.at(-1),preview);
  assert.deepEqual(t.activeSnap,{});
  const after=structuredClone(m.glyph);
  m.undo();assert.deepEqual(m.glyph,before);
  m.redo();assert.deepEqual(m.glyph,after);
  send('down',p(195,295));send('up',p(195,295));
  assert.deepEqual(m.glyph,after);assert.equal(m.past.length,1);
 }
});
check('G9 R1 R2 R5 R6 minimum tap cancel snap off and atomic history',()=>{
 for(const snap of [false,true])for(const even of [false,true])for(const side of [0,3.999,4]){
  const {m,t,send}=setup([p(100+side,100+side)],snap,even);const before=structuredClone(m.glyph);send('down',p(100,100));send('move',p(100+side,100+side));send('up',p(100+side,100+side));assert.equal(m.past.length,side>=4?1:0);assert.deepEqual(t.activeSnap,{});if(side<4)assert.deepEqual(m.glyph,before);
 }
 const {m,t,send}=setup();m.change(g=>g.colour='#123456');const before=structuredClone(m.glyph);send('down',p(100,100));for(const x of [197,187,193,187,193])send('move',p(x,298));send('up',p(193,298));const after=structuredClone(m.glyph);assert.equal(m.past.length,2);m.undo();assert.deepEqual(m.glyph,before);m.redo();assert.deepEqual(m.glyph,after);m.undo();m.undo();assert.equal(m.glyph.colour,'#f1f1f5');
 send('down',p(100,100));send('move',p(197,298));send('up',p(197,298),true);assert.equal(m.past.length,0);assert.deepEqual(t.activeSnap,{});
 for(const even of [false,true]){const {t,send}=setup(undefined,false,even);send('down',p(100,100));send('move',p(200.5,300.5));assert.deepEqual(t.shapePreview,shapes.rectangle(100,100,200.5,300.5,even));assert.deepEqual(t.activeSnap,{});}
 const pair=setup([]);for(const end of [p(200,300),p(197,298)]){pair.send('down',p(100,100));pair.send('move',end);pair.send('up',end);}assert.equal(pair.m.past.length,2);assert.deepEqual(pair.m.glyph.strokes[0],pair.m.glyph.strokes[1]);pair.m.undo();assert.equal(pair.m.glyph.strokes.length,1);pair.m.undo();assert.equal(pair.m.glyph.strokes.length,0);
});
check('G9 R1 R3 R5 fresh misses no self target and collapsed box',()=>{
 const {m,t,send}=setup();send('down',p(100,100));const targets=structuredClone(t.targets);send('move',p(190,290));assert.deepEqual(t.shapePreview,shapes.rectangle(100,100,190,290));send('move',p(180,280));assert.deepEqual(t.targets,targets);assert.equal(m.glyph.strokes.length,1);
 const collapsed=setup([p(100,300)]);collapsed.send('down',p(100,100));collapsed.send('move',p(103,298));assert.equal(collapsed.t.shapePreview,null);collapsed.send('up',p(103,298));assert.equal(collapsed.m.past.length,0);assert.deepEqual(collapsed.t.activeSnap,{});
 for(const targets of [[p(250,350),p(262,350)],[p(200,350),p(204,350),p(204,350)]]){const v=setup(targets);v.send('down',p(100,100));const raw=p(targets[0].x+2,300),expected=snapPoint(raw,buildSnapTargets(v.m.glyph.strokes),1);v.send('move',raw);assert.deepEqual(v.t.hold,expected.state);}
});
