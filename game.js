const canvas = document.getElementById("game-canvas");
const ctx = canvas.getContext("2d");
const arenaWrap = document.getElementById("arena-wrap");

const scoreboardEl = document.getElementById("scoreboard");
const endlessToggle = document.getElementById("endless-toggle");
const overlayEl = document.getElementById("overlay");
const overlayTitleEl = document.getElementById("overlay-title");
const overlayTextEl = document.getElementById("overlay-text");
const restartBtn = document.getElementById("restart-btn");

const RADIUS = 16;
const HEX_SIZE = 34;
const STEP_INTERVAL = 0.22;

const HEX_DIRS = [
  { q: 1, r: 0, angle: 0 },
  { q: 1, r: -1, angle: -Math.PI / 3 },
  { q: 0, r: -1, angle: (-2 * Math.PI) / 3 },
  { q: -1, r: 0, angle: Math.PI },
  { q: -1, r: 1, angle: (2 * Math.PI) / 3 },
  { q: 0, r: 1, angle: Math.PI / 3 },
];

function keyOf(q, r) {
  return `${q},${r}`;
}

function inBounds(q, r) {
  const s = -q - r;
  return Math.max(Math.abs(q), Math.abs(r), Math.abs(s)) <= RADIUS;
}

function hexToWorld(q, r) {
  const x = HEX_SIZE * Math.sqrt(3) * (q + r / 2);
  const y = HEX_SIZE * 1.5 * r;
  return { x, y };
}

function buildBoard() {
  const coords = [];
  for (let q = -RADIUS; q <= RADIUS; q++) {
    const r1 = Math.max(-RADIUS, -q - RADIUS);
    const r2 = Math.min(RADIUS, -q + RADIUS);
    for (let r = r1; r <= r2; r++) {
      coords.push({ q, r, key: keyOf(q, r) });
    }
  }
  return coords;
}

const BOARD = buildBoard();
const BOARD_KEYS = new Set(BOARD.map((c) => c.key));

let viewW = 1280;
let viewH = 720;
let ownerMap = new Map();
let trailMap = new Map();
let players = [];
let stepAccumulator = 0;
let roundOver = false;
let lastTime = 0;
let desiredDirIndex = 0;
let camX = 0;
let camY = 0;
let respawnQueue = [];

function resizeCanvas() {
  const rect = arenaWrap.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  viewW = Math.max(320, rect.width);
  viewH = Math.max(240, rect.height);
  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(viewH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function createPlayer(id, name, color, q, r, dirIndex, isBot) {
  return {
    id,
    name,
    color,
    q,
    r,
    prevQ: q,
    prevR: r,
    dirIndex,
    renderAngle: HEX_DIRS[dirIndex].angle,
    trail: [],
    alive: true,
    isBot,
  };
}

function starterHexKeys(q, r, radius = 1) {
  const keys = [];
  for (const cell of BOARD) {
    const dq = cell.q - q;
    const dr = cell.r - r;
    const ds = -dq - dr;
    if (Math.max(Math.abs(dq), Math.abs(dr), Math.abs(ds)) <= radius) {
      keys.push(cell.key);
    }
  }
  return keys;
}

function seedTerritory(player, radius = 1, overwriteOwned = false) {
  for (const k of starterHexKeys(player.q, player.r, radius)) {
    if (overwriteOwned || !ownerMap.has(k)) {
      ownerMap.set(k, player.id);
    }
  }
}

function findSpawnCell(avoidPlayers) {
  const isClear = (cell, requireUnowned, requireNoTrails, minDist) => {
    const distEdge = Math.max(Math.abs(cell.q), Math.abs(cell.r), Math.abs(-cell.q - cell.r));
    if (distEdge > RADIUS - 3) return false;

    const nearKart = avoidPlayers.some(
      (p) => p.alive && Math.hypot(p.q - cell.q, p.r - cell.r) < minDist
    );
    if (nearKart) return false;

    const ring = starterHexKeys(cell.q, cell.r, 1);
    if (requireNoTrails && ring.some((k) => trailMap.has(k))) return false;
    if (requireUnowned && ring.some((k) => ownerMap.has(k))) return false;
    return true;
  };

  const tiers = [
    [true, true, 5],
    [false, true, 4],
    [false, false, 2],
  ];

  for (const [requireUnowned, requireNoTrails, minDist] of tiers) {
    const candidates = BOARD.filter((c) => isClear(c, requireUnowned, requireNoTrails, minDist));
    if (candidates.length > 0) {
      return candidates[Math.floor(Math.random() * candidates.length)];
    }
  }
  return { q: 0, r: 0 };
}

function resetGame() {
  ownerMap = new Map();
  trailMap = new Map();
  respawnQueue = [];
  stepAccumulator = 0;
  roundOver = false;
  desiredDirIndex = 0;
  overlayEl.classList.add("hidden");

  players = [
    createPlayer(0, "You", "#38bdf8", -7, 4, 0, false),
    createPlayer(1, "Bot A", "#fb923c", 7, -4, 3, true),
    createPlayer(2, "Bot B", "#c084fc", 0, -9, 5, true),
    createPlayer(3, "Bot C", "#4ade80", 0, 9, 2, true),
    createPlayer(4, "Bot D", "#facc15", -9, -2, 0, true),
    createPlayer(5, "Bot E", "#f472b6", 9, 2, 3, true),
  ];

  for (const p of players) {
    seedTerritory(p, 1, true);
  }

  const startPos = hexToWorld(players[0].q, players[0].r);
  camX = startPos.x;
  camY = startPos.y;
  renderScoreboard();
}

function eliminatePlayer(victim) {
  if (!victim.alive) return;
  victim.alive = false;
  for (const k of victim.trail) {
    if (trailMap.get(k) === victim.id) trailMap.delete(k);
  }
  victim.trail = [];
  for (const [k, ownerId] of ownerMap.entries()) {
    if (ownerId === victim.id) ownerMap.delete(k);
  }

  if (victim.isBot && endlessToggle.checked) {
    respawnQueue.push({ id: victim.id, timer: 3.5 });
  }
}

function captureEnclosedRegion(player) {
  for (const k of player.trail) {
    ownerMap.set(k, player.id);
    if (trailMap.get(k) === player.id) trailMap.delete(k);
  }
  player.trail = [];

  const blocked = new Set();
  for (const [k, ownerId] of ownerMap.entries()) {
    if (ownerId === player.id) blocked.add(k);
  }

  const outside = new Set();
  const queue = [];

  for (const cell of BOARD) {
    if (blocked.has(cell.key)) continue;
    const isEdge = HEX_DIRS.some((d) => !inBounds(cell.q + d.q, cell.r + d.r));
    if (isEdge) {
      outside.add(cell.key);
      queue.push(cell);
    }
  }

  while (queue.length > 0) {
    const curr = queue.shift();
    for (const d of HEX_DIRS) {
      const nq = curr.q + d.q;
      const nr = curr.r + d.r;
      const nk = keyOf(nq, nr);
      if (!BOARD_KEYS.has(nk) || blocked.has(nk) || outside.has(nk)) continue;
      outside.add(nk);
      queue.push({ q: nq, r: nr, key: nk });
    }
  }

  for (const cell of BOARD) {
    if (!blocked.has(cell.key) && !outside.has(cell.key)) {
      ownerMap.set(cell.key, player.id);
    }
  }
}

function chooseBotDirection(bot) {
  const validDirs = [];
  for (let i = 0; i < HEX_DIRS.length; i++) {
    const d = HEX_DIRS[i];
    const nq = bot.q + d.q;
    const nr = bot.r + d.r;
    if (!inBounds(nq, nr)) continue;
    const nk = keyOf(nq, nr);
    let score = 0;

    const ownsCell = ownerMap.get(nk) === bot.id;
    if (bot.trail.length >= 6 && ownsCell) score += 55;
    if (bot.trail.length < 5 && !ownsCell) score += 12;
    if (i === bot.dirIndex) score += 12;
    score += Math.random() * 14;
    validDirs.push({ i, score });
  }
  validDirs.sort((a, b) => b.score - a.score);
  return validDirs.length ? validDirs[0].i : bot.dirIndex;
}

function processRespawns(dt) {
  if (!endlessToggle.checked || respawnQueue.length === 0) return;
  const remaining = [];
  for (const entry of respawnQueue) {
    entry.timer -= dt;
    if (entry.timer <= 0) {
      const bot = players[entry.id];
      if (bot && !bot.alive) {
        const spot = findSpawnCell(players);
        bot.q = spot.q;
        bot.r = spot.r;
        bot.prevQ = spot.q;
        bot.prevR = spot.r;
        bot.dirIndex = Math.floor(Math.random() * HEX_DIRS.length);
        bot.renderAngle = HEX_DIRS[bot.dirIndex].angle;
        bot.trail = [];
        bot.alive = true;
        seedTerritory(bot, 1, false);
      }
    } else {
      remaining.push(entry);
    }
  }
  respawnQueue = remaining;
}

function isFacing(attacker, target) {
  const dir = HEX_DIRS[attacker.dirIndex];
  return attacker.prevQ + dir.q === target.q && attacker.prevR + dir.r === target.r;
}

function resolveHeadCollisions() {
  const alive = players.filter((p) => p.alive);
  const toEliminate = new Set();

  for (let i = 0; i < alive.length; i++) {
    for (let j = i + 1; j < alive.length; j++) {
      const a = alive[i];
      const b = alive[j];
      if (a.q !== b.q || a.r !== b.r) continue;

      const aHitsB = isFacing(a, b);
      const bHitsA = isFacing(b, a);

      if (aHitsB && !bHitsA) {
        toEliminate.add(b.id);
      } else if (bHitsA && !aHitsB) {
        toEliminate.add(a.id);
      } else {
        toEliminate.add(a.id);
        toEliminate.add(b.id);
      }
    }
  }

  for (const id of toEliminate) {
    const victim = players[id];
    if (victim && victim.alive) {
      eliminatePlayer(victim);
    }
  }
}

function stepSimulation() {
  if (roundOver) return;

  for (const p of players) {
    if (!p.alive) continue;
    p.prevQ = p.q;
    p.prevR = p.r;

    const dirIdx = p.isBot ? chooseBotDirection(p) : desiredDirIndex;
    const dir = HEX_DIRS[dirIdx];
    const nq = p.q + dir.q;
    const nr = p.r + dir.r;

    // Bounce/turn inside the border instead of dying
    if (!inBounds(nq, nr)) {
      p.dirIndex = (dirIdx + 3) % HEX_DIRS.length;
      continue;
    }

    p.dirIndex = dirIdx;
    p.q = nq;
    p.r = nr;
    const nk = keyOf(nq, nr);

    // Crossing a rival's trail cuts their trail, never eliminates them
    const trailOwnerId = trailMap.get(nk);
    if (trailOwnerId !== undefined && trailOwnerId !== p.id) {
      const rival = players[trailOwnerId];
      if (rival) {
        rival.trail = rival.trail.filter((k) => {
          if (trailMap.get(k) === rival.id) trailMap.delete(k);
          return false;
        });
      }
    }

    if (ownerMap.get(nk) === p.id) {
      if (p.trail.length > 0) {
        captureEnclosedRegion(p);
      }
    } else if (!p.trail.includes(nk)) {
      p.trail.push(nk);
      trailMap.set(nk, p.id);
    }
  }

  // Only rival head-on hits can eliminate a player
  resolveHeadCollisions();

  renderScoreboard();
  const human = players[0];
  const aliveBots = players.slice(1).filter((p) => p.alive).length;

  if (!human.alive) {
    roundOver = true;
    const pct = Math.round((territoryCounts()[0] / BOARD.length) * 100);
    overlayTitleEl.textContent = "Head-On Knockout";
    overlayTextEl.textContent = `A rival hit you head-on. You finished with ${pct}% territory.`;
    overlayEl.classList.remove("hidden");
  } else if (!endlessToggle.checked && aliveBots === 0) {
    roundOver = true;
    const pct = Math.round((territoryCounts()[0] / BOARD.length) * 100);
    overlayTitleEl.textContent = "Region Dominated";
    overlayTextEl.textContent = `You controlled ${pct}% of the hex arena.`;
    overlayEl.classList.remove("hidden");
  }
}

function territoryCounts() {
  const counts = Object.fromEntries(players.map((p) => [p.id, 0]));
  for (const ownerId of ownerMap.values()) {
    if (ownerId in counts) counts[ownerId] += 1;
  }
  return counts;
}

function renderScoreboard() {
  const counts = territoryCounts();
  scoreboardEl.innerHTML = players
    .map((p) => {
      const pct = Math.round((counts[p.id] / BOARD.length) * 100);
      const status = p.alive ? `${pct}%` : "OUT";
      return `<div class="chip"><span class="swatch" style="background:${p.color}"></span><strong>${p.name}</strong><span>${status}</span></div>`;
    })
    .join("");
}

function drawHex(cx, cy, radius, fill, stroke, lineWidth = 1) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    const x = cx + radius * Math.cos(angle);
    const y = cy + radius * Math.sin(angle);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function shortestAngleDiff(from, to) {
  let diff = (to - from + Math.PI) % (Math.PI * 2);
  if (diff < 0) diff += Math.PI * 2;
  return diff - Math.PI;
}

function draw(alpha) {
  ctx.clearRect(0, 0, viewW, viewH);

  const focusPlayer = players[0]?.alive ? players[0] : players.find((p) => p.alive);
  if (focusPlayer) {
    const a = hexToWorld(focusPlayer.prevQ, focusPlayer.prevR);
    const b = hexToWorld(focusPlayer.q, focusPlayer.r);
    const targetX = a.x + (b.x - a.x) * alpha;
    const targetY = a.y + (b.y - a.y) * alpha;
    camX += (targetX - camX) * 0.18;
    camY += (targetY - camY) * 0.18;
  }

  const offsetX = viewW / 2 - camX;
  const offsetY = viewH / 2 - camY;

  for (const cell of BOARD) {
    const world = hexToWorld(cell.q, cell.r);
    const sx = world.x + offsetX;
    const sy = world.y + offsetY;
    if (
      sx < -HEX_SIZE * 2 ||
      sx > viewW + HEX_SIZE * 2 ||
      sy < -HEX_SIZE * 2 ||
      sy > viewH + HEX_SIZE * 2
    ) {
      continue;
    }

    const ownerId = ownerMap.get(cell.key);
    const trailId = trailMap.get(cell.key);

    let fill = "#111c33";
    let stroke = "#293b5f";
    if (ownerId !== undefined && players[ownerId]) {
      fill = `${players[ownerId].color}78`;
      stroke = players[ownerId].color;
    }
    if (trailId !== undefined && players[trailId]) {
      fill = `${players[trailId].color}d9`;
      stroke = "#f8fafc";
    }
    drawHex(sx, sy, HEX_SIZE - 1.4, fill, stroke, trailId !== undefined ? 1.6 : 1);
  }

  for (const p of players) {
    if (!p.alive) continue;
    const a = hexToWorld(p.prevQ, p.prevR);
    const b = hexToWorld(p.q, p.r);
    const wx = a.x + (b.x - a.x) * alpha;
    const wy = a.y + (b.y - a.y) * alpha;
    const sx = wx + offsetX;
    const sy = wy + offsetY;

    const targetAngle = HEX_DIRS[p.dirIndex].angle;
    p.renderAngle += shortestAngleDiff(p.renderAngle, targetAngle) * 0.35;

    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(p.renderAngle);

    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.roundRect(-16, -11, 32, 22, 6);
    ctx.fill();

    ctx.lineWidth = 2;
    ctx.strokeStyle = "#0f172a";
    ctx.stroke();

    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(9, -4, 7, 8);
    ctx.restore();
  }
}

function loop(timestamp) {
  if (!lastTime) lastTime = timestamp;
  const dt = Math.min((timestamp - lastTime) / 1000, 0.05);
  lastTime = timestamp;

  processRespawns(dt);

  if (!roundOver) {
    stepAccumulator += dt;
    while (stepAccumulator >= STEP_INTERVAL) {
      stepAccumulator -= STEP_INTERVAL;
      stepSimulation();
    }
  }

  const alpha = roundOver ? 1 : stepAccumulator / STEP_INTERVAL;
  draw(alpha);
  requestAnimationFrame(loop);
}

function steerTowardVector(vx, vy) {
  let bestIdx = desiredDirIndex;
  let bestDot = -Infinity;
  for (let i = 0; i < HEX_DIRS.length; i++) {
    const a = HEX_DIRS[i].angle;
    const dot = Math.cos(a) * vx + Math.sin(a) * vy;
    if (dot > bestDot) {
      bestDot = dot;
      bestIdx = i;
    }
  }
  desiredDirIndex = bestIdx;
}

window.addEventListener("resize", resizeCanvas);
window.addEventListener("keydown", (e) => {
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
    e.preventDefault();
  }
  let vx = 0;
  let vy = 0;
  if (e.code === "KeyW" || e.code === "ArrowUp") vy -= 1;
  if (e.code === "KeyS" || e.code === "ArrowDown") vy += 1;
  if (e.code === "KeyA" || e.code === "ArrowLeft") vx -= 1;
  if (e.code === "KeyD" || e.code === "ArrowRight") vx += 1;
  if (vx !== 0 || vy !== 0) steerTowardVector(vx, vy);
});

restartBtn.addEventListener("click", resetGame);

resizeCanvas();
resetGame();
requestAnimationFrame(loop);