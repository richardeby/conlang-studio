import {line} from './geometry.mjs';

const p=(x,y)=>({x:x===0?0:x,y:y===0?0:y});
function box(x1,y1,x2,y2) {
  for(const [name,value] of Object.entries({x1,y1,x2,y2}))
    if(typeof value!=='number' || !Number.isFinite(value))
      throw new TypeError(`Shape coordinates: ${name} must be a finite number`);
  return {left:Math.min(x1,x2),right:Math.max(x1,x2),top:Math.min(y1,y2),bottom:Math.max(y1,y2)};
}
// Call with the final box, after Keep even adjustment.
export function isShapeSizeValid(x1,y1,x2,y2) {
  const b=box(x1,y1,x2,y2);
  return b.right-b.left>=4-1e-9 && b.bottom-b.top>=4-1e-9;
}
function build(kind,x1,y1,x2,y2,keepEven=false) {
  box(x1,y1,x2,y2);
  if(typeof keepEven!=='boolean')throw new TypeError('keepEven must be a boolean');
  const dx=x2-x1,dy=y2-y1;
  if(!Number.isFinite(dx) || !Number.isFinite(dy))
    throw new TypeError('Shape coordinates overflow');
  if(keepEven) {
    const w=Math.max(Math.abs(dx),Math.abs(dy)),h=kind==='triangle'?0.866*w:w;
    x2=x1+(dx<0?-w:w);
    y2=y1+(dy<0?-h:h);
  }
  const {left:l,right:r,top:t,bottom:b}=box(x1,y1,x2,y2);
  if(!isShapeSizeValid(l,t,r,b))return null;
  const cx=l/2+r/2,cy=t/2+b/2,rx=r/2-l/2,ry=b/2-t/2;
  const points=kind==='circle'?[p(cx,t),p(r,cy),p(cx,b),p(l,cy),p(cx,t)]:
    kind==='triangle'?[p(cx,t),p(r,b),p(l,b),p(cx,t)]:
    [p(l,t),p(r,t),p(r,b),p(l,b),p(l,t)];
  let segments=points.slice(1).map((end,i)=>line(points[i],end));
  if(kind==='circle') {
    const hx=0.5522847498*rx,hy=0.5522847498*ry;
    const handles=[[p(cx+hx,t),p(r,cy-hy)],[p(r,cy+hy),p(cx+hx,b)],
      [p(cx-hx,b),p(l,cy+hy)],[p(l,cy-hy),p(cx-hx,t)]];
    segments=segments.map((s,i)=>({...s,type:'cubic',c1:handles[i][0],c2:handles[i][1]}));
  }
  return {points,source:points.map(q=>({...q})),segments,closed:true,
    corners:kind==='circle'?[]:points.slice(1,-1).map((_,i)=>i+1),
    width:{baseWidth:8,preset:'Even',cap:'round'}};
}
export const circle=(x1,y1,x2,y2,keepEven)=>build('circle',x1,y1,x2,y2,keepEven);
export const rectangle=(x1,y1,x2,y2,keepEven)=>build('rectangle',x1,y1,x2,y2,keepEven);
export const square=(x1,y1,x2,y2,keepEven)=>build('square',x1,y1,x2,y2,keepEven);
export const triangle=(x1,y1,x2,y2,keepEven)=>build('triangle',x1,y1,x2,y2,keepEven);
