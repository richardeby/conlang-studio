// Geometry is expressed in 512-unit glyph space. Outside points are retained.
export const tolerances = Object.freeze({Loose: 1, Normal: 3, Tight: 6});
export const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const mix = (a,b,t) => ({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
function point(p) {
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new TypeError('Point coordinates must be finite');
  return {...p};
}
export function line(start,end) {
  return {type:'line',start:point(start),end:point(end)};
}
export function evaluate(s,t) {
  if (s.type==='line') return mix(s.start,s.end,t);
  const a=mix(s.start,s.c1,t), b=mix(s.c1,s.c2,t), c=mix(s.c2,s.end,t);
  return mix(mix(a,b,t),mix(b,c,t),t);
}
export function sampleSegment(s,spacing=0.5) {
  if (!(spacing>0) || !Number.isFinite(spacing)) throw new RangeError('Spacing must be positive and finite');
  // Control polygon length bounds the speed under uniform parameter sampling.
  const bound=s.type==='line'?distance(s.start,s.end):3*Math.max(distance(s.start,s.c1),distance(s.c1,s.c2),distance(s.c2,s.end));
  const n=Math.max(1,Math.ceil(bound/spacing));
  return Array.from({length:n+1},(_,i)=>evaluate(s,i/n));
}
export function segmentDistance(p,a,b) {
  const dx=b.x-a.x,dy=b.y-a.y, d=dx*dx+dy*dy;
  return distance(p,mix(a,b,d===0?0:Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/d))));
}
export function polylineDistance(p,points) {
  if(points.length===1) return distance(p,points[0]);
  let best=Infinity;
  for(let i=1;i<points.length;i++) best=Math.min(best,segmentDistance(p,points[i-1],points[i]));
  return best;
}
function unit(a,b) {
  const d=distance(a,b);
  return d?{x:(b.x-a.x)/d,y:(b.y-a.y)/d}:{x:1,y:0};
}

// Uniform arc-length samples make tangent and corner windows independent of
// event frequency. Original points (and their timing/width metadata) stay intact.
function resample(ps, step=2) {
  const out=[ps[0]];
  let carry=step;
  for(let i=1;i<ps.length;i++) {
    let a=ps[i-1], d=distance(a,ps[i]);
    while(d>=carry && d>0) {
      a=mix(a,ps[i],carry/d);out.push(a);d=distance(a,ps[i]);carry=step;
    }
    carry-=d;
  }
  if(distance(out.at(-1),ps.at(-1))>1e-8) out.push(ps.at(-1));
  return out;
}
function cubicFit(ps,u,v) {
  const start=ps[0],end=ps.at(-1),lens=[0];
  for(let i=1;i<ps.length;i++) lens.push(lens.at(-1)+distance(ps[i-1],ps[i]));
  let aa=0,ab=0,bb=0,ar=0,br=0;
  for(let i=0;i<ps.length;i++) {
    const t=lens[i]/lens.at(-1),q=1-t,b1=3*q*q*t,b2=3*q*t*t;
    const base={x:start.x*(q*q*q+b1)+end.x*(b2+t*t*t),y:start.y*(q*q*q+b1)+end.y*(b2+t*t*t)};
    const ax=u.x*b1,ay=u.y*b1,bx=-v.x*b2,by=-v.y*b2;
    const rx=ps[i].x-base.x,ry=ps[i].y-base.y;
    aa+=ax*ax+ay*ay;ab+=ax*bx+ay*by;bb+=bx*bx+by*by;
    ar+=ax*rx+ay*ry;br+=bx*rx+by*ry;
  }
  const det=aa*bb-ab*ab, fallback=lens.at(-1)/3;
  let h=det>1e-12?(ar*bb-br*ab)/det:fallback;
  let k=det>1e-12?(br*aa-ar*ab)/det:fallback;
  if(!(h>0)||h>lens.at(-1)) h=fallback;
  if(!(k>0)||k>lens.at(-1)) k=fallback;
  return {type:'cubic',start,end,c1:{x:start.x+u.x*h,y:start.y+u.y*h},c2:{x:end.x-v.x*k,y:end.y-v.y*k}};
}
function acceptable(segment,ps,tol) {
  const samples=sampleSegment(segment,0.25);
  return ps.every(p=>polylineDistance(p,samples)<=tol) &&
    samples.every(p=>polylineDistance(p,ps)<=tol);
}
export function fitStroke(input,{smoothing='Normal'}={}) {
  const tolerance=tolerances[smoothing];
  if(tolerance===undefined) throw new RangeError('Unknown smoothing setting');
  const source=input.map(point), points=[];
  for(const p of source) if(!points.length || distance(p,points.at(-1))>1e-10) points.push(p);
  if(points.length<2) return {segments:[],points,source,closed:false,corners:[]};
  let length=0;
  for(let i=1;i<points.length;i++) length+=distance(points[i-1],points[i]);
  const closed=points.length>3 && distance(points[0],points.at(-1))<=Math.max(12,0.05*length)+1e-10;
  if(closed && distance(points[0],points.at(-1))<1e-8) points.pop();
  const path=closed?[...points,points[0]]:points;
  const uniform=resample(path);
  const center=source.reduce((a,p)=>({x:a.x+p.x/source.length,y:a.y+p.y/source.length}),{x:0,y:0});
  const radius=source.reduce((r,p)=>r+distance(p,center)/source.length,0);
  // A fixed tangent window can span much of a small circle and mistake its
  // continuous curvature for a corner. Check the intervening polyline too:
  // vertices on a common radius alone would incorrectly classify polygons.
  const circular=closed && radius>0 && resample(path,Math.min(0.5,radius/10))
    .every(p=>Math.abs(distance(p,center)-radius)<=radius*0.02);
  // Smooth the resampled path before measuring turns. The arms and minimum
  // corner separation both use 2 * tolerance in glyph-space arc length.
  const n=uniform.length, smooth=uniform.map((p,i)=>{
    if(!closed && (i===0||i===n-1)) return p;
    let x=0,y=0;
    for(let j=-1;j<=1;j++) {const q=uniform[closed?(i+j+n-1)%(n-1):Math.max(0,Math.min(n-1,i+j))];x+=q.x/3;y+=q.y/3;}
    return {x,y};
  });
  // Orthogonal least-squares arm fits smooth capture noise without treating
  // an exactly straight arm differently from a nearly straight one.
  function regression(ps) {
    const mean=ps.reduce((a,p)=>({x:a.x+p.x/ps.length,y:a.y+p.y/ps.length}),{x:0,y:0});
    let xx=0,xy=0,yy=0;
    for(const p of ps) {const x=p.x-mean.x,y=p.y-mean.y;xx+=x*x;xy+=x*y;yy+=y*y;}
    const angle=0.5*Math.atan2(2*xy,xx-yy);
    let direction={x:Math.cos(angle),y:Math.sin(angle)};
    const forward=unit(ps[0],ps.at(-1));
    if(direction.x*forward.x+direction.y*forward.y<0) direction={x:-direction.x,y:-direction.y};
    const error=ps.reduce((sum,p)=>sum+((p.x-mean.x)*direction.y-(p.y-mean.y)*direction.x)**2,0);
    return {mean,direction,error,residual:Math.sqrt(error/ps.length)};
  }
  const step=0.5, rawSamples=resample(path,step), baseArm=2*tolerance;
  const residuals=[0,0];
  const noiseSamples=points;
  // Five-event line fits estimate noise without mistaking a clear hinge for
  // capture jitter. Use the median residual-vector norm, as for the arm switch.
  for(let i=1;i<noiseSamples.length-1;i++) {
    const before=regression(noiseSamples.slice(Math.max(0,i-2),i+1));
    const after=regression(noiseSamples.slice(i,Math.min(noiseSamples.length,i+3)));
    if(before.direction.x*after.direction.x+before.direction.y*after.direction.y<=Math.SQRT1_2) continue;
    const local=regression(noiseSamples.slice(Math.max(0,i-2),Math.min(noiseSamples.length,i+3)));
    residuals.push(Math.sqrt(local.error));
  }
  residuals.sort((a,b)=>a-b);
  const arm=baseArm*((residuals[Math.floor(residuals.length/2)]??0)>0.5?2:1);
  const span=Math.ceil(arm/step), candidates=[];
  const noise=residuals[Math.floor(residuals.length/2)]??0;
  // A measured angle has uncertainty from capture noise and the fixed arc
  // sampling grid. Include that uncertainty at the inclusive 45-degree
  // boundary, consistently in candidate detection and recursive splitting.
  const angularUncertainty=Math.atan2(2*noise,arm)+(step/arm)**2;
  const cornerDot=Math.cos(Math.PI/4-angularUncertainty);
  // Local hinged regression denoises at the same arm scale. A second line
  // must explain a quarter of the measured noise energy before it is used.
  // A larger penalty flattened real shallow hinges and introduced projection
  // breaks on short noisy legs. Use the same penalty for every stroke.
  const denoised=circular?rawSamples:rawSamples.map((p,i)=>{
    const lo=Math.max(0,i-span), hi=Math.min(rawSamples.length,i+span+1);
    const window=rawSamples.slice(lo,hi);
    let model=regression(window), cost=model.error;
    for(let j=2;j<window.length-2;j++) {
      const a=regression(window.slice(0,j+1)), b=regression(window.slice(j));
      const error=a.error+b.error+0.25*noise*noise*window.length;
      if(error<cost) {cost=error;model=i-lo<=j?a:b;}
    }
    const t=(p.x-model.mean.x)*model.direction.x+(p.y-model.mean.y)*model.direction.y;
    return {x:model.mean.x+t*model.direction.x,y:model.mean.y+t*model.direction.y};
  });
  const samples=resample(denoised,step);
  for(let i=1;i<samples.length-1;i++) {
    const left=regression(samples.slice(Math.max(0,i-span),i+1));
    const right=regression(samples.slice(i,Math.min(samples.length,i+span+1)));
    const dot=left.direction.x*right.direction.x+left.direction.y*right.direction.y;
    if(!circular && dot<=cornerDot+1e-10) {
      const nearest=rawSamples.reduce((best,p,j)=>distance(p,samples[i])<distance(rawSamples[best],samples[i])?j:best,0);
      // Near an endpoint, require observed support beyond the noise uncertainty
      // on both sides. Small clean legs remain eligible as noise tends to zero.
      if(Math.min(nearest,rawSamples.length-1-nearest)*step<6*noise) continue;
      candidates.push({i,error:left.error+right.error});
    }
  }
  // The best hinged break splits the run; repeat on the remaining runs.
  // A fixed arm distance is used even at an endpoint: the regression uses
  // all observed samples in that window, without changing the window scale.
  const selected=[];
  function split(first,last) {
    const choices=[];
    for(const c of candidates) {
      if(c.i<=first || c.i>=last ||
        (first!==0 && (c.i-first)*step<baseArm-1e-8) ||
        (last!==samples.length-1 && (last-c.i)*step<baseArm-1e-8)) continue;
      const left=regression(samples.slice(Math.max(first,c.i-span),c.i+1));
      const right=regression(samples.slice(c.i,Math.min(last,c.i+span)+1));
      if(left.direction.x*right.direction.x+left.direction.y*right.direction.y<=cornerDot+1e-10)
        choices.push({i:c.i,error:left.error+right.error});
    }
    if(!choices.length) return;
    choices.sort((a,b)=>a.error-b.error || a.i-b.i);
    const best=choices[0].i;selected.push(best);
    split(first,best);split(best,last);
  }
  split(0,samples.length-1);
  // Locate the hinge at the fitted lines' intersection, bounded to the local
  // tolerance, then retain an original point and its timing/width metadata.
  const corners=[...new Set(selected.map(i=>{
    const a=regression(samples.slice(Math.max(0,i-span),i+1));
    const b=regression(samples.slice(i,Math.min(samples.length,i+span+1)));
    const cross=a.direction.x*b.direction.y-a.direction.y*b.direction.x;
    let hinge=samples[i];
    if(Math.abs(cross)>1e-8) {
      const t=((b.mean.x-a.mean.x)*b.direction.y-(b.mean.y-a.mean.y)*b.direction.x)/cross;
      const intersection={x:a.mean.x+t*a.direction.x,y:a.mean.y+t*a.direction.y};
      if(distance(intersection,hinge)<=baseArm/2) hinge=intersection;
    }
    return points.reduce((best,p,j)=>distance(p,hinge)<distance(points[best],hinge)?j:best,0);
  }))].filter(i=>i>0 && i<points.length-1).sort((a,b)=>a-b);
  const cuts=[0,...corners,path.length-1];
  function build(tol) {
    const segments=[];
    if(closed && !corners.length) {
      // A geometric circle is a four-cubic least-complex candidate, accepted
      // only when the whole drawn loop meets the same bidirectional bound.
      const start=Math.atan2(points[0].y-center.y,points[0].x-center.x);
      const area=path.slice(1).reduce((a,p,i)=>a+path[i].x*p.y-p.x*path[i].y,0);
      const direction=area>=0?1:-1, circle=[];
      for(let i=0;i<4;i++) {
        const a=start+direction*i*Math.PI/2,b=a+direction*Math.PI/2,h=direction*radius*4/3*Math.tan(Math.PI/8);
        const p={x:center.x+radius*Math.cos(a),y:center.y+radius*Math.sin(a)};
        const q={x:center.x+radius*Math.cos(b),y:center.y+radius*Math.sin(b)};
        circle.push({type:'cubic',start:p,end:q,c1:{x:p.x-h*Math.sin(a),y:p.y+h*Math.cos(a)},c2:{x:q.x+h*Math.sin(b),y:q.y-h*Math.cos(b)}});
      }
      for(let i=0;i<4;i++) circle[i].end=circle[(i+1)%4].start;
      const sampled=circle.flatMap(s=>sampleSegment(s,0.25));
      if(path.every(p=>polylineDistance(p,sampled)<=tol) && sampled.every(p=>polylineDistance(p,path)<=tol)) return circle;
    }
    function fit(ps,u,v,depth=0) {
      const straight=line(ps[0],ps.at(-1));
      if(!closed && acceptable(straight,ps,tol)) {segments.push(straight);return;}
      const c=cubicFit(ps,u,v);
      if(acceptable(c,ps,tol)) {segments.push(c);return;}
      if(ps.length===2 || depth>30) {
        // A tiny smooth cubic stays inside its edge's tolerance tube.
        const h=Math.min(distance(ps[0],ps[1])/3,tol/4);
        segments.push({...c,c1:{x:c.start.x+u.x*h,y:c.start.y+u.y*h},c2:{x:c.end.x-v.x*h,y:c.end.y-v.y*h}});
        return;
      }
      const mid=Math.floor(ps.length/2);
      const window=resample(ps), nearest=window.reduce((best,p,i)=>distance(p,ps[mid])<distance(window[best],ps[mid])?i:best,0);
      const tangent=unit(window[Math.max(0,nearest-4)],window[Math.min(window.length-1,nearest+4)]);
      fit(ps.slice(0,mid+1),u,tangent,depth+1);fit(ps.slice(mid),tangent,v,depth+1);
    }
    for(let i=1;i<cuts.length;i++) {
      const ps=path.slice(cuts[i-1],cuts[i]+1), rs=resample(ps);
      const u=closed && i===1?unit(smooth[Math.max(0,n-5)],smooth[Math.min(4,n-1)]):unit(rs[0],rs[Math.min(8,rs.length-1)]);
      const v=closed && i===cuts.length-1?unit(smooth[Math.max(0,n-5)],smooth[Math.min(4,n-1)]):unit(rs[Math.max(0,rs.length-9)],rs.at(-1));
      fit(ps,u,v);
    }
    return segments;
  }
  // A fit valid at a stricter tolerance remains a candidate at looser ones.
  // Keeping it when shorter guarantees monotonic complexity.
  let segments;
  for(const tol of [1,3,6]) {
    const candidate=build(tol);
    if(!segments || candidate.length<=segments.length) segments=candidate;
    if(tol===tolerance) break;
  }
  // Corner windows also change with tolerance. Compare the complete stricter
  // fit, not just fits using this setting's cuts: it remains within this bound.
  if(smoothing!=='Loose') {
    const stricter=fitStroke(source,{smoothing:smoothing==='Tight'?'Normal':'Loose'});
    if(stricter.segments.length<segments.length) return stricter;
  }
  return {segments,points,source,closed,corners};
}
export function sampleStroke(stroke,spacing=0.5) {
  if(!stroke.segments.length) return (stroke.knots??stroke.points).map(point);
  return stroke.segments.flatMap((s,i)=>sampleSegment(s,spacing).slice(i?1:0));
}
