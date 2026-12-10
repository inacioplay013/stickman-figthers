
const http=require("http"),fs=require("fs"),path=require("path"),WebSocket=require("ws");
const root=path.join(__dirname,"public"),rooms=new Map(),port=process.env.PORT||3000;
const server=http.createServer((req,res)=>{let p=decodeURIComponent((req.url||"/").split("?")[0]);if(p==="/")p="/index.html";let f=path.join(root,p);if(!f.startsWith(root))return res.end("Forbidden");fs.readFile(f,(e,d)=>{if(e){res.statusCode=404;return res.end("Not found")}res.setHeader("Content-Type",f.endsWith(".html")?"text/html; charset=utf-8":"text/plain");res.end(d)})});
const wss=new WebSocket.Server({server});
const send=(c,m)=>c.readyState===1&&c.send(JSON.stringify(m));
function leave(c){if(!c.room)return;let r=rooms.get(c.room);if(r){r.clients=r.clients.filter(x=>x!==c);r.clients.forEach(x=>send(x,{type:"opponent-left"}));if(!r.clients.length)rooms.delete(c.room)}c.room=null}
function code(){let s;do{s=Math.random().toString(36).slice(2,7).toUpperCase()}while(rooms.has(s));return s}
wss.on("connection",c=>{c.on("message",raw=>{let m;try{m=JSON.parse(raw)}catch{return}
if(m.type==="create"){leave(c);let id=code(),r={clients:[c],weapons:[null,null]};rooms.set(id,r);c.room=id;c.slot=0;return send(c,{type:"joined",code:id,slot:0})}
if(m.type==="join"){let id=String(m.code||"").toUpperCase(),r=rooms.get(id);if(!r)return send(c,{type:"error",message:"Sala não encontrada."});if(r.clients.length>1)return send(c,{type:"error",message:"Sala cheia."});leave(c);r.clients.push(c);c.room=id;c.slot=1;send(c,{type:"joined",code:id,slot:1});r.clients[0]&&send(r.clients[0],{type:"opponent-joined"});return}
let r=rooms.get(c.room);if(!r)return;
if(m.type==="start"){r.weapons[c.slot]=Math.max(0,Math.min(17,+m.weapon||0));if(r.weapons.every(v=>v!==null))r.clients.forEach(x=>send(x,{type:"start",weapons:r.weapons}));else send(c,{type:"waiting"});return}
if(["input","attack","special"].includes(m.type))r.clients.filter(x=>x!==c).forEach(x=>send(x,{...m,slot:c.slot}));
});c.on("close",()=>leave(c))});
server.listen(port,()=>console.log("Stickman Online na porta "+port));
