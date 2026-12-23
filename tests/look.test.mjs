// The two looks (render/graphics.js), headless: the texture strips fit what the code cuts them into; the painted look
// takes nothing of the photographic one – no patched shader chunks, no pictures in a material, no cards on the trees –,
// and the opening flight's way (ui/flyin.js): it starts at the still's place, ends in the chase camera, goes round a
// building in the way and never under the ground, and does not drag on for a machine too slow for it.
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { LEAF, GROUND, WALLS } from '../src/kit/photo.js';
import { installWorldLight, createLampLight } from '../src/render/worldlight.js';
import { createFacadeMaterial } from '../src/world/facade.js';
import { createDetailMaterial } from '../src/world/materials.js';
import { createGroundMaterial } from '../src/world/cherkasy/ground.js';
import { buildWater } from '../src/world/water.js';
import { buildTrees, foliage } from '../src/world/trees.js';
import { buildTreeGeometries, buildShrubGeometries } from '../src/world/nature/treegeo.js';
import { createFlyIn } from '../src/ui/flyin.js';

let fails = 0; const ok = (c, t) => { if (c) console.log('ok   ' + t); else { fails++; console.error('FAIL ' + t); } };
// a WebP's size from its header (VP8X canvas, VP8 key frame or VP8L)
function webp(f) {
  const b = readFileSync(new URL('../public/assets/look/' + f, import.meta.url)), k = b.toString('latin1', 12, 16);
  if (k === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3), b.length];
  if (k === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff, b.length];
  const v = b.readUInt32LE(21); return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1, b.length];
}
const n = (o) => Object.keys(o).length; let sum = 0;
for (const [f, w, h] of [['leaves.webp', 1024, 512 * n(LEAF)], ['ground.webp', 1024, 1024 * n(GROUND)], ['ground512.webp', 512, 512 * n(GROUND)], ['walls.webp', 512, 512 * n(WALLS)], ['windows.webp', 256, 256 * 16], ['clouds.webp', 2048, 684 * 3], ['opening.webp', 1920, 1080]]) {
  const [W, H, bytes] = webp(f); sum += f === 'ground512.webp' ? 0 : bytes; ok(W === w && H === h, `${f}: ${W} x ${H}, ${Math.round(bytes / 1024)} KB`);
}
ok(sum < 4.6e6, `the high level downloads ${(sum / 1e6).toFixed(2)} MB of pictures`);

// --- the painted look: every module on its own stand-in
// what a material's patches make of three's shader (the chunks not unrolled: only the patches' own text is in question)
const shaderOf = (m) => { const L = THREE.ShaderLib.physical, sh = { uniforms: THREE.UniformsUtils.clone(L.uniforms), vertexShader: L.vertexShader, fragmentShader: L.fragmentShader }; m.onBeforeCompile(sh, null); return sh; };
const plainBegin = THREE.ShaderChunk.lights_fragment_begin, plainPars = THREE.ShaderChunk.lights_pars_begin, lit = Object.keys(THREE.ShaderLib.physical.uniforms).join();
const array = (depth) => new THREE.DataArrayTexture(new Uint8Array(4 * depth), 1, 1, depth);
{
  const noise = new THREE.Texture(), T = { noise, wallLayers: array(24), layerScale: Array(24).fill(3), photo: {} };
  const photo = { ...T, photo: { walls: array(n(WALLS)), windows: array(16), ground: array(n(GROUND)), leaves: array(n(LEAF)) } };
  const PICTURES = /\b(tWalls|tWindows|gPhoto|uLeaves|sampler2DArray (?!tLayers|gIds))/;
  const parts = { facade: createFacadeMaterial, detail: createDetailMaterial, ground: createGroundMaterial };
  for (const [name, make] of Object.entries(parts)) {
    const a = make(T), b = make(photo), A = shaderOf(a), B = shaderOf(b), defs = Object.keys(a.defines ?? {}).join();
    ok(!/PHOTO/.test(defs) && !Object.keys(A.uniforms).some((k) => PICTURES.test(k)) && a.customProgramCacheKey() !== b.customProgramCacheKey(), `${name}: no picture without pictures, and a program of its own`);
    ok(Object.keys(B.uniforms).some((k) => PICTURES.test(k)), `${name}: its pictures where there are some`);
  }
  const mound = new THREE.MeshStandardMaterial(), was = mound.onBeforeCompile;
  ok(foliage(mound, null) === mound && mound.onBeforeCompile === was && foliage(mound, photo.photo.leaves).onBeforeCompile !== was, 'a shrub mound stays a plain material without leaves');
  const plain = buildWater({}), fine = buildWater({ fine: true });
  ok(!('WATER_FINE' in plain.material.defines) && 'WATER_FINE' in fine.material.defines && plain.material.customProgramCacheKey() !== fine.material.customProgramCacheKey(), 'the water: fine only when asked');
  ok(plain.material.userData.u.tRipple.value !== fine.material.userData.u.tRipple.value, 'each water with its own waves');
}
{
  const P = buildTreeGeometries({ leafy: false }), L = buildTreeGeometries({ leafy: true }), all = (G) => [...Object.values(G.variants).flatMap((V) => [V.near, V.mid]), G.far.round, G.far.cone];
  const p = buildShrubGeometries({ leafy: false }), l = buildShrubGeometries({ leafy: true });
  ok([...all(P), p.near, p.far].every((g) => !g.attributes.aCard) && [...all(L), l.near, l.far].every((g) => g.attributes.aCard), 'only leafy crowns carry the pictures\' coordinates');
  // what stands without sprays over it throws its own shadow: hedge blocks and the holiday fir's tiers (its baubles hang on their tips)
  const casts = (g) => { const c = g.attributes.aCard, a = g.attributes.aLeaf; let own = 0, leaves = 0; for (let i = 0; i < c.count; i++) if (a.getX(i) > 0.5 && c.getZ(i) === LEAF.foliage) { leaves++; own += c.getY(i); } return leaves ? own / leaves : 0; };
  ok(casts(L.variants.hedge.near) === 1 && casts(L.variants.xmas.near) === 1 && casts(L.variants.xmas.mid) === 1 && casts(L.variants.linden.mid) === 0 && casts(L.variants.spruce.near) === 0, 'a hedge and a holiday fir cast by themselves, a crown through its sprays');
  const spots = [{ x: 0, z: 0, kind: 'street' }], scene = new THREE.Group(), a = buildTrees({ scene, spots }), b = buildTrees({ scene, spots, leaves: array(n(LEAF)) });
  const meshes = (t) => t.group.children.length;
  ok(meshes(b) === meshes(a) + 1, 'the depth-first pass is the leafy crowns\' alone');
}
ok(THREE.ShaderChunk.lights_fragment_begin === plainBegin && THREE.ShaderChunk.lights_pars_begin === plainPars && Object.keys(THREE.ShaderLib.physical.uniforms).join() === lit && createLampLight({ renderer: null }) === null, 'the lamps\' light: importing it changes no shader, and there is none before it is installed');
installWorldLight(); const once = THREE.ShaderChunk.lights_fragment_begin; installWorldLight();
ok(once !== plainBegin && THREE.ShaderChunk.lights_fragment_begin === once && 'tLampLight' in THREE.ShaderLib.physical.uniforms, 'installed once, however often it is asked for');

// a car at the origin heading +z, its chase camera behind it; a flat ground with or without a tower in the way
const listeners = globalThis.document; globalThis.document = { visibilityState: 'visible', body: { classList: { add() {}, remove() {}, contains: () => false } } };
globalThis.addEventListener ??= () => {}; globalThis.removeEventListener ??= () => {};
const flight = (collision) => { const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.3, 20000); camera.position.set(0, 3.2, -7); camera.lookAt(0, 1.2, 0); camera.updateMatrixWorld(); const car = { state: { p: new THREE.Vector3(0, 0.6, 0) } }; return { camera, fly: createFlyIn({ camera, car, collision }) }; };
const at = (F, s) => { F.camera.position.set(0, 3.2, -7); F.camera.lookAt(0, 1.2, 0); F.camera.fov = 62; F.fly.pose(s); return F.camera.position.clone(); };
{
  const F = flight({ inside: () => false, terrainHeight: () => 0 }), far = at(F, 0), end = at(F, 1);
  ok(Math.abs(far.length() - F.fly.START.far) < 5 && far.y > 200, `the flight starts ${Math.round(far.length())} m away, ${Math.round(far.y)} m up`);
  ok(end.distanceTo(new THREE.Vector3(0, 3.2, -7)) < 1e-6 && Math.abs(F.camera.fov - 62) < 1e-6, 'and ends exactly in the chase camera');
  let last = Infinity, down = true, low = Infinity; for (let i = 0; i <= 100; i++) { const p = at(F, i / 100), d = p.length(); if (d > last + 1e-6) down = false; last = d; low = Math.min(low, p.y); }
  ok(down && low > 0.5, 'always closer to the car, never under the ground');
}
{
  const free = flight({ inside: () => false, terrainHeight: () => 0 }); free.fly.plan(); const p = at(free, 0.6), box = (x, y, z) => Math.abs(x - p.x) < 14 && Math.abs(z - p.z) < 14 && y < p.y + 12;
  const F = flight({ inside: box, terrainHeight: () => 0 }), way = F.fly.plan(); let hit = 0; for (let i = 4; i <= 88; i++) { const q = at(F, i / 100); if (box(q.x, q.y, q.z)) hit++; }
  ok(hit === 0 && way.join() !== free.fly.way.join(), `a tower on the usual way: it takes another one (${way.join(' / ')}) and touches nothing`);
}
for (const [name, eye] of [['Cybertruck', [0.42, 1.57, -0.18]], ['Roadster', [0.4, 0.97, -0.3]]]) { // the camera left in the driver's seat (car.js 'cockpit'), beside the car's middle
  const F = flight({ inside: () => false, terrainHeight: () => 0 }), up = new THREE.Vector3(0, 0.6, 0), seat = new THREE.Vector3(...eye).add(up);
  const sit = (s) => { F.camera.position.copy(seat); F.camera.lookAt(seat.x, seat.y, seat.z + 10); F.camera.fov = 66; F.fly.pose(s); return F.camera.position.clone(); };
  const off = sit(0).distanceTo(at(flight({ inside: () => false, terrainHeight: () => 0 }), 0)), late = sit(0.8), look = F.camera.getWorldDirection(new THREE.Vector3());
  ok(off < 30 && late.z < -6 && Math.abs(late.x) < 1 && look.z > 0.8 && sit(1).distanceTo(seat) < 1e-6, `from the ${name}'s seat: the same start (${off.toFixed(1)} m apart), down behind the car, into the seat`);
}
{ // a lost graphics card's card shows even in the middle of the flight, whose class hides the rest of the page
  const rule = readFileSync(new URL('../index.html', import.meta.url), 'utf8').match(/body\.flying >[^{]*/)[0];
  const photoCss = readFileSync(new URL('../src/ui/photomode.css', import.meta.url), 'utf8').match(/body\.photo-mode >[^{]*/)[0].split(',\n');
  ok(rule.includes(':not(.sw-lost)') && photoCss.length === 2 && photoCss.every((r) => r.includes(':not(.sw-lost)')), 'the flight and the photo mode hide the HUD, not the lost-card message');
}
{ // a map opened by a key during the load holds the clock: no flight then
  const F = flight({ inside: () => false }); await F.fly.start({ skip: true }); ok(!F.fly.active, 'a flight that is skipped never holds the car');
}
{ // the headlights' quad keeps its front to the map's camera whichever way a car looks: turned over it is culled
  const src = readFileSync(new URL('../src/render/worldlight.js', import.meta.url), 'utf8'), [, a, b] = /vOff = f \* vQ\.y \+ vec2\( (-? ?f\.[xy]), (-? ?f\.[xy]) \) \* vQ\.x/.exec(src);
  const side = (t, fx, fz) => (t.includes('-') ? -1 : 1) * (t.includes('x') ? fx : fz);
  ok([0, 1, 2, 3, 4, 5].every((k) => { const x = Math.cos(k), z = Math.sin(k); return side(a, x, z) * z - side(b, x, z) * x > 0.9; }), 'the headlights face the map');
}
{ // 3 frames a second: a flight takes 0.05 s a frame at most, so by its own clock it would last 36 s
  const F = flight({ inside: () => false, terrainHeight: () => 0 }), real = performance.now.bind(performance), raf = globalThis.requestAnimationFrame; let clock = 0;
  performance.now = () => clock; globalThis.requestAnimationFrame = (f) => setTimeout(f, 0);
  const landed = F.fly.start(); await new Promise((r) => setTimeout(r, 600)); let s0 = clock;
  while (F.fly.active && clock < 60e3) { clock += 333; F.camera.position.set(0, 3.2, -7); F.camera.lookAt(0, 1.2, 0); F.camera.fov = 62; F.fly.update(0.1); }
  await landed; ok(!F.fly.active && clock - s0 < 14e3, `at 3 frames a second the flight is over in ${((clock - s0) / 1000).toFixed(1)} s`);
  performance.now = real; globalThis.requestAnimationFrame = raf;
}
globalThis.document = listeners;
console.log(fails ? `\n${fails} FAILED` : '\nall ok'); process.exit(fails ? 1 : 0);
