// The opening: while the city loads the loading screen shows a still of it from the air, slowly zooming (index.html
// #loading .open, plain CSS, so it moves whatever the main thread is doing); then the live camera takes the picture
// over at the same framing and dives through the clouds' height down to the car.
//
//   createFlyIn({ camera, car, input, overlay, enabled = true, home = null, time = 5.4 }) -> fly
//     fly.start() -> Promise   begins the flight (resolves when the camera is the car's again, at once when disabled or
//                              when the system asks for reduced motion); the overlay fades out over the first frames
//     fly.active               true while flying: the car is held, body.flying hides the HUD
//     fly.update(dt)           a system right after the car's (the car sets its chase camera, the flight overrides it)
//     fly.pose(s)              puts the camera at the flight's point s (0 the still .. 1 the car); the still is pose(0)
//     home: [x, z] the start spot the still was taken at: a car elsewhere gets a white veil over the change of picture
// Any key, click or stick ends the flight early (it does not cut: the rest of the way runs in half a second).
//
// The path is told in the car's own frame, so it works anywhere in the city: distance from START.far to the chase
// camera's on a logarithmic scale (an even zoom, not a plunge that brakes), a bearing that turns in behind the car, an
// elevation that first rises (over the roofs) and then settles, and a look that slides from the horizon to the car.
import * as THREE from 'three';

export const START = { far: 760, turn: 0.95, elev: 0.36, ahead: 900, fov: 46 }; // m, rad (bearing off the car's back), rad, m past the car, deg
const STILL = 16 / 9; // the still's shape; it covers the window (object-fit)
const ease = (t) => t * t * t * (t * (t * 6 - 15) + 10), sat = (v) => Math.min(1, Math.max(0, v)), ramp = (v, a, b) => { const t = sat((v - a) / (b - a)); return t * t * (3 - 2 * t); };

export function createFlyIn({ camera, car, input = null, overlay = null, enabled = true, home = null, time = 5.4 } = {}) {
  const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const p = new THREE.Vector3(), look = new THREE.Vector3(), q = new THREE.Quaternion(), qEnd = new THREE.Quaternion(), pEnd = new THREE.Vector3(), m = new THREE.Matrix4(), f = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  let on = false, t = 0, rate = 1, done = null, zoom = 1;

  function pose(s) {
    const c = car.state.p, fovEnd = camera.fov;
    pEnd.copy(camera.position); qEnd.copy(camera.quaternion);
    f.set(c.x - pEnd.x, 0, c.z - pEnd.z); if (f.lengthSq() < 0.01) f.set(0, 0, -1).applyQuaternion(qEnd).setY(0); f.normalize();
    const flat = Math.hypot(c.x - pEnd.x, c.z - pEnd.z), dEnd = Math.max(2, pEnd.distanceTo(c)), eEnd = Math.atan2(pEnd.y - c.y, flat);
    const d = Math.exp(Math.log(START.far) * (1 - s) + Math.log(dEnd) * s), turn = START.turn * (1 - ramp(s, 0, 0.8));
    const e = START.elev * (1 - s) + eEnd * s + 0.42 * Math.sin(Math.PI * Math.min(1, s * 1.04)) * (s < 0.96 ? 1 : 0);
    const cs = Math.cos(turn), sn = Math.sin(turn), bx = -(f.x * cs - f.z * sn), bz = -(f.x * sn + f.z * cs), dh = Math.cos(e) * d;
    p.set(c.x + bx * dh, c.y + Math.sin(e) * d, c.z + bz * dh);
    const a = START.ahead * (1 - s) ** 2.2 + 4 * s; // the look: past the car at first, onto it at the end
    look.set(c.x - bx * a, c.y + 1.2, c.z - bz * a);
    q.setFromRotationMatrix(m.lookAt(p, look, UP));
    const k = ramp(s, 0.82, 1);
    camera.position.copy(p).lerp(pEnd, k); camera.quaternion.copy(q).slerp(qEnd, k); camera.up.copy(UP);
    // the still's own framing: its zoom at the hand-over, and the part of it a wider window shows
    const crop = Math.min(1, STILL / camera.aspect), half = Math.atan(Math.tan(START.fov * Math.PI / 360) * crop / zoom) * 360 / Math.PI;
    const w = ramp(s, 0, 0.9); camera.fov = half * (1 - w) + fovEnd * w;
    camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  }
  const hurry = () => { if (on) rate = Math.max(rate, 1 + 0.9 * (1 - t) * time / 0.5); };
  function end() {
    on = false; document.body.classList.remove('flying'); document.body.classList.add('landed'); // the HUD fades in
    setTimeout(() => document.body.classList.remove('landed'), 800);
    globalThis.removeEventListener('keydown', hurry, true); globalThis.removeEventListener('pointerdown', hurry, true);
    input?.clear?.(); done?.(); done = null;
  }
  const frames = (n) => new Promise((ok) => { const step = () => (n-- > 0 ? requestAnimationFrame(step) : ok()); step(); });

  return {
    get active() { return on; },
    pose, START,
    async start() {
      const fade = () => { overlay?.classList.add('done'); setTimeout(() => overlay?.remove(), 700); };
      if (!enabled || calm || document.visibilityState === 'hidden') { fade(); return; }
      const still = overlay?.querySelector('.still'), tr = still && getComputedStyle(still).transform, sc = /^matrix\(([\d.]+)/.exec(tr || '');
      zoom = sc ? Math.max(1, +sc[1]) : 1;
      on = true; t = 0; rate = 0; document.body.classList.add('flying');
      const c = car.state.p;
      if (home && Math.hypot(c.x - home[0], c.z - home[1]) > 25) { overlay?.classList.add('veiled'); await new Promise((ok) => setTimeout(ok, 420)); }
      const landed = new Promise((ok) => { done = ok; });
      await frames(6); // the first frames from up here upload their textures and settle the exposure behind the still
      fade(); rate = 1;
      globalThis.addEventListener('keydown', hurry, true); globalThis.addEventListener('pointerdown', hurry, true);
      return landed;
    },
    update(dt) {
      if (!on) return;
      t = Math.min(1, t + Math.min(dt, 0.05) * rate / time);
      pose(ease(Math.pow(t, 0.92)));
      if (t >= 1) end();
    },
  };
}
