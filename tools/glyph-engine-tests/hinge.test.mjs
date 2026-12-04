import {check,assert,finite} from './support.mjs';
import {fitStroke,distance,line,sampleSegment,sampleStroke,polylineDistance,tolerances} from '../../src/glyph/engine/geometry.mjs';
import {straight,nearlyStraight,circle,ell,shaky,odd,phoneLine,phoneL,phoneCircle} from './strokes.mjs';

check('60 degree sine wobble retains the clean hinge',()=>{
  for(const wobble of [0,0.001]) {
    const ps=Array.from({length:121},(_,i)=>i<=60?
      {x:40+i,y:40+wobble*Math.sin(i)}:
      {x:100+(i-60)*0.5,y:40+(i-60)*Math.sqrt(3)/2+wobble*Math.sin(i)});
    const fit=fitStroke(ps);
    assert.equal(fit.corners.length,1);
    assert.equal(fit.segments.length,2);
    assert.ok(distance(fit.points[fit.corners[0]],{x:100,y:40})<=1);
  }
});

const cases=[
  ['forty-five degrees',[[40,40],[100,40],[100+60*Math.cos(Math.PI/4),40+60*Math.sin(Math.PI/4)]]],
  ['forty-six degrees',[[40,40],[100,40],[100+60*Math.cos(46*Math.PI/180),40+60*Math.sin(46*Math.PI/180)]]],
  ['clean corner',[[40,40],[100,40],[100,100]]],
  ['sixty degrees',[[40,40],[100,40],[130,40+30*Math.sqrt(3)]]],
  ['two-unit start',[[40,40],[42,40],[42,100]]],
  ['two-unit end',[[40,40],[100,40],[100,42]]],
  ['ten apart',[[40,40],[40,100],[50,100],[50,160]]],
  ['eight-unit zigzag',[[40,40],[40,48],[48,48],[48,56],[56,56],[56,64],[64,64]]],
];
const transforms={
  original:p=>p,
  moved:p=>({x:p.x-121.25,y:p.y+78.375}),
  rotated:p=>({x:p.x*Math.cos(0.73)-p.y*Math.sin(0.73),y:p.x*Math.sin(0.73)+p.y*Math.cos(0.73)}),
};
for(const [name,coordinates] of cases) for(const [transform,move] of Object.entries(transforms)) {
  for(const step of [0.5,1,1.7]) for(const reverse of [false,true]) check(`hinge ${name} ${transform} step ${step} reversed ${reverse}`,()=>{
    const vertices=coordinates.map(([x,y])=>move({x,y}));
    let ps=vertices.flatMap((p,i)=>i?sampleSegment(line(vertices[i-1],p),step).slice(1):[p]);
    if(reverse) ps=ps.reverse();
    const fit=fitStroke(ps);
    assert.equal(fit.corners.length,vertices.length-2);
    assert.equal(fit.segments.length,vertices.length-1);
    for(const vertex of vertices.slice(1,-1)) assert.ok(fit.corners.some(i=>distance(fit.points[i],vertex)<=1));
    const counts=['Loose','Normal','Tight'].map(smoothing=>fitStroke(ps,{smoothing}).segments.length);
    assert.ok(counts[2]<=counts[1] && counts[1]<=counts[0],`${counts}`);
  });
}
for(const [name,coordinates] of cases) for(const amplitude of [0.001,0.1,1]) check(`seeded hinge wobble ${name} ${amplitude}`,()=>{
  let seed=343;
  const random=()=>{seed=(1664525*seed+1013904223)>>>0;return seed/4294967296;};
  const vertices=coordinates.map(([x,y])=>({x,y}));
  const ps=vertices.flatMap((p,i)=>i?sampleSegment(line(vertices[i-1],p),1).slice(1):[p])
    .map(p=>({x:p.x+amplitude*(2*random()-1),y:p.y+amplitude*(2*random()-1)}));
  const fit=fitStroke(ps);
  const longLegs=vertices.slice(1).every((p,i)=>distance(vertices[i],p)>=24);
  const counts=['Loose','Normal','Tight'].map(smoothing=>fitStroke(ps,{smoothing}).segments.length);
  assert.ok(counts[2]<=counts[1] && counts[1]<=counts[0],`segment counts: ${counts}`);
  // The rule retains exact counts below 1 unit; at 1 unit only
  // strokes whose every leg is at least 24 units require the clean count.
  if(amplitude<1 || longLegs) assert.equal(fit.corners.length,vertices.length-2);
  else {
    finite(fit);
    assert.ok(fit.corners.length<=vertices.length-2);
    // Closing is intentional: include its edge in the reference polyline.
    const path=fit.closed?[...ps,ps[0]]:ps;
    const drawn=path.flatMap((p,i)=>i?sampleSegment(line(path[i-1],p),0.5).slice(1):[p]);
    const curve=sampleStroke(fit,0.25);
    for(const p of drawn) assert.ok(polylineDistance(p,curve)<=tolerances.Normal+1e-8);
    for(const p of curve) assert.ok(polylineDistance(p,path)<=tolerances.Normal+1e-8);
  }
});
for(const [name,ps] of Object.entries({straight,nearlyStraight,circle,ell,shaky,...odd,phoneLine,phoneL,phoneCircle})) check(`all fixtures monotonic ${name}`,()=>{
  const counts=['Loose','Normal','Tight'].map(smoothing=>fitStroke(ps,{smoothing}).segments.length);
  assert.ok(counts[2]<=counts[1] && counts[1]<=counts[0],`${counts}`);
});
