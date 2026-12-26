# Survival Karts 2D

A browser-based 2D arena survival game built with HTML5 Canvas, CSS, and vanilla JavaScript. Drift on a decaying tile grid, hop over holes, bump AI rivals into the void, and be the last kart standing.

## Live Demo

- GitHub Pages: `https://<your-username>.github.io/survival-karts-2d/`

## Controls

- **Move / Drift:** `WASD` or Arrow keys
- **Hop / Boost:** `Space` (short air-scale hop with cooldown)
- **Restart:** Click **Play Again** on the round-over overlay

## Key Mechanics & Architecture

- **Slippery drift physics:** Separate velocity (`vx`, `vy`) from facing angle (`angle`) with exponential frame-rate-independent damping (`Math.pow(0.28, dt)`).
- **Tile-decay state machine:** Arena cells transition from `SOLID` -> `CRACKED` (timed warning state triggered by driving or gradual arena erosion) -> `HOLE`.
- **Hop & bump collisions:** Timed hops temporarily scale the kart and bypass hole/rival checks; grounded collisions apply positional separation and impulse knockback.
- **Heuristic bot AI:** Bots sample candidate directions ahead of their position, penalize `HOLE` and `CRACKED` tiles, bias slightly toward the center, nudge toward nearby rivals, and trigger hops over gaps.
- **Persistence & framing:** `dt` is clamped to `0.05s` to avoid tab-switch tunneling; total wins are stored locally in `localStorage` under `survival_karts_wins`.

## Project Structure

```text
survival-karts-2d/
├── index.html
├── styles.css
├── game.js
└── README.md