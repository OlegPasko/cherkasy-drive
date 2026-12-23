// Memory the page does not need once the graphics card has its own copy. three keeps the source of everything it uploads:
// the hand-built sites' ~510 painted canvases (600 MB of pixels) and their vertex arrays stayed for the whole game, twice
// over with the card's copy. On a machine with 4-8 GB shared between the system, the browser and the graphics chip that
// is the difference between a smooth ride and one from the swap file, at any graphics level.
//
//   createReleaser({ scale = 1 }) -> R
//     R.take(object)    everything under a freshly built, not yet drawn site: each painted canvas goes as soon as every
//                       texture that shows it is on the card. scale < 1 (the lower graphics levels, city.js): a canvas of
//                       BIG pixels or more is first copied into one `scale` times its size, so the card holds less too –
//                       a quarter at 0.5. Its static normals and colours are packed: four bytes and four 16-bit numbers a
//                       vertex for the 24 bytes of floats, the same values for the shader (four components, because D3D
//                       has no three-component byte or short: the browser would convert them on Windows). The geometry is
//                       watched, nothing of it goes yet (cherkasy/proxies.js reads it)
//     R.free(object)    its static vertex arrays go too: now if they are on the card, else when they get there
//     R.stats() -> { canvases, scaled, gone, MB (pixels taken in), freedMB (canvases let go or scaled down), geometries, freed }
// Left alone: a texture with userData.live (painted again later: logos, the balloon's band), an object with userData.live
// (the ground: sites cut into its meshes, and it uploads a far unit's again when the camera is back), a geometry with an
// attribute whose usage is not StaticDrawUsage (cloth, rigging: it is written every frame) or with an onUpload of its own
// (kit/batch.js, cherkasy/fences.js: they let go of their arrays themselves). Whatever goes cannot be uploaded again,
// so a lost WebGL context reloads the page (render/renderer.js).
import { BufferAttribute, DataUtils, Float16BufferAttribute, StaticDrawUsage } from 'three';

const BIG = 256 * 256;
const SLOTS = ['map', 'emissiveMap', 'alphaMap', 'normalMap', 'bumpMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'lightMap', 'displacementMap'];
const isCanvas = (i) => !!i && typeof i.getContext === 'function';
const arraysOf = (g) => [...Object.values(g.attributes), g.index].filter((a) => a && !a.isInterleavedBufferAttribute);
const owned = (a) => a.usage !== StaticDrawUsage || Object.hasOwn(a, 'onUploadCallback');

// float normals / colours (three components) -> the packed ones
function pack(g) {
  const N = g.attributes.normal, C = g.attributes.color, plain = (a) => a && !a.isInterleavedBufferAttribute && a.itemSize === 3 && a.array instanceof Float32Array;
  if (plain(N)) {
    const s = N.array, d = new Int8Array(N.count * 4);
    for (let i = 0, o = 0; i < s.length; i += 3, o += 4) { d[o] = Math.round(s[i] * 127); d[o + 1] = Math.round(s[i + 1] * 127); d[o + 2] = Math.round(s[i + 2] * 127); }
    g.setAttribute('normal', new BufferAttribute(d, 4, true));
  }
  if (plain(C)) {
    const s = C.array, d = new Uint16Array(C.count * 4);
    let top = 0; for (let i = 0; i < s.length; i++) if (s[i] > top) top = s[i];
    if (top <= 1) for (let i = 0, o = 0; i < s.length; i += 3, o += 4) { d[o] = s[i] * 65535 + 0.5; d[o + 1] = s[i + 1] * 65535 + 0.5; d[o + 2] = s[i + 2] * 65535 + 0.5; d[o + 3] = 65535; }
    else for (let i = 0, o = 0; i < s.length; i += 3, o += 4) { for (let k = 0; k < 3; k++) d[o + k] = DataUtils.toHalfFloat(s[i + k]); d[o + 3] = 15360; } // brighter than white (a tint over a texture): half floats, 15360 = 1
    g.setAttribute('color', top <= 1 ? new BufferAttribute(d, 4, true) : new Float16BufferAttribute(d, 4));
  }
}

export function createReleaser({ scale = 1 } = {}) {
  const canvases = new Map(); // canvas -> { wait: textures not on the card yet, tex: every texture that shows it }
  const watched = new WeakMap(); // attribute -> { up, free }
  const n = { canvases: 0, scaled: 0, gone: 0, MB: 0, freedMB: 0, geometries: 0, freed: 0 };
  const mb = (c) => c.width * c.height * 4 / 1048576;

  function letGo(c) { // (a size change drops the pixels at once; the garbage collector would take its time)
    n.gone++; n.freedMB += mb(c);
    c.width = c.height = 1;
    canvases.delete(c);
  }
  function smaller(c) {
    const s = c.ownerDocument.createElement('canvas');
    s.width = Math.max(1, Math.round(c.width * scale)); s.height = Math.max(1, Math.round(c.height * scale));
    const x = s.getContext('2d'); if (!x) return null;
    x.imageSmoothingQuality = 'high';
    x.drawImage(c, 0, 0, s.width, s.height);
    return s;
  }
  function texture(t) {
    let c = t.image;
    if (!isCanvas(c) || t.userData.live) return;
    let q = canvases.get(c);
    if (q?.tex.has(t)) return;
    if (!q) {
      n.canvases++; n.MB += mb(c);
      canvases.set(c, (q = { wait: new Set(), tex: new Set() }));
    }
    q.tex.add(t); q.wait.add(t);
    const own = t.onUpdate;
    t.onUpdate = (x) => { own?.(x); q.wait.delete(t); if (!q.wait.size) letGo(t.image); };
  }
  function shrink(c, q) {
    if (scale >= 1 || c.width * c.height < BIG) return;
    const s = smaller(c); if (!s) return;
    for (const t of q.tex) t.image = s;
    n.scaled++; n.freedMB += mb(c) - mb(s);
    canvases.delete(c); canvases.set(s, q);
    c.width = c.height = 1;
  }

  function take(root) {
    if (root.userData.live) return;
    const had = new Set(canvases.keys());
    root.traverse((o) => {
      for (const m of [].concat(o.material ?? [])) for (const k of SLOTS) if (m?.[k]) texture(m[k]);
      const g = o.geometry; if (!g?.attributes) return;
      if (arraysOf(g).some(owned)) return; // (its own, or seen already: a geometry several meshes share)
      pack(g);
      for (const a of arraysOf(g)) {
        const w = { up: false, free: false }; watched.set(a, w);
        a.onUpload(function () { w.up = true; if (w.free) drop(this); });
      }
    });
    for (const [c, q] of [...canvases]) if (!had.has(c)) shrink(c, q); // once all of the site's textures are known: some share a canvas
  }
  function free(root) {
    root.traverse((o) => {
      const g = o.geometry; if (!g?.attributes) return;
      const A = arraysOf(g).filter((a) => watched.has(a) && !watched.get(a).free); if (!A.length) return;
      if (!g.boundingSphere) g.computeBoundingSphere(); // the culls need it, and it cannot be had later
      if (o.isInstancedMesh && !o.boundingSphere) o.computeBoundingSphere();
      n.geometries++;
      for (const a of A) { const w = watched.get(a); w.free = true; if (w.up) drop(a); }
    });
  }
  const drop = (a) => {
    n.freed++; a.array = new a.array.constructor(0);
    // three throws in the middle of the frame when an array it uploaded has changed its size; a site that writes its
    // geometry without marking it stands still instead, and says why
    Object.defineProperty(a, 'needsUpdate', { configurable: true, set() { if (!warned) { warned = true; console.error('[release] a site updates geometry whose arrays are gone: mark it DynamicDrawUsage (world/release.js)', new Error().stack); } } });
  };
  let warned = false;
  return { take, free, stats: () => ({ ...n, MB: Math.round(n.MB), freedMB: Math.round(n.freedMB) }) };
}
