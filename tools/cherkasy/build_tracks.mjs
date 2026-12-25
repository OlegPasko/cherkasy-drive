#!/usr/bin/env node
// Compiles the race circuits (src/game/races.js) from the streets of map.json: the ten (tracks.mjs), three with a flight (flights.mjs), two in the traffic (livelaps.mjs):
//   node tools/cherkasy/build_tracks.mjs [--report]   -> public/assets/cherkasy/map_races.json
// A circuit is a list of junctions (tracks.mjs: `via`, in driving order); the tool finds the way between them on the
// street graph, bends a racing line through it (as straight as the carriageways allow, MARGIN off the kerbs), and lays out
// what the race puts on the street. Run it again after a map rebuild; tests/races.test.mjs checks the result.
//   { v, tracks: [{ id, len (m), rev (changes when the line or the laps do: old times no longer compare), laps, line, turns, gates, close,
//     par: { cybertruck, roadster } (s, a lap by the speed profile), hard (the difficulty score) }] }
//     line: flat [x, z, left, right, ...] every ~STEP m from the start line on, in decimetres, x and z as differences;
//       left / right: the way to the kerb on either side of the line (dm)
//     turns: [[s0, s1, angle (deg, + right), radius (m), the street it leads into?], ...]   gates: [s, ...] the checkpoints, the start line is s = 0
//     weave: [[s of its first barrier, s of its last, how many, the side of the first (-1 left, 1 right)], ...] the chicanes
//     close: [[x, z, dir (deg, along the side street, away from the track), width, kind, arrow], ...] what bars a side street
//       (kind: 'wall' straight on at a turn, its arrows show the way: arrow -1 left, 1 right; 'truck', 'cars', 'blocks', 'banner'),
//       and the barriers of the chicanes, kind 'weave': dir along the track, the arrow to the side left open
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGraph, makeRouter, polylineOf } from './streetgraph.mjs';
import { createPolyMask } from '../../src/npc/people/mask.js';
import { CARS_P, lapOf } from '../../src/game/races/line.js';
import { TRACKS } from './tracks.mjs';
import { BONUS, LAPS } from '../../src/game/races/tracks.js';
import { FLIGHTS, FLIGHTS_RING, skyway, heights } from './flights.mjs';
import { LIVE, LIVE_GAP, liveWay, kerbsOf } from './livelaps.mjs';
import { buildLaneNetwork } from '../../src/npc/lanes.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), DIR = path.join(ROOT, 'public/assets/cherkasy');
const STEP = 5, MARGIN = 2.1, WIDER = 2.5, CLEAR = 4; // m: between the line's points; from the line to the kerb; how far a merging lane widens the way; from the kerb to a barrier
const PASS = 2.4, TIP = 2.7; // m: from the end of a chicane's barrier to the middle of the car; from the line's points to the tip of the ground between two roads (its pieces come a metre closer)
const hyp = Math.hypot, wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), DEG = 180 / Math.PI;

// ------------------------------------------------------------------------------------------------ the racing line
// The way as a chain of capsules (a street's line and half its width); a point is in when it lies in one of them.
function corridor(E, V, way) {
  const n = way.P.length / 2, S = [0], seg = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, ax = way.P[2 * i], az = way.P[2 * i + 1], bx = way.P[2 * j], bz = way.P[2 * j + 1], l = hyp(bx - ax, bz - az);
    seg.push({ ax, az, dx: bx - ax, dz: bz - az, l, h: way.W[i] / 2, s: S[i], br: way.B[i], c: way.C?.[i] ?? 0 }); S.push(S[i] + l);
  }
  const L = S[n], own = new Set(way.X);
  // the other streets round the way: a slip road runs into the avenue beside it, the asphalt there is one
  const extra = new Map(), C = 30, k = (a, b) => (a + 4096) * 8192 + (b + 4096);
  const near = new Set(); for (const s of seg) for (let t = 0; t <= s.l; t += 15) { const a = Math.floor((s.ax + s.dx * t / (s.l || 1)) / C), b = Math.floor((s.az + s.dz * t / (s.l || 1)) / C); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) near.add(k(a + i, b + j)); }
  for (const e of E) {
    if (own.has(e.id) || e.svc) continue;
    for (let i = 0; i + 3 < e.p.length; i += 2) {
      const ax = e.p[i], az = e.p[i + 1], dx = e.p[i + 2] - ax, dz = e.p[i + 3] - az, l = hyp(dx, dz), s = { ax, az, dx, dz, l, h: e.w / 2 };
      for (let t = 0; t <= l; t += 10) { const q = k(Math.floor((ax + dx * t / (l || 1)) / C), Math.floor((az + dz * t / (l || 1)) / C)); if (!near.has(q)) continue; let b = extra.get(q); if (!b) extra.set(q, b = new Set()); b.add(s); }
    }
  }
  const foot = (s, x, z) => { const t = s.l ? Math.min(1, Math.max(0, ((x - s.ax) * s.dx + (z - s.az) * s.dz) / (s.l * s.l))) : 0, px = s.ax + s.dx * t, pz = s.az + s.dz * t; return { t, px, pz, d: hyp(x - px, z - pz) }; };
  // the segments whose way lies within `win` of u
  function* around(u, win) {
    let lo = 0, hi = n - 1; const w = ((u % L) + L) % L;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (S[m] <= w) lo = m; else hi = m - 1; }
    for (let i = lo, d = w - S[lo], c = 0; c < n && d <= win + (seg[i].l || 0); c++) { yield seg[i]; i = (i + n - 1) % n; d += seg[i].l; if (d - seg[i].l > win) break; }
    for (let i = (lo + 1) % n, d = S[lo + 1] - w, c = 0; c < n && d <= win; c++) { yield seg[i]; d += seg[i].l; i = (i + 1) % n; }
  }
  // how deep a point lies in the way (m, < 0 outside), and the way in; u: where along the way it is
  function inside(x, z, u, margin, win = 45) {
    let best = null, mid = null;
    for (const s of around(u, win)) {
      const f = foot(s, x, z), m = margin && s.c ? s.h - s.c : Math.min(margin, Math.max(0.4, s.h - 0.7)), slack = s.h - m - f.d;
      if (!best || slack > best.slack) best = { ...f, slack, s };
      if (!mid || f.d - s.h < mid.d - mid.s.h) mid = { ...f, s };
    }
    if (best.slack < 0 && mid.d < mid.s.h + WIDER) { // beside the way, on a street that joins it
      for (const s of extra.get(k(Math.floor(x / C), Math.floor(z / C))) ?? []) { const f = foot(s, x, z), slack = Math.min(s.h - margin - f.d, mid.s.h + WIDER - margin - mid.d); if (slack > best.slack) best = { ...f, slack, s }; }
    }
    return { slack: best.slack, px: best.px, pz: best.pz, d: best.d, u: mid.s.s + mid.t * mid.s.l };
  }
  // beside a chicane's barrier the way is only what is left open, and a tip of ground (r) is rounded: how far a point stands too deep on their side
  const bars = []; // { x, z, dx, dz (along the way), nx, nz (toward its side), t (its end, m from (x, z) along n) | r, u }
  const barred = (x, z, u, reach) => { let v = 0, by = null; for (const b of bars) { const a = Math.abs((x - b.x) * b.dx + (z - b.z) * b.dz); if (a > (b.r ?? reach) || Math.abs(turnOf(u, b.u, L)) > 60) continue; const d = (x - b.x) * b.nx + (z - b.z) * b.nz + (b.r ? Math.sqrt(b.r * b.r - a * a) : PASS - b.t); if (d > v) { v = d; by = b; } } return by && { v, nx: by.nx, nz: by.nz }; };
  const at = (u) => { const w = ((u % L) + L) % L; let lo = 0, hi = n - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (S[m] <= w) lo = m; else hi = m - 1; } const s = seg[lo], t = s.l ? (w - S[lo]) / s.l : 0; return [s.ax + s.dx * t, s.az + s.dz * t]; };
  return { L, S, seg, inside, at, bars, barred };
}
// As little bending as the way allows: gradient steps on the squared second difference, every point pushed back into the way
function racingLine(way) {
  let Q = null, U = null;
  for (const [step, rounds] of [[12, 1000], [7, 900], [STEP, 900]]) {
    if (!Q) { const n = Math.max(12, Math.round(way.L / step)); Q = []; U = []; for (let i = 0; i < n; i++) { const u = way.L * i / n; Q.push(way.at(u)); U.push(u); } } else [Q, U] = resample(Q, U, step, way.L);
    for (let r = 0; r < rounds; r++) {
      const n = Q.length, N = new Array(n), M = new Array(n);
      for (let i = 0; i < n; i++) {
        const a = Q[(i + n - 2) % n], b = Q[(i + n - 1) % n], c = Q[i], d = Q[(i + 1) % n], e = Q[(i + 2) % n];
        const x = c[0] + 0.11 * (-a[0] + 4 * b[0] - 6 * c[0] + 4 * d[0] - e[0]), z = c[1] + 0.11 * (-a[1] + 4 * b[1] - 6 * c[1] + 4 * d[1] - e[1]);
        const f = way.inside(x, z, U[i], MARGIN, 2.5 * step); M[i] = f.u;
        N[i] = f.slack >= 0 || !f.d ? [x, z] : [x + (f.px - x) * -f.slack / f.d, z + (f.pz - z) * -f.slack / f.d];
        const w = way.bars.length ? way.barred(N[i][0], N[i][1], f.u, Math.max(3.4, 0.55 * step)) : null; if (w) N[i] = [N[i][0] - w.nx * w.v, N[i][1] - w.nz * w.v];
      }
      Q = N;
      // where along the way the points are goes up evenly: a chain that jumps to the other carriageway is pulled back round the turn
      for (let i = 0; i < n; i++) { const u = M[i], a = turnOf(u, M[(i + n - 1) % n], way.L), b = turnOf(u, M[(i + 1) % n], way.L); U[i] = ((u + (a + b) / 4) % way.L + way.L) % way.L; }
      if ((r % 60 === 59 && r < rounds - 20) || r === rounds - 6) [Q, U] = resample(Q, U, step, way.L); // (it cuts the corners a little: a few more rounds after the last one)
    }
  }
  return { Q, U };
}
const turnOf = (a, b, L) => ((b - a) % L + 1.5 * L) % L - L / 2; // the shorter way from a to b along the circuit
function resample(Q, U, step, L) {
  const n = Q.length, S = [0]; for (let i = 0; i < n; i++) S.push(S[i] + hyp(Q[(i + 1) % n][0] - Q[i][0], Q[(i + 1) % n][1] - Q[i][1]));
  const m = Math.max(12, Math.round(S[n] / step)), q = [], u = [];
  for (let k = 0, i = 0; k < m; k++) {
    const s = S[n] * k / m; while (S[i + 1] < s) i++;
    const f = (s - S[i]) / (S[i + 1] - S[i] || 1), a = Q[i], b = Q[(i + 1) % n], du = turnOf(U[i], U[(i + 1) % n], L);
    q.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]); u.push(((U[i] + du * f) % L + L) % L);
  }
  return [q, u];
}

// ------------------------------------------------------------------------------------------------ what the race puts there
function turnsOf(Q, step) { // runs of one-sided bending: [[i0, i1, angle deg (+ right), smallest radius]]
  const n = Q.length, dir = (i) => { const a = Q[(i + n) % n], b = Q[(i + 1 + n) % n]; return Math.atan2(b[1] - a[1], b[0] - a[0]); };
  const K = Q.map((_, i) => wrap(dir(i) - dir(i - 1)) / step), k = K.map((_, i) => (K[(i + n - 1) % n] + 2 * K[i] + K[(i + 1) % n]) / 4);
  const LIM = 1 / 130, runs = []; let i0 = k.findIndex((v, i) => Math.abs(v) < LIM && Math.abs(k[(i + 1) % n]) >= LIM); if (i0 < 0) return [];
  for (let c = 1, cur = null; c <= n; c++) {
    const i = i0 + c, v = k[i % n], sg = Math.abs(v) < LIM ? 0 : Math.sign(v);
    if (cur && sg !== cur.sg) { runs.push(cur); cur = null; }
    if (sg) { cur ??= { a: i, b: i, sg, ang: 0, r: Infinity }; cur.b = i; cur.ang += v * step * DEG; cur.r = Math.min(cur.r, 1 / Math.abs(v)); }
  }
  const out = [];
  for (const t of runs) { const p = out.at(-1); if (p && p.sg === t.sg && (t.a - p.b) * step < 18) { p.b = t.b; p.ang += t.ang; p.r = Math.min(p.r, t.r); } else out.push(t); }
  return out.filter((t) => Math.abs(t.ang) > 20);
}

// Where two roads run together their widths reach over the tip of the ground between them, and a line that turns there would cut it:
// each such spot is something to keep off, like the end of a barrier on the inner side of the turn
function tips(Q, U, asphalt, sky) {
  const n = Q.length, out = [], cut = Q.map(([x, z], i) => { const P = []; if (sky(U[i])) return P; for (const a of [-0.6, -0.3, 0, 0.3, 0.6]) for (const b of [-0.6, -0.3, 0, 0.3, 0.6]) if (a * a + b * b <= 0.4 && !asphalt(x + a, z + b)) P.push([x + a, z + b, a, b]); return P; });
  for (let i = 0; i < n; i++) {
    if (!cut[i].length || cut[(i + n - 1) % n].length) continue;
    const P = []; let k = i; while (cut[k % n].length && k < i + n) P.push(...cut[k++ % n]);
    const m = (i + k - 1) >> 1, a = Q[(m + n - 3) % n], c = Q[m % n], b = Q[(m + 3) % n], l = hyp(b[0] - a[0], b[1] - a[1]) || 1, dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l;
    // which side the ground is on: where the spots lie, or (the line is over it already) the inner side of the turn; right of (dx, dz) is (-dz, dx)
    const over = cut.slice(i, Math.min(n, k)).some((q) => q.some((p) => !p[2] && !p[3])), bend = (c[0] - a[0]) * (b[1] - c[1]) - (c[1] - a[1]) * (b[0] - c[0]);
    const inner = Math.sign(over ? bend : P.reduce((q, p) => q - p[2] * dz + p[3] * dx, 0)) || 1, nx = -dz * inner, nz = dx * inner;
    const tip = P.reduce((q, p) => (p[0] * nx + p[1] * nz < q[0] * nx + q[1] * nz ? p : q)); out.push({ x: tip[0], z: tip[1], dx, dz, nx, nz, r: TIP, u: U[m % n] });
  }
  return out;
}
// How far apart n barriers stand on a straight road W wide, each leaving `gap` open, for the best line through them to hold
// `v` m/s: that line on its own (y across the road, the least bending, as racingLine works it out), d by halving
function spacing(W, gap, n, v) {
  const h = W / 2, limit = h - MARGIN, end = gap - h; // a barrier on the right leaves the car y <= end - PASS + ... mirrored on the left
  const holds = (d) => {
    const half = (n - 1) * d / 2, S = half + 120; let Y = null, from = 0;
    for (const [step, rounds] of [[12, 1000], [7, 900], [STEP, 900]]) {
      const N = Math.round(2 * S / step), old = Y, was = from; Y = new Float64Array(N + 1); from = step; if (old) for (let i = 0; i <= N; i++) { const f = i * step / was, a = Math.min(old.length - 1, Math.floor(f)), b = Math.min(old.length - 1, a + 1); Y[i] = old[a] + (old[b] - old[a]) * (f - a); }
      const hold = Array.from({ length: N + 1 }, (_, i) => { const s = i * step - S; for (let q = 0; q < n; q++) if (Math.abs(s - (q * d - half)) <= Math.max(3.4, 0.55 * step)) return q % 2 ? -1 : 1; return 0; });
      for (let r = 0; r < rounds; r++) { const A = Y; Y = new Float64Array(N + 1); for (let i = 0; i <= N; i++) { const q = (k) => A[Math.min(N, Math.max(0, i + k))]; let y = A[i] + 0.11 * (-q(-2) + 4 * q(-1) - 6 * A[i] + 4 * q(1) - q(2)); y = Math.min(limit, Math.max(-limit, y)); if (hold[i]) y = hold[i] > 0 ? Math.min(y, end - PASS) : Math.max(y, PASS - end); Y[i] = y; } }
    }
    const Q = Array.from(Y, (y, i) => [i * STEP, y]); let k = 0; for (let i = 2; i + 2 < Q.length; i++) { const [a, b, c] = [Q[i - 2], Q[i], Q[i + 2]], ab = hyp(b[0] - a[0], b[1] - a[1]), bc = hyp(c[0] - b[0], c[1] - b[1]), ac = hyp(c[0] - a[0], c[1] - a[1]); k = Math.max(k, 2 * Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / (ab * bc * ac)); }
    return Math.sqrt(0.9 * CARS_P.cybertruck.latMax / Math.max(1e-5, k));
  };
  let lo = 17, hi = 72; if (holds(lo) >= v) return lo; if (holds(hi) <= v) return hi;
  for (let q = 0; q < 6; q++) { const m = (lo + hi) / 2; if (holds(m) < v) lo = m; else hi = m; } return (lo + hi) / 2;
}
// Chicanes: on a long straight barriers reach into the road by turns from either kerb and the car weaves between them. A long
// straight gets one per T.weave[0] metres, away from the turns, the start, bridges and the mouths of side streets; the barriers
// stand as far apart as the weave asks for at T.weave[2] km/h. -> [{ u0, u1 (along the way), side, bars, d }]
function chicanes(T, way, { Q, U }, G, ids, asphalt, log) {
  const [over, n, kmh] = T.weave ?? []; if (!n) return [];
  const L = way.L, apart = new Map(), dOf = (W, gap) => { const k = Math.round(W * 4); if (!apart.has(k)) apart.set(k, spacing(W, gap, n, kmh / 3.6)); return apart.get(k); }, len = Q.reduce((s, q, i) => s + hyp(Q[(i + 1) % Q.length][0] - q[0], Q[(i + 1) % Q.length][1] - q[1]), 0);
  const dirU = (u, k = 5) => { const a = way.at(u - k), b = way.at(u + k), l = hyp(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  const segAt = (u) => { const w = ((u % L) + L) % L; return way.seg.findLast((s) => s.s <= w) ?? way.seg[0]; };
  const kerb = (u, e) => { const [x, z] = way.at(u), [dx, dz] = dirU(u); let d = 0; while (d < 16 && asphalt(x - dz * e * (d + 0.25), z + dx * e * (d + 0.25))) d += 0.25; return d; }; // right (e = 1) is (-dz, dx)
  // where other streets leave the way, and to which side
  const mouths = [], onWay = new Set(ids.map((q) => q[0])); let sum = 0;
  for (const [ei, back] of ids) {
    const e = G.E[ei], v = back ? e.b : e.a, [dx, dz] = dirU(sum);
    for (const q of G.V[v].e) { if (onWay.has(q)) continue; const o = G.E[q], p = o.p, m = p.length, w = o.a === v ? [p[2] - p[0], p[3] - p[1]] : [p[m - 4] - p[m - 2], p[m - 3] - p[m - 1]]; mouths.push({ u: sum, side: -dz * w[0] + dx * w[1] > 0 ? 1 : -1, half: o.w / 2, svc: o.svc }); }
    sum += e.len;
  }
  const bridges = G.E.filter((e) => e.br).map((e) => { const m = Math.floor(e.p.length / 4) * 2; return [(e.p[m] + e.p[Math.max(0, m - 2)]) / 2, (e.p[m + 1] + e.p[Math.max(1, m - 1)]) / 2, e.len / 2]; });
  const uStart = U[Q.reduce((b, q, i) => (hyp(q[0] - T.start[0], q[1] - T.start[1]) < hyp(Q[b][0] - T.start[0], Q[b][1] - T.start[1]) ? i : b), 0)];
  const bends = turnsOf(Q, len / Q.length).filter((t) => Math.abs(t.ang) > 20 && t.r < 100).map((t) => [U[t.a % Q.length], U[t.b % Q.length]]).sort((a, b) => a[0] - b[0]), out = [];
  const ahead = (a, b) => ((b - a) % L + L) % L;
  const uAt = ([x, z]) => U[Q.reduce((b, q, i) => (hyp(q[0] - x, q[1] - z) < hyp(Q[b][0] - x, Q[b][1] - z) ? i : b), 0)], up = T.sky && uAt(T.lift) - 380, aloft = (u) => !!T.sky && ahead(up, u) < ahead(up, uAt(T.land) + 250); // a flight, its runway and the room to brake behind it
  bends.forEach(([, from], i) => {
    const F = ahead(from, bends[(i + 1) % bends.length][0]), k = Math.floor((F - 60) / over);
    for (let j = 1; j <= k; j++) {
      const want = from + F * j / (k + 1); let best = null;
      for (let o = -90; o <= 90; o += 3) {
        const mid = want + o, own0 = segAt(mid).h + 0.4, W = Math.min(own0, kerb(mid, -1)) + Math.min(own0, kerb(mid, 1)), gap = Math.min(6.6, Math.max(5, 0.44 * W)); if (W < 7.4 || W > 24 || aloft(mid)) continue;
        const d = dOf(W, gap), u0 = mid - (n - 1) * d / 2, u1 = u0 + (n - 1) * d;
        if (ahead(from, u0) < 62 || ahead(from, u0) > F || ahead(from, u1) > F - 66) continue;
        const st = turnOf(uStart, mid, L), half = (n - 1) * d / 2; if (st - half < 190 && st + half > -75) continue; // the start: its fences, the grid and room to get going
        const [ax, az] = dirU(u0 - 20), [bx, bz] = dirU(u1 + 20); if (Math.abs(wrap(Math.atan2(bz, bx) - Math.atan2(az, ax))) * DEG > 24) continue;
        let score = -0.06 * Math.abs(o), fine = true; const f0 = segAt(u0 - 12).h;
        const [cx, cz] = way.at(mid); if ((T.free ?? []).some(([x, z, r]) => hyp(x - cx, z - cz) < r) || bridges.some(([x, z, r]) => hyp(x - cx, z - cz) < r + half + 25)) continue;
        for (const s of way.seg) if (Math.abs(turnOf(mid, s.s + s.l / 2, L)) > half + 110 && hyp(s.ax + s.dx / 2 - cx, s.az + s.dz / 2 - cz) < half + s.l / 2 + 26) { const t = s.l ? Math.min(1, Math.max(0, ((cx - s.ax) * s.dx + (cz - s.az) * s.dz) / (s.l * s.l))) : 0; if (hyp(s.ax + s.dx * t - cx, s.az + s.dz * t - cz) < half + 20) fine = false; }
        for (let q = u0 - 14; fine && q <= u1 + 14; q += 7) if (Math.abs(segAt(q).h - f0) > 0.6 || segAt(q).br) fine = false;
        if (!fine) continue;
        for (const first of [-1, 1]) {
          let c = score; const bars = [];
          for (let q = 0; q < n && c > -1e3; q++) {
            const u = u0 + q * d, side = q % 2 ? -first : first, h = segAt(u).h, own = kerb(u, side), far = Math.min(h + 0.4, kerb(u, -side)), [x, z] = way.at(u), [dx, dz] = dirU(u);
            if (own + far < 7.4 || own > h + 6 || Math.min(own, far) < h - 1.2) { c = -1e4; break; } // a junction or the other carriageway beside it (a bay is closed off with it)
            for (const m of mouths) { const g = Math.abs(turnOf(u, m.u, L)) - m.half; if (m.side === side) { if (g < 4) c = -1e4; else if (g < 14) c -= (14 - g) * (m.svc ? 0.25 : 0.6); } else if (g < 6) c -= m.svc ? 1 : 3; }
            bars.push({ x, z, dx, dz, nx: -dz * side, nz: dx * side, t: gap - far, own, side, u });
          }
          if (c < -1e3) continue;
          for (const m of mouths) if (ahead(u0, m.u) < u1 - u0) c -= m.svc ? 1.5 : 5;
          if (!best || c > best.c) best = { c, u0, u1, side: first, bars, d };
        }
      }
      if (best) out.push(best); else if (!aloft(want)) log.push?.(`note: no room for a chicane near (${way.at(want).map(Math.round).join(', ')})`);
    }
  });
  return out;
}

const AIR_HALF = 12; // m: the way through the air, either side of the line
// a circuit with a flight: the way through the air goes on from the streets' end to their beginning; raw gets it as more segments.
// On the runway and on the landing street the line keeps to the middle. -> how many segments are streets
function addSky(T, G, ids, raw) {
  const [ei, back] = ids.at(-1), e = G.E[ei], v = G.V[back ? e.a : e.b], P = raw.P, m = P.length / 2, pt = (i) => [P[2 * i], P[2 * i + 1]], far = (i, d, to) => { const o = pt(i); let k = i; while (k + d >= 0 && k + d < m && hyp(pt(k)[0] - o[0], pt(k)[1] - o[1]) < to) k += d; return pt(k); };
  const end = [v.x, v.z], tail = [far(m - 1, -1, 60), end], head = [pt(0), far(0, 1, 60)], S = skyway(tail, T.sky, head); // (S begins with the streets' end)
  raw.C = []; let d = 0; const lens = Array.from({ length: m }, (_, i) => { const a = pt(i), b = i + 1 < m ? pt(i + 1) : end; return hyp(b[0] - a[0], b[1] - a[1]); }), all = lens.reduce((a, b) => a + b, 0);
  for (let i = 0; i < m; i++) { const near = Math.min(hyp(P[2 * i] - T.land[0], P[2 * i + 1] - T.land[1]), d); raw.C.push(near < 260 || all - d < hyp(T.lift[0] - end[0], T.lift[1] - end[1]) + T.run ? 1.2 : 0); d += lens[i]; }
  for (const [x, z] of S) { raw.P.push(x, z); raw.W.push(2 * AIR_HALF); raw.N.push(''); raw.O.push(false); raw.B.push(false); raw.X.push(-1); raw.C.push(4); }
  return m;
}
// the flight on the finished line: where it begins and ends, how high it goes, the rings' places
function flight(T, Q, U, step, len, sky, C) {
  const near = ([x, z]) => Q.reduce((b, q, i) => (hyp(q[0] - x, q[1] - z) < hyp(Q[b][0] - x, Q[b][1] - z) ? i : b), 0), i0 = near(T.lift), i1 = near(T.land), log = [];
  const H = heights({ Q, step, i0, i1, sky: T.sky, ground: C.heightAt, climb: T.climb, sink: T.sink, top: (i) => (sky(U[i]) ? Math.max(C.topAt(...Q[i]), C.heightAt(...Q[i]) + (C.asphalt(...Q[i]) ? 0 : 16)) : 0) }); // over its own street nothing stands in the way; 16: the trees
  for (const o of H.low) (o.by > (T.trees ?? 0) ? log : []).push(`${T.id}: the flight is ${o.by.toFixed(0)} m too low ${o.from.toFixed(0)}-${o.to.toFixed(0)} m behind the lift-off (${o.x.toFixed(0)}, ${o.z.toFixed(0)})`);
  let r = Infinity; for (let k = 6; k < H.y.length - 6; k++) { const [a, b, c] = [-6, 0, 6].map((d) => Q[(i0 + k + d) % Q.length]), ab = hyp(b[0] - a[0], b[1] - a[1]), bc = hyp(c[0] - b[0], c[1] - b[1]), ac = hyp(c[0] - a[0], c[1] - a[1]); r = Math.min(r, ab * bc * ac / (2 * Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) || 1e-9)); }
  const up = H.y.map((y, k) => y - H.g[k]), s0 = i0 * step, s1 = s0 + (H.y.length - 1) * step, r0 = s0 + up.findIndex((h) => h > 24) * step, r1 = s0 + up.findLastIndex((h) => h > 19) * step; if (s1 > len) log.push(`${T.id}: the start line lies in the air`);
  return { s0, s1, i0, y: H.y, up, r, r0, r1, rings: Math.max(3, Math.round((r1 - r0) / FLIGHTS_RING) + 1), fly: [up.findIndex((h) => h > 8), up.findLastIndex((h) => h > 8)], log };
}

function compile(T, G, R, asphalt, C) {
  const live = T.live ? liveWay(T, C.net, C.map) : null; if (live && !live.raw) throw new Error(live.log.join('; '));
  const { ids, log } = live ? { ids: [], log: live.log } : R.route(T.via, { open: !!T.sky }), raw = live?.raw ?? polylineOf(G.E, ids), streets = T.sky ? addSky(T, G, ids, raw) : 0, way = corridor(live ? [] : G.E, G.V, raw), notes = []; // (in the traffic: this half of the street and no other)
  const sky = (u) => !!T.sky && ((u % way.L) + way.L) % way.L >= way.S[streets]; // over the roofs, past the streets' end
  let { Q, U } = racingLine(way);
  const weaves = chicanes(T, way, { Q, U }, G, ids, asphalt, notes);
  way.bars.push(...weaves.flatMap((c) => c.bars));
  for (let k = 0, more = weaves.length > 0; k < 3; k++) { // again with the chicanes in the way, and round the tips the line has cut
    const T = tips(Q, U, asphalt, sky); way.bars.push(...T); if (!more && !T.length) break;
    more = false; ({ Q, U } = racingLine(way));
  }
  // the start line first
  const s0 = Q.reduce((b, q, i) => (hyp(q[0] - T.start[0], q[1] - T.start[1]) < hyp(Q[b][0] - T.start[0], Q[b][1] - T.start[1]) ? i : b), 0);
  Q = [...Q.slice(s0), ...Q.slice(0, s0)]; U = [...U.slice(s0), ...U.slice(0, s0)];
  const n = Q.length; let len = 0; for (let i = 0; i < n; i++) len += hyp(Q[(i + 1) % n][0] - Q[i][0], Q[(i + 1) % n][1] - Q[i][1]);
  const step = len / n, side = [[], []], off = [];
  for (let i = 0; i < n; i++) {
    const a = Q[(i + n - 1) % n], b = Q[(i + 1) % n], l = hyp(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l;
    if (sky(U[i])) { side[0].push(AIR_HALF); side[1].push(AIR_HALF); continue; }
    if (!asphalt(Q[i][0], Q[i][1])) off.push(i);
    if (live) { const [a, b] = kerbsOf(way.seg, live.pieces, U[i], way.L, Q[i], [dx, dz], asphalt); side[0].push(a); side[1].push(b); continue; }
    for (const k of [0, 1]) { // right of the direction (dx, dz) on this map (+x right, +z down) is (-dz, dx)
      const nx = k ? -dz : dz, nz = k ? dx : -dx; let d = 0;
      while (d < 24) { const x = Q[i][0] + nx * (d + 0.25), z = Q[i][1] + nz * (d + 0.25), f = way.inside(x, z, U[i], 0, 30); if (f.slack < -WIDER || !asphalt(x, z)) break; d += 0.25; }
      side[k].push(d);
    }
  }
  const wide = side.map((S) => S.slice()); // at the tip between a slip road and its avenue, on a corner cut over the other carriageway: as wide as the road just before and behind it
  for (let i = 0; i < n; i++) for (const k of [0, 1]) if (side[k][i] < 1.2 || wide[0][i] + wide[1][i] < 4.6) { const near = [2, 3, -2, -3].map((d) => wide[k][(i + d + n) % n]).sort((a, b) => a - b); side[k][i] = Math.max(side[k][i], (near[1] + near[2]) / 2); }
  // the street each turn leads into: the way's own edge a little behind it
  const segOf = (u) => { const w = ((u % way.L) + way.L) % way.L; return way.seg.findLastIndex((s) => s.s <= w); }, ends = []; ids.reduce((sum, [ei]) => { ends.push([sum + G.E[ei].len, G.E[ei].n || '']); return sum + G.E[ei].len; }, 0);
  const nameAt = (u) => { if (sky(u)) return ''; if (live) return raw.N[segOf(u)]; const all = T.sky ? way.L : ends.at(-1)[0], w = ((u % all) + all) % all; return (ends.find((e) => e[0] > w) ?? ends[0])[1]; };
  // the chicanes along the line; the bends in them are theirs, not turns of the street
  const sOf = (u) => Q.reduce((b, _, i) => (Math.abs(turnOf(U[i], u, way.L)) < Math.abs(turnOf(U[b], u, way.L)) ? i : b), 0) * step, ahead = (a, b) => ((b - a) % len + len) % len;
  const weave = weaves.map((c) => ({ s0: sOf(c.u0), s1: sOf(c.u1), n: c.bars.length, side: c.side, bars: c.bars, d: c.d })).sort((a, b) => a.s0 - b.s0), inWeave = (a, b, pad) => weave.some((c) => ahead(c.s0 - pad, a) < ahead(c.s0 - pad, c.s1 + pad) || ahead(c.s0 - pad, b) < ahead(c.s0 - pad, c.s1 + pad));
  const air = T.sky ? flight(T, Q, U, step, len, sky, C) : null, flown = (s) => !!air && ahead(air.s0 - 40, s) < ahead(air.s0 - 40, air.s1); if (air) log.push(...air.log);
  const turns = turnsOf(Q, step).filter((t) => !flown(t.a * step % len) && !flown(t.b * step % len)).filter((t) => Math.abs(t.ang) > 52 || !inWeave(t.a * step % len, t.b * step % len, 45)).map((t) => { const u = U[t.b % n], n0 = nameAt(U[t.a % n] - 12); let to = ''; for (let d = 6; d <= 60 && !to; d += 9) to = nameAt(u + d); return { s0: t.a * step % len, s1: t.b * step % len, ang: t.ang, r: t.r, to: to === n0 ? '' : to }; }).sort((a, b) => a.s0 - b.s0);
  // checkpoints: behind every real turn and along the straights
  const gates = [];
  const want = [...turns.filter((t) => Math.abs(t.ang) > 40), ...weave].map((t) => (t.s1 + 22) % len).filter((s) => s > 70 && s < len - 70).sort((a, b) => a - b);
  if (air) want.push(...[air.s0 - T.run, air.s1 + 70].filter((s) => !want.some((q) => Math.abs(q - s) < 60) && s > 70 && s < len - 70)), want.sort((a, b) => a - b);
  for (const s of want) { // two turns in a row share the one behind the second
    if (gates.length && s - gates.at(-1) < 85 && s - (gates.at(-2) ?? 0) < 340) gates[gates.length - 1] = s; else if (!gates.length || s - gates.at(-1) > 60) gates.push(s);
  }
  const rings = air ? Array.from({ length: air.rings }, (_, k) => air.r0 + (air.r1 - air.r0) * k / (air.rings - 1)) : [];
  if (air) { gates.push(...rings); gates.sort((a, b) => a - b); }
  for (let g = [0, ...gates, len], i = 0; i + 1 < g.length; i++) { if (air && g[i + 1] > air.s0 && g[i] < air.s1) continue; const gap = g[i + 1] - g[i], m = Math.ceil(gap / (live ? LIVE_GAP : 330)); for (let k = 1; k < m; k++) { let s = g[i] + gap * k / m; const c = weave.find((q) => s > q.s0 - 24 && s < q.s1 + 16); if (c) s = c.s0 - 26 > g[i] + 45 ? c.s0 - 26 : c.s1 + 22; gates.push(s); } }
  gates.sort((a, b) => a - b);
  if (live) gates.forEach((s, i) => { // the legs of its arch off every carriageway: the nearest such place along the way, not a chance gap between two kerbs if there is a better one
    const leg = (q) => { // (as the game stands it: the spot and the kerbs between two points)
      const f = (((q % len) + len) % len) / step, k = Math.floor(f) % n, j = (k + 1) % n, t = f - Math.floor(f), m = (u) => u[k] + (u[j] - u[k]) * t, x = Q[k][0] + (Q[j][0] - Q[k][0]) * t, z = Q[k][1] + (Q[j][1] - Q[k][1]) * t, l = hyp(Q[j][0] - Q[k][0], Q[j][1] - Q[k][1]), dx = (Q[j][0] - Q[k][0]) / l, dz = (Q[j][1] - Q[k][1]) / l;
      return [[-1, m(side[0]) + 0.95], [1, m(side[1]) + 0.95]].every(([e, w]) => [-0.2, 0, 0.6].every((o) => !asphalt(x - dz * (w + o) * e, z + dx * (w + o) * e)));
    };
    const a = gates[i - 1] ?? 0, b = gates[i + 1] ?? len, past = (q) => turns.some((t) => Math.abs(t.ang) > 40 && t.s1 > Math.min(q, s) && t.s0 < Math.max(q, s)); // (behind the same turn)
    for (const room of [5, 2, 0]) for (let o = 0; o <= 90; o++) for (const q of [Math.round(s) + o, Math.round(s) - o]) if (q > a + 90 && q < b - 90 && Math.max(q - a, b - q) <= LIVE_GAP && !past(q) && [-room, 0, room].every((d) => leg(q + d))) { gates[i] = q; return; }
    notes.push(`the arch at ${Math.round(s)} m stands on a road`);
  });
  // every street that leaves the way: where it is clear of the track's kerb by 3 m (`open` in the spec keeps some free)
  const close = [], onWay = new Set(raw.X), P = raw.P, nw = P.length / 2;
  const clearOf = (x, z) => { let m = Infinity; for (const s of way.seg) { const t = s.l ? Math.min(1, Math.max(0, ((x - s.ax) * s.dx + (z - s.az) * s.dz) / (s.l * s.l))) : 0; m = Math.min(m, hyp(x - s.ax - s.dx * t, z - s.az - s.dz * t) - s.h); } return m; };
  const cutOff = (v, q, hop = 0) => { // -> [[x, z, dir x, dir z, edge], ...]: none for a dead end or a link back to the track; a fork before it is clear bars each arm
    const e = G.E[q], back = e.a !== v, p = e.p, m = p.length / 2, pt = (i) => { const j = back ? m - 1 - i : i; return [p[2 * j], p[2 * j + 1]]; };
    for (let i = 0; i + 1 < m; i++) {
      const [ax, az] = pt(i), [bx, bz] = pt(i + 1), l = hyp(bx - ax, bz - az);
      for (let t = 0; t < l; t += 0.5) { const x = ax + (bx - ax) * t / l, z = az + (bz - az) * t / l; if (clearOf(x, z) > CLEAR) return [[x, z, (bx - ax) / l, (bz - az) / l, e]]; }
    }
    const to = back ? e.a : e.b; if (hop > 2 || G.V[to].e.some((k) => onWay.has(k))) return [];
    return G.V[to].e.filter((k) => k !== q && !G.E[k].svc).flatMap((k) => cutOff(to, k, hop + 1));
  };
  // two arms of a fork next to each other: the second barrier goes on along its arm until it stands clear of the first
  const span = (c) => { const h = c.w / 2 + 1.2; return [c.x + c.dz * h, c.z - c.dx * h, c.x - c.dz * h, c.z + c.dx * h]; };
  const clash = (a, b) => { const p = span(a), q = span(b), d = (x, z, s) => { const ex = s[2] - s[0], ez = s[3] - s[1], t = Math.min(1, Math.max(0, ((x - s[0]) * ex + (z - s[1]) * ez) / (ex * ex + ez * ez))); return hyp(x - s[0] - ex * t, z - s[1] - ez * t); }, o = (ax, az, bx, bz, cx, cz) => (bx - ax) * (cz - az) - (bz - az) * (cx - ax) > 0;
    return o(...p, q[0], q[1]) !== o(...p, q[2], q[3]) && o(...q, p[0], p[1]) !== o(...q, p[2], p[3]) || Math.min(d(p[0], p[1], q), d(p[2], p[3], q), d(q[0], q[1], p), d(q[2], q[3], p)) < 3; };
  const onward = (c, far) => { // the spot `far` m farther along its street
    const p = c.e.p, m = p.length, fwd = (() => { let b = 0, bd = Infinity; for (let i = 0; i + 3 < m; i += 2) { const ex = p[i + 2] - p[i], ez = p[i + 3] - p[i + 1], l2 = ex * ex + ez * ez || 1, t = Math.min(1, Math.max(0, ((c.x - p[i]) * ex + (c.z - p[i + 1]) * ez) / l2)), q = hyp(c.x - p[i] - ex * t, c.z - p[i + 1] - ez * t); if (q < bd) { bd = q; b = i; } } return { i: b, up: (p[b + 2] - p[b]) * c.dx + (p[b + 3] - p[b + 1]) * c.dz > 0 }; })();
    let x = c.x, z = c.z, left = far; for (let i = fwd.up ? fwd.i + 2 : fwd.i; i >= 0 && i < m; i += fwd.up ? 2 : -2) { const l = hyp(p[i] - x, p[i + 1] - z); if (l >= left && l) return { ...c, x: x + (p[i] - x) * left / l, z: z + (p[i + 1] - z) * left / l, dx: (p[i] - x) / l, dz: (p[i + 1] - z) / l }; left -= l; x = p[i]; z = p[i + 1]; } return null;
  };
  let at = 0;
  ids.forEach(([ei, back], k) => {
    const e = G.E[ei], v = back ? e.b : e.a, prev = ids[(k + ids.length - 1) % ids.length], pe = G.E[prev[0]];
    const inn = dirAt(pe, prev[1], 1), out = dirAt(e, back, 0), turn = wrap(Math.atan2(out[1], out[0]) - Math.atan2(inn[1], inn[0])) * DEG;
    for (const q of G.V[v].e) {
      if (onWay.has(q) || G.E[q].svc) continue;
      for (const c of cutOff(v, q)) {
        if (close.some((o) => hyp(o.x - c[0], o.z - c[1]) < 5)) continue;
        const on = c[2] * inn[0] + c[3] * inn[1], w = Math.max(5, c[4].w), kind = Math.abs(turn) > 35 && on > 0.75 ? 'wall' : null;
        const b0 = { x: c[0], z: c[1], dx: c[2], dz: c[3], w, kind, corner: Math.abs(turn) > 35, arrow: kind ? Math.sign(turn) : 0, e: c[4], n: c[4].n, c: c[4].c, u: at };
        let b = b0; for (let far = 3; b && far <= 36 && close.some((o) => clash(o, b)); far += 3) b = onward(b0, far);
        if (b && !close.some((o) => clash(o, b))) close.push(b); else notes.push(`no barrier at (${c[0].toFixed(0)}, ${c[1].toFixed(0)}): it would stand in its neighbour`);
      }
    }
    at += e.len;
  });
  // what bars them: always at a turn (the wrong ways out of it), on the straights about every second one is left open
  const hash = (c) => ((Math.round(c.x) * 73856093 ^ Math.round(c.z) * 19349663) >>> 0) % 100;
  const open = (c) => (T.open ?? []).some(([x, z]) => hyp(c.x - x, c.z - z) < 14), forced = (c) => (T.kind ?? []).find(([x, z]) => hyp(c.x - x, c.z - z) < 14)?.[2];
  const kindOf = (c, h) => { const free = c.corner ? 0 : c.w >= 9 ? 34 : 52; if (h < free) return 'open'; const q = (h - free) / (100 - free); return c.w >= 9 ? (q < 0.45 ? 'truck' : q < 0.75 ? 'cars' : 'banner') : q < 0.34 ? 'blocks' : q < 0.67 ? 'cars' : 'banner'; };
  if (air) for (let i = close.length - 1; i >= 0; i--) { const s = sOf(close[i].u); if (ahead(air.s0 + 90, s) < ahead(air.s0 + 90, air.s1 - 90)) close.splice(i, 1); } // (nobody to keep out under the flight)
  const barred = close.filter((c) => !open(c)).map((c) => { c.kind = forced(c) ?? c.kind ?? kindOf(c, hash(c)); return c; }).filter((c) => c.kind !== 'open');
  for (const c of weave) for (const b of c.bars) { // its barrier: from half a metre behind the kerb to the open side
    const w = b.own + 0.5 - b.t, o = b.t + w / 2; barred.push({ x: b.x + b.nx * o, z: b.z + b.nz * o, dx: b.dx, dz: b.dz, w, kind: 'weave', arrow: -b.side });
  }
  const line = { len, step, Q, turns, gates, weave, air, l: side[0], r: side[1] };
  const par = Object.fromEntries(Object.keys(CARS_P).map((k) => [k, lapOf(Q, CARS_P[k], air && ((i) => flown(i * step) && ahead(air.s0, i * step) < ahead(air.s0, air.s1))).time]));
  return { T, line, close: barred, all: close, off, par, raw, log, notes, ids, way };
}
const dirAt = (e, back, end) => { const p = e.p, m = p.length, pick = back ? (end ? [2, 3, 0, 1] : [m - 2, m - 1, m - 4, m - 3]) : (end ? [m - 4, m - 3, m - 2, m - 1] : [0, 1, 2, 3]); const dx = p[pick[2]] - p[pick[0]], dz = p[pick[3]] - p[pick[1]], l = hyp(dx, dz) || 1; return [dx / l, dz / l]; };

// how hard a circuit is: how much happens per km (sharp turns, chicanes, the climb), how little width there is to spare, and the length
export function hardOf(o, heightAt) {
  const km = o.line.len / 1000, sharp = o.line.turns.reduce((s, t) => s + Math.min(2.2, Math.abs(t.ang) / 90) * (t.r < 14 ? 1.5 : t.r < 28 ? 1.15 : t.r < 60 ? 0.8 : 0.4), 0);
  const w = o.line.l.map((v, i) => v + o.line.r[i]).sort((a, b) => a - b), narrow = Math.max(0, 11 - w[Math.floor(w.length * 0.25)]);
  let climb = 0; for (let i = 0; i < o.line.Q.length; i += 4) { const a = o.line.Q[i], b = o.line.Q[(i + 4) % o.line.Q.length]; climb += Math.abs(heightAt(b[0], b[1]) - heightAt(a[0], a[1])); }
  return sharp * (0.5 + 3 / km) + o.line.weave.reduce((s, c) => s + 0.35 * c.n, 0) + narrow * 0.8 + climb / km / 6 + km;
}
export function loadCity() {
  const map = JSON.parse(fs.readFileSync(path.join(DIR, 'map.json'), 'utf8')), d = map.dem, b = fs.readFileSync(path.join(DIR, d.file ?? 'dem.bin')), a = new Int16Array(b.buffer, b.byteOffset, b.length >> 1);
  const heightAt = (x, z) => { const u = (x - d.x0) / d.cell, v = (z - d.z0) / d.cell, i = Math.max(0, Math.min(d.nx - 2, Math.floor(u))), j = Math.max(0, Math.min(d.nz - 2, Math.floor(v))), f = u - i, g = v - j, q = (p, r) => a[r * d.nx + p] * d.scale; return (q(i, j) * (1 - f) + q(i + 1, j) * f) * (1 - g) + (q(i, j + 1) * (1 - f) + q(i + 1, j + 1) * f) * g; };
  const mask = createPolyMask(map.asphalt), G = buildGraph(map);
  let tops = null; // what a flight must clear within 12 m of a spot, over the sea: the roofs by their storeys, the two tall masts
  const topAt = (x, z) => {
    if (!tops) { tops = new Map(); const put = (px, pz, h) => { for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) { const k = `${Math.floor(px / 6) + i},${Math.floor(pz / 6) + j}`; if (!(tops.get(k) > h)) tops.set(k, h); } };
      for (const q of JSON.parse(fs.readFileSync(path.join(DIR, 'map_buildings.json'), 'utf8'))) { const n = q.p.length / 2, h = heightAt(q.p[0], q.p[1]) + Math.max(1, q.lv) * 3.4 + 14; for (let i = 0; i < n; i++) { const j = (i + 1) % n, dx = q.p[2 * j] - q.p[2 * i], dz = q.p[2 * j + 1] - q.p[2 * i + 1], m = Math.max(1, Math.ceil(hyp(dx, dz) / 6)); for (let t = 0; t < m; t++) put(q.p[2 * i] + dx * t / m, q.p[2 * i + 1] + dz * t / m, h); } } }
    let h = heightAt(x, z); const k = tops.get(`${Math.floor(x / 6)},${Math.floor(z / 6)}`); if (k > h) h = k; for (const [a, b, r, t] of [[307, -2615, 90, 260], [951, 2928, 60, 200]]) if (hyp(x - a, z - b) < r) h = Math.max(h, t); return h;
  };
  let net = null; return { map, heightAt, topAt, G, R: makeRouter(G), get net() { return (net ??= buildLaneNetwork(map, heightAt)); }, asphalt: (x, z) => mask.has(x, z) };
}
export function compileAll(only = null) {
  const C = loadCity();
  return { C, list: [...TRACKS, ...FLIGHTS, ...LIVE].filter((T) => !only || only.includes(T.id)).map((T) => { const o = compile({ run: 300, ...T }, C.G, C.R, C.asphalt, C); o.hard = hardOf(o, C.heightAt); return o; }) };
}

const dm = (v) => Math.round(v * 10);
export function packTrack(o) {
  const line = [], Q = o.line.Q; let px = 0, pz = 0;
  Q.forEach(([x, z], i) => { const a = dm(x), b = dm(z); line.push(a - px, b - pz, dm(o.line.l[i]), dm(o.line.r[i])); px = a; pz = b; });
  const r1 = (v) => Math.round(v * 10) / 10;
  const A = o.line.air; let py = 0;
  return { id: o.T.id, rev: o.T.rev, laps: BONUS.find((T) => T.id === o.T.id)?.laps ?? LAPS, len: r1(o.line.len), hard: r1(o.hard), ...(A ? { air: [Math.round(A.s0), Math.round(A.s1)], fly: A.fly, alt: [A.i0, ...A.y.map((y) => { const v = dm(y), d = v - py; py = v; return d; })] } : {}), par: Object.fromEntries(Object.entries(o.par).map(([k, v]) => [k, r1(v)])), gates: o.line.gates.map(Math.round), weave: o.line.weave.map((c) => [Math.round(c.s0), Math.round(c.s1), c.n, c.side]),
    turns: o.line.turns.map((t) => [Math.round(t.s0), Math.round(t.s1), Math.round(t.ang), Math.round(t.r), ...(t.to ? [t.to] : [])]),
    close: o.close.map((c) => [r1(c.x), r1(c.z), Math.round(Math.atan2(c.dz, c.dx) * DEG), r1(c.w), c.kind, ...(c.arrow ? [c.arrow] : [])]), line };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { list } = compileAll(), bad = list.filter((o) => o.log.length || o.off.length);
  for (const o of list) console.log(`${o.T.id.padEnd(11)} ${Math.round(o.line.len)} m, ${o.line.turns.length} turns, ${o.line.weave.length} chicanes, ${o.line.gates.length + 1} gates, ${o.close.filter((c) => c.kind !== 'weave').length} of ${o.all.length} side streets barred, a lap ${o.par.cybertruck.toFixed(0)} / ${o.par.roadster.toFixed(0)} s, hard ${o.hard.toFixed(1)}`);
  for (const o of list) for (const n of o.notes) console.log(`  ${o.T.id}: ${n}`);
  for (const o of bad) console.error(`${o.T.id}: ${o.log.join('; ')}${o.off.length ? ` ${o.off.length} points of the line off the asphalt` : ''}`);
  if (bad.length) process.exit(1);
  const file = path.join(DIR, 'map_races.json');
  fs.writeFileSync(file, JSON.stringify({ v: 1, tracks: list.map(packTrack) }));
  console.log(`${path.relative(ROOT, file)} ${(fs.statSync(file).size / 1024).toFixed(0)} KB`);
}
