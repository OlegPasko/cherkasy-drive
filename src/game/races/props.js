// What a street race puts on the road for its time (src/game/races.js): the start gantry with its lights and the chequered
// line, an inflatable arch over every checkpoint, the barriers across the side streets (tyre walls with arrows straight on
// at a turn, plastic blocks, fences with banners, cars and buses parked across), the chicanes on the long straights (tyre walls
// from either kerb by turns, a flag at the end the car goes round, a sign before them), arrow boards round the outside of the
// sharp turns, 150 / 100 / 50 m boards before them, flags and people cheering at the start, and the driving line on the
// asphalt: green where there is speed to spare, yellow, then red where the car comes too fast for what is ahead. In a flight the line goes
// on through the air and the checkpoints are rings that hang from balloons. A lap in the city's traffic (track.live) has the arches, the boards, the flags and the people, and not a
// fence: no leg of an arch stands on a carriageway there.
//   createRaceProps({ scene, world, renderer, camera? }) -> props      camera: the light in a checkpoint fades where it flies through
//     props.build(track, { car, laps, name })   puts it all up (the checkpoints step a few metres along the road where a leg
//       of their arch would stand in a tree or a pole: track.gates is corrected); props.clear() takes it down
//     props.grid -> { x, y, z, yaw }   where the car starts; props.spot(s) -> { x, y, z, yaw, fly }   on the road (or, fly, in the air), s m along;
//     props.height(s)   how high the way lies there
//     props.setGate(i, flash?)   the checkpoint the arch of light stands in (track.gates.length: the finish), null: none
//     props.setLights(n | 'go' | null)   the start lights: n red ones, all green, off
//     props.update(dt, { s, v })   per frame while the race is on: the line ahead of the car at s (m), going v (m/s)
//     props.hit(q) -> { n, keep, severity }   world.ram's question (world.barriers): fences, blocks and boards go flying; a tyre
//       wall is a solid of the collision world, the vehicles belong to the traffic (sim.setBlockers)
//     props.root, props.stats() -> { vertices, items, vehicles, people }
// Two merged meshes (plain colours, printed things from one canvas atlas) in the materials every other plain thing in the
// city has, so a race needs no shader of its own but the line's.
import * as THREE from 'three';
import { decalBias } from '../../render/renderer.js';
import { unifyMaterials } from '../../render/warmup.js';
import { nightK } from '../../render/daylight.js';
import { cue } from '../../audio/cue.js';
import { at, speeds, CARS_P, gapTo, flown, ringAt } from './line.js';
import { gateSpot, START_BACK, RING, ASIDE } from './run.js';

const lin = (hex) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((c) => (c / 255) ** 2.2);
const C = { yellow: lin(0xffc21a), black: lin(0x17191e), steel: lin(0x9aa1a8), dark: lin(0x33373d), red: lin(0xd8281e), white: lin(0xf0f0ec), tyre: [1, 1, 1], concrete: lin(0xa9a8a2), blue: lin(0x1f66d0) };
const LINE_STEP = 2.5, LINE_HALF = 1.05, AHEAD = 170; // m: the driving line's pieces, half its width, how far ahead it shows
const ROW = 2.4; // m: a fence panel
const hash = (x, z, k = 0) => { const s = Math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453; return s - Math.floor(s); };

// ------------------------------------------------------------------------------------------------ the printed things
// cells of the atlas [x, y, w, h] in px
const AW = 2048, AH = 1024;
const CELL = { start: [0, 0, 1600, 184], white: [1620, 20, 24, 24], chev: [1696, 0, 256, 256], tyres: [1960, 0, 80, 256], name: [0, 192, 1200, 120], check: [0, 320, 760, 120], digits: [768, 320, 800, 120],
  ban0: [0, 448, 640, 256], ban1: [648, 448, 640, 256], ban2: [1296, 448, 640, 256], closed: [0, 712, 640, 256], flag0: [648, 712, 128, 304], flag1: [784, 712, 128, 304], sheet: [920, 712, 320, 256],
  snake1: [1256, 712, 300, 300], snake0: [1564, 712, 300, 300], fly: [1872, 712, 170, 170] };
const FONT = '"Arial Black", "Avenir Next Heavy", "Helvetica Neue", Arial, sans-serif';
function paintAtlas(cv) {
  const g = cv.getContext('2d'); g.clearRect(0, 0, AW, AH);
  const rect = ([x, y, w, h], c) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
  const say = (t, x, y, maxW, px, fill) => { g.font = `900 ${px}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = fill; const k = Math.min(1, maxW / g.measureText(t).width); g.save(); g.translate(x, y + px * 0.04); g.scale(k, 1); g.fillText(t, 0, 0); g.restore(); };
  const checks = (x, y, w, h, q, a = '#f4f4f0', b = '#16181d') => { for (let i = 0; i * q < w; i++) for (let j = 0; j * q < h; j++) { g.fillStyle = (i + j) % 2 ? a : b; g.fillRect(x + i * q, y + j * q, Math.min(q, w - i * q), Math.min(q, h - j * q)); } };
  const stripes = (x, y, w, h, q, a, b) => { g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.fillStyle = a; g.fillRect(x, y, w, h); g.fillStyle = b; for (let i = -h; i < w + h; i += 2 * q) { g.beginPath(); g.moveTo(x + i, y + h); g.lineTo(x + i + q, y + h); g.lineTo(x + i + q + h, y); g.lineTo(x + i + h, y); g.fill(); } g.restore(); };
  rect(CELL.white.map((v, i) => (i < 2 ? v - 8 : v + 16)), '#fff');
  { const [x, y, w, h] = CELL.start; rect(CELL.start, '#16181d'); checks(x, y, 276, h, 46); checks(x + w - 276, y, 276, h, 46); say('СТАРТ · ФІНІШ', x + w / 2, y + h / 2, w - 640, 132, '#ffc21a'); }
  { const [x, y, w, h] = CELL.check; rect(CELL.check, '#ffc21a'); say('ЧЕКПОЙНТ', x + w / 2, y + h / 2, w - 40, 104, '#16181d'); }
  { const [x, y, w, h] = CELL.digits; rect(CELL.digits, '#ffc21a'); for (let i = 0; i < 10; i++) say(String(i), x + 80 * i + 40, y + h / 2, 74, 104, '#16181d'); }
  { // the arrow board: white chevrons on red, pointing right
    const [x, y, , h] = CELL.chev; rect(CELL.chev, '#d8281e'); g.fillStyle = '#fbfbf8';
    for (const o of [0, 1]) { const a = x + 14 + o * 116, q = 52; g.beginPath(); g.moveTo(a, y + 14); g.lineTo(a + q, y + 14); g.lineTo(a + q + 60, y + h / 2); g.lineTo(a + q, y + h - 14); g.lineTo(a, y + h - 14); g.lineTo(a + 60, y + h / 2); g.closePath(); g.fill(); }
  }
  { // four tyres on top of each other
    const [x, y, w, h] = CELL.tyres; for (let i = 0; i < 4; i++) { const t = y + i * h / 4, gr = g.createLinearGradient(0, t, 0, t + h / 4); gr.addColorStop(0, '#0c0d0f'); gr.addColorStop(0.2, '#4b4d52'); gr.addColorStop(0.5, '#5d6066'); gr.addColorStop(0.82, '#3a3c40'); gr.addColorStop(1, '#0a0b0c'); g.fillStyle = gr; g.fillRect(x, t, w, h / 4); g.fillStyle = 'rgba(10,11,12,.55)'; for (let k = 0; k < 8; k++) g.fillRect(x + k * w / 8 + 3, t + h / 16, 3, h / 8); }
  }
  const banner = (cell, bg, big, small, fill, fill2 = fill) => { const [x, y, w, h] = cell; rect(cell, bg); checks(x, y, w, 32, 16); checks(x, y + h - 32, w, 32, 16); say(big, x + w / 2, y + h * (small ? 0.42 : 0.5), w - 48, 104, fill); if (small) say(small, x + w / 2, y + h * 0.72, w - 90, 44, fill2); };
  banner(CELL.ban0, '#ffc21a', 'ГОНКИ МІСТОМ', 'ЧЕРКАСИ · 10 ТРАС', '#16181d');
  banner(CELL.ban1, '#16181d', 'CHERKASY DRIVE', 'DRIVER.CK.UA', '#ffc21a', '#f4f4f0');
  banner(CELL.ban2, '#1b57b8', 'ЧЕРКАСИ', 'МІСТО НАД ДНІПРОМ', '#ffffff', '#ffd84a');
  { const [x, y, w, h] = CELL.closed; stripes(x, y, w, h, 34, '#f4f4f0', '#d8281e'); g.fillStyle = '#f4f4f0'; g.fillRect(x, y + 46, w, h - 92); say('ДОРОГУ ПЕРЕКРИТО', x + w / 2, y + h * 0.42, w - 40, 78, '#16181d'); say('ІДЕ ГОНКА', x + w / 2, y + h * 0.66, w - 60, 56, '#d8281e'); }
  for (const [k, a, b] of [['flag0', '#ffc21a', '#16181d'], ['flag1', '#d8281e', '#f4f4f0']]) { // a feather flag: its edge curves over the pole's top
    const [x, y, w, h] = CELL[k]; g.save(); g.beginPath(); g.moveTo(x + 4, y + h); g.lineTo(x + 4, y + 60); g.quadraticCurveTo(x + 8, y + 2, x + w * 0.6, y + 2); g.quadraticCurveTo(x + w - 4, y + 10, x + w - 6, y + 80); g.lineTo(x + w - 16, y + h - 30); g.closePath(); g.clip(); g.fillStyle = a; g.fillRect(x, y, w, h); checks(x, y + h - 96, w, 96, 24); g.translate(x + w / 2 - 2, y + h * 0.4); g.rotate(-Math.PI / 2); say('ГОНКИ', 0, 0, 190, 62, b); g.restore();
  }
  { const [x, y, w, h] = CELL.sheet; checks(x, y, w, h, 32); }
  for (const [k, e] of [['snake1', 1], ['snake0', -1]]) { // a chicane ahead: an arrow that winds, to the right first / to the left first
    const [x, y, w] = CELL[k]; rect(CELL[k], '#ffc21a'); g.save(); g.translate(x + w / 2, y + w / 2); g.scale(e, 1); g.strokeStyle = g.fillStyle = '#16181d'; g.lineWidth = 9; g.strokeRect(-w / 2 + 11, -w / 2 + 11, w - 22, w - 22);
    g.lineWidth = 30; g.lineJoin = g.lineCap = 'round'; g.beginPath(); for (let i = 0; i <= 40; i++) g.lineTo(56 * Math.sin(i / 40 * 2 * Math.PI), 104 - 150 * i / 40); g.lineTo(0, -62); g.stroke(); g.beginPath(); g.moveTo(0, -122); g.lineTo(44, -58); g.lineTo(-44, -58); g.fill(); g.restore();
  }
}
function paintFly(g) { // the end of the road: an arrow that leaves the ground
  const [x, y, w] = CELL.fly; g.fillStyle = '#1b57b8'; g.fillRect(x, y, w, w); g.save(); g.translate(x, y); g.strokeStyle = g.fillStyle = '#fff'; g.lineWidth = 6; g.strokeRect(9, 9, w - 18, w - 18);
  g.fillRect(28, 132, 114, 9); g.lineWidth = 17; g.lineCap = 'round'; g.beginPath(); g.moveTo(34, 112); g.quadraticCurveTo(86, 110, 108, 66); g.stroke(); g.beginPath(); g.moveTo(126, 28); g.lineTo(130, 80); g.lineTo(84, 58); g.fill(); g.restore();
}
function paintName(cv, name) { const g = cv.getContext('2d'), [x, y, w, h] = CELL.name; g.fillStyle = '#ffc21a'; g.fillRect(x, y, w, h); g.font = `900 84px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#16181d'; const k = Math.min(1, (w - 60) / g.measureText(name).width); g.save(); g.translate(x + w / 2, y + h / 2 + 4); g.scale(k, 1); g.fillText(name, 0, 0); g.restore(); }

// ------------------------------------------------------------------------------------------------ geometry
// A growing mesh in world space. dir (dx, dz): the way the viewer looks; his right on this map is (-dz, dx)
export class Shape {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; }
  get verts() { return this.p.length / 3; }
  vert(x, y, z, nx, ny, nz, u, v, c) { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.u.push(u, v); this.c.push(c[0], c[1], c[2]); return this.p.length / 3 - 1; }
  face(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  // an upright rectangle: its middle at the bottom (x, y, z), seen by somebody who looks along (dx, dz)
  board(x, y, z, dx, dz, w, h, cell, { c = C.white, flip = false, both = false } = {}) {
    const rx = -dz, rz = dx, [u0, v0, u1, v1] = uvOf(cell, flip), hw = w / 2, q = [[-hw, 0, u0, v0], [hw, 0, u1, v0], [hw, h, u1, v1], [-hw, h, u0, v1]];
    const V = q.map(([a, b, u, v]) => this.vert(x + rx * a, y + b, z + rz * a, -dx, 0, -dz, u, v, c)); this.face(...V);
    if (both) this.board(x + dx * 0.02, y, z + dz * 0.02, -dx, -dz, w, h, cell, { c, flip });
  }
  // a box standing on (x, y, z): u is the unit vector along its length, half sizes hu (along), hv (across), height h; top narrower by k
  box(x, y, z, ux, uz, hu, hv, h, c, k = 1) {
    const vx = -uz, vz = ux, uv = whiteUv(), P = (a, b, t) => { const s = t ? k : 1; return [x + ux * a * hu + vx * b * hv * s, y + (t ? h : 0), z + uz * a * hu + vz * b * hv * s]; };
    const side = (q, nx, ny, nz) => { const V = q.map((e) => this.vert(...P(...e), nx, ny, nz, uv[0], uv[1], c)); this.face(...V); };
    side([[-1, 1, 0], [1, 1, 0], [1, 1, 1], [-1, 1, 1]], vx, 0, vz); side([[1, -1, 0], [-1, -1, 0], [-1, -1, 1], [1, -1, 1]], -vx, 0, -vz);
    side([[1, 1, 0], [1, -1, 0], [1, -1, 1], [1, 1, 1]], ux, 0, uz); side([[-1, -1, 0], [-1, 1, 0], [-1, 1, 1], [-1, -1, 1]], -ux, 0, -uz);
    side([[-1, 1, 1], [1, 1, 1], [1, -1, 1], [-1, -1, 1]], 0, 1, 0);
  }
  // an air-filled tube along points [[a, y]] in the upright plane through (x, z) whose level axis is (rx, rz); colour(k) per piece
  tube(x, z, rx, rz, pts, r, colour, sides = 10) {
    const uv = whiteUv(), bx = -rz, bz = rx;
    for (let k = 0; k + 1 < pts.length; k++) {
      const ring = [k, k + 1].map((i) => {
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ta = (b[0] - a[0]) / l, ty = (b[1] - a[1]) / l, [pa, py] = pts[i]; // the tangent; across it (-ty, ta)
        return Array.from({ length: sides }, (_, q) => { const f = q / sides * 2 * Math.PI, m = Math.cos(f), o = Math.sin(f), na = -ty * m, ny = ta * m; return this.vert(x + rx * (pa + na * r) + bx * o * r, py + ny * r, z + rz * (pa + na * r) + bz * o * r, rx * na + bx * o, ny, rz * na + bz * o, uv[0], uv[1], colour(k)); });
      });
      for (let q = 0; q < sides; q++) { const w = (q + 1) % sides; this.face(ring[0][q], ring[0][w], ring[1][w], ring[1][q]); }
    }
  }
  ball(x, y, z, r, c, m = 10, n = 7) { // a balloon: a little longer than wide, its knot below
    const uv = whiteUv(), V = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i < m; i++) { const a = j / n * Math.PI, f = i / m * 2 * Math.PI, q = Math.sin(a), nx = q * Math.cos(f), nz = q * Math.sin(f), ny = Math.cos(a); V.push(this.vert(x + nx * r, y + ny * r * (ny < 0 ? 1.3 : 1.1), z + nz * r, nx, ny, nz, uv[0], uv[1], c)); }
    for (let j = 0; j < n; j++) for (let i = 0; i < m; i++) { const w = (i + 1) % m; this.face(V[j * m + i], V[j * m + w], V[(j + 1) * m + w], V[(j + 1) * m + i]); }
  }
  stack(x, y, z, r, h, c, sides = 9) { // tyres
    const [u0, v0, u1, v1] = uvOf('tyres'), V = [];
    for (let q = 0; q <= sides; q++) { const f = q / sides * 2 * Math.PI, m = Math.cos(f), o = Math.sin(f), u = u0 + (u1 - u0) * (q % 2); V.push(this.vert(x + m * r, y, z + o * r, m, 0, o, u, v0, c), this.vert(x + m * r, y + h, z + o * r, m, 0, o, u, v1, c)); }
    for (let q = 0; q < sides; q++) this.face(V[2 * q], V[2 * q + 1], V[2 * q + 3], V[2 * q + 2]);
    const uv = [(u0 + u1) / 2, v0 + (v1 - v0) * 0.03], top = this.vert(x, y + h - 0.12, z, 0, 1, 0, ...uv, c), R = []; for (let q = 0; q < sides; q++) { const f = q / sides * 2 * Math.PI; R.push(this.vert(x + Math.cos(f) * r, y + h, z + Math.sin(f) * r, 0, 1, 0, ...uv, c)); }
    for (let q = 0; q < sides; q++) this.i.push(top, R[(q + 1) % sides], R[q]);
  }
  build() {
    const g = new THREE.BufferGeometry(), u8 = new Uint8Array(this.c.length / 3 * 4), n8 = new Int8Array(this.n.length / 3 * 4);
    for (let k = 0; k < this.c.length / 3; k++) { for (let q = 0; q < 3; q++) { u8[4 * k + q] = Math.round(255 * Math.min(1, this.c[3 * k + q])); n8[4 * k + q] = Math.round(127 * this.n[3 * k + q]); } u8[4 * k + 3] = 255; }
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(n8, 4, true)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('color', new THREE.BufferAttribute(u8, 4, true));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(this.i), 1)); g.computeBoundingSphere();
    return g;
  }
}
const uvOf = (cell, flip = false) => { const [x, y, w, h] = Array.isArray(cell) ? cell : CELL[cell], e = 1, a = (x + e) / AW, b = (x + w - e) / AW; return [flip ? b : a, 1 - (y + h - e) / AH, flip ? a : b, 1 - (y + e) / AH]; };
const whiteUv = () => { const [x, y, w, h] = CELL.white; return [(x + w / 2) / AW, 1 - (y + h / 2) / AH]; };

// ------------------------------------------------------------------------------------------------ the driving line's shader
const LINE_VERT = /* glsl */`
attribute vec3 info; // s along the circuit, the speed the road allows there, the side (-1 .. 1)
uniform float uS, uLen;
varying float vAhead, vMax, vSide;
#include <fog_pars_vertex>
void main() {
  vAhead = mod( info.x - uS + uLen, uLen ); vMax = info.y; vSide = info.z;
  vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );
  gl_Position = projectionMatrix * mvPosition;
  #ifdef USE_REVERSED_DEPTH_BUFFER
    gl_Position.z *= 1.0 + 1.6e-4;
  #endif
  #include <fog_vertex>
}`;
const LINE_FRAG = /* glsl */`
uniform float uV, uGain, uShow;
varying float vAhead, vMax, vSide;
#include <fog_pars_fragment>
void main() {
  if ( vAhead > ${AHEAD.toFixed(1)} || vAhead < 5.0 ) discard;
  float q = fract( ( vAhead + abs( vSide ) * 1.5 ) / 4.6 ), w = fwidth( vAhead ) / 4.6 + 0.02;
  float on = smoothstep( 0.0, w, q ) * ( 1.0 - smoothstep( 0.44, 0.44 + w, q ) );
  on = mix( on, 0.44, smoothstep( 0.12, 0.5, w ) ); // far off the arrows run together
  float edge = 1.0 - smoothstep( 0.86, 1.0, abs( vSide ) );
  float a = uShow * edge * on * smoothstep( 5.0, 11.0, vAhead ) * ( 1.0 - smoothstep( ${(AHEAD * 0.62).toFixed(1)}, ${AHEAD.toFixed(1)}, vAhead ) );
  float k = uV / max( vMax, 1.0 );
  vec3 c = mix( vec3( 0.10, 0.85, 0.32 ), vec3( 1.0, 0.72, 0.06 ), smoothstep( 0.90, 1.02, k ) );
  c = mix( c, vec3( 1.0, 0.09, 0.05 ), smoothstep( 1.05, 1.22, k ) );
  gl_FragColor = vec4( c * uGain, a * 0.86 );
  #include <fog_fragment>
}`;

export function createRaceProps({ scene, world, renderer, camera = null }) {
  const root = new THREE.Group(); root.name = 'race'; root.visible = false; scene.add(root);
  world.water?.reflectSkip?.(root);
  const col = world.collision, sim = () => world.life?.traffic ?? null, crowd = () => world.life?.crowd ?? null;
  const floor = (x, z, y) => world.groundHeight(x, z, y); // the highest thing to drive on at or under y
  let atlas = null, mats = null, T = null, Y = null, items = [], grid = new Map(), solids = [], people = [], vehicles = 0, lamps = null, built = null, light = null, lightState = null, time = 0;
  const HIT = { n: 0, keep: 1, severity: 0 };

  function materials() {
    if (mats) return;
    const cv = Object.assign(document.createElement('canvas'), { width: AW, height: AH }); paintAtlas(cv); paintFly(cv.getContext('2d'));
    atlas = Object.assign(new THREE.CanvasTexture(cv), { colorSpace: THREE.SRGBColorSpace, anisotropy: 8 });
    mats = {
      plain: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 }),
      print: new THREE.MeshStandardMaterial({ map: atlas, emissiveMap: atlas, emissive: 0xffffff, emissiveIntensity: 0.05, vertexColors: true, roughness: 0.7, alphaTest: 0.5, side: THREE.FrontSide }),
      paint: decalBias(new THREE.MeshStandardMaterial({ map: atlas, vertexColors: true, roughness: 0.85 }), renderer, 3),
      line: new THREE.ShaderMaterial({ vertexShader: LINE_VERT, fragmentShader: LINE_FRAG, transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide, forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: 0,
        uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uS: { value: 0 }, uLen: { value: 1 }, uV: { value: 0 }, uGain: { value: 1 }, uShow: { value: 1 } } }),
      lamp: Array.from({ length: 2 }, () => new THREE.MeshBasicMaterial({ color: 0x180404, toneMapped: false })), // (off, on)
    };
  }

  // the road's surface along the lap, followed from the start: over a bridge its deck, under it the street
  function profile() {
    const n = Math.ceil(T.len / LINE_STEP), out = new Float32Array(n + 1), p = {}; at(T, 0, p); let y = floor(p.x, p.z, (world.cherkasy?.ground?.heightAt(p.x, p.z) ?? 0) + 1.5);
    for (let i = 0; i <= n; i++) { if (T.air && flown(T, i * T.len / n)) continue; at(T, i * T.len / n, p); y = floor(p.x, p.z, (Number.isNaN(y) ? (world.cherkasy?.ground?.heightAt(p.x, p.z) ?? 0) + 0.1 : y) + 1.4); out[i] = y; if (T.air && flown(T, (i + 1) * T.len / n)) y = NaN; }
    if (T.air) { // through the air as compiled; both ends meet the road as it is in the game
      const { s0, s1 } = T.air, raw = (s) => { const f = s / T.step, i = Math.floor(f), a = T.Y[i % T.n], b = T.Y[(i + 1) % T.n]; return a && b ? a + (b - a) * (f - i) : a || b; }, k = T.len / n, i0 = Math.ceil(s0 / k), i1 = Math.floor(s1 / k), e0 = out[i0 - 1] - raw(s0 + 1), e1 = out[Math.min(n, i1 + 1)] - raw(s1 - 1);
      for (let i = i0; i <= i1; i++) { const s = i * k; if (flown(T, s)) out[i] = raw(s) + e0 * Math.max(0, 1 - (s - s0) / 400) + e1 * Math.max(0, 1 - (s1 - s) / 400); }
    }
    return { n, y: out };
  }
  const yAt = (s) => { const f = ((s % T.len) + T.len) % T.len / T.len * Y.n, i = Math.min(Y.n - 1, Math.floor(f)); return Y.y[i] + (Y.y[i + 1] - Y.y[i]) * (f - i); };
  const _q = { x: 0, y: 0, z: 0 }, _o = {};
  const room = (x, y, z, r, h = 2) => { _q.x = x; _q.y = y; _q.z = z; const hit = col?.pushCylinder?.(_q, r, h, 0.4, _o); return !(hit && hit.hit); };
  const road = (x, z) => world.cherkasy?.ground?.onAsphalt(x, z) ?? false;

  // ---- one thing on the street that can be knocked away: { x, z, ux, uz, hu, hv, y, h, w (0 light .. 1), c (its colours), p0, p1, q0, q1 (its indices) }
  function item(P, V, o, draw) {
    const a = P.i.length, b = V.i.length; draw();
    const it = { ...o, p: [a, P.i.length], v: [b, V.i.length], gone: false }, R = Math.hypot(o.hu, o.hv) + 0.2;
    for (let i = Math.floor((o.x - R) / 8); i <= Math.floor((o.x + R) / 8); i++) for (let j = Math.floor((o.z - R) / 8); j <= Math.floor((o.z + R) / 8); j++) { const k = i * 65536 + j; let c = grid.get(k); if (!c) grid.set(k, c = []); c.push(it); }
    items.push(it);
  }
  // a crowd fence with a printed cloth, seen from the road: the viewer looks along (dx, dz)
  function panel(P, V, x, y, z, dx, dz, cell, w = ROW) {
    const rx = -dz, rz = dx;
    item(P, V, { x, z, ux: rx, uz: rz, hu: w / 2, hv: 0.12, y, h: 1.1, w: 0, c: [C.steel, C.yellow] }, () => {
      P.board(x - dx * 0.03, y + 0.16, z - dz * 0.03, dx, dz, w - 0.08, 0.92, cell); P.board(x + dx * 0.03, y + 0.16, z + dz * 0.03, -dx, -dz, w - 0.08, 0.92, cell);
      for (const e of [-1, 1]) { const px = x + rx * e * (w / 2 - 0.03), pz = z + rz * e * (w / 2 - 0.03); V.box(px, y, pz, rx, rz, 0.022, 0.022, 1.12, C.steel); V.box(px, y, pz, rx, rz, 0.03, 0.3, 0.05, C.steel); }
      V.box(x, y + 1.08, z, rx, rz, w / 2, 0.022, 0.04, C.steel);
    });
  }
  function block(P, V, x, y, z, ux, uz, c) { // a plastic road block full of water
    item(P, V, { x, z, ux, uz, hu: 0.6, hv: 0.26, y, h: 0.85, w: 0.5, c: [c] }, () => { V.box(x, y, z, ux, uz, 0.6, 0.26, 0.26, c, 0.86); V.box(x, y + 0.26, z, ux, uz, 0.6, 0.2, 0.58, c, 0.5); });
  }
  function arrow(P, V, x, y, z, dx, dz, flip, lift = 1.0, size = 1.1) { // a red board with white arrows on two posts
    const rx = -dz, rz = dx;
    item(P, V, { x, z, ux: rx, uz: rz, hu: size / 2, hv: 0.1, y, h: lift + size, w: 0.2, c: [C.red, C.white] }, () => {
      P.board(x - dx * 0.03, y + lift, z - dz * 0.03, dx, dz, size, size, 'chev', { flip }); V.board(x + dx * 0.02, y + lift, z + dz * 0.02, -dx, -dz, size, size, 'white', { c: C.dark });
      for (const e of [-0.36, 0.36]) V.box(x + rx * e * size, y - 0.2, z + rz * e * size, rx, rz, 0.03, 0.03, lift + 0.25, C.steel);
    });
  }
  function number(P, V, x, y, z, dx, dz, n) { // "100" on a yellow plate: m to the turn
    const rx = -dz, rz = dx, t = String(n), w = 0.4 * t.length + 0.16;
    item(P, V, { x, z, ux: rx, uz: rz, hu: w / 2, hv: 0.1, y, h: 1.7, w: 0.2, c: [C.yellow] }, () => {
      V.board(x - dx * 0.02, y + 0.95, z - dz * 0.02, dx, dz, w, 0.74, 'white', { c: C.yellow }); V.board(x + dx * 0.02, y + 0.95, z + dz * 0.02, -dx, -dz, w, 0.74, 'white', { c: C.dark });
      digits(P, x - dx * 0.035, y + 1.0, z - dz * 0.035, dx, dz, t, 0.4, 0.62); V.box(x, y - 0.2, z, rx, rz, 0.035, 0.035, 1.2, C.steel);
    });
  }
  function sign(P, V, x, y, z, dx, dz, cell, size = 1.5) { // a printed yellow plate on two posts
    const rx = -dz, rz = dx;
    item(P, V, { x, z, ux: rx, uz: rz, hu: size / 2, hv: 0.1, y, h: 0.8 + size, w: 0.2, c: [C.yellow, C.black] }, () => {
      P.board(x - dx * 0.03, y + 0.8, z - dz * 0.03, dx, dz, size, size, cell); V.board(x + dx * 0.02, y + 0.8, z + dz * 0.02, -dx, -dz, size, size, 'white', { c: C.dark });
      for (const e of [-0.36, 0.36]) V.box(x + rx * e * size, y - 0.2, z + rz * e * size, rx, rz, 0.03, 0.03, 1.05, C.steel);
    });
  }
  function digits(P, x, y, z, dx, dz, t, w, h) { const rx = -dz, rz = dx, [X, , , H] = CELL.digits; [...t].forEach((q, i) => { const o = (i - (t.length - 1) / 2) * w; P.board(x + rx * o, y, z + rz * o, dx, dz, w, h, [X + 80 * +q + 4, CELL.digits[1] + 4, 72, H - 8]); }); }
  function flag(P, V, x, y, z, dx, dz, k) { item(P, V, { x, z, ux: -dz, uz: dx, hu: 0.2, hv: 0.2, y, h: 2, w: 0, c: [k ? C.red : C.yellow] }, () => { V.box(x, y, z, -dz, dx, 0.025, 0.025, 4.1, C.dark); P.board(x - dz * 0.62, y + 0.9, z + dx * 0.62, dx, dz, 1.25, 3.3, k ? 'flag1' : 'flag0'); P.board(x - dz * 0.62, y + 0.9, z + dx * 0.62, -dx, -dz, 1.25, 3.3, k ? 'flag1' : 'flag0', { flip: true }); }); }

  // ---- the arch over a checkpoint: legs outside both kerbs, the top a car length over the road
  function arch(P, V, g, y, label) {
    const rx = -g.dz, rz = g.dx, w = g.l + 0.95, yl = floor(g.x - rx * w, g.z - rz * w, y + 1.4), yr = floor(g.x + rx * w, g.z + rz * w, y + 1.4), ok = (v) => (Math.abs(v - y) < 1.6 ? v : y), top = y + 5.0, R = 1.3, pts = [];
    const foot = [ok(yl) - 0.1, ok(yr) - 0.1];
    for (let i = 0; i <= 5; i++) pts.push([-w, foot[0] + (top - R - foot[0]) * i / 5]);
    for (let i = 1; i <= 5; i++) { const f = i / 6 * Math.PI / 2; pts.push([-w + R - R * Math.cos(f), top - R + R * Math.sin(f)]); }
    const m = Math.max(4, Math.round((2 * w - 2 * R) / 1.5)); for (let i = 0; i <= m; i++) pts.push([-w + R + (2 * w - 2 * R) * i / m, top]);
    for (let i = 5; i >= 1; i--) { const f = i / 6 * Math.PI / 2; pts.push([w - R + R * Math.cos(f), top - R + R * Math.sin(f)]); }
    for (let i = 5; i >= 0; i--) pts.push([w, foot[1] + (top - R - foot[1]) * i / 5]);
    const n = pts.length - 1; V.tube(g.x, g.z, rx, rz, pts, 0.46, (k) => { const e = Math.min(k, n - 1 - k); return e < 5 ? (e % 2 ? C.yellow : C.black) : C.yellow; });
    for (const e of [-1, 1]) V.box(g.x + rx * w * e, foot[e < 0 ? 0 : 1], g.z + rz * w * e, rx, rz, 0.62, 0.62, 0.2, C.black); // its ballast
    if (!label) return;
    const wide = Math.min(4.2, 2 * w - 2 * R - 1.2), k = wide / 4.2, t = String(label), dw = 0.36 * k, all = wide + 0.12 + dw * t.length;
    for (const f of [1, -1]) { // the word on the beam, for both ways; the viewer looks along f (dx, dz)
      const dx = g.dx * f, dz = g.dz * f, ax = -dz, az = dx, o = -all / 2 + wide / 2, ox = g.x - dx * 0.48, oz = g.z - dz * 0.48;
      P.board(ox + ax * o, top - 0.33 * k, oz + az * o, dx, dz, wide, 0.66 * k, 'check'); const q = all / 2 - dw * t.length / 2; digits(P, ox + ax * q, top - 0.33 * k, oz + az * q, dx, dz, t, dw, 0.66 * k);
    }
  }
  function ring(P, V, g, y, label) { // hung from balloons in the town's colours
    const rx = -g.dz, rz = g.dx, m = 36; V.tube(g.x, g.z, rx, rz, Array.from({ length: m + 1 }, (_, i) => [RING * Math.sin(i / m * 2 * Math.PI), y + RING * Math.cos(i / m * 2 * Math.PI)]), 0.5, (k) => ((k >> 1) % 2 ? C.yellow : C.blue), 7);
    for (const [o, h, r, c] of [[0, 7.4, 2.3, C.yellow], [-3.6, 5.6, 1.9, C.blue], [3.6, 5.6, 1.9, C.white]]) { const x = g.x + rx * o, z = g.z + rz * o, yb = y + RING + h; V.ball(x, yb, z, r, c); const foot = y + Math.sqrt(RING * RING - o * o); V.box(x, foot, z, rx, rz, 0.035, 0.035, yb - r * 1.25 - foot, C.dark); }
    const t = String(label), w = 0.95 * t.length + 0.5; for (const f of [1, -1]) { P.board(g.x - g.dx * 0.55 * f, y + RING - 0.95, g.z - g.dz * 0.55 * f, g.dx * f, g.dz * f, w, 1.9, [CELL.digits[0] + 2, CELL.digits[1] + 2, 3, 3]); digits(P, g.x - g.dx * 0.57 * f, y + RING - 0.75, g.z - g.dz * 0.57 * f, g.dx * f, g.dz * f, t, 0.95, 1.5); }
  }
  function runway(P, V) { // flags along both kerbs where the way leaves the street and where it comes back, the sign before the lift-off
    const { s0, s1 } = T.air, L = T.len;
    for (const [a, b] of [[s0 - 0.67 * T.air.run, s0 + 60], [s1 - 60, s1 + 90]]) for (let s = a, i = 0; s <= b; s += 26, i++) for (const e of [-1, 1]) { const q = beside((s + L) % L, e, 0.9, 0.35, 3); if (q) flag(P, V, q.x, q.y, q.z, q.dx, q.dz, i % 2); }
    for (const m of [0.87 * T.air.run, 0.43 * T.air.run]) for (const e of [-1, 1]) for (const d of [0, 7, -7, 14]) { const q = beside((s0 - m + d + L) % L, e, 1.5, 0.8, 2); if (q) { sign(P, V, q.x, q.y, q.z, q.dx, q.dz, 'fly', 1.7); break; } }
  }
  function gantry(P, V, g, y) { // two steel towers and a beam with the board; the lamps under it look at the grid
    const rx = -g.dz, rz = g.dx, w = g.l + 1.25, top = y + 5.5, bh = 1.5;
    for (const e of [-1, 1]) {
      const x = g.x + rx * w * e, z = g.z + rz * w * e, y0 = floor(x, z, y + 1.4), f = Math.abs(y0 - y) < 1.6 ? y0 : y, h = top + bh - f;
      for (const a of [-1, 1]) for (const b of [-1, 1]) V.box(x + rx * 0.3 * a + g.dx * 0.3 * b, f - 0.2, z + rz * 0.3 * a + g.dz * 0.3 * b, rx, rz, 0.045, 0.045, h + 0.2, C.steel);
      for (let k = 0; k < h; k += 0.9) for (const s of [-1, 1]) { V.box(x + g.dx * 0.3 * s, f + k, z + g.dz * 0.3 * s, rx, rz, 0.3, 0.025, 0.05, C.steel); V.box(x + rx * 0.3 * s, f + k + 0.45, z + rz * 0.3 * s, g.dx, g.dz, 0.3, 0.025, 0.05, C.steel); }
      V.box(x, f - 0.1, z, rx, rz, 0.55, 0.55, 0.32, C.concrete);
      if (col) solids.push(col.obox(x, z, 0.42, 0.42, Math.atan2(rz, rx), f - 1, f + h, 'pole'));
    }
    V.box(g.x, top, g.z, rx, rz, w, 0.32, bh, C.black);
    const bw = Math.min(2 * w - 0.4, bh * 0.92 * CELL.start[2] / CELL.start[3]), h2 = bw * CELL.start[3] / CELL.start[2];
    for (const f of [1, -1]) P.board(g.x - g.dx * 0.35 * f, top + (bh - h2) / 2, g.z - g.dz * 0.35 * f, g.dx * f, g.dz * f, bw, h2, 'start');
    const nw = Math.min(2 * w - 1, 7.2); P.board(g.x + g.dx * 0.36, top - 0.78, g.z + g.dz * 0.36, -g.dx, -g.dz, nw, nw / 10, 'name'); V.box(g.x + g.dx * 0.3, top - 0.8, g.z + g.dz * 0.3, rx, rz, nw / 2 + 0.05, 0.04, 0.8, C.black);
    V.box(g.x - g.dx * 0.18, top - 1.0, g.z - g.dz * 0.18, rx, rz, 1.5, 0.12, 1.0, C.black); // the lamps' box
    lamps = [-0.95, 0, 0.95].map((o) => { const m = new THREE.Mesh(new THREE.CircleGeometry(0.34, 20), mats.lamp[0]); m.position.set(g.x + rx * o - g.dx * 0.32, top - 0.5, g.z + rz * o - g.dz * 0.32); m.rotation.y = Math.atan2(-g.dx, -g.dz); root.add(m); return m; });
  }
  // the chequered line and the grid box on the asphalt, laid over the ground in 1 m pieces
  function paint(D, g, y) {
    const rx = -g.dz, rz = g.dx, uvAt = (u, v) => { const [a, b, c, d] = uvOf('sheet'); return [a + (c - a) * u, b + (d - b) * v]; }, w = g.l - 0.15, m = Math.max(4, Math.round(2 * w)), rows = 3, deep = 2.4;
    const V = []; for (let i = 0; i <= m; i++) for (let j = 0; j <= rows; j++) { const a = -w + 2 * w * i / m, b = deep * (j / rows - 0.5), x = g.x + rx * a + g.dx * b, z = g.z + rz * a + g.dz * b; V.push([x, floor(x, z, y + 0.6) + 0.025, z, i, j]); }
    for (let i = 0; i < m; i++) for (let j = 0; j < rows; j++) { const q = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, b]) => { const p = V[(i + a) * (rows + 1) + j + b], u = (i % 4 + a) / 5, v = (j + b) / 4; return D.vert(p[0], p[1], p[2], 0, 1, 0, ...uvAt(u, v), C.white); }); D.face(q[0], q[1], q[2], q[3]); } // a piece: 2 x 2 checks of the sheet's 10 x 8
    const s = spot(T.len - START_BACK), fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), ax = -fz, az = fx, uv = whiteUv(); // the grid box: a U round the nose
    for (const [a0, a1, b0, b1] of [[-1.5, 1.5, 3.5, 3.68], [-1.5, -1.32, 1.6, 3.5], [1.32, 1.5, 1.6, 3.5]]) { const q = [[a0, b0], [a1, b0], [a1, b1], [a0, b1]].map(([a, b]) => { const x = s.x + ax * a + fx * b, z = s.z + az * a + fz * b; return D.vert(x, floor(x, z, s.y + 0.6) + 0.025, z, 0, 1, 0, ...uv, C.white); }); D.face(q[0], q[1], q[2], q[3]); }
  }

  // ---- what bars a side street
  function barrier(P, V, c, cars) {
    const dx = Math.cos(c.dir), dz = Math.sin(c.dir), rx = -dz, rz = dx, y0 = nearY(c.x, c.z), w = c.w + 1.6;
    const each = (n, f) => { for (let i = 0; i < n; i++) f((i - (n - 1) / 2), i); }, on = (o, b = 0) => { const x = c.x + rx * o + dx * b, z = c.z + rz * o + dz * b; return [x, floor(x, z, y0 + 1.2), z]; };
    if (c.kind === 'blocks') each(Math.round(w / 1.3), (o, i) => { const [x, y, z] = on(o * 1.3), t = (hash(x, z) - 0.5) * 0.16; if (room(x, y, z, 0.4, 0.8)) block(P, V, x, y, z, rx * Math.cos(t) - rz * Math.sin(t), rz * Math.cos(t) + rx * Math.sin(t), i % 2 ? C.white : C.red); });
    else if (c.kind === 'banner') { const n = Math.max(2, Math.round(w / ROW)); each(n, (o, i) => { const [x, y, z] = on(o * ROW); if (room(x, y, z, 0.3, 0.9)) panel(P, V, x, y, z, dx, dz, i === n >> 1 || n === 2 ? 'closed' : `ban${(i + Math.floor(3 * hash(c.x, c.z))) % 3}`); }); watchers(c, y0, 2.4, 3); }
    else if (c.kind === 'cars' || c.kind === 'truck') {
      const big = c.kind === 'truck' ? (w > 13.5 ? 'bus' : hash(c.x, c.z, 2) < 0.5 ? 'truck' : 'midi') : null, len = big ? { bus: 12.67, truck: 7.46, midi: 7.77 }[big] : 4.6;
      const n = big ? 1 : Math.max(1, Math.floor((w + 0.8) / 5.3)), used = n * (len + 0.7);
      each(n, (o) => { const [x, , z] = on(o * (len + 0.7), big ? 1.4 : 0.9), t = (hash(x, z, 3) - 0.5) * (big ? 0.12 : 0.34) + (hash(x, z, 4) < 0.5 ? Math.PI : 0), a = Math.atan2(-rz, rx) + t;
        cars.push({ x, z, ry: a, type: big ?? ['hatch', 'sedan', 'cross', 'suv2', 'pickup', 'sedan2'][Math.floor(6 * hash(x, z, 5))], seed: 4001 + cars.length * 97, ...(big === 'bus' ? { color: 0xe8e4d8 } : big === 'midi' ? { color: 0xf2b705 } : big ? { color: 0xe4e4e0 } : {}) }); });
      const side = (w - used) / 2; if (side > 0.7) for (const e of [-1, 1]) { const [x, y, z] = on(e * (used / 2 + side / 2 + 0.1)); if (room(x, y, z, 0.4, 0.8)) block(P, V, x, y, z, rx, rz, e < 0 ? C.red : C.white); }
    } else if (c.kind === 'wall' || c.kind === 'weave') { // straight on at a turn, or a chicane's (exactly as wide as the plan says): concrete behind tyres, and arrows over it
      const own = c.kind === 'weave', W = own ? c.w : w + 1.4, n = Math.round(W / 0.66), a = Math.atan2(rz, rx), nc = Math.max(1, Math.round(W / 2)), nb = Math.max(own ? 1 : 3, Math.round(W / 1.7)), q = W / n, qc = W / nc, qb = W / nb;
      each(n, (o, i) => { const [x, y, z] = on(o * q); P.stack(x, y, z, 0.33, 0.84, [C.tyre, C.tyre, [3.2, 0.5, 0.4], [2.6, 2.6, 2.5]][i % 6 === 2 ? 2 : i % 6 === 3 ? 3 : 0]); });
      each(nc, (o) => { const [x, y, z] = on(o * qc, 0.72); V.box(x, y, z, rx, rz, qc / 2 - 0.02, 0.3, 0.35, C.concrete); V.box(x, y + 0.35, z, rx, rz, qc / 2 - 0.02, 0.17, 0.6, C.concrete, 0.7); });
      if (own) { const [x, y, z] = on(c.arrow * (W / 2 - 0.9), 1.3); flag(P, V, x, y, z, dx, dz, c.arrow > 0 ? 1 : 0); } // where to go round it, seen from far off
      each(nb, (o) => { const [x, y, z] = on(o * qb, 1.12); P.board(x, y + 1.05, z, dx, dz, 1.25, 1.25, 'chev', { flip: c.arrow < 0 }); V.board(x + dx * 0.05, y + 1.05, z + dz * 0.05, -dx, -dz, 1.25, 1.25, 'white', { c: C.dark }); for (const e of [-0.45, 0.45]) V.box(x + rx * e, y, z + rz * e, rx, rz, 0.035, 0.035, 1.1, C.steel); });
      const [x, , z] = on(0, 0.4); if (col) solids.push(col.obox(x, z, W / 2 + (own ? 0 : 0.3), 0.75, a, y0 - 2, y0 + 1.05, 'race')); // (a kind of its own: the street's furniture makes way for good for a 'wall', world/cherkasy/street.js)
    }
  }
  function watchers(c, y, back, n) { // people behind a barrier; the crowd's own rules: they stand, cheer, film
    const cr = crowd(); if (!cr?.spawnActor || people.length > 44) return;
    const dx = Math.cos(c.dir), dz = Math.sin(c.dir);
    for (let i = 0; i < n; i++) { const o = (i - (n - 1) / 2) * 1.5 + (hash(c.x, c.z, i) - 0.5), b = back + hash(c.z, c.x, i) * 1.2; stand(c.x - dz * o + dx * b, c.z + dx * o + dz * b, Math.atan2(-dx, -dz), y); }
  }
  const CLIPS = ['cheer', 'wave', 'cheer', 'phone', 'idle', 'cheer', 'talk'];
  function stand(x, z, ry, y) { const cr = crowd(); if (!cr?.spawnActor || !room(x, floor(x, z, y + 1), z, 0.35, 1.6)) return; const h = hash(x, z, 9); people.push(cr.spawnActor({ x, z, ry: ry + (h - 0.5) * 0.5, clip: CLIPS[Math.floor(h * CLIPS.length)], seed: Math.floor(h * 1e6) })); }
  const nearY = (x, z) => { let b = 0, d = Infinity; for (let i = 0; i < T.n; i += 2) { const q = (T.X[i] - x) ** 2 + (T.Z[i] - z) ** 2; if (q < d) { d = q; b = i; } } return yAt(b * T.step); };
  function spot(s, lift = 0.25) { const p = at(T, s), y = yAt(s), fly = flown(T, s % T.len); return { x: p.x, y: y + (fly ? 0 : lift), z: p.z, yaw: Math.atan2(p.dx, p.dz), fly }; }

  // a leg of the arch in a tree, a pole or a wall: the checkpoint steps along the road, but not into a chicane
  function settleGates() {
    T.gates = T.gates0.map((s0, i) => {
      if (flown(T, s0)) return s0;
      const fits = (s) => { if (T.weave.some((c) => gapTo(T, c.s0 - 14, s) < gapTo(T, c.s0 - 14, c.s1 + 14))) return false; const g = gateSpot({ ...T, gates: [s] }, 0), y = yAt(s), w = g.l + 0.95; return [-1, 1].every((e) => { const x = g.x - g.dz * w * e, z = g.z + g.dx * w * e, f = floor(x, z, y + 1.4); return Math.abs(f - y) < 1.2 && !(T.live && road(x, z)) && room(x, f, z, 0.75, 5); }); };
      const a = i ? T.gates0[i - 1] : 0, b = T.gates0[i + 1] ?? T.len;
      for (const o of ASIDE) if (s0 + o > a + 40 && s0 + o < b - 40 && fits(s0 + o)) return s0 + o;
      return s0;
    });
  }

  // the spot o m outside a kerb (e: -1 left, 1 right) s m along, if something can stand there
  function beside(s, e, off, r, h) { const p = at(T, s), o = (e < 0 ? p.l : p.r) + off, x = p.x - p.dz * o * e, z = p.z + p.dx * o * e, y = yAt(s), f = floor(x, z, y + 1.2); return Math.abs(f - y) > 1 || road(x, z) || !room(x, f, z, r, h) ? null : { x, z, y: f, dx: p.dx, dz: p.dz }; }
  function boards(P, V) { // round the outside of a sharp turn, and the distances before it; the sign before a chicane
    const taken = T.close.filter((c) => c.kind === 'wall');
    for (const c of T.weave) for (const e of [1, -1]) for (const m of [80, 72, 90, 64]) { const q = beside(c.s0 - m, e, 1.3, 0.7, 2); if (q) { sign(P, V, q.x, q.y, q.z, q.dx, q.dz, c.side < 0 ? 'snake1' : 'snake0'); break; } }
    for (const t of T.turns) {
      if (Math.abs(t.ang) < 40 || t.r > 75) continue;
      const out = t.ang > 0 ? -1 : 1, span = gapTo(T, t.s0, t.s1), n = Math.min(9, Math.max(3, Math.round(span / 6)));
      for (let i = 0; i < n; i++) {
        const s = t.s0 + span * (0.12 + 0.76 * i / Math.max(1, n - 1)), p = at(T, s), o = (out < 0 ? p.l : p.r) + 1.5, x = p.x - p.dz * o * out, z = p.z + p.dx * o * out;
        if (taken.some((c) => Math.hypot(c.x - x, c.z - z) < c.w / 2 + 3) || road(x, z)) continue;
        const y = yAt(s), f = floor(x, z, y + 1.2), look = at(T, s - Math.min(16, span * 0.4)); if (Math.abs(f - y) > 1 || !room(x, f, z, 0.6, 2)) continue;
        const vx = x - look.x, vz = z - look.z, l = Math.hypot(vx, vz) || 1; arrow(P, V, x, f, z, vx / l, vz / l, t.ang < 0, 0.75, 1.15);
      }
      if (Math.abs(t.ang) < 55 || t.r > 45) continue;
      for (const m of [150, 100, 50]) {
        if ([...T.turns, ...T.weave].some((q) => q !== t && (q.n || Math.abs(q.ang) > 25) && gapTo(T, t.s0 - m - 12, q.s1) < m)) continue; // another turn or a chicane lies between
        for (const e of [out, -out]) { const q = beside(t.s0 - m, e, 1.1, 0.5, 2); if (q) { number(P, V, q.x, q.y, q.z, q.dx, q.dz, m); break; } }
      }
    }
  }
  function village(P, V) { // the start: fences with banners along both kerbs (none on an open street), flags, people
    for (let s = -26; s <= 44; s += ROW + 0.06) for (const e of [-1, 1]) {
      const p = at(T, s), o = (e < 0 ? p.l : p.r) + 0.55, x = p.x - p.dz * o * e, z = p.z + p.dx * o * e, y = yAt(s), f = floor(x, z, y + 1.2), i = Math.round((s + 26) / (ROW + 0.06));
      if (Math.abs(s) < 1.6 || road(x, z) || Math.abs(f - y) > 1 || !room(x, f, z, 0.5, 1)) continue;
      if (!T.live) panel(P, V, x, f, z, -p.dz * e, p.dx * e, `ban${(i + (e > 0 ? 1 : 0)) % 3}`);
      if (s > -16 && s < 34 && i % 2 === (e > 0 ? 1 : 0)) { const b = o + 0.9 + 1.1 * hash(x, z); stand(p.x - p.dz * b * e, p.z + p.dx * b * e, Math.atan2(p.dz * e, -p.dx * e), y); }
      if (i % 6 === 3) { const b = o + 0.35, fx = p.x - p.dz * b * e, fz = p.z + p.dx * b * e; if (room(fx, f, fz, 0.3, 3)) flag(P, V, fx, f, fz, p.dx, p.dz, (i / 6 | 0) % 2); }
    }
  }

  function lineMesh(car) {
    const Q = Array.from({ length: T.n }, (_, i) => [T.X[i], T.Z[i]]), S = speeds(Q, CARS_P[car] ?? CARS_P.cybertruck, T.air && ((i) => flown(T, i * T.step))), n = Y.n, pos = new Float32Array((n + 1) * 6), info = new Float32Array((n + 1) * 6), idx = new Uint32Array(n * 6), p = {};
    for (let i = 0; i <= n; i++) {
      const s = i * T.len / n, f = (s % T.len) / T.step, a = Math.floor(f) % T.n, b = (a + 1) % T.n, v = (S[a] + (S[b] - S[a]) * (f - Math.floor(f))) * 0.94; at(T, Math.min(s, T.len - 0.01), p);
      const q0 = at(T, s - 2.5), q1 = at(T, s + 2.5), ex = q1.x - q0.x, ez = q1.z - q0.z, l = Math.hypot(ex, ez) || 1, nx = -ez / l, nz = ex / l; // smoother across the line's own corners
      const up = T.air && flown(T, s) ? 0.1 * Math.min(gapTo(T, T.air.s0, s), gapTo(T, s, T.air.s1)) : 0, half = LINE_HALF * (1 + Math.min(1, up / 10)); // in the air it lies under the car, and is wider
      for (const [k, e] of [[0, -1], [1, 1]]) { const x = p.x + nx * half * e, z = p.z + nz * half * e, o = 6 * i + 3 * k; pos[o] = x; pos[o + 1] = up > 3 ? Y.y[i] - Math.min(1.2, (up - 3) * 0.2) : Math.max(up > 0 ? Y.y[i] : -1e3, floor(x, z, Y.y[i] + 0.6)) + 0.05; pos[o + 2] = z; info[o] = s; info[o + 1] = v; info[o + 2] = e; }
    }
    for (let i = 0; i < n; i++) idx.set([2 * i, 2 * i + 1, 2 * i + 3, 2 * i, 2 * i + 3, 2 * i + 2], 6 * i);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('info', new THREE.BufferAttribute(info, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1));
    mats.line.uniforms.uLen.value = T.len;
    return Object.assign(new THREE.Mesh(g, mats.line), { name: 'race line', frustumCulled: false, renderOrder: 2 });
  }

  // ---- the light in the next checkpoint: a curtain in the arch and two pillars seen over the roofs
  function lights() {
    const wall = document.createElement('canvas'); wall.width = 4; wall.height = 64; const g = wall.getContext('2d'), gr = g.createLinearGradient(0, 64, 0, 0); gr.addColorStop(0, '#fff'); gr.addColorStop(0.4, '#777'); gr.addColorStop(1, '#000'); g.fillStyle = gr; g.fillRect(0, 0, 4, 64);
    const alphaMap = new THREE.CanvasTexture(wall), mat = () => new THREE.MeshBasicMaterial({ color: 0xffc21a, alphaMap, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
    const plane = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), tall = new THREE.CylinderGeometry(1, 1, 1, 14, 1, true).translate(0, 0.5, 0), hoop = new THREE.TorusGeometry(RING, 0.8, 8, 48);
    const one = () => { const m = mat(), m2 = mat(), g3 = new THREE.Group(), c = new THREE.Mesh(plane, m), a = new THREE.Mesh(tall, m2), b = new THREE.Mesh(tall, m2), m3 = new THREE.MeshBasicMaterial({ color: 0xffc21a, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }), o = new THREE.Mesh(hoop, m3); g3.add(c, a, b, o); g3.visible = false; g3.renderOrder = 3; for (const q of [c, a, b, o]) q.frustumCulled = false; root.add(g3); return { g: g3, c, a, b, o, m, m2, m3, t: 0 }; };
    return { next: one(), past: one(), i: null };
  }
  // the camera comes through the arch a moment after the car: the curtain is gone by then, or it would colour the whole picture
  const seen = ({ g }) => { if (!camera) return 1; const a = g.rotation.y, d = Math.abs((camera.position.x - g.position.x) * Math.sin(a) + (camera.position.z - g.position.z) * Math.cos(a)); return Math.min(1, Math.max(0, (d - 2) / 7)); };
  function putLight(L, i) {
    const g = gateSpot(T, i), y = yAt(i >= T.gates.length ? 0 : T.gates[i]), w = g.l + 0.95;
    L.g.position.set(g.x, y, g.z); L.g.rotation.y = Math.atan2(g.dx, g.dz); L.c.scale.set(2 * w - 0.9, 4.7, 1);
    for (const [m, e] of [[L.a, -1], [L.b, 1]]) { m.position.set(e * w, 0, 0); m.scale.set(0.5, 55, 0.5); }
    const air = ringAt(T, i); L.o.visible = air; L.c.visible = L.a.visible = L.b.visible = !air; if (air) L.g.position.y = y + 1; // the ring shines round its middle
    L.g.visible = true;
  }

  const api = {
    root,
    get track() { return T; }, get grid() { return spot(T.len - START_BACK); }, spot: (s) => spot(s), height: (s) => yAt(s),
    build(track, { car = 'cybertruck', name = '' } = {}) {
      api.clear(); materials(); T = track; T.gates0 ??= T.gates.slice(); Y = profile(); settleGates(); if (T.air) T.ringY = T.gates.map((s, i) => (ringAt(T, i) ? yAt(s) + 1 : 0));
      paintName(atlas.image, name); atlas.needsUpdate = true;
      const P = new Shape(), V = new Shape(), D = new Shape(), cars = [], line = gateSpot(T, T.gates.length), y = yAt(0);
      gantry(P, V, line, y); paint(D, line, y); village(P, V);
      T.gates.forEach((s, i) => (ringAt(T, i) ? ring(P, V, gateSpot(T, i), T.ringY[i], i + 1) : arch(P, V, gateSpot(T, i), yAt(s), i + 1)));
      if (T.air) runway(P, V);
      for (const c of T.close) barrier(P, V, c, cars);
      boards(P, V);
      const mesh = (S, m, name, shadow) => { const o = Object.assign(new THREE.Mesh(S.build(), m), { name, frustumCulled: false, castShadow: shadow, receiveShadow: true, matrixAutoUpdate: false }); root.add(o); return o; };
      built = { P: mesh(P, mats.print, 'race print', true), V: mesh(V, mats.plain, 'race plain', true), D: mesh(D, mats.paint, 'race paint', false), L: lineMesh(car) }; root.add(built.L);
      light ??= lights(); unifyMaterials(root);
      sim()?.setBlockers?.(cars); vehicles = cars.length;
      root.visible = true; api.setLights(null); api.setGate(null); time = 0;
      return api;
    },
    clear() {
      if (!T) return;
      for (const k of ['P', 'V', 'D', 'L']) if (built?.[k]) { root.remove(built[k]); built[k].geometry.dispose(); }
      for (const m of lamps ?? []) { root.remove(m); m.geometry.dispose(); }
      for (const id of solids) if (id >= 0) col.disable(id);
      for (const a of people) crowd()?.removeActor?.(a);
      sim()?.setBlockers?.(null);
      built = lamps = null; items = []; grid = new Map(); solids = []; people = []; vehicles = 0; T.gates = T.gates0.slice(); T = Y = null; root.visible = false;
      if (light) { light.next.g.visible = light.past.g.visible = false; light.i = null; }
    },
    setGate(i, flash = false) {
      if (!light) return;
      if (flash && light.i !== null) { putLight(light.past, light.i); light.past.t = 0.55; for (const m of [light.past.m, light.past.m2, light.past.m3]) m.color.set(0x35ff7a); }
      light.i = i; light.next.g.visible = i !== null; if (i !== null) { putLight(light.next, i); const last = i >= T.gates.length; light.next.m.color.set(last ? 0xffffff : 0xffc21a); light.next.m2.color.set(last ? 0xffffff : 0xffb000); light.next.m3.color.set(0xffb000); }
    },
    setLights(n) { lightState = n; lamps?.forEach((m, i) => { const on = n === 'go' || (typeof n === 'number' && i < n); m.material = mats.lamp[on ? 1 : 0]; }); mats?.lamp[1].color.setRGB(...(n === 'go' ? [0.1, 3.2, 0.5] : [3.4, 0.12, 0.06])); },
    update(dt, { s = 0, v = 0, show = 1 } = {}) {
      if (!T) return;
      time += dt; const k = nightK.value, U = mats.line.uniforms;
      U.uS.value = s; U.uV.value = v; U.uShow.value = show; U.uGain.value = 1.9 - 1.25 * k; mats.print.emissiveIntensity = 0.05 + 0.5 * k;
      const L = light.next, w = 0.75 + 0.25 * Math.sin(time * 5); L.m.opacity = (0.34 - 0.12 * k) * w * seen(L); L.m2.opacity = 0.5 - 0.15 * k; L.m3.opacity = 0.95 * w;
      const O = light.past; if (O.g.visible) { O.t -= dt; const f = Math.max(0, O.t / 0.55); O.m.opacity = 0.8 * f * seen(O); O.m2.opacity = 0.6 * f; O.m3.opacity = f; if (O.t <= 0) O.g.visible = false; }
    },
    hit(q) {
      HIT.n = 0; HIT.keep = 1; HIT.severity = 0;
      const speed = Math.hypot(q.v.x, q.v.z); if (!T || speed < 1.5) return HIT;
      const R = Math.hypot(q.hl, q.hw) + 1.5, seen = new Set();
      for (let i = Math.floor((q.x - R) / 8); i <= Math.floor((q.x + R) / 8); i++) for (let j = Math.floor((q.z - R) / 8); j <= Math.floor((q.z + R) / 8); j++) for (const it of grid.get(i * 65536 + j) ?? []) {
        if (it.gone || seen.has(it)) continue; seen.add(it);
        if (q.y > it.y + it.h || q.y + (q.h ?? 1.5) < it.y || !meet(q, it)) continue;
        knock(it, q, speed); HIT.n += 1; HIT.keep *= 1 - 0.015 - 0.045 * it.w; HIT.severity = Math.max(HIT.severity, 0.03 + 0.12 * it.w);
      }
      return HIT;
    },
    stats: () => ({ vertices: (built?.P.geometry.attributes.position.count ?? 0) + (built?.V.geometry.attributes.position.count ?? 0), items: items.length, down: items.filter((i) => i.gone).length, vehicles, people: people.length, solids: solids.length, lights: lightState }),
    dispose() { api.clear(); scene.remove(root); },
  };
  // do the car's box and a thing's box overlap, seen from above
  function meet(q, o) {
    const x = o.x - q.x, z = o.z - q.z, sx = -q.fz, sz = q.fx, vx = -o.uz, vz = o.ux;
    for (const [ax, az] of [[q.fx, q.fz], [sx, sz], [o.ux, o.uz], [vx, vz]]) {
      const d = Math.abs(x * ax + z * az), a = q.hl * Math.abs(q.fx * ax + q.fz * az) + q.hw * Math.abs(sx * ax + sz * az), b = o.hu * Math.abs(o.ux * ax + o.uz * az) + o.hv * Math.abs(vx * ax + vz * az);
      if (d > a + b) return false;
    }
    return true;
  }
  function knock(it, q, speed) { // it leaves the picture and comes down as pieces in its colours
    it.gone = true;
    for (const [m, [a, b]] of [[built.P, it.p], [built.V, it.v]]) if (b > a) { const x = m.geometry.index; x.array.fill(0, a, b); x.addUpdateRange(a, b - a); x.needsUpdate = true; }
    cue('fence', { x: it.x, y: it.y + 0.6, z: it.z, speed, what: 'sheet', w: 0 });
    const D = world.debris; if (!D?.piece) return;
    const r = Math.random, n = it.w > 0.4 ? 5 : 6;
    for (let i = 0; i < n; i++) { const o = (r() - 0.5) * 2 * it.hu, c = it.c[i % it.c.length]; D.piece(it.x + it.ux * o, it.y + it.h * (0.3 + 0.5 * r()), it.z + it.uz * o, it.w > 0.4 ? 0.45 : 0.5 + 0.4 * r(), it.w > 0.4 ? 0.3 : 0.05, it.w > 0.4 ? 0.35 : 0.3 + 0.3 * r(), c, q.v.x * (0.4 + 0.5 * r()), 2 + 3 * r(), q.v.z * (0.4 + 0.5 * r()), 4, 25); }
  }
  return api;
}
