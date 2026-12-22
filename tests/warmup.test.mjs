// render/warmup.js, headless: the hand-built sites' plain materials end up with one set of features (blank texture, blank
// glow map, white vertex colours), nothing that has its own look is touched, and a geometry's unread colours go.
import * as THREE from 'three';
import { unifyMaterials, isBlank } from '../src/render/warmup.js';
import { decalBias } from '../src/render/renderer.js';

let fails = 0; const ok = (c, t) => { if (c) console.log('ok   ' + t); else { fails++; console.error('FAIL ' + t); } };
const tex = () => new THREE.DataTexture(new Uint8Array(4), 1, 1), S = (o) => new THREE.MeshStandardMaterial(o), scene = new THREE.Scene();
const geo = (colour = null, n = 3) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * n), 3)); if (colour) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(3 * n).fill(colour), 3)); return g; };
const add = (g, m) => { const o = new THREE.Mesh(g, m); scene.add(o); return o; };

const REV = { state: { buffers: { depth: { getReversed: () => true } } } };
const bare = add(geo(null, 7), S()), painted = add(geo(0.5), S({ vertexColors: true })), T = tex(), signed = add(geo(), S({ map: T, emissiveMap: tex() })), unread = add(geo(0.5), S());
const glass = add(geo(), S({ transparent: true })), rough = add(geo(), S({ roughnessMap: tex() })), patched = add(geo(), Object.assign(S(), { onBeforeCompile() {} })), decal = add(geo(), decalBias(S(), REV, 2));
const both = geo(0.5), readsIt = add(both, S({ vertexColors: true })), ignoresIt = add(both, S());
const beforePainted = painted.geometry.attributes.color, r = unifyMaterials(scene);

const full = (o) => !!o.material.map && !!o.material.emissiveMap;
ok(full(bare) && isBlank(bare.material.map) && isBlank(bare.material.emissiveMap), 'a bare material gets the blank texture and glow map');
ok(bare.material.vertexColors && bare.geometry.attributes.color.getX(6) === 1 && bare.geometry.attributes.color.count >= 7, 'and white vertex colours, long enough for its geometry');
ok(painted.geometry.attributes.color === beforePainted && painted.material.vertexColors && full(painted), 'painted geometry keeps its colours');
ok(signed.material.map === T && !isBlank(signed.material.map) && !isBlank(signed.material.emissiveMap), 'a textured material keeps its textures');
ok(unread.material.vertexColors && unread.geometry.attributes.color.getX(0) === 1, 'colours that no material read are white now: the same picture');
ok(!ignoresIt.material.vertexColors && both.attributes.color.getX(0) === 0.5 && readsIt.material.vertexColors, 'a geometry whose colours another material reads keeps them, the other material goes on ignoring them');
ok(!glass.material.map && !rough.material.map && !patched.material.map, 'see-through, otherwise textured and patched materials are left alone');
ok(full(decal) && Object.hasOwn(decal.material, 'onBeforeCompile'), 'a decal joins in, patched as it is (decalBias allows for it)');
ok(r.materials === 7 && r.families <= 3, `${r.materials} materials in ${r.families} families`);
ok(isBlank(null) && !isBlank(T), 'isBlank');
console.log(fails ? `\n${fails} FAILED` : '\nall ok'); process.exit(fails ? 1 : 0);
