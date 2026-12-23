// The way round what stands on the pavement: trunks, lamp posts, benches, shop porches, house walls. Every path of the
// walking network is charted once, when it is laid: which things reach into its band, from where to where along it and
// across it, and on which side there is room to pass. A walker then looks LOOK metres ahead on the chart and keeps to the
// side that stays free the longest, so people walk along a row of trees instead of weaving round every trunk.
//
//   createDetours({ solids?, reach?, things?, heightAt, free }) -> { chart(path), lane(w, want) -> lat, steer(w, want, ds),
//       bend(x0, z0, x1, z1) -> [[x, z], ...], stand(path, u, lat, r) -> lat | null, stats() }
//     solids: the collision world (world/collision.js): what is there between LOW and HIGH over the ground is in the way
//     reach(id) -> m | undefined: a round solid that is passed at this distance from its axis (a fir's boughs)
//     things: [{ near(x0, z0, x1, z1, cb(i, x, z, ry, hx, hz)), standing(i) }]: what has no collider, as rectangles on the
//       ground (world/cherkasy/street.js: benches, bins, signs; posts(list) below)
//     free(x, z) -> bool: ground a walker may step on beside the path: no carriageway, no water (houses are solids)
//   chart(path): path = a path of network.js; sets path.near (per segment: null or the pieces in the way, N numbers each)
//   lane: where across the path to walk, for a walker w (people.js: nav) who would like to walk at `want`: clear of the
//     things ahead, inside the band where it gets narrower. Something that shuts the path altogether is ignored: people
//     walk through it. Uses w.path, u, dir, lat; keeps what it found in w.ahead for half a metre
//   steer: ds m of walking: moves w.lat toward its lane, at a gentle slant, so nobody ever jumps aside
//   bend: the corners of the way round the first thing on a straight walk from one path to another; []: nothing there
//   stand: where a group r m wide can stand at u, nearest to lat; null: nowhere
//   posts(list, half?) -> one of the things: thin posts [{ x, z }]
import { CYL } from '../../world/collision.js';

const BODY = 0.3;               // m: half a person's width and a little air
const LOW = 0.5, HIGH = 1.8;    // m over the ground: lower things are stepped over, higher ones walked under
const LOOK = 12, BAND_LOOK = 4; // m ahead: things, the band getting narrower
const SLANT = 0.5, PLAN = 0.3;  // m aside per m walked: at most, and what a walker counts on to get past something in time
const OFF = 2.5;                // m: the furthest step off the band, or off the straight walk between two paths
const N = 5;                    // a piece: from, to (m along the segment), the edge to pass it on the left and on the right (-+Infinity: shut), whose

export function createDetours({ solids = null, reach = null, things = [], heightAt, free }) {
  const bb = {}, stat = { paths: 0, pieces: 0, off: 0, shut: 0, bends: 0 };
  // the line on the table (a path's segment, the walk between two paths): origin, direction, length, the ground there;
  // the extent of the thing beside it with BODY round it: s along the line, l to the right of it
  let ax = 0, az = 0, tx = 0, tz = 0, L = 0, gy = 0, s0 = 0, s1 = 0, l0 = 0, l1 = 0;

  function line(x0, z0, x1, z1) {
    L = Math.hypot(x1 - x0, z1 - z0); if (L < 0.05) return false;
    ax = x0; az = z0; tx = (x1 - x0) / L; tz = (z1 - z0) / L; gy = heightAt((x0 + x1) / 2, (z0 + z1) / 2); return true;
  }
  // an edge of something: its part alongside the line widens the extent
  function edge(px, _p, pz, qx, _q, qz) {
    let s = (px - ax) * tx + (pz - az) * tz, l = (pz - az) * tx - (px - ax) * tz, S = (qx - ax) * tx + (qz - az) * tz, M = (qz - az) * tx - (qx - ax) * tz;
    if (s > S) { let q = s; s = S; S = q; q = l; l = M; M = q; }
    if (S < -BODY || s > L + BODY) return;
    const k = S > s ? (M - l) / (S - s) : 0;
    if (s < -BODY) { l += k * (-BODY - s); s = -BODY; }
    if (S > L + BODY) { M -= k * (S - L - BODY); S = L + BODY; }
    if (s < s0) s0 = s; if (S > s1) s1 = S;
    if (l < l0) l0 = l; if (M < l0) l0 = M; if (l > l1) l1 = l; if (M > l1) l1 = M;
  }
  const clear = () => { s0 = l0 = Infinity; s1 = l1 = -Infinity; };
  const pad = () => { s0 -= BODY; s1 += BODY; l0 -= BODY; l1 += BODY; };
  // fn(whose) for everything within R of the line that is in somebody's way, its extent on the table
  function around(R, fn) {
    const bx = ax + tx * L, bz = az + tz * L, x0 = Math.min(ax, bx) - R, z0 = Math.min(az, bz) - R, x1 = Math.max(ax, bx) + R, z1 = Math.max(az, bz) + R;
    const more = reach ? 2.5 : 0; // boughs reach further than the trunk that collides
    solids?.query(x0 - more, z0 - more, x1 + more, z1 + more, (id) => {
      solids.bounds(id, bb); if (bb.y1 < gy + LOW || bb.y0 > gy + HIGH) return;
      clear();
      if (solids.typeOf(id) === CYL) {
        const r = reach?.(id) ?? (bb.x1 - bb.x0) / 2 + BODY, cx = (bb.x0 + bb.x1) / 2 - ax, cz = (bb.z0 + bb.z1) / 2 - az, s = cx * tx + cz * tz, l = cz * tx - cx * tz, d = Math.max(0, -s, s - L);
        if (d < r) { const h = Math.sqrt(r * r - d * d); s0 = Math.max(s - r, -BODY); s1 = Math.min(s + r, L + BODY); l0 = l - h; l1 = l + h; } // its width along this line
      } else { solids.outline(id, edge); pad(); }
      if (s0 <= s1) fn(id);
    });
    things.forEach((T, t) => T.near(x0, z0, x1, z1, (i, x, z, ry, hx, hz) => {
      const c = Math.cos(ry), s = Math.sin(ry), ex = c * hx, ez = -s * hx, fx = s * hz, fz = c * hz; clear(); // three's yaw: local x = (cos, -sin)
      edge(x - ex - fx, 0, z - ez - fz, x + ex - fx, 0, z + ez - fz); edge(x + ex - fx, 0, z + ez - fz, x + ex + fx, 0, z + ez + fz);
      edge(x + ex + fx, 0, z + ez + fz, x - ex + fx, 0, z - ez + fz); edge(x - ex + fx, 0, z - ez + fz, x - ex - fx, 0, z - ez - fz);
      pad(); if (s0 <= s1) fn(-1 - (i * things.length + t));
    }));
  }
  const standing = (id) => (id >= 0 ? solids.isEnabled(id) : things[(-1 - id) % things.length].standing(Math.floor((-1 - id) / things.length)));
  const V = { x: 0, y: 0, z: 0 }, hit = {};
  const ground = (s, l) => free(ax + tx * s - tz * l, az + tz * s + tx * l);
  function empty(s, l) { // nothing stands there
    const x = V.x = ax + tx * s - tz * l, z = V.z = az + tz * s + tx * l; V.y = heightAt(x, z);
    if (solids?.pushCylinder(V, BODY / 2, HIGH, LOW, hit)) return false;
    let on = false; for (const T of things) T.near(x - BODY, z - BODY, x + BODY, z + BODY, (i, X, Z, ry, hx, hz) => { const c = Math.cos(ry), q = Math.sin(ry), dx = x - X, dz = z - Z; if (Math.abs(dx * c - dz * q) < hx + BODY / 2 && Math.abs(dx * q + dz * c) < hz + BODY / 2) on = true; });
    return !on;
  }
  const clearAt = (s, l) => ground(s, l) && empty(s, l);
  // may walkers leave the band at `from` to pass the thing at l? There has to be room beside it, and on the slant out to
  // it and back, unless the path begins or ends before that (first, last) or the thing itself goes on there: the next
  // segment's piece has its own way round it
  function off(from, l, first, last) {
    const o = Math.abs(l - from), m = (from + l) / 2, slant = (s) => ground(s, m) && (empty(s, m) || !empty(s, from));
    return o <= OFF && clearAt(s0, l) && clearAt(s1, l) && ((first && s0 < o) || slant(s0 - o)) && ((last && s1 + o > L) || slant(s1 + o));
  }

  function chart(P) {
    P.near = null; stat.paths++;
    for (let m = 0; m < P.n - 1; m++) {
      if (P.road[m] && P.road[m + 1]) continue; // nothing stands on a carriageway
      if (!line(P.x[m], P.z[m], P.x[m + 1], P.z[m + 1])) continue;
      const lo = Math.max(P.lo[m], P.lo[m + 1]), hi = Math.min(P.hi[m], P.hi[m + 1]), B = [];
      around(Math.max(-lo, hi) + BODY, (id) => {
        if (l1 <= lo || l0 >= hi) return; // beside the band
        const a = l0 >= lo || off(lo, l0, m === 0, m === P.n - 2) ? l0 : -Infinity, b = l1 <= hi || off(hi, l1, m === 0, m === P.n - 2) ? l1 : Infinity;
        B.push(s0, s1, a, b, id); stat.pieces++; if (a === -Infinity && b === Infinity) stat.shut++; else if (l0 < lo && l1 > hi) stat.off++;
      });
      if (B.length) (P.near ??= new Array(P.n - 1).fill(null))[m] = B;
    }
  }

  // the pieces ahead: distance, the edges to pass on the left and right, the band up to there (which a way off it need
  // not meet); their order, nearest first; then the free ranges so far and the ones after the next piece
  const MAX = 32, f64 = () => new Float64Array(MAX), QD = f64(), QA = f64(), QB = f64(), QL = f64(), QH = f64(), order = new Uint8Array(MAX);
  let FL = f64(), FH = f64(), GL = f64(), GH = f64();
  function look(w, want) {
    const P = w.path, u = w.u, dir = w.dir, cur = w.lat;
    let m = dir > 0 ? Math.min(P.n - 2, Math.floor(u)) : Math.max(0, Math.ceil(u) - 1), d0 = -(dir > 0 ? u - m : m + 1 - u) * P.seg[m], k = 0;
    let bl = -1e9, bh = 1e9, wl = -1e9, wh = 1e9; // the band ahead: kerbs and walls; with the strip of a crossing, which nobody has to keep to
    for (; m >= 0 && m < P.n - 1 && d0 < LOOK; d0 += P.seg[m], m += dir) {
      const lo = Math.max(P.lo[m], P.lo[m + 1]), hi = Math.min(P.hi[m], P.hi[m + 1]);
      if (d0 < BAND_LOOK) { wl = Math.max(wl, lo); wh = Math.min(wh, hi); if (!P.road[m] && !P.road[m + 1]) { bl = Math.max(bl, lo); bh = Math.min(bh, hi); } }
      const B = P.near?.[m]; if (!B) continue;
      for (let j = 0; j < B.length && k < MAX; j += N) {
        let a = B[j + 2], b = B[j + 3]; if (a === -Infinity && b === Infinity) continue; // shut
        const d = d0 + (dir > 0 ? B[j] : P.seg[m] - B[j + 1]), e = d0 + (dir > 0 ? B[j + 1] : P.seg[m] - B[j]);
        if (e < 0 || d > LOOK || !standing(B[j + 4])) continue;
        if (a > -Infinity && d > 2 * (lo - a) + 1) a = Math.max(a, lo); if (b < Infinity && d > 2 * (b - hi) + 1) b = Math.min(b, hi); // off the band only right beside the thing
        QD[k] = d; QA[k] = a; QB[k] = b; QL[k] = a < lo ? -Infinity : bl; QH[k] = b > hi ? Infinity : bh;
        let q = k++; while (q > 0 && QD[order[q - 1]] > d) { order[q] = order[q - 1]; q--; }
        order[q] = k - 1;
      }
    }
    let nf = 1; FL[0] = -1e9; FH[0] = 1e9;
    for (let i = 0; i < k; i++) {
      const q = order[i], a = QA[q], b = QB[q], way = PLAN * Math.max(0, QD[q]) + 0.05;
      let left = cur - a <= way, right = b - cur <= way, g = 0;
      if (!left && !right) { left = cur - a <= b - cur; right = !left; } // too late to clear it: the shorter way out
      for (let f = 0; f < nf && g < MAX - 1; f++) for (let r = left ? 0 : 1; r < (right ? 2 : 1); r++) {
        const p = r ? Math.max(FL[f], b) : FL[f], h = r ? FH[f] : Math.min(FH[f], a);
        if (p <= h && h >= QL[q] && p <= QH[q]) { GL[g] = p; GH[g++] = h; }
      }
      if (!g) break; // no way past this one from there: first the nearer ones, and the band up to it
      let t = FL; FL = GL; GL = t; t = FH; FH = GH; GH = t; nf = g;
    }
    let best = Infinity, l = 0, h = 0;
    for (let f = 0; f < nf; f++) { // near the walker's own line, and a change of sides has to be worth it
      const x = Math.min(FH[f], Math.max(FL[f], want)), c = Math.abs(x - want) + 0.9 * Math.abs(x - cur);
      if (c < best) { best = c; l = FL[f]; h = FH[f]; }
    }
    const A = w.ahead ??= { path: null, dir: 0, u: 0, lo: 0, hi: 0 }; A.path = P; A.dir = dir; A.u = u;
    A.lo = l > wh ? l : Math.max(l, Math.min(h, wl)); A.hi = h < wl ? h : Math.min(h, Math.max(l, wh)); // inside the band, or as near to it as the thing allows
    return A;
  }
  function lane(w, want) {
    let A = w.ahead; if (!A || A.path !== w.path || A.dir !== w.dir || Math.abs(w.u - A.u) > 0.2) A = look(w, want);
    return Math.min(A.hi, Math.max(A.lo, want));
  }
  function steer(w, want, ds) {
    w.lat += Math.max(-SLANT * ds, Math.min(SLANT * ds, (lane(w, want) - w.lat) * Math.min(1, ds)));
  }

  function bend(x0, z0, x1, z1) {
    let first = Infinity, to = [];
    if (line(x0, z0, x1, z1)) around(BODY, () => {
      const a = Math.max(0, s0), b = Math.min(L, s1); if (l0 >= 0 || l1 <= 0 || a > b || a >= first) return; // beside the line, or behind a nearer one
      for (const l of -l0 < l1 ? [l0, l1] : [l1, l0]) if (Math.abs(l) <= OFF && clearAt(a, l) && clearAt(b, l)) { first = a; to = [a, b].map((s) => [ax + tx * s - tz * l, az + tz * s + tx * l]); break; }
    });
    if (to.length) stat.bends++;
    return to;
  }

  function stand(P, u, lat, r) {
    const i = Math.min(P.n - 2, Math.max(0, Math.floor(u))), g = Math.max(0, r - 0.35), A = [[Math.max(P.lo[i], P.lo[i + 1]) + g, Math.min(P.hi[i], P.hi[i + 1]) - g]]; // the band ends 0.35 m short of a kerb
    let d0 = -(u - i) * P.seg[i]; if (i > 0) d0 -= P.seg[i - 1];
    for (let m = Math.max(0, i - 1); m <= Math.min(P.n - 2, i + 1); d0 += P.seg[m], m++) for (let B = P.near?.[m], j = 0; B && j < B.length; j += N) {
      if (d0 + B[j] > r || d0 + B[j + 1] < -r || !standing(B[j + 4])) continue;
      for (let f = A.length; f-- > 0;) { const [p, q] = A[f], a = B[j + 2] - r, b = B[j + 3] + r; if (b > p && a < q) A.splice(f, 1, ...[[p, a], [b, q]].filter((v) => v[1] >= v[0])); }
    }
    let best = null; for (const [p, q] of A) { const x = Math.min(q, Math.max(p, lat)); if (p <= q && (best === null || Math.abs(x - lat) < Math.abs(best - lat))) best = x; }
    return best;
  }
  return { chart, lane, steer, bend, stand, stats: () => ({ ...stat }) };
}

export function posts(list, half = 0.1) {
  const C = 32, cells = new Map(), key = (i, j) => i * 65536 + j;
  list.forEach((q, i) => { const k = key(Math.floor(q.x / C), Math.floor(q.z / C)); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(i); });
  return {
    near(x0, z0, x1, z1, cb) {
      for (let i = Math.floor(x0 / C); i <= Math.floor(x1 / C); i++) for (let j = Math.floor(z0 / C); j <= Math.floor(z1 / C); j++)
        for (const k of cells.get(key(i, j)) ?? []) cb(k, list[k].x, list[k].z, 0, half, half);
    },
    standing: () => true,
  };
}
