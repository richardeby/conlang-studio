import {check,assert} from './support.mjs';
import {renderGlyph,exportPNG,SAFE_INSET} from '../../src/glyph/engine/renderer.mjs';
check('guides use transformed glyph space, exact safe inset, and no export state',async()=>{
  const calls=[];const ctx={};
  for(const key of ['setTransform','clearRect','save','restore','scale','translate','beginPath','rect','clip','moveTo','lineTo','stroke','setLineDash','strokeRect','fill'])ctx[key]=(...args)=>calls.push([key,...args]);
  const canvas={width:1024,height:1024,getContext:()=>ctx};
  for(const name of ['centre','grid','safe']){
    calls.length=0;renderGlyph(canvas,{strokes:[]},{view:{x:20,y:30,scale:2},guides:{[name]:true}});
    assert.ok(calls.some(c=>JSON.stringify(c)===JSON.stringify(['translate',20,30])));
    assert.ok(calls.some(c=>JSON.stringify(c)===JSON.stringify(['rect',0,0,512,512])));assert.ok(calls.some(c=>c[0]==='clip'));
    if(name==='centre'){assert.ok(calls.some(c=>JSON.stringify(c)===JSON.stringify(['moveTo',256,0])));assert.ok(calls.some(c=>JSON.stringify(c)===JSON.stringify(['lineTo',512,256])));}
    if(name==='grid')assert.equal(calls.filter(c=>c[0]==='lineTo').length,14);
    if(name==='safe')assert.deepEqual(calls.find(c=>c[0]==='strokeRect'),['strokeRect',40.96,40.96,430.08,430.08]);
  }
  const previous=Object.getOwnPropertyDescriptor(globalThis,'document');
  try{
    calls.length=0;globalThis.document={createElement:()=>({...canvas,toBlob:fn=>fn(new Blob())})};
    await exportPNG({strokes:[]});
    assert.ok(!calls.some(c=>['stroke','strokeRect','translate','clip'].includes(c[0])));assert.equal(SAFE_INSET,40.96);
  }finally{if(previous)Object.defineProperty(globalThis,'document',previous);else Reflect.deleteProperty(globalThis,'document');}
});
