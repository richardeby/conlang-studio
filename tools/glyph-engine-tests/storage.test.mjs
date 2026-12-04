import {check,assert} from './support.mjs';
import {openStore,readState,writeState} from '../../src/glyph/engine/storage.mjs';
check('storage opens one keyed store and reports open failure',async()=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,'indexedDB');
  try{
    let created,request;
    const db={createObjectStore:name=>created=name};
    globalThis.indexedDB={open(name,version){assert.equal(name,'glyph-pad');assert.equal(version,1);request={result:db};queueMicrotask(()=>{request.onupgradeneeded();request.onsuccess();});return request;}};
    assert.equal(await openStore(),db);assert.equal(created,'glyphs');
    globalThis.indexedDB={open(){const r={error:Error('read denied')};queueMicrotask(()=>r.onerror());return r;}};
    await assert.rejects(openStore(),/read denied/);
  }finally{if(previous)Object.defineProperty(globalThis,'indexedDB',previous);else Reflect.deleteProperty(globalThis,'indexedDB');}
});
check('storage reads exact glyph id and rejects read errors',async()=>{
  const state={glyph:{id:'???',strokes:[]},past:[],future:[],draft:null};
  let fail=false;
  const db={transaction(name){assert.equal(name,'glyphs');return {objectStore(name){assert.equal(name,'glyphs');return {get(id){assert.equal(id,'???');const r={result:state,error:Error('read failed')};queueMicrotask(()=>fail?r.onerror():r.onsuccess());return r;}};}};}};
  assert.equal(await readState(db,'???'),state);fail=true;await assert.rejects(readState(db,'???'),/read failed/);
});
for(const failure of ['none','transaction','put','abort','error'])check('atomic capture write '+failure,async()=>{
  const state={glyph:{id:'one',strokes:[]},past:[{strokes:[]}],future:[],draft:{points:[{x:1,y:2}]}};
  const before=JSON.stringify(state);let stored='old';
  const db={transaction(name,mode){
    assert.equal(name,'glyphs');assert.equal(mode,'readwrite');if(failure==='transaction')throw Error('transaction failed');
    const tx={error:Error(failure+' failed'),objectStore(){return {put(value,id){
      assert.equal(id,'one');assert.deepEqual(value,state);if(failure==='put')throw Error('put failed');
      queueMicrotask(()=>{if(failure==='abort')tx.onabort();else if(failure==='error')tx.onerror();else{stored=structuredClone(value);tx.oncomplete();}});
    }};}};return tx;
  }};
  if(failure==='none'){await writeState(db,state);assert.deepEqual(stored,state);}else{await assert.rejects(writeState(db,state),new RegExp(failure+' failed'));assert.equal(stored,'old');}
  assert.equal(JSON.stringify(state),before);
});
