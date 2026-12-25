// The city races: the ten circuits, the five hidden ones – three with a flight, two in the city's traffic – (public/assets/cherkasy/map_races.json), what the menu says of
// them, the lap logic and the player's own times.   node tests/races.test.mjs
import fs from 'node:fs';
import * as THREE from 'three';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TRACKS, BONUS, LAPS, joinTracks } from '../src/game/races/tracks.js';
import { at, project, delta, gapTo, footprint, nextTurn, flown, ringAt, lightsOn, CARS_P, FLY } from '../src/game/races/line.js';
import { createRun, createRecords, gateSpot, clock, signed, START_BACK, TOP, RING, PENALTY } from '../src/game/races/run.js';
import { Shape } from '../src/game/races/props.js';
import { snake, bend } from '../src/ui/racehud.js';
import { createTrace, readTrace, STEP } from '../src/game/races/trace.js';
import { TRACKS as ROUTES } from '../tools/cherkasy/tracks.mjs';
import { FLIGHTS } from '../tools/cherkasy/flights.mjs';
import { LIVE, LIVE_GAP } from '../tools/cherkasy/livelaps.mjs';
import { buildLaneNetwork } from '../src/npc/lanes.js';
import { loadCity } from '../tools/cherkasy/build_tracks.mjs';
import { createPolyMask } from '../src/npc/people/mask.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let bad = 0;
const ok = (c, name, info = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); if (!c) bad += 1; };
const map = JSON.parse(read('public/assets/cherkasy/map.json')), data = JSON.parse(read('public/assets/cherkasy/map_races.json')), every = joinTracks(data), list = every.filter((T) => !T.bonus), sky = every.filter((T) => T.air), live = every.filter((T) => T.live);

// ---- the circuits
ok(list.length === 10 && list.every((T) => T.n > 100), 'ten circuits');
ok(ROUTES.every((R, i) => R.id === TRACKS[i].id && data.tracks[i].id === R.id), 'the routes, the data and the texts are in one order');
ok(list.every((T, i) => !i || T.hard > list[i - 1].hard), 'the easiest first', list.map((T) => T.hard).join(' < '));
ok(ROUTES.every((R, i) => R.rev === data.tracks[i].rev), 'the data is compiled from these routes');
ok(joinTracks({ tracks: data.tracks.slice(1) }).map((T) => T.i).join() === every.slice(1).map((T) => T.i).join(), 'texts of a circuit the data does not have yet are left out');
ok(list.every((T) => T.laps === LAPS) && [...sky, ...live].map((T) => T.laps).join() === BONUS.map((T) => T.laps).join() && joinTracks({ tracks: data.tracks.map(({ laps, ...t }) => t) }).map((T) => T.laps).join() === '5,5,5,5,5,5,5,5,5,5,3,2,2,1,1', 'the laps are in the data; a file without them is an old one: five');
{
  const mask = createPolyMask(map.asphalt), R = map.region; let off = 0, out = 0, gap = 0, narrow = Infinity;
  for (const T of list) for (let i = 0; i < T.n; i++) {
    const j = (i + 1) % T.n;
    if (!mask.has(T.X[i], T.Z[i])) off += 1;
    if (T.X[i] < R.x0 || T.X[i] > R.x1 || T.Z[i] < R.z0 || T.Z[i] > R.z1) out += 1;
    gap = Math.max(gap, Math.abs(Math.hypot(T.X[j] - T.X[i], T.Z[j] - T.Z[i]) - T.step)); narrow = Math.min(narrow, T.L[i] + T.R[i]);
  }
  ok(!off && !out, 'every circuit lies on the asphalt, inside the map', `${off} off, ${out} outside`);
  ok(gap < 2, 'each one closes, its points evenly spaced', `${gap.toFixed(2)} m`);
  ok(narrow > 4.5, 'wide enough everywhere for a car', `the narrowest spot ${narrow.toFixed(1)} m`);
}
ok(list.every((T) => T.len > 1500 && T.len < 5000 && T.gates.length >= 6), 'the length of a lap, the number of checkpoints', list.map((T) => `${Math.round(T.len)}/${T.gates.length}`).join(' '));
ok(list.every((T) => [0, ...T.gates, T.len].every((s, i, a) => !i || (s - a[i - 1] > 40 && s - a[i - 1] < 345))), 'checkpoints are neither crowded nor far apart');
ok(list.every((T) => T.turns.filter((t) => Math.abs(t.ang) > 60).every((t) => T.gates.some((s) => gapTo(T, t.s0, s) < gapTo(T, t.s0, t.s1) + 110) || gapTo(T, t.s1, 0) < 90 || gapTo(T, t.s0, T.len) < 90)), 'a checkpoint behind every real turn: no cutting');
{
  let wrong = 0, any = 0, near = Infinity;
  for (const T of list) { const f = footprint(T); for (let s = 0; s < T.len; s += 7) { const p = at(T, s); any += 1; if (!f.on(p.x, p.z) || !f.on(p.x - p.dz * (p.r - 0.3), p.z + p.dx * (p.r - 0.3))) wrong += 1; } for (const c of T.close) { if (c.kind === 'weave') continue; let d = Infinity; for (let i = 0; i < T.n; i++) d = Math.min(d, Math.hypot(T.X[i] - c.x, T.Z[i] - c.z)); near = Math.min(near, d); } }
  ok(!wrong && near > 5, 'the footprint holds the whole road; no barrier near the line', `${any} spots, the nearest barrier ${near.toFixed(1)} m off`);
}
ok(list.some((T) => T.close.length) && list.every((T) => T.close.every((c) => c.w >= (c.kind === 'weave' ? 2.5 : 5) && ['wall', 'truck', 'cars', 'blocks', 'banner', 'weave'].includes(c.kind) && (!['wall', 'weave'].includes(c.kind) || c.arrow))), 'barred side streets', list.map((T) => T.close.filter((c) => c.kind !== 'weave').length).join(' '));
{ // no two of them touch: nobody parks a bus in a row of cars
  const ends = (c) => { const h = (c.w + (c.kind === 'wall' ? 3 : c.kind === 'weave' ? 0 : 1.6)) / 2, x = -Math.sin(c.dir) * h, z = Math.cos(c.dir) * h; return [[c.x - x, c.z - z], [c.x + x, c.z + z]]; };
  const spots = (c) => { const [a, b] = ends(c); return Array.from({ length: 25 }, (_, i) => [a[0] + (b[0] - a[0]) * i / 24, a[1] + (b[1] - a[1]) * i / 24]); }; let least = Infinity, where = '';
  for (const T of list) { const S = T.close.map(spots); for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) { if (Math.hypot(T.close[i].x - T.close[j].x, T.close[i].z - T.close[j].z) > 40) continue; for (const a of S[i]) for (const b of S[j]) { const d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (d < least) { least = d; where = `${T.id} ${T.close[i].kind} / ${T.close[j].kind}`; } } } }
  ok(least > 2, 'the barriers stand clear of each other', `${least.toFixed(1)} m, ${where}`);
}
{ // the chicanes: tyre walls from either kerb by turns, a car's way past every one, nothing else in them
  let tight = Infinity, wide = 0, sides = true, crowded = 0, count = 0;
  for (const T of list) {
    const bars = T.close.filter((c) => c.kind === 'weave'); count += T.weave.length; if (bars.length !== T.weave.reduce((s, c) => s + c.n, 0)) sides = false;
    for (const c of T.weave) {
      const own = bars.map((b) => ({ b, s: project(T, b.x, b.z).s })).filter((q) => gapTo(T, c.s0 - 12, q.s) < gapTo(T, c.s0 - 12, c.s1 + 12)).sort((a, b) => gapTo(T, c.s0 - 12, a.s) - gapTo(T, c.s0 - 12, b.s));
      if (own.length !== c.n || own.some((q, i) => q.b.arrow !== (i % 2 ? c.side : -c.side))) sides = false; // the arrow shows the open side: away from the kerb it stands at
      for (const { b, s } of own) for (const f of [-0.35, 1.15]) { // the corners of its free end, seen from a car (5.7 x 2.2 m) that drives the line
        const x = b.x + Math.cos(b.dir) * f - Math.sin(b.dir) * b.w / 2 * b.arrow, z = b.z + Math.sin(b.dir) * f + Math.cos(b.dir) * b.w / 2 * b.arrow;
        for (let u = -8; u <= 8; u += 0.5) { const p = at(T, s + u), l = (x - p.x) * p.dx + (z - p.z) * p.dz, o = Math.abs((x - p.x) * -p.dz + (z - p.z) * p.dx); if (Math.abs(l) < 2.85) { tight = Math.min(tight, o - 1.1); wide = Math.max(wide, o); } }
      }
      if (T.gates.some((g) => gapTo(T, c.s0 - 14, g) < gapTo(T, c.s0 - 14, c.s1 + 14)) || T.turns.some((t) => Math.abs(t.ang) > 52 && gapTo(T, c.s0 - 40, t.s0) < gapTo(T, c.s0 - 40, c.s1 + 20)) || gapTo(T, 0, c.s0) < 150 || gapTo(T, c.s1, T.len) < 60) crowded += 1;
    }
  }
  ok(count >= 15 && list.every((T) => T.weave.length), 'a chicane or more on every circuit', list.map((T) => T.weave.map((c) => c.n).join('+')).join(' '));
  ok(sides && !crowded, 'their barriers stand left and right by turns, clear of checkpoints, corners and the start', `${crowded} crowded`);
  ok(tight > 0.5 && wide < 12, 'a car on the line passes the end of every barrier', `with ${tight.toFixed(1)} m to spare at the least`);
}

// ---- the texts
{
  const all = TRACKS.flatMap((T) => [T.name, T.area, T.about, T.story, ...T.streets]);
  ok(all.every((t) => t && !/[—"]|'/.test(t)), 'texts: en dashes, Ukrainian quotes and apostrophes');
  ok(new Set(TRACKS.map((T) => T.name)).size === 10 && TRACKS.every((T) => T.name.length <= 26 && T.about.length <= 150 && T.story.length <= 150), 'every circuit has a name of its own, texts fit', `the longest ${Math.max(...TRACKS.map((T) => Math.max(T.about.length, T.story.length)))}`);
  const names = new Set(map.roads.map((r) => (r.n ?? '').replace(/ʼ/g, '’'))), known = (s) => names.has(s) || names.has(`вулиця ${s}`) || names.has(`${s} вулиця`);
  const lost = TRACKS.flatMap((T) => T.streets.map((s) => s.split(':')[0]).filter((s) => !known(s) && !/^міст /.test(s)));
  ok(!lost.length, 'the streets named are on the map', lost.join(', '));
  // and on the circuit, in the order they are driven: the first s at which 30 m of the line run along a street of that name
  const same = (n, s) => n === s || n === `вулиця ${s}` || n === `${s} вулиця`;
  const enters = (T, s) => {
    const seg = map.roads.filter((r) => same((r.n ?? '').replace(/ʼ/g, '’'), s)).flatMap((r) => { const q = []; for (let i = 0; i + 3 < r.p.length; i += 2) q.push([r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3], r.w / 2 + 1.5]); return q; });
    const on = (x, z) => seg.some(([ax, az, bx, bz, w]) => { const dx = bx - ax, dz = bz - az, t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(x - ax - dx * t, z - az - dz * t) < w; });
    for (let i = 0, n = 0; i < T.n; i++) { n = on(T.X[i], T.Z[i]) ? n + 1 : 0; if (n * T.step >= 30) return i * T.step; } return Infinity;
  };
  const wrong = [...list, ...live].flatMap((T) => { const S = T.streets.map((s) => s.split(':')[0]).filter((s) => !/^міст /.test(s)).map((s) => [s, enters(T, s)]); return S.filter(([, v], i) => !Number.isFinite(v) || (i ? v <= S[i - 1][1] : v > 60)).map(([s, v]) => `${T.id}: ${s} ${v}`); });
  ok(!wrong.length, 'the streets named are the circuit’s own, in driving order from the start line', wrong.join(', '));
}

// ---- a run: a car drawn along the line
function drive(T, laps, { v = 40, dt = 1 / 60, ref = null, from = T.len - START_BACK, path = null } = {}) {
  const run = createRun(T, laps, ref), log = []; let s = from, a = at(T, s), over = -Infinity;
  for (let k = 0; k < 1e6 && !run.done; k++) { s += v * dt; const b = path ? path(s, at(T, s)) : at(T, s); for (const e of run.step(dt, a.x, a.z, b.x, b.z)) log.push(e); over = Math.max(over, run.over); a = { x: b.x, z: b.z }; if (s > T.len * (laps + 1)) break; }
  return { run, log, over }; // over: the farthest past the kerb it ever was
}
{
  let wrong = 0, off = 0;
  for (const T of list) {
    const { run, log } = drive(T, LAPS), want = (T.len * LAPS + START_BACK) / 40, gates = log.filter((e) => e.type === 'gate');
    if (!run.done || run.laps.length !== LAPS || gates.length !== LAPS * T.gates.length || log.at(-1).type !== 'finish') wrong += 1;
    off = Math.max(off, Math.abs(run.time - want) / want, Math.abs(run.laps.reduce((x, y) => x + y) - run.time));
    if (gates.some((e, i) => e.i !== i % T.gates.length)) wrong += 1;
  }
  ok(!wrong && LAPS === 3, 'three laps round every circuit: all checkpoints in order, then the finish');
  ok(off < 0.004, 'the clock: laps add up to the race', off.toFixed(4));
}
{
  const T = list[0], a = drive(T, 1, { dt: 1 / 60 }).run.time, b = drive(T, 1, { dt: 1 / 24 }).run.time;
  ok(Math.abs(a - b) < 0.002, 'the time does not depend on the frame rate', `${a.toFixed(4)} / ${b.toFixed(4)}`);
  const back = createRun(T, 1); let p = at(T, 300); for (let s = 300; s > 200; s -= 0.5) { const q = at(T, s); back.step(1 / 60, p.x, p.z, q.x, q.z); p = q; }
  ok(back.wrong > 1 && back.gate === 0, 'the wrong way is noticed and takes no checkpoint');
  // through the yards past a checkpoint: it is missed, and the way back is offered
  const g = T.gates[1], side = 40, cut = drive(T, 1, { path: (s, q) => { const u = ((s % T.len) + T.len) % T.len, k = u > g - 60 && u < g + 60 ? side : 0; return { x: q.x - q.dz * k, z: q.z + q.dx * k }; } });
  ok(cut.run.gate === 1 && !cut.run.done, 'a checkpoint passed 40 m to the side does not count');
  const m = createRun(T, 1); let c = at(T, T.len - START_BACK); for (let s = -START_BACK; s < g + 40; s += 0.6) { const q = at(T, s), k = s > g - 60 && s < g + 20 ? side : 0, w = { x: q.x - q.dz * k, z: q.z + q.dx * k }; m.step(1 / 60, c.x, c.z, w.x, w.z); c = w; }
  ok(m.missed && Math.abs(delta(T, m.back(), T.gates[0])) < 1, 'it says so and goes back to the last one taken');
  const first = drive(T, 3, { v: 40 }).run, second = drive(T, 1, { v: 50, ref: first.ref });
  ok(second.log.filter((e) => e.type === 'gate').every((e, i, l) => e.split < 0 && (!i || e.split < l[i - 1].split)) && second.log.at(-2).best, 'checkpoints compare with the best lap');
}
{ // the tightest places: the two carriageways of a boulevard, the eight that crosses itself
  let lost = 0; for (const T of list) { const { run, over } = drive(T, 1, { v: 60 }); if (!run.done || over > 0.5) lost += 1; }
  ok(!lost, 'the place on the circuit is never mistaken');
  const T = list.find((q) => q.id === 'lunacharka'); let cross = 0; for (let i = 0; i < T.n; i++) for (let j = i + 40; j < T.n - 40; j++) if (Math.hypot(T.X[i] - T.X[j], T.Z[i] - T.Z[j]) < 5) cross += 1;
  ok(cross > 0, 'the eight crosses itself');
  ok(list.every((q) => { const t = nextTurn(q, 5); return t && t.dist >= 0; }), 'there is always a turn ahead');
}
{ // past a corner of the line the distance is the way to it, not only the part across
  const T = list.find((q) => q.id === 'bulvar'), at0 = at(T, 300), far = project(T, at0.x + 60 * at0.dx - 25 * at0.dz, at0.z + 60 * at0.dz + 25 * at0.dx, 300, 8);
  ok(far.far > 50 && far.over > 40, 'a spot far ahead is not taken for one on the line', `${far.far.toFixed(0)} m, sideways ${far.d.toFixed(0)}`);
  const w = list.flatMap((q) => q.weave.map((c) => [q, c])).every(([q, c]) => { const n = nextTurn(q, c.s0 - 30); return n.weave && n.turn === c && Math.abs(n.dist - 30) < 1; });
  ok(w, 'the sign shows the chicane before its first barrier');
}
ok(list.every((T) => { const g = gateSpot(T, 0), P = project(T, g.x, g.z); return Math.abs(delta(T, P.s, T.gates[0])) < 4; }), 'a checkpoint stands where its number says');

// ---- three of the hidden ones: up from the street, through rings over the town, down on another street
ok(sky.length === 3 && FLIGHTS.every((F, i) => F.id === BONUS[i].id && F.id === sky[i].id && F.rev === sky[i].rev && data.tracks[10 + i].id === F.id), 'three circuits with a flight, behind the ten');
{
  const C = loadCity(), R = map.region; let steep = 0, hug = 0, tight = Infinity, off = 0, out = 0, down = 0, jump = 0;
  for (const T of sky) {
    const L = gapTo(T, T.air.s0, T.air.s1), Q = Array.from({ length: T.n }, (_, i) => [T.X[i], T.Z[i]]);
    for (let i = 0; i < T.n; i++) {
      const j = (i + 1) % T.n, s = i * T.step, up = Math.min(gapTo(T, T.air.s0, s), gapTo(T, s, T.air.s1)), h = (Q[(i - 8 + T.n) % T.n]), k = Q[(i + 8) % T.n], q = Q[i];
      if (q[0] < R.x0 || q[0] > R.x1 || q[1] < R.z0 || q[1] > R.z1) out += 1;
      if (!flown(T, s)) { if (!C.asphalt(...q)) off += 1; continue; }
      if (flown(T, j * T.step)) { steep = Math.max(steep, Math.abs(T.Y[j] - T.Y[i]) / T.step); const w = 6, a = T.Y[(i - w + T.n) % T.n], b = T.Y[(i + w) % T.n]; if (up > w * T.step + 1) jump = Math.max(jump, Math.abs(b - 2 * T.Y[i] + a) / (w * T.step) ** 2); }
      if (up > 500 && T.Y[i] < C.topAt(...q)) hug += 1; // 14 m over a roof's storeys, within 12 m of the line (nearer the ends it follows a street)
      const a = Math.hypot(h[0] - q[0], h[1] - q[1]), b = Math.hypot(k[0] - q[0], k[1] - q[1]), c = Math.hypot(k[0] - h[0], k[1] - h[1]), area = Math.abs((q[0] - h[0]) * (k[1] - h[1]) - (q[1] - h[1]) * (k[0] - h[0])); if (area > 1) tight = Math.min(tight, a * b * c / (2 * area));
    }
    for (const s of [T.air.s0 + 1, T.air.s1 - 1]) down = Math.max(down, Math.abs(T.Y[Math.round(s / T.step)] - C.heightAt(at(T, s).x, at(T, s).z)));
    if (L < 0.6 * T.len || gapTo(T, 0, T.air.s0) < 400 || gapTo(T, T.air.s1, T.len) < 250) out += 1000;
  }
  ok(!off && !out, 'it begins and ends on the asphalt, with a street to gather speed and one to brake on; most of the lap is flown', `${off} off, ${out} outside`);
  ok(steep < 0.17 && jump < 0.003 && down < 1.5, 'no lift from the spot: a gentle way up and down that leaves the road and meets it', `slope ${steep.toFixed(2)}, bend ${jump.toFixed(4)}, ${down.toFixed(1)} m at the ends`);
  ok(sky.every((T) => T.air.run >= 150 && T.air.run <= 300 && T.turns.every((t) => Math.abs(t.ang) <= 40 || gapTo(T, t.s1, T.air.s0) >= T.air.run)), 'the runway begins behind the last real turn', sky.map((T) => Math.round(T.air.run)).join(' '));
  ok(!hug, 'clear of the roofs all the way');
  ok(tight > 1.05 * FLY.cruise / (FLY.turn / (1 + FLY.cruise / FLY.turnV)), 'both cars can turn as the way does, at the cruising speed', `the tightest bend ${tight.toFixed(0)} m`);
  ok(sky.every((T) => { const g = T.gates.filter((_, i) => ringAt(T, i)); return g.length >= 12 && T.gates.every((s, i) => !!T.ringY[i] === ringAt(T, i)) && g.every((s, i) => !i || (s - g[i - 1] > 200 && s - g[i - 1] < 400)); }), 'rings all along', sky.map((T) => T.ringY.filter(Boolean).length).join(' '));
  const all = BONUS.flatMap((T) => [T.name, T.area, T.about, T.story, ...T.streets]); ok(all.every((t) => t && !/[—"]|'/.test(t)) && BONUS.every((T) => T.name.length <= 26 && T.about.length <= 150 && T.story.length <= 150), 'their texts: the same rules');
}
{ // a flight through the rings, and past one
  const fly = (T, laps, over = () => 0) => { const run = createRun(T, laps), log = [], put = (s) => { const q = at(T, s), u = ((s % T.len) + T.len) % T.len; return { x: q.x, z: q.z, y: T.Y[Math.round(u / T.step) % T.n] + over(u) }; }; let s = -START_BACK, a = put(s); for (let k = 0; k < 1e6 && !run.done && s < T.len * (laps + 1); k++) { s += 1; const b = put(s); for (const e of run.step(1 / 60, a.x, a.z, b.x, b.z, a.y, b.y)) log.push(e); a = b; } return { run, log }; };
  ok(sky.every((T) => { const { run, log } = fly(T, T.laps); return run.done && !run.late && log.filter((e) => e.type === 'gate').length === T.laps * T.gates.length; }), 'a race flown along the line: every ring taken, no penalty', sky.map((T) => T.laps).join('/'));
  const T = sky[0], i = T.ringY.findIndex((y) => y) + 3, g = T.gates[i], a = fly(T, 1), b = fly(T, 1, (u) => (Math.abs(u - g) < 40 ? RING + 6 : 0));
  ok(b.run.done && b.run.late === PENALTY && b.log.filter((e) => e.miss).map((e) => e.i).join() === String(i) && Math.abs(b.run.time - a.run.time - PENALTY) < 1e-6 && Math.abs(b.run.laps[0] - a.run.laps[0] - PENALTY) < 1e-6, 'over a ring: five seconds, and on', `${a.run.time.toFixed(2)} / ${b.run.time.toFixed(2)}`);
}
// ---- the other two: one big lap each in the city's own traffic, along its lanes, nothing barred
ok(live.length === 2 && LIVE.every((F, i) => F.id === BONUS[3 + i].id && F.id === live[i].id && F.rev === live[i].rev && data.tracks[13 + i].id === F.id) && live.every((T) => T.laps === 1 && !T.air), 'two big laps in the traffic, behind the flights');
{
  const C = loadCity(), net = buildLaneNetwork(map, () => 0), usual = list.reduce((s, T) => s + T.len, 0) / list.length; let off = 0, against = 0, beside = 0, legs = 0, corner = 0, far = 0, near = Infinity;
  for (const T of live) {
    for (let i = 0; i < T.n; i++) {
      const x = T.X[i], z = T.Z[i], p = at(T, i * T.step); if (!C.asphalt(x, z)) off += 1; if (T.L[i] + T.R[i] < 5) corner += 1;
      let best = 4, same = 1; for (const l of net.links) { if (Math.hypot(l.cx - x, l.cz - z) > l.len / 2 + 5) continue; const u = Math.min(l.len, Math.max(0, (x - l.ax) * l.dx + (z - l.az) * l.dz)), d = Math.hypot(x - l.ax - l.dx * u, z - l.az - l.dz * u); if (d < best) { best = d; same = l.dx * p.dx + l.dz * p.dz; } }
      if (best >= 4) beside += 1; else if (same < -0.5 && !T.turns.some((t) => gapTo(T, t.s0 - 15, i * T.step) < gapTo(T, t.s0, t.s1) + 30)) against += 1; // (in a turn it crosses other lanes)
    }
    for (let i = 0; i < T.gates.length; i++) { const g = gateSpot(T, i); for (const e of [-1, 1]) if (C.asphalt(g.x - g.dz * (g.l + 0.95) * e, g.z + g.dx * (g.l + 0.95) * e)) legs += 1; }
    for (const [i, s] of [0, ...T.gates, T.len].entries()) if (i) { const d = s - [0, ...T.gates][i - 1]; far = Math.max(far, d); near = Math.min(near, d); }
  }
  ok(!off && !corner, 'every metre of them on the asphalt, room for a car', `${off} off, ${corner} narrow`);
  ok(!against && beside < 0.12 * live.reduce((s, T) => s + T.n, 0), 'with the traffic, not against it: the nearest lane goes their way', `${against} against; ${beside} points in the crossings`);
  ok(live.every((T) => T.len > 2.5 * usual && T.len < 4 * usual), 'about three times an ordinary lap', live.map((T) => (T.len / usual).toFixed(1)).join(' '));
  ok(live.every((T) => !T.close.length && !T.weave.length), 'no barrier, no chicane'); ok(!legs, 'no leg of a checkpoint on a carriageway'); ok(far <= LIVE_GAP && near > 80, 'a checkpoint every few hundred metres', `${near.toFixed(0)}–${far.toFixed(0)} m`);
  ok(live.every((T) => T.turns.filter((t) => Math.abs(t.ang) > 60).every((t) => T.gates.some((s) => gapTo(T, t.s1, s) < 130))), 'and one behind every real turn');
  ok(live.every((T) => { const { run, log, over } = drive(T, 1, { v: 60 }); return run.done && !run.late && over < 0.5 && log.filter((e) => e.type === 'gate').length === T.gates.length; }), 'a lap along the line takes them all');
  const L = live.map((T) => lightsOn(T, net.links)); ok(L.every((q, k) => q.length >= 15 && q.every((l, i) => l.axis.pair && (!i || l.s > q[i - 1].s) && l.s < live[k].len && l.far < 7)), 'the traffic lights on the way are known, in their order', L.map((q) => q.length).join(' '));
  const T = live[0], twice = { ...T, n: T.n * 2, len: T.len * 2, X: [...T.X, ...T.X], Z: [...T.Z, ...T.Z], L: [...T.L, ...T.L], R: [...T.R, ...T.R] }; ok(lightsOn(twice, net.links).length === 2 * L[0].length, 'one that is passed twice counts twice');
  const c = L[0].find((q) => q.s > 5600 && q.s < 5700), at0 = c && at(T, c.s), hers = net.links.filter((l) => l.signal && /Теліги/.test(l.name) && Math.hypot(l.ax + l.dx * l.len - at0?.x, l.az + l.dz * l.len - at0?.z) < 8); ok(hers.length && hers.every((l) => l.axis === c.axis.pair), 'where Олени Теліги comes into the circle the light of the circle counts, not hers', `${hers.length} of her lanes end there`);
}
{ // hidden until the ten are done, then all five at once
  const mem = new Map(), storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) }, Q = createRecords({ storage, tracks: every }), add = (i) => Q.add(every[i].id, 'cybertruck', { time: 300, laps: [60] }), shut = () => every.slice(10).map((T) => (Q.open(T.i) ? 1 : 0)).join('');
  for (let i = 0; i < 9; i++) add(i); const before = shut(), ten = add(9), after = shut(), more = [10, 11, 12, 13].map(add), last = add(14);
  ok(before === '00000' && ten.all && ten.opened === every[10].id && after === '11111' && more.every((r) => !r.all && !r.crown) && last.crown && !add(14).crown, 'the hidden ones open together behind the tenth race; the last one is said once');
}

// ---- the player's own times
{
  const mem = new Map(), storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  let R = createRecords({ storage, tracks: list });
  ok(!R.trial && !list.some((T) => R.passed(T.id)) && R.of('d', 'roadster').runs === 0 && list.every((T, i) => R.open(i) === (i === 0)), 'nothing raced yet: only the first circuit is open');
  const a = R.add('d', 'cybertruck', { time: 400, laps: [81, 79.5, 80, 80, 79.5], splits: [1, 2] }, 1), b = R.add('d', 'cybertruck', { time: 390.1234, laps: [80, 78, 77.1, 77, 78], splits: [1, 2, 3] }, 2), c = R.add('d', 'cybertruck', { time: 395, laps: [80, 78, 79, 79, 79] }, 3);
  ok(a.record && a.before === null && b.record && b.before === 400 && b.lapRecord && c.place === 2 && !c.record && !c.lapRecord, 'places and records');
  R.passTrial(); R = createRecords({ storage, tracks: list });
  ok(R.trial && R.passed('d') && R.of('d', 'cybertruck').list.map((q) => q.t).join() === '390.123,395,400' && R.of('d', 'cybertruck').best.lap === 77 && R.of('d', 'cybertruck').best.splits.length === 3, 'kept between visits');
  ok(R.of('d', 'roadster').list.length === 0, 'each car has its own times');
  for (let i = 0; i < 20; i++) R.add('port', 'roadster', { time: 300 - i, laps: [60] });
  ok(R.of('port', 'roadster').list.length === TOP && R.of('port', 'roadster').runs === 20 && R.add('port', 'roadster', { time: 999, laps: [200] }).place === 0, 'the list keeps the best ten');
  const moved = createRecords({ storage, tracks: list.map((T) => (T.id === 'd' ? { ...T, rev: T.rev + 1 } : T)) });
  ok(moved.of('d', 'cybertruck').list.length === 0 && moved.of('port', 'roadster').runs === 21 - 0, 'a circuit laid anew starts from nothing, the others keep theirs');
  { // one after another: a finish opens the next circuit, with either car, and only once
    mem.clear(); let Q = createRecords({ storage, tracks: list }); const add = (i, car = 'cybertruck', t = 300) => Q.add(list[i].id, car, { time: t, laps: [t / 5] }), shut = () => list.map((_, i) => (Q.open(i) ? 1 : 0)).join('');
    Q.passTrial(); const trial = shut(), a1 = add(0, 'roadster'), after1 = shut(), a2 = add(0, 'cybertruck', 280); Q = createRecords({ storage, tracks: list }); const kept = shut(), a3 = add(1);
    ok(trial === '1000000000' && a1.opened === list[1].id && after1 === '1100000000' && a2.opened === null && kept === after1 && a3.opened === list[2].id && shut() === '1110000000', 'a finish opens the next circuit; the trial lap does not');
    const all = list.slice(2).map((_, i) => add(i + 2)); ok(all.at(-1).all && all.at(-1).opened === null && !all.at(-2).all && !add(9).all, 'the tenth one is said once');
    Q = createRecords({ storage, tracks: list.map((T) => ({ ...T, rev: 9 })) }); ok(Q.open(9) && Q.of(list[0].id, 'roadster').runs === 0, 'a circuit laid anew stays open');
  }
  mem.set('cherkasy.races', '{oops'); ok(!createRecords({ storage, tracks: list }).trial, 'a broken record is no trouble');
  ok(createRecords({ storage: { getItem() { throw new Error('off'); }, setItem() { throw new Error('off'); } }, tracks: list }).add('d', 'roadster', { time: 1, laps: [1] }).record, 'storage off: the race still ends well');
}
ok(clock(83.456) === '1:23,46' && clock(59.996) === '1:00,00' && clock(605, 0) === '10:05' && clock(null) === '–' && signed(-0.314) === '−0,31' && signed(1) === '+1,00', 'times read well');

// ---- what stands on the road
{ // every triangle faces the way its normals point: turned round it would not be drawn (the arches were seen from inside)
  const S = new Shape(), bow = Array.from({ length: 12 }, (_, i) => [-6 * Math.cos(i / 11 * Math.PI), 5 * Math.sin(i / 11 * Math.PI)]);
  S.tube(3, 4, 0.6, 0.8, bow, 0.46, () => [1, 1, 1]); const tube = S.i.length / 3; S.tube(3, 4, -1, 0, bow, 0.46, () => [1, 1, 1]); S.box(0, 0, 0, 0.6, 0.8, 1, 0.4, 2, [1, 1, 1]); S.stack(5, 0, 5, 0.33, 0.8, [1, 1, 1]); S.board(1, 0, 2, 0.6, -0.8, 2, 1, 'white', { both: true });
  let turned = 0; for (let k = 0; k < S.i.length; k += 3) { const [a, b, c] = [0, 1, 2].map((q) => S.i[k + q]), P = (v, q) => S.p[3 * v + q], u = [0, 1, 2].map((q) => P(b, q) - P(a, q)), w = [0, 1, 2].map((q) => P(c, q) - P(a, q)), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; if (n.reduce((s, v, q) => s + v * (S.n[3 * a + q] + S.n[3 * b + q] + S.n[3 * c + q]), 0) <= 0) turned += 1; }
  ok(!turned, 'the shapes face outward', `${turned} of ${S.i.length / 3} triangles turned, ${tube} in an arch`);
}
ok([[2, -1], [3, 1]].every(([n, side]) => { const p = snake({ n, side }), x = p.line.match(/-?[\d.]+ -?[\d.]+/g).map((q) => +q.split(' ')[0]); return Math.sign(x[3]) === -side && x.at(-1) === 0; }) && bend(90).line !== bend(-90).line, 'the sign winds away from the first barrier');

// ---- the flight itself, in both cars
{
  const c2 = new Proxy({}, { get: (t, k) => (k in t ? t[k] : /Gradient$/.test(k) ? () => ({ addColorStop() {} }) : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => c2, style: {} }) }; globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
  const { createTestWorld } = await import('../src/game/testworld.js'), { createCar } = await import('../src/game/car/car.js');
  const f = { move: { x: 0, y: 1 }, look: { dx: 0, dy: 0 }, throttle: 1, pitch: 0, jump: false, drop: false, sprint: false }, scene = new THREE.Scene(), car = createCar({ scene, world: createTestWorld({ scene }), camera: new THREE.PerspectiveCamera(60, 1.6, 0.3, 5000), input: { poll: () => f } }), s = car.state;
  const way = (z) => { const u = z - 200, k = u < 0 ? 0 : u < 130 ? u * u * 0.13 / 260 : 0.13 * (u - 65); return Math.min(40, k); }; // a street, a slope of 13 %, level at 40 m
  for (const kind of ['cybertruck', 'roadster']) {
    if (car.kind !== kind) car.swap(kind); car.teleport(new THREE.Vector3(3, 0, 12), 0); Object.assign(f, { throttle: 1, sprint: false }); f.move.x = 0; f.move.y = 1;
    const guide = {}; car.setFlight((p) => Object.assign(guide, { run: p.z < 200, air: p.z >= 200 && !(s.grounded && p.z > 900), y: way(p.z), dy: (way(p.z + 6) - way(p.z - 6)) / 12, up: way(p.z), pull: 0 }));
    let lift = null, sink = 0, most = 0, jolt = 0, vy = 0, was = true; const go = (sec) => { for (let t = 0; t < sec; t += 1 / 60) { car.update(1 / 60); if (!s.grounded) { lift ??= { z: s.p.z, v: Math.hypot(s.v.x, s.v.z) }; sink = Math.max(sink, way(s.p.z) - s.p.y); most = Math.max(most, s.v.y); if (!was) jolt = Math.max(jolt, Math.abs(s.v.y - vy) * 60); } was = s.grounded; vy = s.v.y; } };
    go(16); const v1 = Math.hypot(s.v.x, s.v.z), h1 = s.p.y; ok(lift && lift.z > 198 && lift.z < 280 && lift.v > 29, `${kind}: runs down the street and lifts off at speed`, `${Math.round(lift?.v * 3.6)} km/h`);
    ok(Math.abs(h1 - 40) < 1.5 && most < 13 && jolt < 25 && sink < 6, '  a smooth way up to the line', `${h1.toFixed(1)} m, climbs ${most.toFixed(1)} m/s, no more than ${jolt.toFixed(0)} m/s²`); ok(Math.abs(v1 - FLY.cruise) < 4, '  the cruising speed', `${(v1 * 3.6).toFixed(0)} km/h`);
    f.sprint = true; go(6); ok(Math.abs(Math.hypot(s.v.x, s.v.z) - CARS_P[kind].fly) < 4, '  and Shift is faster', `${(Math.hypot(s.v.x, s.v.z) * 3.6).toFixed(0)} km/h`); f.sprint = false; f.move.y = 0; f.throttle = 0; go(8); ok(!s.grounded && Math.hypot(s.v.x, s.v.z) > FLY.slow - 2, '  no key held: it flies on');
    const home = s.safe.clone(); car.teleport(new THREE.Vector3(3, 40, 500), 0, 50); ok(!s.grounded && s.p.y === 40 && s.safe.equals(home), '  put back into the air, its last spot on a road stays the one it knows');
    car.setFlight(null); for (let k = 0; k < 60; k++) car.update(1 / 60); ok(Number.isFinite(s.p.y) && s.p.y > -5, '  the race over in the air: the car is its own again');
  }
}

// ---- the recording of a race
{
  const T = list[9], rec = createTrace(), way = []; let s = -START_BACK, t = 0, k = 0; const v = 41; // frames of every length, a car put back once, up and down hill
  const put = () => { const q = at(T, s), y = 90 + 12 * Math.sin(s / 90), yaw = Math.atan2(q.dx, q.dz); rec.add(t, q.x, y, q.z, yaw); way.push([t, q.x, y, q.z, yaw]); };
  for (put(); s < T.len * 2; k++) { const dt = [1 / 144, 1 / 60, 1 / 30, 0.1][k % 4]; t += dt; s += v * dt; if (k === 900) s -= 400; put(); }
  const str = rec.end(), w = readTrace(str), last = way.at(-1); let off = 0, turn = 0;
  for (let i = 0, j = 0; i < w.n - 1; i++) { const u = i * STEP; while (way[j + 1] && way[j + 1][0] < u) j++; const a = way[j], b = way[j + 1] ?? a, f = b === a || Math.hypot(b[1] - a[1], b[3] - a[3]) > 15 ? 1 : (u - a[0]) / (b[0] - a[0]), m = (q) => a[q] + (b[q] - a[q]) * f; off = Math.max(off, Math.hypot(w.X[i] - m(1), w.Y[i] - m(2), w.Z[i] - m(3))); const wrap = (q) => Math.atan2(Math.sin(q), Math.cos(q)); turn = Math.max(turn, Math.abs(wrap(w.yaw[i] - a[4] - wrap(b[4] - a[4]) * f))); }
  ok(w.n === Math.floor(t / STEP) + 2 && Math.hypot(w.X[w.n - 1] - last[1], w.Z[w.n - 1] - last[3]) < 0.1, 'a race recorded twice a second, to its last spot', `${w.n} points, ${str.length} letters`);
  ok(off < 0.1 && turn < 0.03, '  every point where the car was', `${off.toFixed(3)} m, ${turn.toFixed(3)} rad`); ok(str.length < w.n * 7.5 && /^[A-Za-z0-9+/=]+$/.test(str), '  and small');
  ok([null, '', '!', 'AAAA', str.slice(0, -5), str.slice(4), '//////////8='].every((q) => { const r = readTrace(q); return !r || r.n > 1; }) && readTrace('AAAA') === null && createTrace().end() === null, '  rubbish does not break the reader');
}

// ---- the game's side
{
  const car = read('src/game/car/car.js');
  const num = (from, k) => +new RegExp(`${k}: ([\\d.]+)`).exec(car.slice(car.indexOf(from)))[1];
  ok(['cybertruck', 'roadster'].every((k) => ['vRoad', 'aEngine', 'pw', 'aBrake', 'latMax'].every((q) => num(k === 'roadster' ? 'const P_RD' : 'const P_CT', q) === CARS_P[k][q])), 'the lap times are worked out with the cars’ own physics');
}
console.log(bad ? `\n${bad} failed` : '\nall passed');
process.exit(bad ? 1 : 0);
