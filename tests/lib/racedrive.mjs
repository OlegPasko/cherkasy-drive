// A race without a car: something that follows the circuit through the game's own run (checkpoints, penalties, R) and recording, for the tests of the races'
// table and for `node bot/races.mjs serve … demo`.
//   drive(track, car, opts) -> { track, rev, car, time, laps, late, trace }     what the game hands to online.js
//     opts: pace = 1.1 (of the lap worked out for the car; one speed all the way), side = 0 (m off the line, + right), dt = 1 / 30, and once in the first lap:
//       back: s where it crashes and is put back at its last checkpoint
//       miss: a ring's index, flown past `by` = 30 m to the side; r: R in the very next frame
//       wide: a checkpoint passed just too wide for the game; it drives on past the next one, then R
//       nudge: a checkpoint whose line it only touches, 9 m to the side; it rolls back 100 m, then R
//       edge: a checkpoint taken from the yards beside it, at top speed and as far aside as the game lets it pass, and R in the very next frame
//       cut: a ring; straight over the corner it makes with the next one, past both (r: R after the second)
//   corner(track, i) -> { way: [{ x, z }, { x, z }], gap (m between them) } | null     where the lines of rings i and i + 1 come nearest to each other, as far off as a ring still counts
//   stepped(track, seed) -> the track with its arches along the road from where the map has them, as props.js settleGates may put them
//   stray(track, car, seed) -> the same with { hz, back (how often R) } | null (he never got to the finish)     somebody who wanders: aims far ahead and cuts
//     the bends, swings off the line, goes past checkpoints and rings, fast and slow, presses R at bad moments or sits in the river first, 12 to 144 frames a second
import { at, gapTo, flown, speeds, CARS_P, FLY } from '../../src/game/races/line.js';
import { createRun, gateAt, gateSpot, SIDE, NEAR, START_BACK, ASIDE } from '../../src/game/races/run.js';
import { createTrace } from '../../src/game/races/trace.js';

export function stepped(T, seed) {
  let q = seed; const pick = (l) => l[(q = (q * 48271 + 11) % 2147483647) % l.length], G = T.gates, weave = (s) => T.weave.some((c) => gapTo(T, c.s0 - 14, s) < gapTo(T, c.s0 - 14, c.s1 + 14));
  return { ...T, gates: G.map((s, i) => (flown(T, s) ? s : s + pick(ASIDE.filter((o) => !o || (s + o > (i ? G[i - 1] : 0) + 40 && s + o < (G[i + 1] ?? T.len) - 40 && !weave(s + o)))))) };
}

export function corner(T, i) {
  const a = gateSpot(T, i), b = gateSpot(T, i + 1), q = a.dx * b.dz - a.dz * b.dx, on = (g, u) => { u = Math.max(8 - NEAR, Math.min(NEAR - 8, u)); return { x: g.x - g.dz * u, z: g.z + g.dx * u }; }; if (Math.abs(q) < 0.02) return null;
  const way = [on(a, ((b.x - a.x) * b.dx + (b.z - a.z) * b.dz) / q), on(b, ((a.x - b.x) * a.dx + (a.z - b.z) * a.dz) / -q)]; return { way, gap: Math.hypot(way[1].x - way[0].x, way[1].z - way[0].z) };
}

export function drive(T, car, { pace = 1.1, side = 0, dt = 1 / 30, back = null, miss = null, by = 30, r = false, wide = null, nudge = null, edge = null, cut = null } = {}) {
  const run = createRun(T, T.laps), rec = createTrace(), v = T.len / (T.par[car] * pace), thou = (q) => Math.round(q * 1000) / 1000, G = T.gates, second = cut === null ? null : cut + 1; let s = -START_BACK, way = 1, laps = [], path = null;
  const off = () => side + (miss !== null ? by * Math.max(0, 1 - Math.abs(s - G[miss]) / 300) : 0) + (wide !== null ? (gateSpot(T, wide).l + SIDE + 4 - side) * Math.max(0, 1 - Math.abs(s - G[wide]) / 80) : 0) + (nudge !== null && Math.abs(s - G[nudge]) < 130 ? 9 : 0);
  const spot = () => { const q = at(T, s), o = off(); return { x: q.x - q.dz * o, z: q.z + q.dx * o, y: T.Y?.[Math.round(((s % T.len) + T.len) % T.len / T.step) % T.n] ?? 0, yaw: Math.atan2(q.dx, q.dz) }; };
  const put = () => { s -= gapTo(T, run.back(), ((s % T.len) + T.len) % T.len) - 1.5; way = 1; p = spot(); }; // R
  let p = spot(); rec.add(0, p.x, p.y, p.z, p.yaw);
  for (let k = 0; k < 2e6 && !run.done && s < T.len * (T.laps + 1); k++) {
    const a = p; if (cut !== null && s > G[cut - 1] + 5) { path = corner(T, cut).way; s = G[cut + 2] - 5; path.push(spot()); cut = null; }
    if (edge !== null && !path && s > G[edge] - 60 && s < G[edge]) { const g = gateSpot(T, edge), on = (u, b) => ({ x: g.x - g.dz * u - g.dx * b, z: g.z + g.dx * u - g.dz * b }), w = g.l + SIDE - 0.7; path = [on(w + 70, 22), on(w, 0), on(w - 20, -6)]; s = G[edge] + 1; } // (through the yards)
    if (path) { let left = (edge === null ? v : CARS_P[car].vRoad) * dt; for (; path && left > 0;) { const q = path[0], d = Math.hypot(q.x - p.x, q.z - p.z), k = Math.min(1, left / Math.max(d, 1e-6)); p = { ...p, x: p.x + (q.x - p.x) * k, z: p.z + (q.z - p.z) * k, yaw: Math.atan2(q.x - p.x, q.z - p.z) }; left -= d; if (k === 1) path.shift(); if (!path.length) path = null; } }
    else { s += way * (nudge !== null && Math.abs(s - G[nudge]) < 15 ? 4 : v) * dt; p = spot(); }
    const got = run.step(dt, a.x, a.z, p.x, p.z, a.y, p.y); rec.add(run.time - run.late, p.x, p.y, p.z, p.yaw);
    for (const e of got) if (e.type === 'finish') laps = e.laps; else if (e.type === 'gate' && e.miss && r && (second === null || e.i === second)) { miss = path = null; put(); } else if (e.type === 'gate' && e.i === edge) { edge = path = null; put(); }
    if (miss !== null && s > G[miss] + 300) miss = null;
    if (back !== null && s > back) { back = null; put(); } else if (wide !== null && s > G[wide + 1] + 40) { wide = null; put(); }
    else if (nudge !== null && way > 0 && s > G[nudge] + 0.2) way = -1; else if (nudge !== null && way < 0 && s < G[nudge] - 100) { nudge = null; put(); }
  }
  return { track: T.id, rev: T.rev, car, time: thou(run.time), laps: laps.map(thou), late: run.late, trace: rec.end() };
}

export function stray(T, car, seed) {
  let q = seed >>> 0; const rnd = () => { q = (q + 0x6d2b79f5) >>> 0; let t = Math.imul(q ^ (q >>> 15), 1 | q); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
  const P = CARS_P[car], V = speeds(Array.from(T.X, (x, i) => [x, T.Z[i]]), P, T.air ? (i) => flown(T, i * T.step) : null), run = createRun(T, T.laps), rec = createTrace(), thou = (x) => Math.round(x * 1000) / 1000, to = (d, max) => Math.max(-max, Math.min(max, d));
  const hz = [12, 30, 60, 144][Math.floor(rnd() * 4)], high = (s) => T.Y?.[Math.round((((s % T.len) + T.len) % T.len) / T.step) % T.n] ?? 0, spot = (s) => { const a = at(T, s); return { x: a.x, y: high(s), z: a.z, yaw: Math.atan2(a.dx, a.dz) }; };
  let p = spot(-START_BACK), v = 0, far = 20, off = 0, up = 0, want = 1, next = 0, cut = 0, shy = false, creep = 0, help = Infinity, sit = false, back = 0, laps = []; rec.add(0, p.x, p.y, p.z, p.yaw);
  for (let t = 0; !run.done && t < 4 * T.laps * T.par[car];) {
    const dt = (0.7 + rnd() * 0.6) / hz, air = flown(T, run.s); t += dt;
    if ((next -= dt) < 0) { next = 0.5 + rnd() * 6; far = air ? 15 + rnd() * rnd() * 400 : 10 + rnd() * 45; off = (rnd() - 0.5) * 2 * (air ? (rnd() < 0.35 ? 175 : 20) : rnd() < 0.12 ? 26 : 5); up = (rnd() - 0.5) * 12; want = rnd(); cut = air && rnd() < 0.4 ? 1 + Math.floor(rnd() * 3) : 0; }
    const g = cut && air ? gateSpot(T, Math.min(T.gates.length, run.gate + cut)) : null, a = g ?? at(T, run.s + far), dx = a.x - a.dz * off - p.x, dz = a.z + a.dx * off - p.z, turn = Math.atan2(dx, dz) - p.yaw; // cut: straight to a ring behind the next one
    const slow = shy && !air && gapTo(T, run.s, gateAt(T, run.gate)) < 10, fast = sit ? 0 : creep > 0 ? -3 : slow ? 3 : air ? FLY.slow + want * (P.fly - FLY.slow) : V[Math.floor(run.s / T.step) % T.n] * (0.5 + want * 0.55); creep -= dt; // shy: creeps over the line of a checkpoint and back
    v = sit || slow || creep > 0 ? fast : v + to(fast - v, (fast < v ? P.aBrake : P.aEngine) * dt); const yaw = p.yaw + (creep > 0 ? 0 : to(Math.atan2(Math.sin(turn), Math.cos(turn)), (air ? FLY.turn / (1 + v / FLY.turnV) : Math.min(1.4, 1.4 * P.latMax / Math.max(v, 1))) * dt));
    const was = p; p = { x: p.x + Math.sin(yaw) * v * dt, y: p.y + to(high(run.s) + (air ? up : 0) - p.y, 14 * dt), z: p.z + Math.cos(yaw) * v * dt, yaw };
    const got = run.step(dt, was.x, was.z, p.x, p.z, was.y, p.y); rec.add(run.time - run.late, p.x, p.y, p.z, p.yaw);
    for (const e of got) if (e.type === 'finish') laps = e.laps; else { if (shy && !air) { creep = rnd() * 5; if (rnd() < 0.5) help = creep + rnd(); } shy = rnd() < 0.15; if (e.type === 'gate' && rnd() < (e.miss ? 0.5 : 0.04)) help = rnd() * rnd() * 2; } // (R right behind a checkpoint)
    if (help === Infinity) { if (rnd() < dt / 40) help = rnd(); else if ((run.missed && !g) || run.off > 4) { help = 0.2 + rnd() * 4; sit = rnd() < 0.3; } } // (sit: in the river, or wedged)
    if (!run.done && (help -= dt) <= 0) { const s = run.back() + 1.5; p = spot(s); v = flown(T, s) ? 50 : 0; help = Infinity; next = creep = 0; sit = shy = false; back += 1; }
  }
  return run.done ? { track: T.id, rev: T.rev, car, time: thou(run.time), laps: laps.map(thou), late: run.late, trace: rec.end(), hz, back } : null;
}
