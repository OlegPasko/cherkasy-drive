// Headless checks for the traffic area: lane network on the real map (streets that cross meet at a junction), a simulated
// two minutes around the centre with no car inside another on any frame, signals, player ram -> wreck -> sleep (never on
// its bumper), dents, collision push-out, glb names vs the vehicle catalog. The simulation is not seeded on purpose:
// every run is another one.
//   node tests/traffic.test.mjs
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { buildLaneNetwork, signalPhase, createSignalHold } from '../src/npc/lanes.js';
import { VTYPES, makeModels } from '../src/npc/vehicles.js';
import { createTrafficSimulation } from '../src/npc/traffic.js';
import { createWrecks } from '../src/npc/wrecks.js';
import { settlePosts } from '../src/world/cherkasy/traffic.js';

const root = new URL('../', import.meta.url);
let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) fails++; };

const map = JSON.parse(readFileSync(new URL('public/assets/cherkasy/map.json', root)));
const net = buildLaneNetwork(map, (x, z) => 0.002 * x); // a gentle slope to exercise pitch
console.log('network', net.stats);
ok(net.links.length > 3000, `lane links ${net.links.length}`);
ok(net.links.every(L => Number.isFinite(L.ax + L.az + L.dx + L.dz + L.len) && L.len > 0), 'links finite, positive length');
ok(net.links.every(L => L.out.every(m => m.path.len > 0 && m.path.x.every(Number.isFinite))), 'move paths finite');
const sinks = net.links.filter(L => !L.out.length).length;
ok(sinks < net.links.length * 0.01, `links without a way on: ${sinks}`);
ok(net.signals.length > 20, `signal heads ${net.signals.length}`);
ok(net.links.some(L => L.bridge), 'bridge links flagged');
ok(buildLaneNetwork({ roads: [] }, null).links.length === 0, 'empty map -> empty network');
{ // issue #31: no lanes out on the grass past the map region (its asphalt ends 150 m past it)
  const R = map.region, past = net.links.filter(L => [0, L.len].some(s => { const x = L.ax + L.dx * s, z = L.az + L.dz * s; return x < R.x0 - 150 || x > R.x1 + 150 || z < R.z0 - 150 || z > R.z1 + 150; })).length;
  ok(past === 0, `lanes past the map's edge: ${past}`);
}
{ // two streets that cross, or one that ends on another's line, meet there though the map holds no common point
  const road = (p, o) => ({ p, w: 6.5, c: 'residential', k: 'm', ...o }), A = road([-80, 0, 80, 0]);
  const legs = (b) => buildLaneNetwork({ roads: [A, b] }, null).nodes.filter(n => n.junction && Math.abs(n.z) < 1 && Math.abs(n.x) < 40).map(n => n.legs).join();
  const X = legs(road([5, -80, 5, 80])), T = legs(road([20, 0.2, 20, 90])), over = legs(road([5, -80, 5, 80], { br: 1 }));
  ok(X === '4' && T === '3' && over === '', `lost joints restored: a crossing (${X} legs), a side street (${T}), none under a bridge (${over || 0})`);
  // on the real map no lane crosses another away from a junction, bridges aside
  const J = net.nodes.filter(n => n.junction), ls = net.links.filter(L => !L.bridge), loose = [];
  for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) {
    const a = ls[i], b = ls[j], r = (a.len + b.len) / 2;
    if (Math.abs(a.cx - b.cx) > r || Math.abs(a.cz - b.cz) > r) continue;
    const d = a.dx * b.dz - a.dz * b.dx, ex = b.ax - a.ax, ez = b.az - a.az, s = (ex * b.dz - ez * b.dx) / d, t = (ex * a.dz - ez * a.dx) / d;
    if (!(s > 0 && s < a.len && t > 0 && t < b.len)) continue;
    const x = a.ax + a.dx * s, z = a.az + a.dz * s;
    if (!J.some(n => Math.hypot(n.x - x, n.z - z) < 30)) loose.push([Math.round(x), Math.round(z)]);
  }
  ok(!loose.length, `lanes crossing with no junction: ${loose.length} ${loose.slice(0, 4).join(' ')}`);
}
{ // no signal post stands on a carriageway
  const M = map.roads.filter(r => r.k === 'm').map(r => { const X = r.p.filter((_, i) => !(i % 2)), Z = r.p.filter((_, i) => i % 2); return { p: r.p, h: r.w / 2, x0: Math.min(...X) - r.w, x1: Math.max(...X) + r.w, z0: Math.min(...Z) - r.w, z1: Math.max(...Z) + r.w }; });
  const free = (x, z) => !M.some(({ p, h, x0, x1, z0, z1 }) => {
    if (x < x0 || x > x1 || z < z0 || z > z1) return false;
    for (let k = 0; k + 3 < p.length; k += 2) {
      const ex = p[k + 2] - p[k], ez = p[k + 3] - p[k + 1], t = Math.max(0, Math.min(1, ((x - p[k]) * ex + (z - p[k + 1]) * ez) / (ex * ex + ez * ez || 1)));
      if (Math.hypot(p[k] + ex * t - x, p[k + 1] + ez * t - z) < h) return true;
    }
    return false;
  });
  const S = settlePosts(net.signals, free, () => 0), on = (l) => l.filter(s => !free(s.x, s.z)).length, far = Math.max(...S.map((s, i) => Math.hypot(s.x - net.signals[i].x, s.z - net.signals[i].z)));
  ok(on(S) === 0, `signal posts on a carriageway: ${on(S)} of ${S.length} (${on(net.signals)} before they step aside, by ${far.toFixed(1)} m at most)`);
}
{ // one plan: axis 0 and axis 1 are never both green
  const ax = net.links.find(L => L.signal).axis, other = { o: ax.o, g: 1 - ax.g };
  let clash = 0, greens = 0;
  for (let t = 0; t < 96; t += 0.5) { const a = signalPhase(t, ax), b = signalPhase(t, other); if (a === 2) greens++; if (a > 0 && b > 0) clash++; }
  ok(clash === 0 && greens > 50, `signal axes exclusive (greens ${greens}, clashes ${clash})`);
}
{ // held green for somebody's way, from any moment of the cycle: at once or after the amber of the street across, never both open, no green cut off without its amber, and in the end back to its own time
  const A = net.links.find(L => L.signal).axis, B = A.pair, hold = createSignalHold(), dt = 0.1; let clash = 0, cut = 0, late = 0, lost = 0, t = 0, was = null; const amber = [9, 9]; // how long a light that was green has been amber
  const go = (axes, sec) => { hold.want(axes); let green = false; for (let u = 0; u < sec; u += dt) {
    t += dt; hold.step(t, dt); const now = [A, B].map(ax => signalPhase(t, ax)); if (now[0] && now[1]) clash++; now.forEach((p, k) => { if (was && !p && (was[k] === 2 || was[k] === 1 && amber[k] < 2.85)) cut++; amber[k] = p !== 1 ? 0 : was?.[k] === 1 ? amber[k] + dt : was?.[k] === 2 ? dt : 9; }); was = now;
    if (axes) { const p = signalPhase(t, axes[0]); if (p === 2) green = true; else if (green) lost++; else if (u > 3.3) late++; } } };
  for (let k = 0; k < 40; k++) { go([A], 7 + k * 0.7 % 9); go([B], k % 3 ? 8 : 1.3); go(null, k % 4 ? 11.3 + k * 1.7 % 48 : 0.7); }
  for (let k = 0; k < 97; k++) { go([k % 2 ? A : B], 10.3); go(null, 38.2); } // let go in every half second of the cycle
  go(null, 60); ok(A.pair === B && B.pair === A && !clash && !cut && !late && !lost, `a light held green (both open ${clash}, cut off ${cut}, late ${late}, lost ${lost})`);
  ok(A.held === undefined && B.held === undefined && [0, 9, 20, 31].every(u => signalPhase(u, A) === signalPhase(u, { o: A.o, g: A.g })), 'let go, it is its own again');
}

// ---- simulation around Soborna square with fallback bodies (drawn into a scene without a renderer)
const scene = new THREE.Scene(), models = makeModels();
const sim = createTrafficSimulation({ scene, net, models, density: 0.8, hooks: { heightAt: (x, z) => 0.002 * x } });
const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 3000);
cam.position.set(0, 60, 80); cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
const walkers = [];
sim.setPeds({ walkers });
const t0 = performance.now();
let maxMs = 0, minCars = Infinity, maxCars = 0, overl = 0, worst = '';
// the car right ahead of c on its way (its lane, the turn it takes, the lane after) and how far it is, middle to middle
const ahead = (c) => {
  const Q = c.mv ? c.mv.cars : c.L.cars, i = Q.indexOf(c), mv = c.mv ?? c.next;
  if (i > 0) return [Q[i - 1], c.mv ? Q[i - 1].ms - c.ms : Q[i - 1].s - c.s];
  if (!mv) return [];
  const o = c.mv ? null : mv.cars.at(-1), d = c.mv ? -c.ms : c.L.len - c.s, last = mv.link.cars.at(-1);
  return o ? [o, d + o.ms] : last ? [last, d + mv.path.len + last.s] : [];
};
const dt = 1 / 30;
for (let i = 0; i < 30 * 120; i++) {
  const a = performance.now();
  sim.update(dt, cam, i * dt);
  maxMs = Math.max(maxMs, performance.now() - a);
  if (i > 30 * 10) { minCars = Math.min(minCars, sim.cars().length); maxCars = Math.max(maxCars, sim.cars().length); }
  for (const c of sim.cars()) {
    if (c.parked) continue;
    const [o, gap] = ahead(c), deep = o && o !== c ? (o.len + c.len) / 2 - gap : 0;
    if (deep > 0.2) { overl++; worst ||= `first at ${(i * dt).toFixed(1)} s: ${c.type} ${deep.toFixed(2)} m into ${o.type}, link ${c.L.id}`; }
  }
}
const st = sim.stats();
console.log('stats', st, `avg ${((performance.now() - t0) / 3600).toFixed(2)} ms/frame, max ${maxMs.toFixed(1)} ms`);
const cars = sim.cars().filter(c => !c.parked);
ok(cars.length > 60, `live cars ${cars.length} (min ${minCars}, max ${maxCars})`);
ok(minCars > maxCars * 0.6, 'population stable');
ok(sim.cars().every(c => Number.isFinite(c.x + c.y + c.z + c.ry + c.pitch)), 'poses finite');
const moving = cars.filter(c => c.v > 1).length;
ok(moving > cars.length * 0.3, `moving ${moving}/${cars.length}`);
ok(st.granted > 100, `junction grants ${st.granted}`);
ok(st.drawn > 0 && st.lod0 + st.lod1 + st.lod2 === st.drawn, `drawn ${st.drawn}`);
ok(overl === 0, `no car inside the one ahead of it on any frame (${overl}) ${worst}`);

// ---- a walker steps onto the lane 14 m (or a hard stop) ahead of a moving car: the car stops short of them
{
  // the lane must be clear well past the walker: a car already ahead stops for them too, and this one queues behind it
  const clear = (c) => { const i = c.L.cars.indexOf(c); return i === 0 || c.L.cars[i - 1].s - c.s > 40; };
  const c = sim.cars().filter(c => !c.parked && !c.mv && c.v > 3 && c.dist < 200 && c.L.len - c.s > 30 && clear(c))[0];
  const fx = Math.cos(c.ry), fz = -Math.sin(c.ry);
  // 14 m, or farther for a fast car: a hard stop (6 m/s², under the sim's B_MAX 8) plus a margin must fit; from 15 m/s
  // no car stops in 14 m
  const at = c.len / 2 + Math.max(14, c.v * c.v / 12 + 4);
  walkers.push({ x: c.x + fx * at, z: c.z + fz * at, road: true });
  for (let i = 0; i < 30 * 6; i++) sim.update(dt, cam, 120 + i * dt);
  const gap = (walkers[0].x - c.x) * fx + (walkers[0].z - c.z) * fz - c.len / 2;
  ok(c.v < 0.3 && gap > 0.8 && gap < 6, `car yields to a walker on the road (gap ${gap.toFixed(1)} m, v ${c.v.toFixed(2)})`);
  walkers.length = 0;
}

// ---- ram: a heavy player box at 20 m/s into the nearest car with room for the box beside it (a neighbour in the next lane
// would be knocked too)
const beside = (c) => { const k = c.wid / 2 + 1, x = c.x + Math.sin(c.ry) * k, z = c.z + Math.cos(c.ry) * k; return sim.cars().every(o => o === c || Math.hypot(o.x - x, o.z - z) > 3.2 + o.len / 2); };
const target = cars.filter(c => c.dist < 150 && beside(c)).sort((a, b) => a.dist - b.dist)[0];
sim.setPlayer(new THREE.Vector3(target.x, target.y, target.z), null, target.y);
sim.update(dt, cam, 200); // index it for collisions
const fx = Math.cos(target.ry), fz = -Math.sin(target.ry), rx = -fz, rz = fx; // hit it from its left side
const v = new THREE.Vector3(-rx * 20, 0, -rz * 20);
const q = { x: target.x + rx * (target.wid / 2 + 1.0), y: target.y, z: target.z + rz * (target.wid / 2 + 1.0), fx: -rx, fz: -rz, hl: 2.6, hw: 1.05, h: 1.8, v, mass: 12000 };
const r = sim.ram(q);
console.log('ram', { hits: r.hits, knocked: r.knocked, severity: r.severity.toFixed(2), dv: r.dv.toArray().map(n => n.toFixed(2)) });
ok(r.knocked === 1 && target.dead, 'rammed car becomes a wreck');
ok(r.dv.length() > 0 && r.dv.length() <= 0.6 * 20 + 1e-6, `player keeps most of its speed (dv ${r.dv.length().toFixed(2)})`);
const w = target.wreck;
ok(w && w.v.length() > 10, `wreck flies (${w.v.length().toFixed(1)} m/s)`);
ok(!!w.mm, 'strong hit dents the wreck (own mesh)');
ok(sim.knock(target) === null, 'no double knock');
const slow = sim.ram({ ...q, v: new THREE.Vector3(-rx * 1, 0, -rz * 1) });
ok(slow.knocked === 0, 'a slow touch does not knock');
for (let i = 0; i < 30 * 12; i++) sim.update(dt, cam, 201 + i * dt);
ok(w.sleep && Math.abs(w.p.y - w.ey - 0.002 * w.p.x) < 0.6, `wreck settles and sleeps (y ${w.p.y.toFixed(2)}, sleep ${w.sleep})`);
ok(Number.isFinite(w.q.x + w.q.w) && Math.abs(w.q.length() - 1) < 1e-3, 'wreck orientation normalised');

// ---- collision: a player standing inside a car footprint is pushed out; above the roof it is supported
// a car with nothing else (car or wreck) within 10 m: a taller neighbour's side or roof would join the contact
const alone = (c) => sim.cars().every(o => o === c || Math.hypot(o.x - c.x, o.z - c.z) > 10) && sim.wrecks.every(w => Math.hypot(w.p.x - c.x, w.p.z - c.z) > 10);
const c2 = sim.cars().filter(c => !c.dead && c.dist < 140 && alone(c))[0];
if (c2) {
  sim.setPlayer(new THREE.Vector3(c2.x, c2.y, c2.z), null, c2.y); sim.update(0, cam, 215);
  const p = new THREE.Vector3(c2.x + 0.2, c2.y + 0.3, c2.z);
  const hit = sim.collideDynamic(p, 1, 1.3);
  ok(hit && hit.push.length() > 0.5 && !hit.grounded, 'inside a car: pushed out');
  const top = sim.collideDynamic(new THREE.Vector3(c2.x, c2.y + c2.h + 0.1, c2.z), 1, 1.3);
  ok(top && top.grounded && Math.abs(top.groundY - (c2.y + c2.h)) < 1e-6, 'on the roof: supported');
  ok(sim.collideDynamic(new THREE.Vector3(c2.x, c2.y + c2.h + 5, c2.z), 1, 1.3) === null, 'high above: no contact');
} else ok(false, 'no car for the collision test');

// ---- mission-style knock of a fake car record + dent
const fake = { type: 'suv2', len: 5.1, wid: 1.9, h: 1.97, color: [0.01, 0.01, 0.01], x: 10, z: 10, y: 0, ry: 0.3, v: 12, pitch: 0, gp: 0, adSeed: 0.37, parked: false, dead: false };
const fw = sim.knock(fake);
ok(fw && fw.v.length() > 11, 'knock accepts a mission car record');
const before = fw.mm ? null : 0;
sim.dent(fw, fw.p.x + 2, fw.p.y, fw.p.z, -1, 0, 0, sim.massOf(fake) * 12);
ok(fw.mm && before === 0, 'dent swaps in an own geometry copy');
ok(sim.massOf('bus') > 5 * sim.massOf('hatch'), `mass: bus ${sim.massOf('bus') | 0} kg, hatch ${sim.massOf('hatch') | 0} kg`);
const mm = sim.makeMesh('suv2', [0.01, 0.01, 0.01], 0.37);
ok(mm?.mesh?.isInstancedMesh && mm.g.attributes.position.count > 0, 'makeMesh -> standalone instanced mesh');
mm.dispose();

// ---- a spot cleared for the player: gone at once, for the collisions of this very frame too, nobody starts there until it is given up, the others go on
{
  const c = sim.cars().find(q => !q.parked && !q.dead && Math.hypot(q.x - cam.position.x, q.z - cam.position.z) < 100), spot = { x: c.x, z: c.z, r: 25 }, there = () => sim.queryCars(spot.x, spot.z, 25).filter(q => !q.parked && Math.hypot(q.x - spot.x, q.z - spot.z) < 25).length, was = there();
  sim.keepClear(spot); const now = there(); let fresh = 0; const known = new Set(sim.cars()); for (let i = 0; i < 90; i++) { sim.update(dt, cam, 220 + i * dt); for (const q of sim.cars()) if (!q.parked && !known.has(q)) { known.add(q); if (Math.hypot(q.x - spot.x, q.z - spot.z) < 20) fresh++; } }
  sim.keepClear(null); ok(was > 0 && now === 0 && !fresh && sim.cars().length > 60, `a cleared spot is empty at once (${was} -> ${now}), no new car on it (${fresh})`);
}

// ---- a wreck left standing on its bumper falls over onto its wheels (a box could balance there for good)
{
  const left = Object.keys(VTYPES).filter(type => [1, -1].some(end => {
    const T = VTYPES[type], W = createWrecks(), w = W.knock({ type, ...T, color: [0, 0, 0], x: 0, z: 0, y: 0, ry: 0.4, v: 0 });
    w.q.setFromEuler(new THREE.Euler(0, 0.4, end * Math.PI / 2, 'YZX')); w.p.y = w.hl; w.v.set(0, 0, 0); w.w.set(0, 0, 0);
    for (let i = 0; i < 30 * 10; i++) W.update(dt, null);
    return !w.sleep || new THREE.Vector3(0, 1, 0).applyQuaternion(w.q).y < 0.9;
  }));
  ok(!left.length, `no wreck stays standing on its bumper (${left.join(' ') || 'all ' + Object.keys(VTYPES).length + ' types fall over'})`);
}

// ---- glb meshes match the catalog
for (const f of ['cars', 'big']) {
  const buf = readFileSync(new URL(`public/assets/vehicles/vehicles_${f}.glb`, root));
  const gl = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  const names = []; gl.scene.traverse(o => { if (o.isMesh) names.push(o.name); });
  const types = names.filter(n => !/_l[12]$/.test(n));
  ok(types.every(t => VTYPES[t] && names.includes(t + '_l1') && names.includes(t + '_l2')), `${f}.glb: ${types.join(' ')} with LODs`);
  const hasAttrs = gl.scene.getObjectByName(types[0]).geometry.attributes;
  ok(hasAttrs.uv1 && hasAttrs.color && hasAttrs.uv, `${f}.glb carries part ids and AO`);
}

console.log(fails ? `\n${fails} FAILED` : '\nall ok');
process.exit(fails ? 1 : 0);
