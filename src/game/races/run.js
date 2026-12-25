// A run round a circuit and what is kept of it: pure logic, no three.js and no page (src/game/races.js drives it).
//   createRun(track, laps, ref?) -> run     ref: { lap, splits } the best lap so far (records.of().best), what the checkpoints compare with
//     run.step(dt, x0, z0, x1, z1, y0?, y1?) -> events   the car went from (x0, z0) to (x1, z1) in dt s; the clock starts at the first step.
//       y0, y1: its height, for the rings of a flight (gate.y of track.ringY). Past a ring instead of through it: PENALTY s on the clock
//       { type: 'gate', i, lap, t (into the lap), split (against the best lap, s, or null), miss (a ring flown past) }, { type: 'lap', lap, time, split (against
//       the best lap until now | null), best (is it the best now) }, { type: 'finish', time, laps, splits (of this run's best lap) }
//       The moment of a crossing is worked out inside the step, not rounded to a frame
//     run.back() -> s   where to put a car that asks for help: just past the last checkpoint it took
//     run: { time, lap (1 ..), lapTime, gate (the next checkpoint's index; track.gates.length: the line), done, laps [s], ref,
//       s (along the circuit), d (sideways of the line, + right), over (m past the kerb), off (s off the road), wrong (s driven the
//       wrong way), missed (the next checkpoint is behind the car), way (0 .. 1 of the race), late (s of penalties), air (the way is flown here) }
//   gateAt(track, i) -> s     gateSpot(track, i) -> { x, z, dx, dz, l, r }   the middle of the road there, its direction, half its width both sides
//   createRecords({ storage, tracks }) -> records   the player's own times, per circuit and per car
//     records.of(id, car) -> { runs, best: { lap, splits } (the best lap) | null, list: [{ t, lap, at (ms) }] best first, TOP at most }
//     records.add(id, car, { time, laps, splits }, at?) -> { place (1 .. | 0: not in the list), record (a new best time), lapRecord, before (the best time until now | null) }
//       (and opened: the id of the circuit this first finish has opened | null, all: with it every circuit is raced – and the hidden ones,
//       tracks with `bonus`, are open; crown: with it those are raced too)
//     records.trial (the trial run is done), records.passTrial(), records.last (the last circuit driven)
//     records.passed(id) (raced to the finish, with any car, whatever became of its line since), records.open(i): the first circuit, and each
//     one after a passed one; the hidden ones all at once, after all the others
//     records.asked (how often the invitation was shown), records.ask(enough?) (once more; enough: never again)
//     Kept in localStorage 'cherkasy.races': { v: 1, trial, asked?, last, passed?: [ids], tracks: { [id]: { rev, [car]: { runs, lap, splits, list: [[t, lap, at], ...] } } } }:
//     the times of a circuit whose rev has changed since are another road's and are dropped.
import { at, project, gapTo, flown, ringAt } from './line.js';

const START_BACK = 14; // m: the grid, behind the line
const SIDE = 5;        // m past the kerbs a checkpoint still counts
const NEAR = 170;      // m: a ring passed no farther off than this is a missed one, not one still to come
export const RING = 10.5, PENALTY = 5; // m: a ring's radius; s: for flying past it
export { START_BACK, SIDE, NEAR };
export const ASIDE = [0, 5, -5, 10, -10, 15, -15, 20, -20, 26, -26, 32]; // m along the road: where a checkpoint may stand instead, the best first (props.js settleGates: a leg of its arch would be in a tree or a pole). The server knows only the first place, and allows for all of them

export const gateAt = (T, i) => (i >= T.gates.length ? 0 : T.gates[i]);
export function gateSpot(T, i) {
  const p = at(T, gateAt(T, i)), k = (p.r - p.l) / 2, w = (p.l + p.r) / 2; // right of (dx, dz) on this map is (-dz, dx)
  return { x: p.x - p.dz * k, z: p.z + p.dx * k, dx: p.dx, dz: p.dz, l: w, r: w };
}

export function createRun(T, laps, ref = null) {
  const n = T.gates.length, spots = Array.from({ length: n + 1 }, (_, i) => ({ ...gateSpot(T, i), ring: ringAt(T, i), y: T.ringY?.[i] ?? 0 }));
  const run = { track: T, total: laps, time: 0, lap: 1, lapTime: 0, gate: 0, done: false, laps: [], ref, s: T.len - START_BACK, d: 0, over: 0, off: 0, wrong: 0, missed: false, way: 0, late: 0 };
  let splits = [], mine = null, last = T.len - START_BACK, lost = 0; // mine: the splits of this run's best lap
  const P = {};
  function cross(when, t, out, miss = false) { // the next checkpoint (or the line) taken
    last = gateAt(T, run.gate);
    if (run.gate < n) {
      splits[run.gate] = t;
      out.push({ type: 'gate', i: run.gate, lap: run.lap, t, split: run.ref?.splits?.[run.gate] !== undefined ? t - run.ref.splits[run.gate] : null, miss });
      run.gate += 1;
      return;
    }
    const split = run.ref ? t - run.ref.lap : null, best = !run.ref || t < run.ref.lap;
    if (t < Math.min(...run.laps, Infinity)) mine = splits;
    if (best) run.ref = { lap: t, splits };
    run.laps.push(t); splits = []; run.gate = 0;
    out.push({ type: 'lap', lap: run.lap, time: t, split, best });
    if (run.laps.length >= laps) { run.done = true; run.time = when; run.way = 1; out.push({ type: 'finish', time: when, laps: run.laps.slice(), splits: mine }); }
    else { run.lap += 1; run.lapTime = run.time - when; }
  }
  function step(dt, x0, z0, x1, z1, y0 = 0, y1 = 0) {
    const out = [];
    if (run.done || !(dt > 0)) return out;
    const was = run.time;
    run.time += dt; run.lapTime += dt;
    const g = spots[run.gate], a0 = (x0 - g.x) * g.dx + (z0 - g.z) * g.dz, a1 = (x1 - g.x) * g.dx + (z1 - g.z) * g.dz;
    if (a0 < 0 && a1 >= 0) {
      const f = -a0 / (a1 - a0), x = x0 + (x1 - x0) * f, z = z0 + (z1 - z0) * f;
      const side = Math.abs((x - g.x) * -g.dz + (z - g.z) * g.dx);
      if (g.ring) {
        const miss = Math.hypot(side, y0 + (y1 - y0) * f + 1 - g.y) > RING + 1.5; // (1 m: the car's middle; its wing may touch the rim)
        if (side < NEAR) { if (miss) { run.time += PENALTY; run.lapTime += PENALTY; run.late += PENALTY; } cross(was + dt * f + (miss ? PENALTY : 0), run.lapTime - dt * (1 - f), out, miss); }
      } else if (side < g.l + SIDE) cross(was + dt * f, run.lapTime - dt * (1 - f), out);
      if (run.done) return out;
    }
    // where on the circuit: near the last spot, or (after a trip through the yards) anywhere between the checkpoints
    const next = gateAt(T, run.gate), len = gapTo(T, last, next) || T.len, mx = (x1 - x0) / dt, mz = (z1 - z0) / dt, v = Math.hypot(mx, mz);
    project(T, x1, z1, run.s, 40, P);
    if (P.over > 14) { if ((lost += dt) > 0.5) project(T, x1, z1, last + len / 2, len / 2 + 60, P); } else lost = 0;
    run.s = P.s; run.d = P.d; run.over = P.over;
    run.air = flown(T, P.s); run.off = P.over > (run.air ? 45 : 3) ? run.off + dt : 0;
    if (v > 3) run.wrong = mx * P.dx + mz * P.dz < -0.5 * v ? run.wrong + dt : 0;
    const past = gapTo(T, next, run.s);
    run.missed = past > 14 && past < T.len / 2;
    const s = run.gate || run.s < T.len / 2 ? run.s : 0; // (the grid is behind the line)
    run.way = Math.min(1, (run.laps.length + s / T.len) / laps);
    return out;
  }
  return Object.assign(run, { step, back() { run.s = last; run.off = run.wrong = lost = 0; return last; } });
}

// ------------------------------------------------------------------------------------------------ the player's own times
export const TOP = 10;
const KEY = 'cherkasy.races', ms = (t) => Math.round(t * 1000) / 1000;
export function createRecords({ storage = null, tracks }) {
  let D = null;
  try { D = JSON.parse(storage?.getItem(KEY) || 'null'); } catch { /* storage off or a bad record */ }
  if (!D || D.v !== 1 || typeof D.tracks !== 'object') D = { v: 1, trial: false, last: null, tracks: {} };
  const revOf = new Map(tracks.map((T) => [T.id, T.rev ?? 1]));
  const save = () => { try { storage?.setItem(KEY, JSON.stringify(D)); } catch { /* storage off */ } };
  const row = (id, car) => { const t = D.tracks[id]; return t && t.rev === revOf.get(id) && Array.isArray(t[car]?.list) ? t[car] : null; };
  const passed = (id) => !!D.passed?.includes(id), plain = tracks.filter((T) => !T.bonus), hidden = tracks.filter((T) => T.bonus), open = (i) => (tracks[i]?.bonus ? plain.every((T) => passed(T.id)) : i === 0 || passed(tracks[i - 1]?.id) || passed(tracks[i]?.id));
  return {
    get trial() { return !!D.trial; }, passTrial() { if (!D.trial) { D.trial = true; save(); } },
    passed: (id) => passed(id), open: (i) => open(i),
    get asked() { return D.asked ?? 0; }, ask(enough = false) { const n = enough ? 99 : (D.asked ?? 0) + 1; if (n > (D.asked ?? 0)) { D.asked = n; save(); } },
    get last() { return D.last; }, setLast(id) { if (D.last !== id) { D.last = id; save(); } },
    of(id, car) { const r = row(id, car); return { runs: r?.runs ?? 0, best: r?.lap ? { lap: r.lap, splits: r.splits ?? [] } : null, list: (r?.list ?? []).map(([t, lap, at]) => ({ t, lap, at })) }; },
    add(id, car, { time, laps, splits = [] }, at = Date.now()) {
      if (D.tracks[id]?.rev !== revOf.get(id)) D.tracks[id] = { rev: revOf.get(id) };
      const r = row(id, car) ?? (D.tracks[id][car] = { runs: 0, lap: null, splits: [], list: [] }), t = ms(time), lap = ms(Math.min(...laps)), before = r.list[0]?.[0] ?? null;
      const lapRecord = r.lap === null || lap < r.lap, place = r.list.filter((q) => q[0] <= t).length + 1;
      r.runs += 1; if (lapRecord) { r.lap = lap; r.splits = splits.map(ms); }
      r.list.splice(place - 1, 0, [t, lap, at]); r.list.length = Math.min(TOP, r.list.length);
      const next = tracks[tracks.findIndex((T) => T.id === id) + 1], shut = next && !open(tracks.indexOf(next)); // (this finish may open it)
      const first = !passed(id); if (first) (D.passed ??= []).push(id);
      D.last = id; save();
      return { place: place <= TOP ? place : 0, record: place === 1, lapRecord, before, opened: shut && open(tracks.indexOf(next)) ? next.id : null, all: first && !hidden.some((T) => T.id === id) && plain.every((T) => passed(T.id)), crown: first && hidden.some((T) => T.id === id) && hidden.every((T) => passed(T.id)) };
    },
    reset() { D = { v: 1, trial: false, last: null, tracks: {} }; save(); },
  };
}

// 83.456 -> "1:23,46" (a race), "0:48,20" (a lap): Ukrainian writes a decimal comma
export function clock(t, digits = 2) {
  if (t === null || t === undefined || !Number.isFinite(t)) return '–';
  const k = 10 ** digits, n = Math.round(t * k), s = Math.floor(n / k), m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}${digits ? `,${String(n % k).padStart(digits, '0')}` : ''}`;
}
export const signed = (d, digits = 2) => `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(digits).replace('.', ',')}`;
