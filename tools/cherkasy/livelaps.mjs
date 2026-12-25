// The two hidden circuits in the city's own traffic (build_tracks.mjs compiles them with the others): one big lap over open streets, nothing barred.
//   LIVE: [{ id, live, rev, via: [[x, z], ...] (spots on streets, in driving order; the way between two of them is the shortest a car of the traffic may take:
//     one-way streets, turns and circles as the lane network of the game has them, src/npc/lanes.js), start: [x, z] (on the way, on a straight) }]
//   LIVE_GAP: m between two checkpoints at the most
//   liveWay(T, net, map) -> { raw, pieces, log }     the way as streetgraph.mjs polylineOf gives it (P, W, N, O, B, X), but it runs down the middle of what
//     belongs to this direction – the right half of a two-way street, all of a one-way one –, W is as wide as that, and across a junction it follows
//     the traffic's own turn; pieces: per segment { wide (m, the whole carriageway), off (m from its middle to the segment, + right) } | null in a junction
//   kerbsOf(seg, pieces, u, L, [x, z], [dx, dz], asphalt) -> [left, right]     from a spot of the finished line, u along the way, to the kerbs of the whole
//     carriageway (one may overtake on the other half); in a junction to the end of the asphalt, WIDEST at most
import { makePath } from '../../src/npc/lanes.js';
const hyp = Math.hypot;
const WIDEST = 14, TOUCH = 2.5; // m: how far the asphalt of a junction counts; two carriageways nearer than this are one road to an arch
export const LIVE_GAP = 420;
export const LIVE = [
  // down the boulevard, Смілянська inland, проспект Перемоги over its circles, Сумгаїтська, Одеська, Грушевського
  { id: 'live-west', live: true, rev: 1, via: [[-64, 100], [-250, 475], [-3000, 494], [-3859, 100], [-3871, -1200], [-3600, -1705], [-2000, -1723], [-1379, -1000], [-900, -624], [-300, -632], [-62, -400]], start: [-64, -300] },
  // Героїв Дніпра along the river to the port, Іллєнка, the whole boulevard up, Хрещатик, down the hill
  { id: 'live-river', live: true, rev: 1, via: [[642, 1600], [821, 2100], [1292, 2700], [857, 3000], [400, 3282], [-59, 2900], [-46, 0], [80, -637], [187, -300], [240, -72], [781, 100], [903, 550], [804, 1000]], start: [642, 1600] },
];

export function liveWay(T, net, map) {
  const L = net.links, log = [], n = T.via.length;
  const near = ([x, z]) => L.filter((l) => { const t = Math.min(l.len, Math.max(0, (x - l.ax) * l.dx + (z - l.az) * l.dz)); return hyp(x - l.ax - l.dx * t, z - l.az - l.dz * t) < 13; }).map((l) => l.id);
  const at = T.via.map(near); at.forEach((q, i) => { if (!q.length) log.push(`${T.id}: no street at via ${i}`); }); if (log.length) return { log };
  // the cheapest closed way over the lanes through a lane of every spot: a state is a lane and how many spots are behind
  let best = null;
  for (const from of at[0]) {
    const N = L.length, cost = new Float64Array(N * (n + 1)).fill(Infinity), prev = new Int32Array(N * (n + 1)).fill(-1), done = new Uint8Array(N * (n + 1)), H = [];
    const push = (c, k) => { H.push([c, k]); for (let i = H.length - 1; i;) { const p = (i - 1) >> 1; if (H[p][0] <= H[i][0]) break; [H[p], H[i]] = [H[i], H[p]]; i = p; } };
    const pop = () => { const r = H[0], e = H.pop(); if (H.length) { H[0] = e; for (let i = 0; ;) { let m = i; for (const c of [2 * i + 1, 2 * i + 2]) if (c < H.length && H[c][0] < H[m][0]) m = c; if (m === i) break; [H[m], H[i]] = [H[i], H[m]]; i = m; } } return r; };
    const go = (k, link, c, by) => { const q = Math.floor(k / N), next = q < n && at[q].includes(link) ? q + 1 : q, id = next * N + link; if (c < cost[id]) { cost[id] = c; prev[id] = by; push(c, id); } };
    go(0, from, 0, -1); let end = -1;
    while (H.length) {
      const [c, k] = pop(); if (done[k]) continue; done[k] = 1; const l = L[k % N], q = Math.floor(k / N); if (q === n && l.id === from) { end = k; break; }
      if (l.alt) go(k, l.alt.id, c + 2, k); // to the lane beside it
      for (const m of l.out) if (m.turn !== 'U') go(k, m.link.id, c + m.path.len + m.link.len, k);
    }
    if (end >= 0 && (!best || cost[end] < best.cost)) { const way = []; for (let k = end; k >= 0; k = prev[k]) way.push(k % N); best = { cost: cost[end], way: way.reverse().slice(1) }; }
  }
  if (!best) return { log: [`${T.id}: no way round`] };
  // one piece for the lanes of a street side by side, laid down the middle of this direction's part of it
  const roads = map.roads.filter((r) => r.k === 'm'), own = [], each = (q, f) => { for (let i = 0; i + 3 < q.p.length; i += 2) { const ex = q.p[i + 2] - q.p[i], ez = q.p[i + 3] - q.p[i + 1], e = hyp(ex, ez) || 1; f(q.p[i], q.p[i + 1], ex / e, ez / e, e); } };
  const twin = (r, l, x, z) => { let to = 0; for (const q of roads) if (q.ow && q !== r && q.n === r.n) each(q, (ax, az, dx, dz, e) => { const t = (x - ax) * dx + (z - az) * dz, d = hyp(x - ax - dx * t, z - az - dz * t); if (dx * l.dx + dz * l.dz < -0.94 && t > -5 && t < e + 5 && d < (r.w + q.w) / 2 + TOUCH) to = Math.max(to, d + (q.w - r.w) / 2); }); return to; };
  for (const id of best.way) {
    const l = L[id], last = own.at(-1)?.l; if (last && (last.alt === l || last === l)) continue;
    let r = null, off = 0, bd = Infinity; const mx = l.ax + l.dx * l.len / 2, mz = l.az + l.dz * l.len / 2;
    for (const q of roads) if ((q.n || '') === l.name && q.c === l.cls) each(q, (ax, az, dx, dz, e) => {
      if (Math.abs(dx * l.dx + dz * l.dz) < 0.94) return; const t = Math.min(e, Math.max(0, (mx - ax) * dx + (mz - az) * dz)), px = ax + dx * t, pz = az + dz * t, d = hyp(mx - px, mz - pz); if (d < bd) { bd = d; r = q; off = (mx - px) * -l.dz + (mz - pz) * l.dx; }
    });
    if (!r || bd > r.w / 2 + 1) { log.push(`${T.id}: a lane of ${l.name || l.cls} at (${mx.toFixed(0)}, ${mz.toFixed(0)}) lies on no road`); continue; }
    const one = !!r.ow, to = (one ? 0 : r.w / 4) - off, beside = one ? twin(r, l, mx - l.dz * to, mz + l.dx * to) : 0; // to: from the lane to that middle, + right; beside: the other carriageway with only a line of kerbs between, m
    own.push({ l, ax: l.ax - l.dz * to, az: l.az + l.dx * to, bx: l.ax + l.dx * l.len - l.dz * to, bz: l.az + l.dz * l.len + l.dx * to, half: one ? r.w / 2 : r.w / 4, wide: r.w + beside, off: one ? beside / 2 : r.w / 4, name: l.name, br: !!r.br });
  }
  if (own.length > 1 && (own[0].l === own.at(-1).l || own[0].l.alt === own.at(-1).l)) own.pop();
  const raw = { P: [], W: [], N: [], O: [], B: [], X: [] }, pieces = [], put = (x, z, w, q, name) => { raw.P.push(x, z); raw.W.push(w); raw.N.push(name); raw.O.push(true); raw.B.push(!!q?.br); raw.X.push(-1); pieces.push(q ? { wide: q.wide, off: q.off } : null); };
  own.forEach((a, i) => {
    const b = own[(i + 1) % own.length], d = hyp(b.ax - a.bx, b.az - a.bz); put(a.ax, a.az, 2 * a.half, a, a.name);
    if (d < 0.3) return; const bend = a.l.dx * b.l.dx + a.l.dz * b.l.dz > 0.9, w = 2 * Math.max(bend ? 0 : 3.6, Math.min(a.half, b.half)), m = makePath(a.bx, a.bz, a.l.dx, a.l.dz, b.ax, b.az, b.l.dx, b.l.dz);
    for (let k = 0; k + 1 < m.n; k++) put(m.x[k], m.z[k], w, bend ? (k < m.n / 2 ? a : b) : null, k < m.n / 2 ? a.name : b.name);
  });
  return { raw, pieces, log };
}

export function kerbsOf(seg, pieces, u, L, [x, z], [dx, dz], asphalt) {
  const w = ((u % L) + L) % L, i = seg.findLastIndex((s) => s.s <= w), s = seg[i], p = pieces[i];
  const march = (e) => { let d = 0; while (d < WIDEST && asphalt(x - dz * e * (d + 0.25), z + dx * e * (d + 0.25))) d += 0.25; return d; }; if (!p || !s.l) return [march(-1), march(1)];
  const lat = p.off + ((x - s.ax) * -s.dz + (z - s.az) * s.dx) / s.l; return [Math.max(1.2, p.wide / 2 + lat), Math.max(1.2, p.wide / 2 - lat)]; // (lat: from the middle of the carriageway, + right)
}
