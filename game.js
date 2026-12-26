const canvas = document.getElementById("game-canvas");
const ctx = canvas.getContext("2d");

const aliveEl = document.getElementById("alive");
const timerEl = document.getElementById("timer");
const hopStatusEl = document.getElementById("hop-status");
const winsEl = document.getElementById("wins");
const overlayEl = document.getElementById("overlay");
const overlayTitleEl = document.getElementById("overlay-title");
const overlayTextEl = document.getElementById("overlay-text");
const restartBtn = document.getElementById("restart-btn");

const COLS = 18;
const ROWS = 13;
const TILE = 40;
const OFFSET_X = (canvas.width - COLS * TILE) / 2;
const OFFSET_Y = (canvas.height - ROWS * TILE) / 2;

// Tile states: 0 = solid, 1 = cracked, 2 = hole
const SOLID = 0;
const CRACKED = 1;
const HOLE = 2;

const keys = new Set();
let tiles = [];
let crackTimers = [];
let karts = [];
let elapsed = 0;
let roundOver = false;
let lastTime = 0;
let wins = Number(localStorage.getItem("survival_karts_wins") || "0");

function makeKart(id, name, color, x, y, isPlayer) {
  return {
    id,
    name,
    color,
    x,
    y,
    vx: 0,
    vy: 0,
    angle: 0,
    radius: 13,
    alive: true,
    hopTimer: 0,
    hopCooldown: 0,
    aiTimer: 0,
    aiDir: { x: 0, y: 0 },
    isPlayer,
  };
}

function resetRound() {
  tiles = Array.from({ length: ROWS }, () => Array(COLS).fill(SOLID));
  crackTimers = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
  elapsed = 0;
  roundOver = false;
  overlayEl.classList.add("hidden");

  const spawns = [
    [OFFSET_X + TILE * 4, OFFSET_Y + TILE * 3],
    [OFFSET_X + TILE * (COLS - 4), OFFSET_Y + TILE * 3],
    [OFFSET_X + TILE * 4, OFFSET_Y + TILE * (ROWS - 3)],
    [OFFSET_X + TILE * (COLS - 4), OFFSET_Y + TILE * (ROWS - 3)],
  ];

  karts = [
    makeKart(0, "You", "#38bdf8", spawns[0][0], spawns[0][1], true),
    makeKart(1, "Bot A", "#f97316", spawns[1][0], spawns[1][1], false),
    makeKart(2, "Bot B", "#a855f7", spawns[2][0], spawns[2][1], false),
    makeKart(3, "Bot C", "#22c55e", spawns[3][0], spawns[3][1], false),
  ];

  winsEl.textContent = String(wins);
}

function tileAt(px, py) {
  const c = Math.floor((px - OFFSET_X) / TILE);
  const r = Math.floor((py - OFFSET_Y) / TILE);
  if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return { r, c, state: HOLE };
  return { r, c, state: tiles[r][c] };
}

function triggerHop(kart) {
  if (!kart.alive || kart.hopCooldown > 0 || kart.hopTimer > 0) return;
  kart.hopTimer = 0.28;
  kart.hopCooldown = 1.35;
  const speed = Math.hypot(kart.vx, kart.vy);
  if (speed > 10) {
    kart.vx += (kart.vx / speed) * 140;
    kart.vy += (kart.vy / speed) * 140;
  } else {
    kart.vx += Math.cos(kart.angle) * 160;
    kart.vy += Math.sin(kart.angle) * 160;
  }
}

function computeBotInput(kart, dt) {
  kart.aiTimer -= dt;
  if (kart.aiTimer <= 0) {
    kart.aiTimer = 0.25 + Math.random() * 0.25;
    let best = { x: 0, y: 0 };
    let bestScore = -Infinity;

    const candidates = [
      [1, 0], [-1, 0], [0, 1], [0, -1],
      [1, 1], [1, -1], [-1, 1], [-1, -1],
    ];

    for (const [dx, dy] of candidates) {
      const len = Math.hypot(dx, dy);
      const nx = dx / len;
      const ny = dy / len;
      const lookX = kart.x + nx * 46;
      const lookY = kart.y + ny * 46;
      const cell = tileAt(lookX, lookY);

      let score = 0;
      if (cell.state === HOLE) score -= 200;
      else if (cell.state === CRACKED) score -= 35;
      else score += 20;

      // Slight pull toward arena center
      const centerX = OFFSET_X + (COLS * TILE) / 2;
      const centerY = OFFSET_Y + (ROWS * TILE) / 2;
      const distBefore = Math.hypot(kart.x - centerX, kart.y - centerY);
      const distAfter = Math.hypot(lookX - centerX, lookY - centerY);
      score += (distBefore - distAfter) * 0.4;

      // Occasional nudge toward nearest alive rival
      for (const other of karts) {
        if (other.id === kart.id || !other.alive) continue;
        const d = Math.hypot(other.x - kart.x, other.y - kart.y);
        if (d < 160) {
          const dAfter = Math.hypot(other.x - lookX, other.y - lookY);
          score += (d - dAfter) * 0.35;
        }
      }

      score += (Math.random() - 0.5) * 14;
      if (score > bestScore) {
        bestScore = score;
        best = { x: nx, y: ny };
      }
    }
    kart.aiDir = best;
  }

  // Hop if directly over a hole while moving
  const ahead = tileAt(kart.x + kart.vx * 0.22, kart.y + kart.vy * 0.22);
  if (ahead.state === HOLE && Math.hypot(kart.vx, kart.vy) > 90) {
    triggerHop(kart);
  }

  return kart.aiDir;
}

function updateKart(kart, dt) {
  if (!kart.alive) return;

  kart.hopTimer = Math.max(0, kart.hopTimer - dt);
  kart.hopCooldown = Math.max(0, kart.hopCooldown - dt);

  let ix = 0;
  let iy = 0;
  if (kart.isPlayer) {
    if (keys.has("KeyW") || keys.has("ArrowUp")) iy -= 1;
    if (keys.has("KeyS") || keys.has("ArrowDown")) iy += 1;
    if (keys.has("KeyA") || keys.has("ArrowLeft")) ix -= 1;
    if (keys.has("KeyD") || keys.has("ArrowRight")) ix += 1;
    const len = Math.hypot(ix, iy);
    if (len > 0) {
      ix /= len;
      iy /= len;
    }
  } else {
    const dir = computeBotInput(kart, dt);
    ix = dir.x;
    iy = dir.y;
  }

  const accel = 420;
  kart.vx += ix * accel * dt;
  kart.vy += iy * accel * dt;

  // Slippery drift damping
  const damping = Math.pow(0.28, dt);
  kart.vx *= damping;
  kart.vy *= damping;

  kart.x += kart.vx * dt;
  kart.y += kart.vy * dt;

  if (Math.hypot(kart.vx, kart.vy) > 12) {
    kart.angle = Math.atan2(kart.vy, kart.vx);
  }

  const cell = tileAt(kart.x, kart.y);
  if (kart.hopTimer <= 0) {
    if (cell.state === SOLID && Math.hypot(kart.vx, kart.vy) > 35) {
      tiles[cell.r][cell.c] = CRACKED;
      crackTimers[cell.r][cell.c] = 1.65;
    } else if (cell.state === HOLE) {
      kart.alive = false;
    }
  }
}

function resolveCollisions() {
  for (let i = 0; i < karts.length; i++) {
    const a = karts[i];
    if (!a.alive) continue;
    for (let j = i + 1; j < karts.length; j++) {
      const b = karts[j];
      if (!b.alive) continue;
      if (a.hopTimer > 0.14 || b.hopTimer > 0.14) continue;

      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      const minDist = a.radius + b.radius;
      if (dist > 0 && dist < minDist) {
        const nx = dx / dist;
        const ny = dy / dist;
        const overlap = (minDist - dist) * 0.5;
        a.x -= nx * overlap;
        a.y -= ny * overlap;
        b.x += nx * overlap;
        b.y += ny * overlap;

        const impulse = 190;
        a.vx -= nx * impulse;
        a.vy -= ny * impulse;
        b.vx += nx * impulse;
        b.vy += ny * impulse;
      }
    }
  }
}

function update(dt) {
  if (roundOver) return;
  elapsed += dt;

  // Gradual arena decay over time
  if (Math.random() < dt * (2.2 + elapsed * 0.12)) {
    const r = Math.floor(Math.random() * ROWS);
    const c = Math.floor(Math.random() * COLS);
    if (tiles[r][c] === SOLID) {
      tiles[r][c] = CRACKED;
      crackTimers[r][c] = 2.0;
    }
  }

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (tiles[r][c] === CRACKED) {
        crackTimers[r][c] -= dt;
        if (crackTimers[r][c] <= 0) {
          tiles[r][c] = HOLE;
        }
      }
    }
  }

  for (const kart of karts) updateKart(kart, dt);
  resolveCollisions();

  const aliveKarts = karts.filter((k) => k.alive);
  const player = karts[0];

  aliveEl.textContent = String(aliveKarts.length);
  timerEl.textContent = `${elapsed.toFixed(1)}s`;
  hopStatusEl.textContent =
    player.hopCooldown <= 0 ? "Ready" : `${player.hopCooldown.toFixed(1)}s`;

  if (aliveKarts.length <= 1 || !player.alive) {
    roundOver = true;
    if (player.alive && aliveKarts.length === 1) {
      wins += 1;
      localStorage.setItem("survival_karts_wins", String(wins));
      winsEl.textContent = String(wins);
      overlayTitleEl.textContent = "Victory";
      overlayTextEl.textContent = `You outlasted all rivals in ${elapsed.toFixed(1)}s.`;
    } else {
      overlayTitleEl.textContent = "Eliminated";
      overlayTextEl.textContent = `You fell into the void at ${elapsed.toFixed(1)}s (${aliveKarts.length} left).`;
    }
    overlayEl.classList.remove("hidden");
  }
}

function draw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const x = OFFSET_X + c * TILE;
      const y = OFFSET_Y + r * TILE;
      const state = tiles[r][c];

      if (state === HOLE) continue;
      ctx.fillStyle = state === SOLID ? "#334155" : "#991b1b";
      ctx.fillRect(x + 1, y + 1, TILE - 2, TILE - 2);

      if (state === CRACKED) {
        ctx.strokeStyle = "#fca5a5";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x + 7, y + 7);
        ctx.lineTo(x + TILE - 8, y + TILE - 9);
        ctx.stroke();
      }
    }
  }

  for (const kart of karts) {
    if (!kart.alive) continue;
    const hopScale = kart.hopTimer > 0 ? 1.25 : 1;

    ctx.save();
    ctx.translate(kart.x, kart.y);
    ctx.rotate(kart.angle);
    ctx.scale(hopScale, hopScale);

    ctx.fillStyle = kart.color;
    ctx.beginPath();
    ctx.roundRect(-15, -10, 30, 20, 6);
    ctx.fill();

    // Nose indicator
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(8, -4, 6, 8);

    ctx.restore();
  }
}

function loop(timestamp) {
  if (!lastTime) lastTime = timestamp;
  const dt = Math.min((timestamp - lastTime) / 1000, 0.05);
  lastTime = timestamp;

  update(dt);
  draw();
  requestAnimationFrame(loop);
}

window.addEventListener("keydown", (e) => {
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
    e.preventDefault();
  }
  keys.add(e.code);
  if (e.code === "Space") {
    triggerHop(karts[0]);
  }
});

window.addEventListener("keyup", (e) => {
  keys.delete(e.code);
});

restartBtn.addEventListener("click", resetRound);

resetRound();
requestAnimationFrame(loop);