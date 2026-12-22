// Fits the carriageways between the buildings, so no house, shed or garage stands on a road (build_map.mjs calls it
// before it pours the asphalt; tests/roadclear.test.mjs checks the compiled map). OSM gives a road's centre line and
// rarely its width: the class default (6.5 m for a residential street) is more than the real gap between the houses
// of an old lane, and hand-traced lines and outlines are a metre or so off each other. In this order:
//   1. a line too near a wall is moved off it, up to MOVE metres, to the middle where both sides are tight (the points
//      two roads share move together, so the network stays connected);
//   2. a road still too wide for its gap is drawn narrower, down to its class's least width – the whole way for a street
//      with traffic, only the tight stretch (+ 10 m each side) for a service road or a track;
//   3. what still stands in it: the building's corner is cut back along the road's edge if it loses less than a third of
//      its area, a shed or a garage that would lose more goes;
//   4. a road that runs through a building: a block or a hall high enough gets an archway there (world/buildings.js opens
//      it), a small shed or house over a road becomes a canopy, a long low row is parted; a road that only enters one
//      ends at its wall.
//
//   fitRoads(roads, blds, { fixedWay, site, open }) -> { edits, stats, through }
//     roads: build_map's list { id, cls, kind, w, P, raw, nodes, br, tunnel, ... }; P, raw and w are changed in place, a
//       service road or track may be split into several entries (the new ones with no nodes) or lose the part inside a
//       building
//     blds: [{ id, ring, holes, area, k, solid, arch }]  solid false = open below (a roof, a carport): not in the way;
//       arch: high enough to be driven through
//     fixedWay(id): a way a hand-built site relies on stays as it is; site(id): a building a hand-built model stands for is
//       not edited: its model is closed, so a road ends at its walls (a tagged passage goes), and a road beside it keeps
//       its line and width, as the model's pavements meet it; open(id): the model has the passage itself
//     edits: Map(blds item -> { drop: true } | { canopy: true } | { arch: [[x0, z0, x1, z1, width], ...] } |
//       { ring, holes, rest: [{ ring, holes }], lost: 0 .. 1 })
import ClipperLib from './clipperfast.mjs';
import { GridIndex, pointInRing, boundsOf, ringArea, asCCW, simplify } from './geom2d.mjs';

const MOVE = 1.6, GAP = 0.2;
const DRIVE = new Set(['trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'track', 'primary_link', 'secondary_link', 'tertiary_link', 'trunk_link', 'road']);
const LEAST = { residential: 4.5, unclassified: 4.5, living_street: 4, service: 2.8, track: 2.4, tertiary: 8, road: 4 }; // others: 0.8 of what they had
const LOOSE = new Set(['service', 'track']); // no traffic lanes on them: may be split and cut
const SC = 100;

export function fitRoads(roads, blds, { fixedWay = () => false, site = () => false, open: hasGate = () => false } = {}) {
  const S = { ways: 0, tight: 0, moved: 0, maxMove: 0, narrowed: 0, split: 0, trimmed: 0, dropped: 0, arches: 0, canopies: 0, cutRoads: 0, stubs: 0, gone: 0 }, edits = new Map(), gaps = new Map();
  // ---- the walls
  const idx = new GridIndex(16), boxes = blds.map((b) => boundsOf(b.ring));
  blds.forEach((b, i) => {
    if (!b.solid) return;
    for (const R of [b.ring, ...(b.holes ?? [])]) for (let k = 0; k < R.length; k++) { const a = R[k], c = R[(k + 1) % R.length]; idx.insert(Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.max(a[0], c[0]), Math.max(a[1], c[1]), [a[0], a[1], c[0], c[1], i]); }
  });
  const inside = (i, x, z) => { const B = boxes[i]; return x > B.x0 && x < B.x1 && z > B.z0 && z < B.z1 && pointInRing(blds[i].ring, x, z) && !(blds[i].holes ?? []).some((h) => pointInRing(h, x, z)); };
  // the nearest wall point of each building within R of (x, z): [d, px, pz, i]; [in] = the building the point is in
  function around(x, z, R) {
    const best = new Map(); let hit = -1;
    idx.query(x, z, R, (e) => {
      const dx = e[2] - e[0], dz = e[3] - e[1], t = Math.max(0, Math.min(1, ((x - e[0]) * dx + (z - e[1]) * dz) / (dx * dx + dz * dz || 1)));
      const px = e[0] + dx * t, pz = e[1] + dz * t, d = Math.hypot(x - px, z - pz); if (d > R) return;
      const q = best.get(e[4]); if (!q || d < q[0]) best.set(e[4], [d, px, pz, e[4]]);
    });
    for (const i of best.keys()) if (inside(i, x, z)) { hit = i; break; }
    return { list: [...best.values()], hit };
  }
  // (deep inside a big hall no wall is near: a full test against the boxes)
  const boxIdx = new GridIndex(64); blds.forEach((b, i) => { if (b.solid) boxIdx.insert(boxes[i].x0, boxes[i].z0, boxes[i].x1, boxes[i].z1, i); });
  const within = (x, z) => { const o = []; boxIdx.query(x, z, 0, (i) => { if (blds[i].solid && !o.includes(i) && inside(i, x, z)) o.push(i); }); return o; };

  // ---- 1. move the lines off the walls
  const drive = roads.filter((r) => (r.kind === 'm' || r.kind === 'd') && DRIVE.has(r.cls) && !r.br && r.raw.length > 1);
  S.ways = drive.length;
  const nodes = new Map(); // OSM node id -> { x, z, dx, dz, fixed }
  for (const r of roads) r.nodes.forEach((id, k) => { const n = nodes.get(id) ?? nodes.set(id, { x: r.raw[k][0], z: r.raw[k][1], dx: 0, dz: 0, fixed: false, link: [] }).get(id); if (r.br || fixedWay(r.id)) n.fixed = true; });
  const want = (r) => r.w / 2 + GAP + 0.1;
  const chains = [];
  for (const r of drive) {
    if (fixedWay(r.id)) continue;
    const pts = []; let tight = false;
    r.nodes.forEach((id, k) => {
      const n = nodes.get(id);
      if (k) { // points in between, so a long straight segment can bend round a corner
        const a = r.raw[k - 1], b = r.raw[k], L = Math.hypot(b[0] - a[0], b[1] - a[1]), m = Math.floor(L / 4);
        for (let j = 1; j <= m; j++) { const t = j / (m + 1); pts.push({ x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, dx: 0, dz: 0, fixed: false, link: [] }); }
      }
      pts.push(n);
    });
    for (const p of pts) if (around(p.x, p.z, want(r)).list.length || within(p.x, p.z).length) { tight = true; break; }
    if (tight) chains.push({ r, pts });
  }
  S.tight = chains.length;
  for (const { r, pts } of chains) for (const p of pts) if (around(p.x, p.z, r.w / 2 + 3).list.some((e) => site(blds[e[3]].id))) p.fixed = true;
  for (const { pts } of chains) for (let k = 1; k < pts.length; k++) { pts[k].link.push(pts[k - 1]); pts[k - 1].link.push(pts[k]); }
  const all = new Set(chains.flatMap((c) => c.pts));
  for (let it = 0; it < 70; it++) {
    for (const { r, pts } of chains) {
      const t = want(r);
      for (let k = 0; k < pts.length; k++) {
        const p = pts[k]; if (p.fixed) continue;
        const x = p.x + p.dx, z = p.z + p.dz, q = around(x, z, t);
        if (!q.list.length || q.hit >= 0) continue;
        const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)]; let ux = b.x + b.dx - a.x - a.dx, uz = b.z + b.dz - a.z - a.dz; const L = Math.hypot(ux, uz) || 1; ux /= L; uz /= L;
        let l = 0, rr = 0; // the deepest intrusion on each side of the line
        for (const [d, px, pz] of q.list) { const s = ux * (pz - z) - uz * (px - x); if (s > 0) l = Math.max(l, t - d); else rr = Math.max(rr, t - d); }
        const o = (l - rr) * 0.5; // toward the freer side: (-uz, ux) is where s > 0
        p.dx += uz * o; p.dz -= ux * o; p.push = it;
      }
    }
    for (const p of all) {
      if (p.fixed || !p.link.length) { p.dx = p.dz = 0; continue; }
      let mx = 0, mz = 0; for (const q of p.link) { mx += q.dx; mz += q.dz; } mx /= p.link.length; mz /= p.link.length;
      const k = p.push === it ? 0.12 : 0.5; p.nx = p.dx + (mx - p.dx) * k; p.nz = p.dz + (mz - p.dz) * k; if (p.push !== it) { p.nx *= 0.985; p.nz *= 0.985; }
    }
    for (const p of all) if (!p.fixed && p.link.length) { const d = Math.hypot(p.nx, p.nz), c = d > MOVE ? MOVE / d : 1; p.dx = p.nx * c; p.dz = p.nz * c; }
  }
  const at = (p) => [p.x + p.dx, p.z + p.dz];
  for (const r of roads) { // every way with a moved node follows, footways and crossings too
    let mv = false; r.raw = r.nodes.map((id, k) => { const n = nodes.get(id); if (Math.abs(n.dx) + Math.abs(n.dz) > 0.02) { mv = true; return at(n); } return r.raw[k]; });
    if (mv) { r.P = simplify(r.raw, 0.3, false); }
  }
  for (const { r, pts } of chains) {
    const d = Math.max(...pts.map((p) => Math.hypot(p.dx, p.dz))); S.maxMove = Math.max(S.maxMove, d); if (d > 0.1) S.moved++;
    r.P = simplify(pts.map(at), 0.1, false);
  }

  // ---- 4. roads that run through a building, and 2. the widths
  const walk = (P, f) => { let s = 0; for (let k = 1; k < P.length; k++) { const [ax, az] = P[k - 1], [bx, bz] = P[k], L = Math.hypot(bx - ax, bz - az), m = Math.max(1, Math.ceil(L)); for (let j = k === 1 ? 0 : 1; j <= m; j++) f(ax + (bx - ax) * j / m, az + (bz - az) * j / m, s + L * j / m); s += L; } return s; };
  const slice = (P, s0, s1) => { // the part of a polyline between two distances along it
    const out = []; let s = 0;
    for (let k = 1; k < P.length; k++) {
      const [ax, az] = P[k - 1], [bx, bz] = P[k], L = Math.hypot(bx - ax, bz - az), a = Math.max(0, s0 - s), b = Math.min(L, s1 - s);
      if (b > a - 1e-9 && b >= 0 && a <= L) { const q = (d) => [ax + (bx - ax) * d / (L || 1), az + (bz - az) * d / (L || 1)]; if (!out.length) out.push(q(a)); const e = q(b), l = out[out.length - 1]; if (Math.hypot(e[0] - l[0], e[1] - l[1]) > 0.02) out.push(e); }
      s += L;
    }
    return out;
  };
  const through = [], extra = [], byBld = new Map(); // byBld: building -> its archways' roads
  const every = roads.filter((r) => r.kind === 'm' || r.kind === 'd');
  const ways = new GridIndex(16); every.forEach((r) => { for (let k = 1; k < r.P.length; k++) { const a = r.P[k - 1], b = r.P[k]; ways.insert(Math.min(a[0], b[0]) - 0.4, Math.min(a[1], b[1]) - 0.4, Math.max(a[0], b[0]) + 0.4, Math.max(a[1], b[1]) + 0.4, [r, a, b]); } });
  // a tagged passage through a closed model goes first: the roads it joined end at the walls
  for (const r of every) if (r.tunnel) { const c = [(r.P[0][0] + r.P[r.P.length - 1][0]) / 2, (r.P[0][1] + r.P[r.P.length - 1][1]) / 2], i = within(...c).find((k) => site(blds[k].id)); if (i !== undefined) { r.gone = true; S.gone++; } }
  const joined = (r, [x, z]) => { let y = false; ways.query(x, z, 0, ([q, a, b]) => { if (q !== r && !q.gone && segD(x, z, a, b) < 0.4) y = true; }); return y; }; // does another road meet this one there
  const wallD = (i, x, z) => { let d = Infinity; for (const R of [blds[i].ring, ...(blds[i].holes ?? [])]) for (let k = 0; k < R.length; k++) d = Math.min(d, segD(x, z, R[k], R[(k + 1) % R.length])); return d; };
  // five points across a road at the distance s along it
  const across = (P, s, hw) => { let k = 1, d = 0; for (;; k++) { const L = Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]); if (s <= d + L || k === P.length - 1) { const ux = (P[k][0] - P[k - 1][0]) / (L || 1), uz = (P[k][1] - P[k - 1][1]) / (L || 1), t = Math.max(0, Math.min(L, s - d)); return [-1, -0.5, 0, 0.5, 1].map((o) => [P[k - 1][0] + ux * t - uz * hw * o, P[k - 1][1] + uz * t + ux * hw * o]); } d += L; } };
  const shut = (P, s, hw) => across(P, s, hw).some(([x, z]) => within(x, z).length > 0);
  for (const { r } of chains) {
    if (r.gone) continue;
    const w0 = r.w, hw = w0 / 2, least = LEAST[r.cls] ?? w0 * 0.8, smp = [], P = r.P;
    const len = walk(P, (x, z, s) => { const q = around(x, z, hw + GAP), hit = within(x, z); smp.push({ s, hit, f: hit.length ? 0 : Math.min(hw + GAP, ...q.list.filter((e) => !site(blds[e[3]].id)).map((e) => e[0])) - GAP }); });
    // ---- 4. the runs inside buildings, each building's own (outlines overlap here and there)
    const runs = [], live = new Map();
    for (const q of smp) { for (const i of live.keys()) if (!q.hit.includes(i)) live.delete(i); for (const i of q.hit) { const l = live.get(i); if (l) l.s1 = q.s; else { const t = { i, s0: q.s, s1: q.s }; live.set(i, t); runs.push(t); } } }
    let keep = [[0, len]]; // the stretches of the road that stay
    const cut = (a, b) => { keep = keep.flatMap(([p, q]) => [[p, Math.min(q, a)], [Math.max(p, b), q]].filter(([u, v]) => v - u > 3)); };
    for (const t of runs) {
      if (t.s1 - t.s0 < 1) continue;
      const b = blds[t.i]; through.push({ r, ...t, len });
      if (fixedWay(r.id) || hasGate(b.id)) continue;
      // a run that begins at the way's own end goes on through if another road starts there, at the wall
      const open = (s, p) => (s > 0.5 && s < len - 0.5) || (wallD(t.i, ...p) < 1.5 && joined(r, p));
      if (!site(b.id) && open(t.s0, P[0]) && open(t.s1, P[P.length - 1])) {
        const Q = slice(P, Math.max(0, t.s0 - 1), Math.min(len, t.s1 + 1));
        if (b.arch) (byBld.get(t.i) ?? byBld.set(t.i, []).get(t.i)).push({ r, Q });
        else if (b.area < 140) { if (!edits.has(b)) S.canopies++; edits.set(b, { canopy: true }); }
        else (gaps.get(t.i) ?? gaps.set(t.i, []).get(t.i)).push({ P: Q, hw: hw + 0.6 }); // a low long row: the road parts it
        continue;
      }
      // it only goes in: it ends at the wall, where its whole width is out of the building
      let a = t.s0 < 0.5 ? 0 : t.s0, c = t.s1 > len - 0.5 ? len : t.s1;
      if (a > 0) for (const stop = Math.max(0, a - w0 - 1); a > stop && shut(P, a, hw); a -= 0.25);
      if (c < len) for (const stop = Math.min(len, c + w0 + 1); c < stop && shut(P, c, hw); c += 0.25);
      cut(a, c); S.cutRoads++;
    }
    // a driveway drawn up to a door ends a step before it
    if (LOOSE.has(r.cls) && !r.tunnel && !fixedWay(r.id)) {
      const inWall = (s) => across(P, s, hw).some(([x, z]) => within(x, z).length || around(x, z, 0.25).list.length);
      if (keep.length && keep[0][0] === 0 && !joined(r, P[0]) && inWall(0)) { let a = 0; while (a < hw + 2.5 && inWall(a)) a += 0.1; cut(0, a); S.stubs++; }
      if (keep.length && keep.at(-1)[1] === len && !joined(r, P[P.length - 1]) && inWall(len)) { let a = len; while (a > len - hw - 2.5 && inWall(a)) a -= 0.1; cut(a, len); S.stubs++; }
    }
    if (!keep.length) { r.gone = true; S.gone++; continue; }
    // ---- 2. narrow what is still too wide
    const near = (s) => runs.some((t) => s > t.s0 - 3 && s < t.s1 + 3); // beside a wall it runs into, the gap says nothing
    const parts = [];
    for (const [k0, k1] of keep) {
      const free = smp.filter((q) => q.s >= k0 && q.s <= k1 && !q.hit.length && !near(q.s)), f = Math.min(hw, ...free.map((q) => q.f)), need = Math.max(least, Math.floor(f * 2 * 4) / 4);
      if (need > w0 - 0.3) { parts.push([k0, k1, w0]); continue; } // (a hand's breadth: GAP has it)
      S.narrowed++;
      const bad = free.filter((q) => q.f < hw - 0.1), share = bad.length / smp.length;
      if (!LOOSE.has(r.cls) || k1 - k0 < 60 || share > 0.3) { parts.push([k0, k1, need]); continue; }
      // only the tight stretches
      const cuts = []; for (const q of bad) { const l = cuts[cuts.length - 1]; if (l && q.s - 10 < l[1] + 8) l[1] = q.s + 10; else cuts.push([q.s - 10, q.s + 10]); }
      let p = k0;
      for (const [a, b] of cuts) {
        const A = Math.max(k0, a), B = Math.min(k1, b); if (A - p > 6) { parts.push([p, A, w0]); p = A; }
        const e = k1 - B > 6 ? B : k1, g = Math.min(...free.filter((q) => q.s >= p && q.s <= e).map((q) => q.f));
        parts.push([p, e, Math.max(least, Math.min(w0, Math.floor(g * 2 * 4) / 4))]); p = e;
      }
      if (k1 - p > 0.01) parts.push([p, k1, w0]);
    }
    S.split += parts.length - 1;
    parts.forEach(([a, b, w], k) => { const Q = a === 0 && b === len ? P : slice(P, a, b); if (Q.length < 2) return; if (k === 0) { r.P = Q; r.w = w; } else extra.push({ ...r, P: Q, w, raw: [], nodes: [] }); });
  }
  roads.push(...extra);
  for (const [b] of edits) b.solid = false; // (a canopy: nothing to cut back any more)
  for (const [i, L] of byBld) { // archways, [x0, z0, x1, z1, width] each: the axis from outside to outside
    const arch = L.map(({ r, Q }) => {
      const a = Q[0], b = Q[Q.length - 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / l, uz = (b[1] - a[1]) / l;
      let lo = 0, hi = 0; for (const [x, z] of Q) { const o = (z - a[1]) * ux - (x - a[0]) * uz; lo = Math.min(lo, o); hi = Math.max(hi, o); } // a bend inside: the passage takes it in
      const m = (lo + hi) / 2, w = Math.min(8, Math.max(3.6, Math.min(5, r.w)) + 0.5 + hi - lo), at = (s, o) => [a[0] + ux * s - uz * (m + o), a[1] + uz * s + ux * (m + o)];
      // out past a slanting wall: until both sides of the passage are outside
      const out = (s, d) => { for (let e = 1; e <= 5; e += 0.5) if (![-1, 1].some((k) => inside(i, ...at(s + d * e, k * w / 2)))) return s + d * e; return s + d; };
      return [...at(out(0, -1), 0), ...at(out(l, 1), 0), w];
    });
    edits.set(blds[i], { arch }); blds[i].arched = arch; S.arches += arch.length;
  }
  for (let k = roads.length - 1; k >= 0; k--) if (roads[k].gone) roads.splice(k, 1);

  // ---- 3. cut back what still stands in a carriageway
  const toC = (P) => P.map(([x, z]) => ({ X: Math.round(x * SC), Y: Math.round(z * SC) })), fromC = (P) => P.map((p) => [p.X / SC, p.Y / SC]);
  const band = (P, hw) => { const co = new ClipperLib.ClipperOffset(2, 25), out = new ClipperLib.Paths(); co.AddPath(toC(P), ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etOpenButt); co.Execute(out, hw * SC); return out; };
  for (const r of roads) {
    if (!(r.kind === 'm' || r.kind === 'd') || !DRIVE.has(r.cls) || r.br) continue;
    const hw = r.w / 2, seen = new Set();
    walk(r.P, (x, z) => { for (const [d, , , i] of around(x, z, hw + 0.05).list) if (d < hw + 0.05 && blds[i].solid && !blds[i].arched && !site(blds[i].id)) seen.add(i); });
    for (const i of seen) (gaps.get(i) ?? gaps.set(i, []).get(i)).push({ P: r.P, hw: hw + 0.2 });
  }
  for (const [i, L] of gaps) {
    const b = blds[i], c = new ClipperLib.Clipper(), tree = new ClipperLib.PolyTree();
    c.AddPaths([b.ring, ...(b.holes ?? [])].map(toC), ClipperLib.PolyType.ptSubject, true);
    for (const g of L) c.AddPaths(band(g.P, g.hw), ClipperLib.PolyType.ptClip, true);
    c.Execute(ClipperLib.ClipType.ctDifference, tree, ClipperLib.PolyFillType.pftEvenOdd, ClipperLib.PolyFillType.pftNonZero);
    const out = [];
    for (const ch of tree.Childs()) { const ring = asCCW(unspike(simplify(fromC(ch.Contour()), 0.08, true))), holes = ch.Childs().map((h) => simplify(fromC(h.Contour()), 0.08, true)).filter((h) => h.length >= 3); if (ring.length >= 3) out.push({ ring, holes, area: ringArea(ring) - holes.reduce((q, h) => q + ringArea(h), 0) }); }
    out.sort((p, q) => q.area - p.area);
    const kept = out.reduce((q, o) => q + o.area, 0); if (b.area - kept < 0.05) continue; // (only touched)
    const small = b.k === 'shed' || b.k === 'garage', big = out.filter((o) => o.area >= 12 && o.area > 0.12 * b.area);
    if (!out.length || (small && out[0].area < b.area * 0.6 && big.length < 2) || out[0].area < 9) { edits.set(b, { drop: true }); S.dropped++; continue; }
    edits.set(b, { ring: out[0].ring, holes: out[0].holes, rest: big.slice(1), lost: 1 - kept / b.area }); S.trimmed++;
  }
  return { edits, stats: S, through };
}

// a cut can leave a needle of no width along an old edge: a point where the outline turns straight back goes
function unspike(P) {
  for (let i = 0; i < P.length && P.length > 3;) {
    const a = P[(i + P.length - 1) % P.length], b = P[i], c = P[(i + 1) % P.length], ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - b[0], vz = c[1] - b[1];
    if (ux * vx + uz * vz < 0 && Math.abs(ux * vz - uz * vx) < 0.06 * Math.hypot(vx, vz)) { P = P.filter((_, k) => k !== i); i = Math.max(0, i - 1); } else i++;
  }
  return P;
}

function segD(x, z, a, b) { const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t); }
