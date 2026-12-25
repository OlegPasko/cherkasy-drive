// A site's clear(x, z) is asked about every tree, bush, lamp and fence of the city, so many answer from a box first (within, inAny in
// src/world/cherkasy/geo.js). A box drawn too small would let a tree grow inside a building, and nothing else would notice: here
// every box of every site that has one is caught as it is made, and outside it, all round, its own test must say no.
// Also: ringTest gives the answers of inPoly.  node tests/clear.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import * as THREE from 'three';

const boxes = (globalThis.__boxes = []);
registerHooks({ load(url, ctx, next) { // (the game's own code stays as it is: only this copy of geo.js tells of its boxes)
  const r = next(url, ctx); if (!url.endsWith('/cherkasy/geo.js')) return r;
  const src = String(r.source), head = 'export function within(pts, pad, fn) {'; assert.ok(src.includes(head));
  return { ...r, source: src.replace(head, `${head} globalThis.__boxes.push({ pts, pad, fn });`) };
} });
const { createCollisionWorld } = await import('../src/world/collision.js'), { createHeightField } = await import('../src/world/cherkasy/ground.js'), { FRAME_OF } = await import('../src/world/cherkasy/frame.js');
const G = await import('../src/world/cherkasy/geo.js');

const ctx = new Proxy({}, { get: (_, k) => (/Gradient$/.test(k) ? () => ({ addColorStop() {} }) : k === 'measureText' ? () => ({ width: 100 }) : k === 'getImageData' || k === 'createImageData' ? (x, y, w = x, h = y) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }) : k === 'canvas' ? { width: 1, height: 1 } : () => {}), set: () => true });
globalThis.document = { createElement: () => ({ width: 1, height: 1, style: {}, getContext: () => ctx }) };
const file = (f) => readFileSync(new URL(`../public/assets/cherkasy/${f}`, import.meta.url)), map = JSON.parse(file('map.json')); map.buildings = JSON.parse(file('map_buildings.json'));
const geo = FRAME_OF(map), hf = createHeightField(map, new Int16Array(file('dem.bin').buffer.slice(0))), T = new Proxy({}, { get: () => new THREE.Texture() });
const wet = (map.water ?? []).map((r) => r.map((f) => G.ringTest(G.ringPts(f)))), isWater = (x, z) => wet.some(([outer, ...holes]) => outer(x, z) && !holes.some((h) => h(x, z)));
const material = () => new THREE.MeshStandardMaterial(), base = { T, map, geo, heightAt: hf.heightAt, facadeMat: material(), detailMat: material(), railLevel: null, zips: { n: 0, add() {}, edge() {} },
  ground: { heightAt: hf.heightAt, isWater, onAsphalt: () => false, meshes: () => [], root: new THREE.Group(), wetSegs: [] } };

const SITES = { rosevalley: 'buildRoseValley', restaurants: 'buildRestaurants', beaches: 'buildBeaches', yachtclub: 'buildYachtClub', embankment: 'buildEmbankment', zhuzhoma: 'buildZhuzhoma', druzhba: 'buildDruzhba',
  zamkova: 'buildZamkova', zamkovapark: 'buildZamkovaPark', oblbiblioteka: 'buildOblBiblioteka', medakademia: 'buildMedAkademia', andriy: 'buildAndriy', school7: 'buildSchool7', school8: 'buildSchool8', school23: 'buildSchool23',
  hd34: 'buildHd34', harmony: 'buildHarmony', lunashops: 'buildLunaShops', queststreets: 'buildQuestStreets', rosava: 'buildRosava' };
const log = console.log; let asked = 0, checked = 0; const said = {};
const { prepareRoseValley } = await import('../src/world/cherkasy/rosevalley.js'); prepareRoseValley?.(map, geo);
const check = (name, from, marks = []) => { // up to 40 m out of the box, a point a metre; close to its sides every 10 cm; up to 500 m out every 7 m; and at the site's own footprints, wherever they are
  let n = 0, yes = 0;
  for (const { pts, pad, fn } of boxes.slice(from)) {
    if (fn(1e7, 1e7)) continue; // (a bare box, no test in it: khimbridge.js)
    const b = G.bboxOf(pts), x0 = b.x0 - pad, z0 = b.z0 - pad, x1 = b.x1 + pad, z1 = b.z1 + pad; n++;
    const no = (x, z) => { asked++; const v = fn(x, z); assert.ok(!v, `${name}: its test says yes at ${x.toFixed(2)}, ${z.toFixed(2)}, outside its box [${[x0, z0, x1, z1].map((v) => v.toFixed(1))}]`); };
    const step = Math.max(1, (x1 - x0 + z1 - z0) / 900);
    for (let x = x0 - 40; x <= x1 + 40; x += step) for (let z = z0 - 40; z <= z1 + 40; z += step) if (x < x0 || x > x1 || z < z0 || z > z1) no(x + 0.31 * (x > x1), z + 0.17 * (z > z1));
    const fine = Math.max(0.1, (x1 - x0 + z1 - z0) / 6000);
    for (let x = x0; x <= x1; x += fine) { no(x, z0 - 1e-3); no(x, z1 + 1e-3); } for (let z = z0; z <= z1; z += fine) { no(x0 - 1e-3, z); no(x1 + 1e-3, z); }
    const wide = Math.max(7, (x1 - x0 + z1 - z0) / 150), out = (x, z) => x < x0 || x > x1 || z < z0 || z > z1;
    for (let i = 0, x = x0 - 500; x <= x1 + 500; x += wide) for (let z = z0 - 500; z <= z1 + 500; z += wide, i++) { const px = x + wide * ((i * 0.618034) % 1), pz = z + wide * ((i * 0.754878) % 1); if (out(px, pz)) no(px, pz); }
    for (const [x, z] of marks) if (out(x, z)) no(x, z);
    for (let i = 0; i < 400 && !yes; i++) if (fn(x0 + (x1 - x0) * ((i * 0.618034) % 1), z0 + (z1 - z0) * ((i * 0.754878) % 1))) yes++;
    for (const p of pts) if (!yes && (fn(p[0], p[1]) || fn(p[0] + 0.5, p[1] + 0.5) || fn(p[0] - 0.5, p[1] - 0.5))) yes++;
  }
  return [n, yes];
};
for (const [mod, build] of Object.entries(SITES)) {
  const S = await import(`../src/world/cherkasy/${mod}.js`), from = boxes.length; assert.equal(typeof S[build], 'function', `${mod}.${build}`);
  console.log = () => {}; let site; try { site = S[build]({ ...base, root: new THREE.Group(), solids: createCollisionWorld({ terrain: hf.heightAt }) }); } finally { console.log = log; }
  assert.ok(site?.clear, `${mod} is built and has a clear()`); const marks = (site.footprints ?? []).flatMap(({ poly: P }) => { const c = G.centroid(P); return [c, ...P, ...P.map((p) => [(p[0] + c[0]) / 2, (p[1] + c[1]) / 2]), ...P.map((p) => [p[0] + Math.sign(p[0] - c[0]), p[1] + Math.sign(p[1] - c[1])])]; }), [n, yes] = check(mod, from, marks); said[mod] = n; checked += n;
  if (n) assert.ok(yes, `${mod}: inside its boxes its tests do say yes somewhere`);
}
assert.ok(checked >= 20, `${checked} boxes checked: ${JSON.stringify(said)}`);
{ // the raised railway: its level where its own tracks run, null (not false) elsewhere
  const { railLevelFn } = await import('../src/world/cherkasy/railbridge.js'), from = boxes.length, at = railLevelFn(geo, hf.heightAt); assert.equal(check('railbridge', from)[0], 1); assert.equal(at(1e5, 0), null); assert.equal(at(boxes[from].pts[0][0] - 8.9, boxes[from].pts[0][1] - 8.9), null);
  const P = boxes[from].pts, mid = P[P.length >> 1]; assert.ok(at(mid[0], mid[1]) > 0);
}

// ringTest: the even-odd answer of inPoly, on the map's own rings and on small ones with corners and level edges in the way
let n = 0, inside = 0; const same = (P, f, x, z) => { n++; const a = G.inPoly(P, x, z); inside += a; assert.equal(f(x, z), a, `${x}, ${z}`); };
for (const list of Object.values(map.cover)) for (const r of list.slice(0, 60).flat()) {
  const P = G.ringPts(r), b = G.bboxOf(P), f = G.ringTest(P); for (let i = 0; i < 40; i++) same(P, f, b.x0 + (b.x1 - b.x0) * (((i * 0.618034) % 1) * 1.2 - 0.1), b.z0 + (b.z1 - b.z0) * (((i * 0.754878) % 1) * 1.2 - 0.1));
  for (const p of P.slice(0, 20)) { same(P, f, p[0], p[1]); same(P, f, p[0] - 1e-9, p[1]); same(P, f, p[0] + 3, p[1]); same(P, f, p[0], b.z0); same(P, f, p[0], b.z1); }
}
for (const P of [[[0, 0], [1, 0], [1, 1]], [[0, 0], [5, 0]], [[1, 1]], [[0, 0], [100, 0], [100, 300], [0, 300]], [[0, 0], [0, 16], [16, 16], [16, 0]], [[0, 0], [0, 32], [16, 48], [16, 0], [8, 32]]]) { const f = G.ringTest(P); for (let x = -4; x < 104; x += 4) for (let z = -8; z < 312; z += 4) { same(P, f, x, z); same(P, f, x + 0.5, z + 0.5); } }
assert.ok(inside > 1000 && inside < n);
console.log(`clear: ok (${checked} boxes of ${Object.keys(said).filter((k) => said[k]).length} sites, ${(asked / 1e6).toFixed(1)} M points outside them; ringTest: ${n} points)`);
