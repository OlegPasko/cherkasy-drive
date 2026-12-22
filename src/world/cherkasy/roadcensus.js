// What stands in the way: every road of the map is walked in 1.5 m steps over its whole width against the finished
// collision world, so a house corner, a tree, a lamp or a fence on a carriageway shows up wherever it came from (the
// map's data, a hand-built site, a generated layer). For tests and tools only: city.js loads it on demand.
//   world.cherkasy.roadCensus() -> Promise<{ ms, km, pathKm, samples, list, by, inside }>
//     list: one entry per solid found: { id, kind, on ('road' | 'path'), into (m from the edge of the carriageway),
//       n (samples), x, z, cls, w, name, box [x0, y0, z0, x1, y1, z1], of (the building's 'kind|name|id', a fence or '') }
//     by: { 'road wall': n, ... } counts by where and kind
//     inside: [{ what ('tree' | 'fence' | 'prop'), kind, x, z, deep (m from the nearest wall), of }]: what stands inside a
//       house, more than 0.4 m from its walls
//   The surfaces a road rides on or under (bridge decks, piers, embankments, canopies) are not counted. Footways are
//   walked along their middle only: 0.4 m each side.
const DRIVE = new Set(['trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'track', 'primary_link', 'secondary_link', 'tertiary_link', 'trunk_link', 'road']);
const FOOT = new Set(['footway', 'path', 'pedestrian', 'cycleway']);
const CARRY = new Set(['bridge', 'pier', 'bank', 'deck', 'roof', 'awning', 'ramp', 'ledge']);

export function roadCensus(world, { step = 1.5 } = {}) {
  const col = world.collision, map = world.cherkasy.map, R = map.region, t0 = performance.now(), hits = new Map();
  let samples = 0, km = 0, pathKm = 0;
  const probe = (x, z, r, on, into) => {
    const y = col.terrainHeight(x, z); samples++;
    for (const h of [0.6, 1.5]) {
      const id = col.solidAt(x, y + h, z); if (id < 0 || CARRY.has(col.kindOf(id))) continue;
      const key = on + id, e = hits.get(key) ?? hits.set(key, { id, kind: col.kindOf(id), on, into: -1, n: 0 }).get(key);
      e.n++; if (into > e.into) Object.assign(e, { into: +into.toFixed(2), x: +x.toFixed(1), z: +z.toFixed(1), cls: r.c, w: r.w, name: r.n ?? '' });
      return;
    }
  };
  for (const r of map.roads) {
    const drive = DRIVE.has(r.c) && r.k !== 'x', foot = !drive && FOOT.has(r.c) && r.k !== 'x';
    if ((!drive && !foot) || r.br) continue;
    const p = r.p, hw = drive ? r.w / 2 : 0.4;
    for (let i = 2; i < p.length; i += 2) {
      const ax = p[i - 2], az = p[i - 1], dx = p[i] - ax, dz = p[i + 1] - az, L = Math.hypot(dx, dz); if (L < 0.3) continue;
      if (drive) km += L / 1000; else pathKm += L / 1000;
      const ux = dx / L, uz = dz / L, n = Math.max(1, Math.round(L / step)), m = Math.max(1, Math.ceil((2 * hw - 0.4) / 0.7));
      for (let k = 0; k <= n; k++) {
        const cx = ax + dx * k / n, cz = az + dz * k / n; if (cx < R.x0 || cx > R.x1 || cz < R.z0 || cz > R.z1) continue;
        for (let j = 0; j <= m; j++) { const o = (hw - 0.2) * (2 * j / m - 1); probe(cx - uz * o, cz + ux * o, r, drive ? 'road' : 'path', hw - Math.abs(o)); }
      }
    }
  }
  // whose it is: the building it stands in, else a fence
  const F = world.footprints ?? [], cells = new Map(), C = 64, key = (i, j) => i * 65536 + j;
  F.forEach((f, i) => { let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (const [x, z] of f.poly) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } for (let a = Math.floor(x0 / C); a <= Math.floor(x1 / C); a++) for (let b = Math.floor(z0 / C); b <= Math.floor(z1 / C); b++) (cells.get(key(a, b)) ?? cells.set(key(a, b), []).get(key(a, b))).push(i); });
  const inPoly = (P, x, z) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [ax, az] = P[i], [bx, bz] = P[j]; if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) c = !c; } return c; };
  const list = [...hits.values()], by = {};
  for (const e of list) {
    const b = col.bounds(e.id); e.box = [b.x0, b.y0, b.z0, b.x1, b.y1, b.z1].map((v) => +v.toFixed(1));
    const f = (cells.get(key(Math.floor(e.x / C), Math.floor(e.z / C))) ?? []).map((i) => F[i]).find((q) => inPoly(q.poly, e.x, e.z));
    e.of = f ? `${f.kind}|${f.name ?? ''}|${f.id ?? ''}` : world.cherkasy.fences?.owns?.(e.id) ? 'fence' : '';
    const k = `${e.on} ${e.of === 'fence' ? 'fence' : e.kind}`; by[k] = (by[k] ?? 0) + 1;
  }
  list.sort((a, b) => b.into - a.into);
  // what stands inside a house: trees, fences, street props
  const deepIn = (x, z) => { for (const i of cells.get(key(Math.floor(x / C), Math.floor(z / C))) ?? []) { const f = F[i]; if (f.kind === 'roof' || !inPoly(f.poly, x, z)) continue; let d = Infinity; f.poly.forEach(([ax, az], k) => { const [bx, bz] = f.poly[(k + 1) % f.poly.length], dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))); d = Math.min(d, Math.hypot(x - ax - dx * t, z - az - dz * t)); }); if (d > 0.4) return { deep: +d.toFixed(2), of: `${f.kind}|${f.name ?? ''}|${f.id ?? ''}` }; } return null; };
  const inside = [], put = (what, kind, x, z) => { const q = deepIn(x, z); if (q) inside.push({ what, kind, x: +x.toFixed(1), z: +z.toFixed(1), ...q }); }, bb = {};
  for (let id = 0; id < col.count; id++) {
    const tree = col.kindOf(id) === 'tree'; if (!tree && !world.cherkasy.fences?.owns?.(id)) continue;
    col.bounds(id, bb); put(tree ? 'tree' : 'fence', col.kindOf(id), (bb.x0 + bb.x1) / 2, (bb.z0 + bb.z1) / 2);
  }
  for (const q of world.street?.props() ?? []) if (q.alive) put('prop', q.kind, q.x, q.z);
  return { ms: Math.round(performance.now() - t0), km: Math.round(km), pathKm: Math.round(pathKm), samples, list, by, inside };
}
