// City races: ten circuits on streets closed for the time of the race (races/tracks.js, the easiest first), three laps against
// the clock, the best times kept per circuit and per car. L (or the HUD's «Гонки» chip) opens the menu (ui/racemenu.js) on the
// city map. Somebody who has never raced starts with one lap on the easiest circuit that counts for nothing (the trial); from then on every circuit
// raced to the finish, with either car, opens the next one. A circuit not raced yet begins with such a lap too, to get to know it: at its end the car
// stands on the grid again and the race is on (Enter: at once; the menu has a switch for it). When all ten are raced, five hidden ones appear. Three have a flight: a run up a street,
// through rings over the city and down to a street again (player.setFlight; a ring flown past costs PENALTY s). Two are one big lap in the city's own traffic (track.live): no street
// is closed, nothing is barred, only the grid is kept free until the lights; and the traffic lights ahead turn green in time for their queues to be gone (sim.setGreen).
// Everybody's times: every race is recorded (races/trace.js); finished, it waits in the storage and goes to the server under the player's name, asked for on the
// finish card (races/online.js, ui/raceboard.js). The laps before a race are nobody's business.
//   createRaces({ world, player, hud, input, scene, renderer, camera?, garage, missions?, reward?, storage?, isBlocked?, cut?, onStart? }) -> races
//     world: the city (null without it: the test world has no circuits); player: the car; missions: setHold(bool), they wait while a race is on;
//     reward(n): money for a finish; isBlocked(): something else holds the screen (a card, the opening flight): no invitation then;
//     cut(): the picture jumps (the car is put somewhere else): the exposure starts anew; onStart(): a race begins
//     races.update(dt)   per frame between the car and the HUD; not called while the game is paused (the clock of a race stands then)
//     races.open(id?), races.close(), races.toggle(), races.isOpen   the menu; the game is expected to pause under it
//     races.start(id, car?, warm?) (warm: with the lap to get to know it, or without; by itself: on a circuit not raced yet), races.respawn() (the last checkpoint: R, B, a dip in the river), races.quit()
//     races.active   from the start to the finish card: the HUD shows the race, the car keeps to the ground, V and B are its own
//     races.busy (a veil or the finish card is up: no photo mode), races.warm (it is the lap before the race), races.phase ('idle' | 'cover' | 'settle' | 'grid' | 'race' | 'known' (that lap is over) | 'done' | 'leave'), races.track, races.run, races.records, races.online, races.props, races.ready (Promise)
// A race: the veil comes down, the traffic and the people leave the circuit (sim.closeRoads, people.closeRoads), props.js puts up
// the barriers and the arches, the car goes to the grid; three lights, go. The veil comes down again before it all goes away.
import * as THREE from 'three';
import { cue } from '../audio/cue.js';
import { track as report } from '../analytics.js';
import { localStore } from '../core/storage.js';
import { loadTracks, TRACKS } from './races/tracks.js';
import { createRun, createRecords, gateSpot, clock, PENALTY, START_BACK } from './races/run.js';
import { footprint, nextTurn, speeds, project, gapTo, flown, ringAt, at, lightsOn, CARS_P } from './races/line.js';
import { createRaceProps } from './races/props.js';
import { createTrace } from './races/trace.js';
import { createOnline } from './races/online.js';
import { createRaceHud, CAR_NAMES } from '../ui/racehud.js';
import { createRaceMenu, LEVEL, lapsOf } from '../ui/racemenu.js';
import { createRaceBoard } from '../ui/raceboard.js';

export const PAY = { trial: 50, first: 200, record: 100, run: 50 }; // ₴ for a finish
const VEIL = 0.32, SETTLE = 0.9, BEAT = 0.95, KNOWN = 1.4; // s: the veil's fade; the street comes in under it; between the lights; behind the line after the lap to get to know it
const INVITE_AFTER = 7, INVITE_FOR = 32;
const KEYS = '<kbd>R</kbd> до чекпойнта <kbd>L</kbd> пауза <kbd>Backspace</kbd> вийти';
const WARM_KEYS = `<kbd>Enter</kbd> одразу до гонки ${KEYS}`;
const AIR_KEYS = '<kbd>A</kbd><kbd>D</kbd> поворот <kbd>W</kbd> газ <kbd>Shift</kbd> форсаж <kbd>S</kbd> гальмо <kbd>Space</kbd> вище <kbd>X</kbd> нижче <kbd>R</kbd> на трасу';
const FLY_IN = 50; // m/s: back in the air after R
const FREE = 130, WAVE = 700, PASSED = 30; // on an open street, m: no car round the start line under the veil (by the go the first ones are ~60 m off); the traffic lights that far ahead are green, and until he is so far past them
const thou = (t) => Math.round(t * 1000) / 1000;

export function createRaces({ world, player, hud, input, scene, renderer, camera = null, garage, missions = null, reward = null, storage = localStore(), isBlocked = () => false, cut = null, onStart = null }) {
  if (!world?.cherkasy?.ground) return null;
  const sim = () => world.life?.traffic ?? null, crowd = () => world.life?.crowd ?? null;
  const online = createOnline({ storage, onChange: () => redraw() }), board = createRaceBoard({ online, onChange: () => redraw() }), redraw = () => { view.board(); menu.refresh(); };
  const view = createRaceHud({ hud, board }), menu = createRaceMenu({ map: hud.map, board }), props = createRaceProps({ scene, world, renderer, camera });
  let list = null, records = null, job = null;
  let phase = 'idle', t = 0, frames = 0, T = null, run = null, trial = false, warm = false, V = null, px = 0, pz = 0, shown = 0, beat = 0, wet = 0, quitT = 0, idle = 0, invited = 0, wants = false, warned = '', asked = false, py = 0, low = 0, hit = '', sky = false, told = 0, lights = null, waveT = 0, way = null; // way: the race's record on its way
  const spot = new THREE.Vector3(), lost = new THREE.Vector3(), known = new Set(), strange = (q) => !q.bonus && !records.passed(q.id) && !known.has(q.id); // known: driven once since the page was opened; strange: a circuit to get to know first

  const load = () => (job ??= loadTracks().then((L) => {
    list = L; records = createRecords({ storage, tracks: L });
    const plain = (q) => ({ id: q.id, i: q.i, name: q.name, get note() { return `${q.bonus ? 'Бонус' : `Траса ${q.i + 1} з ${TRACKS.length}`} · ${(q.len / 1000).toFixed(1).replace('.', ',')} км за коло · ${this.locked ? `відкриється після траси № ${q.i}` : LEVEL(q.i).name}`; }, color: LEVEL(q.i).color, locked: false, bonus: q.bonus, F: q.F, X: q.X, Z: q.Z, n: q.n, step: q.step });
    const flat = L.map(plain);
    const seen = () => flat.filter((q) => !q.bonus || !q.locked); let count = -1; // (nobody is told of the hidden ones)
    const show = () => { const now = seen(); if (now.length !== count) { count = now.length; hud.map.setRaces?.({ list: now, onPick: (id) => (menu.isOpen ? menu.pick(id) : api.open(id)), onClose: () => { if (menu.isOpen) api.close(); },
      near(x, z, m) { let best = null, d = m; for (const q of seen()) { const o = project(L[q.i], x, z), at = Math.hypot(q.X[0] - x, q.Z[0] - z) < m * 1.3 ? 0 : o.far; if (at < d) { d = at; best = q.id; } } return best; } }); } };
    api.lock = () => { for (const q of flat) q.locked = !records.open(q.i); show(); }; api.lock();
    if (online.name && online.waiting) online.send().then(redraw); // (what did not get through last time)
    return L;
  }).catch((e) => { job = null; console.error('[races] the circuits did not load', e); throw e; }));

  // ---------------------------------------------------------------- the car in a race: on the ground, still on the grid, braking behind the line
  function drive(I) {
    if (I.resetPressed) wants = true;
    const still = phase !== 'race', over = phase === 'done' || phase === 'known', v = player.velocity.x * Math.sin(player.yaw) + player.velocity.z * Math.cos(player.yaw);
    if (!still && T?.air && !player.grounded && guide.air) return { ...I, throttle: I.move.y, pitch: 0, resetPressed: false }; // (the arrows stay what they are on the road; Space and X: higher, lower)
    const y = over ? (v > 1.5 ? -1 : 0) : still ? 0 : I.move.y;
    return { ...I, move: { x: still && !over ? 0 : I.move.x, y }, throttle: y, pitch: 0, sprint: false, drop: false, jump: !still && I.jump && player.grounded, resetPressed: false };
  }
  function put(q) { player.teleport(spot.set(q.x, q.y, q.z), q.yaw, q.fly ? FLY_IN : 0); cut?.(); px = player.state.p.x; pz = player.state.p.z; py = player.state.p.y; wet = low = 0; wants = false; }
  // what the car must know of a flight (car.js setFlight): the line's height at its spot; behind the touchdown it is still led down
  const guide = { run: false, air: false, y: 0, dy: 0, up: 0, pull: 0 }, _g = {}, _a = {};
  function lead(p) {
    if (!T?.air || !run || (phase !== 'race' && phase !== 'done')) { guide.air = false; return null; }
    const A = T.air, s = project(T, p.x, p.z, run.s, 60, _g).s, far = _g.far, on = flown(T, s), down = !player.grounded && guide.air && gapTo(T, A.s1, s) < 260;
    guide.air = (on && !(player.grounded && gapTo(T, s, A.s1) < 320)) || down; // (once down it stays down)
    guide.run = (!on && gapTo(T, s, A.s0) < A.run) || (on && player.grounded && gapTo(T, A.s0, s) < 400);
    guide.up = on ? 0.1 * Math.min(gapTo(T, A.s0, s), gapTo(T, s, A.s1)) : 0; guide.y = props.height(s) - (down || (on && gapTo(T, s, A.s1) < 50) ? 0.5 : 0); guide.dy = guide.air ? (props.height(s + 6) - props.height(s - 6)) / 12 : 0;
    // between the trees of the street at both ends the car finds the middle by itself, unless the driver steers
    const k = guide.air && far < 30 ? Math.min(1, Math.max(0, (55 - guide.up) / 15)) : 0; guide.pull = 0;
    if (k) { const v = player.velocity, q = at(T, s + 18 + 0.55 * Math.hypot(v.x, v.z), _a), a = Math.atan2(q.x - p.x, q.z - p.z) - player.yaw; guide.pull = -k * Math.max(-0.7, Math.min(0.7, 3.2 * Math.atan2(Math.sin(a), Math.cos(a)))); }
    return guide;
  }

  // ---------------------------------------------------------------- putting it up and taking it down (under the veil)
  function build() {
    const fp = T.live ? null : footprint(T), B = fp?.box, g = at(T, -START_BACK);
    sim()?.clearWrecks?.(); sim()?.keepClear?.(T.live ? { x: g.x, z: g.z, r: FREE } : null);
    sim()?.closeRoads?.(T.live ? null : (x, z) => x > B.x0 && x < B.x1 && z > B.z0 && z < B.z1 && (fp.on(x, z, 1) || T.close.some((c) => Math.hypot(c.x - x, c.z - z) < c.w / 2 + 3)));
    crowd()?.closeRoads?.(T.live ? null : (x, z) => fp.on(x, z, 0.5));
    props.build(T, { car: player.kind, name: T.name }); world.barriers = props;
    lights = T.live ? lightsOn(T, sim()?.links ?? []) : null; waveT = 0; sim()?.setGreen?.(null); // (from one race straight into the next)
    V = speeds(Array.from({ length: T.n }, (_, i) => [T.X[i], T.Z[i]]), CARS_P[player.kind], T.air && ((i) => flown(T, i * T.step)));
    run = createRun(T, trial || warm ? 1 : T.laps, records.of(T.id, player.kind).best);
    way = trial || warm ? null : createTrace(); put(props.grid); hud.setTrack?.(T, run.gate);
  }
  function wave() { // the nearest first: of two lights at one crossing it is the one that counts
    waveT = 0.25; sim()?.setGreen?.(lights.map((q) => [gapTo(T, run.s - PASSED, q.s), q.axis]).filter(([d]) => d < WAVE + PASSED).sort((a, b) => a[0] - b[0]).map(([, axis]) => axis));
  }
  function clear() {
    if (!T) return;
    if (lights) { lights = null; sim()?.setGreen?.(null); }
    sim()?.closeRoads?.(null); crowd()?.closeRoads?.(null); world.barriers = null; props.clear(); sim()?.clearWrecks?.(); // (a rammed barrier car goes too)
    player.setControlOverride(null); player.setFlight?.(null); hud.setTrack?.(null); hud.setObjective(null); hud.setRacing?.(false); missions?.setHold?.(false); view.hide(); T = run = V = way = null;
  }
  const go = (p) => { phase = p; t = 0; frames = 0; };

  // ---------------------------------------------------------------- the race
  function start(id, car = player.kind, first = null) {
    const next = list?.find((q) => q.id === id); if (!next || !records.open(next.i)) return false;
    menu.close(); view.result(null); view.invite(null); onStart?.(); idle = INVITE_AFTER + INVITE_FOR;
    if (phase === 'race' || phase === 'grid') ended('quit');
    if (car !== player.kind) garage?.toggle({ quiet: true });
    T = next; trial = !records.trial; warm = !trial && !T.bonus && (first ?? strange(T)); records.setLast(id);
    missions?.setHold?.(true); hud.setRacing?.(true); player.setControlOverride(drive); player.setFlight?.(next.air ? lead : null); sky = false; told = 0; view.hide(); hud.setObjective(null);
    view.cover({ title: T.name, sub: trial || warm ? 'Ознайомче коло, без рейтингу' : `${T.live ? 'Одне велике коло, рух відкрито' : lapsOf(T.laps)} · ${CAR_NAMES[player.kind]}` }); go('cover');
    report('race_start', { track: id, car: player.kind, trial, warm });
    return true;
  }
  function forTime() { // the circuit is known (or he has seen enough): back to the grid, and now it counts
    known.add(T.id); warm = false; view.warn(null); view.split(null); view.turn(null); hud.setObjective(null); view.cover({ title: T.name, sub: `Тепер на час: ${lapsOf(T.laps)}` }); go('cover');
  }
  const ended = (result, extra = {}) => report('race_end', { track: T.id, car: player.kind, trial, warm, result, lap: run?.lap ?? 0, ...extra });
  function quit() {
    if (phase === 'idle' || phase === 'leave') return;
    if (phase !== 'done' && phase !== 'known') ended('quit');
    menu.close(); view.result(null); view.warn(null); view.cover({ title: '', sub: '' }); go('leave');
  }
  function respawn(say = null) {
    if (phase !== 'race') return;
    const q = props.spot(run.back() + 1.5); say ??= q.fly ? 'Назад до кільця' : 'Назад до чекпойнта'; if (T.live) { sim()?.clearWrecks?.(); sim()?.keepClear?.({ x: q.x, z: q.z, r: 18 }); sim()?.keepClear?.(null); } put(q); // (not into somebody's boot)
    view.split(null, say); cue('race', { kind: 'back' });
  }
  function finish(e) {
    if (warm) { ended('known', { time: +e.time.toFixed(2) }); props.setGate(null, true); view.warn(null); view.turn(null); hud.setObjective(null); view.split(null, 'Ознайомче коло позаду'); cue('race', { kind: 'lap' }); go('known'); return; }
    go('done'); const car = player.kind; let data;
    if (trial) { records.passTrial(); reward?.(PAY.trial); data = { trial: true, car, time: e.time }; }
    else {
      const was = records.of(T.id, car).runs, r = records.add(T.id, car, e), pay = !was ? PAY.first : r.record ? PAY.record : PAY.run; api.lock?.(); reward?.(pay);
      const done = way.end(); way = null; board.reset(); online.keep({ track: T.id, rev: T.rev, car, time: thou(e.time), laps: e.laps.map(thou), late: run.late, trace: done });
      (online.name ? online.send() : online.load()).then((s) => { board.tell(done || !online.on ? s?.why : 'slow'); if (s?.ok) report('race_sent', { track: data.track, car, place: board.place(data.track, car) ?? 0, better: !!s.better }); redraw(); });
      data = { trial: false, title: T.name, track: T.id, car, time: e.time, laps: e.laps, best: e.laps.indexOf(Math.min(...e.laps)), ...r, reward: pay, list: records.of(T.id, car).list, next: list[T.i + 1] && records.open(T.i + 1) ? list[T.i + 1].name : null, number: T.i + 2, bonus: T.bonus };
    }
    api.last = data;
    props.setGate(null, true); view.warn(null); view.turn(null); hud.setObjective(null); hud.mission.banner('🏁 Фініш!', clock(e.time), data.record ? '#6ee08a' : '#f2c14e');
    cue('race', { kind: 'finish', record: !!data.record }); ended('finish', { time: +e.time.toFixed(2), best_lap: +Math.min(...e.laps).toFixed(2), record: !!data.record });
  }
  const after = { again: () => start(T.id), next: () => start(trial ? T.id : list[T.i + 1].id), menu: () => api.open(trial ? null : api.last?.opened ?? T.id), free: () => quit() };

  function racing(dt) {
    const p = player.state.p, v = Math.hypot(player.velocity.x, player.velocity.z);
    if (wet > 0 && (wet -= dt) <= 0) { run.step(dt, px, pz, px, pz, py, py); way?.add(run.time - run.late, px, py, pz, player.yaw); respawn(hit); return; } // (the clock goes on)
    if (wants) { wants = false; respawn(); }
    const events = run.step(dt, px, pz, p.x, p.z, py, p.y); way?.add(run.time - run.late, p.x, p.y, p.z, player.yaw); px = p.x; pz = p.z; py = p.y;
    if (T.air) { // on a roof or in a yard under the flight: back up (down early, but on the street it lands on: that is a landing); and the keys that are for the air
      low = player.grounded && run.air && guide.up > 14 && !street(p) ? low + dt : 0; if (low > 0.7) wants = true;
      if (sky === player.grounded) { sky = !player.grounded && guide.air; if (sky !== view.sky) { view.sky = sky; view.keys(sky ? AIR_KEYS : KEYS); } }
      if (told < run.lap && guide.run && player.grounded) { told = run.lap; view.split(null, 'Розганяйся – зараз злітаємо!'); }
    }
    for (const e of events) {
      if (e.type === 'gate') { props.setGate(run.gate, true); hud.setTrack?.(T, run.gate); view.split(e.split, e.miss ? `Повз кільце! +${PENALTY} с` : ''); cue('race', { kind: e.miss ? 'wrong' : 'gate' }); }
      else if (e.type === 'lap') {
        props.setGate(run.gate, true); hud.setTrack?.(T, run.gate); view.lap(e.lap, e.time, e.best);
        if (e.lap < run.total) { view.split(e.split, e.lap === run.total - 1 ? 'Останнє коло!' : `Коло ${e.lap + 1}`); cue('race', { kind: e.best && e.lap > 1 ? 'best' : 'lap' }); }
      } else { finish(e); return; }
    }
    view.set({ time: run.time, lap: run.lap, lapTime: run.lapTime, best: run.ref?.lap ?? null, way: run.way, gate: run.gate });
    const i = (Math.floor(run.s / T.step) + Math.ceil(v * 0.3 / T.step)) % T.n, k = v / Math.max(1, V[i]);
    const n = nextTurn(T, run.s), up = T.air && signs(p, n?.dist ?? Infinity); if (up) view.turn(up, k); else view.turn(n && { dist: n.dist, ang: n.turn.ang, to: n.turn.to, weave: n.weave && n.turn }, k);
    // what is wrong, the worst first; the marker leads back to the next checkpoint
    const turned = run.wrong > 0.9, say = quitT > 0 ? 'Ще раз Backspace – вийти з гонки' : turned ? 'РОЗВЕРНИСЬ!' : run.missed ? (ringAt(T, run.gate) ? 'Кільце не зараховано – тисни R' : run.air ? 'Чекпойнт пропущено – тисни R' : 'Чекпойнт пропущено: повернись або тисни R') : run.off > 3.5 ? (run.air ? 'R – повернутися на трасу' : 'R – до останнього чекпойнта') : '';
    if (say !== warned) { warned = say; const loud = turned && quitT <= 0; view.warn(say || null, loud); if (loud) cue('race', { kind: 'wrong' }); }
    if (run.missed || run.off > 3.5 || run.wrong > 0.9) { const g = gateSpot(T, run.gate); hud.setObjective(lost.set(g.x, ringAt(T, run.gate) ? T.ringY[run.gate] : p.y + 2, g.z)); } else hud.setObjective(null);
  }

  // is a car on the ground under the flight still on the street it lifts off from or lands on
  const street = (p) => run.over < 3 && (gapTo(T, run.s, T.air.s1) < 320 || gapTo(T, T.air.s0, run.s) < 400) && world.cherkasy.ground.onAsphalt(p.x, p.z);
  // what is ahead in the air: the next ring (an arrow to it from the car's nose), the touchdown (or the checkpoint left out before the lift-off); on the road the lift-off, if it comes before the next turn
  function signs(p, turn) {
    if (!run.air) { const d = gapTo(T, run.s, T.air.s0); return d < turn ? { dist: d, ang: 0, word: 'зліт' } : null; }
    const ring = ringAt(T, run.gate); if (!ring && !run.missed) return { dist: gapTo(T, run.s, T.air.s1), ang: 0, word: 'посадка' };
    const g = gateSpot(T, run.gate), dx = g.x - p.x, dz = g.z - p.z, a = Math.atan2(dx, dz) - player.yaw; // yaw grows to the left
    return { dist: Math.hypot(dx, dz), ang: -Math.atan2(Math.sin(a), Math.cos(a)) * 180 / Math.PI, word: ring ? 'кільце' : 'чекпойнт' };
  }
  const crashed = player.onEvents; // (the missions listen there too)
  player.onEvents = (ev) => { crashed?.(ev); if (phase === 'race') for (const e of ev) { if (e.type === 'splash') { wet = 0.9; hit = 'Авто у воді! Назад до чекпойнта'; } else if (e.type === 'crash' && !e.ram && e.severity > 0.22 && run?.air && !player.grounded && !(wet > 0)) { wet = 0.45; hit = 'Удар! Назад на трасу'; } } };
  input?.bind?.('races', ['KeyL']); input?.bind?.('raceNow', ['Enter', 'NumpadEnter']);

  const api = {
    get isOpen() { return menu.isOpen; }, get active() { return phase !== 'idle'; }, get busy() { return view.cardOpen || phase === 'cover' || phase === 'settle' || phase === 'leave'; }, get phase() { return phase; }, get warm() { return warm; }, get track() { return T; }, get run() { return run; }, get records() { return records; }, get list() { return list; },
    props, view, menu, online, last: null, get ready() { return load(); }, start, quit, respawn, clear,
    async open(id = null) {
      try { await load(); } catch { hud.mission.banner('Гонки не завантажились', 'Перевір інтернет і спробуй ще раз', '#ff8a6a'); return; }
      if (phase === 'cover' || phase === 'settle' || phase === 'leave') return;
      view.invite(null); view.result(null); invited = INVITE_FOR; input?.unlock?.(); records.ask(true);
      // the one asked for, the one on, or the next to race: the first not raced to the finish yet, or the last one driven
      const waits = phase === 'race' || phase === 'grid' || phase === 'known', fresh = list.find((q) => !records.passed(q.id));
      const pick = id ?? (waits ? T.id : fresh?.id ?? records.last ?? list[0].id);
      menu.open({ tracks: list.filter((q) => !q.bonus || records.open(q.i)), of: records.of, open: records.open, car: player.kind, pick, trial: records.trial, strange, running: waits ? T.name : null }, {
        start: (q, first) => start(q, menu.car, first), car: (kind) => menu.refresh({ car: kind }), close: () => api.close(), quit: () => { menu.close(); quit(); },
      });
      online.load().then(redraw); // (the menu is there already, the leaders come in)
    },
    close() { menu.close(); if (phase === 'done') quit(); },
    toggle() { if (menu.isOpen) api.close(); else api.open(); },
    update(dt) {
      if (!asked) { asked = true; load().catch(() => {}); } // (lost on the way: the menu asks again)
      if (!(dt > 0)) return;
      t += dt; frames += 1; quitT -= dt;
      if (input?.pressed?.('races') && !menu.isOpen) api.open();
      if (phase === 'idle') { invite(dt); return; }
      if (phase === 'race' && input?.pressed?.('missionAbort')) { if (quitT > 0) { quit(); return; } quitT = 2.5; }
      if (warm && (phase === 'grid' || phase === 'race') && input?.pressed?.('raceNow')) { ended('skip'); forTime(); return; }
      if (phase === 'cover') { if (t > VEIL) { build(); go('settle'); } }
      else if (phase === 'settle') {
        player.state.parkT = 0; // (the Roadster would open its doors on the grid)
        if (t > SETTLE && frames > 8) { const b = records.of(T.id, player.kind); view.cover(null); view.sky = false; view.show({ name: T.name, laps: T.laps, gates: T.gates.length, trial: trial || warm, best: b.best?.lap ?? null, record: b.list[0]?.t ?? null, keys: warm ? WARM_KEYS : KEYS }); view.set({ time: 0, lap: 1, lapTime: 0, way: 0, gate: 0 }); beat = 0; go('grid'); }
      } else if (phase === 'grid') {
        player.state.parkT = 0; const n = Math.floor((t - 0.7) / BEAT) + 1;
        if (n > beat && n <= 3) { beat = n; view.count(4 - n); props.setLights(n); cue('race', { kind: 'count' }); }
        else if (n > 3) { go('race'); if (T.live) sim()?.keepClear?.(null); view.count('go'); props.setLights('go'); props.setGate(0); cue('race', { kind: 'go' }); quitT = 0; wants = false; warned = ''; px = player.state.p.x; pz = player.state.p.z; py = player.state.p.y; way?.add(0, px, py, pz, player.yaw); }
      } else if (phase === 'race') { if (t > 1.1 && t - dt <= 1.1) view.count(null); racing(dt); }
      else if (phase === 'known') { if (t > KNOWN) { forTime(); return; } }
      else if (phase === 'done') { if (t > 1.7 && t - dt <= 1.7 && !menu.isOpen) { input?.unlock?.(); hud.mission.banner(null); view.result(api.last, (a) => after[a]()); } }
      else if (phase === 'leave' && t > VEIL) { if (T) { clear(); t = 0; frames = 0; sim()?.keepClear?.({ x: player.state.p.x, z: player.state.p.z, r: 45 }); return; } if (frames > 5) { sim()?.keepClear?.(null); view.cover(null); phase = 'idle'; } }
      if (lights && (waveT -= dt) <= 0) wave();
      if (T && phase !== 'cover') props.update(dt, { s: run?.s ?? 0, v: Math.hypot(player.velocity.x, player.velocity.z), show: phase === 'race' || phase === 'grid' ? 1 : 0 });
    },
  };
  // the offer to somebody who has never raced: a side card, on three starts at most
  function invite(dt) {
    if (!records || records.trial || invited >= INVITE_FOR || isBlocked()) return;
    if ((idle += dt) < INVITE_AFTER) return;
    if (!shown) { if (records.asked >= 3) { invited = INVITE_FOR; return; } shown = 1; records.ask(); view.invite({ onGo: () => api.open(), onClose: () => { records.ask(true); invited = INVITE_FOR; view.invite(null); } }); }
    if ((invited += dt) >= INVITE_FOR) view.invite(null);
  }
  hud.onRaces = () => api.toggle();
  if (typeof window !== 'undefined') window.__races = api;
  return api;
}
