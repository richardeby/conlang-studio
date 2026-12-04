import {check,assert,finite} from './support.mjs';
import {fitStroke,line,sampleStroke,polylineDistance,distance,tolerances,sampleSegment} from '../../src/glyph/engine/geometry.mjs';
import {straight,nearlyStraight,circle,ell,shaky,odd} from './strokes.mjs';
function tolerance(input,fit,limit) {
  if(fit.closed) input=[...input,input[0]];
  input=input.flatMap((p,i)=>i?sampleSegment(line(input[i-1],p),0.5):[p]);
  const samples=sampleStroke(fit,0.25);
  for(const p of input) assert.ok(polylineDistance(p,samples)<=limit+1e-8);
  for(const p of samples) assert.ok(polylineDistance(p,input)<=limit+1e-8);
  for(const s of fit.segments) {
    const ps=sampleSegment(s,1);
    for(let i=1;i<ps.length;i++) assert.ok(distance(ps[i-1],ps[i])<=1+1e-8);
  }
}
for(const smoothing of Object.keys(tolerances)) {
  for(const [name,ps] of [['straight',straight],['nearly straight',nearlyStraight]]) check(`${name} ${smoothing}`,()=> {
    const fit=fitStroke(ps,{smoothing}); assert.equal(fit.segments.length,1);assert.equal(fit.segments[0].type,'line');tolerance(ps,fit,tolerances[smoothing]);
  });
  check(`shaky tolerance ${smoothing}`,()=>tolerance(shaky,fitStroke(shaky,{smoothing}),tolerances[smoothing]));
}
check('default Normal and exact line constructor',()=> {
  assert.deepEqual(fitStroke(shaky),fitStroke(shaky,{smoothing:'Normal'}));
  assert.deepEqual(line({x:-10,y:20},{x:700,y:30}),{type:'line',start:{x:-10,y:20},end:{x:700,y:30}});
});
check('closed smooth circle with mean radius bound',()=> {
  const fit=fitStroke(circle);assert.equal(fit.closed,true);assert.equal(fit.corners.length,0);assert.ok(fit.segments.length<=8);
  const centroid=circle.reduce((a,p)=>({x:a.x+p.x/circle.length,y:a.y+p.y/circle.length}),{x:0,y:0});
  const radius=circle.reduce((a,p)=>a+distance(p,centroid)/circle.length,0);
  for(const p of sampleStroke(fit)) assert.ok(Math.abs(distance(p,centroid)-radius)<=radius*0.02);
  for(let i=0;i<fit.segments.length;i++) {
    const a=fit.segments[i],b=fit.segments[(i+1)%fit.segments.length];
    assert.deepEqual(a.end,b.start);
    const u={x:a.end.x-a.c2.x,y:a.end.y-a.c2.y},v={x:b.c1.x-b.start.x,y:b.c1.y-b.start.y};
    assert.ok((u.x*v.x+u.y*v.y)/(Math.hypot(u.x,u.y)*Math.hypot(v.x,v.y))>0.999999);
  }
  tolerance(circle,fit,3);
});
for(const radius of [10,15]) for(const duplicateEnd of [false,true]) check(`small circle ${radius} duplicate end ${duplicateEnd}`,()=> {
  const ps=Array.from({length:180},(_,i)=>({
    x:256+radius*Math.cos(i*2*Math.PI/180),
    y:256+radius*Math.sin(i*2*Math.PI/180),
  }));
  if(duplicateEnd) ps.push({...ps[0]});
  const center=ps.reduce((a,p)=>({x:a.x+p.x/ps.length,y:a.y+p.y/ps.length}),{x:0,y:0});
  const meanRadius=ps.reduce((a,p)=>a+distance(p,center)/ps.length,0);
  const counts=[];
  for(const smoothing of ['Loose','Normal','Tight']) {
    const fit=fitStroke(ps,{smoothing});
    assert.equal(fit.closed,true);assert.equal(fit.corners.length,0);
    assert.ok(fit.segments.length>0 && fit.segments.length<=8);
    counts.push(fit.segments.length);
    for(const p of sampleStroke(fit,0.1)) assert.ok(Math.abs(distance(p,center)-meanRadius)<=meanRadius*0.02);
    for(let i=0;i<fit.segments.length;i++) {
      const a=fit.segments[i],b=fit.segments[(i+1)%fit.segments.length];
      assert.equal(a.type,'cubic');assert.equal(b.type,'cubic');
      assert.deepEqual(a.end,b.start);
      const u={x:a.end.x-a.c2.x,y:a.end.y-a.c2.y},v={x:b.c1.x-b.start.x,y:b.c1.y-b.start.y};
      assert.ok((u.x*v.x+u.y*v.y)/Math.hypot(u.x,u.y)/Math.hypot(v.x,v.y)>0.999999);
    }
    tolerance(ps,fit,tolerances[smoothing]);
  }
  assert.ok(counts[2]<=counts[1] && counts[1]<=counts[0]);
});
for(const ps of [ell,[...ell].reverse()]) check(`L direction ${ps[0].x}`,()=> {
  const fit=fitStroke(ps);assert.equal(fit.corners.length,1);assert.equal(fit.segments.length,2);assert.ok(fit.segments.every(s=>s.type==='line'));tolerance(ps,fit,1);
});
for(const [first,second] of [[2,100],[100,2],[15,15],[10,10],[100,100],[10,100],[100,10]]) {
  for(const dense of [false,true]) for(const reverse of [false,true]) {
    check(`short-leg L ${first}/${second} dense ${dense} reverse ${reverse}`,()=>{
      const start={x:80,y:40},corner={x:80,y:40+first},end={x:80+second,y:40+first};
      let ps=dense?[...sampleSegment(line(start,corner),1),...sampleSegment(line(corner,end),1).slice(1)]:[start,corner,end];
      if(reverse) ps=ps.reverse();
      const counts=[];
      for(const smoothing of ['Loose','Normal','Tight']) {
        const fit=fitStroke(ps,{smoothing});
        assert.equal(fit.closed,false);
        assert.equal(fit.corners.length,1);
        assert.deepEqual(fit.points[fit.corners[0]],corner);
        assert.equal(fit.segments.length,2);
        assert.ok(fit.segments.every(s=>s.type==='line'));
        assert.deepEqual(fit.segments[0].end,corner);
        assert.deepEqual(fit.segments[1].start,corner);
        tolerance(ps,fit,tolerances[smoothing]);
        counts.push(fit.segments.length);
      }
      assert.ok(counts[2]<=counts[1] && counts[1]<=counts[0]);
    });
  }
}
for(const [name,ps] of Object.entries(odd)) check(`odd geometry ${name}`,()=> {
  const fit=fitStroke(ps,{smoothing:'Tight'});finite(fit);
  if(ps.length) tolerance(ps,fit,6);
  if(name==='outside') {const samples=sampleStroke(fit);assert.ok(samples.some(p=>p.x<0));assert.ok(samples.some(p=>p.y<0));assert.ok(samples.some(p=>p.x>512));assert.ok(samples.some(p=>p.y>512));}
});

check('smoothing meaning',()=>assert.deepEqual(tolerances,{Loose:1,Normal:3,Tight:6}));

import {phoneStroke,phoneLine,phoneL,phoneCircle} from './strokes.mjs';
for(const [name,ps] of [['phone line',phoneLine],['phone L',phoneL],['phone circle',phoneCircle]]) {
  check(name+' fit and tolerance',()=>{
    const fit=fitStroke(ps);
    assert.equal(fit.corners.length,name==='phone L'?1:0);
    if(name==='phone line') {assert.equal(fit.segments.length,1);assert.equal(fit.segments[0].type,'line');}
    if(name==='phone L') assert.equal(fit.segments.length,2);
    if(name==='phone circle') {
      assert.ok(fit.closed);assert.ok(fit.segments.length<=8);
      const center=ps.reduce((a,p)=>({x:a.x+p.x/ps.length,y:a.y+p.y/ps.length}),{x:0,y:0});
      const r=ps.reduce((a,p)=>a+distance(p,center)/ps.length,0);
      for(const p of sampleStroke(fit)) assert.ok(Math.abs(distance(p,center)-r)<=r*0.02);
      for(let i=0;i<fit.segments.length;i++) {
        const a=fit.segments[i],b=fit.segments[(i+1)%fit.segments.length];
        const u={x:a.end.x-a.c2.x,y:a.end.y-a.c2.y},v={x:b.c1.x-b.start.x,y:b.c1.y-b.start.y};
        assert.ok((u.x*v.x+u.y*v.y)/Math.hypot(u.x,u.y)/Math.hypot(v.x,v.y)>0.999999);
      }
    }
    const counts=[];
    for(const smoothing of ['Loose','Normal','Tight']) {
      const f=fitStroke(ps,{smoothing});tolerance(ps,f,tolerances[smoothing]);counts.push(f.segments.length);
    }
    assert.ok(counts[2]<=counts[1] && counts[1]<=counts[0]);
  });
}
check('phone fixtures repeat exactly',()=>assert.deepEqual(phoneStroke(straight),phoneStroke(straight)));
for(let seed=1;seed<=30;seed++) check(`phone L seed regression ${seed}`,()=>{
  const ps=phoneStroke(Array.from({length:101},(_,i)=>i<=50?
    {x:80,y:40+i*3}:{x:80+(i-50)*3,y:190}),seed);
  const counts=[];
  for(const smoothing of ['Loose','Normal','Tight']) {
    const fit=fitStroke(ps,{smoothing});
    tolerance(ps,fit,tolerances[smoothing]);
    counts.push(fit.segments.length);
    if(smoothing==='Normal') {
      assert.equal(fit.corners.length,1);
      assert.equal(fit.segments.length,2);
      assert.ok(distance(fit.points[fit.corners[0]],{x:80,y:190})<=3);
    }
  }
  assert.ok(counts[2]<=counts[1] && counts[1]<=counts[0],`segment counts: ${counts}`);
});

for(const size of [25,150]) for(const delta of [-0.01,0,0.01]) check('closure threshold '+size+' '+delta,()=>{
  const loop=gap=>[{x:0,y:0},{x:size,y:0},{x:size,y:size},{x:0,y:size},{x:0,y:gap}];
  const threshold=gap=>Math.max(12,0.05*(4*size-gap));
  const boundary=size===25?12:4*size/21;
  const ps=loop(boundary+delta),fit=fitStroke(ps);
  assert.equal(fit.closed,delta<=0);
  assert.ok(Math.abs(boundary-threshold(boundary))<1e-9);
  finite(fit);tolerance(ps,fit,3);
  if(fit.closed) {
    const a=fit.segments.at(-1),b=fit.segments[0];
    assert.deepEqual(a.end,b.start);
    const u={x:a.end.x-a.c2.x,y:a.end.y-a.c2.y},v={x:b.c1.x-b.start.x,y:b.c1.y-b.start.y};
    assert.ok((u.x*v.x+u.y*v.y)/Math.hypot(u.x,u.y)/Math.hypot(v.x,v.y)>0.999999);
  }
});
for(const [name,ps] of [['clean line',straight],['clean L',ell],['clean circle',circle],['shaky',shaky]]) check('monotonic '+name,()=>{
  const counts=['Loose','Normal','Tight'].map(smoothing=>fitStroke(ps,{smoothing}).segments.length);
  assert.ok(counts[2]<=counts[1] && counts[1]<=counts[0]);
});
check('fractional off-canvas straight tool retains endpoints',()=>{
  const a={x:-12.75,y:51.25},b={x:600.125,y:-7.75};
  assert.deepEqual(line(a,b),{type:'line',start:a,end:b});
});
for(const [name,vertices,expected] of [
  ['reviewer close corners',[[40,40],[40,100],[50,100],[50,160]],2],
  ['eight-unit zigzag',[[40,40],[40,48],[48,48],[48,56],[56,56],[56,64],[64,64]],5],
  ['six-unit zigzag',[[40,40],[40,46],[46,46],[46,52],[52,52],[52,58],[58,58]],5],
  ['four-unit zigzag',[[40,40],[40,44],[44,44],[44,48],[48,48],[48,52],[52,52]],null],
]) for(const reverse of [false,true]) check(`${name} reverse ${reverse}`,()=>{
  let vs=vertices.map(([x,y])=>({x,y}));
  if(reverse) vs=vs.reverse();
  const ps=vs.flatMap((p,i)=>i?sampleSegment(line(vs[i-1],p),1).slice(1):[p]);
  const fit=fitStroke(ps);
  if(expected!==null) {
    assert.equal(fit.corners.length,expected);
    assert.equal(fit.segments.length,expected+1);
    for(const p of vs.slice(1,-1)) assert.ok(fit.corners.some(i=>distance(fit.points[i],p)<=2));
  } else assert.ok(fit.corners.length<=vs.length-2);
  finite(fit);tolerance(ps,fit,3);
});
for(const degrees of [44,45,46,90]) check(`corner angle ${degrees}`,()=>{
  const a={x:40,y:40},b={x:80,y:40};
  const c={x:80+40*Math.cos(degrees*Math.PI/180),y:40+40*Math.sin(degrees*Math.PI/180)};
  const ps=[...sampleSegment(line(a,b),1),...sampleSegment(line(b,c),1).slice(1)];
  const fit=fitStroke(ps);
  assert.equal(fit.corners.length,degrees>=45?1:0);
  if(degrees>=45) assert.ok(distance(fit.points[fit.corners[0]],b)<=2);
  tolerance(ps,fit,3);
});
