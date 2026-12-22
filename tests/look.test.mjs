// The look, headless: the texture strips fit what the code cuts them into, and the opening flight's way (ui/flyin.js):
// it starts at the still's place, ends in the chase camera, goes round a building in the way and never under the ground.
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { LEAF, GROUND, WALLS, blankLeaves } from '../src/kit/photo.js';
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
{ const t = blankLeaves(), d = t.image.data; ok(t.image.depth === n(LEAF) && d[LEAF.oak * 4 + 3] === 0 && d[LEAF.bark * 4 + 3] === 255, 'the stand-in leaves: no sprays, plain bark'); }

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
globalThis.document = listeners;
console.log(fails ? `\n${fails} FAILED` : '\nall ok'); process.exit(fails ? 1 : 0);
