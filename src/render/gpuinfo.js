// What the game runs on, for analytics and for the "no graphics acceleration" warning: the graphics card's name, whether
// the browser draws in software, the screen. No DOM writes, no three.js.
//
//   gpuName(raw) -> the card's short name from a WebGL renderer string, at most 100 characters (GA4's limit):
//     'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002503) Direct3D11 vs_5_0 ps_5_0, D3D11)' -> 'NVIDIA GeForce RTX 3060'
//   isSoftware(raw) -> true for a CPU rasteriser (SwiftShader, llvmpipe, Microsoft Basic Render Driver, ...): the
//     browser's graphics acceleration is off or the driver is blocked, and no graphics level will make the game smooth
//   suggestQuality({ gpu, software, cores, mem }) -> 'min' | 'low' | 'medium' | 'high': the graphics level a first start gets
//     before any frame is measured – 'min' in software; 'low' on the small chips (Intel HD / UHD / GMA, GeForce GT,
//     Radeon HD / R2-R7, Mali, Adreno); 'medium' on the better integrated ones (Iris, Xe, a Radeon without RX / Pro),
//     Arc without an A / B number and RX Vega 3-11 (both built into processors), GeForce MX / ...M and the older gaming
//     cards (GTX up to the 1060 and 1660, RX 4xx / 5xx); else 'high'. Two cores or
//     4 GB of memory (Chrome says; 0 = unknown) take a step off. Only a head start: the game then steps the level down
//     by itself while it stays slow (ui/perfhint.js)
//   deviceInfo(gl, win = globalThis) -> { gpu, software, screen: '2560x1440' (device pixels), view: '1280x720' (the
//     window, CSS pixels), dpr (devicePixelRatio), cores, mem (GB, Chrome only; 0 when unknown) }
// The name comes from WEBGL_debug_renderer_info where the browser still has it, else from gl.RENDERER (Firefox gives a
// rounded-off family name there).
const SOFT = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|mesa offscreen|warp/i;

export function gpuName(raw) {
  let s = String(raw || '').trim();
  const rounded = /, or similar$/i.test(s); // Firefox names a card of the same family
  if (rounded) s = s.replace(/, or similar$/i, '');
  const angle = /^ANGLE \((.*)\)$/.exec(s);
  if (angle) { // ANGLE (vendor, card + driver API, backend)
    const parts = angle[1].split(',').map((p) => p.trim());
    s = parts.length >= 2 ? parts[1] : parts[0];
  }
  s = s.replace(/^ANGLE Metal Renderer:\s*/i, '')                              // Chrome on a Mac
    .replace(/\s*\(0x[0-9a-f]+\)/gi, '')                                      // the PCI device id
    .replace(/\s+(Direct3D\d*|OpenGL(?: ES)? \d)[^)]*$/i, '')                  // the driver API and shader model
    .replace(/\(R\)|\(TM\)|\(C\)/gi, '').replace(/\s+/g, ' ').trim();
  return ((s.slice(0, 88) || 'unknown') + (rounded ? ', or similar' : ''));
}

export const isSoftware = (raw) => SOFT.test(String(raw || ''));

const SMALL = [/intel(?!.*\b(arc|iris|xe)\b).*\b(u?hd|gma)\b/i, /geforce.*\bgt ?\d+m?\b/i, /radeon.*\b(hd ?\d{4}\w*|r[2-7])\b/i, /\b(mali|adreno|powervr|videocore)\b/i];
const MODEST = [/intel(?!.*\barc (pro )?[ab]\d).*\b(iris|xe|arc|graphics)\b/i, /radeon(?!.*\b(rx|pro)\b)/i, /radeon.*\brx ?([45]\d{2}[a-z]*|vega ?([3-9]|1[01]))\b/i,
  /geforce.*\b(mx ?\d+|[1-9]\d{2}mx?)\b/i, /geforce gtx ?([4-9]\d{2}|10[56]0|16[56]0)\b/i];
// Firefox has three names a maker, the last one for everything newer: a GTX 980 "or similar" may be an RTX 4090, an HD
// Graphics 400 an Iris Xe
const ROUNDED = [[/gtx 980|apple/i, 3], [/hd graphics 400|gtx 480|r9 200/i, 2]];
export function suggestQuality({ gpu = '', software = false, cores = 0, mem = 0 } = {}) {
  if (software || isSoftware(gpu)) return 'min';
  const of = (L) => L.some((re) => re.test(gpu));
  const at = (/or similar$/i.test(gpu) && ROUNDED.find(([re]) => re.test(gpu))?.[1]) || (of(SMALL) ? 1 : of(MODEST) ? 2 : 3);
  const tight = (cores > 0 && cores <= 2) || (mem > 0 && mem <= 4);
  return ['min', 'low', 'medium', 'high'][Math.max(1, at - tight)];
}

export function deviceInfo(gl, win = globalThis) {
  let raw = '';
  try {
    const ext = gl?.getExtension?.('WEBGL_debug_renderer_info');
    raw = (ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || gl?.getParameter?.(gl.RENDERER) || '';
  } catch { /* a lost context: unknown */ }
  const dpr = win.devicePixelRatio || 1, sc = win.screen || {}, nav = win.navigator || {};
  const px = (v) => Math.round((v || 0) * dpr);
  return {
    gpu: gpuName(raw), software: isSoftware(raw),
    screen: `${px(sc.width)}x${px(sc.height)}`, view: `${win.innerWidth || 0}x${win.innerHeight || 0}`,
    dpr: Math.round(dpr * 100) / 100, cores: nav.hardwareConcurrency || 0, mem: nav.deviceMemory || 0,
  };
}
