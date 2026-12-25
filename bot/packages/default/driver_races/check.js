// Could a car have driven this? A light check of a sent race against its circuit, by the trace of its way (src/game/races/trace.js): every checkpoint in
// its order, no faster than the car goes, no leap but back to the last checkpoint, the times adding up. It keeps out made-up numbers, not a patient
// forger; an honest race must never fail it. Half a second between two points leaves open what the game has counted at the edge of a checkpoint (a wide
// one, a line touched and left again, two rings round one corner), and an arch may have stepped along the road (ASIDE), so it does not guess: it follows
// every count that is possible, and the race is fine when one of them gets to the finish. tests/raceapi.test.mjs drives messy races against it.
//   checkRun(track, car, { time, laps [s], late (s of penalties), trace }) -> null (fine) | the reason, for the log
//     track: joinTracks() of the game (decoded, with its number of laps)
import { CARS_P, ringAt, at } from '../../../../src/game/races/line.js';
import { gateSpot, RING, PENALTY, SIDE, NEAR, START_BACK, ASIDE } from '../../../../src/game/races/run.js';
import { readTrace, STEP } from '../../../../src/game/races/trace.js';

const FASTEST = 0.7;  // of the lap worked out for the car: nobody is that good, round the chicanes over the pavement included
const LOOSE = 8;      // m: so far may the way between two points of the trace have been from the straight one
const BACK = 60;      // m round a checkpoint: a car put back stands there, or has driven on for half a second

export function checkRun(T, car, { time, laps, late, trace }) {
  const P = CARS_P[car], n = T.gates.length + 1; // the line is the last checkpoint of a lap
  if (!Array.isArray(laps) || laps.length !== T.laps || ![time, late, ...laps].every((v) => Number.isFinite(v) && v >= 0)) return 'shape';
  if (Math.abs(late / PENALTY - Math.round(late / PENALTY)) > 1e-6) return 'penalties';
  if (Math.abs(laps.reduce((a, b) => a + b, 0) - time) > 0.05) return 'laps do not add up';
  if (Math.min(...laps) < FASTEST * T.par[car]) return 'too fast a lap';
  const way = typeof trace === 'string' ? readTrace(trace) : null; if (!way) return 'no trace';
  if (Math.abs((way.n - 1.5) * STEP - (time - late)) > 0.6 * STEP) return 'the trace is of another length'; // (its last point is the finish)
  const { X, Y, Z } = way, start = at(T, -START_BACK); if (Math.hypot(X[0] - start.x, Z[0] - start.z) > 30) return 'not from the grid';
  const all = n * T.laps, last = way.n - 1, far = Math.max(P.vRoad, T.air ? P.fly : 0) * 1.2 * STEP + 5; // far: more than any car goes in a STEP
  const G = Array.from({ length: n }, (_, k) => { const ring = ringAt(T, k), y = T.ringY?.[k] ?? 0; return (ring || k === n - 1 ? [gateSpot(T, k)] : ASIDE.map((o) => gateSpot({ ...T, gates: [T.gates[k] + o] }, 0))).map((g) => ({ ...g, ring, y })); }); // every place a checkpoint may have
  const off = (g, i) => Math.hypot(X[i] - g.x, Z[i] - g.z), near = (i, k) => (k < 0 ? off(start, i) < BACK : G[k % n].some((g) => off(g, i) < BACK));
  const along = (g, i) => (X[i] - g.x) * g.dx + (Z[i] - g.z) * g.dz, aside = (g, i) => (X[i] - g.x) * -g.dz + (Z[i] - g.z) * g.dx;
  const at1 = (g, i) => { // may the way from point i - 1 to point i have taken a checkpoint here -> 0 | 1: past the ring | null: it was not there
    const a = along(g, i - 1), b = along(g, i) - a, u = b ? (-LOOSE - a) / b : -Infinity, v = b ? (LOOSE - a) / b : Math.abs(a) <= LOOSE ? Infinity : -Infinity, f0 = Math.max(0, Math.min(u, v)), f1 = Math.min(1, Math.max(u, v)); if (!(f0 <= f1)) return null; // f0 .. f1: the part of it that is at its line
    const s = aside(g, i - 1), ds = aside(g, i) - s, s0 = s + ds * f0, s1 = s + ds * f1; if ((s0 * s1 < 0 ? 0 : Math.min(Math.abs(s0), Math.abs(s1))) > (g.ring ? NEAR : g.l + SIDE) + LOOSE) return null; if (!g.ring) return 0;
    const h = Y[i - 1] + 1 - g.y, dh = Y[i] - Y[i - 1], q = ds * ds + dh * dh, f = Math.max(f0, Math.min(f1, q ? -(s * ds + h * dh) / q : f0)); return Math.hypot(s + ds * f, h + dh * f) > RING + LOOSE ? 1 : 0;
  };
  const takes = (at, i) => { if (!at[0].ring && off(at[0], i) > 150) return null; for (const g of at) { const q = at1(g, i); if (q !== null) return q; } return null; }; // (150: the farthest place, half a second and the width of the road)
  let past = new Array(all + 1).fill(Infinity); past[0] = 0; // for every number of checkpoints that may be behind it: the fewest rings flown past on the way there
  for (let i = 1; i <= last; i++) {
    if (Math.hypot(X[i] - X[i - 1], Z[i] - Z[i - 1]) > far) { // put back at the last checkpoint – or at one that it has taken since the last point
      for (let c = 0; c < all - 1; c++) { const g = G[c % n].find((q) => Math.abs(along(q, i - 1)) < far && Math.abs(aside(q, i - 1)) < (q.ring ? NEAR : q.l + SIDE) + far); if (g) past[c + 1] = Math.min(past[c + 1], past[c] + (g.ring && Math.hypot(off(g, i - 1), Y[i - 1] + 1 - g.y) > far + RING ? 1 : 0)); }
      past = past.map((k, c) => (near(i, c - 1) ? k : Infinity)); if (past.every((k) => k === Infinity)) return `a leap at ${(i * STEP).toFixed(1)} s`;
    } else { const got = G.map((at) => takes(at, i)); for (let c = 0; c < (i < last - 1 ? all - 1 : all); c++) if (got[c % n] !== null) past[c + 1] = Math.min(past[c + 1], past[c] + got[c % n]); } // (upwards: two in one step; the last one ends the race)
  }
  if (past[all] === Infinity) { const c = past.findLastIndex((k) => k < Infinity); return `checkpoint ${(c % n) + 1} of lap ${Math.floor(c / n) + 1} not passed`; }
  return past[all] * PENALTY > late + 0.01 ? 'rings flown past' : null;
}
