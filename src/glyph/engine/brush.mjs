import {distance,sampleStroke,sampleSegment} from './geometry.mjs';
export const presets=Object.freeze(['Even','Taper','Taper start','Taper end','Brush']);
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const smooth=t=>t*t*(3-2*t);
function lengths(points) {
  const out=[0];
  for(let i=1;i<points.length;i++) out.push(out.at(-1)+distance(points[i-1],points[i]));
  return out;
}
function interpolate(values,positions,t) {
  if(values.length===1) return values[0];
  let i=1;
  while(i<positions.length-1 && positions[i]<t) i++;
  const span=positions[i]-positions[i-1];
  const u=span?smooth(clamp((t-positions[i-1])/span,0,1)):1;
  return values[i-1]+(values[i]-values[i-1])*u;
}
export function outlineStroke(stroke,{baseWidth=8,preset='Even',cap='round',pointFactors}={}) {
  if(!Number.isFinite(baseWidth)||baseWidth<0) throw new RangeError('Base width must be finite and nonnegative');
  if(!presets.includes(preset)) throw new RangeError('Unknown width preset');
  if(!['round','flat'].includes(cap)) throw new RangeError('Unknown cap');
  const controls=stroke.points, centers=sampleStroke(stroke);
  if(!centers.length) return {outline:[],samples:[],closed:true};
  const factors=[...(pointFactors??controls.map(p=>p.widthFactor??1))];
  if(factors.length!==controls.length || factors.some(v=>!Number.isFinite(v)||v<0)) throw new RangeError('Point factors must match points and be finite and nonnegative');
  // Closed geometry includes the last-to-first edge; width knots must too.
  const pl=lengths(stroke.closed?[...controls,controls[0]]:controls);
  const total=pl.at(-1), positions=pl.map(x=>total?x/total:0);
  const speeds=controls.map((p,i)=> {
    if(!i) return 0;
    const dt=Math.max(1,(p.time??i)-(controls[i-1].time??i-1));
    return distance(p,controls[i-1])/dt;
  });
  if(speeds.length>1) speeds[0]=speeds[1];
  if(stroke.closed) {factors.push(factors[0]);speeds.push(speeds[0]);}
  const maxSpeed=Math.max(1,...speeds);
  const cl=lengths(centers), ct=cl.at(-1);
  const knotLengths=[0];
  if(stroke.knots)for(const segment of stroke.segments)knotLengths.push(knotLengths.at(-1)+lengths(sampleSegment(segment)).at(-1));
  const knotPositions=knotLengths.map(v=>ct?v/ct:0);
  const knotFactors=stroke.knots?.map(p=>p.widthFactor??1);
  if(knotFactors?.some(v=>!Number.isFinite(v)||v<0))throw new RangeError('Point width must be finite and nonnegative');
  if(stroke.closed&&knotFactors)knotFactors.push(knotFactors[0]);
  const samples=centers.map((p,i)=> {
    const t=ct?cl[i]/ct:0.5;
    let shape=1;
    if(preset==='Taper') shape=Math.sin(Math.PI*t);
    if(preset==='Taper start') shape=smooth(t);
    if(preset==='Taper end') shape=smooth(1-t);
    if(preset==='Brush') shape=1-0.75*clamp(interpolate(speeds,positions,t)/maxSpeed,0,1);
    return {...p,width:Math.max(1,baseWidth*shape*interpolate(factors,positions,t)*(knotFactors?interpolate(knotFactors,knotPositions,t):1))};
  });
  const outline=[];
  if(samples.length===1) {
    const p=samples[0],r=p.width/2;
    if(cap==='flat') outline.push({x:p.x-r,y:p.y-r},{x:p.x+r,y:p.y-r},{x:p.x+r,y:p.y+r},{x:p.x-r,y:p.y+r});
    else for(let i=0;i<32;i++) outline.push({x:p.x+r*Math.cos(i*Math.PI/16),y:p.y+r*Math.sin(i*Math.PI/16)});
  } else {
    const tangents=samples.map((p,i)=> {
      const a=samples[Math.max(0,i-1)],b=samples[Math.min(samples.length-1,i+1)];
      return Math.atan2(b.y-a.y,b.x-a.x);
    });
    const side=(p,i,sign)=>({x:p.x-sign*Math.sin(tangents[i])*p.width/2,y:p.y+sign*Math.cos(tangents[i])*p.width/2});
    samples.forEach((p,i)=>outline.push(side(p,i,1)));
    const arc=(p,angle)=> {for(let j=1;j<16;j++) {const a=angle-j*Math.PI/16;outline.push({x:p.x+Math.cos(a)*p.width/2,y:p.y+Math.sin(a)*p.width/2});}};
    if(cap==='round'&&!stroke.closed) arc(samples.at(-1),tangents.at(-1)+Math.PI/2);
    for(let i=samples.length-1;i>=0;i--) outline.push(side(samples[i],i,-1));
    if(cap==='round'&&!stroke.closed) arc(samples[0],tangents[0]-Math.PI/2);
  }
  outline.push({...outline[0]});
  return {outline,samples,closed:true};
}
