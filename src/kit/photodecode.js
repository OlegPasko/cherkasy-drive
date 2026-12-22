// Reads a texture strip picture into texels (kit/photo.js; no three here, it also runs in the worker photowork.js).
//   decode({ url, kind, w, h }) -> Promise<{ data: Uint8Array RGBA, width, height }>   w, h: one cell
//     kinds: 'rgb' as it is; 'cover' colour column | alpha column -> RGBA; 'grey3' three greys one under another -> r, g, b
export async function decode({ url, kind, w, h }) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const W = bmp.width, H = bmp.height;
  const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0); bmp.close?.();
  const px = g.getImageData(0, 0, W, H).data;
  if (kind === 'cover') {
    const out = new Uint8Array(w * H * 4), s = new Uint32Array(px.buffer), d = new Uint32Array(out.buffer);
    for (let y = 0; y < H; y++) { d.set(s.subarray(y * W, y * W + w), y * w); for (let x = 0; x < w; x++) out[(y * w + x) * 4 + 3] = px[(y * W + w + x) * 4 + 1]; }
    return { data: out, width: w, height: H };
  }
  if (kind === 'grey3') {
    const n = W * h, out = new Uint8Array(n * 4);
    // (row 0 of the texture is the horizon, the picture's last row)
    for (let y = 0; y < h; y++) for (let x = 0; x < W; x++) { const o = ((h - 1 - y) * W + x) * 4, i = y * W + x; out[o] = px[i * 4 + 1]; out[o + 1] = px[(n + i) * 4 + 1]; out[o + 2] = px[(2 * n + i) * 4 + 1]; out[o + 3] = 255; }
    return { data: out, width: W, height: h };
  }
  return { data: new Uint8Array(px.buffer), width: W, height: H };
}
