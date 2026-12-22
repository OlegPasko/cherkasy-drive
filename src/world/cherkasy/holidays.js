// The winter holidays: from 22 December to 7 January light snow falls over the city (snowfall.js) from a paler sky, and
// decorated firs stand in the chestnut alley of бульвар Шевченка, in the gaps of its two rows of trees.
//
//   isHoliday(now = new Date(), params?) -> bool   both days included, by the calendar in Kyiv, every year;
//     ?holiday / ?noholiday: on / off whatever the date
//   firSpots({ map, spots, onAsphalt, street? }) -> [spot]   where the firs stand, as spots for buildTrees (trees.js), the
//     city's own trees already in `spots`; street: the parsed map_street.json (no fir in a bench or a lamp)
//   createHolidays({ scene, trees, heightAt, debris? }) -> { root, firs, snow, aside(q, tx, tz), update(dt, camera),
//       view(camera), setQuality(q), stats() }
//     trees: buildTrees' result with those spots in it. The firs are its items (variant 'xmas'), so they collide, cast
//     shadows, fade with distance and get knocked down like any tree (treebreak.js; item.stand: this one goes over whole).
//     Added here: what hangs on a fir (baubles at its very branch tips, the star, the stand) and its presents, instanced
//     for the firs near the camera (QUALITY), following a tree as it falls; one cloud of points for all the garlands and
//     one mesh for their light on the ground, on when the city's lamps are (street.js's shaders). A fir that is knocked
//     down goes dark, its presents fly.
//     aside: people.js's: moves q = { x, z }, a spot on somebody's way along (tx, tz), round the fir in that way
import * as THREE from 'three';
import { MB, M4, hexLin } from '../../kit/mesh.js';
import { getDaylight, nightFactor } from '../../render/daylight.js';
import { RECIPES, spruceTiers } from '../nature/treegeo.js';
import { createSnowfall } from '../snowfall.js';
import { GLOW_FRAG, GLOW_VERT, POOL_FRAG, POOL_VERT } from './street.js';
import { rng } from './geo.js';

export function isHoliday(now = new Date(), params = null) {
  if (params?.has('noholiday')) return false;
  if (params?.has('holiday')) return true;
  const k = new Date(now.getTime() + 2 * 36e5), d = k.getUTCDate(); // Kyiv is at UTC+2 all winter
  return k.getUTCMonth() === 11 ? d >= 22 : k.getUTCMonth() === 0 && d <= 7;
}

const TREE = RECIPES.xmas, SKIRT = TREE.W / 2 * 1.1, STAR = TREE.H + 0.2;
const CLOUDS = 0.4;                                          // snow does not fall from a clear blue sky
const QUALITY = { high: [180, 900, 1], medium: [120, 600, 0.65], low: [80, 350, 0.35] }; // decorations, lights (m), share of the flakes
const ROOM = 4.6, APART = 40;                                // m: from a fir to the trunks beside it, from one fir to the next along the street
const GREEN = [[[0.014, 0.046, 0.024], [0.034, 0.092, 0.042]]];

export function firSpots({ map, spots, onAsphalt, street = null }) {
  // the promenade between the two carriageways, metre by metre (the boulevard runs along z): its west and east kerb
  const west = new Map(), east = new Map(); let x0 = Infinity, x1 = -Infinity;
  for (const { k, n, p, w } of map.roads) if (k === 'm' && /бульвар.*Шевченка/.test(n ?? '')) for (let i = 2; i < p.length; i += 2) {
    const ax = p[i - 2], az = p[i - 1], bx = p[i], bz = p[i + 1]; x0 = Math.min(x0, ax, bx); x1 = Math.max(x1, ax, bx);
    for (let z = Math.ceil(Math.min(az, bz)); z < Math.max(az, bz); z++) {
      const x = ax + (bx - ax) * (z - az) / (bz - az);
      west.set(z, Math.min(west.get(z) ?? Infinity, x + w / 2)); east.set(z, Math.max(east.get(z) ?? -Infinity, x - w / 2));
    }
  }
  // what a fir keeps clear of, by how much, in 8 m slices of the street
  const taken = new Map(), slice = (z) => Math.round(z / 8), take = (x, z, d) => { const k = slice(z); if (!taken.has(k)) taken.set(k, []); taken.get(k).push([x, z, d]); };
  const free = (x, z, R) => [-1, 0, 1].every((k) => !taken.get(slice(z) + k)?.some((o) => (o[0] - x) ** 2 + (o[1] - z) ** 2 < (o[2] + R) ** 2));
  const rows = [[], []], cand = [], out = [];
  for (const s of spots) if (s.x > x0 && s.x < x1) {
    const z = Math.round(s.z), a = west.get(z), b = east.get(z); if (!(s.x > a && s.x < b)) continue;
    rows[+(s.x > (a + b) / 2)].push(s); take(s.x, s.z, 2);
  }
  for (const [list, n] of [[street?.benches, 3], [street?.lamps, 3], [street?.cross, 3], [street?.stops, 3], [street?.bins, 2]]) {
    let x = 0, z = 0; for (let i = 0; i < (list?.length ?? 0); i += n) { x += list[i]; z += list[i + 1]; if (x > x0 * 10 && x < x1 * 10) take(x / 10, z / 10, 0.7); }
  }
  for (const { k, p } of map.roads) if (k !== 'm') for (let i = 2; i < p.length; i += 2) { // the footpaths that cross the promenade
    const ax = p[i - 2], az = p[i - 1], dx = p[i] - ax, dz = p[i + 1] - az; if (Math.max(ax, p[i]) < x0 || Math.min(ax, p[i]) > x1 || Math.abs(dx) < Math.abs(dz)) continue;
    const n = Math.ceil(Math.hypot(dx, dz)); for (let j = 0; j <= n; j++) take(ax + dx * j / n, az + dz * j / n, 1);
  }
  const ring = Array.from({ length: 16 }, (_, k) => [Math.cos(k * Math.PI / 8), Math.sin(k * Math.PI / 8)]);
  for (const [side, row] of rows.entries()) {
    row.sort((p, q) => p.z - q.z);
    for (let i = 1; i < row.length; i++) {
      const p = row[i - 1], q = row[i], L = Math.hypot(q.x - p.x, q.z - p.z);
      for (let t = ROOM; t <= L - ROOM; t += 0.8) for (const inward of [0, 0.6, 1.2]) { // a step off the kerb where the row stands close to it
        const x = p.x + (q.x - p.x) * t / L + (side ? -inward : inward), z = p.z + (q.z - p.z) * t / L, room = Math.min(t, L - t, 9), sc = 0.8 + (room - ROOM) * 0.08, R = SKIRT * sc;
        if (!free(x, z, R) || ring.some(([c, s]) => onAsphalt(x + (R + 0.15) * c, z + (R + 0.15) * s))) continue;
        cand.push({ x, z, sc, room }); break;
      }
    }
  }
  for (const c of cand.sort((p, q) => q.room - p.room)) if (out.every((o) => Math.abs(o.z - c.z) > APART)) out.push(c); // the roomiest first
  return out.map(({ x, z, sc }) => ({ x, z, sc, kind: 'conifer', variant: 'xmas', pal: GREEN }));
}

// ---- what hangs on one fir, in its own frame at scale 1
const BALLS = [0xc40f28, 0xd9a11c, 0xc40f28, 0xe3e6ea, 0xd9a11c, 0x1c4fb8];
function decorations(tiers) {
  const b = new MB(), r = rng(2212);
  tiers.forEach(({ rim }, t) => rim.forEach((p, k) => {
    if (k % 2 || r() < 0.25) return; // under the branch tips
    const q = (0.13 - 0.005 * t) * (0.85 + 0.35 * r());
    b.setColor(BALLS[(k / 2 + t * 5) % BALLS.length]).ellipsoid([p[0] * 0.97, p[1] - q * 0.8, p[2] * 0.97], [q, q, q], 10, 7);
  }));
  const star = Array.from({ length: 11 }, (_, k) => { const a = Math.PI / 2 + k * Math.PI / 5, q = k % 2 ? 0.17 : 0.42; return [q * Math.cos(a), STAR + q * Math.sin(a), 0]; });
  b.setColor(0xffc637);
  for (const z of [0.09, -0.09]) for (let k = 0; k < 10; k++) b.face([[0, STAR, z], star[k], star[k + 1]], [star[k][0], star[k][1] - STAR, z * 9]);
  b.setColor(0x9c1626).box(-0.62, -0.35, -0.62, 0.62, 0.42, 0.62).setColor(0xf1f1ec).box(-0.66, 0.42, -0.66, 0.66, 0.5, 0.66); // the stand
  return b.build({ uv: false });
}
// the presents round it: [x, z, size, colour, ribbon]
const GIFTS = [[1.25, 0.35, 0.52, 0xb5122a, 0xf0d070], [-0.35, 1.25, 0.42, 0x1d4fa8, 0xf2f2ee], [-1.1, -0.75, 0.48, 0x1f7a3d, 0xe04040], [0.75, 1.15, 0.34, 0xd9a11c, 0xb5122a]];
function presents() {
  const b = new MB();
  for (const [x, z, s, c, ribbon] of GIFTS) b.with(M4(x, 0, z, x * 2), () => {
    const h = s / 2, t = s * 0.8;
    b.setColor(c).box(-h, -0.25, -h, h, t, h).setColor(ribbon).box(-h - 0.01, -0.25, -0.05, h + 0.01, t + 0.01, 0.05).box(-0.05, -0.25, -h - 0.01, 0.05, t + 0.01, h + 0.01);
  });
  return b.build({ uv: false });
}
// the garland: round every tier on top of the boughs, a bulb every 0.42 m -> [x, y, z]
function garland(tiers) {
  const out = [];
  for (const { rim, sh } of tiers) {
    const n = Math.max(5, Math.round(2 * Math.PI * Math.hypot(rim[0][0], rim[0][2]) * 0.8 / 0.42));
    for (let i = 0; i < n; i++) {
      const a = i / n * rim.length, k = Math.floor(a), u = a - k, k1 = (k + 1) % rim.length, on = (j, c) => sh[j][c] + (rim[j][c] - sh[j][c]) * 0.72;
      const q = [0, 1, 2].map((c) => on(k, c) + (on(k1, c) - on(k, c)) * u), out1 = 1 + 0.07 / (Math.hypot(q[0], q[2]) || 1);
      out.push([q[0] * out1, q[1] + 0.06, q[2] * out1]);
    }
  }
  return out;
}
// the garlands' colours: warm white, the lot, blue and yellow
const STRINGS = [[[1, 0.7, 0.34]], [[1, 0.16, 0.08], [1, 0.62, 0.12], [0.2, 1, 0.3], [0.2, 0.42, 1]], [[0.16, 0.4, 1], [1, 0.74, 0.1]]];

export function createHolidays({ scene, trees, heightAt, debris = null }) {
  const firs = trees.items.filter((it) => it.variant === 'xmas'), tiers = spruceTiers(TREE);
  const root = Object.assign(new THREE.Group(), { name: 'holidays' }), snow = createSnowfall({ scene: root });
  for (const it of firs) it.stand = 0.65 * SKIRT * it.s; // how high its foot goes when it lies (its lower boughs bend)
  getDaylight()?.setClouds(CLOUDS);
  // ---- baubles, star, stand and presents of the firs in reach
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.45 });
  const mesh = (g, name) => Object.assign(new THREE.InstancedMesh(g, mat, Math.max(1, firs.length)), { name, count: 0, frustumCulled: false, receiveShadow: true });
  const decor = mesh(decorations(tiers), 'fir decorations'), gifts = mesh(presents(), 'fir presents');
  const m4 = new THREE.Matrix4(), v = new THREE.Vector3(), q4 = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), s3 = new THREE.Vector3();
  const pose = (it) => m4.compose(v.set(it.x, it.y, it.z), q4.setFromEuler(e.set(it.rx, it.ry, it.rz)), s3.setScalar(it.s)); // as trees.js poses it
  // ---- the garlands and their light on the ground
  const G = [...garland(tiers), [0, STAR, 0]], per = G.length, n = firs.length * per;
  const P = { position: new Float32Array(n * 3), tint: new Uint8Array(n * 3), phase: new Uint8Array(n), size: new Float32Array(n) };
  const Q = { position: new Float32Array(firs.length * 12), uv: new Int8Array(firs.length * 8), tint: new Uint8Array(firs.length * 12) }, idx = [];
  firs.forEach((it, i) => {
    const S = STRINGS[i % STRINGS.length], M = pose(it).clone();
    G.forEach((g, k) => {
      const o = i * per + k, star = k === per - 1;
      v.set(...g).applyMatrix4(M).toArray(P.position, o * 3);
      P.tint.set((star ? [1, 0.72, 0.25] : S[k % S.length]).map((c) => c * 255), o * 3);
      P.phase[o] = star ? 40 : S.length > 1 ? k % S.length / S.length * 255 : k * 97 % 256; // one colour after the other, or all over the place
      P.size[o] = (star ? 1.7 : 0.34) * it.s;
    });
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b], k) => { // laid on the slope, over the kerbs
      const x = it.x + a * 5.5 * it.s, z = it.z + b * 5.5 * it.s;
      Q.position.set([x, heightAt(x, z) + 0.21, z], (i * 4 + k) * 3); Q.uv.set([a, b], (i * 4 + k) * 2); Q.tint.set([255, 190, 120], (i * 4 + k) * 3);
    });
    idx.push(...[0, 2, 1, 0, 3, 2].map((k) => i * 4 + k));
  });
  const geometry = (A) => {
    const g = new THREE.BufferGeometry(); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
    for (const [k, a] of Object.entries(A)) g.setAttribute(k, new THREE.BufferAttribute(a, a.length / (A.position.length / 3), k === 'tint' || k === 'phase'));
    return g;
  };
  const U = { uTime: { value: 0 }, uNight: { value: 1 }, uPx: { value: 400 }, uReach: { value: 900 }, uMin: { value: 2.5 }, uMax: { value: 120 } }, uPool = { value: 0 };
  const light = (Type, g, name, uniforms, vertexShader, fragmentShader, defines = {}) => {
    const material = new THREE.ShaderMaterial({ name, defines, uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...uniforms }, vertexShader, fragmentShader, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true, toneMapped: false });
    const o = Object.assign(new Type(g, material), { name, frustumCulled: false, matrixAutoUpdate: false, renderOrder: 3 });
    o.userData.treatAsOpaque = true; // the AO pass would draw it a second time
    return o;
  };
  const bulbs = light(THREE.Points, geometry(P), 'fir lights', U, GLOW_VERT, GLOW_FRAG, { TWINKLE: '' });
  const pools = light(THREE.Mesh, geometry(Q).setIndex(idx), 'fir light pools', { uNight: uPool, uReach: U.uReach }, POOL_VERT, POOL_FRAG);
  const px = new THREE.Vector2();
  bulbs.onBeforeRender = (renderer) => { const h = renderer.getRenderTarget()?.height ?? renderer.getDrawingBufferSize(px).y; U.uPx.value = h / 2; U.uMin.value = 2.5 * h / 900; U.uMax.value = 120 * h / 900; };
  root.add(decor, gifts, bulbs, pools); scene.add(root);

  const byZ = new Map(); for (const it of firs) for (const k of [-1, 0, 1]) byZ.set(Math.round(it.z / 8) + k, it); // APART along the street: one to a key
  function aside(q, tx, tz) { // a smooth bow, 5 m before the fir to 5 m past it, that clears its boughs beside it
    const it = byZ.get(Math.round(q.z / 8)); if (!it || it.broken) return;
    const dx = q.x - it.x, dz = q.z - it.z, a = dx * tx + dz * tz, l = dz * tx - dx * tz;
    const push = a * a < 25 ? SKIRT * it.s * (0.5 + 0.5 * Math.cos(a * Math.PI / 5)) - Math.abs(l) : 0;
    if (push > 0) { const k = l < 0 ? -push : push; q.x -= tz * k; q.z += tx * k; }
  }
  const down = new Set(), at = new THREE.Vector3(Infinity, 0, 0); // down: the firs that were knocked over
  let reach = 180, tilt = 0;
  function dress(cam) { // the decorations of the firs in reach, again when the eye has moved 10 m or a fir is falling
    let sum = 0; for (const it of down) sum += it.rx;
    if (at.distanceToSquared(cam) < 100 && sum === tilt) return;
    at.copy(cam); tilt = sum; decor.count = gifts.count = 0;
    for (const it of firs) if (Math.hypot(it.x - cam.x, it.z - cam.z) < reach) { decor.setMatrixAt(decor.count++, pose(it)); if (!it.broken) gifts.setMatrixAt(gifts.count++, m4); }
    for (const m of [decor, gifts]) { m.visible = m.count > 0; m.instanceMatrix.needsUpdate = true; }
  }
  function fell(it, i) {
    down.add(it);
    bulbs.geometry.attributes.size.array.fill(0, i * per, (i + 1) * per); bulbs.geometry.attributes.size.needsUpdate = true;
    pools.geometry.attributes.tint.array.fill(0, i * 12, (i + 1) * 12); pools.geometry.attributes.tint.needsUpdate = true;
    const vx = 8 * Math.sin(it.ry), vz = 8 * Math.cos(it.ry); // the way it falls
    debris?.shards(it.x, it.y + 2.2 * it.s, it.z, vx * 0.5, 3, vz * 0.5, 26, BALLS.map((c) => hexLin(c)), 0.06, 0.15, 7, 0.9, 60);
    for (const [x, z, w, c] of GIFTS) debris?.piece(it.x + x * it.s, it.y + 0.4, it.z + z * it.s, w * it.s, w * it.s * 0.8, w * it.s, hexLin(c), vx, 5, vz, 6);
  }
  function view(camera) {
    const k = nightFactor(); U.uNight.value = 0.95 + 0.9 * k; uPool.value = 0.13 * k; pools.visible = k > 0.1;
    dress(camera.position);
  }
  return {
    root, firs, snow, aside,
    update(dt, camera) { U.uTime.value += dt; snow.update(dt, camera); firs.forEach((it, i) => { if (it.broken && !down.has(it)) fell(it, i); }); view(camera); },
    view(camera) { snow.view(); view(camera); },
    setQuality(q) { const [a, b, c] = QUALITY[q] ?? QUALITY.high; reach = a; U.uReach.value = b; snow.setDetail(c); at.x = Infinity; },
    stats: () => ({ firs: firs.length, down: down.size, bulbs: n, dressed: decor.count }),
  };
}
