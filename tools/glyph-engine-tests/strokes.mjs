export const straight=Array.from({length:21},(_,i)=>({x:i*5,y:40}));
export const nearlyStraight=straight.map((p,i)=>({...p,y:p.y+0.3*Math.sin(i)}));
export const circle=Array.from({length:361},(_,i)=>({x:256+100*Math.cos(i*Math.PI/180),y:256+100*Math.sin(i*Math.PI/180)}));
export const ell=[{x:0,y:0},{x:0,y:20},{x:0,y:40},{x:20,y:40},{x:40,y:40}];
export const shaky=Array.from({length:101},(_,i)=>({x:i*2,y:80+20*Math.sin(i/12)+1.5*Math.sin(i*2)}));
export const odd={
  repeatedOnly:[{x:10.5,y:20.25,time:4},{x:10.5,y:20.25,time:12},{x:10.5,y:20.25,time:24}],
  empty:[],tap:[{x:10,y:20}],two:[{x:0,y:0},{x:100,y:40}],
  fast:[{x:0,y:0,time:0},{x:300,y:400,time:0.001}],
  long:Array.from({length:2001},(_,i)=>({x:i,y:20*Math.sin(i/100),time:i})),
  crossing:[{x:0,y:0},{x:50,y:50},{x:0,y:50},{x:50,y:0}],
  repeated:[{x:0,y:0,time:0},{x:0,y:0,time:0},{x:50,y:50,time:0}],
  outside:[{x:-40,y:256},{x:256,y:-40},{x:550,y:256},{x:256,y:550}],
};

// Seeded capture-style events: fractional glyph coordinates and 4?16 ms timing.
export function phoneStroke(ps,seed=343) {
  let state=seed,time=0;
  const random=()=>{state=(1664525*state+1013904223)>>>0;return state/4294967296;};
  return ps.flatMap((p,i)=>{
    time+=4+Math.floor(random()*13);
    const q={x:p.x+(random()*2-1)*1.5,y:p.y+(random()*2-1)*1.5,time};
    if(i%23===10) {time+=4+Math.floor(random()*13);return [q,{...q,time}];}
    return [q];
  });
}
export const phoneLine=phoneStroke(Array.from({length:101},(_,i)=>({x:40+i*3,y:100})));
export const phoneL=phoneStroke(Array.from({length:101},(_,i)=>i<=50?{x:80,y:40+i*3}:{x:80+(i-50)*3,y:190}));
export const phoneCircle=phoneStroke(Array.from({length:180},(_,i)=>({x:256+100*Math.cos(i*2*Math.PI/180),y:256+100*Math.sin(i*2*Math.PI/180)})));
