import test from 'node:test';
import assert from 'node:assert/strict';
export {assert};
// Every JS case streams its failed initial row before executing any checks.
export function check(name,fn) {
  test(name,async()=> {
    const emit=(pass,done,failure)=>console.log('GLYPH_CASE '+JSON.stringify({case:name,pass,done,failure}));
    emit(false,false,'Case did not finish');
    try {await fn();emit(true,true,'');}
    catch(e) {emit(false,true,e.stack??String(e));throw e;}
  });
}
export function finite(value) {
  if(typeof value==='number') assert.ok(Number.isFinite(value));
  else if(value && typeof value==='object') Object.values(value).forEach(finite);
}
