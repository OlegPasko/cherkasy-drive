// City races: ten circuits on streets closed for the time of the race (races/tracks.js, the easiest first), five laps against
// the clock, the best times kept per circuit and per car. L (or the HUD's «Гонки» chip) opens the menu (ui/racemenu.js) on the
// city map. Somebody who has never raced starts with one trial lap on the easiest circuit; from then on every circuit raced to
// the finish, with either car, opens the next one.
//   createRaces({ world, player, hud, input, scene, renderer, camera?, garage, missions?, reward?, storage?, isBlocked?, cut?, onStart? }) -> races
//     world: the city (null without it: the test world has no circuits); player: the car; missions: setHold(bool), they wait while a race is on;
//     reward(n): money for a finish; isBlocked(): something else holds the screen (a card, the opening flight): no invitation then;
//     cut(): the picture jumps (the car is put somewhere else): the exposure starts anew; onStart(): a race begins
//     races.update(dt)   per frame between the car and the HUD; not called while the game is paused (the clock of a race stands then)
//     races.open(id?), races.close(), races.toggle(), races.isOpen   the menu; the game is expected to pause under it
//     races.start(id, car?), races.respawn() (the last checkpoint: R, B, a dip in the river), races.quit()
//     races.active   from the start to the finish card: the HUD shows the race, the car keeps to the ground, V and B are its own
//     races.busy (a veil or the finish card is up: no photo mode), races.phase ('idle' | 'cover' | 'settle' | 'grid' | 'race' | 'done' | 'leave'), races.track, races.run, races.records, races.props, races.ready (Promise)
// A race: the veil comes down, the traffic and the people leave the circuit (sim.closeRoads, people.closeRoads), props.js puts up
// the barriers and the arches, the car goes to the grid; three lights, go. The veil comes down again before it all goes away.
import * as THREE from 'three';
import { cue } from '../audio/cue.js';
import { track as report } from '../analytics.js';
import { localStore } from '../core/storage.js';
import { loadTracks, LAPS, TRIAL_LAPS } from './races/tracks.js';
import { createRun, createRecords, gateSpot, clock } from './races/run.js';
import { footprint, nextTurn, speeds, project, CARS_P } from './races/line.js';
import { createRaceProps } from './races/props.js';
import { createRaceHud, CAR_NAMES } from '../ui/racehud.js';
import { createRaceMenu, LEVEL } from '../ui/racemenu.js';

export const PAY = { trial: 50, first: 200, record: 100, run: 50 }; // ₴ for a finish
const VEIL = 0.32, SETTLE = 0.9, BEAT = 0.95; // s: the veil's fade; the street comes in under it; between the lights
const INVITE_AFTER = 7, INVITE_FOR = 32;
const KEYS = '<kbd>R</kbd> до чекпойнта <kbd>L</kbd> пауза <kbd>Backspace</kbd> вийти';

export function createRaces({ world, player, hud, input, scene, renderer, camera = null, garage, missions = null, reward = null, storage = localStore(), isBlocked = () => false, cut = null, onStart = null }) {
  if (!world?.cherkasy?.ground) return null;
  const sim = () => world.life?.traffic ?? null, crowd = () => world.life?.crowd ?? null;
  const view = createRaceHud({ hud }), menu = createRaceMenu({ map: hud.map }), props = createRaceProps({ scene, world, renderer, camera });
  let list = null, records = null, job = null;
  let phase = 'idle', t = 0, frames = 0, T = null, run = null, trial = false, V = null, px = 0, pz = 0, shown = 0, beat = 0, wet = 0, quitT = 0, idle = 0, invited = 0, wants = false, warned = '', asked = false;
  const spot = new THREE.Vector3(), lost = new THREE.Vector3();

  const load = () => (job ??= loadTracks().then((L) => {
    list = L; records = createRecords({ storage, tracks: L });
    const plain = (q) => ({ id: q.id, i: q.i, name: q.name, get note() { return `Траса ${q.i + 1} з 10 · ${(q.len / 1000).toFixed(1).replace('.', ',')} км за коло · ${this.locked ? `відкриється після траси № ${q.i}` : LEVEL(q.i).name}`; }, color: LEVEL(q.i).color, locked: false, X: q.X, Z: q.Z, n: q.n, step: q.step });
    const flat = L.map(plain);
    hud.map.setRaces?.({ list: flat, onPick: (id) => (menu.isOpen ? menu.pick(id) : api.open(id)), onClose: () => { if (menu.isOpen) api.close(); },
      near(x, z, m) { let best = null, d = m; for (const q of L) { const o = project(q, x, z), at = Math.hypot(q.X[0] - x, q.Z[0] - z) < m * 1.3 ? 0 : o.far; if (at < d) { d = at; best = q.id; } } return best; } });
    api.lock = () => { for (const q of flat) q.locked = !records.open(q.i); }; api.lock();
    return L;
  }).catch((e) => { job = null; console.error('[races] the circuits did not load', e); throw e; }));

  // ---------------------------------------------------------------- the car in a race: on the ground, still on the grid, braking behind the line
  function drive(I) {
    if (I.resetPressed) wants = true;
    const still = phase !== 'race', v = player.velocity.x * Math.sin(player.yaw) + player.velocity.z * Math.cos(player.yaw);
    const y = phase === 'done' ? (v > 1.5 ? -1 : 0) : still ? 0 : I.move.y;
    return { ...I, move: { x: still && phase !== 'done' ? 0 : I.move.x, y }, throttle: y, pitch: 0, sprint: false, drop: false, jump: !still && I.jump && player.grounded, resetPressed: false };
  }
  function put(q) { player.teleport(spot.set(q.x, q.y, q.z), q.yaw); cut?.(); px = player.state.p.x; pz = player.state.p.z; wet = 0; wants = false; }

  // ---------------------------------------------------------------- putting it up and taking it down (under the veil)
  function build() {
    const fp = footprint(T), B = fp.box;
    sim()?.clearWrecks?.();
    sim()?.closeRoads?.((x, z) => x > B.x0 && x < B.x1 && z > B.z0 && z < B.z1 && (fp.on(x, z, 1) || T.close.some((c) => Math.hypot(c.x - x, c.z - z) < c.w / 2 + 3)));
    crowd()?.closeRoads?.((x, z) => fp.on(x, z, 0.5));
    props.build(T, { car: player.kind, name: T.name }); world.barriers = props;
    V = speeds(Array.from({ length: T.n }, (_, i) => [T.X[i], T.Z[i]]), CARS_P[player.kind]);
    run = createRun(T, trial ? TRIAL_LAPS : LAPS, records.of(T.id, player.kind).best);
    put(props.grid); hud.setTrack?.(T, run.gate);
  }
  function clear() {
    if (!T) return;
    sim()?.closeRoads?.(null); crowd()?.closeRoads?.(null); world.barriers = null; props.clear(); sim()?.clearWrecks?.(); // (a rammed barrier car goes too)
    player.setControlOverride(null); hud.setTrack?.(null); hud.setObjective(null); hud.setRacing?.(false); missions?.setHold?.(false); view.hide(); T = run = V = null;
  }
  const go = (p) => { phase = p; t = 0; frames = 0; };

  // ---------------------------------------------------------------- the race
  function start(id, car = player.kind) {
    const next = list?.find((q) => q.id === id); if (!next || !records.open(next.i)) return false;
    menu.close(); view.result(null); view.invite(null); onStart?.(); idle = INVITE_AFTER + INVITE_FOR;
    if (phase === 'race' || phase === 'grid') ended('quit');
    if (car !== player.kind) garage?.toggle({ quiet: true });
    T = next; trial = !records.trial; records.setLast(id);
    missions?.setHold?.(true); hud.setRacing?.(true); player.setControlOverride(drive); view.hide(); hud.setObjective(null);
    view.cover({ title: T.name, sub: trial ? 'Пробне коло' : `${LAPS} кіл · ${CAR_NAMES[player.kind]}` }); go('cover');
    report('race_start', { track: id, car: player.kind, trial });
    return true;
  }
  const ended = (result, extra = {}) => report('race_end', { track: T.id, car: player.kind, trial, result, lap: run?.lap ?? 0, ...extra });
  function quit() {
    if (phase === 'idle' || phase === 'leave') return;
    if (phase !== 'done') ended('quit');
    menu.close(); view.result(null); view.warn(null); view.cover({ title: '', sub: '' }); go('leave');
  }
  function respawn(say = 'Назад до чекпойнта') {
    if (phase !== 'race') return;
    put(props.spot(run.back() + 1.5)); view.split(null, say); cue('race', { kind: 'back' });
  }
  function finish(e) {
    go('done'); const car = player.kind; let data;
    if (trial) { records.passTrial(); reward?.(PAY.trial); data = { trial: true, car, time: e.time }; }
    else {
      const was = records.of(T.id, car).runs, r = records.add(T.id, car, e), pay = !was ? PAY.first : r.record ? PAY.record : PAY.run; api.lock?.(); reward?.(pay);
      data = { trial: false, title: T.name, car, time: e.time, laps: e.laps, best: e.laps.indexOf(Math.min(...e.laps)), ...r, reward: pay, list: records.of(T.id, car).list, next: list[T.i + 1]?.name ?? null, number: T.i + 2 };
    }
    api.last = data;
    props.setGate(null, true); view.warn(null); view.turn(null); hud.setObjective(null); hud.mission.banner('🏁 Фініш!', clock(e.time), data.record ? '#6ee08a' : '#f2c14e');
    cue('race', { kind: 'finish', record: !!data.record }); ended('finish', { time: +e.time.toFixed(2), best_lap: +Math.min(...e.laps).toFixed(2), record: !!data.record });
  }
  const after = { again: () => start(T.id), next: () => start(trial ? T.id : list[T.i + 1].id), menu: () => api.open(trial ? null : api.last?.opened ?? T.id), free: () => quit() };

  function racing(dt) {
    const p = player.state.p, v = Math.hypot(player.velocity.x, player.velocity.z);
    if (wet > 0 && (wet -= dt) <= 0) { respawn('Авто у воді! Назад до чекпойнта'); return; }
    if (wants) { wants = false; respawn(); }
    const events = run.step(dt, px, pz, p.x, p.z); px = p.x; pz = p.z;
    for (const e of events) {
      if (e.type === 'gate') { props.setGate(run.gate, true); hud.setTrack?.(T, run.gate); view.split(e.split); cue('race', { kind: 'gate' }); }
      else if (e.type === 'lap') {
        props.setGate(run.gate, true); hud.setTrack?.(T, run.gate); view.lap(e.lap, e.time, e.best);
        if (e.lap < run.total) { view.split(e.split, e.lap === run.total - 1 ? 'Останнє коло!' : `Коло ${e.lap + 1}`); cue('race', { kind: e.best && e.lap > 1 ? 'best' : 'lap' }); }
      } else { finish(e); return; }
    }
    view.set({ time: run.time, lap: run.lap, lapTime: run.lapTime, best: run.ref?.lap ?? null, way: run.way });
    const i = (Math.floor(run.s / T.step) + Math.ceil(v * 0.3 / T.step)) % T.n, k = v / Math.max(1, V[i]);
    const n = nextTurn(T, run.s); view.turn(n && { dist: n.dist, ang: n.turn.ang, to: n.turn.to, weave: n.weave && n.turn }, k);
    // what is wrong, the worst first; the marker leads back to the next checkpoint
    const turned = run.wrong > 0.9, say = quitT > 0 ? 'Ще раз Backspace – вийти з гонки' : turned ? 'РОЗВЕРНИСЬ!' : run.missed ? 'Чекпойнт пропущено: повернись або тисни R' : run.off > 3.5 ? 'R – до останнього чекпойнта' : '';
    if (say !== warned) { warned = say; const loud = turned && quitT <= 0; view.warn(say || null, loud); if (loud) cue('race', { kind: 'wrong' }); }
    if (run.missed || run.off > 3.5 || run.wrong > 0.9) { const g = gateSpot(T, run.gate); hud.setObjective(lost.set(g.x, p.y + 2, g.z)); } else hud.setObjective(null);
  }

  const crashed = player.onEvents; // (the missions listen there too)
  player.onEvents = (ev) => { crashed?.(ev); if (phase === 'race') for (const e of ev) if (e.type === 'splash') wet = 0.9; };
  input?.bind?.('races', ['KeyL']);

  const api = {
    get isOpen() { return menu.isOpen; }, get active() { return phase !== 'idle'; }, get busy() { return view.cardOpen || phase === 'cover' || phase === 'settle' || phase === 'leave'; }, get phase() { return phase; }, get track() { return T; }, get run() { return run; }, get records() { return records; }, get list() { return list; },
    props, view, menu, last: null, get ready() { return load(); }, start, quit, respawn, clear,
    async open(id = null) {
      try { await load(); } catch { hud.mission.banner('Гонки не завантажились', 'Перевір інтернет і спробуй ще раз', '#ff8a6a'); return; }
      if (phase === 'cover' || phase === 'settle' || phase === 'leave') return;
      view.invite(null); view.result(null); invited = INVITE_FOR; input?.unlock?.(); records.ask(true);
      // the one asked for, the one on, or the next to race: the first not raced to the finish yet, or the last one driven
      const waits = phase === 'race' || phase === 'grid', fresh = list.find((q) => !records.passed(q.id));
      const pick = id ?? (waits ? T.id : fresh?.id ?? records.last ?? list[0].id);
      menu.open({ tracks: list, of: records.of, open: records.open, car: player.kind, pick, trial: records.trial, running: waits ? T.name : null }, {
        start: (q) => start(q, menu.car), car: (kind) => menu.refresh({ car: kind }), close: () => api.close(), quit: () => { menu.close(); quit(); },
      });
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
      if (phase === 'cover') { if (t > VEIL) { build(); go('settle'); } }
      else if (phase === 'settle') {
        player.state.parkT = 0; // (the Roadster would open its doors on the grid)
        if (t > SETTLE && frames > 8) { const b = records.of(T.id, player.kind); view.cover(null); view.show({ name: T.name, laps: LAPS, trial, best: b.best?.lap ?? null, record: b.list[0]?.t ?? null, keys: KEYS }); view.set({ time: 0, lap: 1, lapTime: 0, way: 0 }); beat = 0; go('grid'); }
      } else if (phase === 'grid') {
        player.state.parkT = 0; const n = Math.floor((t - 0.7) / BEAT) + 1;
        if (n > beat && n <= 3) { beat = n; view.count(4 - n); props.setLights(n); cue('race', { kind: 'count' }); }
        else if (n > 3) { go('race'); view.count('go'); props.setLights('go'); props.setGate(0); cue('race', { kind: 'go' }); quitT = 0; wants = false; warned = ''; px = player.state.p.x; pz = player.state.p.z; }
      } else if (phase === 'race') { if (t > 1.1 && t - dt <= 1.1) view.count(null); racing(dt); }
      else if (phase === 'done') { if (t > 1.7 && t - dt <= 1.7 && !menu.isOpen) { input?.unlock?.(); hud.mission.banner(null); view.result(api.last, (a) => after[a]()); } }
      else if (phase === 'leave' && t > VEIL) { if (T) { clear(); t = 0; frames = 0; sim()?.keepClear?.({ x: player.state.p.x, z: player.state.p.z, r: 45 }); return; } if (frames > 5) { sim()?.keepClear?.(null); view.cover(null); phase = 'idle'; } }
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
