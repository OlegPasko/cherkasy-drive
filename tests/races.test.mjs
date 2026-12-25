// The city races: the ten circuits (public/assets/cherkasy/map_races.json), what the menu says of them, the lap logic and
// the player's own times.   node tests/races.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TRACKS, LAPS, joinTracks } from '../src/game/races/tracks.js';
import { at, project, delta, gapTo, footprint, nextTurn, CARS_P } from '../src/game/races/line.js';
import { createRun, createRecords, gateSpot, clock, signed, START_BACK, TOP } from '../src/game/races/run.js';
import { Shape } from '../src/game/races/props.js';
import { snake, bend } from '../src/ui/racehud.js';
import { TRACKS as ROUTES } from '../tools/cherkasy/tracks.mjs';
import { createPolyMask } from '../src/npc/people/mask.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let bad = 0;
const ok = (c, name, info = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); if (!c) bad += 1; };
const map = JSON.parse(read('public/assets/cherkasy/map.json')), data = JSON.parse(read('public/assets/cherkasy/map_races.json')), list = joinTracks(data);

// ---- the circuits
ok(list.length === 10 && list.every((T) => T.n > 100), 'ten circuits');
ok(ROUTES.every((R, i) => R.id === TRACKS[i].id && data.tracks[i].id === R.id), 'the routes, the data and the texts are in one order');
ok(list.every((T, i) => !i || T.hard > list[i - 1].hard), 'the easiest first', list.map((T) => T.hard).join(' < '));
ok(ROUTES.every((R, i) => R.rev === data.tracks[i].rev), 'the data is compiled from these routes');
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
  const wrong = list.flatMap((T) => { const S = T.streets.map((s) => s.split(':')[0]).filter((s) => !/^міст /.test(s)).map((s) => [s, enters(T, s)]); return S.filter(([, v], i) => !Number.isFinite(v) || (i ? v <= S[i - 1][1] : v > 60)).map(([s, v]) => `${T.id}: ${s} ${v}`); });
  ok(!wrong.length, 'the streets named are the circuit’s own, in driving order from the start line', wrong.join(', '));
}

// ---- a run: a car drawn along the line
function drive(T, laps, { v = 40, dt = 1 / 60, ref = null, from = T.len - START_BACK, path = null } = {}) {
  const run = createRun(T, laps, ref), log = []; let s = from, a = at(T, s);
  for (let k = 0; k < 1e6 && !run.done; k++) { s += v * dt; const b = path ? path(s, at(T, s)) : at(T, s); for (const e of run.step(dt, a.x, a.z, b.x, b.z)) log.push(e); a = { x: b.x, z: b.z }; if (s > T.len * (laps + 1)) break; }
  return { run, log };
}
{
  let wrong = 0, off = 0;
  for (const T of list) {
    const { run, log } = drive(T, LAPS), want = (T.len * LAPS + START_BACK) / 40, gates = log.filter((e) => e.type === 'gate');
    if (!run.done || run.laps.length !== LAPS || gates.length !== LAPS * T.gates.length || log.at(-1).type !== 'finish') wrong += 1;
    off = Math.max(off, Math.abs(run.time - want) / want, Math.abs(run.laps.reduce((x, y) => x + y) - run.time));
    if (gates.some((e, i) => e.i !== i % T.gates.length)) wrong += 1;
  }
  ok(!wrong, 'five laps round every circuit: all checkpoints in order, then the finish');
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
  let lost = 0; for (const T of list) { const { run } = drive(T, 1, { v: 60 }); if (!run.done || run.over > 0.5) lost += 1; }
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
  const moved = createRecords({ storage, tracks: list.map((T) => (T.id === 'd' ? { ...T, rev: 2 } : T)) });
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

// ---- the game's side
{
  const car = read('src/game/car/car.js');
  const num = (from, k) => +new RegExp(`${k}: ([\\d.]+)`).exec(car.slice(car.indexOf(from)))[1];
  ok(['cybertruck', 'roadster'].every((k) => ['vRoad', 'aEngine', 'pw', 'aBrake', 'latMax'].every((q) => num(k === 'roadster' ? 'const P_RD' : 'const P_CT', q) === CARS_P[k][q])), 'the lap times are worked out with the cars’ own physics');
}
console.log(bad ? `\n${bad} failed` : '\nall passed');
process.exit(bad ? 1 : 0);
