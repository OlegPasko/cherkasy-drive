// Headless checks for breaking the city's fences (src/world/cherkasy/fencebreak.js on fencework.js's runs): every kind
// holds below its speed and gives way above it, the hole lets the car through and the rest stays solid and breaks
// again, holes end at whole boards, sheets and panels, brick posts stay unless they were hit, a gate goes as a whole;
// a hedge's blocks are cut back; then a few thousand random hits on the real city's fences.
//   node tests/fencebreak.test.mjs
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createCollisionWorld } from '../src/world/collision.js';
import { parseFences, buildFenceChunks, BREAK, BREAK_KINDS } from '../src/world/cherkasy/fencework.js';
import { createFenceBreaker, HOLES } from '../src/world/cherkasy/fencebreak.js';

let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) fails++; };
const V = [2.5, 3.5, 8];

// the same registration as fences.js
function world(F, hedges = null) {
  const cw = createCollisionWorld({ terrain: () => 0 }), res = buildFenceChunks(F, () => 0), S = res.solids, ids = [];
  for (let i = 0; i < S.length; i += 6) ids.push(cw.obox((S[i] + S[i + 2]) / 2, (S[i + 1] + S[i + 3]) / 2, Math.hypot(S[i + 2] - S[i], S[i + 3] - S[i + 1]) / 2, 0.09, Math.atan2(S[i + 3] - S[i + 1], S[i + 2] - S[i]), S[i + 4], S[i + 5], 'wall'));
  const thrown = [], br = createFenceBreaker({ collision: cw, debris: { piece: (...a) => thrown.push(a) }, hedges });
  br.load(res, ids);
  return { cw, br, res, thrown, ids };
}
const car = (x, z, vx, vz, yaw = Math.atan2(vx, vz)) => ({ x, y: 0, z, fx: Math.sin(yaw), fz: Math.cos(yaw), hl: 3.05, hw: 1.16, h: 1.6, v: new THREE.Vector3(vx, 0, vz) });
const solid = (cw, x, z) => { let s = false; for (const y of [0.5, 0.8]) if (cw.inside(x, y, z)) s = true; return s; };

// ---- one straight fence of each kind along x, 24 m, 40 m apart; flag 1 = a street front (brick posts for some kinds)
const names = BREAK_KINDS, d = [];
const LEN = (k) => (BREAK[k].m ? 240 : k.includes('wicket') ? 10 : 40); // units of 0.1 m; a gate is one leaf pair
for (const front of [0, 1]) names.forEach((k, i) => d.push(i, 8, 18, front, 2, front * 1000, i * 400, LEN(k), 0));
const F = parseFences({ kinds: names, region: { x0: 0, z0: 0 }, unit: 0.1, d });
const W = world(F);
ok(W.ids.length === names.length * 2, `one run per fence (${W.ids.length})`);
let held = 0, broke = 0, through = 0, rest = 0, snapped = 0, again = 0, posts = 0, colour = 0;
const all = names.length * 2, notes = [];
names.forEach((k, i) => {
  for (const front of [0, 1]) {
    const z = i * 40, x0 = front * 100, L = LEN(k) / 10, mid = x0 + L / 2 + 0.13, B = BREAK[k], v = V[B.w];
    const n0 = W.br.holes.length;
    if (!W.br.hit(car(mid, z - 2.9, 0, v - 0.3)).n && solid(W.cw, mid, z)) held++; else notes.push(`${k} ${front} gave way too early`);
    const t0 = W.thrown.length, r = W.br.hit(car(mid, z - 2.9, 0, v + 0.5));
    if (r.n && r.keep < 1 && r.keep > 0.7) broke++; else notes.push(`${k} ${front} held`);
    let free = true; for (let o = -1.16; o <= 1.16; o += 0.08) if (mid + o > x0 && mid + o < x0 + L && solid(W.cw, mid + o, z)) free = false;
    if (free) through++; else notes.push(`${k} ${front} still in the way`);
    const H = W.br.holes.slice(n0), lo = Math.min(...H.map((h) => h.x - h.half)) - x0, hi = Math.max(...H.map((h) => h.x + h.half)) - x0;
    if (B.m ? hi - lo < 7.5 && solid(W.cw, x0 + 0.3, z) && solid(W.cw, x0 + L - 0.3, z) && solid(W.cw, x0 + lo - 0.05, z) && solid(W.cw, x0 + hi + 0.05, z) : hi - lo > L - 0.05) rest++; else notes.push(`${k} ${front} hole ${lo.toFixed(2)}..${hi.toFixed(2)} of ${L}`);
    // whole parts: a hole's ends sit on the module (posts: 0.22 m off a post, the posts L / 8 apart)
    const bp = front && ['sheetbrick', 'forged', 'brick'].includes(k), on = (r) => { const m = B.m || L, q = Math.abs(r / m - Math.round(r / m)) * m; return q < 0.02; };
    const nearPost = (r) => { const s = L / Math.round(L / 2.9); return Math.abs(Math.abs(r - Math.round(r / s) * s) - 0.22) < 0.02; };
    if (bp ? nearPost(lo) && nearPost(hi) : on(lo) && on(hi)) snapped++; else notes.push(`${k} ${front} ends ${lo.toFixed(2)} ${hi.toFixed(2)}`);
    if (bp) posts++;
    if (W.thrown.length - t0 >= 4 && W.thrown.slice(t0).every((p) => p.every((v, j) => j === 6 || Number.isFinite(v)) && p[6].every((c) => c >= 0 && c < 1.3))) colour++; else notes.push(`${k} ${front} threw ${W.thrown.length - t0}`);
    // what is left breaks as well
    if (B.m) { const x = x0 + 1.4; const q = W.br.hit(car(x, z - 2.9, 0, v + 0.5)); if (q.n && !solid(W.cw, x, z) && solid(W.cw, x0 + L - 0.3, z)) again++; else notes.push(`${k} ${front} the rest held`); } else again++;
  }
});
for (const t of notes) console.log('     ', t);
ok(held === all, `each kind holds just below its speed (${held} of ${all})`);
ok(broke === all, `and gives way above it, the car keeps 70–100 % of its speed (${broke})`);
ok(through === all, `the car's width is free of solids afterwards (${through})`);
ok(rest === all, `the rest of the fence stands, holes under 7.5 m, gates go whole (${rest})`);
ok(snapped === all && posts === 3, `holes end at whole boards, sheets, panels or beside a post (${snapped}, ${posts} with posts)`);
ok(colour === all, `pieces fly in the fence's colours (${colour})`);
ok(again === all, `what is left breaks too (${again})`);
ok(W.cw.count - W.cw.cuts === W.ids.length, 'the pieces left are counted as cuts, not as new solids');

{ // along it, away from it, over it
  const Z = world(F), z = names.indexOf('plank') * 40, x = 12;
  ok(!Z.br.hit(car(x, z - 1.2, 20, 0.6)).n, 'scraping along a fence does not break it');
  ok(!Z.br.hit(car(x, z - 3.0, 0, -9, 0)).n, 'nor does driving away with the tail at it');
  ok(!Z.br.hit({ ...car(x, z - 1, 0, 20), y: 2.4 }).n, 'nor flying over it');
  ok(Z.br.hit(car(x, z - 2.2, 14, 14)).n > 0 && !solid(Z.cw, x + 2.2, z), 'at 45 degrees the hole is where the car is going');
}
{ // a hedge: its blocks end at the hole
  const it = [2, 5.5, 9, 12.5, 16, 19.5].map((x) => ({ x, y: 0, z: names.indexOf('hedge') * 40, s: 1, scale3: [3.65, 1.4, 0.9] }));
  const Z = world(F, it), z = it[0].z, r = Z.br.hit(car(10.5, z - 2.9, 0, 6)), h = Z.br.holes[0];
  const bad = it.filter((q) => !q.hidden && q.x + q.scale3[0] / 2 > h.x - h.half + 0.02 && q.x - q.scale3[0] / 2 < h.x + h.half - 0.02);
  ok(r.n === 1 && !bad.length && it.some((q) => q.scale3[0] < 3.6), `the hedge's blocks are cut back to the hole (${it.filter((q) => q.hidden).length} gone, ${it.filter((q) => q.scale3[0] < 3.6).length} shorter)`);
}

// ---- the real city, flat: random fences rammed at random angles
{
  const real = parseFences(JSON.parse(readFileSync(new URL('../public/assets/cherkasy/map_fences.json', import.meta.url)))), Z = world(real), S = Z.res.solids, N = S.length / 6;
  Z.cw.finalize();
  let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let hits = 0, blocked = 0, wide = 0, ms = 0, worst = 0; const v0 = Z.cw.version;
  // another fence through the same spot (they cross here and there): the car runs along that one, it may stand
  const crossed = (i, x, z) => { for (let j = 0; j < N; j++) { const o = 6 * j, dx = S[o + 2] - S[o], dz = S[o + 3] - S[o + 1], t = Math.max(0, Math.min(1, ((x - S[o]) * dx + (z - S[o + 1]) * dz) / (dx * dx + dz * dz || 1))); if (j !== i && Math.hypot(S[o] + dx * t - x, S[o + 1] + dz * t - z) < 0.2) return true; } return false; };
  for (let k = 0; k < 4000; k++) {
    const i = Math.floor(rnd() * N), t = 0.1 + 0.8 * rnd(), x = S[6 * i] + (S[6 * i + 2] - S[6 * i]) * t, z = S[6 * i + 1] + (S[6 * i + 3] - S[6 * i + 1]) * t;
    const a = Math.atan2(S[6 * i + 2] - S[6 * i], S[6 * i + 3] - S[6 * i + 1]) + Math.PI / 2 + (rnd() - 0.5) * 1.4, sp = 10 + 30 * rnd(), vx = Math.sin(a) * sp, vz = Math.cos(a) * sp;
    const q = car(x - Math.sin(a) * 2.8, z - Math.cos(a) * 2.8, vx, vz), h0 = Z.br.holes.length, t0 = performance.now(), r = Z.br.hit(q), dt = performance.now() - t0;
    ms += dt; worst = Math.max(worst, dt);
    if (r.n) hits++;
    if (Math.abs(Math.sin(a - Math.atan2(S[6 * i + 2] - S[6 * i], S[6 * i + 3] - S[6 * i + 1]))) * sp > 8.2 && solid(Z.cw, x, z) && !crossed(i, x, z)) { blocked++; if (process.argv[2]) console.log('blocked', i, t, sp, r, x, z, [...S.slice(6 * i, 6 * i + 6)]); }
    for (const h of Z.br.holes.slice(h0)) if (!(h.half > 0.02 && h.half < 4.5)) { wide++; if (process.argv[2]) console.log('wide', h.half, h.m, i, Z.res.spans.start[i], Z.res.spans.start[i + 1]); }
  }
  ok(hits > 3600, `${hits} of 4000 random hits at 10–40 m/s broke something`);
  ok(blocked === 0, `the spot that was hit is free whenever the hit was hard enough for masonry (${blocked} not)`);
  ok(wide === 0, `no hole wider than 9 m or empty (${wide})`);
  ok(ms / 4000 < 0.5, `${(ms / 4000).toFixed(3)} ms a hit (worst ${worst.toFixed(1)} ms with a rebuild of the grid)`);
  Z.br.near(S[0], S[1]);
  ok(Z.br.uniforms.uHoles.value === HOLES && Z.cw.version > v0, `the shader gets the ${HOLES} nearest of ${Z.br.holes.length} holes`);
}
console.log(fails ? `\n${fails} FAILED` : '\nall ok');
process.exit(fails ? 1 : 0);
