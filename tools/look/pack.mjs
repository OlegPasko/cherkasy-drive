// Packs the generated texture pictures into the strips the game loads (public/assets/look/). Needs ImageMagick (`magick`).
//   node tools/look/pack.mjs [leaves] [ground] [walls] [windows] [clouds]     (no names = all)
// Sources: tools/look/raw/<name>.png (gitignored; tools/look/prompts.md lists how each was made).
//
// A strip is one picture holding the layers of an array texture one under another (kit/photo.js cuts it):
//   leaves.webp   512 px cells, two columns: colour | alpha (as grey: a picture's own alpha would lose the colour under
//                 transparent texels, which the mip chain pulls into every leaf edge). Colour is a RATIO: each channel is
//                 divided by the picture's mean, x 0.25, so `4 * texel * tint` has exactly the tint's mean and keeps the
//                 leaf-to-leaf variation, veins, twigs. The last two layers tile: foliage (a leafy surface) and bark.
//   ground.webp   1024 px tiles, flattened (their own large-scale unevenness taken out, or it would show as a grid)
//   walls.webp    512 px tiles, same treatment, as ratios too (the facade shader tints them)
//   windows.webp  256 px cells: what is behind a window pane
//   clouds.webp   a panorama of cloud light (left half) and cover (right half), extracted from a photo-like blue sky
import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url)), RAW = path.join(HERE, 'raw'), OUT = path.join(HERE, '../../public/assets/look');
mkdirSync(OUT, { recursive: true });
const want = process.argv.slice(2), on = (n) => !want.length || want.includes(n);

export const LEAF_CELLS = ['chestnut', 'linden', 'maple', 'birch', 'elm', 'oak', 'pine', 'spruce', 'willow', 'fruit', 'shrub', 'thuja', 'foliage', 'bark'];
export const GROUND_LAYERS = ['asphalt_old', 'asphalt_new', 'grass', 'meadow', 'dirt', 'sand', 'forest', 'concrete', 'pavers_grey', 'pavers_red'];
export const WALL_TILES = ['plaster', 'brick_white', 'brick_red', 'concrete', 'granite', 'metalroof', 'bitumen', 'slate'];

const toLin = new Float32Array(256).map((_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const toSrgb = (v) => { const c = v <= 0 ? 0 : v >= 1 ? 1 : v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055; return Math.round(c * 255); };

// a picture as linear RGBA floats at w x h
function read(name, w, h = w) {
  const buf = execFileSync('magick', [path.join(RAW, `${name}.png`), '-colorspace', 'sRGB', '-resize', `${w}x${h}!`, '-depth', '8', 'rgba:-'], { maxBuffer: 1 << 30 });
  const o = new Float32Array(w * h * 4);
  for (let i = 0; i < o.length; i += 4) { o[i] = toLin[buf[i]]; o[i + 1] = toLin[buf[i + 1]]; o[i + 2] = toLin[buf[i + 2]]; o[i + 3] = buf[i + 3] / 255; }
  return o;
}
function write(file, rgb, w, h, q) {
  const png = path.join(OUT, file.replace(/\.\w+$/, '.png'));
  execFileSync('magick', ['-size', `${w}x${h}`, '-depth', '8', 'rgb:-', png], { input: rgb, maxBuffer: 1 << 30 });
  execFileSync('cwebp', ['-quiet', '-q', String(q), '-m', '6', '-sharp_yuv', png, '-o', path.join(OUT, file)]);
  execFileSync('rm', [png]);
  console.log(`${file}  ${w}x${h}  ${(statSync(path.join(OUT, file)).size / 1024).toFixed(0)} KB`);
}
// colour under transparent texels: push-pull from the covered ones
function bleed(px, n) {
  if (n === 1) return;
  const m = n >> 1, small = new Float32Array(m * m * 4);
  for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let k = 0; k < 4; k++) { const i = ((y * 2 + (k >> 1)) * n + x * 2 + (k & 1)) * 4, w = px[i + 3]; r += px[i] * w; g += px[i + 1] * w; b += px[i + 2] * w; a += w; }
    const o = (y * m + x) * 4;
    if (a > 0) { small[o] = r / a; small[o + 1] = g / a; small[o + 2] = b / a; }
    small[o + 3] = Math.min(1, a);
  }
  bleed(small, m);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y * n + x) * 4, a = px[i + 3];
    if (a >= 0.99) continue;
    const o = (Math.min(m - 1, y >> 1) * m + Math.min(m - 1, x >> 1)) * 4;
    for (let c = 0; c < 3; c++) px[i + c] = px[i + c] * a + small[o + c] * (1 - a);
  }
}
function means(px) {
  let r = 0, g = 0, b = 0, w = 0;
  for (let i = 0; i < px.length; i += 4) { const a = px[i + 3]; r += px[i] * a; g += px[i + 1] * a; b += px[i + 2] * a; w += a; }
  return [r / w, g / w, b / w];
}
// take a tile's own large-scale unevenness out: divide by its wrapped blur (k: how much of it)
function flatten(px, n, k = 0.85, cells = 6) {
  const M = means(px), g = new Float64Array(cells * cells * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y * n + x) * 4, o = (Math.floor(y / n * cells) * cells + Math.floor(x / n * cells)) * 4;
    g[o] += px[i]; g[o + 1] += px[i + 1]; g[o + 2] += px[i + 2]; g[o + 3]++;
  }
  const at = (i, j, c) => { const o = (((j % cells) + cells) % cells * cells + ((i % cells) + cells) % cells) * 4; return g[o + c] / g[o + 3]; };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x / n * cells - 0.5, v = y / n * cells - 0.5, i0 = Math.floor(u), j0 = Math.floor(v), fu = u - i0, fv = v - j0, s = fu * fu * (3 - 2 * fu), t = fv * fv * (3 - 2 * fv), i = (y * n + x) * 4;
    for (let c = 0; c < 3; c++) {
      const low = (at(i0, j0, c) * (1 - s) + at(i0 + 1, j0, c) * s) * (1 - t) + (at(i0, j0 + 1, c) * (1 - s) + at(i0 + 1, j0 + 1, c) * s) * t;
      px[i + c] *= (M[c] / low) ** k;
    }
  }
  return px;
}
// the tile's edges cross-faded into its own opposite side over `band` texels, so it wraps whatever the generator left
function wrap(px, n, band) {
  const src = px.slice();
  for (let y = 0; y < n; y++) for (let x = 0; x < band; x++) {
    const t = 0.5 + 0.5 * x / band, i = (y * n + x) * 4, j = (y * n + (n - 1 - x)) * 4;
    for (let c = 0; c < 3; c++) { const a = src[i + c], b = src[j + c]; px[i + c] = a * t + b * (1 - t); px[j + c] = b * t + a * (1 - t); }
  }
  const mid = px.slice();
  for (let x = 0; x < n; x++) for (let y = 0; y < band; y++) {
    const t = 0.5 + 0.5 * y / band, i = (y * n + x) * 4, j = ((n - 1 - y) * n + x) * 4;
    for (let c = 0; c < 3; c++) { const a = mid[i + c], b = mid[j + c]; px[i + c] = a * t + b * (1 - t); px[j + c] = b * t + a * (1 - t); }
  }
  return px;
}
const ratio = (px, M, gain = 0.25) => { for (let i = 0; i < px.length; i += 4) for (let c = 0; c < 3; c++) px[i + c] = px[i + c] / M[c] * gain; return px; };

if (on('leaves')) {
  const n = 512, L = LEAF_CELLS.length, out = Buffer.alloc(n * 2 * n * L * 3);
  LEAF_CELLS.forEach((name, l) => {
    const tile = name === 'foliage' || name === 'bark', px = read(name, n);
    if (tile) { flatten(px, n, 0.8, 5); wrap(px, n, 10); }
    ratio(px, means(px));
    if (!tile) bleed(px, n);
    let cov = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4, o = ((l * n + y) * n * 2 + x) * 3, edge = !tile && (x < 2 || y < 2 || x >= n - 2 || y >= n - 2);
      out[o] = toSrgb(px[i]); out[o + 1] = toSrgb(px[i + 1]); out[o + 2] = toSrgb(px[i + 2]);
      const a = edge ? 0 : px[i + 3]; cov += a;
      out[o + n * 3] = out[o + n * 3 + 1] = out[o + n * 3 + 2] = Math.round(a * 255);
    }
    console.log(`  ${name}: cover ${(cov / n / n).toFixed(2)}`);
  });
  write('leaves.webp', out, n * 2, n * L, 78);
}
function strip(file, names, n, q, fn) {
  const out = Buffer.alloc(n * n * names.length * 3);
  names.forEach((name, l) => {
    const px = fn(read(name, n), name);
    for (let i = 0, o = l * n * n * 3; i < px.length; i += 4, o += 3) { out[o] = toSrgb(px[i]); out[o + 1] = toSrgb(px[i + 1]); out[o + 2] = toSrgb(px[i + 2]); }
  });
  write(file, out, n, n * names.length, q);
}
if (on('ground')) {
  strip('ground.webp', GROUND_LAYERS, 1024, 74, (px, name) => { flatten(px, 1024, 0.85, /pavers/.test(name) ? 4 : 6); const M = means(px); console.log(`  ${name}: mean ${M.map((v) => v.toFixed(3))}`); return wrap(px, 1024, /pavers/.test(name) ? 2 : 16); });
  strip('ground512.webp', GROUND_LAYERS, 512, 74, (px, name) => wrap(flatten(px, 512, 0.85, /pavers/.test(name) ? 4 : 6), 512, /pavers/.test(name) ? 1 : 8));
}
if (on('walls')) strip('walls.webp', WALL_TILES, 512, 78, (px, name) => { flatten(px, 512, 0.7, 4); const M = means(px); console.log(`  ${name}: mean ${M.map((v) => v.toFixed(3))}`); return wrap(px, 512, /brick|slate|metal|granite/.test(name) ? 1 : 8); });
if (on('windows') && existsSync(path.join(RAW, 'windows.png'))) {
  const n = 256, px = read('windows', n * 4), out = Buffer.alloc(n * n * 16 * 3);
  for (let l = 0; l < 16; l++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    // a cell's outer 4 % is left out: the generator's cells are not cut to the texel
    const sx = Math.min(n * 4 - 1, Math.round(((l & 3) + 0.04 + 0.92 * x / n) * n)), sy = Math.min(n * 4 - 1, Math.round(((l >> 2) + 0.04 + 0.92 * y / n) * n)), i = (sy * n * 4 + sx) * 4, o = ((l * n + y) * n + x) * 3;
    out[o] = toSrgb(px[i]); out[o + 1] = toSrgb(px[i + 1]); out[o + 2] = toSrgb(px[i + 2]);
  }
  write('windows.webp', out, n, n * 16, 76);
}
if (on('clouds')) {
  // Clouds lifted off a blue sky: a cloud is grey, so what is left of the row's blue excess (b - r) tells how much sky
  // shows through; the light is what remains. (In display values: the pictures' own curve bends a linear mix.) Three grey pictures under one another: cumulus light, cumulus cover,
  // cirrus cover. The picture spans 180 degrees (the dome shows it twice), its bottom edge is the horizon.
  const w = 2048, h = 684, out = Buffer.alloc(w * h * 3 * 3);
  const lift = (name) => {
    const px = read(name, w, h).map((v, i) => (i & 3) === 3 ? v : toSrgb(v) / 255), blue = new Float32Array(h), red = new Float32Array(h);
    for (let y = 0; y < h; y++) { // the clear sky of a row: its bluest tenth
      const v = Array.from({ length: w }, (_, x) => { const i = (y * w + x) * 4; return [px[i + 2] - px[i], px[i]]; }).sort((a, b) => b[0] - a[0]).slice(0, w / 10);
      blue[y] = v.reduce((s, q) => s + q[0], 0) / v.length; red[y] = v.reduce((s, q) => s + q[1], 0) / v.length;
    }
    const soft = (a) => a.map((_, y) => { let s = 0, n = 0; for (let k = -12; k <= 12; k++) if (y + k >= 0 && y + k < h) { s += a[y + k]; n++; } return s / n; });
    const B = soft(blue), R = soft(red), light = new Float32Array(w * h), cover = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, a = Math.min(1, Math.max(0, (1 - (px[i + 2] - px[i]) / B[y]) * 1.16 - 0.06)), k = y * w + x;
      cover[k] = a; light[k] = a > 0.06 ? Math.min(1, Math.max(0.3, (px[i] - (1 - a) * R[y]) / a)) : 0.9;
    }
    // the panorama's ends meet over 60 texels
    for (const m of [light, cover]) for (let y = 0; y < h; y++) for (let x = 0; x < 60; x++) { const t = 0.5 + x / 120, a = y * w + x, b = y * w + w - 1 - x, p = m[a], q = m[b]; m[a] = p * t + q * (1 - t); m[b] = q * t + p * (1 - t); }
    return { light, cover };
  };
  const A = lift('clouds_a'), B = lift('clouds_b');
  [A.light, A.cover, B.cover].forEach((m, l) => { for (let k = 0; k < m.length; k++) { const o = (l * w * h + k) * 3; out[o] = out[o + 1] = out[o + 2] = Math.round(m[k] * 255); } });
  write('clouds.webp', out, w, h * 3, 80);
}
