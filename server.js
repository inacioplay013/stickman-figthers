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

  if(!full.startsWith(ROOT + path.sep) && full !== path.join(ROOT,"index.html")){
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
      ".js":"text/javascript; charset=utf-8",
      ".css":"text/css; charset=utf-8",
      ".png":"image/png",
      ".jpg":"image/jpeg",
      ".jpeg":"image/jpeg"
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
  room.clients.forEach(client=>send(client,data));
}

function makePlayer(x,team,bot=false){
  return {
    x,y:300,vx:0,vy:0,hp:100,
    dir:x<425?1:-1,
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
  const allowed=["online","ai","2v2","boss","tournament","king"];
  const mode=allowed.includes(msg.mode)?msg.mode:"online";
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
    const ally=Math.min(1,Math.max(0,Number(msg.allyBots)||0));
    const enemy=Math.min(2,Math.max(0,Number(msg.enemyBots)||0));
    if(ally)room.players[1]=makePlayer(300,0,true);
    if(enemy>=1)room.players[2]=makePlayer(550,1,true);
    if(enemy>=2)room.players[3]=makePlayer(700,1,true);
  }

  if(mode==="boss"){
    const allies=Math.min(1,Math.max(0,Number(msg.allyBots)||0));
    if(allies)room.players[1]=makePlayer(300,0,true);
  }

  rooms.set(room.code,room);
  return room;
}

function getRoom(client){
  return client.room ? rooms.get(client.room) : null;
}

function leave(client){
  const room=getRoom(client);
  if(!room)return;

  const oldSlot=client.slot;
  if(oldSlot!==null && room.players[oldSlot] && !room.players[oldSlot].bot){
    room.players[oldSlot]=null;
    room.ready[oldSlot]=false;
    room.inputs[oldSlot]={left:false,right:false,jump:false};
  }

  room.clients=room.clients.filter(c=>c!==client);
  client.room=null;
  client.slot=null;

  if(room.clients.length===0){
    rooms.delete(room.code);
  }else{
    broadcast(room,{type:"player-left",slot:oldSlot});
  }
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

  room.players.forEach((player,i)=>{
    if(!player)return;
    player.hp=100;
    player.x=[150,300,550,700][i];
    player.y=300;
    player.vx=0;
    player.vy=0;
    player.grounded=true;
    player.attackCooldown=0;
    player.specialCooldown=0;
    player.attackTimer=0;
    player.hitFlash=0;
    player.burn=0;
    player.animation="idle";
    player.dir=(i===0 || (room.mode==="2v2" && player.team===0))?1:-1;
  });

  if(room.boss){
    room.boss.hp=room.boss.maxHp;
    room.boss.cooldown=0;
  }

  broadcast(room,{type:"start",mode:room.mode});
}

function enemies(room,slot){
  const player=room.players[slot];
  if(!player)return [];
  return room.players
    .map((p,i)=>({p,i}))
    .filter(item=>item.p && item.p.hp>0 && item.i!==slot &&
      room.mode!=="boss" && item.p.team!==player.team);
}

function nearestEnemy(room,slot){
  const list=enemies(room,slot);
  list.sort((a,b)=>
    Math.abs(a.p.x-room.players[slot].x)-Math.abs(b.p.x-room.players[slot].x)
  );
  return list[0]||null;
}

function hit(room,attacker,target,damage){
  if(!target || target.hp<=0)return;
  target.hp=Math.max(0,target.hp-damage);
  target.hitFlash=8;
  if(attacker.weapon===19)target.burn=100;
}

function fire(room,slot,special=false){
  const player=room.players[slot];
  if(!room.running || !player || player.hp<=0)return;

  if(special){
    if(player.specialCooldown>0)return;
    player.specialCooldown=1350;
  }else{
    if(player.attackCooldown>0)return;
    player.attackCooldown=player.bot?55:18;
  }

  const weapon=weapons[player.weapon]||weapons[0];
  const direction=player.dir < 0 ? -1 : 1;
  player.dir=direction;
  player.attackTimer=12;
  player.animation=special?"special":"attack";

  const damage=special?Math.round(weapon.damage*1.6):weapon.damage;

  if(weapon.speed>0){
    room.projectiles.push({
      x:player.x+direction*25,
      y:player.y-45,
      vx:direction*weapon.speed*(special?1.3:1),
      damage,
      owner:slot,
      life:weapon.fire?35:90,
      size:weapon.fire?12:7,
      fire:!!weapon.fire
    });
    return;
  }

  if(room.mode==="boss"){
    const boss=room.boss;
    const dx=boss.x-player.x;
    const inFront=dx===0 || Math.sign(dx)===direction;
    if(inFront && Math.abs(dx)<=weapon.range+35){
      boss.hp=Math.max(0,boss.hp-damage);
    }
    return;
  }

  const target=nearestEnemy(room,slot);
  if(!target)return;

  const dx=target.p.x-player.x;
  const inFront=dx===0 || Math.sign(dx)===direction;
  if(inFront && Math.abs(dx)<=weapon.range){
    hit(room,player,target.p,damage);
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
      const dx=room.boss.x-bot.x;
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
    const distance=Math.abs(dx);
    const weapon=weapons[bot.weapon]||weapons[0];
    bot.dir=dx>=0?1:-1;
    const desired=weapon.speed>0?210:Math.min(weapon.range-5,70);

    if(distance>desired+10)bot.vx=bot.dir*cfg.speed;
    else if(weapon.speed>0 && distance<130)bot.vx=-bot.dir*1.2;
    else bot.vx=0;

    if(distance<=weapon.range+30 && bot.attackCooldown<=0){
      fire(room,i);
      bot.attackCooldown=cfg.delay;
    }

    if(distance<weapon.range+60 && bot.specialCooldown<=0 && room.aiTick%300===0){
      fire(room,i,true);
    }
  });
}

function updateRoom(room){
  if(!room.running)return;
  updateBots(room);

  room.players.forEach((player,i)=>{
    if(!player || player.hp<=0)return;
    const input=room.inputs[i]||{};

    if(!player.bot){
      player.vx=0;

      if(input.left && !input.right){
        player.vx=-3.4;
        player.dir=-1;
      }else if(input.right && !input.left){
        player.vx=3.4;
        player.dir=1;
      }

      if(input.jump && player.grounded){
        player.vy=-11;
        player.grounded=false;
      }
    }else{
      if(player.vx<0)player.dir=-1;
      else if(player.vx>0)player.dir=1;
    }

    player.x+=player.vx;
    player.y+=player.vy;
    player.vy+=0.55;

    if(player.y>=300){
      player.y=300;
      player.vy=0;
      player.grounded=true;
    }

    player.x=Math.max(25,Math.min(825,player.x));

    if(player.vx!==0 && player.attackTimer<=0)player.animation="run";
    else if(player.attackTimer<=0)player.animation=player.grounded?"idle":"jump";

    if(player.attackCooldown>0)player.attackCooldown--;
    if(player.specialCooldown>0)player.specialCooldown--;
    if(player.attackTimer>0)player.attackTimer--;
    if(player.hitFlash>0)player.hitFlash--;

    if(player.burn>0){
      player.burn--;
      if(player.burn%20===0)player.hp=Math.max(0,player.hp-1);
    }
  });

  if(room.boss && room.boss.hp>0){
    room.boss.cooldown--;
    if(room.boss.cooldown<=0){
      room.boss.cooldown=65;
      room.players.forEach(player=>{
        if(player && player.hp>0 && Math.abs(player.x-room.boss.x)<230){
          player.hp=Math.max(0,player.hp-5);
          player.hitFlash=8;
        }
      });
    }
  }

  for(let i=room.projectiles.length-1;i>=0;i--){
    const shot=room.projectiles[i];
    shot.x+=shot.vx;
    shot.life--;

    if(room.mode==="boss"){
      if(room.boss && Math.abs(shot.x-room.boss.x)<45){
        room.boss.hp=Math.max(0,room.boss.hp-shot.damage);
        room.projectiles.splice(i,1);
        continue;
      }
    }else{
      const owner=room.players[shot.owner];
      const target=room.players.find((player,j)=>
        player && owner && j!==shot.owner &&
        player.hp>0 && player.team!==owner.team &&
        Math.abs(shot.x-player.x)<25 &&
        Math.abs(shot.y-(player.y-45))<35
      );

      if(target){
        hit(room,owner,target,shot.damage);
        room.projectiles.splice(i,1);
        continue;
      }
    }

    if(shot.life<=0 || shot.x<0 || shot.x>850){
      room.projectiles.splice(i,1);
    }
  }

  let winner=null;

  if(room.mode==="boss"){
    if(room.boss.hp<=0)winner=0;
    else if(!room.players.some(p=>p && p.team===0 && p.hp>0))winner=1;
  }else if(room.mode==="2v2"){
    const team0=room.players.some(p=>p && p.team===0 && p.hp>0);
    const team1=room.players.some(p=>p && p.team===1 && p.hp>0);
    if(!team0)winner=1;
    else if(!team1)winner=0;
  }else{
    const alive=room.players
      .map((p,i)=>({p,i}))
      .filter(item=>item.p && item.p.hp>0);
    if(alive.length<=1 && occupied(room)>1){
      winner=alive.length?alive[0].i:-1;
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
    try{
      msg=JSON.parse(raw.toString());
    }catch(error){
      return;
    }

    if(msg.type==="create"){
      if(client.room)leave(client);
      const room=createRoom(client,msg);
      send(client,{type:"joined",code:room.code,slot:0,mode:room.mode});
      return;
    }

    if(msg.type==="join"){
      const code=String(msg.code||"").toUpperCase();
      const room=rooms.get(code);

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

      const team=(room.mode==="2v2" && (slot===0 || slot===1))?0:1;
      room.players[slot]=makePlayer([150,300,550,700][slot],team,false);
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
    if(!room || client.slot===null)return;
    const slot=client.slot;

    if(msg.type==="start"){
      if(room.running)return;

      const weapon=Number(msg.weapon);
      if(!Number.isInteger(weapon) || !weapons[weapon]){
        send(client,{type:"error",message:"Arma inválida."});
        return;
      }

      if(!room.players[slot])return;
      room.players[slot].weapon=weapon;
      room.ready[slot]=true;

      if(room.mode==="ai" || room.mode==="tournament" || room.mode==="king"){
        const aiWeapon=Number(msg.aiWeapon);
        room.players[1].weapon=Number.isInteger(aiWeapon)&&weapons[aiWeapon]?aiWeapon:0;
      }

      const humansReady=room.clients.length>0 && room.clients.every(c=>room.ready[c.slot]);
      const enoughPlayers=occupied(room)>=2;

      if(humansReady && enoughPlayers){
        startRoom(room);
      }else{
        send(client,{type:"waiting"});
        broadcast(room,{
          type:"waiting-count",
          ready:room.clients.filter(c=>room.ready[c.slot]).length,
          total:room.clients.length
        });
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
  for(const room of rooms.values()){
    updateRoom(room);
  }
},33);

server.listen(PORT,"0.0.0.0",()=>{
  console.log("Stickman Fighters rodando na porta "+PORT);
});
