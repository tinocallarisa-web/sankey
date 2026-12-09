const { layout } = require(process.argv[2] || "../../.tmp/lt/layout.js");
const N = [["A",0],["B",0],["M",1],["N",2],["X",3],["Y",3]].map(([k,c],i)=>({key:k,col:c,size:0,first:i,name:k}));
const L = [["A","M",5],["B","M",5],["M","N",10],["N","X",10],["A","X",4],["B","Y",3],["A","Y",2]].map(([s,t,v])=>({key:s+">"+t,s,t,value:v,back:false,self:false}));
const sz = {}; L.forEach(l=>{sz[l.s]=(sz[l.s]||0); sz[l.t]=(sz[l.t]||0);});
N.forEach(n=>{ const o=L.filter(l=>l.s===n.key).reduce((t,l)=>t+l.value,0), i=L.filter(l=>l.t===n.key).reduce((t,l)=>t+l.value,0); n.size=Math.max(o,i); });
for (const order of ["model","crossings"]) for (const bundle of ["off","skipped"]) {
  const r = layout(N, L, {x:0,y:0,w:800,h:400}, {order, nodeW:10, gap:20, lanePad:4, bundle});
  const out = [];
  for (const c of [1,2]) {
    const d = [...r.nodes.values()].filter(n=>n.dummy&&n.col===c).sort((a,b)=>a.y-b.y);
    const gaps = d.slice(1).map((n,i)=>+(n.y-(d[i].y+d[i].h)).toFixed(2));
    out.push(`col${c}: ${d.map(n=>n.key.split("\u0003")[1]).join(",")} gaps=${gaps}`);
  }
  console.log(order, bundle, "k="+r.k.toFixed(2), out.join(" | "));
}
