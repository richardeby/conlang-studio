// A single transaction stores glyph, history and the captured in-progress stroke together.
export function openStore(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('glyph-pad',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('glyphs');
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>resolve(request.result);
  });
}
export function readState(db,id='current'){
  return new Promise((resolve,reject)=>{const r=db.transaction('glyphs').objectStore('glyphs').get(id);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
}
export function writeState(db,state){
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('glyphs','readwrite',{durability:'strict'});tx.objectStore('glyphs').put(state,state.glyph.id??'current');
    tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error??new Error('Save aborted'));tx.onerror=()=>reject(tx.error??new Error('Save aborted'));
  });
}

export function listStates(db){
  return new Promise((resolve,reject)=>{
    const r=db.transaction('glyphs').objectStore('glyphs').getAll();
    r.onsuccess=()=>resolve(r.result.filter(s=>s.glyph));r.onerror=()=>reject(r.error);
  });
}
// Imports and library actions commit all records and the selected ID together.
export function writeLibrary(db,states,activeId){
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('glyphs','readwrite',{durability:'strict'});
    tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error??new Error('Save aborted'));tx.onerror=()=>reject(tx.error??new Error('Save aborted'));
    try{
      const store=tx.objectStore('glyphs');
      for(const state of states)store.put(state,state.glyph.id);
      if(activeId!==undefined)store.put({activeId},'@active');
    }catch(error){tx.abort();reject(error);}
  });
}

// Settings are independent of glyph records and history. Storage may be blocked.
export const SNAP_KEY='glyph-pad.settings.snap';
export function readSnap(){try{const value=JSON.parse(globalThis.localStorage.getItem(SNAP_KEY));return typeof value==='boolean'?value:true;}catch{return true;}}
export function writeSnap(value){try{globalThis.localStorage.setItem(SNAP_KEY,JSON.stringify(value));}catch{ /* Keep the live setting usable. */ }}

export const KEEP_EVEN_KEY='glyph-pad.settings.keepEven';
export function readKeepEven(){try{return JSON.parse(globalThis.localStorage.getItem(KEEP_EVEN_KEY))===true;}catch{return false;}}
export function writeKeepEven(value){try{globalThis.localStorage.setItem(KEEP_EVEN_KEY,JSON.stringify(value));}catch{ /* Keep the live setting usable. */ }}
