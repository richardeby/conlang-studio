import {fillPath} from './fill.mjs';
import {outlineStroke} from './brush.mjs';
export const SIZE=512;
export const SAFE_INSET=SIZE*0.08;
export function glyphPaths(glyph) {
  const colour=glyph.colour??'#f1f1f5';
  if(typeof colour!=='string'||!/^#[0-9a-f]{6}$/i.test(colour)) throw new TypeError('Glyph colour must be #rrggbb');
  return {colour,paths:glyph.strokes.flatMap(stroke=> {
    const {outline,samples}=outlineStroke(stroke,stroke.width);
    const path=points=>points.length?'M'+points.map(p=>`${p.x},${p.y}`).join(' L')+' Z':'';
    // A closed ribbon's two banks must close independently. Joining the banks
    // at the start creates two abutting antialiased edges and a visible seam.
    // The reverse bank already has opposite winding, so nonzero keeps the hole
    // without changing the glyph fill rule or any sampled brush widths.
    const edge=stroke.closed&&samples.length>1
      ?path(outline.slice(0,samples.length))+' '+path(outline.slice(samples.length,-1))
      :path(outline);
    const fill=fillPath(stroke);
    return fill?[fill,edge]:[edge];
  })};
}
// One path generator and one canvas renderer serve both display and PNG.
export function renderGlyph(canvas,glyph,{view={x:0,y:0,scale:1},guides={}}={}) {
  const {colour,paths}=glyphPaths(glyph),ctx=canvas.getContext('2d');
  ctx.setTransform(1,0,0,1,0,0);
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.save();
  ctx.scale(canvas.width/SIZE,canvas.height/SIZE);
  if(view.x||view.y||view.scale!==1){ctx.translate(view.x,view.y);ctx.scale(view.scale,view.scale);}
  if(view.x||view.y||view.scale!==1){ctx.beginPath();ctx.rect(0,0,SIZE,SIZE);ctx.clip();}
  if(Object.values(guides).some(Boolean)){
    ctx.strokeStyle='#353542';ctx.lineWidth=1/view.scale;ctx.beginPath();
    if(guides.grid)for(let n=64;n<SIZE;n+=64){ctx.moveTo(n,0);ctx.lineTo(n,SIZE);ctx.moveTo(0,n);ctx.lineTo(SIZE,n);}
    if(guides.centre){ctx.moveTo(256,0);ctx.lineTo(256,512);ctx.moveTo(0,256);ctx.lineTo(512,256);}
    ctx.stroke();
    if(guides.safe){ctx.setLineDash([6/view.scale,6/view.scale]);ctx.strokeRect(SAFE_INSET,SAFE_INSET,SIZE-2*SAFE_INSET,SIZE-2*SAFE_INSET);ctx.setLineDash([]);}
  }
  ctx.fillStyle=colour;
  for(const path of paths) if(path) ctx.fill(new Path2D(path));
  ctx.restore();
}
export function exportPNG(glyph) {
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=SIZE;
  renderGlyph(canvas,glyph);
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('PNG encoding failed')),'image/png'));
}
export function exportSVG(glyph) {
  const {colour,paths}=glyphPaths(glyph);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" overflow="hidden"><g fill="${colour}">${paths.map(d=>`<path d="${d}"/>`).join('')}</g></svg>`;
}

// Display-only overlay: exports never call this function.
export function smartGuides(state,colour){
  const rgb=c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16));
  const a=rgb(colour),b=rgb('#e6007e');
  const accent=a.reduce((n,v,i)=>n+Math.abs(v-b[i]),0)<100?'#00b4ff':'#e6007e';
  return ['x','y'].filter(axis=>state?.[axis]).map(axis=>({
    orientation:axis==='x'?'vertical':'horizontal',position:state[axis].target,colour:accent}));
}
export function paintSmartGuides(canvas,lines,view){
  if(!lines.length)return;
  const ctx=canvas.getContext('2d'),size=canvas.getBoundingClientRect().width;
  ctx.save();ctx.setTransform(canvas.width/size,0,0,canvas.height/size,0,0);
  ctx.lineWidth=2;ctx.setLineDash([]);
  for(const guide of lines){
    const vertical=guide.orientation==='vertical';
    const position=(guide.position*view.scale+(vertical?view.x:view.y))*size/512;
    ctx.strokeStyle=guide.colour;ctx.beginPath();
    ctx.moveTo(vertical?position:0,vertical?0:position);
    ctx.lineTo(vertical?position:size,vertical?size:position);ctx.stroke();
  }
  ctx.restore();
}
