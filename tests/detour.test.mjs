// Headless checks of the way people go round what stands on the pavement (src/npc/people/detour.js): along a row of trees,
// past things close together, on a narrow path, where the pavement gets narrower, from one path to another; then a crowd
// among the city's own trees and street furniture, next to the same crowd that knows nothing of them.
//   node tests/detour.test.mjs
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createDetours, posts } from '../src/npc/people/detour.js';
import { createPeople } from '../src/npc/people.js';
import { createPolyMask } from '../src/npc/people/mask.js';
import { createCollisionWorld } from '../src/world/collision.js';
import { createHeightField } from '../src/world/cherkasy/ground.js';
import { treeSpots, footprintRaster } from '../src/world/cherkasy/greenery.js';
import { buildStreet } from '../src/world/cherkasy/street.js';
import { ringPts } from '../src/world/cherkasy/geo.js';

let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) fails++; };
const STEP = 2.5, HALF = 0.2; // m between a path's samples; half a person

// ---- hand-made paths: straight along +z, so the right of the path (lat > 0) is -x
const path = (n, lo, hi) => ({ id: 0, kind: 0, n, x: new Float32Array(n), z: Float32Array.from({ length: n }, (_, k) => k * STEP), seg: new Float32Array(n).fill(STEP), road: new Uint8Array(n),
  lo: Float32Array.from({ length: n }, (_, k) => (typeof lo === 'function' ? lo(k) : lo)), hi: Float32Array.from({ length: n }, (_, k) => (typeof hi === 'function' ? hi(k) : hi)) });
const flat = { heightAt: () => 0, free: () => true };
let steepest = 0;
// somebody walks the whole path; [m along it, lat] every 4.5 cm
function walk(D, P, want, dir = 1, lat = want) {
  const w = { path: P, u: dir > 0 ? 0 : P.n - 1, dir, lat, ahead: null }, ds = 0.045, T = [];
  for (; w.u >= 0 && w.u <= P.n - 1; w.u += dir * ds / STEP) { const l = w.lat; D.steer(w, want, ds); steepest = Math.max(steepest, Math.abs(w.lat - l) / ds); T.push([w.u * STEP, w.lat]); }
  return T;
}
const gap = (T, C) => Math.min(...C.map(([z, l, r]) => T.reduce((m, t) => Math.min(m, Math.hypot(t[0] - z, t[1] - l)), Infinity) - r)); // to the nearest [z, lat, radius]
function turns(T) { // how often somebody changes direction sideways, by more than 8 cm
  let n = 0, from = T[0][1], ext = from, way = 0;
  for (const [, l] of T) { if (way === 0) { if (Math.abs(l - from) > 0.08) { way = Math.sign(l - from); ext = l; n++; } } else if ((l - ext) * way > 0) ext = l; else if ((ext - l) * way > 0.08) { way = -way; ext = l; n++; } }
  return n;
}
const world = (C) => { const cw = createCollisionWorld({ terrain: () => 0 }); return [cw, C.map(([z, l, r]) => cw.cyl(-l, z, -0.5, 3, r, r, 'tree'))]; };
const WANTS = Array.from({ length: 13 }, (_, i) => -1.5 + i * 0.25);
{
  const row = Array.from({ length: 14 }, (_, k) => [12 + 5.5 * k, k % 2 ? 0.15 : -0.15, 0.3]), [cw, ids] = world(row), D = createDetours({ ...flat, solids: cw }), P = path(40, -1.65, 1.65); D.chart(P);
  let near = Infinity, most = 0, moved = 0;
  for (const dir of [1, -1]) for (const want of WANTS) {
    const T = walk(D, P, want, dir); near = Math.min(near, gap(T, row)); most = Math.max(most, turns(T.filter((t) => t[0] > 12 && t[0] < 80)));
    if (Math.abs(want) > 0.8) moved = Math.max(moved, ...T.map((t) => Math.abs(t[1] - want)));
  }
  ok(near > HALF, `a row of trees: nobody closer than ${near.toFixed(2)} m to a trunk`);
  ok(most <= 1 && moved < 1e-6, `they keep to one side of the whole row (${most} change of direction), and whoever is clear of it walks straight on`);
  for (const id of ids) cw.disable(id);
  ok(WANTS.every((want) => walk(D, P, want).every((t) => Math.abs(t[1] - want) < 1e-6)), 'trees that are down are in nobody’s way');
}
{
  const cases = { 'two posts with half a metre between them': [[50, 0.35, 0.1], [50, -0.35, 0.1]], 'a post and a tree a step apart': [[50, 0.6, 0.1], [51.2, -0.5, 0.3]], 'three in a slant': [[46, -0.9, 0.25], [49, -0.1, 0.25], [52, 0.7, 0.25]] };
  for (const [name, C] of Object.entries(cases)) {
    const [cw] = world(C), D = createDetours({ ...flat, solids: cw }), P = path(40, -1.65, 1.65); D.chart(P); let near = Infinity, most = 0;
    for (const dir of [1, -1]) for (const want of WANTS) { const T = walk(D, P, want, dir); near = Math.min(near, gap(T, C)); most = Math.max(most, turns(T)); }
    ok(near > HALF && most <= 3, `${name}: ${near.toFixed(2)} m clear, there and back in ${most} moves`); // 3: a change of mind once the far one comes into view
  }
}
{ // a footway 1.3 m wide with a trunk in the middle
  const C = [[50, 0, 0.45]], P = path(40, -0.65, 0.65), T = (free) => { const [cw] = world(C), D = createDetours({ ...flat, free, solids: cw }); D.chart(P); return [-0.5, 0, 0.5].flatMap((want) => [walk(D, P, want, 1), walk(D, P, want, -1)]); };
  ok(T(() => true).every((t) => gap(t, C) > HALF), 'a narrow path: over the grass beside it');
  const seat = { near: (x0, z0, x1, z1, cb) => { if (x0 < -0.7 && x1 > -1.3 && z0 < 51 && z1 > 49) cb(0, -1, 50, Math.PI / 2, 0.95, 0.3); }, standing: () => true }, [cw] = world(C), D = createDetours({ ...flat, solids: cw, things: [seat] }); D.chart(P);
  ok([-0.5, 0, 0.5].every((want) => [1, -1].every((d) => walk(D, P, want, d).every((q) => Math.abs(q[0] - 50) > 1 || q[1] < 0.7))), 'not through the bench that stands on that grass');
  const one = T((x) => x > -0.7); ok(one.every((t) => gap(t, C) > HALF && t.every((q) => q[1] < 0.7)), 'with a road on the right everybody passes on the left');
  ok(T((x) => Math.abs(x) < 0.7).every((t) => t.every((q) => Math.abs(q[1]) <= 0.65)), 'no way round at all: straight on, never onto the road');
}
{ // a terrace 30 m long and 0.7 m high lies on the footway, next to a house: round it on the open side, all the way
  const cw = createCollisionWorld({ terrain: () => 0 }), P = path(40, -0.65, 0.65); cw.box(-1.4, -0.3, 35, 4, 0.7, 65, 'step'); cw.box(1.5, -0.3, 0, 9, 12, 100, 'wall'); // the path's left is +x
  const D = createDetours({ ...flat, solids: cw }); D.chart(P);
  ok([-0.5, 0, 0.5].every((want) => [1, -1].every((d) => walk(D, P, want, d).every((q) => q[0] < 35 - HALF || q[0] > 65 + HALF || q[1] > 1.4 + HALF))), 'beside a long terrace that lies on the path');
}
{ // the pavement gets narrower: a house corner, then a crossing's strip
  const P = path(40, -1.65, (k) => (k < 20 ? 1.65 : 0.15)), D = createDetours(flat); D.chart(P);
  const at = walk(D, P, 1.5).find((t) => t[0] >= 19 * STEP)[1]; ok(at < 0.3, `a pavement that narrows by 1.5 m is left in time (${at.toFixed(2)} m at the corner, 0.15 free)`);
}
{ // benches and signs: no collider, a source of rectangles
  const bench = { near: (x0, z0, x1, z1, cb) => { if (x0 < 1 && x1 > -1 && z0 < 51 && z1 > 49) cb(7, 0.4, 50, Math.PI / 2, 0.92, 0.3); }, standing: (i) => i === 7 && bench.there, there: true };
  const sign = posts([{ x: 0.2, z: 20 }, { x: -0.9, z: 80 }]), P = path(40, -1.65, 1.65), D = createDetours({ ...flat, things: [bench, sign] }); D.chart(P);
  const T = WANTS.flatMap((w) => [walk(D, P, w), walk(D, P, w, -1)]), on = (t) => t.some((q) => Math.abs(q[0] - 50) < 0.92 + HALF - 0.02 && Math.abs(-q[1] - 0.4) < 0.3 + HALF - 0.02);
  ok(!T.some(on) && T.every((t) => gap(t, [[20, -0.2, 0.1], [80, 0.9, 0.1]]) > HALF), 'round a bench and two sign posts');
  bench.there = false; ok(WANTS.some((w) => on(walk(D, P, w))), 'a bench that is gone is forgotten');
}
{
  const [cw] = world([[50, 0, 0.3]]), D = createDetours({ ...flat, solids: cw }), P = path(40, -1.65, 1.65); D.chart(P);
  // from path to path: how near the walk (x0, z0) - corners - (x1, z1) comes to a rectangle round (0, 50)
  const leg = (E, a, hx, hz) => { const Q = [a.slice(0, 2), ...E.bend(...a), a.slice(2)]; let d = Infinity; for (let i = 0; i + 1 < Q.length; i++) for (let t = 0; t <= 1; t += 0.01) d = Math.min(d, Math.hypot(Math.max(0, Math.abs(Q[i][0] + (Q[i + 1][0] - Q[i][0]) * t) - hx), Math.max(0, Math.abs(Q[i][1] + (Q[i + 1][1] - Q[i][1]) * t - 50) - hz))); return d; };
  const t = leg(D, [-3, 50.1, 3, 49.9], 0, 0) - 0.3; ok(t > HALF && D.bend(-3, 52, 3, 52).length === 0, `from path to path: ${t.toFixed(2)} m clear of the trunk between them, straight where the line is free`);
  const bench = createDetours({ ...flat, things: [{ near: (x0, z0, x1, z1, cb) => cb(0, 0, 50, 0, 0.95, 0.3), standing: () => true }] }), c = leg(bench, [0, 48.7, 0, 51.3], 0.95, 0.3), e = leg(bench, [-1.3, 50, 1.3, 50], 0.95, 0.3);
  ok(c > HALF && e > HALF, `round both ends of a bench (${c.toFixed(2)} and ${e.toFixed(2)} m)`);
  const s = D.stand(P, 20, 0.1, 0.6), far = D.stand(P, 30, 0.1, 0.6); ok(Math.abs(s) >= 0.6 + 0.5 && far === 0.1, `a group stands beside the tree (${s.toFixed(2)} m), elsewhere where it likes`);
  const Q = path(40, -0.65, 0.65); D.chart(Q); ok(D.stand(Q, 20, 0, 0.6) === null && D.stand(P, 30, 1.6, 0.6) <= 1.65 + 0.35 - 0.6 + 1e-6, 'or not at all where there is no room, and never with a foot over the kerb');
}
ok(steepest <= 0.5 + 1e-6, `nobody jumps: ${steepest.toFixed(2)} m aside to a metre walked at most`);

// ---- the city: its trees, its lamps, poles, benches, bins, shelters and signs
{
  const dir = new URL('../public/assets/cherkasy/', import.meta.url), json = (f) => JSON.parse(readFileSync(new URL(f, dir)));
  const map = json('map.json'), buf = readFileSync(new URL('dem.bin', dir)); map.buildings = json('map_buildings.json');
  const hf = createHeightField(map, new Int16Array(buf.buffer, buf.byteOffset, buf.length / 2)), heightAt = hf.heightAt, asphalt = createPolyMask(map.asphalt), water = createPolyMask(map.water, { tile: 128, res: 1 });
  const footprints = map.buildings.map((b) => ({ poly: ringPts(b.p), kind: b.k })), occ = footprintRaster(footprints, map.region), ground = { heightAt, onAsphalt: asphalt.has, isWater: water.has, isBuilding: (x, z) => occ.get(x, z) === 1 };
  const spots = treeSpots({ map, ground, footprints, occ }), cw = createCollisionWorld({ terrain: heightAt });
  for (const s of spots) if (!s.hedge) { const y = heightAt(s.x, s.z); cw.cyl(s.x, s.z, y - 0.5, y + 3, 0.3, 0.3, 'tree'); }
  const street = buildStreet({ scene: new THREE.Group(), data: json('map_street.json'), map, heightAt, ground, solids: cw, occ, spots, detailMat: new THREE.MeshStandardMaterial() });
  const cam = new THREE.PerspectiveCamera(60, 1.6, 0.5, 2000), P = { x: 0, y: 0, z: 0 }, hit = {};
  const within = (q) => { // in a trunk, a post, a shelter's wall, on a bench
    P.x = q.x; P.y = q.y; P.z = q.z; if (cw.pushCylinder(P, HALF, 1.6, 0.35, hit)) return true;
    let on = false; street.near(q.x - 1, q.z - 1, q.x + 1, q.z + 1, (i, x, z, ry, hx, hz) => { const c = Math.cos(ry), s = Math.sin(ry), dx = q.x - x, dz = q.z - z; if (Math.hypot(Math.max(0, Math.abs(dx * c - dz * s) - hx), Math.max(0, Math.abs(dx * s + dz * c) - hz)) < HALF) on = true; });
    return on;
  };
  const run = (stands) => {
    const people = createPeople({ scene: new THREE.Group(), map, ground, buildings: map.buildings, stands, opts: { blobs: false } }), R = { seen: 0, inside: 0, asphalt: 0, jump: 0, ms: 0, way: null };
    for (const [x, z] of [[-55, 300], [-55, 1500], [-713, -629], [610, 1458], [-1244, -1736], [-393, 3075]]) {
      cam.position.set(x, heightAt(x, z) + 4, z); cam.lookAt(x, heightAt(x, z), z - 40); cam.updateMatrixWorld();
      for (let f = 0; f < 150; f++) people.update(1 / 30, cam);
      const last = new Map();
      for (let f = 0; f < 450; f++) {
        people.update(1 / 30, cam);
        for (const q of people.walkers) {
          if (Math.abs(q.x - x) > 100 || Math.abs(q.z - z) > 100) { last.delete(q); continue; }
          const l = last.get(q); if (l) R.jump = Math.max(R.jump, Math.hypot(q.x - l[0], q.z - l[1])); last.set(q, [q.x, q.z]);
          if (f % 15 === 0) { R.seen++; if (within(q)) R.inside++; if (!q.road && asphalt.has(q.x, q.z)) R.asphalt++; }
        }
        if (f % 45 === 0) for (const q of people.statics) if (Math.abs(q.x - x) < 100 && Math.abs(q.z - z) < 100) { R.seen++; if (within(q)) R.inside++; }
      }
    }
    const s = people.stats(); R.ms = s.ms; R.way = s.way; people.dispose?.(); return R;
  };
  const A = run(null), B = run({ solids: cw, things: [street] });
  console.log(`     ${spots.length} trees, ${street.stats().solids} posts and walls | not knowing them: ${JSON.stringify({ ...A, way: undefined })} | knowing them: ${JSON.stringify(B)}`);
  ok(A.inside > 200 && B.inside <= A.inside * 0.03, `in a tree, a post or a bench: ${B.inside} of ${B.seen} sightings (${A.inside} of ${A.seen} when they do not look)`);
  ok(B.jump < 0.12, `nobody jumps (${B.jump.toFixed(3)} m in a thirtieth of a second at most)`);
  ok(B.asphalt <= A.asphalt * 1.05 + 5, `nobody is pushed onto the road (${B.asphalt} sightings on asphalt off a crossing, ${A.asphalt} before)`);
  ok(B.ms < A.ms + 0.15, `it costs next to nothing (${B.ms} ms an update, ${A.ms} without)`);
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
