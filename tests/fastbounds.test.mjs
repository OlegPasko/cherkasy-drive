// What the load's own shortcuts promise (src/kit/fastbounds.js, src/kit/mem.js, collision.js pack / absorb): the same numbers as
// the long way, to the last bit, and memory that is let go of only when nobody else reads it.  node tests/fastbounds.test.mjs
import assert from 'node:assert/strict';
import * as THREE from 'three';

const P = THREE.BufferGeometry.prototype, own = { box: P.computeBoundingBox, sphere: P.computeBoundingSphere }; // three's, before the module takes their place
const { boundsOf } = await import('../src/kit/fastbounds.js');
assert.notEqual(P.computeBoundingBox, own.box); assert.notEqual(P.computeBoundingSphere, own.sphere);

let s = 7; const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) | 0) >>> 0) / 4294967296;
const of = (g) => [...(g.boundingBox ? [...g.boundingBox.min.toArray(), ...g.boundingBox.max.toArray()] : ['no box']), ...(g.boundingSphere ? [...g.boundingSphere.center.toArray(), g.boundingSphere.radius] : ['no sphere'])];
const same = (make, what) => {
  const a = make(), b = make(), c = make(), warn = console.error; let said = 0; console.error = () => { said++; };
  own.box.call(a); own.sphere.call(a); const asThree = said; said = 0; b.computeBoundingBox(); b.computeBoundingSphere(); assert.equal(said, asThree, `${what}: as loud as three`); boundsOf(c);
  assert.deepEqual(of(b).map((v) => v + 0), of(a).map((v) => v + 0), what); assert.deepEqual(of(c).map((v) => v + 0), of(a).map((v) => v + 0), `${what}: boundsOf`); // (+ 0: a zero has no sign here)
  const d = make(); d.computeBoundingSphere(); assert.equal(d.boundingBox, a.boundingBox && null, `${what}: a sphere alone makes no box`); console.error = warn;
};
const geo = (array, size = 3, n = false) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(array, size, n)); return g; };
for (let k = 0; k < 300; k++) { const n = 1 + Math.floor(rnd() ** 3 * 4000), far = 10 ** (rnd() * 5 - 1), at = (rnd() - 0.5) * 1e4, a = Float32Array.from({ length: n * 3 }, () => at + (rnd() - 0.5) * far); same(() => geo(a.slice()), `${n} vertices`); }
same(() => geo(new Float32Array([0, -0, 1, -0, 0, 1, 2, 0, -1])), 'zeros of both signs'); same(() => geo(new Float32Array([3, 4, 5])), 'one vertex');
// everything else is three's own business
same(() => geo(new Float32Array(0)), 'no vertices'); same(() => geo(new Float32Array([1, 2, NaN, 4, 5, 6])), 'a NaN'); same(() => geo(new Float32Array([1, 2, Infinity, 4, 5, 6])), 'an infinity'); same(() => new THREE.BufferGeometry(), 'no positions at all');
same(() => geo(new Int16Array([1, 2, 3, -400, 5, 6]), 3, true), 'packed positions'); same(() => geo(new Float32Array([1, 2, 3, 40, 5, 6, 7, 80, -9, 10, 11, -120]), 4), 'four to a vertex');
same(() => { const g = geo(new Float32Array([0, 0, 0, 1, 1, 1])); g.morphAttributes.position = [new THREE.BufferAttribute(new Float32Array([5, 0, 0, 0, 9, 0]), 3)]; return g; }, 'morph targets');
same(() => { const b = new THREE.InterleavedBuffer(new Float32Array([1, 2, 3, 9, 9, 4, 5, 6, 9, 9]), 5), g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.InterleavedBufferAttribute(b, 3, 0)); return g; }, 'interleaved');
{ const g = geo(new Float32Array([0, 0, 0, 2, 0, 0])), box = (g.boundingBox = new THREE.Box3()), sphere = (g.boundingSphere = new THREE.Sphere()); boundsOf(g); assert.ok(g.boundingBox === box && g.boundingSphere === sphere && sphere.radius === 1, 'the objects a geometry already has are kept'); }

// memory: with ArrayBuffer.transfer and without it
const { free, resized } = await import('../src/kit/mem.js'), T = ArrayBuffer.prototype.transfer; assert.equal(typeof T, 'function');
delete ArrayBuffer.prototype.transfer; const old = await import('../src/kit/mem.js?old'); ArrayBuffer.prototype.transfer = T;
for (const [how, m] of [['transfer', { free, resized }], ['an older browser', old]]) for (const Type of [Float32Array, Uint8Array, Int32Array, Float64Array]) {
  const a = Type.from({ length: 100 }, (_, i) => i + 1), was = [...a];
  const up = m.resized(a, 250); assert.ok(up instanceof Type && up.length === 250, how); assert.deepEqual([...up.slice(0, 100)], was); assert.ok(up.subarray(100).every((v) => v === 0), 'the new room is empty');
  const down = m.resized(up, 40); assert.deepEqual([...down], was.slice(0, 40)); assert.equal(down.buffer.byteLength, 40 * Type.BYTES_PER_ELEMENT, 'nothing of the rest is kept');
  const whole = Type.from(was), part = whole.subarray(10, 20), more = m.resized(part, 15); assert.deepEqual([...more], [...was.slice(10, 20), 0, 0, 0, 0, 0]); assert.deepEqual([...whole], was, 'a view of a part: the others keep theirs');
  m.free(part); assert.deepEqual([...whole], was, '  and freeing a part frees nothing'); m.free(whole); if (how === 'transfer') assert.equal(whole.length + part.length, 0); m.free(whole); m.free(null); m.free(undefined); // (twice is fine)
}
{ // a merged tile lets its pieces go, and the merged one is whole
  const { mergeGeometries, dropArrays } = await import('../src/kit/batch.js'), a = geo(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])), b = geo(new Float32Array([5, 5, 5, 6, 5, 5, 5, 6, 5])); for (const g of [a, b]) g.setIndex([0, 1, 2]);
  const raw = a.attributes.position.array, m = mergeGeometries([a, b]); dropArrays(a); dropArrays(b); assert.equal(raw.length, 0); assert.equal(a.attributes.position.array.length, 0); assert.deepEqual([...m.attributes.position.array], [0, 0, 0, 1, 0, 0, 0, 1, 0, 5, 5, 5, 6, 5, 5, 5, 6, 5]); assert.deepEqual([...m.index.array], [0, 1, 2, 3, 4, 5]); assert.ok(m.boundingBox && m.boundingSphere);
}
{ // on the card, one after another: an attribute that shows the same array still has it when its own turn comes
  const { releaseArrays } = await import('../src/kit/batch.js'), both = Float32Array.from({ length: 9 }, (_, i) => i), g = geo(both); g.setAttribute('normal', new THREE.BufferAttribute(both, 3)); releaseArrays(g);
  const { position, normal } = g.attributes; position.onUploadCallback(); assert.deepEqual([position.array.length, normal.array.length, both.length], [0, 9, 9]); normal.onUploadCallback(); assert.equal(normal.array.length, 0); assert.equal(g.attributes.position.count, 3, 'the counts stay');
}
{ // a builder that grows while it is being filled, and one merged into itself
  const { Grow } = await import('../src/kit/mesh.js'), g = new Grow(Float32Array, 4), o = new Grow(Float32Array, 2); for (let i = 0; i < 1000; i++) g.push3(i, i + 0.5, -i); for (let i = 0; i < 5; i++) o.push1(i); g.append(o);
  assert.equal(g.n, 3005); assert.ok(g.a.length >= 3005); for (let i = 0; i < 1000; i++) assert.deepEqual([g.a[3 * i], g.a[3 * i + 1], g.a[3 * i + 2]], [i, i + 0.5, -i]); assert.deepEqual([...g.view().subarray(3000)], [0, 1, 2, 3, 4]);
  const few = new Grow(Float32Array, 4); few.push1(7); few.append(g); assert.equal(few.n, 3006); assert.deepEqual([...few.view().subarray(0, 4)], [7, 0, 0.5, -0]); // (more at once than twice what it holds)
  const { MB } = await import('../src/kit/mesh.js'), b = new MB(); for (let i = 0; i < 8; i++) b.box(i, 0, 0, i + 0.5, 1, 1); const one = [...b.tris.view()], v = b.v; b.merge(b); assert.deepEqual([...b.tris.view()], [...one, ...one.map((q) => q + v)]); assert.equal(b.v, 2 * v);
}

// solids packed in a worker and taken in: the world is the one that registering them one by one gives
const { createCollisionWorld } = await import('../src/world/collision.js');
const fill = (w, from, n) => {
  s = 1000 + from; for (let i = 0; i < n; i++) {
    const x = (rnd() - 0.5) * 600, z = (rnd() - 0.5) * 600, y = rnd() * 5, h = 1 + rnd() * 20, kind = ['house', 'wall', 'roof', 'tree', `own${from}`][Math.floor(rnd() * 5)];
    const t = rnd(); if (t < 0.3) w.box(x, z, 1 + rnd() * 6, 1 + rnd() * 6, y, y + h, kind); else if (t < 0.55) w.obox(x, z, 1 + rnd() * 6, 1 + rnd() * 4, rnd() * 3, y, y + h, 0, 0, kind); else if (t < 0.7) w.cyl(x, z, y, y + h, 0.3 + rnd(), 0.3 + rnd(), kind);
    else { const R = 4 + rnd() * 9, k = 3 + Math.floor(rnd() * 5), flat = []; for (let q = 0; q < k; q++) { const r = q % 2 && rnd() < 0.6 ? R * 0.4 : R; flat.push(x + Math.cos(q / k * 6.283) * r, z + Math.sin(q / k * 6.283) * r); } w.prism(flat, y, y + h, 0, 0, kind); }
  }
};
const plain = createCollisionWorld({ terrain: () => 0 }), taken = createCollisionWorld({ terrain: () => 0 }); fill(plain, 0, 50); fill(taken, 0, 50);
for (const [from, n] of [[1, 700], [2, 0], [3, 400], [4, 1]]) { fill(plain, from, n); const worker = createCollisionWorld(); fill(worker, from, n); const p = worker.pack(); taken.absorb(structuredClone(p, { transfer: Object.values(p).filter(ArrayBuffer.isView).map((a) => a.buffer) })); }
fill(plain, 9, 30); fill(taken, 9, 30); assert.equal(taken.groundHeight(1, 1), plain.groundHeight(1, 1)); // (its grid is made here: what comes after must get into it)
{ fill(plain, 5, 300); const worker = createCollisionWorld(); fill(worker, 5, 300); taken.absorb(worker.pack()); } assert.ok(plain.count > 1400); assert.equal(taken.count, plain.count);
for (let i = 0; i < plain.count; i++) assert.deepEqual([taken.kindOf(i), taken.typeOf(i), taken.bounds(i, {}), taken.isEnabled(i)], [plain.kindOf(i), plain.typeOf(i), plain.bounds(i, {}), plain.isEnabled(i)], `solid ${i}`);
s = 5; for (let k = 0; k < 4000; k++) {
  const x = (rnd() - 0.5) * 640, z = (rnd() - 0.5) * 640, y = rnd() * 24; assert.deepEqual(taken.topAt(x, z), plain.topAt(x, z)); assert.deepEqual(taken.surfaceAt(x, z), plain.surfaceAt(x, z)); assert.equal(taken.solidAt(x, y, z), plain.solidAt(x, y, z)); assert.equal(taken.groundHeight(x, z), plain.groundHeight(x, z));
}
{ const ids = []; for (let i = 0; i < plain.count; i++) if (plain.typeOf(i) === 2) ids.push(i); for (const i of ids.slice(0, 40)) { plain.disable(i); taken.disable(i); } for (let i = 0; i < plain.count; i++) assert.equal(taken.isEnabled(i), plain.isEnabled(i), 'a solid of several pieces goes as one, whoever brought it'); }
console.log('fastbounds: ok');
