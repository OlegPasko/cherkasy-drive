// Objects that stand still keep their matrices (render/stillmatrix.js): the same world matrices as three's own, frame
// after frame, through moves, new parents and updates out of turn. Run: node tests/stillmatrix.test.mjs
import * as THREE from 'three';

let fail = 0;
const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'} ${m}`); if (!c) fail++; };

// a random tree and random changes to it; the same seed plays the same
function play(seed) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647), V = new THREE.Vector3(), T = new THREE.Matrix4().makeTranslation(0, 1, 0);
  const root = new THREE.Scene(), all = [root], out = [];
  for (let k = 0; k < 60; k++) {
    const o = new THREE.Group();
    o.position.set(rnd() * 9, rnd() * 9, rnd() * 9); o.rotation.set(rnd(), rnd(), 0); o.scale.setScalar(0.5 + rnd());
    all[Math.floor(rnd() * all.length)].add(o); all.push(o);
  }
  for (let f = 0; f < 60; f++) {
    for (let k = 0; k < 4; k++) {
      const o = all[1 + Math.floor(rnd() * 60)], what = Math.floor(rnd() * 7);
      if (what === 0) o.position.x += 1;
      else if (what === 1) o.rotation.y += 0.3;
      else if (what === 2) o.scale.x *= 1.1;
      else if (what === 3) o.getWorldPosition(V); // brings the chain above it up to date out of turn
      else if (what === 4) o.updateWorldMatrix(true, true);
      else if (what === 5) o.applyMatrix4(T);
      else { const q = all[Math.floor(rnd() * 61)]; let loop = false; for (let a = q; a; a = a.parent) loop ||= a === o; if (!loop) q.add(o); }
    }
    root.updateMatrixWorld();
    for (const o of all) out.push(...o.matrixWorld.elements);
  }
  return out;
}
const SEEDS = [7, 12345, 99, 2024, 31337], own = SEEDS.map(play);
await import('../src/render/stillmatrix.js');
let worst = 0, n = 0;
SEEDS.forEach((s, i) => play(s).forEach((v, k) => { worst = Math.max(worst, Math.abs(v - own[i][k])); n++; }));
ok(worst < 1e-9 && n === own.reduce((a, b) => a + b.length, 0), `the same ${n / 16} world matrices as three's own (largest difference ${worst})`);

{
  const root = new THREE.Scene(), a = new THREE.Group(), b = new THREE.Group(), c = new THREE.Group(); root.add(a); a.add(b, c); a.position.x = 3; b.position.y = 2;
  root.updateMatrixWorld();
  let n = 0; const m = THREE.Matrix4.prototype.compose; THREE.Matrix4.prototype.compose = function (...q) { n++; return m.apply(this, q); };
  for (let i = 0; i < 10; i++) root.updateMatrixWorld();
  ok(n === 0, 'a tree that stands still composes nothing');
  a.position.x = 4; b.getWorldPosition(new THREE.Vector3()); root.updateMatrixWorld();
  THREE.Matrix4.prototype.compose = m;
  ok(n === 1 && b.matrixWorld.elements[12] === 4 && b.matrixWorld.elements[13] === 2 && c.matrixWorld.elements[12] === 4, 'a parent that moves composes its own matrix and carries all its children, asked out of turn or not');
  b.matrixAutoUpdate = false; b.matrix.makeTranslation(0, 9, 0); b.matrixWorldNeedsUpdate = true; root.updateMatrixWorld();
  ok(b.matrixWorld.elements[13] === 9, 'a matrix by hand works with matrixAutoUpdate off');
}
console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
