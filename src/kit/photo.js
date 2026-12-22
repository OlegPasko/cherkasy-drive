// The photographic textures: picture strips in public/assets/look/ (made by tools/look/pack.mjs), decoded in a worker
// each and turned into array textures. Everything they feed has a procedural stand-in, so a strip that does not load
// (or ?nolook) leaves the game as it was.
//
//   loadPhotoTextures({ renderer?, small = false, base? }) -> Promise<{ leaves, ground, walls, windows, clouds }>
//     each a texture or null; it never rejects. small: the 512 px ground (weak graphics cards)
//     leaves   DataArrayTexture 512², RGBA: layers LEAF (twelve sprays, then the tiling foliage and bark), colour as a
//              ratio: 4 x texel x tint has the tint's mean; alpha = cover
//     ground   DataArrayTexture 1024² (512²): layers GROUND, sRGB albedo
//     walls    DataArrayTexture 512²: layers WALLS, sRGB albedo
//     windows  DataArrayTexture 256², 16 layers: what is behind a pane by day
//     clouds   DataTexture 2048 x 684, linear: r cumulus light, g cumulus cover, b cirrus cover; u spans 180 degrees of
//              azimuth, v = 0 the horizon .. 1 = 60 degrees up
//   dressWalls(T, walls, WALL_LAYERS) -> T   the facade's wall layers rebuilt from `walls` in place (kit/textures.js bundle)
//   blankLeaves() -> the stand-in for `leaves`: no sprays, plain surfaces
import * as THREE from 'three';
import { decode } from './photodecode.js';

export const LEAF = Object.freeze({ chestnut: 0, linden: 1, maple: 2, birch: 3, elm: 4, oak: 5, pine: 6, spruce: 7, willow: 8, fruit: 9, shrub: 10, thuja: 11, foliage: 12, bark: 13 });
export const GROUND = Object.freeze({ asphaltOld: 0, asphaltNew: 1, grass: 2, meadow: 3, dirt: 4, sand: 5, forest: 6, concrete: 7, paversGrey: 8, paversRed: 9 });
export const WALLS = Object.freeze({ plaster: 0, brickWhite: 1, brickRed: 2, concrete: 3, granite: 4, metal: 5, bitumen: 6, slate: 7 });

let ids = 0;
function inWorker(q) {
  if (typeof Worker === 'undefined') return Promise.reject(new Error('no workers'));
  return new Promise((ok, no) => {
    const w = new Worker(new URL('./photowork.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }) => { w.terminate(); data.error ? no(new Error(data.error)) : ok(data); };
    w.onerror = (e) => { w.terminate(); no(new Error(e.message || 'worker')); };
    w.postMessage({ id: ids++, ...q });
  });
}
const get = (q) => inWorker(q).catch(() => decode(q)).catch((e) => { console.warn('[look]', e.message); return null; });

function dress(tex, { srgb = true, aniso = 8, wrap = THREE.RepeatWrapping } = {}) {
  return Object.assign(tex, {
    format: THREE.RGBAFormat, wrapS: wrap, wrapT: wrap, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter,
    generateMipmaps: true, anisotropy: aniso, colorSpace: srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace, needsUpdate: true,
  });
}

export async function loadPhotoTextures({ renderer = null, small = false, base = `${import.meta.env?.BASE_URL ?? '/'}assets/look/` } = {}) {
  const top = renderer?.capabilities?.getMaxAnisotropy?.() ?? 8, abs = (f) => new URL(base + f, globalThis.location?.href).href;
  const array = async (file, kind, n, opts) => { const r = await get({ url: abs(file), kind, w: n, h: n }); return r && dress(new THREE.DataArrayTexture(r.data, n, n, Math.round(r.height / n)), opts); };
  const [leaves, ground, walls, windows, clouds] = await Promise.all([
    array('leaves.webp', 'cover', 512, { aniso: Math.min(4, top) }),
    array(small ? 'ground512.webp' : 'ground.webp', 'rgb', small ? 512 : 1024, { aniso: Math.min(small ? 4 : 8, top) }),
    array('walls.webp', 'rgb', 512, { aniso: Math.min(8, top) }),
    array('windows.webp', 'rgb', 256, { aniso: Math.min(4, top), wrap: THREE.ClampToEdgeWrapping }),
    get({ url: abs('clouds.webp'), kind: 'grey3', w: 2048, h: 684 }).then((r) => {
      if (!r) return null;
      const t = dress(new THREE.DataTexture(r.data, r.width, r.height), { srgb: false, aniso: 1 });
      t.wrapT = THREE.ClampToEdgeWrapping; return t;
    }),
  ]);
  return { leaves, ground, walls, windows, clouds };
}

// The facade shader's wall layers (kit/textures.js WALL_LAYERS) from photographs: T.wallLayers and T.layerScale are
// replaced by a 512² array whose layers keep the mean colour of the painted ones (every building's tint was chosen
// against those) and take their grain, joints and wear from the pictures. Layers with no picture are kept, enlarged.
const WALL_FROM = { // painted layer -> [picture, metres a tile covers, how much of the picture's own hue variation stays]
  STUCCO: ['plaster', 3.4], WHITE: ['brickWhite', 2.0], BUFF: ['brickWhite', 2.0], RED2: ['brickRed', 2.0], CONCRETE: ['concrete', 3.2], GRANITE: ['granite', 1.8],
  ROOF: ['metal', 2.6], ROOF_MEMBRANE: ['bitumen', 5], ROOF_GRAVEL: ['concrete', 2.2],
};
export function dressWalls(T, walls, names) {
  if (!walls?.image?.data || !T?.wallLayers) return T;
  const n = 512, N = n * n, old = T.wallLayers.image, on = old.width, out = new Uint8Array(N * 4 * names.length), scale = Float32Array.from(T.layerScale), src = walls.image.data;
  const lin = new Float32Array(256).map((_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const enc = new Uint8Array(4096).map((_, i) => { const v = i / 4095; return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); });
  const mean = (d, o, cnt) => { const m = [0, 0, 0]; for (let i = 0; i < cnt; i += 7) for (let c = 0; c < 3; c++) m[c] += lin[d[o + i * 4 + c]]; return m.map((v) => v / Math.ceil(cnt / 7)); };
  names.forEach((name, l) => {
    const from = WALL_FROM[name], o = l * N * 4;
    if (!from) { // the painted layer, enlarged
      const s = new Uint32Array(old.data.buffer, old.data.byteOffset + l * on * on * 4, on * on), d = new Uint32Array(out.buffer, o, N);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) d[y * n + x] = s[(y * on / n | 0) * on + (x * on / n | 0)];
      return;
    }
    const p = WALLS[from[0]] * N * 4, was = mean(old.data, l * on * on * 4, on * on), is = mean(src, p, N), lut = [0, 1, 2].map((c) => { const k = was[c] / is[c]; return new Uint8Array(256).map((_, i) => enc[Math.min(4095, Math.round(lin[i] * k * 4095))]); });
    for (let i = 0; i < N * 4; i += 4) { out[o + i] = lut[0][src[p + i]]; out[o + i + 1] = lut[1][src[p + i + 1]]; out[o + i + 2] = lut[2][src[p + i + 2]]; out[o + i + 3] = 235; }
    scale[l] = from[1];
  });
  const tex = dress(new THREE.DataArrayTexture(out, n, n, names.length), { aniso: T.wallLayers.anisotropy });
  T.wallLayers.dispose(); T.wallLayers = tex; T.layerScale = scale;
  return T;
}

export function blankLeaves() {
  const n = Object.keys(LEAF).length, d = new Uint8Array(n * 4);
  for (let l = 0; l < n; l++) d.set([137, 137, 137, l >= LEAF.foliage ? 255 : 0], l * 4); // 137 = 0.25 in linear light
  const t = new THREE.DataArrayTexture(d, 1, 1, n);
  t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true;
  return t;
}
