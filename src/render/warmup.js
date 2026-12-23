// The shader programs of the first frame. On a first visit (no shader cache in the browser) every program costs ~100 ms:
// half to compile it, half when it first draws, as the driver builds its pipeline only then. The first frame needed
// ~200 of them at once, so the picture stood still for 10-20 s on a fast laptop. Three things here:
//
//   unifyMaterials(root) -> { materials, families }   after the city is built, before the warm-up. three makes a program for
//     every set of features a material has (a texture or none, vertex colours or none, a glow map or none), and the
//     hand-built sites' few hundred plain materials had 29 such sets. They all get the full set, with a blank white
//     texture and white vertex colours where they have none: the same picture, a handful of programs. A patched
//     material (its own onBeforeCompile) is left alone unless its patch allows for it (userData.unify: decalBias(),
//     floodlit()). See-through, instanced-only and textured in other ways: left alone.
//   isBlank(texture) -> bool   none, or the blank one (for whoever reads a material's textures: cherkasy/proxies.js)
//   warmupDraws({ renderer, scene, camera, target, onProgress?, budget = 24 }) -> Promise<draws>   after warmupShaders
//     (renderer.js: the compiles): one tiny draw per program and vertex layout into `target`, the buffer the scene is
//     drawn into (post.composer.inputBuffer: a pipeline is built for a buffer's format), a few a frame, so the loading
//     screen goes on moving. onProgress(0 .. 1)
import * as THREE from 'three';

const BLANK = Object.assign(new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1), { name: 'blank', colorSpace: THREE.SRGBColorSpace, needsUpdate: true });
export const isBlank = (t) => !t || t === BLANK;

const OTHER = ['alphaMap', 'aoMap', 'bumpMap', 'displacementMap', 'lightMap', 'metalnessMap', 'normalMap', 'roughnessMap'];
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const plain = (m) => !!m?.isMeshStandardMaterial && !m.isMeshPhysicalMaterial && !m.transparent && !m.flatShading && !OTHER.some((k) => m[k])
  && (m.userData.unify || !(own(m, 'onBeforeCompile') || own(m, 'customProgramCacheKey')));

export function unifyMaterials(root) {
  const users = new Map(), drawn = new Map(); // a plain material -> the geometries it is drawn on; a geometry -> its materials
  root.traverse((o) => {
    if (!o.geometry) return;
    for (const m of [].concat(o.material)) {
      (drawn.get(o.geometry) ?? drawn.set(o.geometry, new Set()).get(o.geometry)).add(m);
      if (o.isMesh && plain(m)) (users.get(m) ?? users.set(m, new Set()).get(m)).add(o.geometry);
    }
  });
  // white vertex colours for the materials without any. A geometry's own colours that none of its materials reads go
  const unread = (g) => !g.attributes.color || [...drawn.get(g)].every((m) => users.has(m) && !m.vertexColors), bare = new Set(), white = [], families = new Set();
  for (const [m, G] of users) if (!m.vertexColors && [...G].every(unread)) { white.push(m); for (const g of G) bare.add(g); }
  for (const m of white) m.vertexColors = true;
  let most = 0; for (const g of bare) most = Math.max(most, g.attributes.position?.count ?? 0);
  if (most) { const data = new THREE.InterleavedBuffer(new Uint8Array(4 * most).fill(255), 4); for (const g of bare) g.setAttribute('color', new THREE.InterleavedBufferAttribute(data, 4, 0, true)); } // (one small buffer for them all; four components, as the sites' own colours are packed: world/release.js)
  // a see-through surface seen from both sides is drawn once: three draws its back and then its front, and builds the
  // material's program key anew for each, every frame
  root.traverse((o) => { for (const m of [].concat(o.material ?? [])) if (m?.transparent && m.side === THREE.DoubleSide) m.forceSinglePass = true; });
  for (const m of users.keys()) { m.map ??= BLANK; m.emissiveMap ??= BLANK; m.needsUpdate = true; families.add([m.customProgramCacheKey(), m.side, m.alphaTest > 0, m.vertexColors].join()); }
  return { materials: users.size, families: families.size, white: bare.size };
}

const LAYER = 31; // only the drawn one and the lights are on it
const layout = (g) => Object.entries(g.attributes).map(([k, a]) => k + a.itemSize + (a.data ?? a).array?.constructor.name + (a.normalized ? 'n' : '') + (a.data?.stride ?? '')).sort().join() + (g.index?.array?.constructor.name ?? '');

export async function warmupDraws({ renderer, scene, camera, target, onProgress = null, budget = 24 }) {
  const jobs = new Map(), lights = [], cam = camera.clone();
  scene.traverse((o) => {
    if (o.isLight) lights.push(o);
    if (!(o.isMesh || o.isPoints || o.isLine || o.isSprite) || !o.geometry?.attributes) return;
    for (const m of [].concat(o.material)) {
      const p = m && renderer.properties.get(m).currentProgram; if (!p) continue;
      const key = [p.id, !!o.isInstancedMesh, !!o.instanceColor, m.transparent, m.blending, m.premultipliedAlpha, m.colorWrite, m.depthWrite, layout(o.geometry)].join('|');
      if (!jobs.has(key)) jobs.set(key, o);
    }
  });
  cam.layers.set(LAYER); for (const l of lights) l.layers.enable(LAYER);
  const list = [...new Set(jobs.values())], was = renderer.getRenderTarget(), view = target.viewport.clone(), hidden = () => globalThis.document?.visibilityState === 'hidden';
  const next = () => new Promise((ok) => { requestAnimationFrame(ok); setTimeout(ok, 200); });
  try {
    let t = performance.now();
    for (let i = 0; i < list.length; i++) {
      const o = list[i], g = o.geometry, chain = [], keep = [o.frustumCulled, o.count, g.drawRange.start, g.drawRange.count];
      for (let q = o; q; q = q.parent) if (!q.visible) { q.visible = true; chain.push(q); }
      o.layers.enable(LAYER); o.frustumCulled = false; if (o.isInstancedMesh && !o.count) o.count = 1; if (!g.drawRange.count) g.setDrawRange(0, 3);
      target.viewport.set(0, 0, 4, 4); renderer.setRenderTarget(target);
      try { renderer.render(scene, cam); } finally {
        o.layers.disable(LAYER); [o.frustumCulled] = keep; if (o.isInstancedMesh) o.count = keep[1]; g.setDrawRange(keep[2], keep[3]); for (const q of chain) q.visible = false;
        renderer.setRenderTarget(was); target.viewport.copy(view);
      }
      if (performance.now() - t < budget && i < list.length - 1) continue;
      onProgress?.((i + 1) / list.length); if (!hidden()) await next(); t = performance.now();
    }
  } catch (err) { console.warn('[warmup] first draws failed', err); } finally { for (const l of lights) l.layers.disable(LAYER); }
  return list.length;
}
