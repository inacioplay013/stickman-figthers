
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
  {name:"SOUL REAPER",damage:32,range:650,speed:11},
  {name:"Lança-chamas",damage:5,range:260,speed:7,fire:true},
  {name:"Foice gigante",damage:25,range:125,speed:0}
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

function send(c,d){
  if(c && c.readyState===WebSocket.OPEN)c.send(JSON.stringify(d));
}

function broadcast(room,data){
  room.clients.forEach(c=>send(c,data));
}

function makePlayer(x,team,bot=false){
  return {
    x,y:300,vx:0,vy:0,hp:100,dir:x<425?1:-1,
    weapon:0,team,bot,grounded:true,
    attackCooldown:0,specialCooldown:0,attackTimer:0,
    animation:"idle",hitFlash:0,burn:0
  };
}

function makeCode(){
  let code;
  do{
    code=Math.random().toString(36).substring(2,7).toUpperCase();
  }while(rooms.has(code));
  return code;
}

function createRoom(client,msg){
  const mode=["online","ai","2v2","boss","tournament","king"].includes(msg.mode)?msg.mode:"online";
  const teamMode=mode==="2v2";
  const room={
    code:makeCode(),
    mode,
    clients:[],
    players:[null,null,null,null],
    inputs:Array.from({length:4},()=>({left:false,right:false,jump:false})),
    ready:[false,false,false,false],
    running:false,
    projectiles:[],
    difficulty:["easy","normal","hard"].includes(msg.difficulty)?msg.difficulty:"normal",
    aiTick:0,
    boss:mode==="boss"?{x:680,y:300,hp:1200,maxHp:1200,cooldown:0}:null,
    rounds:0,
    maxPlayers:teamMode?4:2
  };

  room.players[0]=makePlayer(150,0,false);
  room.clients.push(client);
  client.room=room.code;
  client.slot=0;

  if(mode==="ai" || mode==="tournament" || mode==="king"){
    room.players[1]=makePlayer(700,1,true);
  }

  if(teamMode){
    const ally=Math.min(1,Number(msg.allyBots)||0);
    const enemy=Math.min(2,Number(msg.enemyBots)||0);
    if(ally)room.players[1]=makePlayer(300,0,true);
    if(enemy>=1)room.players[2]=makePlayer(550,1,true);
    if(enemy>=2)room.players[3]=makePlayer(700,1,true);
  }

  if(mode==="boss"){
    const allies=Math.min(1,Number(msg.allyBots)||0);
    if(allies)room.players[1]=makePlayer(300,0,true);
  }

  rooms.set(room.code,room);
  return room;
}

function getRoom(c){
  return rooms.get(c.room);
}

function leave(c){
  const room=getRoom(c);
  if(!room)return;

  if(room.players[c.slot] && !room.players[c.slot].bot){
    room.players[c.slot]=null;
    room.ready[c.slot]=false;
  }

  room.clients=room.clients.filter(x=>x!==c);
  c.room=null;
  c.slot=null;

  if(room.clients.length===0)rooms.delete(room.code);
  else broadcast(room,{type:"player-left",slot:c.slot});
}

function openSlot(room){
  const order=room.mode==="2v2"?[2,1,3]:[1];
  return order.find(i=>i<room.maxPlayers && !room.players[i]) ?? -1;
}

function occupied(room){
  return room.players.filter(Boolean).length;
}

function startRoom(room){
  room.running=true;
  room.projectiles=[];
  room.aiTick=0;
  room.players.forEach((p,i)=>{
    if(p){
      p.hp=100;
      p.x=[150,300,550,700][i];
      p.y=300;
      p.vx=0;
      p.vy=0;
      p.grounded=true;
      p.attackCooldown=0;
      p.specialCooldown=0;
    }
  });
  broadcast(room,{type:"start",mode:room.mode});
}

function enemies(room,slot){
  const p=room.players[slot];
  return room.players
    .map((x,i)=>({p:x,i}))
    .filter(x=>x.p && x.p.hp>0 && x.i!==slot &&
      (room.mode==="boss" ? false : x.p.team!==p.team));
}

function nearestEnemy(room,slot){
  const list=enemies(room,slot);
  list.sort((a,b)=>Math.abs(a.p.x-room.players[slot].x)-Math.abs(b.p.x-room.players[slot].x));
  return list[0]||null;
}

function hit(room,attacker,target,damage){
  if(!target || target.hp<=0)return;
  target.hp=Math.max(0,target.hp-damage);
  target.hitFlash=8;
  if(attacker.weapon===19)target.burn=100;
}

function fire(room,slot,special=false){
  const p=room.players[slot];
  if(!room.running || !p || p.hp<=0)return;

  if(special){
    if(p.specialCooldown>0)return;
    p.specialCooldown=1350;
  }else{
    if(p.attackCooldown>0)return;
    p.attackCooldown=p.bot?55:18;
  }

  const w=weapons[p.weapon]||weapons[0];
  p.attackTimer=12;
  p.animation=special?"special":"attack";
  const damage=special?Math.round(w.damage*1.6):w.damage;

  if(w.speed>0){
    room.projectiles.push({
      x:p.x+p.dir*25,y:p.y-45,
      vx:p.dir*w.speed*(special?1.3:1),
      damage,owner:slot,life:w.fire?35:90,
      size:w.fire?12:7,fire:!!w.fire
    });
    return;
  }

  if(room.mode==="boss"){
    if(Math.abs(room.boss.x-p.x)<=w.range){
      room.boss.hp=Math.max(0,room.boss.hp-damage);
    }
    return;
  }

  const target=nearestEnemy(room,slot);
  if(target && Math.abs(target.p.x-p.x)<=w.range){
    hit(room,p,target.p,damage);
  }
}

function updateBots(room){
  room.aiTick++;
  const levels={
    easy:{speed:1.5,delay:105},
    normal:{speed:2.5,delay:65},
    hard:{speed:3.5,delay:42}
  };
  const cfg=levels[room.difficulty]||levels.normal;

  room.players.forEach((bot,i)=>{
    if(!bot || !bot.bot || bot.hp<=0)return;

    if(room.mode==="boss"){
      const target=room.boss;
      const dx=target.x-bot.x;
      bot.dir=dx>=0?1:-1;
      bot.vx=Math.abs(dx)>100?bot.dir*cfg.speed:0;
      if(Math.abs(dx)<180 && bot.attackCooldown<=0){
        fire(room,i);
        bot.attackCooldown=cfg.delay;
      }
      return;
    }

    const target=nearestEnemy(room,i);
    if(!target)return;
    const dx=target.p.x-bot.x;
    const dist=Math.abs(dx);
    const w=weapons[bot.weapon]||weapons[0];
    bot.dir=dx>=0?1:-1;
    const desired=w.speed>0?210:Math.min(w.range-5,70);

    if(dist>desired+10)bot.vx=bot.dir*cfg.speed;
    else if(w.speed>0 && dist<130)bot.vx=-bot.dir*1.2;
    else bot.vx=0;

    if(dist<=w.range+30 && bot.attackCooldown<=0){
      fire(room,i);
      bot.attackCooldown=cfg.delay;
    }
    if(dist<w.range+60 && bot.specialCooldown<=0 && room.aiTick%300===0){
      fire(room,i,true);
    }
  });
}

function updateRoom(room){
  if(!room.running)return;
  updateBots(room);

  room.players.forEach((p,i)=>{
    if(!p || p.hp<=0)return;
    const input=room.inputs[i]||{};

    if(!p.bot){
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

    if(p.vx!==0 && p.attackTimer<=0)p.animation="run";
    else if(p.attackTimer<=0)p.animation=p.grounded?"idle":"jump";

    if(p.attackCooldown>0)p.attackCooldown--;
    if(p.specialCooldown>0)p.specialCooldown--;
    if(p.attackTimer>0)p.attackTimer--;
    if(p.hitFlash>0)p.hitFlash--;

    if(p.burn>0){
      p.burn--;
      if(p.burn%20===0)p.hp=Math.max(0,p.hp-1);
    }
  });

  if(room.boss && room.boss.hp>0){
    room.boss.cooldown--;
    if(room.boss.cooldown<=0){
      room.boss.cooldown=65;
      room.players.forEach(p=>{
        if(p && p.hp>0 && Math.abs(p.x-room.boss.x)<230){
          p.hp=Math.max(0,p.hp-5);
          p.hitFlash=8;
        }
      });
    }
  }

  for(let i=room.projectiles.length-1;i>=0;i--){
    const s=room.projectiles[i];
    s.x+=s.vx;
    s.life--;

    if(room.mode==="boss"){
      if(room.boss && Math.abs(s.x-room.boss.x)<35){
        room.boss.hp=Math.max(0,room.boss.hp-s.damage);
        room.projectiles.splice(i,1);
        continue;
      }
    }else{
      const target=room.players.find((p,j)=>p && j!==s.owner &&
        p.hp>0 && p.team!==room.players[s.owner].team &&
        Math.abs(s.x-p.x)<25 && Math.abs(s.y-(p.y-45))<35);
      if(target){
        hit(room,room.players[s.owner],target,s.damage);
        room.projectiles.splice(i,1);
        continue;
      }
    }

    if(s.life<=0 || s.x<0 || s.x>850)room.projectiles.splice(i,1);
  }

  let winner=null;
  if(room.mode==="boss"){
    if(room.boss.hp<=0)winner=0;
    else if(!room.players.some(p=>p && p.team===0 && p.hp>0))winner=1;
  }else if(room.mode==="2v2"){
    const alive0=room.players.some(p=>p && p.team===0 && p.hp>0);
    const alive1=room.players.some(p=>p && p.team===1 && p.hp>0);
    if(!alive0)winner=1;
    if(!alive1)winner=0;
  }else{
    const alive=room.players.filter(p=>p && p.hp>0);
    if(alive.length<=1 && occupied(room)>1){
      winner=alive.length?room.players.indexOf(alive[0]):-1;
    }
  }

  if(winner!==null){
    room.running=false;
    broadcast(room,{type:"game-over",winner,mode:room.mode});
  }

  broadcast(room,{
    type:"state",
    players:room.players,
    projectiles:room.projectiles,
    boss:room.boss
  });
}

wss.on("connection",client=>{
  client.room=null;
  client.slot=null;

  client.on("message",raw=>{
    let msg;
    try{msg=JSON.parse(raw.toString());}catch(e){return;}

    if(msg.type==="create"){
      if(client.room)leave(client);
      const room=createRoom(client,msg);
      send(client,{type:"joined",code:room.code,slot:0,mode:room.mode});
      return;
    }

    if(msg.type==="join"){
      const room=rooms.get(String(msg.code||"").toUpperCase());
      if(!room || room.running || room.clients.length>=room.maxPlayers){
        send(client,{type:"error",message:"Sala inválida, cheia ou já iniciada."});
        return;
      }
      if(client.room)leave(client);
      const slot=openSlot(room);
      if(slot<0){
        send(client,{type:"error",message:"Não há vaga nesta sala."});
        return;
      }
      room.players[slot]=makePlayer([150,300,550,700][slot],slot===0||slot===1?0:1,false);
      room.clients.push(client);
      client.room=room.code;
      client.slot=slot;
      send(client,{type:"joined",code:room.code,slot,mode:room.mode});
      broadcast(room,{type:"player-joined",slot});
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

      if(room.mode==="ai" || room.mode==="tournament" || room.mode==="king"){
        room.players[1].weapon=Number(msg.aiWeapon)||0;
      }

      const humansReady=room.clients.every(c=>room.ready[c.slot]);
      if(humansReady && occupied(room)>=2){
        startRoom(room);
      }else{
        send(client,{type:"waiting"});
        broadcast(room,{type:"waiting-count",ready:room.clients.filter(c=>room.ready[c.slot]).length,total:room.clients.length});
      }
      return;
    }

    if(msg.type==="input"){
      if(!room.running)return;
      const k=msg.keys||{};
      room.inputs[slot]={left:!!k.left,right:!!k.right,jump:!!k.jump};
      return;
    }

    if(msg.type==="attack"){fire(room,slot);return;}
    if(msg.type==="special"){fire(room,slot,true);return;}
  });

  client.on("close",()=>{if(client.room)leave(client);});
});

setInterval(()=>{
  for(const room of rooms.values())updateRoom(room);
},33);

server.listen(PORT,"0.0.0.0",()=>{
  console.log("Stickman Fighters rodando na porta "+PORT);
});
