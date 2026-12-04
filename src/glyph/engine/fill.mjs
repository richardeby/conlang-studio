// G12 settled: edits preserve v1's stored closure; anchor gaps never gate fill.
export const isFillable = stroke => stroke?.closed === true;
export function fillPath(stroke) {
  if(!isFillable(stroke) || stroke.fill !== true || !stroke.segments?.length)return '';
  const point=p=>`${p.x},${p.y}`;
  return 'M'+point(stroke.segments[0].start)+stroke.segments.map(s=>s.type==='cubic'
    ?` C${point(s.c1)} ${point(s.c2)} ${point(s.end)}`:` L${point(s.end)}`).join('')+' Z';
}
