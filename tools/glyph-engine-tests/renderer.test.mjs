import {check,assert} from './support.mjs';
import {fitStroke} from '../../src/glyph/engine/geometry.mjs';
import {presets} from '../../src/glyph/engine/brush.mjs';
import {glyphPaths,exportSVG,SAFE_INSET} from '../../src/glyph/engine/renderer.mjs';
import {filename} from '../../src/glyph/engine/exports.mjs';
import {odd} from './strokes.mjs';
for(const [name,points] of Object.entries(odd)) check('render odd '+name,()=> {
  const glyph={strokes:[fitStroke(points)]},before=JSON.stringify(glyph);
  const paths=glyphPaths(glyph);
  assert.equal(paths.colour,'#f1f1f5');
  assert.ok(!/NaN|Infinity|undefined/.test(exportSVG(glyph)));
  assert.equal(JSON.stringify(glyph),before);
  assert.equal(paths.paths[0]==='',points.length===0);
});
for(const preset of presets) check('minimum outline '+preset,()=> {
  const stroke=fitStroke([{x:20,y:30},{x:90,y:30}]);
  stroke.width={baseWidth:0,preset,pointFactors:stroke.points.map(()=>0)};
  const path=glyphPaths({strokes:[stroke]}).paths[0];
  assert.ok(path.includes('30.5')&&path.includes('29.5'));
});
check('colour and safe area',()=> {
  assert.equal(SAFE_INSET,40.96);
  assert.ok(exportSVG({strokes:[],colour:'#36a9e1'}).includes('#36a9e1'));
  assert.throws(()=>glyphPaths({strokes:[],colour:'red'}),/colour/);
});
const names=[['','Untitled glyph'],['日本語 α','日本語 α'],['D:name','D_name'],['..\\..\\name','.._.._name'],['\\\\server\\share\\name','__server_share_name'],['\\name','_name'],['a\nb','a_b'],['a\u2028b\u2029c\u0085d','a_b_c_d'],['a"b','a_b'],['CON','_CON'],['x'.repeat(200),'x'.repeat(120)]];
for(const [input,expected] of names) check('filename '+JSON.stringify(input),()=>assert.equal(filename(input),expected));
for(const input of [12,true,null,[]]) check('filename wrong type '+JSON.stringify(input),()=>assert.throws(()=>filename(input),/must be text/));
check('default and duplicate filenames',()=> {assert.equal(filename(),'Untitled glyph');assert.equal(filename('same'),filename('same'));});
