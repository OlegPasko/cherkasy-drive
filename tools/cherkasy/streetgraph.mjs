// The street graph of the compiled map (map.json) for tools that lay routes: vertices where carriageways meet, edges as
// polylines. The map thins every road on its own, so the point two streets share is often gone from one of them; here both
// get it back (the same knitting the traffic's lane network does, src/npc/lanes.js).
//   buildGraph(map, { classes?, pad = 40 }) -> { V: [{ x, z, e: [edge ids] }], E: [{ id, a, b, p (flat polyline a -> b),
//     len, w, c, n, ow, br, svc }] }   only edges wholly inside map.region less `pad`; svc: a service road
//   makeRouter({ V, E }) -> { nearest(x, z) -> [vertex, distance], route(via, { cost?, open? }) -> { ids: [[edge, backwards]], log } }
//     via: [[x, z, along?], ...] junctions the closed route passes in this order (open: from the first to the last one; each snapped to the nearest vertex; the
//     cheapest way between two, never turning round at a via point); along: true – a spot on a street to drive along
//     (which way round a circle)
//   polylineOf(E, ids) -> { P (flat points of the closed line, the first not repeated), W, N, O, B, X } per segment: road
//     width, name, one-way, bridge, edge id
const hyp = Math.hypot;
const STREETS = /^(primary|secondary|tertiary|residential|unclassified|primary_link|secondary_link|tertiary_link|living_street|service)$/;

export function buildGraph(map, { classes = STREETS, pad = 40 } = {}) {
  const RG = map.region, inside = (x, z) => x > RG.x0 + pad && x < RG.x1 - pad && z > RG.z0 + pad && z < RG.z1 - pad;
  let roads = map.roads.filter((r) => r.k === 'm' && classes.test(r.c) && r.p.length >= 4).map((r) => ({ ...r, p: r.p.slice() }));
  const C = 40, grid = new Map(), key = (a, b) => (a + 4096) * 8192 + (b + 4096), cell = (v) => Math.floor(v / C);
  const put = (g, k, v) => { let b = g.get(k); if (!b) g.set(k, b = []); b.push(v); };
  roads.forEach((r, ri) => {
    for (let k = 0; k + 3 < r.p.length; k += 2) {
      const ax = r.p[k], az = r.p[k + 1], bx = r.p[k + 2], bz = r.p[k + 3], l = hyp(bx - ax, bz - az);
      if (l < 0.05) continue;
      const s = { ri, k, ax, az, ux: (bx - ax) / l, uz: (bz - az) / l, l, br: !!r.br };
      for (let a = cell(Math.min(ax, bx) - 0.5); a <= cell(Math.max(ax, bx) + 0.5); a++) for (let b = cell(Math.min(az, bz) - 0.5); b <= cell(Math.max(az, bz) + 0.5); b++) put(grid, key(a, b), s);
    }
  });
  const add = roads.map(() => []);
  // a street's end (or point) on another street's line
  roads.forEach((r, ri) => {
    for (let k = 0; k < r.p.length; k += 2) {
      if (r.br && k > 0 && k < r.p.length - 2) continue; // a bridge meets others only at its ends
      const x = r.p[k], z = r.p[k + 1];
      for (const S of grid.get(key(cell(x), cell(z))) || []) {
        if (S.br || (S.ri === ri && (S.k === k || S.k === k - 2))) continue;
        const dx = x - S.ax, dz = z - S.az, s = dx * S.ux + dz * S.uz;
        if (s > 0.05 && s < S.l - 0.05 && Math.abs(dx * S.uz - dz * S.ux) <= 0.4) add[S.ri].push([S.k, s, x, z]);
      }
    }
  });
  // two streets that cross with no point in common
  const seen = new Set();
  for (const g of grid.values()) {
    for (let a = 0; a < g.length; a++) for (let b = a + 1; b < g.length; b++) {
      const A = g[a], B = g[b];
      if (A.br || B.br || (A.ri === B.ri && Math.abs(A.k - B.k) <= 2)) continue;
      const id = `${A.ri}:${A.k}|${B.ri}:${B.k}`;
      if (seen.has(id)) continue; seen.add(id);
      const d = A.ux * B.uz - A.uz * B.ux; if (Math.abs(d) < 1e-6) continue;
      const dx = B.ax - A.ax, dz = B.az - A.az, s = (dx * B.uz - dz * B.ux) / d, t = (dx * A.uz - dz * A.ux) / d;
      if (!(s > 0.05 && s < A.l - 0.05 && t > 0.05 && t < B.l - 0.05)) continue;
      const x = A.ax + A.ux * s, z = A.az + A.uz * s;
      add[A.ri].push([A.k, s, x, z]); add[B.ri].push([B.k, t, x, z]);
    }
  }
  roads = roads.map((r, ri) => {
    const a = add[ri].sort((p, q) => p[0] - q[0] || p[1] - q[1]), P = [];
    for (let k = 0, j = 0; k < r.p.length; k += 2) { P.push(r.p[k], r.p[k + 1]); for (; j < a.length && a[j][0] === k; j++) P.push(a[j][2], a[j][3]); }
    return { ...r, p: P };
  });
  // vertices, merged within 0.45 m
  const vg = new Map(), V = [], vk = (a, b) => (a + 20000) * 65536 + (b + 20000);
  const vert = (x, z) => {
    const a = Math.floor(x / 0.5), b = Math.floor(z / 0.5);
    for (let i = a - 1; i <= a + 1; i++) for (let j = b - 1; j <= b + 1; j++) for (const v of vg.get(vk(i, j)) || []) if (hyp(V[v].x - x, V[v].z - z) < 0.45) return v;
    V.push({ x, z, n: 0, e: [] }); put(vg, vk(a, b), V.length - 1);
    return V.length - 1;
  };
  const paths = roads.map((r) => { const ids = []; for (let k = 0; k < r.p.length; k += 2) { const v = vert(r.p[k], r.p[k + 1]); if (ids.at(-1) !== v) ids.push(v); } return ids; });
  for (const ids of paths) ids.forEach((v, i) => { V[v].n += i === 0 || i === ids.length - 1 ? 1 : 2; });
  const E = [];
  paths.forEach((ids, ri) => {
    const r = roads[ri];
    for (let i = 1, st = 0; i < ids.length; i++) {
      if (i < ids.length - 1 && V[ids[i]].n === 2) continue;
      const pts = ids.slice(st, i + 1); st = i;
      if (!pts.every((v) => inside(V[v].x, V[v].z))) continue;
      const p = pts.flatMap((v) => [V[v].x, V[v].z]); let len = 0;
      for (let j = 2; j < p.length; j += 2) len += hyp(p[j] - p[j - 2], p[j + 1] - p[j - 1]);
      const e = { id: E.length, a: pts[0], b: pts.at(-1), p, len, w: r.w, c: r.c, n: r.n || '', ow: !!r.ow, br: !!r.br, svc: r.c === 'service' };
      E.push(e); V[e.a].e.push(e.id); V[e.b].e.push(e.id);
    }
  });
  return { V, E };
}

export function makeRouter({ V, E }) {
  const street = V.map((v) => v.e.some((k) => !E[k].svc));
  const nearest = (x, z) => { let b = -1, d = Infinity; V.forEach((v, i) => { if (!street[i]) return; const q = hyp(v.x - x, v.z - z); if (q < d) { d = q; b = i; } }); return [b, d]; };
  const nearestEdge = (x, z) => {
    let b = null, d = Infinity;
    for (const e of E) for (let i = 0; !e.svc && i + 3 < e.p.length; i += 2) {
      const ax = e.p[i], az = e.p[i + 1], ex = e.p[i + 2] - ax, ez = e.p[i + 3] - az, t = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1))), q = hyp(x - ax - ex * t, z - az - ez * t);
      if (q < d) { d = q; b = e; }
    }
    return [b, d];
  };
  const COST = (e) => e.len * (e.svc ? 20 : e.w < 6 ? 2 : e.w < 7 ? 1.25 : 1);
  function cheapest(a, b, last, cost) { // -> { cost, ids } or null; never back along the edge `last`
    if (a === b) return { cost: 0, ids: [] };
    const best = new Map([[a, 0]]), from = new Map(), Q = [[0, a]];
    while (Q.length) {
      let m = 0; for (let i = 1; i < Q.length; i++) if (Q[i][0] < Q[m][0]) m = i;
      const [d, n] = Q.splice(m, 1)[0]; if (n === b) break; if (d > best.get(n)) continue;
      for (const ei of V[n].e) {
        const e = E[ei], back = e.a !== n, to = back ? e.a : e.b, nd = d + cost(e);
        if (to === n || (n === a && ei === last) || nd >= (best.get(to) ?? Infinity)) continue;
        best.set(to, nd); from.set(to, [n, ei, back]); Q.push([nd, to]);
      }
    }
    if (!from.has(b)) return null;
    const ids = []; for (let n = b; n !== a;) { const [p, ei, back] = from.get(n); ids.push([ei, back]); n = p; }
    return { cost: best.get(b), ids: ids.reverse() };
  }
  function route(via, { cost = COST, open = false } = {}) {
    const ids = [], log = [];
    const at = via.map(([x, z, along], i) => {
      const [v, d] = along ? nearestEdge(x, z) : nearest(x, z);
      if (d > 6) log.push(`via ${i} (${x}, ${z}) is ${d.toFixed(0)} m off ${along ? 'a street' : 'a junction'}`);
      return along ? { e: v } : { v };
    });
    const first = at.findIndex((q) => q.v !== undefined), order = open ? at : [...at.slice(first), ...at.slice(0, first), at[first]];
    let here = order[0].v;
    for (let k = 1; k < order.length; k++) {
      const q = order[k], last = ids.at(-1)?.[0];
      if (q.v !== undefined) { const w = cheapest(here, q.v, last, cost); if (!w) { log.push(`no way to via ${(k + first) % via.length}`); continue; } ids.push(...w.ids); here = q.v; continue; }
      const goal = order.slice(k + 1).find((o) => o.v !== undefined).v; // drive along this street, whichever end is on the way
      const ways = [false, true].map((back) => { const w = cheapest(here, back ? q.e.b : q.e.a, last, cost), on = back ? q.e.a : q.e.b, r = w && cheapest(on, goal, q.e.id, cost); return w && r ? { cost: w.cost + r.cost, ids: [...w.ids, [q.e.id, back]], on } : null; }).filter(Boolean).sort((a, b) => a.cost - b.cost);
      if (!ways.length) { log.push(`no way along via ${(k + first) % via.length}`); continue; }
      ids.push(...ways[0].ids); here = ways[0].on;
    }
    return { ids, log };
  }
  return { nearest, route };
}

export function polylineOf(E, ids) {
  const o = { P: [], W: [], N: [], O: [], B: [], X: [] };
  for (const [ei, back] of ids) {
    const e = E[ei], p = e.p, n = p.length / 2;
    for (let i = 0; i < n - 1; i++) { const j = back ? n - 1 - i : i; o.P.push(p[2 * j], p[2 * j + 1]); o.W.push(e.w); o.N.push(e.n); o.O.push(e.ow); o.B.push(e.br); o.X.push(ei); }
  }
  return o;
}
