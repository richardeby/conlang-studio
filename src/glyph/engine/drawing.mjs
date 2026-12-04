import {fitStroke,line,distance} from './geometry.mjs';
import {outlineStroke} from './brush.mjs';
import {buildSnapTargets,snapPoint,trueExtent} from './snapping.mjs';
import {Editor} from './edit.mjs';
const copy=value=>structuredClone(value);
export function rawStroke(points,width) {
  return {points:copy(points),source:copy(points),segments:points.slice(1).map((p,i)=>line(points[i],p)),closed:false,corners:[],width:copy(width)};
}
export function finishStroke(draft) {
  const {points,width,tool,smoothing}=draft;
  if(tool==='line') return rawStroke(points.length>1?[points[0],points.at(-1)]:points,width);
  return {...fitStroke(points,{smoothing}),width:copy(width)};
}
export class Drawing {
  constructor(state={}) {
    this.glyph=copy(state.glyph??{id:'current',colour:'#f1f1f5',strokes:[]});
    this.past=copy(state.past??[]);this.future=copy(state.future??[]);
    this.draft=copy(state.draft??null);
  }
  snapshot(){return copy({glyph:this.glyph,past:this.past,future:this.future,draft:this.draft});}
  change(fn){const next=copy(this.glyph);fn(next);if(JSON.stringify(next)===JSON.stringify(this.glyph))return false;
    this.past.push(copy(this.glyph));if(this.past.length>100)this.past.shift();this.future=[];this.glyph=next;return true;}
  commit(){if(!this.draft)return;const stroke=finishStroke(this.draft);this.draft=null;if(stroke.points.length)this.change(g=>g.strokes.push(stroke));}
  undo(){if(!this.past.length)return false;this.future.push(this.glyph);this.glyph=this.past.pop();return true;}
  redo(){if(!this.future.length)return false;this.past.push(this.glyph);this.glyph=this.future.pop();return true;}
  erase(point,radius){
    for(let i=this.glyph.strokes.length-1;i>=0;i--){
      const s=this.glyph.strokes[i];
      if(outlineStroke(s,s.width).samples.some(p=>distance(point,p)<=p.width/2+radius))return this.change(g=>g.strokes.splice(i,1));
    }return false;
  }
}
// Pointer positions are CSS pixels relative to the canvas; view is in glyph units.
export class TouchDrawing {
  constructor(model,{changed=()=>{},paint=()=>{}}={}){
    this.model=model;this.changed=changed;this.paint=paint;this.pointers=new Map();this.gesture=false;
    this.view={x:0,y:0,scale:1};this.tool='draw';this.smoothing='Normal';this.width={baseWidth:8,preset:'Even',cap:'round'};
    this.shape='circle';this.keepEven=false;this.shapeDrag=null;this.shapePreview=null;
    this.snap=true;this.activeSnap={};this.editor=new Editor(this);
  }
  cancelShape(){this.shapeDrag=null;this.shapePreview=null;this.clearSnap();}
  previewShape(p,size){const d=this.shapeDrag,raw=this.map(p,size);
    if(!d.moved&&raw.x===d.start.x&&raw.y===d.start.y){this.shapePreview=null;this.clearSnap();return;}
    d.moved=true;
    const e=this.snapped(p,size);
    this.shapePreview=this.shapeFactory[d.shape](d.start.x,d.start.y,e.x,e.y,d.keepEven);
    if(this.shapePreview)this.shapePreview.width=copy(d.width);
    // Keep raw-corner hysteresis separate from guides on the final even box.
    this.activeSnap={};
    if(this.snap&&this.shapePreview){
      const b=trueExtent(this.shapePreview);
      const corner={x:e.x<d.start.x?b.minX:b.maxX,y:e.y<d.start.y?b.minY:b.maxY};
      for(const axis of ['x','y']){
        const target=this.targets.find(t=>Object.hasOwn(t,axis)&&Math.abs(t[axis]-corner[axis])<=0.001);
        if(target)this.activeSnap[axis]={target:target[axis]};
      }
    }
  }
  map(p,size){return {x:(p.x*512/size-this.view.x)/this.view.scale,y:(p.y*512/size-this.view.y)/this.view.scale,time:p.time};}
  clearSnap(){this.activeSnap={};this.hold={};if(this.editor?.drag)this.editor.drag.hold={};}
  setSnap(value){this.snap=value;this.clearSnap();this.paint();}
  snapped(p,size){if(!this.snap)return this.map(p,size);const result=snapPoint(this.map(p,size),this.targets,this.view.scale*size/512,this.hold);this.hold=result.state;this.activeSnap=result.state;return result.point;}
  pair(size){const [a,b]=[...this.pointers.values()].slice(0,2);return {x:(a.x+b.x)*256/size,y:(a.y+b.y)*256/size,d:Math.hypot(a.x-b.x,a.y-b.y)};}
  down(id,p,size){
    if(this.shapeDrag)return;
    if(this.tool==='shapes'){
      this.clearSnap();this.pointers.set(id,p);
      this.targets=buildSnapTargets(this.model.glyph.strokes);
      this.shapeDrag={id,start:this.map(p,size),shape:this.shape,keepEven:this.keepEven,width:copy(this.width)};
      this.shapePreview=null;this.paint();return;
    }
    this.clearSnap();this.pointers.set(id,p);
    if(this.pointers.size>1){this.editor.cancel();this.hold=null;this.targets=null;this.gesture=true;this.model.draft=null;this.anchor=this.pair(size);this.startView={...this.view};this.changed();}
    else if(!this.gesture&&this.tool==='edit'){this.editor.down(p,size);}
    else if(!this.gesture){this.start=p;this.hold={};this.targets=this.tool==='line'?buildSnapTargets(this.model.glyph.strokes):null;const first=this.tool==='line'?this.snapped(p,size):this.map(p,size);this.hold={};this.model.draft=this.tool==='erase'?null:{points:[first],tool:this.tool,smoothing:this.smoothing,width:copy(this.width)};this.changed();}
    this.paint();
  }
  move(id,p,size){
    if(this.shapeDrag){if(id===this.shapeDrag.id){this.pointers.set(id,p);this.previewShape(p,size);this.paint();}return;}
    if(!this.pointers.has(id))return;this.pointers.set(id,p);
    if(this.gesture&&this.pointers.size>=2){const now=this.pair(size),a=this.anchor,v=this.startView;
      const scale=Math.max(0.25,Math.min(8,v.scale*(a.d?now.d/a.d:1)));
      this.view={scale,x:now.x-(a.x-v.x)*scale/v.scale,y:now.y-(a.y-v.y)*scale/v.scale};
    }else if(!this.gesture&&this.tool==='edit'){this.editor.move(p,size);}
    else if(!this.gesture&&this.model.draft){this.model.draft.points.push(this.tool==='line'?this.snapped(p,size):this.map(p,size));this.changed();}
    this.paint();
  }
  up(id,p,size,cancel=false){
    if(this.shapeDrag){
      if(id!==this.shapeDrag.id)return;
      if(!cancel){this.previewShape(p,size);if(this.shapePreview){const stroke=copy(this.shapePreview);this.model.change(g=>g.strokes.push(stroke));this.changed();}}
      this.cancelShape();this.pointers.delete(id);this.clearSnap();this.paint();return;
    }
    if(!this.pointers.has(id))return;
    if(!this.gesture){
      if(this.tool==='edit')this.editor.up(p,size,cancel);
      else if(this.model.draft){if(cancel)this.model.draft=null;else {this.move(id,p,size);this.model.commit();}}
      else if(!cancel&&this.tool==='erase'&&Math.hypot(p.x-this.start.x,p.y-this.start.y)<12)this.model.erase(this.map(p,size),8*512/size/this.view.scale);
      this.changed();
    }
    this.clearSnap();this.pointers.delete(id);
    if(!this.pointers.size){this.gesture=false;this.hold=null;this.targets=null;}
    else if(this.gesture&&this.pointers.size>=2){this.anchor=this.pair(size);this.startView={...this.view};}
    this.paint();
  }
}
