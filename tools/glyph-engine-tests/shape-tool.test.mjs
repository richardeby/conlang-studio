import {check,assert} from './support.mjs';
import {Drawing,TouchDrawing} from '../../src/glyph/engine/drawing.mjs';
import * as shapes from '../../src/glyph/engine/shapes.mjs';
import {readKeepEven,writeKeepEven,KEEP_EVEN_KEY,writeSnap,readSnap} from '../../src/glyph/engine/storage.mjs';
const p=(x,y)=>({x,y});
function setup(){const m=new Drawing(),t=new TouchDrawing(m);t.tool='shapes';t.snap=false;t.shapeFactory=shapes;return {m,t};}
for(const shape of ['circle','square','rectangle','triangle'])for(const even of [false,true])
check(`R1 R2 R3 R8 ${shape} ${even}`,()=>{
 for(const [s,e] of [[p(100,100),p(300,200)],[p(300,200),p(100,100)],[p(100,100),p(150,300)],[p(100,100),p(200,100)],[p(100,100),p(100,200)],[p(100,100),p(100,100)],[p(100,100),p(200,103.999)],[p(100,100),p(200,104)],[p(100,100),p(200,102)],[p(100,100),p(256,256)]]){
 const {m,t}=setup();t.shape=shape;t.keepEven=even;const expected=shapes[shape](s.x,s.y,e.x,e.y,even);
 t.down(1,s,512);t.move(1,e,512);assert.deepEqual(t.shapePreview,expected);assert.equal(m.past.length,0);assert.equal(m.snapshot().glyph.strokes.length,0);assert.equal(m.snapshot().draft,null);assert.deepEqual(t.activeSnap,{});
 t.keepEven=!even;t.up(1,e,512);assert.deepEqual(m.glyph.strokes,expected?[expected]:[]);assert.equal(m.past.length,expected?1:0);
 if(expected){m.undo();assert.equal(m.glyph.strokes.length,0);m.redo();assert.deepEqual(m.glyph.strokes,[expected]);}
 }
});
check('R7 cancel and second finger',()=>{const {m,t}=setup();t.down(1,p(100,100),512);t.move(1,p(300,200),512);const preview=structuredClone(t.shapePreview);t.down(2,p(400,400),512);t.move(2,p(450,450),512);t.up(2,p(450,450),512);assert.deepEqual(t.shapePreview,preview);t.up(1,p(300,200),512,true);assert.equal(m.past.length,0);assert.equal(t.shapePreview,null);assert.equal(m.glyph.strokes.length,0);});
check('R4 boolean storage independently and bad inputs',()=>{const values=new Map();globalThis.localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};writeSnap(false);for(const value of [undefined,'1','"true"','null','[]','""','{']){values.set(KEEP_EVEN_KEY,value);assert.equal(readKeepEven(),false);assert.equal(readSnap(),false);}for(const value of [true,false,true,false]){writeKeepEven(value);assert.equal(readKeepEven(),value);assert.equal(values.get(KEEP_EVEN_KEY),JSON.stringify(value));assert.equal(readSnap(),false);}});
