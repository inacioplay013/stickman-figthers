
const http = require("http");
const fs = require("fs");
const path = require("path");
const WebSocket = require("ws");

const PORT = process.env.PORT || 3000;
const ROOT = path.join(__dirname, "public");
const rooms = new Map();

const weapons = [
  {name:"Punhos",damage:10,range:55,speed:0},
  {name:"Martelo",damage:16,range:75,speed:0},
  {name:"Cajado",damage:12,range:90,speed:0},
  {name:"Luva gigante",damage:17,range:70,speed:0},
  {name:"Espada de luz",damage:14,range:85,speed:0},
  {name:"Espada clássica",damage:13,range:80,speed:0},
  {name:"Espada de fogo",damage:15,range:85,speed:0},
  {name:"Espada de gelo",damage:13,range:85,speed:0},
  {name:"Espada elétrica",damage:14,range:85,speed:0},
  {name:"Espada sombria",damage:14,range:85,speed:0},
  {name:"Espada de cristal",damage:12,range:90,speed:0},
  {name:"Katana roxa",damage:15,range:90,speed:0},
  {name:"Espada lendária",damage:18,range:95,speed:0},
  {name:"Pistola laser",damage:8,range:500,speed:9},
  {name:"Rifle plasma",damage:10,range:600,speed:12},
  {name:"Canhão de energia",damage:13,range:600,speed:8},
  {name:"Espingarda de energia",damage:7,range:350,speed:10},
  {name:"VOID DESTROYER",damage:35,range:650,speed:13},
  {name:"SOUL REAPER",damage:32,range:650,speed:11}
];

const server = http.createServer((req,res)=>{
  let file = decodeURIComponent((req.url || "/").split("?")[0]);
  if(file === "/") file = "/index.html";

  const full = path.resolve(ROOT,"."+file);

  if(!full.startsWith(ROOT)){
    res.writeHead(403);
    return res.end("Proibido");
  }

  fs.readFile(full,(err,data)=>{
    if(err){
      res.writeHead(404);
      return res.end("Arquivo não encontrado");
    }

    const types={
      ".html":"text/html; charset=utf-8",
      ".js":"text/javascript",
      ".css":"text/css",
      ".png":"image/png",
      ".jpg":"image/jpeg"
    };

    res.writeHead(200,{"Content-Type":types[path.extname(full)]||"application/octet-stream"});
    res.end(data);
  });
});

const wss = new WebSocket.Server({server});

function send(client,data){
  if(client && client.readyState===WebSocket.OPEN){
    client.send(JSON.stringify(data));
  }
}

function broadcast(room,data){
  room.clients.forEach(c=>send(c,data));
}

function makePlayer(x){
  return {
    x,y:300,vx:0,vy:0,hp:100,dir:x<425?1:-1,
    weapon:0,grounded:true,attackCooldown:0,
    specialCooldown:0,attackTimer:0,animation:"idle",hitFlash:0
  };
}

function makeCode(){
  let code;
  do{
    code=Math.random().toString(36).substring(2,7).toUpperCase();
  }while(rooms.has(code));
  return code;
}

function createRoom(client,isAI,difficulty){
  const code=makeCode();

  const room={
    code,
    clients:[client],
    players:[makePlayer(180),makePlayer(670)],
    inputs:[
      {left:false,right:false,jump:false},
      {left:false,right:false,jump:false}
    ],
    ready:[false,false],
    projectiles:[],
    running:false,
    isAI,
    difficulty:["easy","normal","hard"].includes(difficulty)?difficulty:"normal",
    aiTick:0
  };

  rooms.set(code,room);
  client.room=code;
  client.slot=0;
  return room;
}

function getRoom(client){
  return rooms.get(client.room);
}

function leave(client){
  const room=getRoom(client);
  if(!room)return;

  if(room.isAI){
    rooms.delete(room.code);
  }else{
    room.clients=room.clients.filter(c=>c!==client);
    broadcast(room,{type:"opponent-left"});
    if(room.clients.length===0)rooms.delete(room.code);
  }

  client.room=null;
  client.slot=null;
}

function startRoom(room){
  room.running=true;
  room.projectiles=[];
  room.aiTick=0;

  room.players[0]=makePlayer(180);
  room.players[1]=makePlayer(670);

  broadcast(room,{
    type:"start",
    weapons:room.players.map(p=>p.weapon),
    ai:room.isAI
  });
}

function fire(room,slot,isSpecial=false){
  if(!room.running)return;

  const p=room.players[slot];
  const target=room.players[1-slot];
  if(!p||!target||p.hp<=0)return;

  const w=weapons[p.weapon]||weapons[0];

  if(isSpecial){
    if(p.specialCooldown>0)return;
    p.specialCooldown=1350;
  }else{
    if(p.attackCooldown>0)return;
    p.attackCooldown=slot===1&&room.isAI?60:16;
  }

  p.attackTimer=12;
  p.animation=isSpecial?"special":"attack";

  const damage=isSpecial?Math.round(w.damage*1.6):w.damage;

  if(w.speed>0){
    room.projectiles.push({
      x:p.x+p.dir*25,
      y:p.y-45,
      vx:p.dir*w.speed*(isSpecial?1.35:1),
      damage,
      owner:slot,
      life:90,
      size:isSpecial?12:7
    });
  }else if(Math.abs(target.x-p.x)<=w.range){
    target.hp=Math.max(0,target.hp-damage);
    target.hitFlash=8;
  }
}

function updateAI(room){
  const bot=room.players[1];
  const human=room.players[0];
  if(!bot||!human||human.hp<=0||bot.hp<=0)return;

  room.aiTick++;

  const levels={
    easy:{speed:1.5,delay:105,jump:0},
    normal:{speed:2.5,delay:60,jump:150},
    hard:{speed:3.5,delay:38,jump:75}
  };

  const cfg=levels[room.difficulty]||levels.normal;
  const w=weapons[bot.weapon]||weapons[0];
  const distance=human.x-bot.x;
  const abs=Math.abs(distance);

  bot.dir=distance>=0?1:-1;

  // A IA tenta chegar perto quando usa armas corpo a corpo.
  const ideal=w.speed>0?220:30;

  if(abs>ideal+8){
    bot.vx=bot.dir*cfg.speed;
  }else if(w.speed>0&&abs<150){
    bot.vx=-bot.dir*1.3;
  }else{
    bot.vx=0;
  }

  if(cfg.jump>0&&bot.grounded&&abs>100&&room.aiTick%cfg.jump===0){
    bot.vy=-10;
    bot.grounded=false;
  }

  const inRange=w.speed>0?abs<w.range:abs<=w.range;

  if(inRange&&bot.attackCooldown<=0){
    fire(room,1,false);
    bot.attackCooldown=cfg.delay;
  }

  if(abs<w.range+60&&bot.specialCooldown<=0&&room.aiTick%300===0){
    fire(room,1,true);
  }
}

function updateRoom(room){
  if(!room.running)return;

  if(room.isAI)updateAI(room);

  for(let i=0;i<2;i++){
    const p=room.players[i];
    const input=room.inputs[i];

    if(!room.isAI||i===0){
      p.vx=0;
      if(input.left)p.vx=-3.4;
      if(input.right)p.vx=3.4;

      if(input.jump&&p.grounded){
        p.vy=-11;
        p.grounded=false;
      }
    }

    p.x+=p.vx;
    p.y+=p.vy;
    p.vy+=0.55;

    if(p.y>=300){
      p.y=300;
      p.vy=0;
      p.grounded=true;
    }

    p.x=Math.max(25,Math.min(825,p.x));

    if(p.vx!==0&&p.attackTimer<=0)p.animation="run";
    else if(p.attackTimer<=0)p.animation=p.grounded?"idle":"jump";

    if(p.attackCooldown>0)p.attackCooldown--;
    if(p.specialCooldown>0)p.specialCooldown--;
    if(p.attackTimer>0)p.attackTimer--;
    if(p.hitFlash>0)p.hitFlash--;
  }

  for(let i=room.projectiles.length-1;i>=0;i--){
    const s=room.projectiles[i];
    const target=room.players[1-s.owner];

    s.x+=s.vx;
    s.life--;

    if(target&&Math.abs(s.x-target.x)<23&&Math.abs(s.y-(target.y-45))<35){
      target.hp=Math.max(0,target.hp-s.damage);
      target.hitFlash=8;
      room.projectiles.splice(i,1);
      continue;
    }

    if(s.life<=0||s.x<0||s.x>850){
      room.projectiles.splice(i,1);
    }
  }

  if(room.players[0].hp<=0||room.players[1].hp<=0){
    room.running=false;
    const winner=room.players[0].hp>0?0:1;
    broadcast(room,{type:"game-over",winner});
  }

  broadcast(room,{
    type:"state",
    players:room.players,
    projectiles:room.projectiles
  });
}

wss.on("connection",client=>{
  client.room=null;
  client.slot=null;

  client.on("message",raw=>{
    let msg;
    try{msg=JSON.parse(raw.toString());}
    catch(e){return;}

    if(msg.type==="create"){
      if(client.room)leave(client);
      const room=createRoom(client,false,"normal");
      send(client,{type:"joined",code:room.code,slot:0});
      return;
    }

    if(msg.type==="create-ai"){
      if(client.room)leave(client);
      const room=createRoom(client,true,msg.difficulty);
      send(client,{type:"joined",code:room.code,slot:0,ai:true});
      return;
    }

    if(msg.type==="join"){
      const room=rooms.get(String(msg.code||"").toUpperCase());

      if(!room||room.isAI||room.clients.length>=2||room.running){
        send(client,{type:"error",message:"Sala inválida ou cheia."});
        return;
      }

      if(client.room)leave(client);

      room.clients.push(client);
      client.room=room.code;
      client.slot=1;

      send(client,{type:"joined",code:room.code,slot:1});
      broadcast(room,{type:"opponent-joined"});
      return;
    }

    if(msg.type==="leave"){
      leave(client);
      send(client,{type:"left"});
      return;
    }

    const room=getRoom(client);
    if(!room)return;

    const slot=client.slot;

    if(msg.type==="start"){
      const weapon=Number(msg.weapon);
      if(!Number.isInteger(weapon)||!weapons[weapon]){
        send(client,{type:"error",message:"Arma inválida."});
        return;
      }

      room.players[slot].weapon=weapon;
      room.ready[slot]=true;

      if(room.isAI){
        const aiWeapon=Number(msg.aiWeapon);
        room.players[1].weapon=
          Number.isInteger(aiWeapon)&&weapons[aiWeapon]?aiWeapon:0;
        startRoom(room);
      }else if(room.clients.length===2&&room.ready.every(Boolean)){
        startRoom(room);
      }else{
        send(client,{type:"waiting"});
      }
      return;
    }

    if(msg.type==="input"){
      if(!room.running)return;
      const k=msg.keys||{};
      room.inputs[slot]={
        left:!!k.left,
        right:!!k.right,
        jump:!!k.jump
      };
      return;
    }

    if(msg.type==="attack"){
      fire(room,slot,false);
      return;
    }

    if(msg.type==="special"){
      fire(room,slot,true);
      return;
    }
  });

  client.on("close",()=>{
    if(client.room)leave(client);
  });
});

setInterval(()=>{
  for(const room of rooms.values())updateRoom(room);
},33);

server.listen(PORT,"0.0.0.0",()=>{
  console.log("Stickman Fighters rodando na porta "+PORT);
});
