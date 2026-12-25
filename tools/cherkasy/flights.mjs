// The three hidden circuits with a flight (build_tracks.mjs compiles them with the others): a lap that starts on the street, runs
// up along a straight one, flies over the city through rings and lands on another long street, where its finish line is.
//   FLIGHTS: [{ id, rev, via (the ground part as an open way: from the street it lands on to the end of the one it takes off from), start
//     (on the landing street, past the touchdown), lift, land (where the wheels leave the ground and meet it again, on the way), run? (m of runway before it), weave? (as in tracks.mjs),
//     sky: [[x, z, h], ...] the way through the air and how high over the ground (m), climb?, sink? (the slopes at both ends), trees? (m the way may come under the tree tops at its ends) }]
//   skyway(tail, sky, head) -> [[x, z], ...]   a smooth curve through the points, going on from the street's end and into the next one
//   heights({ Q, step, i0, i1, sky, ground, top, climb, sink }) -> { y, g, low }   the height over the sea at every point from i0 (lift) to
//     i1 (touchdown), gentle at both ends and at the heights asked for between them; the ground under it; the stretches where
//     it comes under top(i) (what it must clear there): [{ from (m behind the lift-off), to, by (m), x, z }]
const hyp = Math.hypot;
export const FLIGHTS = [
  // Байди Вишневецького, Надпільна, up along Смілянська; weaving over the old town, round over the river, past Пагорб Слави and down
  { id: 'fly-centre', rev: 1, via: [[310, -75], [-712, -80], [-708, 478], [-155, 477]], start: [-430, -78], lift: [-470, 478], land: [30, -77], run: 220, climb: 0.15, sink: 0.11,
    sky: [[90, 455, 50], [235, 350, 50], [300, 130, 52], [392, -130, 50], [268, -390, 55], [392, -650, 58], [620, -930, 60], [920, -990, 60], [1130, -800, 56], [1150, -470, 52], [980, -220, 54], [660, -112, 46]] },
  // Героїв Дніпра and up; along the shore to the White Lotus temple, back in a slalom low over the river, round at the port and down
  { id: 'fly-dnipro', rev: 1, via: [[1402, 2461], [1008, 674]], start: [935, 2161], lift: [735, 1110], land: [1185, 2219],
    sky: [[1075, 540, 34], [1080, 280, 46], [990, -30, 52], [880, -400, 52], [760, -900, 50], [730, -1350, 55], [830, -1760, 62], [1130, -1980, 62], [1460, -1840, 55], [1640, -1450, 42], [1700, -1000, 30], [1770, -690, 22], [1640, -380, 34], [1770, -70, 22], [1640, 240, 34], [1760, 550, 22], [1620, 860, 34], [1740, 1170, 22], [1600, 1480, 36], [1690, 1790, 26], [1530, 2100, 38], [1500, 2500, 44], [1480, 2850, 50], [1610, 3070, 50], [1800, 2990, 46], [1760, 2800, 38], [1590, 2630, 22]] },
  // Смілянська, the circle, проспект Хіміків with its bridge and up; the water tower, a slalom to Bohdan's monument, Митниця, the river, the old town and down again
  { id: 'fly-city', rev: 1, via: [[-708, 478], [-3741, 505], [-3798, 2420]], start: [-2460, 484], lift: [-3809, 1560], land: [-1750, 482], weave: [420, 3, 90],
    sky: [[-3740, 2700, 60], [-3400, 2900, 62], [-2900, 2700, 62], [-2420, 2050, 66], [-2050, 1500, 64], [-1560, 1290, 72], [-1250, 1400, 66], [-940, 1270, 66], [-630, 1400, 66], [-320, 1270, 74], [-10, 1390, 66], [300, 1600, 62], [660, 1730, 58], [1080, 1700, 52], [1400, 1420, 42], [1450, 900, 42], [1240, 320, 52], [930, -70, 58], [560, -150, 60], [250, 0, 58], [-60, 215, 56], [-370, 415, 54]] },
];
export const FLIGHTS_RING = 300; // m between two rings

export function skyway(tail, sky, head) {
  const P = [...tail, ...sky.map(([x, z]) => [x, z]), ...head], n0 = tail.length - 1, out = [];
  for (let i = n0; i + 1 <= n0 + sky.length + 1; i++) { // centripetal Catmull-Rom from the street's end to the next street's beginning
    const [a, b, c, d] = [P[i - 1], P[i], P[i + 1], P[i + 2]], t1 = hyp(b[0] - a[0], b[1] - a[1]) ** 0.5, t2 = t1 + hyp(c[0] - b[0], c[1] - b[1]) ** 0.5, t3 = t2 + hyp(d[0] - c[0], d[1] - c[1]) ** 0.5, m = Math.max(2, Math.round(hyp(c[0] - b[0], c[1] - b[1]) / 15));
    for (let k = 0; k < m; k++) {
      const t = t1 + (t2 - t1) * k / m, mix = (p, q, u, v) => [0, 1].map((e) => (p[e] * (v - t) + q[e] * (t - u)) / (v - u));
      const A = mix(a, b, 0, t1), B = mix(b, c, t1, t2), D = mix(c, d, t2, t3), E = mix(A, B, 0, t2), F = mix(B, D, t1, t3); out.push(mix(E, F, t1, t2));
    }
  }
  return out;
}

export function heights({ Q, step, i0, i1, sky, ground, top, climb = 0.13, sink = 0.1 }) {
  const n = Q.length, m = ((i1 - i0) % n + n) % n + 1, at = (k) => Q[(i0 + k) % n], smooth = (A, w) => A.map((_, i) => { let s = 0, c = 0; for (let j = Math.max(0, i - w); j <= Math.min(m - 1, i + w); j++) { s += A[j]; c += 1; } return s / c; });
  const g = Array.from({ length: m }, (_, k) => ground(...at(k))), floor = smooth(g, Math.round(150 / step));
  // the heights asked for, between the points of the way they belong to
  const own = sky.map(([x, z, h]) => { let b = 0, d = Infinity; for (let k = 0; k < m; k++) { const q = hyp(at(k)[0] - x, at(k)[1] - z); if (q < d) { d = q; b = k; } } return [b, h]; });
  const want = Array.from({ length: m }, (_, k) => { const j = own.findIndex(([b]) => b > k); if (j === 0) return own[0][1]; if (j < 0) return own.at(-1)[1]; const [a, u] = own[j - 1], [b, v] = own[j]; return u + (v - u) * (k - a) / (b - a || 1); });
  const ease = (s, k, a) => (s < a ? k * s * s / (2 * a) : k * (s - a / 2)); // from level to the slope k within a metres
  let y = smooth(want.map((h, k) => floor[k] + h), Math.round(60 / step)).map((h, k) => Math.min(h, g[0] + ease(k * step, climb, 130), g[m - 1] + ease((m - 1 - k) * step, sink, 170)));
  y = smooth(y, 6).map((v, k) => (k < 7 ? g[0] + ease(k * step, climb, 130) : k > m - 8 ? g[m - 1] + ease((m - 1 - k) * step, sink, 170) : v));
  const low = []; for (let k = 0; k < m; k++) { const by = top((i0 + k) % n) - y[k]; if (by <= 0) continue; let o = low.at(-1); if (!o || k * step - o.to > 12) low.push(o = { from: k * step, to: 0, by: 0 }); o.to = k * step; if (by > o.by) { o.by = by; [o.x, o.z] = at(k); } }
  return { y, g, low };
}
