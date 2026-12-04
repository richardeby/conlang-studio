import {check,assert,finite} from './support.mjs';
import {fitStroke} from '../../src/glyph/engine/geometry.mjs';
import {outlineStroke,presets} from '../../src/glyph/engine/brush.mjs';
import {circle,odd,shaky} from './strokes.mjs';
const stroke=fitStroke([{x:0,y:0,time:0},{x:50,y:0,time:100},{x:100,y:0,time:101}]);
for(const preset of ['Even','Brush']) check(`closed ${preset} point factors interpolate through seam`,()=> {
  const fit=fitStroke(circle.map((p,i)=>({...p,time:i*i})));
  assert.equal(fit.closed,true);
  const factors=fit.points.map((_,i)=>1+2*i/fit.points.length);
  const before=JSON.stringify({fit,factors});
  const {samples,outline}=outlineStroke(fit,{baseWidth:10,preset,pointFactors:factors});
  finite({samples,outline});
  assert.equal(JSON.stringify({fit,factors}),before);
  assert.deepEqual(samples[0],samples.at(-1));
  // The closing edge must interpolate, rather than snap only its final sample.
  const closing=samples.filter(p=>p.x>355.9 && p.y>=fit.points.at(-1).y && p.y<256);
  assert.ok(closing.length>=3);
  assert.ok(closing[0].width>closing.at(-1).width);
  for(let i=1;i<closing.length;i++) assert.ok(closing[i].width<closing[i-1].width);
  assert.ok(closing.at(-1).width>samples[0].width);
  assert.ok(closing.at(-1).width-samples[0].width<5);
  const embedded=fitStroke(circle.map((p,i)=>({...p,time:i*i,widthFactor:1+2*i/360})));
  assert.deepEqual(outlineStroke(embedded,{baseWidth:10,preset}).samples,samples);
});
for(const preset of presets) check(`preset ${preset}`,()=> {
  const {samples,outline}=outlineStroke(stroke,{baseWidth:20,preset});finite(outline);
  const a=samples[0].width,b=samples.at(-1).width,m=samples[Math.floor(samples.length/2)].width;
  if(preset==='Even') assert.ok(samples.every(p=>p.width===20));
  if(preset==='Taper') {assert.ok(a<m);assert.ok(b<m);}
  if(preset==='Taper start') {assert.ok(a<m);assert.equal(b,20);}
  if(preset==='Taper end') {assert.equal(a,20);assert.ok(b<m);}
  if(preset==='Brush') assert.ok(samples[20].width>samples.at(-20).width);
});
check('point factors multiply smoothly and default to one',()=> {
  assert.deepEqual(outlineStroke(stroke),outlineStroke(stroke,{pointFactors:[1,1,1]}));
  const a=outlineStroke(stroke,{baseWidth:10,pointFactors:[1,2,3]}).samples;
  assert.equal(a[0].width,10);assert.equal(a.at(-1).width,30);assert.equal(a[100].width,20);
  assert.ok(Math.abs(a[50].width-15)<1e-9);
  for(let i=1;i<a.length;i++) assert.ok(Math.abs(a[i].width-a[i-1].width)<0.2);
  const b=outlineStroke(stroke,{baseWidth:10,preset:'Taper',pointFactors:[2,2,2]}).samples;
  assert.ok(Math.abs(b[100].width-20)<1e-9);
});
for(const cap of ['round','flat']) for(const [name,ps] of Object.entries({horizontal:[{x:0,y:0},{x:100,y:0}],diagonal:[{x:0,y:0},{x:100,y:100}],curved:shaky})) check(`${cap} caps ${name}`,()=> {
  const fit=fitStroke(ps),{samples,outline}=outlineStroke(fit,{cap,baseWidth:10});finite(outline);assert.deepEqual(outline[0],outline.at(-1));
  for(const end of [false,true]) {
    const p=end?samples.at(-1):samples[0],q=end?samples.at(-2):samples[1];
    const d=Math.hypot(p.x-q.x,p.y-q.y),ux=(p.x-q.x)/d,uy=(p.y-q.y)/d;
    // Examine the endpoint cap itself, independent of other curved portions.
    const n=samples.length,capPoints=end?outline.slice(n-1,n+(cap==='round'?16:1)):cap==='round'?[outline[0],...outline.slice(-17)]:[outline[0],outline.at(-2)];
    const projections=capPoints.map(v=>(v.x-p.x)*ux+(v.y-p.y)*uy);
    assert.ok(Math.abs(Math.max(...projections)-(cap==='round'?5:0))<1e-8);
  }
});
for(const [name,ps] of Object.entries(odd)) check(`odd outline ${name}`,()=> {
  for(const preset of presets) for(const cap of ['round','flat']) {
    const fit=fitStroke(ps),out=outlineStroke(fit,{baseWidth:0,preset,cap,pointFactors:fit.points.map(()=>0)});
    finite(out);assert.ok(out.samples.every(p=>p.width>=1));
    if(ps.length) {assert.ok(out.outline.length>=4);assert.deepEqual(out.outline[0],out.outline.at(-1));}
  }
});

import {phoneStroke} from './strokes.mjs';
check('phone Brush speed survives fitting',()=>{
  const ps=phoneStroke(Array.from({length:101},(_,i)=>({x:i<=50?30+i*0.7:65+(i-50)*6,y:150})));
  const fit=fitStroke(ps);
  const samples=outlineStroke(fit,{preset:'Brush',baseWidth:20}).samples;
  const mean=xs=>xs.reduce((a,p)=>a+p.width,0)/xs.length;
  assert.ok(mean(samples.filter(p=>p.x>40 && p.x<55))>mean(samples.filter(p=>p.x>180 && p.x<300)));
});
for(const preset of presets) check('factor formula '+preset,()=>{
  const one=outlineStroke(stroke,{baseWidth:100,preset,pointFactors:[1,1,1]}).samples;
  const scaled=outlineStroke(stroke,{baseWidth:100,preset,pointFactors:[0,2,0]}).samples;
  for(let i=0;i<scaled.length;i++) {
    const t=scaled[i].x/100,u=t<=0.5?t*2:(1-t)*2;
    const factor=2*u*u*(3-2*u);
    // At preset zeros the clamp is applied after multiplying.
    let shape=preset==='Taper'?Math.sin(Math.PI*t):preset==='Taper start'?t*t*(3-2*t):preset==='Taper end'?(1-t)**2*(1+2*t):one[i].width/100;
    assert.ok(Math.abs(scaled[i].width-Math.max(1,100*shape*factor))<1e-8);
  }
});
