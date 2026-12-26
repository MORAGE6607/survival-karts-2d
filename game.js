const canvas = document.getElementById("game-canvas");
const ctx = canvas.getContext("2d");

const scoreboardEl = document.getElementById("scoreboard");
const overlayEl = document.getElementById("overlay");
const overlayTitleEl = document.getElementById("overlay-title");
const overlayTextEl = document.getElementById("overlay-text");
const restartBtn = document.getElementById("restart-btn");

// Bigger map + slower, easier-to-read movement
const RADIUS = 16;
const HEX_SIZE = 28;
const STEP_INTERVAL = 0.26;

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

let ownerMap = new Map();
let trailMap = new Map();
let players = [];
let stepAccumulator = 0;
let roundOver = false;
let lastTime = 0;
let desiredDirIndex = 0;
let camX = 0;
let camY = 0;

function createPlayer(id, name, color, q, r, dirIndex, isBot) {
  return {
    id,
    name,
    color,
    q,
    r,
    dirIndex,
    trail: [],
    alive: true,
    isBot,
  };
}

function seedTerritory(player, radius = 1) {
  for (const cell of BOARD) {
    const dq = cell.q - player.q;
    const dr = cell.r - player.r;
    const ds = -dq - dr;
    if (Math.max(Math.abs(dq), Math.abs(dr), Math.abs(ds)) <= radius) {
      ownerMap.set(cell.key, player.id);
    }
  }
}

function resetGame() {
  ownerMap = new Map();
  trailMap = new Map();
  stepAccumulator = 0;
  roundOver = false;
  desiredDirIndex = 0;
  overlayEl.classList.add("hidden");

  players = [
    createPlayer(0, "You", "#38bdf8", -7, 4, 0, false),
    createPlayer(1, "Bot A", "#f97316", 7, -4, 3, true),
    createPlayer(2, "Bot B", "#a855f7", 0, -9, 5, true),
    createPlayer(3, "Bot C", "#22c55e", 0, 9, 2, true),
    createPlayer(4, "Bot D", "#eab308", -9, -2, 0, true),
    createPlayer(5, "Bot E", "#ec4899", 9, 2, 3, true),
  ];

  for (const p of players) {
    seedTerritory(p, 1);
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
    const hitsOwnTrail = trailMap.get(nk) === bot.id;
    let score = hitsOwnTrail ? -200 : 0;

    const ownsCell = ownerMap.get(nk) === bot.id;
    if (bot.trail.length >= 6 && ownsCell) score += 50;
    if (bot.trail.length < 5 && !ownsCell) score += 12;
    if (i === bot.dirIndex) score += 10;
    score += Math.random() * 14;
    validDirs.push({ i, score });
  }
  validDirs.sort((a, b) => b.score - a.score);
  return validDirs.length ? validDirs[0].i : bot.dirIndex;
}

function stepSimulation() {
  if (roundOver) return;

  for (const p of players) {
    if (!p.alive) continue;
    const dirIdx = p.isBot ? chooseBotDirection(p) : desiredDirIndex;
    const dir = HEX_DIRS[dirIdx];
    const nq = p.q + dir.q;
    const nr = p.r + dir.r;

    if (!inBounds(nq, nr)) {
      if (p.isBot) {
        p.dirIndex = (dirIdx + 1) % HEX_DIRS.length;
      } else {
        eliminatePlayer(p);
      }
      continue;
    }

    p.dirIndex = dirIdx;
    p.q = nq;
    p.r = nr;
    const nk = keyOf(nq, nr);

    const trailOwnerId = trailMap.get(nk);
    if (trailOwnerId !== undefined) {
      const target = players[trailOwnerId];
      if (target && target.alive) {
        eliminatePlayer(target);
        if (target.id === p.id) continue;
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

  renderScoreboard();
  const alivePlayers = players.filter((p) => p.alive);
  const human = players[0];

  if (!human.alive || alivePlayers.length <= 1) {
    roundOver = true;
    const counts = territoryCounts();
    const humanPct = Math.round((counts[0] / BOARD.length) * 100);
    if (human.alive && alivePlayers.length === 1) {
      overlayTitleEl.textContent = "Region Dominated";
      overlayTextEl.textContent = `You controlled ${humanPct}% of the hex arena.`;
    } else {
      const winner = alivePlayers[0];
      overlayTitleEl.textContent = "Eliminated";
      overlayTextEl.textContent = winner
        ? `${winner.name} took the round. You finished with ${humanPct}% territory.`
        : "Everyone fell out of bounds.";
    }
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

function draw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const focusPlayer = players[0]?.alive ? players[0] : players.find((p) => p.alive);
  if (focusPlayer) {
    const target = hexToWorld(focusPlayer.q, focusPlayer.r);
    camX += (target.x - camX) * 0.12;
    camY += (target.y - camY) * 0.12;
  }

  const offsetX = canvas.width / 2 - camX;
  const offsetY = canvas.height / 2 - camY;

  for (const cell of BOARD) {
    const world = hexToWorld(cell.q, cell.r);
    const sx = world.x + offsetX;
    const sy = world.y + offsetY;
    if (sx < -HEX_SIZE * 2 || sx > canvas.width + HEX_SIZE * 2 || sy < -HEX_SIZE * 2 || sy > canvas.height + HEX_SIZE * 2) {
      continue;
    }

    const ownerId = ownerMap.get(cell.key);
    const trailId = trailMap.get(cell.key);

    let fill = "#0f172a";
    if (ownerId !== undefined && players[ownerId]) {
      fill = `${players[ownerId].color}55`;
    }
    if (trailId !== undefined && players[trailId]) {
      fill = `${players[trailId].color}bb`;
    }
    drawHex(sx, sy, HEX_SIZE - 1.2, fill, "#334155", 1);
  }

  for (const p of players) {
    if (!p.alive) continue;
    const world = hexToWorld(p.q, p.r);
    const sx = world.x + offsetX;
    const sy = world.y + offsetY;

    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(HEX_DIRS[p.dirIndex].angle);

    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.roundRect(-13, -9, 26, 18, 5);
    ctx.fill();

    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(7, -3, 6, 6);
    ctx.restore();
  }
}

function loop(timestamp) {
  if (!lastTime) lastTime = timestamp;
  const dt = Math.min((timestamp - lastTime) / 1000, 0.05);
  lastTime = timestamp;

  stepAccumulator += dt;
  while (stepAccumulator >= STEP_INTERVAL) {
    stepAccumulator -= STEP_INTERVAL;
    stepSimulation();
  }

  draw();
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

resetGame();
requestAnimationFrame(loop);