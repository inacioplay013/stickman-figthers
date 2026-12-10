
const http = require("http");
const fs = require("fs");
const path = require("path");
const WebSocket = require("ws");

const root = path.join(__dirname, "public");
const rooms = new Map();
const port = process.env.PORT || 3000;

const server = http.createServer((req, res) => {
  let p = decodeURIComponent((req.url || "/").split("?")[0]);
  if (p === "/") p = "/index.html";

  const file = path.join(root, p);

  if (!file.startsWith(root)) {
    res.statusCode = 403;
    return res.end("Forbidden");
  }

  fs.readFile(file, (err, data) => {
    if (err) {
      res.statusCode = 404;
      return res.end("Not found");
    }

    res.setHeader(
      "Content-Type",
      file.endsWith(".html")
        ? "text/html; charset=utf-8"
        : "text/plain"
    );

    res.end(data);
  });
});

const wss = new WebSocket.Server({ server });

const weapons = [
  { damage: 10, ranged: false },
  { damage: 16, ranged: false },
  { damage: 12, ranged: false },
  { damage: 17, ranged: false },
  { damage: 14, ranged: false },
  { damage: 13, ranged: false },
  { damage: 15, ranged: false },
  { damage: 13, ranged: false },
  { damage: 14, ranged: false },
  { damage: 14, ranged: false },
  { damage: 12, ranged: false },
  { damage: 15, ranged: false },
  { damage: 18, ranged: false },
  { damage: 8, ranged: true },
  { damage: 10, ranged: true },
  { damage: 13, ranged: true },
  { damage: 7, ranged: true },
  { damage: 35, ranged: true },
  { damage: 32, ranged: false }
];

function send(client, data) {
  if (client && client.readyState === WebSocket.OPEN) {
    client.send(JSON.stringify(data));
  }
}

function broadcast(room, data) {
  room.clients.forEach(client => send(client, data));
}

function makeCode() {
  let code;

  do {
    code = Math.random().toString(36).slice(2, 7).toUpperCase();
  } while (rooms.has(code));

  return code;
}

function createPlayer(slot, weapon) {
  return {
    x: slot === 0 ? 180 : 670,
    y: 290,
    vy: 0,
    hp: 100,
    dir: slot === 0 ? 1 : -1,
    weapon,
    grounded: true,
    attacking: false,
    animation: "idle",
    attackTimer: 0,
    attackCooldown: 0,
    specialCooldown: 0,
    invulnerable: 0,
    hitFlash: 0
  };
}

function createRoom() {
  return {
    clients: [],
    weapons: [null, null],
    players: null,
    inputs: [
      { left: false, right: false, jump: false },
      { left: false, right: false, jump: false }
    ],
    projectiles: [],
    running: false,
    isAI: false,
    aiTick: 0,
    lastUpdate: Date.now()
  };
}

function leave(client) {
  if (client.room == null) return;

  const roomId = client.room;
  const room = rooms.get(roomId);

  if (room) {
    room.clients = room.clients.filter(c => c !== client);

    if (room.isAI || room.clients.length === 0) {
      rooms.delete(roomId);
    } else {
      room.running = false;
      room.clients.forEach(c => {
        send(c, { type: "opponent-left" });
      });
    }
  }

  client.room = null;
  client.slot = null;
}

function publishState(room) {
  if (!room.running) return;

  broadcast(room, {
    type: "state",
    players: room.players,
    projectiles: room.projectiles
  });
}

function damagePlayer(room, attacker, damage) {
  const target = room.players[1 - attacker];

  if (!target || target.hp <= 0 || target.invulnerable > 0) return;

  target.hp = Math.max(0, target.hp - damage);
  target.invulnerable = 12;
  target.hitFlash = 10;
  target.animation = "hurt";
}

function attack(room, slot) {
  if (!room.running) return;

  const player = room.players[slot];

  if (!player || player.hp <= 0 || player.attackCooldown > 0) return;

  const weapon = weapons[player.weapon] || weapons[0];

  player.attackCooldown = 18;
  player.attackTimer = 12;
  player.attacking = true;
  player.animation = "attack";

  if (weapon.ranged) {
    const count = player.weapon === 16 ? 5 : 1;

    for (let i = 0; i < count; i++) {
      room.projectiles.push({
        x: player.x + player.dir * 25,
        y: player.y - 40,
        vx: player.dir * 8,
        vy: player.weapon === 16 ? (i - 2) * 1.2 : 0,
        owner: slot,
        damage: weapon.damage,
        life: 100
      });
    }

    return;
  }

  const enemy = room.players[1 - slot];
  const distance = Math.abs(enemy.x - player.x);
  const inFront = (enemy.x - player.x) * player.dir > 0;

  if (distance < 78 && inFront) {
    damagePlayer(room, slot, weapon.damage);
  }
}

function special(room, slot) {
  if (!room.running) return;

  const player = room.players[slot];

  if (!player || player.hp <= 0 || player.specialCooldown > 0) return;

  player.specialCooldown = 1350;
  player.animation = "special";

  const weapon = weapons[player.weapon] || weapons[0];

  if (weapon.ranged) {
    for (let i = -2; i <= 2; i++) {
      room.projectiles.push({
        x: player.x + player.dir * 25,
        y: player.y - 40,
        vx: player.dir * 8,
        vy: i * 1.4,
        owner: slot,
        damage: player.weapon === 17 ? 35 : 22,
        life: 100
      });
    }
  } else {
    const enemy = room.players[1 - slot];
    const distance = Math.abs(enemy.x - player.x);
    const inFront = (enemy.x - player.x) * player.dir > 0;

    if (distance < 155 && inFront) {
      damagePlayer(room, slot, 22);
    }
  }
}

// Inteligência artificial
function updateAI(room) {
  if (!room.isAI || !room.players) return;

  const bot = room.players[1];
  const human = room.players[0];

  if (!bot || !human || bot.hp <= 0 || human.hp <= 0) return;

  const distance = human.x - bot.x;
  const absoluteDistance = Math.abs(distance);

  // O robô olha na direção do jogador.
  bot.dir = distance >= 0 ? 1 : -1;

  // Persegue o jogador.
  room.inputs[1] = {
    left: distance < -65,
    right: distance > 65,
    jump: bot.grounded && absoluteDistance < 180 &&
      room.aiTick % 90 === 0
  };

  // Ataca quando está perto.
  if (absoluteDistance < 85 && bot.attackCooldown <= 0) {
    attack(room, 1);
  }

  // Usa habilidade especial ocasionalmente.
  if (
    absoluteDistance < 125 &&
    bot.specialCooldown <= 0 &&
    room.aiTick % 120 === 0
  ) {
    special(room, 1);
  }

  room.aiTick++;
}

function updateRoom(room) {
  if (!room.running || !room.players) return;

  const now = Date.now();
  const delta = Math.min(2, (now - room.lastUpdate) / 16.67);
  room.lastUpdate = now;

  // Atualiza as decisões da IA antes da movimentação.
  updateAI(room);

  room.players.forEach((player, slot) => {
    if (player.hp <= 0) {
      player.animation = "defeat";
      return;
    }

    const input = room.inputs[slot];
    const moving = input.left || input.right;

    if (input.left) {
      player.x -= 3.5 * delta;
      player.dir = -1;
    }

    if (input.right) {
      player.x += 3.5 * delta;
      player.dir = 1;
    }

    if (input.jump && player.grounded) {
      player.vy = -10;
      player.grounded = false;
      player.animation = "jump";
    }

    player.vy += 0.5 * delta;
    player.y += player.vy * delta;

    if (player.y >= 290) {
      player.y = 290;
      player.vy = 0;
      player.grounded = true;
    }

    player.x = Math.max(25, Math.min(825, player.x));

    if (player.attackCooldown > 0) player.attackCooldown -= delta;
    if (player.attackTimer > 0) player.attackTimer -= delta;
    if (player.specialCooldown > 0) player.specialCooldown -= delta;
    if (player.invulnerable > 0) player.invulnerable -= delta;
    if (player.hitFlash > 0) player.hitFlash -= delta;

    player.attacking = player.attackTimer > 0;

    if (player.hp > 0 && player.animation !== "hurt" && !player.attacking) {
      player.animation = !player.grounded
        ? "jump"
        : moving
          ? "run"
          : "idle";
    }

    if (player.animation === "hurt" && player.hitFlash <= 0) {
      player.animation = "idle";
    }
  });

  // Evita que os personagens fiquem um dentro do outro.
  const a = room.players[0];
  const b = room.players[1];

  if (Math.abs(a.x - b.x) < 42) {
    const direction = a.x < b.x ? -1 : 1;
    const overlap = 42 - Math.abs(a.x - b.x);

    a.x += direction * overlap / 2;
    b.x -= direction * overlap / 2;
  }

  // Atualiza os projéteis.
  room.projectiles.forEach(projectile => {
    projectile.x += projectile.vx * delta;
    projectile.y += projectile.vy * delta;
    projectile.life -= delta;

    const target = room.players[1 - projectile.owner];

    if (
      target &&
      target.hp > 0 &&
      Math.abs(projectile.x - target.x) < 25 &&
      Math.abs(projectile.y - (target.y - 40)) < 35
    ) {
      damagePlayer(room, projectile.owner, projectile.damage);
      projectile.life = 0;
    }
  });

  room.projectiles = room.projectiles.filter(p =>
    p.life > 0 && p.x > 0 && p.x < 850
  );

  publishState(room);

  if (room.players.some(p => p.hp <= 0)) {
    room.running = false;

    const winner = room.players[0].hp > 0 ? 0 : 1;

    broadcast(room, {
      type: "game-over",
      winner
    });
  }
}

setInterval(() => {
  rooms.forEach(updateRoom);
}, 33);

wss.on("connection", client => {
  client.room = null;
  client.slot = null;

  client.on("message", raw => {
    let message;

    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }

    // Sair da sala.
    if (message.type === "leave") {
      send(client, { type: "left" });
      leave(client);
      return;
    }

    // Criar sala normal.
    if (message.type === "create") {
      leave(client);

      const id = makeCode();
      const room = createRoom();

      room.clients.push(client);
      rooms.set(id, room);

      client.room = id;
      client.slot = 0;

      send(client, {
        type: "joined",
        code: id,
        slot: 0
      });

      return;
    }

    // Criar partida contra inteligência artificial.
    if (message.type === "create-ai") {
      leave(client);

      const id = makeCode();
      const room = createRoom();

      room.isAI = true;
      room.weapons[1] = 0;
      room.clients.push(client);

      rooms.set(id, room);

      client.room = id;
      client.slot = 0;

      send(client, {
        type: "joined",
        code: id,
        slot: 0,
        ai: true
      });

      return;
    }

    // Entrar em sala de outro jogador.
    if (message.type === "join") {
      const id = String(message.code || "").toUpperCase();
      const room = rooms.get(id);

      if (!room) {
        return send(client, {
          type: "error",
          message: "Sala não encontrada."
        });
      }

      if (room.clients.length >= 2 || room.running || room.isAI) {
        return send(client, {
          type: "error",
          message: "Sala cheia."
        });
      }

      leave(client);

      room.clients.push(client);
      client.room = id;
      client.slot = 1;

      send(client, {
        type: "joined",
        code: id,
        slot: 1
      });

      send(room.clients[0], { type: "opponent-joined" });
      return;
    }

    const room = rooms.get(client.room);

    if (!room || client.slot === null) return;

    // Começar partida.
    if (message.type === "start") {
      const weapon = Math.max(
        0,
        Math.min(18, Number(message.weapon) || 0)
      );

      room.weapons[client.slot] = weapon;

      if (room.isAI || room.weapons.every(value => value !== null)) {
        room.players = [
          createPlayer(0, room.weapons[0]),
          createPlayer(1, room.weapons[1])
        ];

        room.inputs = [
          { left: false, right: false, jump: false },
          { left: false, right: false, jump: false }
        ];

        room.projectiles = [];
        room.aiTick = 0;
        room.running = true;
        room.lastUpdate = Date.now();

        broadcast(room, {
          type: "start",
          weapons: room.weapons
        });

        publishState(room);
      } else {
        send(client, { type: "waiting" });
      }

      return;
    }

    // Receber controles do jogador.
    if (message.type === "input" && room.running) {
      const keys = message.keys || {};

      room.inputs[client.slot] = {
        left: !!keys.left,
        right: !!keys.right,
        jump: !!keys.jump
      };

      return;
    }

    if (message.type === "attack") {
      attack(room, client.slot);
      return;
    }

    if (message.type === "special") {
      special(room, client.slot);
    }
  });

  client.on("close", () => leave(client));
});

server.listen(port, () => {
  console.log("Stickman Fighters Online na porta " + port);
});

