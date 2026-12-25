// The geometry of a race circuit: pure functions, no three.js and no DOM (the compiler, the game and the tests share it).
//   A line is a closed list of points [[x, z], ...] at an even step; s is the way driven along it from the start line (m).
//   decodeTrack(t) -> track    one entry of public/assets/cherkasy/map_races.json (tools/cherkasy/build_tracks.mjs) unpacked:
//     { id, len, rev, n, step, X, Z, L, R (Float32Array per point: the spot, the way to the kerb on the left / right),
//       turns: [{ s0, s1, ang (deg, + right), r (m), to (the street behind it, '' if it is the same) }], gates: [s, ...], close: [{ x, z, dir (rad), w, kind, arrow }],
//       air: { s0, s1, run } | null (a circuit with a flight: where the wheels leave the ground and where they meet it again; the runway before it, m:
//       it begins behind the last real turn), Y (Float32Array | null: the
//       height over the sea in the air, 0 on the ground), ringY ([the middle of each ring, the same way, 0 for a checkpoint on the road] | null), F (Uint8Array | null: 1 where the way is in the air over the street's traffic), laps,
//       weave: [{ s0, s1 (its first and last barrier), n, side (of the first: -1 left, 1 right) }] (the chicanes), par, hard }
//   flown(track, s) -> bool   is the way in the air there;   ringAt(track, i) -> bool   is checkpoint i a ring in the air
//   at(track, s, out?) -> { x, z, dx, dz, l, r }    the spot s metres along, the direction (unit), the ways to the kerbs
//   project(track, x, z, near = null, win = 60) -> { s, d (sideways, + right of the line), far (m to the line), over (m past the
//     kerb, <= 0 on the road) }   the nearest spot of the line; with `near` only the stretch within `win` m of it is asked, so a circuit
//     that crosses itself does not jump
//   gapTo(track, from, to) -> m ahead along the circuit (0 .. len)     delta(track, from, to) -> the shorter way, signed
//   speeds(Q, P, air = null) -> Float32Array   the speed a car with the physics P can hold at each point: grip in the bends, brakes
//     before them, the motor behind them; air(i): the point is flown (FLY and P.fly: the race's flight, car.js stepRaceAir)
//   lapOf(Q, P, air?) -> { time (s, a flying lap), top (m/s), V }
//   nextTurn(track, s) -> { dist, turn, weave } | null    the turn or chicane ahead (or the one being driven: dist 0); weave: it is a chicane
//   footprint(track) -> { on(x, z, pad = 0) -> bool, box: { x0, z0, x1, z1 } }    is a spot on the circuit's carriageway (pad: m
//     beyond its kerbs too); a grid of the line's pieces, so the traffic can ask it for every lane of the city
//   lightsOn(track, links) -> [{ s, axis }]    the traffic lights a car on this circuit drives up to (links: the lane network's, npc/lanes.js), in their order
//   CARS_P: what a lap needs of the two cars' physics (src/game/car/car.js P; tests/races.test.mjs keeps them in step)
export const CARS_P = {
  cybertruck: { vRoad: 58, aEngine: 10.5, pw: 200, aBrake: 15, latMax: 11.5, fly: 80 },
  roadster: { vRoad: 87, aEngine: 12.5, pw: 800, aBrake: 17, latMax: 15, fly: 88 },
};
// the flight of a race, one for both cars: W holds `cruise` m/s, Shift goes up to the car's own `fly`; turn: rad/s at rest, less with the speed
export const FLY = { cruise: 62, slow: 30, turn: 1.2, turnV: 90, thrust: 9, brake: 0.42 };
const RUNWAY = 300; // m at the most
const hyp = Math.hypot;

export function decodeTrack(t) {
  const n = t.line.length / 4, X = new Float32Array(n), Z = new Float32Array(n), L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0, x = 0, z = 0; i < n; i++) { x += t.line[4 * i]; z += t.line[4 * i + 1]; X[i] = x / 10; Z[i] = z / 10; L[i] = t.line[4 * i + 2] / 10; R[i] = t.line[4 * i + 3] / 10; }
  const step = t.len / n, air = t.air ? { s0: t.air[0], s1: t.air[1], run: Math.min(RUNWAY, ...t.turns.filter(([, , ang]) => Math.abs(ang) > 40).map(([, s1]) => mod(t.air[0] - s1, t.len))) } : null, Y = air && new Float32Array(n), F = air && new Uint8Array(n); // t.alt: [the first point, then the heights (dm), each as the difference to the one before]
  if (air) for (let k = 1, y = 0; k < t.alt.length; k++) { y += t.alt[k]; const i = (t.alt[0] + k - 1) % n; Y[i] = y / 10; F[i] = k > t.fly[0] && k < t.fly[1] ? 1 : 0; }
  return { id: t.id, len: t.len, rev: t.rev, hard: t.hard, par: t.par, n, step, X, Z, L, R, air, Y, F, gates: t.gates, weave: (t.weave ?? []).map(([s0, s1, k, side]) => ({ s0, s1, n: k, side })),
    ringY: air && t.gates.map((s) => { const k = (((s - air.s0) % t.len) + t.len) % t.len; return k < air.s1 - air.s0 ? Y[Math.round(s / step) % n] + 1 : 0; }),
    turns: t.turns.map(([s0, s1, ang, r, to = '']) => ({ s0, s1, ang, r, to })), close: t.close.map(([x, z, dir, w, kind, arrow = 0]) => ({ x, z, dir: dir * Math.PI / 180, w, kind, arrow })) };
}

const mod = (a, m) => ((a % m) + m) % m;
export function at(T, s, out = {}) {
  const f = mod(s, T.len) / T.step, i = Math.min(T.n - 1, Math.floor(f)), j = (i + 1) % T.n, k = f - i;
  const dx = T.X[j] - T.X[i], dz = T.Z[j] - T.Z[i], l = hyp(dx, dz) || 1;
  out.x = T.X[i] + dx * k; out.z = T.Z[i] + dz * k; out.dx = dx / l; out.dz = dz / l;
  out.l = T.L[i] + (T.L[j] - T.L[i]) * k; out.r = T.R[i] + (T.R[j] - T.R[i]) * k;
  return out;
}
export const flown = (T, s) => !!T.air && mod(s - T.air.s0, T.len) < mod(T.air.s1 - T.air.s0, T.len);
export const ringAt = (T, i) => i < T.gates.length && flown(T, T.gates[i]);
export function project(T, x, z, near = null, win = 60, out = {}) {
  let a = 0, c = T.n;
  if (near !== null) { a = Math.floor(mod(near - win, T.len) / T.step); c = Math.min(T.n, Math.ceil(2 * win / T.step) + 1); }
  let best = Infinity;
  for (let q = 0; q < c; q++) {
    const i = (a + q) % T.n, j = (i + 1) % T.n, ex = T.X[j] - T.X[i], ez = T.Z[j] - T.Z[i], e2 = ex * ex + ez * ez || 1;
    const t = Math.min(1, Math.max(0, ((x - T.X[i]) * ex + (z - T.Z[i]) * ez) / e2)), px = x - T.X[i] - ex * t, pz = z - T.Z[i] - ez * t, d2 = px * px + pz * pz;
    if (d2 >= best) continue;
    best = d2; const l = Math.sqrt(e2), d = (pz * ex - px * ez) / l;
    out.s = mod((i + t) * T.step, T.len); out.d = d; out.far = Math.sqrt(d2); // (past a corner of the line it is more than |d|)
    out.over = out.far - (d > 0 ? T.R[i] + (T.R[j] - T.R[i]) * t : T.L[i] + (T.L[j] - T.L[i]) * t); out.dx = ex / l; out.dz = ez / l;
  }
  return out;
}
export const gapTo = (T, from, to) => mod(to - from, T.len);
export const delta = (T, from, to) => { const g = mod(to - from, T.len); return g > T.len / 2 ? g - T.len : g; };

export function speeds(Q, P, air = null) {
  const n = Q.length, V = new Float32Array(n), ds = new Float32Array(n), W = 2; // the bend over +-2 points: a single step is noisy
  for (let i = 0; i < n; i++) {
    const a = Q[(i + n - W) % n], b = Q[i], c = Q[(i + W) % n]; ds[i] = hyp(Q[(i + 1) % n][0] - b[0], Q[(i + 1) % n][1] - b[1]);
    const ab = hyp(b[0] - a[0], b[1] - a[1]), bc = hyp(c[0] - b[0], c[1] - b[1]), ac = hyp(c[0] - a[0], c[1] - a[1]);
    const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2, k = 4 * area / (ab * bc * ac || 1);
    if (air?.(i)) { const q = 0.82 * FLY.turn / Math.max(1e-5, k), o = FLY.turnV; V[i] = Math.min(P.fly, Math.max(FLY.slow, (Math.sqrt(o * o + 4 * q * o) - o) / 2)); } // v (1 + v / turnV) = turn / k
    else V[i] = Math.min(P.vRoad, Math.sqrt(0.9 * P.latMax / Math.max(1e-5, k)));
  }
  for (let q = 2 * n - 1; q >= 0; q--) { const i = q % n, j = (i + 1) % n; V[i] = Math.min(V[i], Math.sqrt(V[j] ** 2 + 2 * (air?.(i) ? 0.6 * FLY.brake * V[j] : 0.8 * P.aBrake) * ds[i])); }
  for (let q = 0; q < 2 * n; q++) { const i = q % n, j = (i + 1) % n; V[j] = Math.min(V[j], Math.sqrt(V[i] ** 2 + 2 * (air?.(i) ? FLY.thrust * 0.7 : Math.min(P.aEngine, P.pw / Math.max(1, V[i])) * 0.92) * ds[i])); }
  return V;
}
export function lapOf(Q, P, air = null) {
  const V = speeds(Q, P, air), n = Q.length; let time = 0, top = 0;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; time += hyp(Q[j][0] - Q[i][0], Q[j][1] - Q[i][1]) / Math.max(1, (V[i] + V[j]) / 2); top = Math.max(top, V[i]); }
  return { time, top, V };
}

export function nextTurn(T, s) {
  let best = null;
  for (const L of [T.turns, T.weave]) for (const t of L) {
    const inside = gapTo(T, t.s0, s) < gapTo(T, t.s0, t.s1), dist = inside ? 0 : gapTo(T, s, t.s0);
    if (!best || dist < best.dist) best = { dist, turn: t, weave: L === T.weave };
  }
  return best;
}

export function footprint(T, reach = 12) { // reach: the widest pad it answers for
  const C = 32, cells = new Map(), key = (i, j) => (i + 4096) * 8192 + j + 4096;
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < T.n; i++) {
    if (T.F?.[i]) continue; // (the traffic goes on under a flight)
    const j = (i + 1) % T.n, w = Math.max(T.L[i], T.R[i], T.L[j], T.R[j]) + reach;
    const a0 = Math.min(T.X[i], T.X[j]) - w, a1 = Math.max(T.X[i], T.X[j]) + w, b0 = Math.min(T.Z[i], T.Z[j]) - w, b1 = Math.max(T.Z[i], T.Z[j]) + w;
    x0 = Math.min(x0, a0); x1 = Math.max(x1, a1); z0 = Math.min(z0, b0); z1 = Math.max(z1, b1);
    for (let p = Math.floor(a0 / C); p <= Math.floor(a1 / C); p++) for (let q = Math.floor(b0 / C); q <= Math.floor(b1 / C); q++) { const k = key(p, q); let c = cells.get(k); if (!c) cells.set(k, c = []); c.push(i); }
  }
  const on = (x, z, pad = 0) => {
    if (x < x0 || x > x1 || z < z0 || z > z1) return false;
    for (const i of cells.get(key(Math.floor(x / C), Math.floor(z / C))) ?? []) {
      const j = (i + 1) % T.n, ex = T.X[j] - T.X[i], ez = T.Z[j] - T.Z[i], e2 = ex * ex + ez * ez || 1;
      const t = Math.min(1, Math.max(0, ((x - T.X[i]) * ex + (z - T.Z[i]) * ez) / e2)), px = x - T.X[i] - ex * t, pz = z - T.Z[i] - ez * t;
      const w = (pz * ex - px * ez > 0 ? T.R[i] + (T.R[j] - T.R[i]) * t : T.L[i] + (T.L[j] - T.L[i]) * t) + pad;
      if (px * px + pz * pz <= w * w) return true;
    }
    return false;
  };
  return { on, box: { x0, z0, x1, z1 } };
}

export function lightsOn(T, links) {
  const out = [], q = {}, u = {}, M = Math.max(1, Math.round(6 / T.step));
  for (const l of links) {
    if (!l.signal) continue; const x = l.ax + l.dx * l.len, z = l.az + l.dz * l.len, b = Math.min(15, l.len); let far = 9, s = -1;
    for (let i = 0; i < T.n + M; i += M) { // (every pass of a circuit that comes here twice)
      const p = i < T.n && hyp(T.X[i] - x, T.Z[i] - z) < 15 ? project(T, x, z, i * T.step, 8, q) : null;
      if (p) { // (the last metres of the lane run beside the line too: another street that comes in at the same corner does not)
        const d = p.far < far && l.dx * p.dx + l.dz * p.dz > 0.75 ? Math.max(p.far, project(T, x - l.dx * b, z - l.dz * b, p.s - b, 20, u).far) : 9; if (d < far) { far = d; s = p.s; } continue;
      }
      if (s < 0) continue;
      const k = out.findIndex((o) => (o.axis === l.axis || o.axis === l.axis.pair) && Math.abs(delta(T, o.s, s)) < 12); // the lanes of one approach: the one the circuit runs in
      if (k < 0) out.push({ s, axis: l.axis, far }); else if (far < out[k].far) out[k] = { s, axis: l.axis, far };
      far = 9; s = -1;
    }
  }
  return out.sort((a, b) => a.s - b.s);
}
