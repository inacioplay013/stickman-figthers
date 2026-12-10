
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

  const full = path.normalize(path.join(ROOT,file));

  if(!full.startsWith(ROOT)){
    res.writeHead(403);
    return res.end("Proibido");
  }

  fs.readFile(full,(err,data)=>{
    if(err){
      res.writeHead(404);
      return res.end("Arquivo não encontrado");
    }

    const ext = path.extname(full);
    const types = {
      ".html":"text/html",
      ".js":"text/javascript",
      ".css":"text/css",
      ".png":"image/png",
      ".jpg":"image/jpeg"
    };

    res.writeHead(200,{"Content-Type":types[ext] || "application/octet-stream"});
    res.end(data);
  });
});

const wss = new WebSocket.Server({server});

function send(client,data){
  if(client && client.readyState === WebSocket.OPEN){
    client.send(JSON.stringify(data));
  }
}

function broadcast(room,data){
  room.clients.forEach(client=>send(client,data));
}

function makePlayer(x,weapon){
  return {
    x,
    y:300,
    vx:0,
    vy:0,
    hp:100,
    dir:x<425?1:-1,
    weapon,
    grounded:true,
    attackCooldown:0,
    specialCooldown:0,
    attackTimer:0,
    animation:"idle",
    hitFlash:0
  };
}

function makeCode(){
  let code;
  do{
    code=Math.random().toString(36).substring(2,7).toUpperCase();
  }while(rooms.has(code));
  return code;
}

function createRoom(client,isAI=false){
  const code=makeCode();

  const room={
    code,
    clients:[client],
    players:[makePlayer(180,0),makePlayer(670,0)],
    inputs:[
      {left:false,right:false,jump:false},
      {left:false,right:false,jump:false}
    ],
    projectiles:[],
    running:false,
    isAI,
    aiTick:0,
    winner:null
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

    if(room.clients.length===0){
      rooms.delete(room.code);
    }
  }

  client.room=null;
  client.slot=null;
}

function startRoom(room){
  room.running=true;
  room.winner=null;
  room.projectiles=[];
  room.aiTick=0;

  room.players=[
    makePlayer(180,room.players[0].weapon),
    makePlayer(670,room.players[1].weapon)
  ];

  room.inputs=[
    {left:false,right:false,jump:false},
    {left:false,right:false,jump:false}
  ];

  broadcast(room,{
    type:"start",
    weapons:room.players.map(p=>p.weapon),
    ai:room.isAI
  });
}

function fire(room,slot,isSpecial=false){
  if(!room.running)return;

  const player=room.players[slot];
  const opponent=room.players[1-slot];
  if(!player||!opponent||player.hp<=0)return;

  const weapon=weapons[player.weapon] || weapons[0];

  if(isSpecial){
    if(player.specialCooldown>0)return;
    player.specialCooldown=1350;
  }else{
    if(player.attackCooldown>0)return;
    player.attackCooldown=slot===1&&room.isAI?60:16;
  }

  player.attackTimer=12;
  player.animation=isSpecial?"special":"attack";

  const damage=isSpecial?Math.round(weapon.damage*1.6):weapon.damage;

  if(weapon.speed>0){
    const speed=weapon.speed*(isSpecial?1.35:1);
    room.projectiles.push({
      x:player.x+player.dir*25,
      y:player.y-45,
      vx:player.dir*speed,
      damage,
      owner:slot,
      life:90,
      size:isSpecial?12:7
    });
  }else{
    const distance=Math.abs(opponent.x-player.x);
    if(distance<=weapon.range && opponent.hp>0){
      opponent.hp=Math.max(0,opponent.hp-damage);
      opponent.hitFlash=8;
    }
  }
}


function updateAI(room){
  const bot=room.players[1];
  const human=room.players[0];

  if(!bot||!human||human.hp<=0||bot.hp<=0)return;

  room.aiTick++;

  const distance=human.x-bot.x;
  const abs=Math.abs(distance);
  const weapon=weapons[bot.weapon]||weapons[0];

  bot.dir=distance>=0?1:-1;

  // Distância ideal baseada no alcance da arma
  let idealDistance=weapon.speed>0?260:35;

  // Aproximação
  if(abs>idealDistance+12){
    bot.vx=bot.dir*2.5;
  }
  // Recuo quando estiver perto demais com arma de longo alcance
  else if(weapon.speed>0 && abs<150){
    bot.vx=-bot.dir*1.5;
  }
  else{
    bot.vx=0;
  }

  // Pular ocasionalmente
  if(abs>100 && bot.grounded && room.aiTick%150===0){
    bot.vy=-10;
    bot.grounded=false;
  }

  // Atacar quando estiver no alcance
  if(weapon.speed>0){
    if(abs<weapon.range && bot.attackCooldown<=0){
      fire(room,1,false);
    }
  }else{
    if(abs<=weapon.range-10 && bot.attackCooldown<=0){
      fire(room,1,false);
    }
  }

  // Especial
  if(abs<weapon.range+50 &&
     bot.specialCooldown<=0 &&
     room.aiTick%300===0){
    fire(room,1,true);
  }
}

  const bot=room.players[1];
  const human=room.players[0];

  if(!bot||!human||human.hp<=0||bot.hp<=0)return;

  room.aiTick++;

  const distance=human.x-bot.x;
  const abs=Math.abs(distance);

  bot.dir=distance>=0?1:-1;

  if(abs>95){
    bot.vx=bot.dir*2.1;
  }else{
    bot.vx=0;
  }

  if(abs>180 && bot.grounded && room.aiTick%130===0){
    bot.vy=-10;
    bot.grounded=false;
  }

  if(abs<130 && bot.attackCooldown<=0){
    fire(room,1,false);
  }

  if(abs<220 && bot.specialCooldown<=0 && room.aiTick%300===0){
    fire(room,1,true);
  }
}

function updateRoom(room){
  if(!room.running)return;

  if(room.isAI)updateAI(room);

  for(let i=0;i<2;i++){
    const p=room.players[i];
    const input=room.inputs[i];

    if(!p)continue;

    if(!room.isAI || i===0){
      p.vx=0;
      if(input.left)p.vx=-3.4;
      if(input.right)p.vx=3.4;

      if(input.jump && p.grounded){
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

    if(p.vx!==0 && p.attackTimer<=0){
      p.animation="run";
      p.dir=p.vx>0?1:-1;
    }else if(p.attackTimer<=0){
      p.animation=p.grounded?"idle":"jump";
    }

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

    if(target && Math.abs(s.x-target.x)<23 && Math.abs(s.y-(target.y-45))<35){
      target.hp=Math.max(0,target.hp-s.damage);
      target.hitFlash=8;
      room.projectiles.splice(i,1);
      continue;
    }

    if(s.life<=0||s.x<0||s.x>850){
      room.projectiles.splice(i,1);
    }
  }

  if(room.players[0].hp<=0 || room.players[1].hp<=0){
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
    try{
      msg=JSON.parse(raw.toString());
    }catch(e){
      return;
    }

    if(msg.type==="create"){
      if(client.room)leave(client);
      const room=createRoom(client,false);
      send(client,{type:"joined",code:room.code,slot:0});
      return;
    }

    if(msg.type==="create-ai"){
      if(client.room)leave(client);
      const room=createRoom(client,true);
      room.players[1].weapon=0;
      send(client,{type:"joined",code:room.code,slot:0,ai:true});
      return;
    }

    if(msg.type==="join"){
      const code=String(msg.code||"").toUpperCase();
      const room=rooms.get(code);

      if(!room||room.isAI||room.clients.length>=2||room.running){
        send(client,{type:"error",message:"Sala inválida ou cheia."});
        return;
      }

      if(client.room)leave(client);

      room.clients.push(client);
      client.room=code;
      client.slot=1;

      send(client,{type:"joined",code,slot:1});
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

      if(room.isAI){
        const aiWeapon=Number(msg.aiWeapon);
        room.players[1].weapon=
          Number.isInteger(aiWeapon)&&weapons[aiWeapon]?aiWeapon:0;
        startRoom(room);
      }else{
        if(room.clients.length<2){
          send(client,{type:"waiting"});
          return;
        }

        if(room.players.every(p=>Number.isInteger(p.weapon))){
          startRoom(room);
        }else{
          send(client,{type:"waiting"});
        }
      }
      return;
    }

    if(msg.type==="input"){
      if(!room.running)return;
      const keys=msg.keys||{};

      room.inputs[slot]={
        left:!!keys.left,
        right:!!keys.right,
        jump:!!keys.jump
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
  for(const room of rooms.values()){
    updateRoom(room);
  }
},33);

server.listen(PORT,"0.0.0.0",()=>{
  console.log("Stickman Fighters rodando na porta "+PORT);
});
