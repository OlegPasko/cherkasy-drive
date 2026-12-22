// Headless checks of the winter holidays (src/world/cherkasy/holidays.js, src/world/snowfall.js): the days they last, by
// the calendar in Kyiv; where the firs stand on the real map; what hangs on them; people walk round them; one that is
// rammed goes over whole, dark, without its presents; the snow; the paler sky.
//   node tests/holidays.test.mjs
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { isHoliday, firSpots, createHolidays } from '../src/world/cherkasy/holidays.js';
import { createSnowfall } from '../src/world/snowfall.js';
import { createHeightField } from '../src/world/cherkasy/ground.js';
import { treeSpots, footprintRaster } from '../src/world/cherkasy/greenery.js';
import { createTreeBreaker } from '../src/world/cherkasy/treebreak.js';
import { createCollisionWorld } from '../src/world/collision.js';
import { createPolyMask } from '../src/npc/people/mask.js';
import { createDetours } from '../src/npc/people/detour.js';
import { ringPts } from '../src/world/cherkasy/geo.js';
import { buildTrees } from '../src/world/trees.js';
import { RECIPES, spruceTiers } from '../src/world/nature/treegeo.js';
import { createDaylight } from '../src/render/daylight.js';

let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) fails++; };
const SKIRT = RECIPES.xmas.W / 2 * 1.1;

// ---- the days: 22 December to 7 January, both included, in Kyiv (UTC+2 in winter), whatever the player's own clock
{
  const at = (s) => isHoliday(new Date(s));
  ok(!at('2026-12-21T21:59:59Z') && at('2026-12-21T22:00:00Z'), 'on from midnight, 22 December, in Kyiv');
  ok(at('2027-01-07T21:59:59Z') && !at('2027-01-07T22:00:00Z'), 'on to the end of 7 January, off from the 8th');
  ok(at('2026-12-31T23:00:00Z') && at('2027-01-01T10:00:00Z') && at('2027-12-25T12:00:00Z') && at('2028-01-03T12:00:00Z'), 'over New Year, and again the next year');
  ok(!at('2026-07-04T12:00:00Z') && !at('2026-12-05T12:00:00Z') && !at('2027-01-20T12:00:00Z') && !at('2027-11-25T12:00:00Z'), 'not in July, early December, late January or November');
  const q = (s) => new URLSearchParams(s);
  ok(isHoliday(new Date('2026-07-04T12:00:00Z'), q('holiday')) && !isHoliday(new Date('2026-12-25T12:00:00Z'), q('noholiday')) && isHoliday(new Date('2026-12-25T12:00:00Z'), q('nosound')), '?holiday and ?noholiday override the date');
}

// ---- where the firs stand
const dir = new URL('../public/assets/cherkasy/', import.meta.url), json = (f) => JSON.parse(readFileSync(new URL(f, dir)));
const map = json('map.json'), street = json('map_street.json'), buf = readFileSync(new URL('dem.bin', dir));
map.buildings = json('map_buildings.json');
const hf = createHeightField(map, new Int16Array(buf.buffer, buf.byteOffset, buf.length / 2)), asphalt = createPolyMask(map.asphalt), onAsphalt = (x, z) => asphalt.has(x, z);
const footprints = map.buildings.map((b) => ({ poly: ringPts(b.p), kind: b.k }));
const spots = treeSpots({ map, ground: { heightAt: hf.heightAt, onAsphalt, isWater: () => false }, footprints, occ: footprintRaster(footprints, map.region) });
const t0 = performance.now(), firs = firSpots({ map, spots, onAsphalt, street }), ms = performance.now() - t0;
{
  ok(firs.length > 70 && firs.length < 130 && firs.every((s) => s.variant === 'xmas' && s.sc >= 0.79 && s.sc <= 1.17), `${firs.length} firs on бульвар Шевченка`);
  ok(ms < 120, `found in ${ms.toFixed(0)} ms`);
  const Z = firs.map((s) => s.z).sort((a, b) => a - b), gap = Z.slice(1).map((z, i) => [z - Z[i], Z[i]]);
  ok(Math.min(...gap.map((g) => g[0])) >= 40, 'never closer than 40 m along the street');
  const mid = gap.filter(([, z]) => z > -700 && z < 1500);
  ok(mid.length > 25 && Math.max(...mid.map((g) => g[0])) < 160, `through the centre there is always one ahead (${mid.length + 1} firs, at most ${Math.max(...mid.map((g) => g[0])).toFixed(0)} m apart)`);
  const ring = Array.from({ length: 32 }, (_, k) => [Math.cos(k * Math.PI / 16), Math.sin(k * Math.PI / 16)]);
  ok(!firs.some((s) => ring.some(([c, q]) => [0.5, 0.97].some((r) => onAsphalt(s.x + c * r * SKIRT * s.sc, s.z + q * r * SKIRT * s.sc)))), 'no bough over a carriageway');
  const near = (list, s, d) => list.some((p) => p !== s && Math.hypot(p.x - s.x, p.z - s.z) < d);
  ok(!firs.some((s) => near(spots, s, SKIRT * s.sc + 1.9)), 'clear of the trunks of the other trees');
  const props = [[street.benches, 3], [street.lamps, 3], [street.cross, 3], [street.stops, 3], [street.bins, 2]].flatMap(([l, n]) => { const o = []; let x = 0, z = 0; for (let i = 0; i < l.length; i += n) o.push({ x: (x += l[i]) / 10, z: (z += l[i + 1]) / 10 }); return o; });
  ok(!firs.some((s) => near(props, s, SKIRT * s.sc + 0.65)), 'clear of the benches, bins, lamps, signs and stops');
  const seg = (s, ax, az, bx, bz) => { const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((s.x - ax) * dx + (s.z - az) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(s.x - ax - dx * t, s.z - az - dz * t); };
  const inWay = firs.filter((s) => map.roads.some(({ k, p }) => k !== 'm' && p.some((_, i) => i % 2 === 0 && i > 1 && Math.abs(p[i] - p[i - 2]) > Math.abs(p[i + 1] - p[i - 1]) && seg(s, p[i - 2], p[i - 1], p[i], p[i + 1]) < SKIRT * s.sc + 0.8)));
  ok(!inWay.length, `none in the way of a footpath across the promenade${inWay.length ? ' ' + JSON.stringify(inWay[0]) : ''}`);
  ok(firSpots({ map, spots, onAsphalt }).length > 70, 'without the street data (a slow link) there are firs all the same');
}

// ---- the decorations, on the trees round (-50, 400)
const scene = new THREE.Group(), here = [...spots, ...firs].filter((s) => Math.hypot(s.x + 50, s.z - 400) < 260).map((s) => ({ ...s, y: hf.heightAt(s.x, s.z) + 0.15 }));
const trees = buildTrees({ scene, spots: here, heightAt: hf.heightAt }), flown = { shards: 0, piece: 0 };
const H = createHolidays({ scene, trees, heightAt: hf.heightAt, debris: { shards: () => flown.shards++, piece: () => flown.piece++ } });
const mesh = (name) => H.root.children.find((m) => m.name === name), cam = new THREE.PerspectiveCamera(), T = RECIPES.xmas;
const decor = mesh('fir decorations'), gifts = mesh('fir presents'), bulbs = mesh('fir lights'), pools = mesh('fir light pools');
{
  ok(H.firs.length > 4 && H.firs.every((it) => it.stand > 0) && H.stats().bulbs === bulbs.geometry.attributes.position.count, `${H.firs.length} firs dressed, ${H.stats().bulbs / H.firs.length} bulbs each`);
  // every bauble hangs under a branch tip of the mesh that is drawn
  const tips = spruceTiers(T).flatMap(({ rim }) => rim.filter((_, k) => k % 2 === 0)), near = new Set();
  const P = trees.variants?.xmas?.near.attributes.position; // absent when trees does not show its meshes: the tiers say the same
  if (P) for (let i = 0; i < P.count; i++) near.add([P.getX(i), P.getY(i), P.getZ(i)].map((v) => v.toFixed(3)).join());
  ok(tips.length === T.tiers * T.sides / 2 && (!P || tips.every((t) => near.has(t.map((v) => v.toFixed(3)).join()))), 'the tips are the mesh’s own');
  decor.geometry.computeBoundingBox(); const b = decor.geometry.boundingBox;
  ok(b.max.y > T.H + 0.5 && b.max.y < T.H + 0.8 && b.min.y > -0.5 && Math.max(b.max.x, -b.min.x, b.max.z, -b.min.z) < SKIRT * 1.12, `from the stand to the star, inside the boughs (${b.min.y.toFixed(2)} .. ${b.max.y.toFixed(2)} m)`);
  const count = (g) => g.attributes.position.count / 3;
  ok(count(decor.geometry) < 9000 && count(gifts.geometry) < 400, `${count(decor.geometry)} + ${count(gifts.geometry)} triangles to a fir`);
  const B = bulbs.geometry.attributes.position, it = H.firs[0]; let out = 0;
  for (let i = 0; i < H.stats().bulbs / H.firs.length; i++) if (Math.hypot(B.getX(i) - it.x, B.getZ(i) - it.z) > SKIRT * it.s * 1.05 || B.getY(i) < it.y + 0.2 * it.s || B.getY(i) > it.y + (T.H + 0.6) * it.s) out++;
  ok(!out, 'the garland is on its tree');
  // only the firs in reach are dressed, fewer on a lower level
  cam.position.set(it.x, it.y + 2, it.z); H.update(0.016, cam);
  const inR = (r) => H.firs.filter((f) => Math.hypot(f.x - it.x, f.z - it.z) < r).length, high = decor.count;
  ok(high === inR(180) && gifts.count === high, `dressed within 180 m (${high})`);
  const share = H.snow.mesh.geometry.drawRange.count; H.setQuality('low'); H.update(0.016, cam);
  ok(decor.count === inR(80) && decor.count < high && H.snow.mesh.geometry.drawRange.count < share, `within 80 m at the low level (${decor.count}), and a lighter snow`);
  H.setQuality('high'); H.update(0.016, cam);
}

// ---- people walk round a fir (npc/people/detour.js, wired as in city.js: its boughs reach further than its trunk
// collides); one that is rammed
{
  const cw = createCollisionWorld({ terrain: hf.heightAt }), trunks = new Map();
  trees.addSolids((c) => trunks.set(c.item, cw.cyl(c.x, c.z, c.y0, c.y1, c.r, c.r, 'tree')));
  const br = createTreeBreaker({ scene, trees, collision: cw, trunks, debris: null }), it = H.firs[0], y0 = it.y, per = H.stats().bulbs / H.firs.length;
  const boughs = new Map(H.firs.map((t) => [trunks.get(t), t.skirt])), D = createDetours({ solids: cw, reach: (id) => boughs.get(id), heightAt: hf.heightAt, free: (x, z) => !onAsphalt(x, z) });
  // the promenade's own path along the row, 20 m to each side of the fir; the right of it (lat > 0) is -x
  const n = 17, P = { n, x: new Float32Array(n).fill(it.x), z: Float32Array.from({ length: n }, (_, k) => it.z + (k - 8) * 2.5), seg: new Float32Array(n).fill(2.5), road: new Uint8Array(n), lo: new Float32Array(n).fill(-1.65), hi: new Float32Array(n).fill(1.65) };
  const nearest = () => { let d = Infinity; for (const dir of [1, -1]) for (let want = -1.6; want < 1.7; want += 0.2) for (const w = { path: P, u: dir > 0 ? 0 : n - 1, dir, lat: want }; w.u >= 0 && w.u <= n - 1; w.u += dir * 0.02) { D.steer(w, want, 0.05); d = Math.min(d, Math.hypot(w.lat, P.z[0] + w.u * 2.5 - it.z)); } return d; };
  D.chart(P); const pass = nearest();
  ok(it.skirt === SKIRT * it.s && pass > it.skirt * 0.93, `people walk round it: ${pass.toFixed(2)} m from its trunk, its boughs reach ${it.skirt.toFixed(2)} m`);
  const hit = br.hit({ x: it.x - 2.5, y: it.y, z: it.z, fx: 1, fz: 0, hl: 2.85, hw: 1, v: { x: 20, y: 0, z: 0 } });
  for (let i = 0; i < 240; i++) { br.update(1 / 60); H.update(1 / 60, cam); }
  const size = bulbs.geometry.attributes.size.array, tint = pools.geometry.attributes.tint.array;
  ok(hit.n >= 1 && it.broken && it.rx > 1.55 && it.y > y0 + 1, `it goes over whole, stand and all (${it.rx.toFixed(2)} rad, its foot ${(it.y - y0).toFixed(2)} m up)`);
  ok(H.stats().down === 1 && size.subarray(0, per).every((v) => v === 0) && size[per] > 0 && tint.subarray(0, 12).every((v) => v === 0) && tint[12] > 0, 'its lights go out, the next one’s do not');
  ok(flown.shards === 1 && flown.piece === 4 && gifts.count === decor.count - 1, 'glass and presents fly, once');
  const m = new THREE.Matrix4(), up = new THREE.Vector3(); let lying = 0;
  for (let i = 0; i < decor.count; i++) { decor.getMatrixAt(i, m); if (up.setFromMatrixColumn(m, 1).normalize().y < 0.1) lying++; }
  ok(lying === 1, 'its baubles lie with it');
  ok(nearest() < 0.1, 'and people no longer walk round it');
  const other = trees.items.find((t) => t.variant !== 'xmas' && !t.broken && !t.hedge && t.s > 0.8);
  br.hit({ x: other.x - 2.5, y: other.y, z: other.z, fx: 1, fz: 0, hl: 2.85, hw: 1, v: { x: 20, y: 0, z: 0 } });
  for (let i = 0; i < 240; i++) br.update(1 / 60);
  ok(other.broken && other.rx > 1.35 && other.rx < 1.55 && br.stats().stumps >= 1, 'an ordinary tree still snaps off its stump');
}

// ---- the snow
{
  const S = createSnowfall({ scene: new THREE.Group(), count: 300 }), U = S.mesh.material.uniforms, c = new THREE.PerspectiveCamera();
  for (let i = 0; i < 60; i++) { c.position.x += 0.5; S.update(1 / 60, c); }
  ok(Math.abs(U.uCam.value.x - 30) < 1 && Math.abs(U.uTime.value - 1) < 1e-6, 'it knows how fast the eye moves (streaks at speed)');
  c.position.x += 5000; S.update(1 / 60, c); ok(U.uCam.value.x < 30, 'a teleport is not speed');
  S.view(); ok(U.uCam.value.length() === 0, 'the photo mode’s flakes hang still');
  S.setDetail(0.35); ok(S.mesh.geometry.drawRange.count === 105 * 6, 'a share of the flakes');
}

// ---- the sky: no clear blue over falling snow, whatever time of day is picked
{
  const D = createDaylight({ preset: 'day' }), clear = D.state.overcast; D.setClouds(0.4);
  const seen = ['morning', 'day', 'sunset', 'night'].map((p) => { D.setPreset(p, 0); return D.state.overcast; });
  D.setPreset('overcast', 0); const grey = D.state.overcast; D.setClouds(0); D.setPreset('day', 0);
  ok(clear < 0.1 && seen.every((v) => v >= 0.399 && v < 0.5) && grey > 0.5 && D.state.overcast < 0.1, `light clouds in every preset (${seen.map((v) => v.toFixed(2)).join(' ')}), an overcast one as it was, and clear again without them`);
}

console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
