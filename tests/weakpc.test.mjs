// What makes the game light on a weak computer: the short view packed into the fog (render/sky.js Haze), the sites' cull by
// triangle size and in cells (world/farcull.js), arrays and canvases that leave the page (world/release.js), the signals
// near the camera only (npc/traffic.js createSignalProps). Run: node tests/weakpc.test.mjs
import * as THREE from 'three';
import { Haze, REACH } from '../src/render/sky.js';
import { createFarCull, triangleSize } from '../src/world/farcull.js';
import { createReleaser } from '../src/world/release.js';
import { createSignalProps } from '../src/npc/traffic.js';
import { cellRanges } from '../src/kit/batch.js';

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const L0 = new THREE.Layers(), drawn = (o) => o.layers.test(L0);

{ // ---- the haze carries two numbers in fogNear: the only fog numbers three hands to every shader
  const f = new Haze(0xffffff, 40, 0.0002);
  ok(f.reach === 0 && Math.abs(f.start - 40) < 1e-6 && f.density === 0.0002, 'no reach: the haze as ever');
  let worst = 0;
  for (const r of [900, 1700, 4200, 6450]) for (const s of [0, 40, 250, 900]) {
    f.reach = r; f.start = s;
    const near = Math.fround(f.near); // as the uniform holds it
    if (Math.floor(near) !== r) fails++;
    worst = Math.max(worst, Math.abs((near - Math.floor(near)) * 4096 - s));
  }
  ok(worst < 2.1, `reach and start come apart again in the shader's precision (start off by ${worst.toFixed(2)} m at most)`);
  f.reach = 1700.4; f.start = 40; f.reach = 0; ok(f.reach === 0 && Math.abs(f.start - 40) < 0.01, 'the reach goes, the start stays');
  ok(REACH.high === 0 && REACH.min < REACH.low && REACH.low < REACH.medium, 'the full picture has no end to the view');
}

const mat = new THREE.MeshBasicMaterial();
// n boxes of side s in a row along x, `step` apart, merged into one indexed geometry
const row = (n, s, step) => {
  const P = [], I = [], b = new THREE.BoxGeometry(s, s, s), q = b.attributes.position.array, ix = b.index.array;
  for (let i = 0; i < n; i++) { for (const k of ix) I.push(k + P.length / 3); for (let v = 0; v < q.length; v += 3) P.push(q[v] + i * step, q[v + 1], q[v + 2]); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); return g;
};
{ // ---- the cull by triangle size, long meshes in cells, sites out of the graph
  ok(Math.abs(triangleSize(new THREE.BoxGeometry(10, 10, 10)) - 10) < 0.01, 'the size of a 10 m box\'s triangles is 10 m');
  const city = new THREE.Group(), A = new THREE.Group(), B = new THREE.Group(), M = new THREE.Group(); city.add(A, B, M); M.userData.moves = true;
  const rail = new THREE.Mesh(row(40, 0.2, 0.5), mat), wall = new THREE.Mesh(new THREE.BoxGeometry(20, 20, 20), mat), far = new THREE.Mesh(row(40, 0.2, 0.5), mat), boat = new THREE.Mesh(row(4, 0.2, 0.5), mat);
  const dam = new THREE.Mesh(row(400, 3, 10), mat); // 4 km
  A.add(rail, wall, dam); B.add(far); far.position.set(0, 0, 700); M.add(boat); boat.position.set(0, 0, 900);
  dam.position.set(0, 0, 50); rail.position.z = 300; wall.position.z = 300; city.updateMatrixWorld(true);
  const fc = createFarCull([A, B, M], { parent: city }), cam = new THREE.Vector3(0, 2, 0), full = dam.geometry.index.count;
  const frame = (n = 1) => { for (let i = 0; i < n; i++) { fc.update(cam); fc.graph(); } };
  frame(40);
  ok([rail, wall, far, dam].every(drawn) && dam.children.length === 0 && city.children.length === 3, '"high": every site as it was built, one draw for a long mesh');
  fc.set({ ratio: 1 / 200, detail: 900, shadow: 180 }); frame(40);
  ok(!drawn(rail) && drawn(wall), 'at 300 m a railing of 0.2 m triangles is gone, the wall beside it is not');
  ok(!drawn(dam) && dam.children.length > 10, `the 4 km mesh is drawn as ${dam.children.length} cells`);
  ok(dam.children.reduce((n, c) => n + c.geometry.drawRange.count, 0) === full && dam.children.every((c) => c.geometry.attributes.position === dam.geometry.attributes.position && c.geometry.index === dam.geometry.index),
    'the cells hold all its triangles over the same buffers');
  const near = dam.children.filter(drawn).length; ok(near > 0 && dam.children.some((c) => c.castShadow === false), `${near} of them in reach`);
  ok(!city.children.includes(B) && city.children.includes(A) && city.children.includes(M), 'a site with nothing drawn leaves the graph, one that moves stays');
  cam.set(0, 2, 680); frame(2); ok(city.children.includes(B) && drawn(far), 'and is back when the camera is');
  fc.set({ shadow: 180 }); frame(2);
  ok(dam.children.length === 0 && drawn(dam) && drawn(rail) && !rail.castShadow, 'a short shadow alone: no cells, nothing hidden, only the shadows end');
  // a mesh that writes its own vertices (the yacht's wake) comes back to a camera that stands still
  { const S = new THREE.Group(), g = row(4, 0.2, 0.5), wake = new THREE.Mesh(g, mat); g.attributes.position.setUsage(THREE.DynamicDrawUsage); S.userData.moves = true; S.add(wake); g.computeBoundingSphere(); g.boundingSphere.center.set(0, 2, 4000);
    const f2 = createFarCull([S]), c2 = new THREE.Vector3(0, 2, 0); f2.set({ ratio: 1 / 200, detail: 900 }); f2.update(c2); const away = !drawn(wake);
    g.boundingSphere.center.set(0, 2, 30); for (let i = 0; i < 31; i++) f2.update(c2); ok(away && drawn(wake), 'a wake that flows back to a standing camera is drawn again'); }
  { // creeping up on it: the timer's own checks must not eat the distance (the railing stayed away till the car was past it)
    const S = new THREE.Group(), r2 = new THREE.Mesh(rail.geometry, rail.material); S.add(r2); S.updateMatrixWorld(true);
    const f2 = createFarCull([S]), s = r2.geometry.boundingSphere ?? (r2.geometry.computeBoundingSphere(), r2.geometry.boundingSphere), c2 = s.center.clone().add(new THREE.Vector3(0, 0, 400));
    f2.set({ ratio: 1 / 200, detail: 900 }); f2.update(c2); const away = !drawn(r2);
    while (c2.z > s.center.z + 6) { c2.z -= 0.16; f2.update(c2); }
    ok(away && drawn(r2), 'a railing approached at a walk is drawn when the camera gets there'); }
  fc.set({}); frame(2);
  ok([rail, wall, far, dam].every(drawn) && dam.children.length === 0 && fc.stats().parked === 0, '"high" again: whole, all of it');
}
{ // ---- cells of an index
  const g = row(100, 1, 10).translate(5, 5, 5), C = cellRanges(g, 128), seen = new Set(); let n = 0;
  for (const c of C) { n += c.count; for (let i = c.start; i < c.start + c.count; i++) seen.add(i); }
  ok(C.length === 8 && n === g.index.count && seen.size === n, `cellRanges: ${C.length} runs that cover the index once`);
}
{ // ---- what the releaser takes and what it leaves alone
  const R = createReleaser(), up = (g) => { for (const a of [...Object.values(g.attributes), g.index]) if (a) a.onUploadCallback(); };
  const mk = (o = {}) => { const g = new THREE.BoxGeometry(1, 1, 1), c = new Float32Array(72).map((_, i) => (o.bright ? 1.5 : 1) * (i % 7) / 7); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return new THREE.Mesh(g, mat); };
  const a = mk(), hot = mk({ bright: true }), cloth = mk(), live = mk(), own = mk(), late = mk();
  cloth.geometry.attributes.position.setUsage(THREE.DynamicDrawUsage); live.userData.live = true;
  let mine = 0; own.geometry.attributes.position.onUpload(() => { mine++; });
  const want = a.geometry.attributes.normal.array.slice(), tint = a.geometry.attributes.color.array.slice(), bright = hot.geometry.attributes.color.array.slice();
  for (const m of [a, hot, cloth, live, own, late]) R.take(m);
  const N = a.geometry.attributes.normal, C = a.geometry.attributes.color, H = hot.geometry.attributes.color;
  ok(N.itemSize === 4 && N.array instanceof Int8Array && want.every((v, i) => Math.abs(N.getComponent(Math.floor(i / 3), i % 3) - v) < 0.005), 'normals in four bytes, the same directions');
  ok(C.itemSize === 4 && C.array.BYTES_PER_ELEMENT === 2 && tint.every((v, i) => Math.abs(C.getComponent(Math.floor(i / 3), i % 3) - v) < 2e-5), 'colours in four 16-bit numbers, the same tints');
  ok(H.itemSize === 4 && bright.every((v, i) => Math.abs(H[['getX', 'getY', 'getZ'][i % 3]](Math.floor(i / 3)) - v) < 1e-3), 'and tints brighter than white keep theirs');
  up(a.geometry); ok(a.geometry.attributes.position.array.length === 72, 'on the card, but not free yet: the stand-ins still read them');
  for (const m of [a, hot, cloth, live, own, late]) R.free(m);
  ok(a.geometry.attributes.position.array.length === 0 && a.geometry.index.array.length === 0 && a.geometry.attributes.position.count === 24, 'freed: the arrays are gone, the counts stay');
  ok(a.geometry.boundingSphere?.radius > 0.8, 'with its bounds known');
  ok(late.geometry.attributes.position.array.length === 72, 'not on the card yet: kept'); up(late.geometry); ok(late.geometry.attributes.position.array.length === 0, 'until it is');
  own.geometry.attributes.position.onUploadCallback();
  ok(mine === 1 && own.geometry.attributes.position.array.length === 72 && live.geometry.attributes.position.array.length === 72 && cloth.geometry.attributes.position.array.length === 72, 'left alone: a module\'s own upload callback, a live object, a cloth written every frame');
}
{ // ---- signals: the near ones only, each showing its phase
  const S = Array.from({ length: 200 }, (_, i) => ({ x: i * 40, y: 0, z: 0, ry: 0, ax: i % 2 })), scene = new THREE.Scene(); let phase = [2, 0];
  const P = createSignalProps(scene, S, (ax) => phase[ax]), [posts, , lamps] = ['signal-posts', 'signal-heads', 'signal-lamps'].map((n) => scene.getObjectByName(n)), c = new THREE.Color();
  P.update(); ok(posts.count === 200 && lamps.count === 600, 'without a camera: all of them');
  const camera = { position: new THREE.Vector3(4000, 5, 0) };
  P.setReach(500); P.update(camera);
  ok(posts.count === 27 && lamps.count === 81, `reach 500 m: ${posts.count} of 200`);
  const M = new THREE.Matrix4(); let away = 0; for (let i = 0; i < posts.count; i++) { posts.getMatrixAt(i, M); away = Math.max(away, Math.abs(M.elements[12] - 4000)); }
  ok(away <= 525, `the farthest ${away} m away`);
  const lit = (j) => [0, 1, 2].filter((k) => { lamps.getColorAt(3 * j + k, c); return c.r + c.g + c.b > 0.5; }).join(), axis = (j) => { posts.getMatrixAt(j, M); return Math.round(M.elements[12] / 40) % 2; };
  ok(Array.from({ length: 27 }, (_, j) => lit(j) === (axis(j) ? '0' : '2')).every(Boolean), 'green on one axis, red on the other');
  phase = [0, 2]; P.update(camera); ok(Array.from({ length: 27 }, (_, j) => lit(j) === (axis(j) ? '2' : '0')).every(Boolean), 'and the other way round');
  camera.position.x = 6000; P.update(camera); ok(Array.from({ length: posts.count }, (_, j) => lit(j) === (axis(j) ? '2' : '0')).every(Boolean), 'the new ones after a move show their phase too');
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
