// Bootstrap: renderer, scene, camera, input, daylight, sky, shadows, post, and the frame loop that runs `systems`.
//
//   createCore({ container, quality?, preset?, far?, adaptive = false }) -> ctx   (no world; used by startGame and the demos)
//     ctx = { renderer, scene, camera, events, input, daylight, sky, shadows, post, systems, groundAt(x, z),
//             time, frame, quality, dt, adaptive (render/adaptive.js, fed real loop intervals; null unless asked),
//             device (renderer.userData.caps.device: the graphics card's name, software rendering, the screen),
//             onFrame?(dt, shown, work): called by the real loop with each raw interval (startGame's frame-rate reports),
//             addSystem(sys, name?, { always }?) -> remove()   sys: function(dt, ctx) or { update(dt, ctx) }; runs in insertion order
//             paused: while true only the `always` systems run and nothing renders (the canvas keeps its last frame)
//             frozen: while true (the photo mode) only the `always` systems run and the clock, daylight and clouds stand
//               still, but every frame still renders (sky, shadows, post) for the free camera; paused wins over it
//             cycleTime(blendSec = 3): T's step morning -> midday -> evening (the photo mode jumps at once)
//             graphics (render/graphics.js: the level, the groups of settings a player set apart), quality, qualityBy,
//             setQuality('min' | 'low' | 'medium' | 'high', by = 'user' | 'auto') – everything to that level,
//             setGraphics(group, level) – one group (view, resolution, plants, shadows, ...) apart, autoGraphics() – back
//             to the game's own pick; all three emit 'quality' (a group that waits for the next load, textures: 'graphics'),
//             lost: the graphics card dropped the game (ui/contextlost.js): start() does nothing any more,
//             drawn { calls, triangles, work }: the last frame's, every pass of it (work: its JS, ms; the graphics panel)
//             step(dt), start(), stop(), resize() }
//     The look (graphics.look, chosen for the whole load) is handed out here: the film stage and the daylight, haze and lamp
//     light that go with it only where it is photographic; startGame gives the rest to the city and the opening flight.
//     ?nolook loads the painted look at any level, ?nofilm keeps the plain tone curve (A/B switches).
//     The player's own choice of a level (G, F9, the graphics panel) always wins; without one the game picks, and while the
//     pick is the game's (qualityBy 'auto') ui/perfhint.js steps it down by itself when the game stays slow.
//   startGame({ container, overlay? }) -> Promise<ctx>   the game page: world (Cherkasy, or the test world with ?testworld
//     or when src/world/cherkasy/city.js is absent), the car, HUD and missions as systems (car -> traffic player sync ->
//     world.update(dt, camera) -> missions -> races -> partners -> explore + quests -> audio -> perf -> hud -> photo). ctx gains { world, car, hud, missions, partners, explore, garage, quests, races, audio, perf, photo, fly }.
//     In the photographic look the start is a flight from the loading screen's still of the city down to the car
//     (ui/flyin.js; ?nofly: none): the car, the missions and the HUD wait for it.
//     P (or the HUD's camera chip) opens the photo mode (ui/photomode.js: ctx.frozen, a free camera, the HUD hidden,
//     a watermarked PNG to save or share); not over the map, the quest book or the Roadster's news card.
//     V switches the car (game/garage.js: the Cybertruck or the Roadster, both from the start); the Roadster's one-time news card (ui/roadsternews.js) follows the consent card. M opens the city map
//     (hud.map), K the quest book (game/quests.js) and L the race menu (game/races.js); each pauses the game until it closes. The loading screen carries the consent card (ui/consent.js): the
//     loop starts once it is accepted, at once for a returning player. window.__game = ctx;
//     window.tick(n, dt = 1/60) steps n fixed frames with the real-time loop paused (ctx.start() resumes). ?paused
//     starts without the loop. In the city the car's last safe spot (on a street) is saved to localStorage every 10 s
//     and on page hide, and the next start spawns there; ?fresh ignores it and starts at the default spawn;
//     ?at=lat,lon[&road=street] (the Telegram bot's "look in the game" links) starts on the road beside that point.
//     The game runs the adaptive resolution (ctx.adaptive; ?noadapt turns it off); the perf pill waits for its floor.
//   World contract (legacy Cherkasy shape, see src/game/testworld.js for a complete small example): raycast(o, d, max),
//     groundHeight(x, z, yHint), surfaceAt, collision, spawn / spawnYaw, carSpawn / carSpawnYaw, streetsAt(x, z), ram(q),
//     collideDynamic(p, r, h), cherkasy.{ map, ground }, life.{ traffic, crowd }, mapFeatures | getMapFeatures(),
//     update(dt, camera), setQuality?(q, of) (what the world draws at each graphics level, of(group) -> the level of one
//     group of settings; called at start and on every change).
//
// Frame order: input.update -> daylight.update (+ city material uniforms) -> systems (world, car, camera...) -> sky -> shadows -> post.render.
// Sky and shadows run after the systems so they see the final camera; the shadow redraw is flagged after the sky's
// occasional environment capture so that capture cannot swallow the flag.
import * as THREE from 'three';
import { createRenderer, warmupShaders } from './render/renderer.js';
import { unifyMaterials, warmupDraws } from './render/warmup.js';
import { createGraphicsSettings, GROUPS, LEVELS } from './render/graphics.js';
import { createPostProcessing } from './render/post.js';
import { createAdaptiveRes } from './render/adaptive.js';
import { createPerfSample } from './render/perfsample.js';
import { createSky, REACH } from './render/sky.js';
import { createDaylight } from './render/daylight.js';
import { createShadows } from './render/shadows.js';
import { installWorldLight } from './render/worldlight.js';
import { createInput } from './core/input.js';
import { createEvents } from './core/events.js';
import { cityUniforms, setNightFactor, setSkyColors } from './world/materials.js';
import { createCar } from './game/car/car.js';
import { createMissions } from './game/missions.js';
import { createPartners } from './game/partners.js';
import { createExplore } from './game/explore.js';
import { createGarage } from './game/garage.js';
import { showRoadsterNews } from './ui/roadsternews.js';
import { showSoftwareWarning } from './ui/softwarewarn.js';
import './ui/softwarewarn.css'; // here, not in softwarewarn.js: node tests import the module without a css loader
import { createQuests } from './game/quests.js';
import { createRaces } from './game/races.js';
import { roadSpotNear } from './game/placeat.js';
import { botLink, worldXZ } from './ui/botlink.js';
import { createTestWorld } from './game/testworld.js';
import { createHud } from './ui/hud.js';
import { createFlyIn } from './ui/flyin.js';
import { createPerfHint } from './ui/perfhint.js';
import { watchContext } from './ui/contextlost.js';
import { createGraphicsPanel } from './ui/graphicspanel.js';
import './ui/graphicspanel.css'; // here, not in graphicspanel.js: node tests import the module without a css loader
import { createPhotoMode } from './ui/photomode.js';
import './ui/photomode.css'; // here, not in photomode.js: node tests import the module without a css loader
import { createGameAudio } from './audio/game.js';
import { showConsent } from './ui/consent.js';
import { track } from './analytics.js';

const TIME_CYCLE = ['morning', 'day', 'sunset']; // T: morning, midday, evening
const POS_KEY = 'cherkasy.pos', POS_EVERY = 10; // saved car spot: { x, y, z, yaw }

export function createCore({ container = document.body, quality = null, preset = 'day', far = 24000, adaptive = false } = {}) {
  const renderer = createRenderer({ container });
  const flags = new URLSearchParams(globalThis.location?.search || '');
  const graphics = createGraphicsSettings({ device: renderer.userData.caps.device, level: quality, painted: flags.has('nolook') });
  const film = graphics.look.photo > 0 && renderer.userData.caps.hdrTarget !== null && !flags.has('nofilm');
  if (graphics.look.photo) installWorldLight(); // before the first material compiles
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, 1, 0.3, far);
  camera.position.set(0, 40, 120);
  const events = createEvents();
  const input = createInput({ element: renderer.domElement });
  const daylight = createDaylight({ preset, film });
  const sky = createSky({ scene, renderer, daylight, quality: graphics.of('effects'), film });
  const shadows = createShadows({ scene, renderer, daylight, quality: graphics.of('shadows') });
  const post = createPostProcessing({ renderer, scene, camera, quality: graphics.of('effects'), daylight, film });
  const systems = [];
  const failed = new Set();
  // scene.environment (sky PMREM) already reflects on glass; keep the materials' fake sky reflection as a light top-up
  cityUniforms.reflect.value = 0.15;

  const ctx = {
    renderer, scene, camera, events, input, daylight, sky, shadows, post, systems,
    groundAt: () => 0,
    time: 0, frame: 0, dt: 0, graphics, paused: false, frozen: false, device: renderer.userData.caps.device,
    get quality() { return graphics.level; }, get qualityBy() { return graphics.by; },
    addSystem(sys, name = sys?.name || `system${systems.length}`, { always = false } = {}) {
      const fn = typeof sys === 'function' ? sys : (dt, c) => sys.update(dt, c);
      const entry = { name, fn, always };
      systems.push(entry);
      return () => { const i = systems.indexOf(entry); if (i >= 0) systems.splice(i, 1); };
    },
    setQuality(q, by = 'user') {
      const dpr = post.pixelRatio;
      if (!graphics.setLevel(q, by)) return;
      applyGraphics();
      ctx.adaptive?.restart(by === 'auto' ? { grace: 5, dpr } : {}); // the game's own step keeps the softer image it had come to: the full one would first slow the slow machine down
      track('quality', { quality: q, by: graphics.by });
      events.emit('quality', q);
    },
    setGraphics(group, q) {
      const dpr = post.pixelRatio;
      if (!graphics.setGroup(group, q)) return;
      track('graphics', { group, quality: q, level: graphics.level });
      if (GROUPS[group].reload) { events.emit('graphics'); return; } // nothing changes before the next load
      applyGraphics(group);
      if (group === 'resolution') ctx.adaptive?.restart(); else if (group === 'effects') ctx.adaptive?.restart({ grace: 5, dpr }); else ctx.adaptive?.settle();
      events.emit('quality', graphics.level);
    },
    autoGraphics() {
      graphics.setAuto();
      applyGraphics();
      ctx.adaptive?.restart();
      track('quality', { quality: graphics.level, by: 'auto' });
      events.emit('quality', graphics.level);
    },
    drawn: { calls: 0, triangles: 0, work: 0 },
    step(dt) {
      dt = Math.min(Math.max(dt || 0, 0), 0.1);   // tab suspension / breakpoints never produce huge steps
      ctx.frame++;
      input.update(dt);
      if (ctx.paused || ctx.frozen) { // a full-screen overlay (the city map) is up, or the photo mode: the world stands still, only the UI runs
        for (const s of systems) if (s.always) { try { s.fn(dt, ctx); } catch (err) { console.error(`[main] system "${s.name}" failed`, err); } }
        if (ctx.paused || !ctx.frozen) return; // under an overlay nothing renders; the photo mode's frame renders below
        // no clock, but T may have jumped the light; the clouds keep their place (the sky's env refresh keeps its own clock)
        setNightFactor(daylight.state.lamps);
        setSkyColors(daylight.state.zenithColor, daylight.state.horizonColor);
        const clouds = sky.uniforms.uTime.value;
        render(dt);
        sky.uniforms.uTime.value = clouds;
        return;
      }
      ctx.dt = dt; ctx.time += dt;
      daylight.update(dt);
      // shared city material uniforms (facade + detail): lit windows / lamps and the glass sky tint
      setNightFactor(daylight.state.lamps);
      setSkyColors(daylight.state.zenithColor, daylight.state.horizonColor);
      for (const s of systems) {
        try { s.fn(dt, ctx); } catch (err) {
          if (!failed.has(s.name)) { failed.add(s.name); console.error(`[main] system "${s.name}" failed`, err); }
        }
      }
      if (ctx.paused) return; // opened this frame: skip the render, the last frame stays under the overlay
      render(dt);
    },
    cycleTime(blendSec = 3) {
      const i = TIME_CYCLE.indexOf(daylight.state.preset); // another preset (a demo's) steps to the first
      daylight.setPreset(TIME_CYCLE[(i + 1) % TIME_CYCLE.length], blendSec);
    },
    start() {
      if (ctx.lost) return; // the graphics card dropped the game (ui/contextlost.js): nothing draws on this page any more
      let last = performance.now();
      let work = 0;
      renderer.setAnimationLoop((t) => {
        const dt = (t - last) / 1000; last = t;
        // the raw interval and the last frame's JS time, only from the real loop (tick() stops it); nothing renders
        // under the map or in a hidden tab. Before the step: a new pixel ratio clears the canvas, so it must land
        // before a render, never between a render and the screen (a black frame)
        const shown = !ctx.paused && globalThis.document?.visibilityState !== 'hidden';
        ctx.adaptive?.update(dt, shown, work);
        ctx.onFrame?.(dt, shown, work);
        const t0 = performance.now();
        ctx.step(dt);
        work = (performance.now() - t0) / 1000;
        ctx.drawn.work += (1000 * work - ctx.drawn.work) * 0.05;
      });
    },
    stop() { renderer.setAnimationLoop(null); },
    resize() {
      const w = container.clientWidth || globalThis.innerWidth, h = container.clientHeight || globalThis.innerHeight;
      if (post.setSize(w, h)) { post.resetHistory(); ctx.adaptive?.settle(); events.emit('resize', { w, h }); }
    },
  };

  function applyGraphics(group = null) { // null: all of it (post.setQuality puts the full resolution back)
    const of = graphics.of, on = (...g) => !group || g.includes(group);
    if (on('effects', 'resolution')) post.setQuality(of('effects'), of('resolution'));
    if (on('effects')) sky.setQuality(of('effects'));
    if (on('view')) sky.setReach(REACH[of('view')]);
    if (on('shadows')) shadows.setQuality(of('shadows'));
    post.resetHistory();
  }
  applyGraphics();

  function render(dt) {
    const p = camera.position, groundY = ctx.groundAt(p.x, p.z);
    sky.update(dt, camera, groundY);
    shadows.update(dt, camera, groundY);
    post.render(dt);
    ctx.drawn.calls = renderer.info.render.calls; ctx.drawn.triangles = renderer.info.render.triangles;
  }

  // weak machines: a softer image before stutter (full resolution again on every quality change, never saved)
  if (adaptive) {
    ctx.adaptive = createAdaptiveRes({
      getBase: () => post.baseDpr, getFloor: () => post.minDpr, apply: (f) => { post.setAdaptive(f); post.resetHistory(); },
      onStep: (s) => {
        console.info(`[adaptive] render pixel ratio ${s.dpr} (${s.reason}, ${s.ms} ms)`);
        track('adaptive_res', { dpr: s.dpr, step: s.to, reason: s.reason, quality: ctx.quality });
      },
    });
  } else ctx.adaptive = null;

  const ro = new ResizeObserver(() => ctx.resize());
  ro.observe(container);
  ctx.resize();
  // renderer-level hotkeys: T jumps to morning / day / evening (no night: the city reads badly in the dark; the game's clock
  // runs on from there), F9 cycles quality
  input.bind('timeOfDay', ['KeyT']);
  input.bind('quality', ['F9']);
  ctx.addSystem(() => {
    if (ctx.fly?.active) return; // (a key only hurries the opening flight)
    if (input.pressed('timeOfDay')) ctx.cycleTime(3);
    if (input.pressed('quality')) ctx.setQuality(graphics.next(+1));
  }, 'renderKeys');
  return ctx;
}

function setOverlay(overlay, text, part = null) { // part: how much is done, 0..1 (the bar shows it)
  const el = overlay?.querySelector('.msg'), bar = overlay?.querySelector('.bar');
  if (el && text) el.textContent = text;
  if (bar && part !== null) { bar.classList.add('known'); bar.style.setProperty('--p', part); }
}

// the Cherkasy city (src/world/cherkasy/city.js) when it is present in the build; else null -> the test world
const CITY = import.meta.glob('./world/cherkasy/city.js');
async function loadCity(opts) {
  const load = CITY['./world/cherkasy/city.js'];
  if (!load) return null;
  try {
    const mod = await load();
    return mod.buildCherkasy ? await mod.buildCherkasy(opts) : null;
  } catch (err) { console.error('[main] Cherkasy world failed, using the test world', err); return null; }
}

export async function startGame({ container = document.getElementById('app') || document.body, overlay = document.getElementById('loading') } = {}) {
  setOverlay(overlay, 'Готуємо рендер…');
  const consent = showConsent({ overlay }); // the keys and terms, read while the city loads
  const params = new URLSearchParams(globalThis.location?.search || '');
  const ctx = createCore({ container, adaptive: !params.has('noadapt') });
  const { scene, camera, input, renderer } = ctx, { look } = ctx.graphics;
  if (!look.photo) overlay?.classList.add('calm'); // a first visit's loading screen shows its still before anybody knows the machine: it stands still from here on
  watchContext({ canvas: renderer.domElement, graphics: ctx.graphics, onLost: ({ again }) => { ctx.lost = true; ctx.stop(); track('context_lost', { gpu: ctx.device.gpu, quality: ctx.quality, again, s: Math.round(ctx.time) }); } });
  ctx.sky.update(0, camera); ctx.post.render(0); // one frame of the bare sky under the loading screen: the post chain's programs are built while the map downloads

  // world: the city, or (?testworld, or no city in the build) the flat test world
  setOverlay(overlay, 'Будуємо Черкаси…');
  let world = params.has('testworld') ? null : await loadCity({ scene, renderer, camera, ctx, look, onProgress: (f, text) => setOverlay(overlay, text, f) });
  if (!world) world = createTestWorld({ scene });
  ctx.world = world;
  if (world.photo?.clouds) { ctx.sky.setClouds(world.photo.clouds); ctx.sky.setCloudShade(0.62); }
  ctx.groundAt = (x, z) => world.groundHeight(x, z);
  // the graphics level also sets what the world draws (city.js DETAIL: draw / shadow distances, the river mirror, ...)
  const worldQuality = () => world.setQuality?.(ctx.quality, ctx.graphics.of);
  worldQuality();
  ctx.events.on('quality', worldQuality);
  // the clock runs: a day in an hour of play, the night skipped (the city reads badly in the dark): once the sun is
  // under the horizon after the evening, it is dawn, the cut hidden under a short fade. ?stilltime keeps the clock still
  if (!params.has('stilltime')) {
    const fade = Object.assign(document.createElement('div'), { className: 'time-fade' });
    fade.style.cssText = 'position:fixed;inset:0;background:#06080d;opacity:0;pointer-events:none;z-index:5';
    container.appendChild(fade);
    ctx.daylight.setTimeScale(24);
    ctx.daylight.setSkipNight({ dusk: -1, dawn: 1 });
    ctx.daylight.onSkip = () => {
      fade.style.transition = 'none'; fade.style.opacity = '1';
      requestAnimationFrame(() => requestAnimationFrame(() => { fade.style.transition = 'opacity 1.6s ease-out'; fade.style.opacity = '0'; }));
    };
  }

  // the car owns the camera; the HUD is fed by the car (telemetry) and the missions (objective, markers, panel)
  const car = createCar({ scene, world, camera, input });
  world.water?.reflectCull?.(car.object); // the river mirror skips the car's ~200 unculled draws when it cannot show it
  const hud = createHud({ player: car, world, camera, container: document.body });
  car.hud = hud;
  const carQuality = () => car.setDetail(ctx.graphics.of('detail'));
  carQuality(); ctx.events.on('quality', carQuality);
  const missions = createMissions({ world, player: car, hud, scene, input });
  const partners = createPartners({ world, player: car, scene, isBlocked: () => hud.map.isOpen || !!ctx.races?.active });
  const explore = createExplore({ world, player: car, hud, reward: (n) => missions.addMoney(n) });
  const garage = createGarage({ car, hud });
  hud.onCar = () => { if (!racing()) garage.toggle(); };
  const quests = createQuests({ world, player: car, scene, hud, reward: (n) => missions.addMoney(n) });
  hud.getZones = () => quests.zones();
  const audio = createGameAudio({ car, camera, world, daylight: ctx.daylight, silent: params.has('nosound') });
  // the city races (L): the menu pauses the game like the map; a race has the streets, V, B and the missions' keys to itself
  const races = createRaces({ world, player: car, hud, input, scene, renderer, camera, garage, missions, reward: (n) => missions.addMoney(n),
    isBlocked: () => !!news?.isOpen || !!warn?.isOpen || fly.active || !!missions.active || !!partners.near, cut: () => ctx.post.resetHistory(), onStart: () => quests.hideCard() });
  const racing = () => !!races?.active;
  Object.assign(ctx, { car, player: car, hud, missions, partners, explore, garage, quests, races, audio }); // player: the name the city polls for the traffic

  // resume where the last session ended. The saved spot is the car's last safe point (on a street, slow, dry), not the
  // raw position, so a save taken mid-flight or in the river still restarts on a road.
  const inCity = !!world.cherkasy;
  if (inCity && !params.has('fresh')) {
    try {
      const sp = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
      if (sp && [sp.x, sp.y, sp.z, sp.yaw].every(Number.isFinite)) car.teleport(new THREE.Vector3(sp.x, sp.y, sp.z), sp.yaw);
    } catch { /* storage off or a bad record */ }
  }
  // ?at=lat,lon (links from the Telegram bot): start on the road beside that point, the object on the passenger side
  const at = inCity && /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(params.get('at') || '');
  const map = world.cherkasy?.map;
  if (at && map?.frame) {
    const t = worldXZ(map.frame, +at[1], +at[2]), spot = roadSpotNear(map, t.x, t.z, { road: params.get('road') || '' });
    if (spot) car.teleport(new THREE.Vector3(spot.x, world.groundHeight(spot.x, spot.z, spot.bridge ? 400 : undefined) + 0.3, spot.z), spot.yaw); // a bridge: its deck, not the ground under it
    else console.warn('[main] ?at: no road within reach of', at[0]);
  }
  const savePos = () => {
    const s = car.state, p = s.safe.lengthSq() > 0 ? s.safe : s.p;
    const r = (v) => Math.round(v * 100) / 100;
    try { localStorage.setItem(POS_KEY, JSON.stringify({ x: r(p.x), y: r(p.y), z: r(p.z), yaw: r(s.safe.lengthSq() > 0 ? s.safeYaw : s.yaw) })); } catch { /* storage off */ }
  };
  if (inCity) {
    let posT = 0;
    ctx.addSystem((dt) => { if ((posT += dt) >= POS_EVERY) { posT = 0; savePos(); } }, 'savePos');
    globalThis.addEventListener?.('pagehide', savePos);
    globalThis.document?.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') savePos(); });
  }

  input.bind('hudToggle', ['F2']);
  input.bind('map', ['KeyM']);
  input.bind('quests', ['KeyK']);
  input.bind('simpler', ['KeyG']);
  input.bind('home', ['KeyB', 'Home']);
  input.bind('car', ['KeyV']);
  // a stuck car: back to the city's start spot (the saved position moves with it, so a reload does not undo it)
  const goHome = () => { if (racing()) { races.respawn(); return; } car.home(); if (inCity) savePos(); };
  hud.onHome = goHome;
  // the big map's teleport (paying partners only): the road beside it, the building on the passenger side; a
  // running mission carries on. The street from the note ("вул. Хрещатик, 235", "Оренда офісів · Надпільна, 252").
  hud.onGo = (p) => {
    if (racing()) { hud.map.close(); return; } // not out of a race
    const road = String(p.note || '').split('·').pop().split(',')[0].trim();
    const spot = map && roadSpotNear(map, p.x, p.z, { road });
    if (!spot) { console.warn('[main] teleport: no road near', p.id); return; }
    car.teleport(new THREE.Vector3(spot.x, world.groundHeight(spot.x, spot.z, spot.bridge ? 400 : undefined) + 0.3, spot.z), spot.yaw);
    hud.map.close(); if (inCity) savePos();
  };
  input.bind('radio', ['KeyQ']);
  input.bind('radioNext', ['KeyE']);
  audio.radio.onChange = (st) => hud.setRadio(st);
  hud.onMissions = () => { if (!racing()) missions.toggle(); };
  hud.onRadio = () => audio.radio.toggle();
  hud.onRadioNext = () => audio.radio.next();
  // a sustained low frame rate offers G (simpler graphics) at the bottom; while it does, G takes that step, otherwise it opens the graphics panel
  // while the adaptive resolution still has a lower step it corrects first, so the pill never doubles it
  const perf = createPerfHint({
    container: hud.root, getQuality: () => ctx.quality, setQuality: (q, by) => ctx.setQuality(q, by), levels: LEVELS,
    canAdapt: () => !!ctx.adaptive && !ctx.adaptive.atFloor, auto: () => ctx.qualityBy === 'auto',
    reloadHelps: () => look.photo > 0 && !ctx.graphics.wanted.photo, // (the painted look comes with the next load only)
  });
  ctx.perf = perf;
  // the «Графіка» panel (G, its chip): the levels and the groups of settings, live, with the frame rate
  const gfx = createGraphicsPanel({
    container: hud.root, graphics: ctx.graphics, device: ctx.device, feedbackUrl: botLink('fb'),
    setLevel: (q) => ctx.setQuality(q), setGroup: (g, q) => ctx.setGraphics(g, q), setAuto: () => ctx.autoGraphics(),
    getStats: () => ({ ...ctx.drawn, cpuBound: !!ctx.adaptive?.cpuBound, dpr: ctx.post.pixelRatio }),
    onOpen: () => { hud.showHelp(false); input.unlock(); }, // it wants the mouse, and the help card's place
  });
  ctx.gfx = gfx;
  hud.onGraphics = () => gfx.toggle();
  hud.onHelp = (on) => { if (on) gfx.close(); };
  ctx.events.on('quality', () => { perf.restart(); gfx.refresh(); }); // F9 too, not only G
  ctx.events.on('graphics', () => gfx.refresh()); // a group that waits for the next load
  // the photo mode (P): the world freezes, the HUD hides, a free camera; Esc / P back to the car's camera
  const photo = createPhotoMode({ ctx, world, camera, input, renderer, post: ctx.post,
    canOpen: () => !hud.map.isOpen && !quests.isOpen && !news?.isOpen && !warn?.isOpen && !fly.active && !races?.busy });
  ctx.photo = photo;
  hud.onPhoto = () => photo.open();
  const sim = () => world.life?.traffic;
  let news = null; // the Roadster's one-time news card: the car stands still under it (keys held through the load, a gamepad)
  let warn = null; // the "no graphics card" card (software rendering), before the news: the same hold
  // the opening flight from the loading screen's still down to the car (?nofly: none); it overrides the chase camera
  const home = world.carSpawn ?? world.spawn;
  const fly = createFlyIn({ camera, car, overlay, collision: world.collision, cut: () => { ctx.post.resetHistory(); const p = car.state.p; sim()?.keepClear?.({ x: p.x, z: p.z, r: 90 }); }, enabled: inCity && look.photo > 0 && !params.has('nofly') && !params.has('paused'), home: home ? [home.x, home.z] : null });
  ctx.fly = fly;
  ctx.addSystem((dt) => car.update(dt, !!news?.isOpen || !!warn?.isOpen || fly.active), 'car');
  ctx.addSystem((dt) => fly.update(dt), 'fly');
  ctx.addSystem(() => { // traffic yields to / collides with the player
    world.setHeadlights?.(car.state.p, car.state.yaw, car.grounded ? 0 : car.state.alt);
    const s = sim(); if (!s?.setPlayer) return;
    const p = car.state.p;
    s.setPlayer(p, car.velocity, car.grounded ? p.y : world.groundHeight(p.x, p.z, p.y + 0.5));
  }, 'trafficPlayer');
  ctx.addSystem((dt) => world.update?.(dt, camera), 'world');
  ctx.addSystem((dt) => { if (!news?.isOpen && !warn?.isOpen && !fly.active) missions.update(dt); }, 'missions'); // (no call, and no countdown, while a card or the opening flight holds the car)
  ctx.addSystem((dt) => { if (!fly.active) races?.update(dt); }, 'races');
  ctx.addSystem((dt) => partners.update(dt), 'partners');
  ctx.addSystem((dt) => { if (racing()) return; explore.update(dt); quests.update(dt); }, 'quests'); // (nothing to find while a race is on)
  ctx.addSystem((dt) => audio.update(dt), 'audio');
  ctx.addSystem(() => { if (fly.active) return; if (input.pressed('simpler')) { if (perf.shown === 'offer') perf.cycle(); else gfx.toggle(); } perf.update(); gfx.update(); }, 'perf');
  let quiet = false;
  ctx.addSystem((dt) => {
    if (fly.active) return; // the opening flight: the HUD is hidden and any key only hurries it
    const shooting = photo.isOpen; // the photo mode has its own keys (photo.update, the next system)
    if (input.pressed('quests') && !hud.map.isOpen && !shooting && !racing()) { quests.toggle(); if (quests.isOpen) input.unlock(); } // the quest book wants the mouse
    if (input.pressed('map') && !quests.isOpen && !shooting) { hud.map.toggle(); if (hud.map.isOpen) input.unlock(); } // the map wants the mouse
    if (!hud.map.isOpen && !quests.isOpen && !shooting) {
      if (input.pressed('help')) hud.toggleHelp();
      if (input.pressed('hudToggle')) hud.setVisible(!hud.visible);
      if (input.pressed('home')) goHome();
      if (input.pressed('car')) hud.onCar();
      if (input.pressed('radio')) audio.radio.toggle();
      if (input.pressed('radioNext')) audio.radio.next();
    }
    if (!shooting) hud.update(dt); // hidden under the photo mode anyway
    const hold = hud.map.isOpen || quests.isOpen;
    if (quiet !== (hold || shooting)) audio.setPaused(quiet = hold || shooting); // the world falls silent under the map, the quest book or the photo mode
    ctx.paused = hold || photo.previewing; // Esc inside the map (or the book) closes it too; the game resumes on the next frame
  }, 'hud', { always: true });
  ctx.addSystem((dt) => photo.update(dt), 'photo', { always: true }); // P, the free camera, the shot

  setOverlay(overlay, 'Компілюємо шейдери…', 0.88);
  ctx.sky.update(0, camera);
  unifyMaterials(scene);
  await warmupShaders(renderer, scene, camera);
  await warmupDraws({ renderer, scene, camera, target: ctx.post.composer.inputBuffer, onProgress: (f) => setOverlay(overlay, null, 0.9 + 0.09 * f) });
  ctx.shadows.invalidate(); ctx.step(1 / 60); // the first whole frame, shadow passes and all, still behind the loading screen
  // what it runs on goes out with the load and with the two frame-rate reports, so slow machines can be told by their hardware
  const { gpu, software, screen: scr, view, dpr: dprDev, cores, mem } = ctx.device;
  track('game_ready', { load_ms: Math.round(performance.now()), quality: ctx.quality, quality_by: ctx.qualityBy, look: look.photo ? 'photo' : 'painted', gpu, software, screen: scr, view, dpr_dev: dprDev, cores, mem });
  const sample = createPerfSample({
    onSample: (s) => track('perf', { ...s, quality: ctx.quality, dpr: +ctx.post.pixelRatio.toFixed(2), cpu_bound: !!ctx.adaptive?.cpuBound, gpu, software, screen: scr }),
  });
  ctx.onFrame = (dt, shown, work) => sample.update(dt, shown && !ctx.frozen, work); // the photo mode's still world says nothing
  consent.ready();
  consent.accepted.then(async () => { // the loop starts only once the terms are accepted (at once for a returning player)
    if (!params.has('paused')) ctx.start();
    await fly.start({ skip: ctx.paused }); // (takes the overlay away; the map or the quest book opened by a key during the load stops the clock a flight needs)
    sim()?.keepClear?.(null);
    // the Roadster's news, once (any key closes it; V or the button there switches at once)
    const showNews = () => { news = showRoadsterNews({ onSwitch: () => { if (garage.kind !== 'roadster') garage.toggle(); } }); };
    // software rendering: say how to turn the graphics acceleration on first (?softwarn shows the card in dev builds)
    if (software || (!!import.meta.env?.DEV && params.has('softwarn'))) {
      warn = showSoftwareWarning({ gpu, lowered: ctx.quality === 'min' || ctx.quality === 'low', onClose: showNews });
      if (warn) track('software_warn', { gpu });
    }
    if (!warn) showNews();
  });
  if (typeof window !== 'undefined') {
    window.__game = ctx;
    // deterministic stepping for automated checks: pauses the real-time loop, runs n fixed frames (dt = 1/60 unless
    // given) and returns a snapshot; ctx.start() resumes. Keys: ctx.input.inject.down('KeyW') / .up('KeyW').
    window.tick = (n = 1, dt = 1 / 60) => {
      ctx.stop();
      for (let i = 0; i < n; i++) ctx.step(dt);
      const p = car.state.p, v = car.velocity;
      return {
        frame: ctx.frame, x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2), yaw: +car.yaw.toFixed(3),
        kmh: Math.round(Math.hypot(v.x, v.z) * 3.6), mode: car.mode, alt: +(car.state.alt || 0).toFixed(1), wing: +car.state.wing.toFixed(2),
        car: car.kind, charge: +car.state.charge.toFixed(2),
        cam: car.cam.mode, money: missions.money, mission: missions.active?.type || null, offer: missions.offers[0]?.type || null,
        objective: hud.objective ? hud.objective.toArray().map((q) => +q.toFixed(1)) : null,
      };
    };
  }
  return ctx;
}
