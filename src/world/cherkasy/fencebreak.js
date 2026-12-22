// Breaking the city's fences: a car that runs into one goes through it, as it does through a tree (treebreak.js). The
// wall solid it hit is cut (collision.cut: what is left of the run on both sides stays solid and can be broken again),
// a hole opens in the picture and pieces of the fence fly in its own colour. A fence breaks by whole parts – boards,
// sheets, concrete panels, a gate's leaf, the section between two brick posts – and how hard a hit it takes depends on
// what it is made of (fencework.js BREAK): mesh and pickets fall at a push, sheets and planks need a run-up, brick and
// concrete a real one. Slower than that a fence is a wall, as before. Only the fences of fences.js: a hand-built
// site's own fence is part of its model. Nothing is saved, a reload mends them all.
//
//   createFenceBreaker({ collision, debris?, hedges? }) -> breaker
//     debris: npc/gibs.js (piece) or null; hedges: the tree system's hedge items (trees.hedge), the blocks that wrap a
//     hedge's thin face: those in a hole are cut shorter or hidden. Each may come later: arm({ collision, debris, hedges })
//   breaker.load({ solids, spans }, ids)  the worker's runs (fencework.js) and the collision ids of their solids
//   breaker.hit(q) -> { n, keep, severity }  q: the rammer's box { x, y (bottom), z, fx, fz (unit forward), hl, hw, h, v }
//     n: holes made; keep: the share of its speed it keeps; severity: how hard a crash it was (0 .. 1)
//   breaker.patch(material, key) -> material   makes a fence material leave the holes out (colour and shadow pass)
//   breaker.near(x, z)   gives the shader the HOLES holes nearest to the camera (called as the camera moves)
//   breaker.stats() -> { holes, metres, pieces }
import * as THREE from 'three';
import { BREAK, BREAK_KINDS, ATLAS } from './fencework.js';
import { patchMaterial } from '../materials.js';
import { cue } from '../../audio/cue.js';

export const HOLES = 32;           // how many the shader knows at a time
const V = [2.5, 3.5, 8];           // m/s across the fence that each weight gives way at
const KEEP = [0.97, 0.94, 0.8], HARM = [0.03, 0.06, 0.3];
const THICK = 0.09, POST = 0.22;   // half a fence's solid (fences.js), half a brick post with its cap
const NONE = { n: 0, keep: 1, severity: 0 };
const kindOf = (look) => BREAK[BREAK_KINDS[(look >>> 24) & 127]], hasPosts = (look) => look >>> 31 === 1;

// The hole test: g = the hole's middle and the fence's direction, q = half its length, the module, the width of the
// broken edge on each side. Masonry has a negative module.
const PARS = `uniform int uHoles; uniform vec4 uHoleA[${HOLES}]; uniform vec4 uHoleB[${HOLES}]; varying vec2 vFenceXZ;
float fenceHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`;
const TEST = `for (int i = 0; i < uHoles; i++) {
  vec4 g = uHoleA[i], q = uHoleB[i]; vec2 d = vFenceXZ - g.xy;
  if (abs(d.x * g.w - d.y * g.z) > 0.46) continue;
  float r = dot(d, g.zw), e = abs(r) - q.x, w = r < 0.0 ? q.z : q.w;
  if (e < 0.0) discard;
#ifdef USE_MAP
  if (e < w) {
    float t = (fract(vMapUv.y * ${ATLAS.rows.toFixed(1)}) - ${ATLAS.pad}) / ${ATLAS.band}, sd = (r < 0.0 ? 3.7 : 0.0) + fract(g.x * 0.37) * 9.0;
    if (q.y > 0.0) { if (t > 0.3 + 0.4 * fenceHash(vec2(floor(e / q.y), sd)) + 0.45 * e / w) discard; } // snapped boards
    else { float c = floor(t * 28.0); if (fenceHash(vec2(floor(e / 0.25 + 0.5 * mod(c, 2.0)) + sd, c)) < (1.0 - e / w) * (0.35 + t)) discard; } // courses
  }
#endif
}`;

export function createFenceBreaker({ collision, debris = null, hedges = null }) {
  const U = { uHoles: { value: 0 }, uHoleA: { value: Array.from({ length: HOLES }, () => new THREE.Vector4()) }, uHoleB: { value: Array.from({ length: HOLES }, () => new THREE.Vector4()) } };
  const holes = []; // { x, z, ux, uz, half, m, e0, e1 }
  let S = null, Q = null, base = 0, n = 0, metres = 0, pieces = 0, cam = [0, 0];
  const parts = new Map(); // solid id -> { i, a, b }: metres a .. b of run i (an uncut run needs no entry: its id says which)
  let A = 0, B = 0;
  const runOf = (id) => { const p = parts.get(id); if (p) { A = p.a; B = p.b; return p.i; } const i = id - base; A = 0; B = Infinity; return i >= 0 && i < n ? i : -1; };

  // the stretch of the line p + u r, r in a .. b, inside the car's box
  function under(q, px, pz, ux, uz, a, b) {
    const ox = px - q.x, oz = pz - q.z; let t0 = a, t1 = b;
    for (let k = 0; k < 2; k++) {
      const o = k ? ox * q.fz - oz * q.fx : ox * q.fx + oz * q.fz, d = k ? ux * q.fz - uz * q.fx : ux * q.fx + uz * q.fz, w = (k ? q.hw : q.hl) + THICK + 0.03;
      if (Math.abs(d) < 1e-6) { if (Math.abs(o) > w) return null; continue; }
      const p = (-w - o) / d, r = (w - o) / d;
      t0 = Math.max(t0, Math.min(p, r)); t1 = Math.min(t1, Math.max(p, r));
    }
    return t0 < t1 ? [t0, t1] : null;
  }

  // one run (its part a .. b) against the car -> the holes made in it, [lo, hi, span] in metres along the run, or null
  function breach(q, i, a, b, speed) {
    const o = 6 * i, x0 = S[o], z0 = S[o + 1], L = Math.hypot(S[o + 2] - x0, S[o + 3] - z0), ux = (S[o + 2] - x0) / L, uz = (S[o + 3] - z0) / L;
    if (q.y > S[o + 5] - 0.3 || q.y + (q.h ?? 1.5) < S[o + 4]) return null; // over it, or it is up on a bank
    b = Math.min(b, L);
    const c = under(q, x0, z0, ux, uz, a, b); if (!c) return null;
    const vx = q.v.x / speed, vz = q.v.z / speed, sin = vz * ux - vx * uz, off = (q.z - z0) * ux - (q.x - x0) * uz; // off: the car's middle from the line
    const vn = Math.abs(sin) * speed;
    if (vn < V[0] || (off * sin > 0 && Math.abs(off) > q.hl * 0.8)) return null; // along it, or driving away from it
    // the car sweeps a band as wide as it stands to its path; the hole is where the band crosses the fence
    let half = Math.min(2.8, (q.hw * Math.abs(q.fx * vx + q.fz * vz) + q.hl * Math.abs(q.fx * vz - q.fz * vx)) / Math.max(Math.abs(sin), 0.35) + 0.25);
    let mid = Math.abs(sin) > 0.2 ? ((q.x - x0) * vz - (q.z - z0) * vx) / (ux * vz - uz * vx) : (c[0] + c[1]) / 2;
    if (c[1] - c[0] > 2 * half) { mid = (c[0] + c[1]) / 2; half = (c[1] - c[0]) / 2; } else mid = Math.min(c[0] + half, Math.max(c[1] - half, mid));
    const out = []; let touched = false;
    for (let k = Q.start[i], e = Q.start[i + 1], first = k; k < e; k++) {
      const r0 = Math.max(0, k > first ? Q.end[k - 1] : 0), r1 = k === e - 1 ? L : Q.end[k], look = Q.look[k], K = kindOf(look), m = Q.module[k], ph = Q.phase[k];
      const g0 = Math.max(r0, a, mid - half), g1 = Math.min(r1, b, mid + half);
      if (g1 - g0 < 0.02 || vn < V[K.w]) continue;
      const sl = m < 1 ? 0 : 0.2; // a big panel the car would only graze stays (the band has 0.25 m to spare)
      let lo = r0 + Math.floor((ph + g0 - r0 + sl) / m + 1e-3) * m - ph, hi = r0 + Math.ceil((ph + g1 - r0 - sl) / m - 1e-3) * m - ph;
      if (hasPosts(look)) { // a section goes, the posts at its ends stay unless they were hit
        lo += g0 - lo > POST + 0.03 ? POST : -POST; hi -= hi - g1 > POST + 0.03 ? POST : -POST;
        lo = Math.max(lo, r0 - POST); hi = Math.min(hi, r1 + POST);
      } else {
        const p0 = k > first && hasPosts(Q.look[k - 1]) ? POST : 0, p1 = k < e - 1 && hasPosts(Q.look[k + 1]) ? POST : 0; // the next piece's end post
        lo = lo - r0 < 0.35 ? r0 + p0 : lo; hi = r1 - hi < 0.35 ? r1 - p1 : hi;
      }
      lo = Math.max(lo, a); hi = Math.min(hi, b);
      if (hi - lo < 0.05) continue;
      if (lo < c[1] + 0.1 && hi > c[0] - 0.1) touched = true;
      out.push([lo, hi, k, Math.max(r0, a), Math.min(r1, b)]);
    }
    return touched ? { out, x0, z0, ux, uz, a, b, y0: S[o + 4], y1: S[o + 5] } : null;
  }

  function open(id, i, R, q, speed) {
    // what is left standing, as solids
    const left = []; let p = R.a;
    for (const [lo, hi] of [...R.out.sort((s, t) => s[0] - t[0]), [R.b, R.b]]) { if (lo - p > 0.25) left.push([p, lo]); p = Math.max(p, hi); }
    const ang = Math.atan2(R.uz, R.ux), at = (r) => [R.x0 + R.ux * r, R.z0 + R.uz * r];
    const ids = collision.cut(id, left.map(([s, t]) => [...at((s + t) / 2), (t - s) / 2, THICK, ang, R.y0, R.y1]));
    parts.delete(id); if (id >= base && id < base + n) parts.set(id, { i, a: 0, b: 0 });
    ids.forEach((d, k) => parts.set(d, { i, a: left[k][0], b: left[k][1] }));
    let heavy = 0;
    for (const [lo, hi, k, r0, r1] of R.out) {
      const K = kindOf(Q.look[k]), w = K.edge === 1 ? 0.55 : K.edge === 2 ? 0.7 : 0, [x, z] = at((lo + hi) / 2);
      holes.push({ x, z, ux: R.ux, uz: R.uz, half: (hi - lo) / 2, m: K.edge === 2 ? -0.25 : Math.max(0.1, Q.module[k]), e0: Math.max(0, Math.min(w, lo - r0)), e1: Math.max(0, Math.min(w, r1 - hi)) });
      heavy = Math.max(heavy, K.w); metres += hi - lo;
      scatter(R, lo, hi, Q.look[k], K, q, speed);
      if (K.fly === 'leaf') trim(R, lo, hi);
    }
    return heavy;
  }

  // the pieces: boards, sheets, bars, bricks, slabs, leaves in the fence's colour, thrown with the car
  function scatter(R, lo, hi, look, K, q, speed) {
    const len = hi - lo, col = [(look & 255) / 255, ((look >> 8) & 255) / 255, ((look >> 16) & 255) / 255];
    const mid = (lo + hi) / 2, x = R.x0 + R.ux * mid, z = R.z0 + R.uz * mid, y = collision.terrainHeight(x, z), h = Math.max(0.6, Math.min(3, R.y1 - y));
    cue('fence', { x, y: y + 1, z, speed, what: K.fly, w: K.w });
    if (!debris?.piece) return;
    const rnd = Math.random, k0 = Math.min(1, speed / 25), tint = () => { const f = 0.72 + 0.45 * rnd(); return col.map((c) => c * f); };
    const put = (r, t, sx, sy, sz, c = tint(), push = 0.55) => {
      pieces++;
      debris.piece(R.x0 + R.ux * r, y + t * h, R.z0 + R.uz * r, sx, sy, sz, c, q.v.x * push * (0.6 + 0.6 * rnd()), 1.5 + 3 * rnd() * (0.4 + k0), q.v.z * push * (0.6 + 0.6 * rnd()), 2 + 4 * k0, 60);
    };
    const many = (per, max, f) => { const c = Math.min(max, Math.max(2, Math.round(len * per))); for (let j = 0; j < c; j++) f(lo + len * (j + 0.2 + 0.6 * rnd()) / c, rnd()); };
    if (K.fly === 'board') many(4.5, 16, (r, u) => put(r, 0.4 + 0.3 * u, 0.1, h * (0.35 + 0.6 * u), 0.022));
    else if (K.fly === 'sheet') { many(1, 4, (r, u) => put(r, 0.5, Math.min(1.1, len * 0.45), h * (0.75 + 0.2 * u), 0.02)); many(1.5, 6, (r, u) => put(r, 0.6 * u + 0.2, 0.2 + 0.3 * u, 0.02, 0.15 + 0.25 * rnd())); }
    else if (K.fly === 'bars') { many(3.5, 14, (r, u) => put(r, 0.5, 0.03, h * (0.6 + 0.35 * u), 0.03)); many(0.7, 3, (r) => put(r, rnd(), 0.05, 1.7, 0.05)); }
    else if (K.fly === 'slate') many(5, 18, (r, u) => put(r, 0.2 + 0.7 * u, 0.15 + 0.4 * u, 0.014, 0.15 + 0.4 * rnd()));
    else if (K.fly === 'brick') many(8, 30, (r, u) => put(r, 0.1 + 0.8 * u, 0.25 * (u > 0.6 ? 2 : 1), 0.08 * (1 + Math.floor(rnd() * 3)), 0.12, tint(), 0.4));
    else if (K.fly === 'slab') { many(2, 8, (r, u) => put(r, 0.15 + 0.75 * u, 0.5 + 0.7 * u, 0.06, 0.4 + 0.3 * rnd(), tint(), 0.4)); many(4, 14, (r, u) => put(r, u, 0.08 + 0.2 * u, 0.06, 0.08 + 0.18 * rnd(), tint(), 0.45)); }
    else many(10, 36, (r, u) => put(r, 0.2 + 0.7 * u, 0.08 + 0.16 * u, 0.02, 0.08 + 0.1 * rnd()));
    if (hasPosts(look)) for (let j = 0; j < 6; j++) put(rnd() < 0.5 ? lo : hi, rnd(), 0.25, 0.08, 0.12, [0.45 + 0.2 * rnd(), 0.28, 0.18], 0.35); // the plinth's and the posts' bricks
  }

  // the clipped blocks round a hedge's face: cut back to the hole's edge, a short rest goes too
  function trim(R, lo, hi) {
    for (const it of hedges ?? []) {
      if (it.hidden || !it.scale3) continue;
      const dx = it.x - R.x0, dz = it.z - R.z0, r = dx * R.ux + dz * R.uz, hl = it.scale3[0] * it.s / 2;
      if (r + hl < lo || r - hl > hi || Math.abs(dz * R.ux - dx * R.uz) > 0.9) continue;
      const a = r - hl, b = r + hl, L0 = lo - a, L1 = b - hi, keep = Math.max(L0, L1), m = L0 > L1 ? (a + lo) / 2 : (hi + b) / 2;
      if (keep > 0.5) { it.x += R.ux * (m - r); it.z += R.uz * (m - r); it.scale3 = [keep / it.s, it.scale3[1], it.scale3[2]]; } else { it.hidden = true; it.y -= 0.01; } // (a live field: the item is packed again)
    }
  }

  const nearD = new Float64Array(HOLES), nearI = new Int32Array(HOLES);
  function near(x, z) {
    cam = [x, z]; let c = 0;
    for (let i = 0; i < holes.length; i++) { // the nearest ones, in order
      const d = (holes[i].x - x) ** 2 + (holes[i].z - z) ** 2; if (c === HOLES && d >= nearD[c - 1]) continue;
      let k = c < HOLES ? c++ : c - 1; for (; k > 0 && nearD[k - 1] > d; k--) { nearD[k] = nearD[k - 1]; nearI[k] = nearI[k - 1]; }
      nearD[k] = d; nearI[k] = i;
    }
    for (let k = 0; k < c; k++) { const h = holes[nearI[k]]; U.uHoleA.value[k].set(h.x, h.z, h.ux, h.uz); U.uHoleB.value[k].set(h.half, h.m, h.e0, h.e1); }
    U.uHoles.value = c;
  }

  return {
    uniforms: U, holes, near, owns: (id) => runOf(id) >= 0,
    arm(o) { collision = o.collision ?? collision; debris = o.debris ?? debris; hedges = o.hedges ?? hedges; },
    load(res, ids) {
      S = res.solids; Q = res.spans; n = ids.length; base = ids[0] ?? 0;
      for (let i = 0; i < n; i++) if (ids[i] !== base + i) { parts.set(ids[i], { i, a: 0, b: Infinity }); if (!parts.has(base + i)) parts.set(base + i, { i, a: 0, b: 0 }); } // (ids normally run on)
    },
    hit(q) {
      const speed = Math.hypot(q.v.x, q.v.z);
      if (!S || speed < V[0]) return NONE;
      const R = Math.hypot(q.hl, q.hw) + 0.3, ids = [];
      collision.query(q.x - R, q.z - R, q.x + R, q.z + R, (id) => { if (runOf(id) >= 0) ids.push(id); });
      let made = 0, keep = 1, severity = 0;
      for (const id of ids) {
        const i = runOf(id), b = breach(q, i, A, B, speed);
        if (!b) continue;
        const w = open(id, i, b, q, speed);
        made += b.out.length; keep *= KEEP[w]; severity = Math.max(severity, HARM[w]);
      }
      if (!made) return NONE;
      near(...cam);
      return { n: made, keep, severity };
    },
    patch: (material, key) => patchMaterial(material, key, (s) => {
      Object.assign(s.uniforms, U);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vFenceXZ;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvFenceXZ = position.xz;'); // (the chunks are in world space)
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${PARS}`).replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${TEST}`);
    }),
    stats: () => ({ holes: holes.length, metres: Math.round(metres), pieces }),
  };
}
