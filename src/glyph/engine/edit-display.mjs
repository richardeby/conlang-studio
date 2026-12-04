import {isFillable} from './fill.mjs';
// Editing marks are display-only and use CSS-pixel dimensions regardless of zoom.
import {canRemovePoint} from './edit.mjs';
export function paintEditing(canvas,input){
  const panel=document.getElementById('edit-controls'),sel=input.editor.selection,s=input.editor.stroke;
  panel.hidden=input.tool!=='edit';
  const fill=document.getElementById('fill');
  fill.disabled=!isFillable(s);fill.setAttribute('aria-pressed',String(s?.fill===true));
  const point=s?.knots?.[sel.point];
  document.getElementById('segment-toggle').textContent=s?.segments[sel.segment]?.type==='line'?'Curved':'Straight';
  for(const id of ['segment-toggle','add-point'])document.getElementById(id).disabled=!s||sel.segment===null;
  document.getElementById('remove-point').disabled=!s||!canRemovePoint(s,sel.point);
  const width=document.getElementById('point-width');width.disabled=!s||sel.point===null;width.value=point?.widthFactor??1;
  document.getElementById('point-width-value').textContent=width.value;
  for(const id of ['move-left','move-right','move-up','move-down','scale-down','scale-up','rotate-left','rotate-right','duplicate'])document.getElementById(id).disabled=!s;
  if(input.tool!=='edit'||!s)return;
  const ctx=canvas.getContext('2d'),size=canvas.getBoundingClientRect().width,k=size/512,v=input.view;
  const map=p=>({x:(p.x*v.scale+v.x)*k,y:(p.y*v.scale+v.y)*k});
  ctx.save();ctx.setTransform(canvas.width/size,0,0,canvas.height/size,0,0);ctx.strokeStyle='#9b87ff';ctx.fillStyle='#13131b';ctx.lineWidth=2;
  for(const h of input.editor.handles()){
    const p=map(h.point);ctx.beginPath();
    if(h.kind==='handle'){const a=map(h.anchor);ctx.moveTo(a.x,a.y);ctx.lineTo(p.x,p.y);ctx.stroke();ctx.beginPath();ctx.moveTo(p.x,p.y-7);ctx.lineTo(p.x+7,p.y);ctx.lineTo(p.x,p.y+7);ctx.lineTo(p.x-7,p.y);ctx.closePath();}
    else ctx.arc(p.x,p.y,8,0,Math.PI*2);
    ctx.fillStyle=h.kind==='point'&&sel.point===h.index?'#9b87ff':'#13131b';ctx.fill();ctx.stroke();
  }ctx.restore();
}
