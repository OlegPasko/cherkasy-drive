// Headless checks that no house stands on a carriageway: tools/cherkasy/fit_roads.mjs on small made-up streets (a line
// off a wall, a lane narrower than its class, a cut corner, a shed that goes, an archway, a canopy, a road into a hall),
// the archways world/buildings.js opens, and the compiled map itself, road by road (public/assets/cherkasy/map.json and
// map_buildings.json). A building a hand-built site replaces is the site's own business.
//   node tests/roadclear.test.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { fitRoads } from '../tools/cherkasy/fit_roads.mjs';
import { pointInRing, distToSegment, GridIndex, boundsOf, ringArea } from '../tools/cherkasy/geom2d.mjs';
import { createCollisionWorld } from '../src/world/collision.js';
import { buildBuildings } from '../src/world/buildings.js';

let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) fails++; };
const box = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
let nid = 1;
const road = (cls, w, ...P) => ({ id: nid++, cls, kind: 'm', w, P: P.map((p) => [...p]), raw: P.map((p) => [...p]), nodes: P.map(() => nid++), br: 0, tunnel: 0 });
const bld = (ring, o = {}) => ({ id: nid++, ring, holes: [], area: ringArea(ring), k: 'house', solid: true, arch: false, ...o });
const wall = (R, x, z) => { let d = Infinity; R.forEach((a, i) => { const b = R[(i + 1) % R.length]; d = Math.min(d, distToSegment(x, z, a[0], a[1], b[0], b[1])); }); return pointInRing(R, x, z) ? -d : d; };
const least = (r, R) => { let m = Infinity; for (let i = 1; i < r.P.length; i++) for (let t = 0; t <= 1; t += 0.02) m = Math.min(m, wall(R, r.P[i - 1][0] + (r.P[i][0] - r.P[i - 1][0]) * t, r.P[i - 1][1] + (r.P[i][1] - r.P[i - 1][1]) * t)); return m; };

{ // one house 2.4 m from the middle of a 6.5 m street: the line bends round it, the width stays
  const r = road('residential', 6.5, [-60, 0], [0, 0], [60, 0]), h = bld(box(-6, 2.4, 6, 12)), { edits } = fitRoads([r], [h]);
  ok(r.w === 6.5 && least(r, h.ring) > 3.25 && !edits.size, `a street a metre off a house is moved off it (${least(r, h.ring).toFixed(2)} m, still ${r.w} m wide)`);
  ok(Math.abs(r.P[0][1]) < 0.2 && Math.abs(r.P.at(-1)[1]) < 0.2, 'its far ends stay where they were');
}
{ // houses on both sides, 5.4 m apart: narrower, in the middle
  const r = road('residential', 6.5, [-40, 0.6], [40, 0.6]), a = bld(box(-10, 3, 10, 12)), b = bld(box(-10, -12, 10, -2.4)), { edits } = fitRoads([r], [a, b]);
  ok(r.w <= 5 && r.w >= 4.5 && least(r, a.ring) > r.w / 2 && least(r, b.ring) > r.w / 2 && !edits.size, `between two houses it is narrower (${r.w} m of 5.4)`);
}
{ // a shared node: both roads keep meeting
  const r = road('residential', 6.5, [-40, 0], [0, 0]), q = road('service', 4.5, [0, 0], [0, -40]); q.nodes[0] = r.nodes[1];
  fitRoads([r, q], [bld(box(-8, 2.2, 8, 12))]);
  ok(Math.hypot(r.P.at(-1)[0] - q.P[0][0], r.P.at(-1)[1] - q.P[0][1]) < 1e-9 && r.P.at(-1)[1] < -0.3, 'a junction moves as one point');
}
{ // a tight place on a long driveway: only that stretch is narrow
  const r = road('service', 4.5, [-100, 0], [100, 0]), L = [r], a = bld(box(-3, 1.6, 3, 8)), b = bld(box(-3, -8, 3, -1.6)); fitRoads(L, [a, b]);
  ok(L.length === 3 && L.filter((q) => q.w === 4.5).length === 2 && Math.min(...L.map((q) => q.w)) >= 2.8, `a long driveway is narrow at the tight place only (${L.map((q) => q.w).join(' / ')} m)`);
}
{ // too tight for the least width: a house loses its corner, a shed goes
  const r = road('residential', 6.5, [-40, 0], [40, 0]), a = bld(box(-10, 1.9, 10, 12)), b = bld(box(-9, -10, 9, -1.9)), s = bld(box(20, -1.4, 24, 1.4), { k: 'shed' });
  const { edits } = fitRoads([r], [a, b, s]), ea = edits.get(a);
  ok(ea?.ring && ea.lost < 0.1 && least(r, ea.ring) >= r.w / 2, `a house corner in the way is cut back (${(ea?.lost * 100).toFixed(1)} % of it)`);
  ok(edits.get(s)?.drop, 'a shed in the middle of the street goes');
}
{ // through a block, under a small shed, into a hall
  const r = road('service', 4.5, [0, -30], [0, 30]), a = bld(box(-30, -7, 30, 7), { k: 'apt', arch: true }), { edits } = fitRoads([r], [a]), e = edits.get(a);
  ok(e?.arch?.length === 1 && e.arch[0][1] < -7 && e.arch[0][3] > 7 && Math.abs(e.arch[0][4] - 5) < 0.01, `a road through a block gives it an archway (${e?.arch?.[0].map((v) => +v.toFixed(1)).join(' ')})`);
  const q = road('service', 3.6, [0, -30], [0, 30]), c = bld(box(-3, -3, 3, 3)), E = fitRoads([q], [c]).edits;
  ok(E.get(c)?.canopy, 'a small house over a driveway becomes a canopy');
  const t = road('service', 4.5, [0, -30], [0, 0]), g = bld(box(-20, -10, 20, 10), { k: 'indus', arch: true }), G = fitRoads([t], [g]).edits;
  ok(!G.size && t.P.at(-1)[1] <= -9.9, `a road into a hall ends at its wall (z ${t.P.at(-1)[1].toFixed(1)})`);
}

// ---- the archway in the generated building
{
  const cw = createCollisionWorld({ terrain: () => 0 }), S = { box: cw.box, prism: (P, y0, a, bx, bz, kind, fl) => cw.prism(P, y0, a, bx, bz, kind, fl), cyl: cw.cyl };
  const ring = [[-30, -7], [2, -7], [30, -7], [30, 7], [-30, 7]]; // (a corner of the outline on the passage's axis, as mapped in OSM)
  const b = { id: 777, p: ring.flat(), k: 'apt', lv: 9, arch: [2, -9, 2, 9, 5] };
  const res = buildBuildings({ map: { buildings: [b] }, solids: S, heightAt: () => 0, plus: true });
  let free = true; for (let z = -8; z <= 8; z += 0.5) for (const x of [-0.4, 2, 4.4]) for (const y of [0.3, 1.5, 3]) if (cw.inside(x, y, z)) free = false;
  ok(free, 'the passage is free from wall to wall');
  ok(cw.inside(2, 8, 0) && cw.inside(-10, 1, 0) && cw.inside(20, 1, 0), 'over it and beside it the block is solid');
  let area = 0; for (let x = -29.5; x < 30; x += 1) for (let z = -6.5; z < 7; z += 1) if (cw.inside(x, 1, z)) area++;
  ok(Math.abs(area - (840 - 70)) < 20, `the ground floor is whole but for the passage (${area} of 840 m2)`);
  ok(res.stats.arches === 1, 'the generator counts it');
  const g = [...res.tiles.values()].map((t) => t.fac.build()).find(Boolean), P = g.attributes.position; let low = 0;
  for (let i = 0; i < P.count; i++) if (P.getX(i) > -0.3 && P.getX(i) < 4.3 && Math.abs(Math.abs(P.getZ(i)) - 7) < 0.1 && P.getY(i) < 2.5) low++;
  ok(low === 0, 'no wall is drawn across it');
}

// ---- the compiled map
{
  const A = new URL('../public/assets/cherkasy/', import.meta.url), map = JSON.parse(readFileSync(new URL('map.json', A))), B = JSON.parse(readFileSync(new URL('map_buildings.json', A)));
  const site = new Set(), dir = new URL('../src/world/cherkasy/', import.meta.url);
  for (const f of readdirSync(dir)) if (f.endsWith('.js')) for (const m of readFileSync(new URL(f, dir), 'utf8').matchAll(/\b\d{7,11}\b/g)) site.add(+m[0]);
  const pairs = (p) => { const o = []; for (let i = 0; i < p.length; i += 2) o.push([p[i], p[i + 1]]); return o; };
  const L = B.filter((b) => b.k !== 'roof' && b.bt !== 'carport' && !b.mh && !site.has(b.id)).map((b) => ({ ...b, ring: pairs(b.p), hs: (b.holes ?? []).map(pairs) })), idx = new GridIndex(32);
  L.forEach((b, i) => { const q = boundsOf(b.ring); idx.insert(q.x0, q.z0, q.x1, q.z1, i); });
  const CAR = /^(trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|track|road|\w+_link)$/, R = map.region;
  const inArch = (b, x, z) => { for (let k = 0; k < (b.arch?.length ?? 0); k += 5) { const [x0, z0, x1, z1, w] = b.arch.slice(k, k + 5), l = Math.hypot(x1 - x0, z1 - z0), ux = (x1 - x0) / l, uz = (z1 - z0) / l, s = (x - x0) * ux + (z - z0) * uz, o = (z - z0) * ux - (x - x0) * uz; if (s > -0.1 && s < l + 0.1 && Math.abs(o) <= w / 2 + 0.05) return true; } return false; };
  const bad = new Map(); let km = 0;
  for (const r of map.roads) {
    if (!(r.k === 'm' || r.k === 'd') || !CAR.test(r.c) || r.br) continue;
    const p = r.p, hw = r.w / 2 - 0.3; // (the file's coordinates are rounded to 0.1 m)
    for (let i = 2; i < p.length; i += 2) {
      const dx = p[i] - p[i - 2], dz = p[i + 1] - p[i - 1], l = Math.hypot(dx, dz) || 1, n = Math.max(1, Math.round(l / 1.5)); km += l / 1000;
      for (let k = 0; k <= n; k++) for (let j = -2; j <= 2; j++) {
        const f = Math.max(i === 2 ? 0.2 / l : 0, Math.min(i === p.length - 2 ? 1 - 0.2 / l : 1, k / n)); // (and at the way's own ends: it may stop at a wall)
        const x = p[i - 2] + dx * f - dz / l * hw * j / 2, z = p[i - 1] + dz * f + dx / l * hw * j / 2;
        if (x < R.x0 || x > R.x1 || z < R.z0 || z > R.z1) continue;
        idx.query(x, z, 0, (q) => { const b = L[q]; if (pointInRing(b.ring, x, z) && !b.hs.some((h) => pointInRing(h, x, z)) && !inArch(b, x, z)) bad.set(b, [r.c, r.n ?? '', Math.round(x), Math.round(z)]); });
      }
    }
  }
  for (const [b, w] of [...bad].slice(0, 12)) console.log('     ', b.id, b.k, b.lv, b.name ?? '', ...w);
  ok(bad.size === 0, `${bad.size} generated buildings on ${km.toFixed(0)} km of carriageways`);
  const arches = B.filter((b) => b.arch);
  ok(arches.length > 50 && arches.every((b) => b.arch.length % 5 === 0 && b.arch.every(Number.isFinite)), `${arches.length} buildings have ${arches.reduce((n, b) => n + b.arch.length / 5, 0)} archways`);
}
console.log(fails ? `\n${fails} FAILED` : '\nall ok');
process.exit(fails ? 1 : 0);
