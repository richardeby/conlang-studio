import {check,assert} from './support.mjs';
import {readFileSync} from 'node:fs';
import {buildSnapTargets as build,trueExtent} from '../../src/glyph/engine/snapping.mjs';
import {SAFE_INSET} from '../../src/glyph/engine/renderer.mjs';
import {finishStroke} from '../../src/glyph/engine/drawing.mjs';
import {knots} from '../../src/glyph/engine/edit.mjs';
const p=(x,y)=>({x,y});
const stroke=(id,points)=>({id,points,segments:[]});
const arc=()=>({id:'arc',segments:[{type:'cubic',start:p(0,0),c1:p(0,100),c2:p(100,100),end:p(100,0)}]});
const own=ts=>ts.filter(t=>'strokeId' in t);
const centres=ss=>build(ss).filter(t=>t.kind==='centre');
const near=(a,b)=>assert.ok(Math.abs(a-b)<0.001,`${a} != ${b}`);
const freeze=o=>{Object.freeze(o);for(const v of Object.values(o))if(v&&typeof v==='object')freeze(v);return o;};

check('R10 real closed drawn square: every knot, true centre and index exclusion',()=>{
  const stroke=finishStroke({tool:'draw',smoothing:'Normal',
    points:[p(100,100),p(300,100),p(300,300),p(100,300),p(100,100)],
    width:{baseWidth:8,preset:'Even',cap:'round'}});
  assert.equal(stroke.closed,true);
  assert.ok(stroke.segments.length>0);
  assert.equal(stroke.segments.at(-1).end.x,stroke.segments[0].start.x);
  assert.equal(stroke.segments.at(-1).end.y,stroke.segments[0].start.y);
  const anchors=knots(stroke),targets=build([stroke]);
  assert.equal(anchors.length,stroke.segments.length);
  for(const {x,y} of anchors) assert.ok(targets.some(t=>
    t.strokeId===0&&(t.kind==='end'||t.kind==='anchor')&&t.x===x&&t.y===y),
  `Closed stroke missing knot (${x},${y})`);
  const cs=targets.filter(t=>t.kind==='centre'),box=trueExtent(stroke);
  assert.equal(cs.length,1);
  assert.equal(cs[0].x,(box.minX+box.maxX)/2);
  assert.equal(cs[0].y,(box.minY+box.maxY)/2);
  assert.deepEqual(build([stroke],[0]),[
    {kind:'canvasCentre',x:256},{kind:'canvasCentre',y:256},
    {kind:'safeArea',x:40.96},{kind:'safeArea',x:471.04},
    {kind:'safeArea',y:40.96},{kind:'safeArea',y:471.04}]);
});

check('R9 real saved fixtures: exact anchors, derivative-root centres and index exclusion',()=>{
  // Independent cubic reference: evaluate endpoints and roots of the derivative.
  const extent=s=>{
    const bounds={};
    for(const axis of ['x','y']) {
      const values=[];
      for(const segment of s.segments) {
        const a=segment.start[axis],d=segment.end[axis];
        values.push(a,d);
        if(segment.type!=='cubic') continue;
        const b=segment.c1[axis],c=segment.c2[axis];
        const A=3*(-a+3*b-3*c+d),B=6*(a-2*b+c),C=3*(b-a);
        const discriminant=B*B-4*A*C;
        const roots=A===0 ? (B===0?[]:[-C/B]) : discriminant<0?[]:
          [(-B+Math.sqrt(discriminant))/(2*A),(-B-Math.sqrt(discriminant))/(2*A)];
        for(const t of roots.filter(t=>t>0&&t<1)) {
          const u=1-t;
          values.push(u**3*a+3*u*u*t*b+3*u*t*t*c+t**3*d);
        }
      }
      bounds[axis]=[Math.min(...values),Math.max(...values)];
    }
    return bounds;
  };
  for(const [file,expected] of [
    ['curved-multi',[[225,200],[275,350]]],['gap-0',[[200,200]]]
  ]) {
    const strokes=JSON.parse(readFileSync(new URL(`./fixtures/${file}.json`,import.meta.url),'utf8'))
      .glyphs[0].glyph.strokes;
    const before=structuredClone(strokes),targets=build(strokes);
    assert.equal(strokes.length,expected.length);
    strokes.forEach((s,index)=>{
      assert.equal(Object.hasOwn(s,'id'),false);
      assert.ok(s.segments.length>0);
      const anchors=s.knots ?? s.segments.flatMap(segment=>[segment.start,segment.end]);
      for(const {x,y} of anchors) assert.ok(targets.some(t=>
        t.strokeId===index&&(t.kind==='end'||t.kind==='anchor')&&t.x===x&&t.y===y),
      `${file} stroke ${index} missing anchor (${x},${y})`);
      const cs=targets.filter(t=>t.strokeId===index&&t.kind==='centre');
      assert.equal(cs.length,1);
      assert.deepEqual([cs[0].x,cs[0].y],expected[index]);
      const box=extent(s);
      // This assertion also detects anchor-only centres if the saved curve bulges.
      near(cs[0].x,(box.x[0]+box.x[1])/2);
      near(cs[0].y,(box.y[0]+box.y[1])/2);
      if(file==='curved-multi'&&index===0) {
        assert.deepEqual(box,{x:[100,350],y:[150,250]});
        assert.deepEqual(trueExtent(s),{minX:100,minY:150,maxX:350,maxY:250});
      }
    });
    if(file==='gap-0') {
      assert.equal(strokes[0].segments.length,3);
      assert.ok(strokes[0].segments.every(s=>s.type==='line'));
      assert.deepEqual(strokes[0].segments[2].end,p(100,100));
      assert.deepEqual(targets.filter(t=>t.strokeId===0&&t.kind!=='centre').map(({x,y})=>p(x,y)),
        [p(100,100),p(300,100),p(250,300),p(100,100)]);
    } else {
      const excluded=build(strokes,[0]);
      assert.ok(excluded.every(t=>t.strokeId!==0));
      assert.deepEqual(excluded.filter(t=>t.strokeId===1),targets.filter(t=>t.strokeId===1));
    }
    assert.deepEqual(strokes,before);
  }
});

check('R1 every endpoint and anchor exact, duplicates and noise retained',()=>{
  const a={id:'A',segments:[{type:'cubic',start:p(10,20),c1:p(33,77),c2:p(44,88),end:p(100,50)},
    {type:'line',start:p(100,50),end:p(200,200)}]};
  assert.deepEqual(own(build([a])).slice(0,-1),[
    {kind:'end',strokeId:'A',x:10,y:20},{kind:'anchor',strokeId:'A',x:100,y:50},{kind:'end',strokeId:'A',x:200,y:200}]);
  const square=[p(0,0),p(100,0),p(100,100),p(0,100),p(0,0)];
  for(const ps of [[p(-0,0.001)],[],square,[p(0,0),p(0,0)],
    ...[0.001,1,7.99,8.01].map(d=>[p(0,0),p(d,0)])]) {
    const ts=own(build([stroke('a',ps)]));
    assert.equal(ts.length,ps.length?ps.length+1:0);
    assert.deepEqual(ts.slice(0,ps.length).map(({x,y})=>({x,y})),ps);
  }
  for(const noise of [0.001,0.1,1]) {
    const ps=square.map(q=>p(q.x+noise,q.y+noise));
    assert.deepEqual(own(build([stroke('a',ps)])).slice(0,-1).map(({x,y})=>({x,y})),ps);
  }
  for(const d of [0.001,1]) assert.equal(own(build([stroke('a',[p(0,0)]),stroke('b',[p(d,0)])])).length,4);
  const long=Array.from({length:1001},(_,i)=>p(i+0.0004,i));
  const ts=own(build([stroke('long',long)]));
  assert.deepEqual([ts[0].x,ts[1000].x],[long[0].x,long[1000].x]);
});

check('R2 analytic true extent, curved and degenerate centres, brush independent',()=>{
  const a=arc();
  assert.deepEqual(trueExtent(a),{minX:0,minY:0,maxX:100,maxY:75});
  assert.deepEqual(centres([{...a,width:2}]),centres([{...a,width:40}]));
  assert.deepEqual(centres([a])[0],{kind:'centre',strokeId:'arc',x:50,y:37.5});
  const square=stroke('square',[p(0,0),p(100,0),p(100,100),p(0,100),p(0,0)]);
  const k=0.5522847498307936, r=80,cx=230,cy=190;
  const circle={id:'circle',segments:Array.from({length:4},(_,i)=>{
    const t=i*Math.PI/2, u=t+Math.PI/2;
    return {type:'cubic',start:p(cx+r*Math.cos(t),cy+r*Math.sin(t)),
      end:p(cx+r*Math.cos(u),cy+r*Math.sin(u)),
      c1:p(cx+r*(Math.cos(t)-k*Math.sin(t)),cy+r*(Math.sin(t)+k*Math.cos(t))),
      c2:p(cx+r*(Math.cos(u)+k*Math.sin(u)),cy+r*(Math.sin(u)-k*Math.cos(u)))};
  })};
  const cases=[square,circle,stroke('h',[p(0,10),p(100,10)]),stroke('v',[p(10,0),p(10,100)]),stroke('dot',[p(12,13)])];
  const expected=[[50,50],[cx,cy],[50,10],[10,50],[12,13]];
  centres(cases).forEach((c,i)=>{near(c.x,expected[i][0]);near(c.y,expected[i][1]);});
  const box=trueExtent(circle); near(box.minX,cx-r);near(box.maxX,cx+r);near(box.minY,cy-r);near(box.maxY,cy+r);
  assert.equal(centres([square,{...square,id:'same'}]).length,2);
  const endpoint=arc();endpoint.segments[0].c1=p(0,0);endpoint.segments[0].c2=p(100,0);
  assert.deepEqual(trueExtent(endpoint),{minX:0,minY:0,maxX:100,maxY:0});
  // Independent derivative reference for a perturbed arc endpoint: y(t)=
  // 300t(1-t)+delta*t^3, derivative 300-600t+3delta*t^2.
  for(const delta of [0.001,0.1,1]) {
    const b=arc();b.segments[0].end.y=delta;
    const t=600/(600+Math.sqrt(360000-3600*delta));
    const y=300*t*(1-t)+delta*t*t*t;
    const cs=centres([b]);assert.equal(cs.length,1);near(cs[0].y,y/2);assert.ok(Math.abs(cs[0].y-37.5)<=delta);
  }
});

check('R3 R4 six fixed axis-only lines use renderer safe inset',()=>{
  near(SAFE_INSET,40.96);
  const fixed=[{kind:'canvasCentre',x:256},{kind:'canvasCentre',y:256},
    {kind:'safeArea',x:40.96},{kind:'safeArea',x:471.04},{kind:'safeArea',y:40.96},{kind:'safeArea',y:471.04}];
  assert.deepEqual(build([]),fixed);
  for(const noise of [0,0.001,0.1,1]) {
    const a=stroke('a',[p(256+noise,40.96+noise)]);
    assert.deepEqual(build([a]).slice(-6),fixed);assert.equal(build([a]).length,8);
    assert.deepEqual(build([a],['a']),fixed);
  }
});

check('R5 own strokes excluded by identity, including point drag and multiple selections',()=>{
  const a=stroke('A',[p(1,2),p(3,4)]),b=stroke('B',[p(1,2),p(3,4)]);
  for(const omit of [undefined,null,[],new Set()]) assert.deepEqual(build([a,b],omit),build([a,b]));
  for(const omit of [['A'],new Set(['A']),['A','A','unknown']]) assert.deepEqual(build([a,b],omit),build([b]));
  assert.deepEqual(build([a,b],['A','B']),build([]));
  assert.deepEqual(build([a,b],new Set(['A','B'])),build([]));
  assert.deepEqual(build([a,b],['unknown']),build([a,b]));
  assert.equal(own(build([a,a,b])).length,9);
  assert.deepEqual(build([a,a,b],['A']),build([b]));
  let excludedPointReads=0;
  assert.deepEqual(build([{id:'A',get points(){excludedPointReads++;throw Error('excluded coordinates read');}},b],['A']),build([b]));
  assert.equal(excludedPointReads,0,'Excluded stroke points must never be read');
  assert.deepEqual(build([stroke(undefined,[p(0,0)])],[0]),build([]));
  for(const wrong of [1,true,'A']) assert.throws(()=>build([a],wrong),{name:'TypeError',message:/array or Set/});
});

check('R6 pure stable v1 input and exact target order',()=>{
  const ss=[stroke('A',[p(10,20),p(100,50),p(200,200)]),stroke('B',[p(30,40),p(60,90)])];
  const before=structuredClone(ss);freeze(ss);
  const a=build(ss);assert.equal(a.length,13);assert.deepEqual(a,build(ss));assert.deepEqual(ss,before);
  assert.deepEqual(a.map(t=>t.kind),['end','anchor','end','centre','end','end','centre','canvasCentre','canvasCentre','safeArea','safeArea','safeArea','safeArea']);
  assert.deepEqual(a.slice(0,7).map(t=>t.strokeId),['A','A','A','A','B','B','B']);
  for(const noise of [0.001,0.1,1]) {
    const changed=before.map(s=>({...s,points:s.points.map(q=>p(q.x+noise,q.y+noise))}));
    const b=build(changed);assert.equal(b.length,a.length);
    assert.deepEqual(b.map(t=>t.kind),a.map(t=>t.kind));
    b.slice(0,7).forEach((t,i)=>{near(t.x,a[i].x+noise);near(t.y,a[i].y+noise);});
  }
  const knots={knots:[p(1,2),p(1,2)],segments:[]};assert.equal(own(build([knots])).length,3);
});

check('R7 absent points, arbitrary identity text, invalid anchor and control numbers',()=>{
  for(const ss of [undefined,null,[],[{}],[{points:[]}],[{points:null}]]) assert.equal(build(ss).length,6);
  for(const id of ['日本語','a\nb','a\u2028b','a\u2029b','a\u0085b','a"b','D:name','..\\..\\name','\\\\server\\share\\name','\\name','x'.repeat(10000)]) {
    const ts=own(build([stroke(id,[p(-5,600),p(1000,-0)])]));
    assert.equal(ts[0].strokeId,id);assert.equal(ts[0].x,-5);assert.equal(ts[0].y,600);assert.ok(Object.is(ts[1].y,-0));
  }
  for(const bad of ['12',null,true,NaN,Infinity,[]]) for(const axis of ['x','y']) {
    const s=stroke('bad',[p(1,2)]);s.points[0][axis]=bad;
    assert.throws(()=>build([s]),new RegExp(`Stroke 0.*anchors\\[0\\].${axis} must be a finite number`));
    for(const handle of ['c1','c2']) {
      const c=arc();c.segments[0][handle][axis]=bad;
      assert.throws(()=>build([c]),new RegExp(`Stroke 0.*segments\\[0\\].${handle}.${axis} must be a finite number`));
    }
  }
});

check('R8 1000 strokes count, true extent and reported soft timing',()=>{
  const ss=Array.from({length:1000},(_,i)=>stroke(i,[p(0,0),p(10,0),p(10,10),p(0,10)]));
  ss[0]={...arc(),knots:[p(0,0),p(100,0),p(50,0),p(0,0)]};
  const start=performance.now(),ts=build(ss),elapsed=performance.now()-start;
  console.log(`${ts.length} targets in ${elapsed.toFixed(3)} ms`);
  assert.equal(ts.length,5006);near(ts[4].x,50);near(ts[4].y,37.5);
});


import {snapPoint,snapStroke} from '../../src/glyph/engine/snapping.mjs';
check('G3 R6 dense whole-stroke candidates exceed function argument limits',()=>{
  const raw=stroke('moving',Array.from({length:250},(_,i)=>p(100+i/100,100+i/100)));
  const targets=build(Array.from({length:100},(_,i)=>
    stroke(i,Array.from({length:5},(_,j)=>p(100+j,100+j)))));
  const result=snapStroke(raw,targets,1);
  assert.deepEqual(result.shift,p(0,0));
  assert.deepEqual(result.stroke,raw);
  for(const axis of ['x','y']) {
    assert.equal(result.state[axis].target,100);
    assert.equal(result.state[axis].index,0);
  }
  // No exact match: the closest eligible pair must still translate every point.
  const offset=stroke('offset',raw.points.map(({x,y})=>p(x+0.003,y+0.003)));
  const moved=snapStroke(offset,targets,1);
  for(const axis of ['x','y']) {
    assert.equal(moved.shift[axis],100-offset.points[0][axis]);
    assert.equal(moved.stroke.points[0][axis],100);
    moved.stroke.points.forEach((point,i)=>
      assert.equal(point[axis],offset.points[i][axis]+moved.shift[axis]));
  }
});
const sp=(x,ts,z=1,state)=>snapPoint(p(x,500),ts.map(x=>({x})),z,state);
const ss=(xs,ts,z=1,state)=>snapStroke(stroke('moving',xs.map(x=>p(x,500))),ts.map(x=>({x})),z,state);
for(const z of [0.25,0.5,1,2,4]) check(`G3 R1 distance and noise zoom ${z}`,()=>{
  for(const d of [7.999,8,8.001]) assert.equal(sp(100+d/z,[100],z).point.x,d<=8?100:100+d/z);
  for(const noise of [0.001,0.1]) assert.equal(sp(100+(3+noise)/z,[100],z).point.x,100);
  assert.equal(sp(108.5,[100]).point.x,108.5);
  assert.equal(sp(116.001,[100],0.5).point.x,116.001);
});
check('G3 R1 invalid zoom and target types, empty and axis-only',()=>{
  for(const z of [0,-1,NaN,Infinity]) for(const fn of [()=>sp(0,[0],z),()=>ss([0],[0],z)]) assert.throws(fn,{name:'RangeError',message:/zoom/});
  for(const bad of ['100',true,null,[],NaN,Infinity]) for(const axis of ['x','y']) {
    assert.throws(()=>snapPoint(p(1,2),[{[axis]:bad}],1),{name:'TypeError',message:/Target/});
    assert.throws(()=>snapStroke(arc(),[{[axis]:bad}],1),{name:'TypeError',message:/Target/});
  }
  assert.deepEqual(snapPoint(p(1,2),[],1).point,p(1,2));
  assert.deepEqual(snapPoint(p(1,2),[{x:0}],1).point,p(0,2));
});
check('G3 R2 independent axes all four combinations and inclusive y',()=>{
  for(const [raw,want] of [[p(105,300),p(100,300)],[p(300,203),p(300,200)],[p(105,203),p(100,200)],[p(300,300),p(300,300)],[p(300,208),p(300,200)]])
    assert.deepEqual(snapPoint(raw,[p(100,200)],1).point,want);
  let state=snapPoint(p(100,300),[p(100,200)],1).state;
  for(const [y,want] of [[250,250],[205,200],[212,200],[213,213]]) {
    const r=snapPoint(p(111,y),[p(100,200)],1,state);state=r.state;assert.deepEqual(r.point,p(100,want));
  }
});
check('G3 R3 nearest duplicates reversed shuffled and close targets',()=>{
  for(const [raw,ts,want] of [[103,[100,104],104],[100,[102,107.9],102],[100,[108.001,120],100],[100.0007,[100,100.001],100.001]]) {
    for(const list of [ts,[...ts].reverse(),[ts[1],ts[0],ts[1]]]) assert.equal(sp(raw,list).point.x,want);
  }
});
check('G3 R4 explicit centre only and corrected examples',()=>{
  for(const [raw,ts,want] of [[256,[250,262],250],[256,[250,256,262],256],[253,[250,256],256],[105,[100,110],100],
    [253-0.0005,[250,256],250],[253-5e-11,[250,256],256]]) {
    for(const list of [ts,[...ts].reverse()]) assert.equal(sp(raw,list).point.x,want);
  }
  assert.equal(snapPoint(p(253,500),[{x:250},{x:256,kind:'end',strokeId:'s'}],1).point.x,256);
  assert.equal(snapPoint(p(256,256),build([]),1).point.x,256);
});
for(const z of [0.5,1,4]) check(`G3 R5 hold release boundaries zoom ${z}`,()=>{
  const initial=sp(100,[100],z).state;
  for(const d of [11.999,12,12.001]) assert.equal(sp(100+d/z,[100],z,initial).point.x,d<=12?100:100+d/z);
  let r=sp(100,[100],z);
  for(const d of [7.9,8.1,7.9,12,12.001,7]) {r=sp(100+d/z,[100],z,r.state);assert.equal(r.point.x,d<=12?100:100+d/z);}
});
check('G3 R5 held priority removal reacquire stationary state',()=>{
  let r=sp(100,[100,106]);
  r=sp(105,[100,106],1,r.state);assert.equal(r.point.x,100);
  const stable=r;for(let i=0;i<100;i++) {r=sp(105,[100,106],1,r.state);assert.deepEqual(r,stable);}
  assert.equal(sp(112.001,[100,106],1,r.state).point.x,106);
  assert.equal(sp(105,[106],1,r.state).point.x,106);
});
check('G3 R6 all feature kinds and true curved centre',()=>{
  const r=ss([50,150],[104,160]);assert.equal(r.shift.x,4);assert.deepEqual(r.stroke.points,[p(54,500),p(154,500)]);
  assert.equal(ss([50,150],[47]).shift.x,-3);
  assert.equal(ss([0,40,200],[43]).shift.x,3);
  assert.deepEqual(trueExtent(arc()),{minX:0,minY:0,maxX:100,maxY:75});
  assert.equal(snapStroke(arc(),[{y:40}],1).shift.y,2.5);
});
for(const z of [0.25,1,2]) check(`G3 R6 stroke threshold and noise zoom ${z}`,()=>{
  for(const d of [8,8.001]) assert.equal(ss([100+d/z],[100],z).shift.x,d===8?-d/z:0);
  for(const noise of [0.001,0.1]) {
    const raw=100+(3+noise)/z,r=ss([raw],[100],z);
    assert.equal(r.shift.x,100-raw);assert.equal(r.stroke.points[0].x,100);
  }
  assert.equal(ss([0,0.5],[3,2]).shift.x,1.5);
});
check('G3 R6 translation every handle and anchor, independent pairs, no mutation',()=>{
  const raw=arc();raw.knots=[p(0,0),p(100,0)];raw.points=[p(25,55)];freeze(raw);
  const r=snapStroke(raw,[{x:103},{y:40}],1);assert.deepEqual(r.shift,p(3,2.5));
  for(const field of ['start','end','c1','c2']) assert.deepEqual(r.stroke.segments[0][field],p(raw.segments[0][field].x+3,raw.segments[0][field].y+2.5));
  assert.deepEqual(r.stroke.knots,[p(3,2.5),p(103,2.5)]);assert.deepEqual(r.stroke.points,[p(28,57.5)]);
  assert.deepEqual(raw.segments[0].start,p(0,0));
});
check('G3 R6 empty single zero length and coincident closing endpoints',()=>{
  assert.deepEqual(ss([],[]).shift,p(0,0));
  for(const xs of [[105],[105,105]]) assert.equal(ss(xs,[100]).shift.x,sp(105,[100]).point.x-105);
  const a=ss([0,100,200],[103]),b=ss([0,100,200,0],[103]);
  assert.deepEqual(a.shift,b.shift);assert.deepEqual(b.stroke.points,[p(3,500),p(103,500),p(203,500),p(3,500)]);
});
for(const [name,xs,ts,want] of [
  ['centre positive',[252,100],[256,96],4],['centre negative',[260,100],[256,104],-4],
  ['opposite sides',[96,104,300],[100],-4],['different non-centre targets',[200,100],[195,105],-5],
  ['same shifts',[96,116],[100,120],4],['centre pairs',[252,260,400],[256],-4],
  ['not tie',[252,100],[256,96.001],96.001-100],['epsilon tie',[252,100],[256,96+1e-10],4]
]) check(`G3 R7 ${name} permutation invariance`,()=>{
  for(const ps of [xs,[...xs].reverse()]) for(const targets of [ts,[...ts].reverse()]) {
    const r=ss(ps,targets);assert.equal(r.shift.x,want);
  }
});
for(const z of [0.5,1,4]) check(`G3 R8 whole stroke hold release zoom ${z}`,()=>{
  const state=ss([100],[100],z).state;
  for(const d of [11.999,12,12.001]) assert.equal(ss([100+d/z],[100],z,state).shift.x,d<=12?100-(100+d/z):0);
  let r=ss([100],[100,100+6/z],z);
  r=ss([100+5/z],[100,100+6/z],z,r.state);assert.equal(r.state.x.target,100);assert.equal(r.shift.y,0);
  const stable=r;for(let i=0;i<100;i++){r=ss([100+5/z],[100,100+6/z],z,r.state);assert.deepEqual(r,stable);}
  r=ss([100+12.001/z],[100,100+6/z],z,r.state);assert.equal(r.state.x.target,100+6/z);
});
check('G3 R8 another feature cannot steal held pair',()=>{
  const state=ss([100,140],[100,146]).state;
  const r=ss([105,145],[100,146],1,state);assert.equal(r.shift.x,-5);
  assert.equal(ss([112.001,152.001],[100,146],1,r.state).state.x.target,146);
});

check('G3 R4 R7 CSS tie tolerance scales with zoom on either axis',()=>{
  for(const z of [0.25,1,4]) for(const gap of [1e-10,0.001]) {
    const raw=256-3/z-gap/(2*z),other=256-6/z;
    const want=gap<1e-9?256:other;
    assert.equal(snapPoint(p(500,raw),[{y:other},{y:256}],z).point.y,want);
    const r=snapStroke(stroke('dot',[p(500,raw)]),[{y:other},{y:256}],z);
    assert.equal(r.stroke.points[0].y,want);
  }
});
check('G3 R3 R4 epsilon chains have order independent nearest-relative ties',()=>{
  const ts=[{x:100},{x:100+0.75e-9},{x:100+1.5e-9}];
  const raw=p(105,500),want=100+0.75e-9;
  for(const order of [ts,[...ts].reverse(),[ts[1],ts[2],ts[0]]]) assert.equal(snapPoint(raw,order,1).point.x,want);
});
check('G3 R8 stroke held axes independent and removed target releases',()=>{
  const targets=[p(100,200)];
  let r=snapStroke(stroke('dot',[p(100,300)]),targets,1);
  for(const [y,want] of [[205,200],[212,200],[213,213]]) {
    r=snapStroke(stroke('dot',[p(111,y)]),targets,1,r.state);
    assert.deepEqual(r.stroke.points[0],p(100,want));
  }
  r=snapStroke(stroke('dot',[p(111,213)]),[{x:110}],1,r.state);
  assert.equal(r.stroke.points[0].x,110);
});
