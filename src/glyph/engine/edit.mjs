import {isFillable} from './fill.mjs';
import {buildSnapTargets,snapPoint,snapStroke} from './snapping.mjs';
import {distance,evaluate,sampleSegment,line} from './geometry.mjs';
import {outlineStroke} from './brush.mjs';
const copy=x=>structuredClone(x);
const mix=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
export function knots(s){return s.knots??(s.segments.length?[s.segments[0].start,...s.segments.slice(0,s.closed?-1:undefined).map(e=>e.end)].map(p=>({...p,widthFactor:1})):s.points.map(p=>({...p,widthFactor:1})));}
function prepare(s){s.knots=copy(knots(s));return s;}
function sync(s){s.segments.forEach((e,i)=>{e.start={...s.knots[i]};e.end={...s.knots[(i+1)%s.knots.length]};});}
export function canRemovePoint(s,index){
  const ns=knots(s);
  if(!Number.isInteger(index)||!ns[index])return false;
  if(!s.closed)return ns.length>1;
  const distinct=[];
  for(let i=0;i<ns.length;i++)if(i!==index&&!distinct.some(p=>distance(p,ns[i])<=.001))distinct.push(ns[i]);
  return distinct.length>=3;
}
export function editStroke(stroke,action,args={}){
  if(action==='fill')return isFillable(stroke)?{...copy(stroke),fill:stroke.fill!==true}:copy(stroke);
  const s=prepare(copy(stroke)),ns=s.knots,i=args.index;
  const finite=(...vs)=>{if(vs.some(v=>!Number.isFinite(v)))throw new TypeError('Edit values must be finite');};
  if(action==='point'){
    if(!ns[i])return copy(stroke);finite(args.x,args.y);const dx=args.x-ns[i].x,dy=args.y-ns[i].y;
    if(dx===0&&dy===0)return copy(stroke);
    s.segments.forEach((e,j)=>{if(e.type==='cubic'){if(j===i){e.c1.x+=dx;e.c1.y+=dy;}if((j+1)%ns.length===i){e.c2.x+=dx;e.c2.y+=dy;}}});
    Object.assign(ns[i],{x:args.x,y:args.y});sync(s);
  }else if(action==='handle'){
    const e=s.segments[i];if(!e||e.type!=='cubic'||!['c1','c2'].includes(args.handle))return copy(stroke);
    finite(args.x,args.y);if(e[args.handle].x===args.x&&e[args.handle].y===args.y)return copy(stroke);e[args.handle]={x:args.x,y:args.y};
  }else if(action==='segment'){
    const e=s.segments[i];if(!e)return copy(stroke);if((e.type==='cubic')===args.curved)return copy(stroke);
    s.segments[i]=args.curved?{type:'cubic',start:copy(e.start),end:copy(e.end),c1:mix(e.start,e.end,1/3),c2:mix(e.start,e.end,2/3)}:line(e.start,e.end);
  }else if(action==='add'){
    const e=s.segments[i];if(!e)return copy(stroke);finite(args.t);const t=Math.max(.000001,Math.min(.999999,args.t)),p=evaluate(e,t),a=ns[i],b=ns[(i+1)%ns.length];
    if(distance(p,a)<=.001||distance(p,b)<=.001)return copy(stroke);
    p.widthFactor=(a.widthFactor??1)+((b.widthFactor??1)-(a.widthFactor??1))*t*t*(3-2*t);
    if(e.type==='line')s.segments.splice(i,1,line(e.start,p),line(p,e.end));
    else {const ab=mix(e.start,e.c1,t),bc=mix(e.c1,e.c2,t),cd=mix(e.c2,e.end,t),abc=mix(ab,bc,t),bcd=mix(bc,cd,t);
      s.segments.splice(i,1,{type:'cubic',start:e.start,c1:ab,c2:abc,end:p},{type:'cubic',start:p,c1:bcd,c2:cd,end:e.end});}
    ns.splice(i+1,0,p);sync(s);
  }else if(action==='remove'){
    if(!canRemovePoint(s,i))return copy(stroke);
    if(!s.closed&&i===0)s.segments.shift();
    else if(!s.closed&&i===ns.length-1)s.segments.pop();
    else {const prev=(i-1+s.segments.length)%s.segments.length,a=s.segments[prev],b=s.segments[i];
      s.segments[prev]=a.type==='cubic'||b.type==='cubic'?{type:'cubic',start:a.start,end:b.end,c1:copy(a.c1??mix(a.start,a.end,1/3)),c2:copy(b.c2??mix(b.start,b.end,2/3))}:line(a.start,b.end);
      s.segments.splice(i,1);}
    ns.splice(i,1);sync(s);
  }else if(action==='brush-width'){
    finite(args.value);const value=Math.max(1,Math.min(64,args.value));
    if(value===stroke.width?.baseWidth)return copy(stroke);
    // Brush edits do not materialize knots or change any geometry.
    const result=copy(stroke);result.width={...result.width,baseWidth:value};return result;
  }else if(action==='width'){
    if(!ns[i])return copy(stroke);finite(args.factor);if(args.factor<0)throw new RangeError('Width factor must be nonnegative');ns[i].widthFactor=args.factor;
  }else if(action==='transform'){
    const {dx=0,dy=0,scale=1,angle=0}=args;finite(dx,dy,scale,angle);if(scale<=0)throw new RangeError('Scale must be positive');
    const center=args.center??{x:ns.reduce((n,p)=>n+p.x,0)/ns.length,y:ns.reduce((n,p)=>n+p.y,0)/ns.length};finite(center.x,center.y);
    const c=Math.cos(angle),sn=Math.sin(angle),apply=p=>{const x=p.x-center.x,y=p.y-center.y;p.x=center.x+scale*(x*c-y*sn)+dx;p.y=center.y+scale*(x*sn+y*c)+dy;};
    ns.forEach(apply);s.segments.forEach(e=>{if(e.type==='cubic'){apply(e.c1);apply(e.c2);}});sync(s);
  }else throw new RangeError('Unknown edit');
  return s;
}
export function nearestSegment(s,p){let best=null;s.segments.forEach((e,index)=>{const samples=sampleSegment(e,1);samples.forEach((q,j)=>{const d=distance(p,q);if(!best||d<best.distance)best={index,t:j/(samples.length-1),distance:d};});});return best;}
export class Editor {
  constructor(input){this.input=input;this.clear();}
  get model(){return this.input.model;}
  clear(){this.input.clearSnap();this.selection={stroke:null,point:null,segment:null,t:null};this.drag=null;}
  get stroke(){return this.model.glyph.strokes[this.selection.stroke];}
  apply(action,args={}){if(action==='fill'&&!isFillable(this.stroke))return false;this.finish();if(!this.stroke)return false;const index=this.selection.stroke;
    if(action==='duplicate'){this.model.change(g=>g.strokes.push(copy(g.strokes[index])));this.selection.stroke=this.model.glyph.strokes.length-1;}
    else {this.model.change(g=>g.strokes[index]=editStroke(g.strokes[index],action,args));if(action==='add'){this.selection.point=args.index+1;this.selection.segment=null;}if(action==='remove'){this.selection.point=null;this.selection.segment=null;}}
    this.input.changed();this.input.paint();return true;
  }
  handles(){if(!this.stroke)return [];const ns=knots(this.stroke),out=[];
    this.stroke.segments.forEach((e,i)=>{if(e.type==='cubic'){out.push({kind:'handle',index:i,handle:'c1',point:e.c1,anchor:ns[i]});out.push({kind:'handle',index:i,handle:'c2',point:e.c2,anchor:ns[(i+1)%ns.length]});}});
    ns.forEach((p,i)=>out.push({kind:'point',index:i,point:p}));return out;
  }
  down(p,size){const q=this.input.map(p,size),r=22*512/size/this.input.view.scale;
    const hits=this.handles().filter(h=>Math.abs(h.point.x-q.x)<=r&&Math.abs(h.point.y-q.y)<=r).sort((a,b)=>distance(q,a.point)-distance(q,b.point));
    const body=!hits.length&&this.stroke&&outlineStroke(this.stroke,this.stroke.width).samples.some(v=>distance(q,v)<=10*512/size/this.input.view.scale+v.width/2);
    this.drag={start:p,q,hit:hits[0],body,before:copy(this.model.glyph),moved:false,hold:{},targets:buildSnapTargets(this.model.glyph.strokes,[this.stroke?.id??this.selection.stroke])};
    if(hits[0]?.kind==='point'){this.selection.point=hits[0].index;this.selection.segment=null;}
  }
  move(p,size){const d=this.drag;if(!d||(!d.hit&&!d.body))return;
    const delta=Math.hypot(p.x-d.start.x,p.y-d.start.y);
    if(!d.moved&&(d.hit?delta===0:delta<=3))return;d.moved=true;
    const q=this.input.map(p,size),h=d.hit,zoom=this.input.view.scale*size/512;
    this.model.glyph=copy(d.before);
    let result;
    if(d.body){
      const raw=copy(this.stroke),dx=q.x-d.q.x,dy=q.y-d.q.y;
      const move=p=>({...p,x:p.x+dx,y:p.y+dy});
      for(const key of ['points','knots','source'])if(raw[key])raw[key]=raw[key].map(move);
      raw.segments?.forEach(e=>{for(const key of ['start','end','c1','c2'])if(e[key])e[key]=move(e[key]);});
      const snapped=this.input.snap?snapStroke(raw,d.targets,zoom,d.hold):{stroke:raw,shift:{x:0,y:0},state:{}};d.hold=snapped.state;this.input.activeSnap=snapped.state;result=snapped.stroke;
      // Only the resolved translation can be a no-op; raw touch-down may still hold a snap.
      if(dx+snapped.shift.x===0&&dy+snapped.shift.y===0)return;
      // Source samples follow the same uniform translation as the editable curve.
      if(raw.source)result.source=raw.source.map(p=>({...p,x:p.x+snapped.shift.x,y:p.y+snapped.shift.y}));
    }else {
      let raw={x:h.point.x+q.x-d.q.x,y:h.point.y+q.y-d.q.y};
      if(this.input.snap){const snapped=snapPoint(raw,d.targets,zoom,d.hold);raw=snapped.point;d.hold=snapped.state;this.input.activeSnap=snapped.state;}
      if(raw.x===h.point.x&&raw.y===h.point.y)return;
      result=editStroke(this.stroke,h.kind,{index:h.index,handle:h.handle,...raw});
      const ns=knots(this.stroke),last=ns.length-1;
      if(h.kind==='point'&&last>0&&(h.index===0||h.index===last)&&distance(ns[0],ns[last])<=.001)
        result=editStroke(result,'point',{index:h.index===0?last:0,...raw});
    }
    this.model.glyph.strokes[this.selection.stroke]=result;
  }
  cancel(){this.input.clearSnap();if(this.drag){this.model.glyph=this.drag.before;this.drag=null;}}
  finish(){this.input.clearSnap();const d=this.drag;if(!d)return;
    this.drag=null;
    // Retire the old finger: later motion, release or capture loss is inert.
    this.input.pointers.clear();this.input.gesture=false;
    if(d.moved){const result=copy(this.model.glyph);this.model.glyph=d.before;this.model.change(g=>Object.assign(g,result));this.input.changed();}
  }
  up(p,size,cancel){const d=this.drag;if(!d)return;
    if(cancel){this.cancel();return;}
    this.move(p,size);
    if(d.moved){const result=copy(this.model.glyph);this.model.glyph=d.before;this.model.change(g=>Object.assign(g,result));}
    else if(!d.hit&&Math.hypot(p.x-d.start.x,p.y-d.start.y)<3){const q=this.input.map(p,size),radius=10*512/size/this.input.view.scale;
      let hit=null;for(let i=this.model.glyph.strokes.length-1;i>=0;i--){const s=this.model.glyph.strokes[i];if(outlineStroke(s,s.width).samples.some(v=>distance(q,v)<=radius+v.width/2)){hit=i;break;}}
      if(hit===null)this.clear();else if(hit!==this.selection.stroke)this.selection={stroke:hit,point:null,segment:null,t:null};
      else {const n=nearestSegment(this.stroke,q);if(n)this.selection={stroke:hit,point:null,segment:n.index,t:n.t};}
    }this.drag=null;
  }
  snapshot(){const state=this.model.snapshot();if(this.drag)state.glyph=copy(this.drag.before);return state;}
}
