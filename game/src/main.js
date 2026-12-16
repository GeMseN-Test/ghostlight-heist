// GHOSTLIGHT — a noir top-down stealth heist.
// Steal the relic on each of 3 floors and reach the exit unseen.
// Guards sweep flashlight cones clipped by walls; suspicion fills gradually
// and guards investigate the last place they saw or heard you, never your
// live position. Running is loud (the noise ring is drawn), sneaking is
// silent, coins distract, lamps can be killed to carve dark routes, and the
// eye meter always tells the truth about how visible you are.

import { FLOORS, TILE, COLS, ROWS } from './levels.js';
import { ensureAudio, toggleMute, isMuted, sfx } from './audio.js';

const W = 960, H = 640, HUD = 40;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angDiff = (a, b) => {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
};
const tileCenter = (tx, ty) => ({ x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2 });

// ---------------------------------------------------------------- state
let screen = 'title'; // title | play | caught | floorclear | win
let floorIdx = 0;
let grid = [], lamps = [], guards = [], cameras = [], coinsThrown = [], rings = [], pivots = [];
let player = null, relic = null, exitTile = null;
let hasRelic = false, coinCount = 0, alerts = 0, peakSuspicion = 0;
let floorTime = 0, totalTime = 0, totalAlerts = 0, ratings = [];
let message = '', messageT = 0, paused = false, shake = 0, helpOpen = false;
let animT = 0; // always runs, even on the title card: CCTV LEDs keep blinking
const HELP_BTN = { x: 848, y: 7, w: 98, h: 26 };
let mouse = { x: W / 2, y: H / 2 };
const keys = new Set();

function loadFloor(idx) {
  const def = FLOORS[idx];
  grid = def.map.map(row => row.split(''));
  lamps = []; guards = []; cameras = []; coinsThrown = []; rings = [];
  hasRelic = false; coinCount = def.coins; alerts = 0; peakSuspicion = 0;
  floorTime = 0; message = ''; messageT = 0;
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const c = grid[y][x], p = tileCenter(x, y);
    if (c === 'P') player = { x: p.x, y: p.y, r: 11, angle: -Math.PI / 2, sneak: false, stepT: 0, moving: false };
    if (c === 'R') relic = { x: p.x, y: p.y, taken: false };
    if (c === 'X') exitTile = { x, y, cx: p.x, cy: p.y };
    if (c === 'L') lamps.push({ x: p.x, y: p.y, tx: x, ty: y, on: true });
    if ('PRLX'.includes(c)) grid[y][x] = '.';
  }
  guards = def.guards.map(g => {
    const p = tileCenter(g.patrol[0][0], g.patrol[0][1]);
    return {
      x: p.x, y: p.y, r: 12, angle: 0, patrol: g.patrol, wp: 1 % g.patrol.length,
      pauseTime: g.pause, state: 'patrol', wait: 0, lookBase: 0, lookT: 0,
      suspicion: 0, lastSeen: null, path: [], pathI: 0, searchT: 0,
      speed: 62, heard: null, tellAngle: null,
    };
  });
  // Hinged exhibit walls: a 3-tile panel that swings 90 degrees around its
  // hinge. One position shelters you, the other shields your crossing —
  // the dashed outline always shows where it will land before you commit.
  pivots = (def.pivots || []).map(p => ({ hx: p.hx, hy: p.hy, vertical: false }));
  cameras = def.cameras.map(c => {
    const p = tileCenter(c.x, c.y);
    // Which wall is this camera bolted to? The bracket is drawn reaching
    // that way, so the housing reads as wall-mounted, not floating.
    let mount = c.base + Math.PI;
    if (grid[c.y - 1] && grid[c.y - 1][c.x] === '#') mount = -Math.PI / 2;
    else if (grid[c.y + 1] && grid[c.y + 1][c.x] === '#') mount = Math.PI / 2;
    else if (grid[c.y][c.x + 1] === '#') mount = 0;
    else if (grid[c.y][c.x - 1] === '#') mount = Math.PI;
    return { x: p.x, y: p.y, base: c.base, sweep: c.sweep, speed: c.speed, angle: c.base, suspicion: 0, t: Math.random() * 6, mount };
  });
  say(`${def.name} — steal ${def.relic}, then reach the EXIT.`);
}

function say(text) { message = text; messageT = 4.5; }

// ---------------------------------------------------------------- grid
function pivotTiles(p, vertical = p.vertical) {
  return vertical
    ? [[p.hx, p.hy], [p.hx, p.hy + 1], [p.hx, p.hy + 2]]
    : [[p.hx, p.hy], [p.hx + 1, p.hy], [p.hx + 2, p.hy]];
}

const cellAt = (x, y) => {
  const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
  if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return '#';
  for (const p of pivots)
    for (const [px, py] of pivotTiles(p))
      if (px === tx && py === ty) return '#';
  return grid[ty][tx];
};
const solidForMove = c => c === '#' || c === 'c';
const solidForSight = (c, sneaking) => c === '#' || (c === 'c' && sneaking);

function collides(x, y, r) {
  for (const [ox, oy] of [[-r, -r], [r, -r], [-r, r], [r, r], [0, -r], [0, r], [-r, 0], [r, 0]])
    if (solidForMove(cellAt(x + ox, y + oy))) return true;
  return false;
}

function moveActor(a, dx, dy) {
  const ox = a.x, oy = a.y;
  if (!collides(a.x + dx, a.y, a.r)) a.x += dx;
  if (!collides(a.x, a.y + dy, a.r)) a.y += dy;
  const moved = Math.hypot(a.x - ox, a.y - oy);
  a.walk = (a.walk || 0) + moved * 0.55; // stride phase for leg/arm swing
  a.movingNow = moved > 0.01;
}

// Line of sight: sample along the segment; crates only hide a sneaking thief.
function lineOfSight(x1, y1, x2, y2, sneaking) {
  const d = Math.hypot(x2 - x1, y2 - y1), steps = Math.max(1, Math.ceil(d / 8));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (solidForSight(cellAt(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t), sneaking)) return false;
  }
  return true;
}

// BFS path on tiles (guards never clip through walls on patrol or chase).
function findPath(sx, sy, tx, ty) {
  const key = (x, y) => y * COLS + x;
  const prev = new Map([[key(sx, sy), null]]);
  const queue = [[sx, sy]];
  while (queue.length) {
    const [x, y] = queue.shift();
    if (x === tx && y === ty) break;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (prev.has(key(nx, ny)) || solidForMove(cellAt(nx * TILE + 20, ny * TILE + 20))) continue;
      prev.set(key(nx, ny), [x, y]);
      queue.push([nx, ny]);
    }
  }
  if (!prev.has(key(tx, ty))) return [];
  const path = [];
  let cur = [tx, ty];
  while (cur) { path.unshift(tileCenter(cur[0], cur[1])); cur = prev.get(key(cur[0], cur[1])); }
  return path.slice(1);
}

function guardGoTo(g, x, y) {
  g.path = findPath(Math.floor(g.x / TILE), Math.floor(g.y / TILE),
                    clamp(Math.floor(x / TILE), 0, COLS - 1), clamp(Math.floor(y / TILE), 0, ROWS - 1));
  g.pathI = 0;
  g.dest = { x, y };
}

// How visible the thief is right now: 0 (invisible in dark) .. 1 (lit up).
function visibility() {
  let v = 0.22; // moonlit gloom
  for (const l of lamps) if (l.on) {
    const d = Math.hypot(player.x - l.x, player.y - l.y);
    if (d < 150) v = Math.max(v, 1 - (d / 150) * 0.75);
  }
  if (player.sneak) v *= 0.55;
  if (!player.moving) v *= 0.8;
  return clamp(v, 0.05, 1);
}

// Can this watcher see the thief, and how strongly (0..1)?
function seeStrength(w, range, fov) {
  const d = dist(w, player);
  if (d > range) return 0;
  const toPlayer = Math.atan2(player.y - w.y, player.x - w.x);
  if (Math.abs(angDiff(toPlayer, w.angle)) > fov / 2 && d > 34) return 0;
  if (!lineOfSight(w.x, w.y, player.x, player.y, player.sneak)) return 0;
  const closeness = 1 - d / range;
  return clamp((0.35 + closeness) * (0.35 + visibility()), 0, 1.6);
}

// ---------------------------------------------------------------- update
function updatePlayer(dt) {
  let dx = 0, dy = 0;
  if (keys.has('a') || keys.has('arrowleft')) dx -= 1;
  if (keys.has('d') || keys.has('arrowright')) dx += 1;
  if (keys.has('w') || keys.has('arrowup')) dy -= 1;
  if (keys.has('s') || keys.has('arrowdown')) dy += 1;
  player.sneak = keys.has('shift');
  player.moving = dx !== 0 || dy !== 0;
  if (player.moving) {
    const len = Math.hypot(dx, dy);
    const speed = player.sneak ? 88 : 178;
    moveActor(player, (dx / len) * speed * dt, (dy / len) * speed * dt);
    player.angle = Math.atan2(dy, dx);
    player.stepT -= dt;
    if (player.stepT <= 0) {
      player.stepT = player.sneak ? 0.42 : 0.26;
      if (player.sneak) sfx.sneak(); else { sfx.step(); rings.push({ x: player.x, y: player.y, r: 6, max: 112, a: 0.35 }); }
      if (!player.sneak) hearNoise(player.x, player.y, 112);
    }
  }
  // Relic pickup and exit are touch-based, announced in the HUD objective.
  if (!relic.taken && dist(player, relic) < 26) {
    relic.taken = true; hasRelic = true; sfx.relic();
    say(`You have ${FLOORS[floorIdx].relic}. Now reach the EXIT unseen.`);
  }
  if (hasRelic && Math.hypot(player.x - exitTile.cx, player.y - exitTile.cy) < 26) floorClear();
}

function hearNoise(x, y, radius) {
  for (const g of guards) {
    if (g.state === 'alert') continue;
    if (Math.hypot(g.x - x, g.y - y) < radius && lineOfSight(g.x, g.y, x, y, false)) {
      g.heard = { x, y };
      if (g.state === 'patrol' || g.state === 'return') {
        g.state = 'investigate'; g.suspicion = Math.max(g.suspicion, 45);
        guardGoTo(g, x, y); sfx.suspect();
      }
    }
  }
}

function throwCoin() {
  if (screen !== 'play' || coinCount <= 0) return;
  coinCount--;
  const tx = clamp(mouse.x, 20, W - 20), ty = clamp(mouse.y - HUD, 20, H - HUD - 20);
  coinsThrown.push({ x: player.x, y: player.y, sx: player.x, sy: player.y, tx, ty, t: 0, landed: false, life: 6, spin: Math.random() * Math.PI, spinV: Math.PI * 11, landT: 0 });
  sfx.throwCoin();
}

function swingPivot(p) {
  // Refuse to swing onto the thief or a guard; the panel is heavy, not magic.
  const dest = pivotTiles(p, !p.vertical);
  const occupied = a => dest.some(([tx, ty]) =>
    Math.floor(a.x / TILE) === tx && Math.floor(a.y / TILE) === ty);
  if (occupied(player) || guards.some(occupied)) { say('The panel cannot swing — someone is in its path.'); return false; }
  p.vertical = !p.vertical;
  sfx.door();
  say('The exhibit wall swings. Cover traded for a crossing.');
  for (const g of guards) if (g.dest && g.state !== 'alert') guardGoTo(g, g.dest.x, g.dest.y);
  return true;
}

function tryPivotAt(x, y) {
  for (const p of pivots) {
    const h = tileCenter(p.hx, p.hy);
    if (Math.hypot(x - h.x, y - h.y) < 34 && Math.hypot(player.x - h.x, player.y - h.y) < 120)
      return swingPivot(p);
  }
  return false;
}

function interact() {
  // E near a hinge swings the pivot wall; otherwise E flips the nearest lamp.
  for (const p of pivots) {
    const h = tileCenter(p.hx, p.hy);
    if (Math.hypot(player.x - h.x, player.y - h.y) < 64) { swingPivot(p); return; }
  }
  let best = null, bestD = 52;
  for (const l of lamps) {
    const d = Math.hypot(player.x - l.x, player.y - l.y);
    if (d < bestD) { bestD = d; best = l; }
  }
  if (best) {
    best.on = !best.on; sfx.lamp();
    say(best.on ? 'Lamp on. The room remembers your face.' : 'Lamp off. A dark route opens.');
  }
}

function updateGuard(g, dt) {
  const seen = seeStrength(g, 168, 1.25);
  if (seen > 0) {
    g.lastSeen = { x: player.x, y: player.y };
    g.suspicion = clamp(g.suspicion + seen * 62 * dt, 0, 100);
  } else {
    g.suspicion = clamp(g.suspicion - (g.state === 'alert' ? 7 : 16) * dt, 0, 100);
  }
  peakSuspicion = Math.max(peakSuspicion, g.suspicion);

  if (g.suspicion >= 100 && g.state !== 'alert') {
    g.state = 'alert'; alerts++; sfx.alarm(); shake = 6;
    say('Spotted! Break line of sight and hide.');
  }
  if (g.state === 'alert') {
    if (seen > 0) guardGoTo(g, player.x, player.y);
    else if (g.lastSeen && (!g.dest || dist(g.dest, g.lastSeen) > 30)) guardGoTo(g, g.lastSeen.x, g.lastSeen.y);
    followPath(g, dt, 128);
    if (dist(g, player) < 26) return caught();
    if (g.suspicion < 35) { g.state = 'search'; g.searchT = 2.4; }
    return;
  }
  if (g.suspicion > 55 && g.state === 'patrol' && g.lastSeen) {
    g.state = 'investigate'; guardGoTo(g, g.lastSeen.x, g.lastSeen.y); sfx.suspect();
  }

  if (g.state === 'investigate' || g.state === 'search') {
    if (g.path.length && g.pathI < g.path.length) followPath(g, dt, 92);
    else {
      g.searchT -= dt;
      g.angle += Math.sin(floorTime * 2.2 + g.x) * 1.6 * dt; // look around
      if (g.searchT <= 0) { g.state = 'return'; const wp = g.patrol[g.wp]; guardGoTo(g, ...Object.values(tileCenter(wp[0], wp[1]))); }
    }
    if (g.state === 'investigate' && (!g.path.length || g.pathI >= g.path.length) && g.searchT <= 0) g.searchT = 2.0;
    return;
  }
  if (g.state === 'return') {
    if (g.path.length && g.pathI < g.path.length) followPath(g, dt, 80);
    else g.state = 'patrol';
    return;
  }
  // Patrol: walk to the waypoint, pause, sweep the flashlight, show the
  // next-direction tell, then move on. Predictable on purpose — fair stealth.
  if (g.wait > 0) {
    g.wait -= dt;
    g.angle = g.lookBase + Math.sin((g.pauseTime - g.wait) / g.pauseTime * Math.PI * 2) * 0.85;
    const next = g.patrol[g.wp], c = tileCenter(next[0], next[1]);
    g.tellAngle = Math.atan2(c.y - g.y, c.x - g.x);
    if (g.wait <= 0) { g.tellAngle = null; guardGoTo(g, c.x, c.y); }
    return;
  }
  g.tellAngle = null;
  if (!g.path.length || g.pathI >= g.path.length) {
    const wp = g.patrol[g.wp], c = tileCenter(wp[0], wp[1]);
    if (Math.hypot(g.x - c.x, g.y - c.y) < 8) {
      g.wp = (g.wp + 1) % g.patrol.length;
      g.wait = g.pauseTime; g.lookBase = g.angle;
    } else guardGoTo(g, c.x, c.y);
  } else followPath(g, dt, g.speed);
}

function followPath(g, dt, speed) {
  const target = g.path[g.pathI];
  if (!target) return;
  const d = Math.hypot(target.x - g.x, target.y - g.y);
  if (d < 6) { g.pathI++; return; }
  const want = Math.atan2(target.y - g.y, target.x - g.x);
  g.angle += clamp(angDiff(want, g.angle), -3.4 * dt, 3.4 * dt);
  moveActor(g, Math.cos(want) * speed * dt, Math.sin(want) * speed * dt);
}

function updateCamera(c, dt) {
  c.t += dt;
  c.angle = c.base + Math.sin(c.t * c.speed) * c.sweep;
  const seen = seeStrength(c, 150, 0.85);
  if (seen > 0) c.suspicion = clamp(c.suspicion + seen * 48 * dt, 0, 100);
  else c.suspicion = clamp(c.suspicion - 20 * dt, 0, 100);
  peakSuspicion = Math.max(peakSuspicion, c.suspicion);
  if (c.suspicion >= 100) {
    c.suspicion = 55; alerts++; sfx.alarm();
    say('Camera alarm! A guard is coming to look.');
    let best = null, bestD = 1e9;
    for (const g of guards) { const d = dist(g, player); if (d < bestD) { bestD = d; best = g; } }
    if (best && best.state !== 'alert') {
      best.state = 'investigate'; best.suspicion = Math.max(best.suspicion, 70);
      best.lastSeen = { x: player.x, y: player.y };
      guardGoTo(best, player.x, player.y);
    }
  }
}

function caught() {
  screen = 'caught'; sfx.alarm(); sfx.caught(); shake = 10;
}

function floorClear() {
  const rating = alerts === 0 && peakSuspicion < 55 ? 'GHOST' : alerts === 0 ? 'SHADOW' : 'SEEN';
  ratings[floorIdx] = rating;
  totalAlerts += alerts; totalTime += floorTime;
  sfx.win();
  screen = floorIdx === FLOORS.length - 1 ? 'win' : 'floorclear';
}

function update(dt) {
  if (screen !== 'play' || paused || helpOpen) return;
  floorTime += dt;
  if (messageT > 0) messageT -= dt;
  shake = Math.max(0, shake - dt * 22);
  updatePlayer(dt);
  if (screen !== 'play') return;
  for (const g of guards) { updateGuard(g, dt); if (screen !== 'play') return; }
  for (const c of cameras) updateCamera(c, dt);
  for (const coin of coinsThrown) {
    // Spin phase carries through landing: fast in flight (~5.5 turns/s),
    // then friction bleeds it off and the coin settles face-up with a
    // short wobble instead of freezing mid-turn.
    coin.spin = (coin.spin || 0) + (coin.spinV || 0) * dt;
    if (!coin.landed) {
      coin.t += dt * 2.4;
      coin.x = coin.sx + (coin.tx - coin.sx) * Math.min(1, coin.t);
      coin.y = coin.sy + (coin.ty - coin.sy) * Math.min(1, coin.t);
      if (coin.t >= 1) {
        coin.landed = true; coin.landT = 0; sfx.coin();
        rings.push({ x: coin.x, y: coin.y, r: 6, max: 150, a: 0.55 });
        hearNoise(coin.x, coin.y, 150);
      }
    } else {
      coin.life -= dt;
      coin.landT = (coin.landT || 0) + dt;
      coin.spinV = (coin.spinV || 0) * Math.exp(-3.2 * dt);
      if (coin.spinV < 2.2) {
        // Ease the last of the turn onto a face (multiples of PI).
        const face = Math.round(coin.spin / Math.PI) * Math.PI;
        coin.spin += (face - coin.spin) * Math.min(1, dt * 7);
      }
    }
  }
  coinsThrown = coinsThrown.filter(c => !c.landed || c.life > 0);
  for (const r of rings) { r.r += dt * 190; r.a *= Math.pow(0.12, dt); }
  rings = rings.filter(r => r.r < r.max && r.a > 0.01);
}

// ---------------------------------------------------------------- render
function conePolygon(w, range, fov) {
  // Raycast the cone edge so walls visibly cut the flashlight beam.
  const pts = [{ x: w.x, y: w.y }];
  const rays = 26;
  for (let i = 0; i <= rays; i++) {
    const a = w.angle - fov / 2 + (fov * i) / rays;
    let d = range;
    for (let s = 10; s <= range; s += 8) {
      if (cellAt(w.x + Math.cos(a) * s, w.y + Math.sin(a) * s) === '#') { d = s; break; }
    }
    pts.push({ x: w.x + Math.cos(a) * d, y: w.y + Math.sin(a) * d });
  }
  return pts;
}

function drawCone(w, range, fov, suspicion) {
  const pts = conePolygon(w, range, fov);
  const heat = suspicion / 100;
  const grad = ctx.createRadialGradient(w.x, w.y, 8, w.x, w.y, range);
  const core = heat > 0.85 ? '255,70,50' : heat > 0.45 ? '255,170,60' : '255,226,150';
  grad.addColorStop(0, `rgba(${core},${0.5 + heat * 0.25})`);
  grad.addColorStop(1, `rgba(${core},0.02)`);
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = `rgba(${core},0.35)`;
  ctx.lineWidth = 1;
  ctx.stroke();
}

// A real spinning coin: the face narrows to a bright edge and widens again
// as it turns, gold rim and a glint that flips sides on alternating faces.
// Height stays put — only the width breathes, like a coin on its edge axis.
function drawCoin(coin) {
  const lift = coin.landed ? 0 : Math.sin(Math.min(1, coin.t) * Math.PI) * 16;
  const wobble = coin.landed ? Math.abs(Math.sin((coin.landT || 0) * 14)) * 2.2 * Math.exp(-3.5 * (coin.landT || 0)) : 0;
  const y = coin.y - lift - wobble;
  // Ground shadow sells the height while it flies.
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath(); ctx.ellipse(coin.x, coin.y + 3, 5 - lift * 0.12, 2, 0, 0, Math.PI * 2); ctx.fill();
  const face = Math.cos(coin.spin || 0);
  const rx = Math.max(1.2, Math.abs(face) * 8); // 16px face -> 2px edge
  const ry = 8;
  // Rim first, face inside it; edge-on, the rim IS the coin.
  ctx.fillStyle = '#76501f';
  ctx.beginPath(); ctx.ellipse(coin.x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
  if (rx > 1.6) {
    ctx.fillStyle = '#c9962e';
    ctx.beginPath(); ctx.ellipse(coin.x, y, rx - 1.1, ry - 1.1, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(245,215,122,0.85)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.ellipse(coin.x, y, Math.max(0.6, rx - 2.4), ry - 2.4, 0, 0, Math.PI * 2); ctx.stroke();
  }
  // Glint near the rim; flips side each half-turn, brightest edge-on.
  const side = face >= 0 ? 1 : -1;
  ctx.strokeStyle = `rgba(255,240,180,${0.45 + (1 - Math.abs(face)) * 0.55})`;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.ellipse(coin.x, y, rx, ry, 0, side > 0 ? -1.15 : Math.PI - 0.55, side > 0 ? -0.35 : Math.PI + 0.25);
  ctx.stroke();
}

// Wall-mounted CCTV: fixed bracket bolted to the wall, housing pivoting on
// it, hooded lens facing the sweep, red LED blinking. Drawn over its cone
// so the silhouette stays crisp against the beam.
function drawCamera(c) {
  const mx = Math.cos(c.mount), my = Math.sin(c.mount);
  const plateX = c.x + mx * 17, plateY = c.y + my * 17;
  const pivotX = c.x - Math.cos(c.angle) * 5, pivotY = c.y - Math.sin(c.angle) * 5;
  // Mounting plate flat on the wall + bracket arm to the pivot.
  ctx.save();
  ctx.translate(plateX, plateY); ctx.rotate(c.mount);
  ctx.fillStyle = '#23272f';
  ctx.fillRect(-2, -7, 4, 14);
  ctx.strokeStyle = '#79828d'; ctx.lineWidth = 1;
  ctx.strokeRect(-2, -7, 4, 14);
  ctx.fillStyle = '#9aa5bd';
  ctx.beginPath(); ctx.arc(0, -4.5, 1.1, 0, Math.PI * 2); ctx.arc(0, 4.5, 1.1, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  ctx.strokeStyle = '#3a4049'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(plateX, plateY); ctx.lineTo(pivotX, pivotY); ctx.stroke();
  ctx.strokeStyle = 'rgba(121,130,141,0.7)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(plateX, plateY - 1); ctx.lineTo(pivotX, pivotY - 1); ctx.stroke();
  // Housing: 22x12 charcoal box, lens at the front under a short hood.
  ctx.save();
  ctx.translate(c.x, c.y); ctx.rotate(c.angle); ctx.scale(1.34, 1.34);
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(-10, -4, 23, 12); // drop shadow, offset down-screen-ish
  ctx.fillStyle = '#c3c9d4';
  ctx.beginPath(); ctx.roundRect(-11, -6, 22, 12, 2.5); ctx.fill();
  ctx.strokeStyle = '#4c545f'; ctx.lineWidth = 1.1; ctx.stroke();
  ctx.fillStyle = '#eef1f6';
  ctx.fillRect(-11, -6, 22, 3); // top edge highlight
  ctx.fillStyle = '#98a0ac';
  ctx.fillRect(6, -6.8, 6.5, 13.6); // hood overhang
  ctx.strokeStyle = '#4c545f'; ctx.strokeRect(6, -6.8, 6.5, 13.6);
  // Lens: dark glass, blue glint, red record dot at its heart.
  ctx.fillStyle = '#0a0e16';
  ctx.beginPath(); ctx.ellipse(10.5, 0, 2.6, 4.4, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#5c7ba6'; ctx.lineWidth = 1; ctx.stroke();
  ctx.fillStyle = 'rgba(140,190,255,0.9)';
  ctx.beginPath(); ctx.arc(10.2, -1.8, 1.1, 0, Math.PI * 2); ctx.fill();
  // Blinking red LED near the rear corner: 150ms every 900ms, solid and
  // brighter once the camera is onto you.
  const hot = c.suspicion > 45;
  const lit = hot || (animT % 0.9) < 0.15;
  if (lit) {
    const glow = ctx.createRadialGradient(-8, -3.6, 0, -8, -3.6, 7);
    glow.addColorStop(0, 'rgba(255,60,45,0.75)');
    glow.addColorStop(1, 'rgba(255,60,45,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(-8, -3.6, 7, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = lit ? '#ff3c2d' : '#6e2a24';
  ctx.beginPath(); ctx.arc(-8, -3.6, 1.7, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  suspicionBar(c.x, c.y, c.suspicion);
}

function suspicionBar(x, y, value) {
  if (value < 4) return;
  ctx.fillStyle = 'rgba(0,0,0,0.65)';
  ctx.fillRect(x - 18, y - 70, 36, 6);
  ctx.fillStyle = value > 85 ? '#ff4632' : value > 45 ? '#ffb03c' : '#ffe296';
  ctx.fillRect(x - 17, y - 69, 34 * (value / 100), 4);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 13px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText(value > 85 ? '!' : '?', x, y - 74);
}

// --- Characters: 3/4 view, anchored at the feet, built upward on screen ---
// Codex design review (16 Dec): head overlaps shoulders, chest/back visible,
// feet separated with toes along heading — that is what reads as 3/4 instead
// of a flat top-down icon. Facing comes from hood opening / cap brim /
// flashlight direction; north shows the backpack, south shows straps.
function limb(x1, y1, x2, y2, w, color) {
  ctx.strokeStyle = color; ctx.lineWidth = w; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}
function blob(x, y, rx, ry, color) {
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
}
function rrect(x, y, w, h, r, color, stroke) {
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.3; ctx.stroke(); }
}
// Shared legs: planted boot holds, free boot swings along the heading.
function drawLegs(fx, fy, wf, swing, moving, pants) {
  const step = moving ? swing * 7 : 0;
  const liftL = moving ? Math.max(0, Math.cos(swingPhase)) * 2.4 : 0;
  const liftR = moving ? Math.max(0, -Math.cos(swingPhase)) * 2.4 : 0;
  const hipY = -17;
  const footL = { x: -5.5 * wf + fx * step, y: -1 + fy * step * 0.35 - liftL };
  const footR = { x: 5.5 * wf - fx * step, y: -1 - fy * step * 0.35 - liftR };
  limb(-4.5 * wf, hipY, footL.x, footL.y - 2, 6, pants);
  limb(4.5 * wf, hipY, footR.x, footR.y - 2, 6, pants);
  blob(footL.x + fx * 2, footL.y, 4.6, 2.9, '#0b0e14'); // boots, toes to heading
  blob(footR.x + fx * 2, footR.y, 4.6, 2.9, '#0b0e14');
}
let swingPhase = 0;

function drawThief(p, scale = 1) {
  const fx = Math.cos(p.angle), fy = Math.sin(p.angle);
  const wf = 0.74 + 0.26 * Math.abs(fy); // broad chest S/N, narrower side-on
  const moving = p.movingNow || p.moving;
  swingPhase = p.walk || 0;
  const swing = moving ? Math.sin(p.walk || 0) : 0;
  const bob = moving ? Math.abs(Math.cos(p.walk || 0)) * 1.7 : 0;
  const crouch = p.sneak ? 4 : 0;
  const lean = fx * (p.sneak ? 4 : 1.5);
  ctx.save();
  ctx.translate(p.x, p.y); ctx.scale(scale, scale);
  blob(0, 2, 16, 5.5, 'rgba(0,0,0,0.5)'); // contact shadow at the feet
  drawLegs(fx, fy, wf, swing, moving, '#1a2233');
  const hipY = -17 - bob + crouch * 0.4, shY = -35 - bob + crouch;
  // Brown backpack: full pack on the back (north/side), peeking past the
  // shoulders from the front, where the straps carry the cue instead.
  const packBounce = moving ? Math.abs(Math.cos((p.walk || 0) - 0.7)) * 1.6 : 0;
  const packX = -fx * 7, packY = shY + 3 - packBounce;
  if (fy < 0.45) {
    rrect(packX - 10, packY, 20, 23, 6, '#7a5230', '#a97c46');
    rrect(packX - 10, packY, 20, 9, 6, '#96683c'); // top flap, warm highlight
    rrect(packX - 6, packY + 12, 12, 8, 3, '#654326', '#a97c46'); // pocket
    if (hasRelic && p === player) blob(packX, packY + 4, 3, 3, '#ffd24d');
  }
  // Cloak torso: wide shoulders tapering to the waist, cool rim light so the
  // dark hood and coat separate from the dark floor.
  ctx.fillStyle = p.sneak ? '#27334a' : '#2f3c56';
  ctx.strokeStyle = '#9db4d4'; ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(lean - 13 * wf, shY + 3);
  ctx.quadraticCurveTo(lean, shY - 4, lean + 13 * wf, shY + 3);
  ctx.lineTo(lean + 9 * wf, hipY + 2);
  ctx.quadraticCurveTo(lean, hipY + 6, lean - 9 * wf, hipY + 2);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  if (fy >= 0.45) { // front view: warm backpack straps over the chest
    limb(lean - 8 * wf, shY + 1, lean - 6 * wf, hipY + 1, 4, '#96683c');
    limb(lean + 8 * wf, shY + 1, lean + 6 * wf, hipY + 1, 4, '#96683c');
    blob(lean, shY + 11, 2, 2, '#c9a15a'); // strap buckle
  }
  // Arms swing opposite the legs; skin hands.
  const armSwing = moving ? swing * 4.5 : 0;
  limb(lean - 12 * wf, shY + 3, lean - 15 * wf + fx * armSwing, shY + 17, 5.5, '#26334b');
  blob(lean - 15 * wf + fx * armSwing, shY + 18, 2.7, 2.7, '#e8c39a');
  limb(lean + 12 * wf, shY + 3, lean + 15 * wf - fx * armSwing, shY + 17, 5.5, '#2f3c56');
  blob(lean + 15 * wf - fx * armSwing, shY + 18, 2.7, 2.7, '#e8c39a');
  // Hood: big rounded crown overlapping the shoulders, point trailing
  // behind, dark face opening on the leading side with a pale lip.
  const hx = lean + fx * 3.5, hy = shY - 9;
  ctx.fillStyle = '#232d42';
  ctx.beginPath();
  ctx.moveTo(hx - fx * 6, hy - 9);
  ctx.lineTo(hx - fx * 15, hy - 13 + fy * 3); // hood point
  ctx.lineTo(hx - fx * 8, hy + 2);
  ctx.closePath(); ctx.fill();
  blob(hx, hy, 10.5, 11, '#33415e');
  ctx.strokeStyle = '#aebfd8'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.ellipse(hx, hy, 10.5, 11, 0, Math.PI * 0.9, Math.PI * 1.9); ctx.stroke();
  if (fy > -0.6) {
    blob(hx + fx * 4.2, hy + 2 + fy * 1.5, 6, 7, '#0a0d15'); // face in shadow
    if (fy > 0.05) { // eyes catch the light only when he faces you
      blob(hx + fx * 4.2 - 2.4, hy + 1, 1.1, 1.1, '#ffe9a8');
      blob(hx + fx * 4.2 + 2.4, hy + 1, 1.1, 1.1, '#ffe9a8');
    }
    ctx.strokeStyle = '#c7d5ea'; ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(hx + fx * 4.2, hy + 2 + fy * 1.5, 6.4, 7.4, 0,
      Math.atan2(fy, fx) - 1.9, Math.atan2(fy, fx) + 1.9);
    ctx.stroke(); // hood lip on the leading edge
  }
  ctx.restore();
}

function drawGuard(g, scale = 1) {
  const fx = Math.cos(g.angle), fy = Math.sin(g.angle);
  const wf = 0.74 + 0.26 * Math.abs(fy);
  const moving = g.movingNow;
  swingPhase = g.walk || 0;
  const swing = moving ? Math.sin(g.walk || 0) : 0;
  const bob = moving ? Math.abs(Math.cos(g.walk || 0)) * 1.5 : 0;
  const alert = g.state === 'alert';
  ctx.save();
  ctx.translate(g.x, g.y); ctx.scale(scale, scale);
  blob(0, 2, 16, 5.5, 'rgba(0,0,0,0.5)');
  drawLegs(fx, fy, wf, swing, moving, '#1d2a4a'); // navy trousers
  const hipY = -17 - bob, shY = -35 - bob;
  const lean = fx * 1.5;
  // Broad blue uniform jacket, square shoulders, belt and gold details.
  ctx.fillStyle = alert ? '#5a3d68' : '#2e4d8f';
  ctx.strokeStyle = alert ? '#ffb0a0' : '#a9c2e8'; ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(lean - 13.5 * wf, shY + 3);
  ctx.quadraticCurveTo(lean, shY - 4, lean + 13.5 * wf, shY + 3);
  ctx.lineTo(lean + 10 * wf, hipY + 2);
  ctx.quadraticCurveTo(lean, hipY + 6, lean - 10 * wf, hipY + 2);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  rrect(lean - 14 * wf, shY - 1, 8, 4, 2, '#e8c85a'); // epaulettes
  rrect(lean + 14 * wf - 8, shY - 1, 8, 4, 2, '#e8c85a');
  limb(lean - 9.5 * wf, hipY, lean + 9.5 * wf, hipY, 4, '#10141f'); // belt
  blob(lean, hipY, 2.2, 2.2, '#e8c85a'); // buckle
  if (fy > 0.1) { // buttons + chest badge when he faces you
    blob(lean, shY + 7, 1.3, 1.3, '#e8c85a');
    blob(lean, shY + 12, 1.3, 1.3, '#e8c85a');
    blob(lean - 6 * wf, shY + 8, 2, 2, '#ffd24d');
  }
  // Free arm swings; flashlight arm bends out with a visible gap between
  // torch and body, barrel and lens on the exact heading of the cone.
  const armSwing = moving ? swing * 4.5 : 0;
  const freeSide = fx >= 0 ? -1 : 1;
  limb(lean + freeSide * 12 * wf, shY + 3,
    lean + freeSide * 15 * wf + fx * armSwing, shY + 17, 5.5, '#274276');
  blob(lean + freeSide * 15 * wf + fx * armSwing, shY + 18, 2.7, 2.7, '#e8c39a');
  const shX = lean - freeSide * 12 * wf;
  const handX = fx * 21, handY = shY + 11 + fy * 8;
  limb(shX, shY + 3, (shX + handX) / 2 + -freeSide * 3, shY + 14, 5.5, '#2e4d8f');
  limb((shX + handX) / 2 + -freeSide * 3, shY + 14, handX, handY, 5, '#2e4d8f');
  blob(handX, handY, 2.7, 2.7, '#e8c39a');
  const tipX = handX + fx * 9, tipY = handY + fy * 5.5;
  limb(handX, handY, tipX, tipY, 5, '#22262f'); // torch barrel
  const glow = ctx.createRadialGradient(tipX, tipY, 0, tipX, tipY, 9);
  glow.addColorStop(0, 'rgba(255,240,181,0.85)');
  glow.addColorStop(1, 'rgba(255,240,181,0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(tipX, tipY, 9, 0, Math.PI * 2); ctx.fill();
  blob(tipX, tipY, 2.8, 2.8, '#fff6cf'); // lens where the beam starts
  // Head with flat-topped police cap; dark brim projects toward facing.
  const hx = lean + fx * 3.5, hy = shY - 9;
  blob(hx, hy + 1, 8.6, 9, '#e8c39a');
  if (fy > -0.35) {
    blob(hx + fx * 3 - 2.8, hy + 2, 1.15, 1.15, '#141a28');
    blob(hx + fx * 3 + 2.8, hy + 2, 1.15, 1.15, '#141a28');
  }
  ctx.fillStyle = '#1d3263'; // cap dome, flat top
  ctx.beginPath();
  ctx.ellipse(hx, hy - 2.5, 9.6, 7.6, 0, Math.PI, Math.PI * 2);
  ctx.lineTo(hx + 9.6, hy - 1); ctx.lineTo(hx - 9.6, hy - 1);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#8fa8cc'; ctx.lineWidth = 1.3;
  ctx.beginPath(); ctx.ellipse(hx, hy - 2.5, 9.6, 7.6, 0, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke();
  blob(hx + fx * 8.5, hy - 0.5 + fy * 2.5, 7.5, 3, '#101c38'); // brim
  blob(hx + fx * 5, hy - 6, 1.9, 1.9, '#e8c85a'); // cap badge
  ctx.restore();
}

function drawWorld() {
  // Floor: deep blue-black boards with a faint checker so movement reads.
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    ctx.fillStyle = (x + y) % 2 ? '#10182c' : '#0d1424';
    ctx.fillRect(x * TILE, y * TILE, TILE, TILE);
  }
  // Lamp light pools under everything else.
  for (const l of lamps) if (l.on) {
    const g = ctx.createRadialGradient(l.x, l.y, 6, l.x, l.y, 150);
    g.addColorStop(0, 'rgba(255,214,130,0.34)');
    g.addColorStop(1, 'rgba(255,214,130,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(l.x, l.y, 150, 0, Math.PI * 2); ctx.fill();
  }
  // Exit door and relic pedestal glow first, so the goal is never hidden.
  ctx.fillStyle = hasRelic ? '#1d5c3a' : '#17301f';
  ctx.fillRect(exitTile.x * TILE + 3, exitTile.y * TILE + 3, TILE - 6, TILE - 6);
  ctx.strokeStyle = hasRelic ? '#4dff9d' : '#2e7d52';
  ctx.lineWidth = 2;
  ctx.strokeRect(exitTile.x * TILE + 3, exitTile.y * TILE + 3, TILE - 6, TILE - 6);
  ctx.fillStyle = '#b8ffd6';
  ctx.font = 'bold 11px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('EXIT', exitTile.cx, exitTile.cy + 4);
  if (!relic.taken) {
    const pulse = 0.75 + Math.sin(performance.now() / 280) * 0.25;
    const g = ctx.createRadialGradient(relic.x, relic.y, 2, relic.x, relic.y, 46);
    g.addColorStop(0, `rgba(255,205,80,${0.55 * pulse})`);
    g.addColorStop(1, 'rgba(255,205,80,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(relic.x, relic.y, 46, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#3a2c12';
    ctx.fillRect(relic.x - 13, relic.y + 4, 26, 10);
    ctx.fillStyle = '#ffd24d';
    ctx.beginPath();
    ctx.moveTo(relic.x, relic.y - 15); ctx.lineTo(relic.x + 9, relic.y);
    ctx.lineTo(relic.x, relic.y + 7); ctx.lineTo(relic.x - 9, relic.y);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fff3cf';
    ctx.font = 'bold 10px Georgia, serif';
    ctx.fillText('RELIC', relic.x, relic.y - 22);
  }
  // Walls and crates (cover).
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const c = grid[y][x];
    if (c === '#') {
      ctx.fillStyle = '#26355c';
      ctx.fillRect(x * TILE, y * TILE, TILE, TILE);
      ctx.fillStyle = '#33497c';
      ctx.fillRect(x * TILE, y * TILE, TILE, 5);
      ctx.strokeStyle = 'rgba(8,12,24,0.8)';
      ctx.strokeRect(x * TILE + 0.5, y * TILE + 0.5, TILE - 1, TILE - 1);
    } else if (c === 'c') {
      ctx.fillStyle = '#5a4326';
      ctx.fillRect(x * TILE + 3, y * TILE + 3, TILE - 6, TILE - 6);
      ctx.strokeStyle = '#8a6a3d';
      ctx.lineWidth = 2;
      ctx.strokeRect(x * TILE + 3, y * TILE + 3, TILE - 6, TILE - 6);
      ctx.beginPath();
      ctx.moveTo(x * TILE + 3, y * TILE + 3); ctx.lineTo(x * TILE + TILE - 3, y * TILE + TILE - 3);
      ctx.moveTo(x * TILE + TILE - 3, y * TILE + 3); ctx.lineTo(x * TILE + 3, y * TILE + TILE - 3);
      ctx.stroke();
    }
  }
  // Pivot walls: solid panel, brass hinge handle, dashed landing outline.
  for (const p of pivots) {
    ctx.strokeStyle = 'rgba(255,210,77,0.55)';
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 2;
    for (const [tx, ty] of pivotTiles(p, !p.vertical))
      ctx.strokeRect(tx * TILE + 3, ty * TILE + 3, TILE - 6, TILE - 6);
    ctx.setLineDash([]);
    for (const [tx, ty] of pivotTiles(p)) {
      ctx.fillStyle = '#4a3a63';
      ctx.fillRect(tx * TILE + 2, ty * TILE + 2, TILE - 4, TILE - 4);
      ctx.strokeStyle = '#9a7fd4';
      ctx.strokeRect(tx * TILE + 2, ty * TILE + 2, TILE - 4, TILE - 4);
    }
    const h = tileCenter(p.hx, p.hy);
    ctx.fillStyle = '#ffd24d';
    ctx.beginPath(); ctx.arc(h.x, h.y, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#4a3200';
    ctx.font = 'bold 10px Georgia, serif';
    ctx.fillText('E', h.x, h.y + 3.5);
  }
  // Lamps.
  for (const l of lamps) {
    ctx.fillStyle = l.on ? '#ffd982' : '#3c4356';
    ctx.beginPath(); ctx.arc(l.x, l.y, 7, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = l.on ? '#fff0bd' : '#59637c';
    ctx.stroke();
    ctx.fillStyle = l.on ? '#6b5320' : '#9aa5bd';
    ctx.font = 'bold 8px Georgia, serif';
    ctx.fillText('E', l.x, l.y + 3);
  }
  // Noise rings: running and coin landings, exactly the radius guards hear.
  for (const r of rings) {
    ctx.strokeStyle = `rgba(140,200,255,${r.a})`;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2); ctx.stroke();
  }
  // Vision cones above the floor, below the actors.
  for (const c of cameras) drawCone(c, 150, 0.85, c.suspicion);
  for (const g of guards) drawCone({ x: g.x + Math.cos(g.angle) * 26, y: g.y - 14 + Math.sin(g.angle) * 8, angle: g.angle }, 168, 1.25, g.suspicion); // cone starts at the torch lens
  // Coins in flight / landed, spinning on their edge axis.
  for (const coin of coinsThrown) drawCoin(coin);
  // CCTV cameras: wall bracket, housing, lens, blinking red LED.
  for (const c of cameras) drawCamera(c);
  // Guards: navy uniform, cap brim toward facing, flashlight dot, tell arrow.
  for (const g of guards) {
    if (g.tellAngle !== null && g.tellAngle !== undefined) {
      ctx.strokeStyle = 'rgba(255,226,150,0.75)';
      ctx.lineWidth = 2;
      const tx = g.x + Math.cos(g.tellAngle) * 30, ty = g.y + Math.sin(g.tellAngle) * 30;
      ctx.beginPath(); ctx.moveTo(g.x, g.y); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.fillStyle = 'rgba(255,226,150,0.9)';
      ctx.beginPath();
      ctx.moveTo(tx + Math.cos(g.tellAngle) * 7, ty + Math.sin(g.tellAngle) * 7);
      ctx.lineTo(tx + Math.cos(g.tellAngle + 2.5) * 6, ty + Math.sin(g.tellAngle + 2.5) * 6);
      ctx.lineTo(tx + Math.cos(g.tellAngle - 2.5) * 6, ty + Math.sin(g.tellAngle - 2.5) * 6);
      ctx.closePath(); ctx.fill();
    }
    drawGuard(g, 1.15);
    suspicionBar(g.x, g.y, g.suspicion);
  }
  drawThief(player, 1.15);
  // Context prompt: teach E exactly when it does something.
  if (screen === 'play' && !helpOpen) {
    let prompt = null;
    for (const p of pivots) {
      const h = tileCenter(p.hx, p.hy);
      if (Math.hypot(player.x - h.x, player.y - h.y) < 64) prompt = 'E — swing the wall';
    }
    if (!prompt) for (const l of lamps)
      if (Math.hypot(player.x - l.x, player.y - l.y) < 52)
        prompt = l.on ? 'E — turn lamp OFF (dark = safe)' : 'E — turn lamp on';
    if (prompt) {
      ctx.font = 'bold 14px Georgia, serif';
      ctx.textAlign = 'center';
      const w = ctx.measureText(prompt).width + 22;
      ctx.fillStyle = 'rgba(5,7,13,0.82)';
      ctx.fillRect(player.x - w / 2, player.y - 52, w, 24);
      ctx.strokeStyle = '#ffd24d'; ctx.lineWidth = 1;
      ctx.strokeRect(player.x - w / 2, player.y - 52, w, 24);
      ctx.fillStyle = '#ffe9a8';
      ctx.fillText(prompt, player.x, player.y - 36);
    }
  }
  // Aim line for the coin throw.
  if (screen === 'play' && coinCount > 0) {
    ctx.strokeStyle = 'rgba(255,210,77,0.4)';
    ctx.setLineDash([4, 6]);
    ctx.beginPath(); ctx.moveTo(player.x, player.y); ctx.lineTo(mouse.x, mouse.y - HUD); ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(255,210,77,0.8)';
    ctx.beginPath(); ctx.arc(mouse.x, mouse.y - HUD, 7, 0, Math.PI * 2); ctx.stroke();
  }
}

function drawHUD() {
  ctx.fillStyle = '#070b16';
  ctx.fillRect(0, 0, W, HUD);
  ctx.strokeStyle = '#1c2a4a';
  ctx.beginPath(); ctx.moveTo(0, HUD - 0.5); ctx.lineTo(W, HUD - 0.5); ctx.stroke();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#e9e2cf';
  ctx.font = 'bold 15px Georgia, serif';
  ctx.fillText(`GHOSTLIGHT · ${FLOORS[floorIdx].name}`, 14, 25);
  ctx.font = '14px Georgia, serif';
  ctx.fillStyle = hasRelic ? '#4dff9d' : '#ffd24d';
  ctx.fillText(hasRelic ? 'Relic in bag → EXIT' : `Steal ${FLOORS[floorIdx].relic}`, 372, 25);
  ctx.fillStyle = '#e9e2cf';
  ctx.fillText(`Coins ${coinCount}`, 566, 25);
  const mm = String(Math.floor(floorTime / 60)), ss = String(Math.floor(floorTime % 60)).padStart(2, '0');
  ctx.fillText(`${mm}:${ss}`, 642, 25);
  // Eye meter: the honest visibility readout.
  const v = player ? visibility() : 0;
  ctx.fillStyle = '#9aa5bd';
  ctx.fillText('EYE', 692, 25);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(726, 14, 104, 12);
  ctx.fillStyle = v > 0.7 ? '#ff4632' : v > 0.42 ? '#ffb03c' : '#4dff9d';
  ctx.fillRect(726, 14, 104 * v, 12);
  ctx.strokeStyle = '#59637c';
  ctx.strokeRect(726, 14, 104, 12);
  // Help button, always visible, reopens the how-to-play card.
  ctx.fillStyle = helpOpen ? '#2b4066' : '#16244a';
  ctx.fillRect(HELP_BTN.x, HELP_BTN.y, HELP_BTN.w, HELP_BTN.h);
  ctx.strokeStyle = '#8fd8ff'; ctx.lineWidth = 1.5;
  ctx.strokeRect(HELP_BTN.x, HELP_BTN.y, HELP_BTN.w, HELP_BTN.h);
  ctx.fillStyle = '#dff2ff';
  ctx.font = 'bold 14px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('?  HELP (H)', HELP_BTN.x + HELP_BTN.w / 2, HELP_BTN.y + 18);
  ctx.textAlign = 'left';
  if (messageT > 0 && message) {
    ctx.textAlign = 'center';
    ctx.font = 'italic 16px Georgia, serif';
    ctx.fillStyle = 'rgba(5,7,13,0.72)';
    const w = ctx.measureText(message).width + 28;
    ctx.fillRect(W / 2 - w / 2, H - 44, w, 30);
    ctx.fillStyle = '#f2ead8';
    ctx.fillText(message, W / 2, H - 24);
  }
  if (paused) {
    ctx.textAlign = 'center';
    ctx.font = 'bold 34px Georgia, serif';
    ctx.fillStyle = '#f2ead8';
    ctx.fillText('PAUSED — P to resume', W / 2, H / 2);
  }
}

function panel(title, lines, footer) {
  ctx.fillStyle = 'rgba(4,6,12,0.82)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd24d';
  ctx.font = 'bold 54px Georgia, serif';
  ctx.fillText(title, W / 2, 190);
  ctx.fillStyle = '#e9e2cf';
  ctx.font = '19px Georgia, serif';
  lines.forEach((line, i) => ctx.fillText(line, W / 2, 250 + i * 30));
  ctx.fillStyle = '#8fd8ff';
  ctx.font = 'bold 20px Georgia, serif';
  ctx.fillText(footer, W / 2, 250 + lines.length * 30 + 44);
}

// How-to-play card: shown at the start and reopenable any time with H or the
// HELP button. Simple English, every line matches a real control below.
function drawHelp(isTitle) {
  ctx.fillStyle = 'rgba(4,6,12,0.78)';
  ctx.fillRect(0, 0, W, H);
  const x = 96, y = 64, w = W - 192, h = H - 128;
  ctx.fillStyle = '#0d1526';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#ffd24d'; ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd24d';
  ctx.font = 'bold 40px Georgia, serif';
  ctx.fillText(isTitle ? 'GHOSTLIGHT' : 'HOW TO PLAY', W / 2, y + 52);
  ctx.fillStyle = '#f2ead8';
  ctx.font = 'bold 19px Georgia, serif';
  ctx.fillText('Goal: steal the glowing RELIC, then reach the green EXIT unseen.', W / 2, y + 84);
  // Legend with the real characters, so players know who is who.
  drawThief({ x: x + 92, y: y + 148, angle: 0.5, sneak: false, moving: true, walk: 1.2 }, 1.3);
  drawGuard({ x: x + w - 92, y: y + 148, angle: Math.PI - 0.5, state: 'patrol', movingNow: true, walk: 1.2 }, 1.3);
  ctx.font = 'bold 15px Georgia, serif';
  ctx.fillStyle = '#a8c8e8';
  ctx.fillText('YOU — the thief', x + 92, y + 172);
  ctx.fillStyle = '#d8d2ae';
  ctx.fillText('GUARD — avoid his light', x + w - 92, y + 172);
  const rows = [
    ['WASD / Arrows', 'Move. Running is LOUD — blue ring = how far guards hear.'],
    ['Hold Shift', 'Sneak: slow, silent, harder to see. Hide behind crates.'],
    ['Mouse + Click / Space', 'Throw a coin where you aim. Guards walk to the noise.'],
    ['E', 'Lamp on/off for dark routes. Brass hinge: swing the wall.'],
    ['Stay out of the cones', 'Light cones fill the ? meter. Full meter = spotted!'],
    ['EYE meter (top)', 'Green = hidden in dark. Red = in bright light, easy to see.'],
    ['R · P · M · H', 'Restart floor · Pause · Mute · This help card.'],
  ];
  ctx.textAlign = 'left';
  rows.forEach(([key, text], i) => {
    const ry = y + 198 + i * 36;
    ctx.fillStyle = '#1c2a4a';
    ctx.fillRect(x + 36, ry - 20, 196, 28);
    ctx.strokeStyle = '#59637c'; ctx.lineWidth = 1;
    ctx.strokeRect(x + 36, ry - 20, 196, 28);
    ctx.fillStyle = '#8fd8ff';
    ctx.font = 'bold 15px Georgia, serif';
    ctx.fillText(key, x + 48, ry);
    ctx.fillStyle = '#e9e2cf';
    ctx.font = '16px Georgia, serif';
    ctx.fillText(text, x + 248, ry);
  });
  ctx.textAlign = 'center';
  ctx.fillStyle = '#4dff9d';
  ctx.font = 'bold 21px Georgia, serif';
  ctx.fillText(isTitle ? 'Press Enter or click to start the heist' : 'Press H, Esc, or click to close and keep playing',
    W / 2, y + h - 26);
}

function draw() {
  ctx.save();
  if (shake > 0) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  ctx.translate(0, HUD);
  if (player) drawWorld();
  ctx.restore();
  drawHUD();
  if (screen === 'title') {
    drawHelp(true);
  } else if (helpOpen && screen === 'play') {
    drawHelp(false);
  } else if (screen === 'caught') {
    panel('CAUGHT', [
      `A guard grabbed you on ${FLOORS[floorIdx].name}.`,
      'Break line of sight, kill a lamp, or spend a coin — then try again.',
    ], 'Press R or click to retry this floor');
  } else if (screen === 'floorclear') {
    panel(`${ratings[floorIdx]}`, [
      `${FLOORS[floorIdx].name} cleared in ${floorTime.toFixed(0)}s with ${alerts} alert${alerts === 1 ? '' : 's'}.`,
      ratings[floorIdx] === 'GHOST' ? 'Nobody ever knew you were there.' : 'The next floor is darker and better watched.',
    ], 'Press Enter or click for the next floor');
  } else if (screen === 'win') {
    panel('THE GHOSTLIGHT HEIST', [
      `Ratings: ${ratings.join(' · ')}`,
      `Total time ${totalTime.toFixed(0)}s · total alerts ${totalAlerts}`,
      ratings.every(r => r === 'GHOST') ? 'A perfect ghost. The building keeps your secret.' : 'Out with the relics. Play again for a full GHOST run.',
    ], 'Press Enter or click to play again');
  }
}

// ---------------------------------------------------------------- input
function startRun() {
  floorIdx = 0; ratings = []; totalTime = 0; totalAlerts = 0;
  loadFloor(0);
  screen = 'play';
}

window.addEventListener('keydown', e => {
  ensureAudio();
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  keys.add(k === 'shift' ? 'shift' : k);
  if (k === 'm') say(toggleMute() ? 'Sound off.' : 'Sound on.');
  if (k === 'h' && screen === 'play') helpOpen = !helpOpen;
  if (k === 'escape' && helpOpen) helpOpen = false;
  if (k === 'p' && screen === 'play' && !helpOpen) paused = !paused;
  if (screen === 'title' && (k === 'enter' || k === ' ')) startRun();
  else if (screen === 'caught' && (k === 'r' || k === 'enter')) { loadFloor(floorIdx); screen = 'play'; }
  else if (screen === 'floorclear' && (k === 'enter' || k === ' ')) { floorIdx++; loadFloor(floorIdx); screen = 'play'; }
  else if (screen === 'win' && (k === 'enter' || k === ' ')) startRun();
  else if (screen === 'play') {
    if (k === 'r') { loadFloor(floorIdx); say('Floor restarted. The guards forget.'); }
    if (k === 'e') interact();
    if (k === ' ') throwCoin();
  }
});
window.addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
canvas.addEventListener('mousemove', e => {
  const r = canvas.getBoundingClientRect();
  mouse.x = (e.clientX - r.left) * (W / r.width);
  mouse.y = (e.clientY - r.top) * (H / r.height);
});
canvas.addEventListener('click', () => {
  ensureAudio();
  const onHelpBtn = mouse.x >= HELP_BTN.x && mouse.x <= HELP_BTN.x + HELP_BTN.w &&
                    mouse.y >= HELP_BTN.y && mouse.y <= HELP_BTN.y + HELP_BTN.h;
  if (screen === 'play' && onHelpBtn) { helpOpen = !helpOpen; return; }
  if (screen === 'play' && helpOpen) { helpOpen = false; return; }
  if (screen === 'title' || screen === 'win') startRun();
  else if (screen === 'caught') { loadFloor(floorIdx); screen = 'play'; }
  else if (screen === 'floorclear') { floorIdx++; loadFloor(floorIdx); screen = 'play'; }
  else if (!tryPivotAt(mouse.x, mouse.y - HUD)) throwCoin();
});

// Screenshot staging: ?shot=1..4 poses real gameplay states (same renderer,
// same rules) so the entry screenshots are honest renders of this code.
function stageShot(n) {
  const poses = [
    { floor: 0, px: 8.5, py: 12.5, angle: -0.6, sneak: true, guards: [[11.5, 6.5, 2.6, 0], [16.5, 9.5, 3.4, 0]], coins: 5 },
    { floor: 0, px: 12.5, py: 6.5, angle: 0, sneak: false, guards: [[15.5, 3.5, 2.2, 62], [20.5, 12.5, 3.1, 0]], coinAt: [17.5, 6.5], ringAt: [12.5, 6.5] },
    { floor: 1, px: 18.5, py: 2.5, angle: 0.4, sneak: true, guards: [[10.5, 2.5, 0.2, 38], [19.5, 6.5, -1.8, 0], [7.5, 12.5, 0, 0]], relic: true },
    { floor: 2, px: 19.5, py: 12.5, angle: 0, sneak: true, guards: [[12.5, 3.5, 1.4, 0], [5.5, 8.5, 0.6, 0], [18.5, 7.5, 2.8, 74], [13.5, 12.5, 3.1, 0]], relic: true },
  ];
  const pose = poses[n - 1];
  if (!pose) return false;
  floorIdx = pose.floor;
  loadFloor(floorIdx);
  screen = 'play';
  player.x = pose.px * TILE; player.y = pose.py * TILE;
  player.angle = pose.angle; player.sneak = pose.sneak; player.moving = !pose.sneak;
  pose.guards.forEach(([gx, gy, ga, susp], i) => {
    const g = guards[i];
    if (!g) return;
    g.x = gx * TILE; g.y = gy * TILE; g.angle = ga; g.suspicion = susp;
    g.wait = 0; g.path = [];
  });
  if (pose.relic) { relic.taken = true; hasRelic = true; }
  if (pose.coinAt) {
    // Three landed coins frozen at face / edge / three-quarter turn, so the
    // screenshot proves the spin instead of one lucky frame.
    [0.15, Math.PI / 2 - 0.12, 2.35].forEach((spin, i) => {
      coinsThrown.push({ x: pose.coinAt[0] * TILE + (i - 1) * 30, y: pose.coinAt[1] * TILE, landed: true, life: 6, t: 1, spin, spinV: 0, landT: 2 });
    });
    coinsThrown.push({ x: pose.coinAt[0] * TILE - 70, y: pose.coinAt[1] * TILE - 34, sx: 0, sy: 0, tx: 0, ty: 0, landed: false, life: 6, t: 0.55, spin: 0.85, spinV: 0, landT: 0 });
  }
  if (pose.ringAt) rings.push({ x: pose.ringAt[0] * TILE, y: pose.ringAt[1] * TILE, r: 74, max: 150, a: 0.5 });
  mouse.x = player.x + 150; mouse.y = player.y + HUD - 40;
  message = ''; messageT = 0;
  return true;
}

loadFloor(0);
const shotParam = new URLSearchParams(location.search).get('shot');
if (shotParam === '0') { screen = 'title'; } // how-to-play card over floor 1
else if (shotParam) stageShot(parseInt(shotParam, 10));

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  animT += dt;
  if (!shotParam) update(dt); // staged shots hold their pose; LEDs still blink
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
