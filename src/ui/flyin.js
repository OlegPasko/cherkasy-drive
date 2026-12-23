// The opening: while the city loads the loading screen shows a still of it from the air, slowly zooming (index.html
// #loading .open, plain CSS, so it moves whatever the main thread is doing); then the live camera takes the picture
// over at the same framing and dives down to the car.
//
//   createFlyIn({ camera, car, overlay, collision = null, cut = null, enabled = true, home = null, time = 5.4 }) -> fly
//     fly.start({ skip = false }?) -> Promise   begins the flight (resolves when the camera is the car's again; at once when disabled or skipped,
//                              when the tab is hidden or when the system asks for reduced motion); the overlay fades
//                              out over the first frames
//     fly.active               true while flying: the car is held, body.flying hides the HUD
//     fly.update(dt)           a system right after the car's (the car sets its chase camera, the flight overrides it)
//     fly.pose(s)              puts the camera at the flight's point s (0 the still .. 1 the car); the still is pose(0)
//     fly.plan() -> way        picks the way down (see WAYS); the first frame of a flight calls it, a test may too
//     collision: world.collision (inside, terrainHeight): the way down that meets no building is taken
//     cut(): called once the camera stands at the start of the flight (the post chain settles its exposure there)
//     home: [x, z] the start spot the still was taken at: a car elsewhere gets a white veil over the change of picture
// Any key, click or tap ends the flight early (no cut: the rest of the way runs in half a second), and so does a machine
// too slow for it: a frame takes it on by 0.05 s at most, so at a few frames a second it would last half a minute (LATE).
//
// The path is told in the car's own frame, so it works anywhere in the city: the distance from START.far to the chase
// camera's on a logarithmic scale (an even zoom, not a plunge that brakes), a bearing that turns in behind the car, an
// elevation that first rises (over the roofs) and then settles, and a look that slides from the horizon to the car.
// From the driver's seat (the other camera mode) the car's back is told by where the driver looks, and the way comes down
// behind the car, as the chase camera's does, before it slips into the seat.
import * as THREE from 'three';

export const START = { far: 760, turn: 0.95, elev: 0.36, ahead: 900, fov: 46 }; // m, rad (bearing off the car's back), rad, m past the car, deg
// ways down tried in turn: [bearing at the start, extra height on the way]; the first is the still's
const WAYS = [[1, 0.42], [1, 0.75], [-1, 0.42], [0.4, 0.75], [-0.4, 0.75], [-1, 0.75], [0, 1], [0, 1.25]];
const STILL = 16 / 9; // the still's shape; it covers the window (object-fit)
const CLEAR = 2.5; // m kept from walls and roofs
const SEAT = 1, BEHIND = { d: 6.4, e: 0.3 }; // m from the car's middle: a camera nearer than that sits in it; where its way ends then (m, rad)
const LATE = 1.5; // a flight not over by this many times its length is hurried
const ease = (t) => t * t * t * (t * (t * 6 - 15) + 10), sat = (v) => Math.min(1, Math.max(0, v)), ramp = (v, a, b) => { const t = sat((v - a) / (b - a)); return t * t * (3 - 2 * t); };

export function createFlyIn({ camera, car, overlay = null, collision = null, cut = null, enabled = true, home = null, time = 5.4 } = {}) {
  const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const p = new THREE.Vector3(), look = new THREE.Vector3(), q = new THREE.Quaternion(), qEnd = new THREE.Quaternion(), pEnd = new THREE.Vector3(), m = new THREE.Matrix4(), f = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  let on = false, t = 0, rate = 1, done = null, zoom = 1, way = WAYS[0], fresh = false, began = 0;
  const now = () => performance.now() / 1000;

  // the flight's own place and look at s, into p and look (the chase camera's frame is in pEnd / qEnd)
  function path(s) {
    const c = car.state.p;
    f.set(c.x - pEnd.x, 0, c.z - pEnd.z); const flat = f.length(), seat = flat < SEAT; if (seat) f.set(0, 0, -1).applyQuaternion(qEnd).setY(0); f.normalize();
    const dEnd = seat ? BEHIND.d : Math.max(2, pEnd.distanceTo(c)), eEnd = seat ? BEHIND.e : Math.atan2(pEnd.y - c.y, flat);
    const d = Math.exp(Math.log(START.far) * (1 - s) + Math.log(dEnd) * s), turn = START.turn * way[0] * (1 - ramp(s, 0, 0.8));
    const e = Math.min(1.45, START.elev * (1 - s) + eEnd * s + way[1] * Math.max(0, Math.sin(Math.PI * Math.min(1, s * 1.04))));
    const cs = Math.cos(turn), sn = Math.sin(turn), bx = -(f.x * cs - f.z * sn), bz = -(f.x * sn + f.z * cs), dh = Math.cos(e) * d;
    p.set(c.x + bx * dh, c.y + Math.sin(e) * d, c.z + bz * dh);
    const a = START.ahead * (1 - s) ** 2.2 + 4 * s; // the look: past the car at first, onto it at the end
    look.set(c.x - bx * a, c.y + 1.2, c.z - bz * a);
    if (collision?.terrainHeight) p.y = Math.max(p.y, collision.terrainHeight(p.x, p.z) + CLEAR * (1 - s) + 0.5 * s); // a hill between the start and the car
  }
  function chase() { pEnd.copy(camera.position); qEnd.copy(camera.quaternion); }

  function pose(s) {
    const fovEnd = camera.fov;
    chase(); path(s);
    q.setFromRotationMatrix(m.lookAt(p, look, UP));
    const k = ramp(s, 0.82, 1);
    camera.position.copy(p).lerp(pEnd, k); camera.quaternion.copy(q).slerp(qEnd, k); camera.up.copy(UP);
    // the still's own framing: its zoom at the hand-over, and the part of it a wider window shows
    const crop = Math.min(1, STILL / camera.aspect), half = Math.atan(Math.tan(START.fov * Math.PI / 360) * crop / zoom) * 360 / Math.PI;
    const w = ramp(s, 0, 0.9); camera.fov = half * (1 - w) + fovEnd * w;
    camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  }

  // how much of a way down lies in or right beside a building (0: clear)
  function plan() {
    way = WAYS[0];
    if (!collision?.inside) return way;
    chase();
    let best = Infinity, pick = WAYS[0];
    for (const w of WAYS) {
      way = w;
      let hits = 0;
      for (let i = 4; i <= 88; i += 1) { // (the last tenth is the chase camera's, which keeps out of walls by itself)
        path(i / 100);
        for (const [dx, dy, dz] of [[0, 0, 0], [CLEAR, 0, 0], [-CLEAR, 0, 0], [0, 0, CLEAR], [0, 0, -CLEAR], [0, -CLEAR, 0]]) if (collision.inside(p.x + dx, p.y + dy, p.z + dz)) { hits += 1; break; }
      }
      if (hits < best) { best = hits; pick = w; }
      if (!hits) break;
    }
    return (way = pick);
  }

  const hurry = () => { if (on && rate) rate = Math.max(rate, 1 + 0.9 * (1 - t) * time / 0.5); };
  function end() {
    on = false; document.body.classList.remove('flying'); document.body.classList.add('landed'); // the HUD fades in
    setTimeout(() => document.body.classList.remove('landed'), 800);
    globalThis.removeEventListener('keydown', hurry, true); globalThis.removeEventListener('pointerdown', hurry, true);
    done?.(); done = null;
  }
  const frames = (n) => new Promise((ok) => { const step = () => (n-- > 0 ? requestAnimationFrame(step) : ok()); step(); });

  return {
    get active() { return on; }, get way() { return way; },
    pose, plan, START,
    async start({ skip = false } = {}) {
      const fade = () => { overlay?.classList.add('done'); setTimeout(() => overlay?.remove(), 700); };
      if (!enabled || skip || calm || document.visibilityState === 'hidden') { fade(); return; }
      const still = overlay?.querySelector('.still'), landed = new Promise((ok) => { done = ok; });
      on = fresh = true; t = 0; rate = 0; document.body.classList.add('flying');
      await frames(8); // the first frames from up here upload their textures and settle the exposure behind the still
      const c = car.state.p;
      if (!home || Math.hypot(c.x - home[0], c.z - home[1]) > 25 || way !== WAYS[0] || !still?.classList.contains('in')) {
        overlay?.classList.add('veiled'); await new Promise((ok) => setTimeout(ok, 420));
      } else { const sc = /^matrix\(([\d.]+)/.exec(getComputedStyle(still).transform); zoom = sc ? Math.max(1, +sc[1]) : 1; await frames(2); }
      fade(); rate = 1; began = now();
      globalThis.addEventListener('keydown', hurry, true); globalThis.addEventListener('pointerdown', hurry, true);
      return landed;
    },
    update(dt) {
      if (!on) return;
      if (fresh) { fresh = false; plan(); cut?.(); }
      if (rate === 1 && now() - began > LATE * time) hurry();
      t = Math.min(1, t + Math.min(dt, 0.05) * rate / time);
      pose(ease(Math.pow(t, 0.92)));
      if (t >= 1) end();
    },
  };
}
