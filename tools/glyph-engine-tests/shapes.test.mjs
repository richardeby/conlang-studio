import {check,assert} from './support.mjs';
import {circle,square,rectangle,triangle,isShapeSizeValid} from '../../src/glyph/engine/shapes.mjs';
import {evaluate} from '../../src/glyph/engine/geometry.mjs';
import {rawStroke,finishStroke,TouchDrawing,Drawing} from '../../src/glyph/engine/drawing.mjs';
import {validateState} from '../../src/glyph/engine/library.mjs';
const builders={circle,square,rectangle,triangle};
const near=(a,b)=>assert.ok(Math.abs(a-b)<=0.001,`${a} != ${b}`);
const point=(a,b)=>{near(a.x,b.x);near(a.y,b.y);};
function geometry(name,s,box) {
  const [l,t,r,b]=box,cx=l/2+r/2,cy=t/2+b/2,rx=(r-l)/2,ry=(b-t)/2;
  const anchors=name==='circle'?[[cx,t],[r,cy],[cx,b],[l,cy],[cx,t]]:
    name==='triangle'?[[cx,t],[r,b],[l,b],[cx,t]]:[[l,t],[r,t],[r,b],[l,b],[l,t]];
  assert.equal(s.segments.length,anchors.length-1);
  assert.equal(s.points.length,anchors.length);
  anchors.forEach(([x,y],i)=>point(s.points[i],{x,y}));
  s.segments.forEach((seg,i)=>{
    assert.equal(seg.type,name==='circle'?'cubic':'line');
    point(seg.start,s.points[i]);point(seg.end,s.points[i+1]);
  });
  assert.equal(s.closed,true);assert.deepEqual(s.points[0],s.points.at(-1));
  if(name==='circle') {
    const hx=rx*0.5522847498,hy=ry*0.5522847498;
    const handles=[[[cx+hx,t],[r,cy-hy]],[[r,cy+hy],[cx+hx,b]],
      [[cx-hx,b],[l,cy+hy]],[[l,cy-hy],[cx-hx,t]]];
    s.segments.forEach((seg,i)=>{
      handles[i].forEach(([x,y],j)=>point(seg[j?'c2':'c1'],{x,y}));
      for(let j=0;j<=128;j++) {const q=evaluate(seg,j/128);
        assert.ok(Math.abs(Math.hypot((q.x-cx)/rx,(q.y-cy)/ry)-1)<=0.01);}
    });
  }
}
function schema(actual,reference) {
  assert.equal(typeof actual,typeof reference);
  if(Array.isArray(reference)) {assert.ok(Array.isArray(actual));if(reference.length)actual.forEach(v=>schema(v,reference[0]));}
  else if(reference && typeof reference==='object') {
    assert.deepEqual(Object.keys(actual).sort(),Object.keys(reference).sort());
    for(const key of Object.keys(reference))schema(actual[key],reference[key]);
  }
}
function numbers(o) {
  if(typeof o==='number'){assert.ok(Number.isFinite(o));assert.ok(!Object.is(o,-0));}
  else if(o&&typeof o==='object')Object.values(o).forEach(numbers);
}
for(const [name,build] of Object.entries(builders)) {
  check(`G6 R1 ${name} four directions, independent results`,()=>{
    const args=[100,100,200,150],saved=[...args],a=build(...args);
    for(const box of [[200,150,100,100],[200,100,100,150],[100,150,200,100]])assert.deepEqual(build(...box),a);
    assert.deepEqual(args,saved);
    const b=build(...args);
    function separate(x,y){if(x&&typeof x==='object'){assert.notEqual(x,y);for(const k of Object.keys(x))separate(x[k],y[k]);}}
    separate(a,b);a.points[0].x+=20;assert.deepEqual(b,build(...args));
  });
  check(`G6 R1 ${name} invalid coordinate table`,()=>{
    // Numeric API only: text/path parsing, duplicates and multi-step input are outside this card.
    for(const value of [NaN,Infinity,-Infinity,null,undefined,true,false,[],{},'', '1','a\nb','\u2028','\u2029','\u0085','"','???','x'.repeat(10000)])
      for(let i=0;i<4;i++){const args=[0,0,10,10];args[i]=value;
        assert.throws(()=>build(...args),{name:'TypeError',message:/coordinates/});
        assert.throws(()=>isShapeSizeValid(...args),{name:'TypeError',message:/coordinates/});}
  });
  check(`G6 R2 ${name} minimum table`,()=>{
    for(const [w,h,ok] of [[4,4,true],[100,4,true],[4,100,true],[4.001,4.001,true],[10.1-6.1,4,true],
      [3.999,100,false],[100,2,false],[2,100,false],[0,0,false],[3.9,3.9,false],[4-2e-9,100,false],[4-0.5e-9,4,true]]) {
      assert.equal(isShapeSizeValid(0,0,w,h),ok);assert.equal(build(0,0,w,h)!==null,ok);
    }
  });
  check(`G6 R3 R4 R5 ${name} exact geometry and noisy boxes`,()=>{
    for(const box of [[100,100,200,200],[100,100,250,180],[50,50,150,150],[0,0,4,4],[0,0,200,40],
      [0,0,400,4],[0,0,4,1000],[-100,-80,700,800],[1e6,1e6,1e6+100,1e6+40],
      ...[0.001,0.1,1].map(n=>[100.0004+n,100-n,200+n,180+n])]) {
      geometry(name,build(...box),box);
      if(name==='square')assert.deepEqual(build(...box),rectangle(...box));
    }
  });
  check(`G6 R1 R6 ${name} 10000 calls`,()=>{
    const expected=build(1e6,1e6,1e6+100,1e6+40);
    for(let i=0;i<10000;i++){const s=build(1e6,1e6,1e6+100,1e6+40);assert.deepEqual(s,expected);numbers(s);}
  });
  check(`G6 R6 ${name} live drawn schema JSON and validator`,()=>{
    const width=new TouchDrawing(new Drawing()).width;
    const raw=rawStroke([{x:0,y:0},{x:10,y:10}],width);
    const drawn=finishStroke({points:Array.from({length:33},(_,i)=>({x:50+30*Math.cos(i*Math.PI/16),y:50+30*Math.sin(i*Math.PI/16)})),width,tool:'draw',smoothing:'Loose'});
    const s=build(-0,-0,100,80),reference=name==='circle'?drawn:raw;
    assert.ok(reference.segments.some(seg=>seg.type===(name==='circle'?'cubic':'line')));
    schema(s,reference);assert.deepEqual(s.width,width);numbers(s);
    assert.deepEqual(JSON.parse(JSON.stringify(s)),s);
    const state={glyph:{id:'shape',name:'Shape',colour:'#123456',strokes:[s]},past:[],future:[],draft:null,updatedAt:0};
    assert.equal(validateState(state),state);
  });
}
check('G6 R7 broken circle probes really fail',()=>{
  const s=circle(100,100,200,200);s.segments[0].c1.x=150+(s.segments[0].c1.x-150)*1.05;
  assert.throws(()=>geometry('circle',s,[100,100,200,200]));
  const bad=circle(100,100,200,200);bad.segments[0].c1.y-=20;
  assert.throws(()=>geometry('circle',bad,[100,100,200,200]));
});
// G7 numeric-input table: omitted/undefined, wrong types, non-finite values,
// empty/long/cut text, newlines, separators, quotes and non-English are rejected.
// Paths, duplicate fields and multi-step text input do not apply to this numeric API.
function evenGeometry(name,s,box) {
  geometry(name,s,box);
  if(name==='triangle') {
    near(box[3]-box[1],(box[2]-box[0])*0.866);
    let lo=Infinity,hi=0;
    for(const seg of s.segments) {
      const length=Math.hypot(seg.end.x-seg.start.x,seg.end.y-seg.start.y);
      lo=Math.min(lo,length);hi=Math.max(hi,length);
    }
    assert.ok((hi-lo)/hi<=0.0001);
  }
}
for(const [name,build] of Object.entries(builders)) {
  check(`G7 R1 R2 R3 ${name} worked example`,()=>{
    evenGeometry(name,build(100,100,150,300,true),[100,100,300,name==='triangle'?273.2:300]);
    if(name==='square')assert.deepEqual(build(100,100,150,300,true),rectangle(100,100,150,300,true));
  });
  check(`G7 R1 R2 R3 R5 R9 ${name} four directions and OFF defaults`,()=>{
    for(const sx of [-1,1])for(const sy of [-1,1]) {
      const x=100+sx*50,y=100+sy*80,h=name==='triangle'?69.28:80;
      evenGeometry(name,build(100,100,x,y,true),[sx<0?20:100,sy<0?100-h:100,sx<0?100:180,sy<0?100:100+h]);
      const off=build(100,100,x,y,false);
      geometry(name,off,[Math.min(100,x),Math.min(100,y),Math.max(100,x),Math.max(100,y)]);
      assert.deepEqual(build(100,100,x,y),off);
      assert.deepEqual(build(100,100,x,y,undefined),off);
    }
    geometry(name,build(100,100,150,300,false),[100,100,150,300]);
  });
  check(`G7 R1 R2 R3 R5 ${name} equal and noisy deltas`,()=>{
    for(const axis of [0,1])for(const noise of [0,-1,-0.1,-0.001,0.001,0.1,1]) {
      const end=[200,200];end[axis]+=noise;
      const w=100+Math.max(0,noise),h=name==='triangle'?w*0.866:w;
      evenGeometry(name,build(100,100,...end,true),[100,100,100+w,100+h]);
      geometry(name,build(100,100,...end,false),[100,100,...end]);
    }
  });
  for(const axis of [0,1])check(`G7 R4 ${name} zero ${axis===0?'dx':'dy'}`,()=>{
    const end=axis===0?[0,100]:[100,0],h=name==='triangle'?86.6:100;
    evenGeometry(name,build(0,0,...end,true),[0,0,100,h]);
    const negative=[...end];negative[axis]=-0;
    assert.ok(Object.is(negative[axis]-0,-0));
    assert.deepEqual(build(0,0,...negative,true),build(0,0,...end,true));
    assert.equal(build(0,0,...end,false),null);
  });
  check(`G7 R4 ${name} upward zero, tiny positive and tap`,()=>{
    const h=name==='triangle'?86.6:100;
    evenGeometry(name,build(100,100,100,0,true),[100,100-h,200,100]);
    assert.deepEqual(build(0,0,0.001,100,true),build(0,0,0,100,true));
    assert.equal(build(0,0,0,0,true),null);
  });
  check(`G7 R7 ${name} minimum after adjustment`,()=>{
    for(const w of [3.999,4,4.001]) {
      assert.equal(build(0,0,w,100,false)!==null,w>=4);
      assert.equal(build(0,0,100,w,false)!==null,w>=4);
      assert.equal(build(0,0,w,0,true)!==null,name!=='triangle' && w>=4);
    }
    for(const h of [2,3.9]) {
      assert.equal(build(0,0,100,h,false),null);
      evenGeometry(name,build(0,0,100,h,true),[0,0,100,name==='triangle'?86.6:100]);
    }
    if(name==='triangle') {
      for(const w of [4,4.5,4.618])assert.equal(build(0,0,w,0,true),null);
      for(const w of [4/0.866,4.619])evenGeometry(name,build(0,0,w,0,true),[0,0,w,w*0.866]);
    }
  });
  check(`G7 R6 ${name} argument error table`,()=>{
    for(const value of ['false','true','yes',0,1,null,[],{}])
      assert.throws(()=>build(0,0,100,100,value),{name:'TypeError',message:/keepEven/});
    const bad=[NaN,Infinity,-Infinity,'100',null,undefined,true,false,[],{},'', 'x'.repeat(10000),'1e','a\nb','\u2028','\u2029','\u0085','"','???'];
    for(const on of [false,true])for(let i=0;i<4;i++)for(const value of bad) {
      const args=[0,0,100,100];args[i]=value;
      assert.throws(()=>build(...args,on),{name:'TypeError',message:new RegExp(['x1','y1','x2','y2'][i])});
    }
    assert.throws(()=>build(NaN,0,100,100,1),{name:'TypeError',message:/x1|keepEven/});
  });
  check(`G7 R1 R2 R3 R6 ${name} finite extremes and overflow`,()=>{
    for(const on of [false,true]) {
      geometry(name,build(-10.5,-20.25,1000000,1000000,on),
        on?[-10.5,-20.25,1000009.75,-20.25+(name==='triangle'?0.866:1)*1000020.25]:[-10.5,-20.25,1000000,1000000]);
      const huge=build(0,0,1e300,5e299,on);numbers(huge);
      // Divide first so absolute tolerances remain meaningful at huge magnitudes.
      const scaled=JSON.parse(JSON.stringify(huge));
      function scale(o){for(const k of Object.keys(o)){if(k==='x'||k==='y')o[k]/=1e300;else if(o[k]&&typeof o[k]==='object')scale(o[k]);}}
      scale(scaled);
      geometry(name,scaled,[0,0,1,on?(name==='triangle'?0.866:1):0.5]);
      assert.throws(()=>build(-1e308,0,1e308,100,on),{name:'TypeError'});
    }
    assert.throws(()=>build(1e308,0,1.1e308,1e308,true),{name:'TypeError'});
  });
}
