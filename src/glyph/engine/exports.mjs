import {exportPNG} from './renderer.mjs';
export function filename(name='Untitled glyph') {
  if(typeof name!=='string') throw new TypeError('Glyph name must be text');
  let clean=name.replace(/[<>:"/\\|?*\x00-\x1f\x7f-\x9f\u2028\u2029]/g,'_').trim().replace(/[. ]+$/g,'');
  clean=Array.from(clean).slice(0,120).join('');
  if(!clean) clean='Untitled glyph';
  if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(clean)) clean='_'+clean;
  return clean;
}
export function download(blob,name) {
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export async function sharePNG(glyph,{navigator:nav=globalThis.navigator,save=download}={}) {
  const file=new File([await exportPNG(glyph)],filename(glyph.name)+'.png',{type:'image/png'});
  if(typeof nav.share==='function'&&typeof nav.canShare==='function'&&nav.canShare({files:[file]})) {
    try {await nav.share({files:[file]});return 'shared';}
    catch(error) {if(error.name==='AbortError') return 'cancelled';}
  }
  save(file,file.name);return 'downloaded';
}
