// Cherkasy (Ukraine) from OpenStreetMap: public/assets/cherkasy/map.json + map_buildings.json + dem.bin (compiled by
// tools/cherkasy/build_map.mjs; map data (c) OpenStreetMap contributors, ODbL). Frame: +x north-east (toward the
// Dnipro), +z south-east (down bul. Shevchenka), origin at Soborna square, y up, the river plane at WATER_Y.
//
//   buildCherkasy({ scene, renderer, onProgress?(fraction 0..1, text), params?, look = { photo: 1024, sites: 1 } }) -> Promise<world>
//     look: what the settings chose for this load (render/graphics.js G.look). photo: the size of the ground's pictures;
//       0: the painted look – no picture is downloaded, and the materials, trees, water and lamps built here all work on
//       their stand-ins. sites: the hand-built sites' big painted textures at this share of their size (world/release.js,
//       which also has the page's copies gone once the card has them)
//     params: URLSearchParams (default location.search): notraffic, nopeds, blood (blood on pedestrian hits), coll (collision wireframe), cam=x,y,z,tx,ty,tz
//       nostreet (no street furniture: the A/B switch for its cost)
//       nodoorclear (street props, generated trees and shrubs stand in front of doors as they fall: the A/B switch
//       for doorways.js; world.cherkasy.doorCensus() counts them either way)
//
// world (the shape legacy car.js and missions.js consume):
//   raycast(origin, dir, max?) -> { distance, point, normal, id, kind } | null        (static solids + terrain)
//   groundHeight(x, z, yHint?) -> y    highest support at / below yHint (terrain, roofs, decks); always finite
//   surfaceAt(x, z, yHint?) -> { y, id, kind, surface ('asphalt' | 'water' | 'ground' | 'solid') }
//   collideDynamic(pos, r, h) -> null | { push, normal, depth, grounded, groundY, vel }   traffic cars + wrecks, then the
//     moving sites' collide(pos, r, h) (yacht.js)
//   ram(q) -> { dv, push, hits, knocked, severity, trees?, fences?, people }
//     q: the player's box { x, y (bottom), z, fx, fz, hl, hw, h, v: Vector3, mass }; rams traffic / wrecks, snaps trees
//     (treebreak.js), breaks fences (fencebreak.js) and runs people over (people.hitBox) when |v| > 3 m/s
//   barriers   null, or what a street race has put up for its time (game/races/props.js): { hit(q) -> { n, keep, severity } },
//     asked by ram like the fences
//   spawn, spawnYaw (on foot: the kerb across from the "pixel" tower on vul. Serzhanta Zhuzhomy), carSpawn, carSpawnYaw
//     (the right-hand lane next to it), viewpoints { street: { pos, target, subject } }
//   streetsAt(x, z) -> { type: 'street' | 'sidewalk' }
//   setPlayer(pos, vel?)  feeds the traffic (else it polls window.__game.player);  alarm(pos, r)  people flee;
//   honk({ x, y, z, fx, fz })  the player's horn: people ahead dash off the car's line
//   life { traffic: sim, crowd: people }  (missions: sim.links / cars() / knock / makeMesh, people.spawnActor ...)
//   traffic (buildCherkasyTraffic api), people (npc/people.js api), trees, water, debris (npc/gibs.js), treeBreak
//   collision (the collision world: pushBox / pushCylinder / topAt / disable ...), geoDebug { enabled, update }
//   footprints: [{ poly, h, kind, name }], getMapFeatures() (minimap)
//   places: [{ id, kind ('sight' | 'ad'), name, note, icon, url, pitch, x, z, rings, door?, glow?(k) }]  map icons, highlighted
//     footprints (places.js); door / glow come from the hand-built partner site (restinn.js, tors.js, urban.js: a site's `partners`)
//     and feed game/partners.js
//   textures, materials { facade, detail, ground }, cherkasy { map, ground, hf, B, sites, carParks (carparks.js), setCam([x,y,z,tx,ty,tz] | null),
//     doorways (doorways.js doorIndex of B.doors: the generated buildings' entrances), doorCensus() -> { doors, props, trees, shrubs }
//     what stands in a door's approach now (it asks every shrub cell: tests and A/B only) }
//   bridgeLimit null, bridgeDeckY() null, propAnchors() / grabbables() [], grabProp() null, releaseProp()  (unused hooks)
//   update(dt, camera)   everything per frame (water, trees, LOD, landmarks, traffic, people, debris)
//   view(camera, relight?)   the photo mode's frame (ui/photomode.js): only what follows the camera (the river plane,
//     building / tree LOD, the far culls and stand-ins, the cars' and people's draw lists), nothing advances – no clock, no
//     sway, no traffic, no wall-clock movers. relight (after T): the sites' and landmarks' own updates run once with dt 0,
//     so their lamps and lit windows follow the new light (the wall-clock movers – balloon, plane, yacht – catch up then)
//   setQuality(level, of = () => level)   what the graphics level ('min' | 'low' | 'medium' | 'high') draws (DETAIL below:
//     tree / building / site / people / traffic draw and shadow distances, the river mirror, facade window detail); live,
//     'high' = the full picture. of(group) -> the level of one group of settings (render/graphics.js GROUPS)
//     (DETAIL.ground: the ground's far sheets and the draw distances of its small detail, ground.js setDetail; update
//     and view keep both on the camera)
//   street   the generated streets' furniture (street.js: lamps, utility poles and wires, bus stops, benches, bins,
//     container sites, crossing signs from map_street.json; DETAIL.street gives its draw distances per level), null with
//     ?nostreet or without the data file; stats().street has its counts
//   stats() -> { loadMs, stages, solids, trees, traffic, people, ... }
// Oleg's hand-built sites (landmarks.js, pagorb.js, rosevalley.js, ... facadekit.js, billboards.js) are optional: each is loaded and
// called inside its own guard, so the city still builds if one is missing or throws. A site builder that reads `ground`
// must be listed in GROUND_SITES: the others run while the ground workers do, with `ground` still null. Its clear(x, z) is
// asked about every tree, bush, prop and fence of the city: it answers from a box first (within, inAny in geo.js).
import * as THREE from 'three';
import { nightFactor } from '../../render/daylight.js';
import { loadCityTextures, WALL_LAYERS } from '../../kit/textures.js';
import { loadPhotoTextures, dressWalls } from '../../kit/photo.js';
import { dropBuilt } from '../../kit/mesh.js';
import { createFacadeMaterial } from '../facade.js';
import { createDetailMaterial } from '../materials.js';
import { createCollisionWorld, createCollisionDebug } from '../collision.js';
import { buildTrees } from '../trees.js';
import { buildWater, buildWetBands, buildPonds, waterNormalTexture } from '../water.js';
import { createGibs } from '../../npc/gibs.js';
import { createPeople } from '../../npc/people.js';
import { posts } from '../../npc/people/detour.js';
import { createHeightField, buildGroundAsync } from './ground.js';
import { buildCityBuildings } from './buildings.js';
import { treeSpots, footprintRaster } from './greenery.js';
import { shrubSteps, hedgeRows, doorFoot } from './shrubbery.js';
import { doorIndex, TREE_R } from './doorways.js';
import { createTreeBreaker } from './treebreak.js';
import { buildCherkasyTraffic } from './traffic.js';
import { loadTrafficVehicles } from '../../npc/vehicles.js';
import { ringPts, bboxOf } from './geo.js';
import { resolvePlaces } from './places.js';
import { createFarCull } from '../farcull.js';
import { createReleaser } from '../release.js';
import { createSiteProxies } from './proxies.js';
import { buildCarParks } from './carparks.js';
import { buildStreet } from './street.js';
import { createLampLight } from '../../render/worldlight.js';
import { startFences } from './fences.js';
import { isHoliday, firSpots, createHolidays } from './holidays.js';

// Oleg's site modules, resolved at build time; a file that does not exist yet is simply absent
const SITE_MODULES = import.meta.glob(['./landmarks.js', './frame.js', './restinn.js', './yalynka.js', './pagorb.js', './rosevalley.js',
  './restaurants.js', './beaches.js', './yachtclub.js', './embankment.js', './prystan.js', './dam.js', './zhuzhoma.js', './shore.js',
  './signs.js', './facadekit.js', './khimikiv.js', './druzhba.js', './billboards.js', './zamkova.js', './zamkovapark.js', './kobzar.js', './museum.js', './market.js', './wedding.js', './bohdan.js', './philharmonic.js', './bilyidim.js', './lotus.js', './station.js', './lovebridge.js',
  './simeinyi.js', './fitness34.js', './torhivli.js', './chnu.js', './chdtu.js', './bankinst.js', './khrcity.js', './blakytnyi.js', './nbu.js',
  './spartak.js', './pioner.js', './slavutych.js', './lyubava.js',
  './budivelnyk.js', './grandmarket.js', './epicentr.js', './dytlikarnya.js',
  './hoteldnipro.js', './dniproplaza.js', './depot.js', './politekhkoledzh.js',
  './podatkova.js', './school17.js', './kinoukraina.js', './chnu3.js',
  './miskrada.js', './poshtamt.js', './oblbiblioteka.js', './medakademia.js', './balloon.js', './yacht.js', './plane.js', './andriy.js', './boyan.js',
  './delikat.js', './atb.js', './atb26.js', './school7.js', './railcut.js', './mcdonalds.js', './tors.js', './urban.js', './su7.js', './overpass.js', './catcafe.js', './praska.js', './delikat399.js', './glassrotunda.js', './ekvator.js', './sportlife.js',
  './khimbridge.js', './railbridge.js', './gerb.js', './avrora.js',
  './sviatotroitskyi.js', './hd34.js', './hrafskyi.js', './perlyna.js', './premierbay.js', './onix.js', './pasterivskyi.js', './voldim.js', './ridnyidim.js', './olimp.js', './harmony.js', './olimpmodern.js', './hoholia204.js', './pryportova.js', './ekohouse.js', './narbutivska10.js', './parkovyi.js', './shev22.js', './shev184.js', './comfortpark.js', './zhktemp.js', './smilianska.js', './ambrosa35.js', './nadpilna249.js', './taraskova5.js', './chnudorms.js', './lunashops.js', './drama.js', './odeskabridge.js', './smil117.js',
  './queststreets.js', './pryrody.js', './questcentre.js', './rosava.js', './pronya.js', './maiboroda.js', './simonenko.js', './rafinad.js', './brewery.js', './kobzarska.js', './bull.js', './silk.js', './sobornyi.js', './chdbk.js', './school8.js', './school23.js', './chdbkbakery.js']);
async function loadSites() {
  const out = {};
  await Promise.all(Object.entries(SITE_MODULES).map(async ([path, load]) => {
    const name = path.slice(2, -3);
    try { out[name] = await load(); } catch (e) { console.error(`[cherkasy] ${name}.js failed to load`, e); }
  }));
  return out;
}
const guard = (label, fn, fallback = null) => { try { return fn() ?? fallback; } catch (e) { console.error(`[cherkasy] ${label} failed`, e); return fallback; } };
// the sites that read the ground (isWater / onAsphalt / its meshes): they wait for its workers, the others do not
const GROUND_SITES = new Set(['rosevalley', 'restaurants', 'beaches', 'yachtclub', 'embankment', 'prystan', 'station', 'lovebridge', 'overpass', 'railcut', 'delikat399', 'glassrotunda', 'khimbridge', 'railbridge', 'lunashops', 'odeskabridge']);
// a macrotask turn (not a frame): lets worker messages in between synchronous builds
const nextTask = () => new Promise((res) => { const ch = new MessageChannel(); ch.port1.onmessage = () => { ch.port1.close(); res(); }; ch.port2.postMessage(0); });
const nextFrame = () => new Promise((res) => (typeof requestAnimationFrame === 'function' && !document.hidden ? requestAnimationFrame(() => res()) : setTimeout(res, 0)));

// What each graphics level draws (world.setQuality; the post chain, shadows and sky have their own tables). 'high' is
// every module's default and the full picture; the lower levels shorten draw and shadow distances and simplify far
// detail, never the simulation, the collision or what missions use. The order of worth on a weak machine: draw calls
// (25-40 us each on its processor), triangles, then pixels (post.js). A whole frame of the centre is ~800-1000 calls and
// 2-3 M triangles at 'high', ~250 and 0.7 M at 'low', ~160 and 0.4 M at 'min' (sky.js REACH closes the view there).
//   trees: LOD bands (trees.js setDetail); bld: roof-detail reach, the entrances' reach (near), roof / facade shadow
//   reach (buildings.js);
//   trees.shrubNear / shrubOut / shrubShadow: the shrub layer's own short bands (the detailed bush, how far any shrub
//   is drawn, whether the near ones cast shadows);
//   sites: farcull.js (ratio: hidden under ratio x distance; detail: a mesh of fine triangles goes sooner than one of
//   big ones; shadow: no shadow beyond); people / traffic: [draw reach m, LOD distance factor] (the traffic lights
//   follow the cars' reach); proxy: beyond it (m) a hand-built building is drawn as a plain box (proxies.js); water: the
//   river mirror (on, hz, scale); facade: window-detail distance divisor (facade.js);
//   ground: draw distances in m (ground.js setDetail) – far: beyond it a 1 km unit of the ground is its far sheet
//   (groundfar.js), or near: every unit is its sheet and only the 128 m pieces of the full ground within this lie on
//   top; kerbs, paint, sleepers, rails, wet (the shore's stain band), foam: the chunks of that detail are not drawn
//   beyond it (drawdist.js). At 'high' they are far enough that the picture does not change.
// setQuality takes each row from the level of its group (render/graphics.js GROUPS): plants, shadows, life, effects
// (the river), detail (the rest).
const DETAIL = {
  high: { trees: {}, bld: {}, sites: {}, people: [300, 1], traffic: [700, 1], water: { on: true }, facade: 1,
    ground: { far: 2200, kerbs: 650, paint: 800, sleepers: 500, rails: 1500, wet: 2000, foam: 3000 } },
  medium: {
    trees: { nearOut: [42, 52], midOut: [190, 215], farOut: [1100, 1250], shadow: 100, shrubNear: [18, 23], shrubOut: [80, 98] },
    bld: { detailFar: 1500, near: 140, detailShadow: 220, facadeShadow: 550 },
    sites: { ratio: 1 / 110, detail: 2200, shadow: 400 }, proxy: 450, people: [220, 0.85], traffic: [500, 0.85], water: { on: true, hz: 8, scale: 0.3 }, facade: 1.4,
    ground: { near: 450, kerbs: 350, paint: 450, sleepers: 250, rails: 700, wet: 1000, foam: 1500 },
  },
  low: {
    trees: { nearOut: [18, 24], midOut: [95, 110], farOut: [800, 950], shadow: 45, shrubNear: [9, 12], shrubOut: [42, 55], shrubShadow: false },
    bld: { detailFar: 700, near: 75, detailShadow: 120, facadeShadow: 250 },
    sites: { ratio: 1 / 50, detail: 900, shadow: 180 }, proxy: 220, people: [130, 0.7], traffic: [320, 0.7], water: { on: false }, facade: 2,
    ground: { near: 200, kerbs: 180, paint: 220, sleepers: 120, rails: 350, wet: 450, foam: 600 },
  },
  min: {
    trees: { nearOut: [1, 2], midOut: [46, 50], farOut: [440, 500], shadow: 0, shrubNear: [1, 2], shrubOut: [28, 32], shrubShadow: false },
    bld: { detailFar: 320, near: 25, detailShadow: 40, facadeShadow: 120 },
    sites: { ratio: 1 / 35, detail: 500, shadow: 70 }, proxy: 140, people: [80, 0.5], traffic: [220, 0.5], water: { on: false }, facade: 3,
    ground: { near: 110, kerbs: 90, paint: 140, sleepers: 60, rails: 200, wet: 250, foam: 300 },
  },
};

// street furniture (street.js setDetail), m: near – full models of every prop, casting shadows; far – plain stand-ins of
// the poles, shelters and container sites; wires / pools / glow – where the wires, the lamps' ground pools (0 = none)
// and their glow sprites fade out
DETAIL.high.street = { near: 120, far: 560, wires: 220, pools: 320, glow: 3500 };
DETAIL.medium.street = { near: 90, far: 380, wires: 150, pools: 220, glow: 2200 };
DETAIL.low.street = { near: 50, far: 220, wires: 90, pools: 0, glow: 1200 };
DETAIL.min.street = { near: 25, far: 130, wires: 45, pools: 0, glow: 600 };
// the light of the street lamps and headlights on what stands round them (render/worldlight.js)
DETAIL.high.lamps = DETAIL.medium.lamps = { on: true };
DETAIL.low.lamps = DETAIL.min.lamps = { on: false };

// spawn: vul. Serzhanta Zhuzhomy, the far kerb across from tower No 4 (zhuzhoma.js), looking at it
const SPAWN = [886, 506], SPAWN_LOOK = [831, 530], CAR_DIR = [-0.55, -0.83];

export async function buildCherkasy({ scene, renderer, onProgress = null, params = new URLSearchParams(globalThis.location?.search ?? ''), look = { photo: 1024, sites: 1 } }) {
  const t0 = performance.now(), stages = {};
  let tPrev = t0;
  const stage = (name, f, text) => {
    const now = performance.now(); stages[name] = Math.round(now - tPrev); tPrev = now;
    onProgress?.(f, text);
  };
  onProgress?.(0.02, 'Завантажуємо карту Черкас…');
  if (!params.has('notraffic')) loadTrafficVehicles(); // the glb files download while the city builds (cached promise)
  const asset = (f) => fetch(`${import.meta.env?.BASE_URL ?? '/'}assets/cherkasy/${f}`);
  // the street furniture's data downloads beside the map and is never waited for (?nostreet: none): streetData is
  // undefined until it lands, then the parsed file, or null if there is none
  let streetData;
  const streetP = params.has('nostreet') ? null : asset('map_street.json').then((r) => (r.ok ? r.json() : null)).catch(() => null).then((d) => (streetData = d));
  // the photographic textures, beside the map; a strip that fails is just missing
  const [T, photo, map, buildingsJson, demBuf, S] = await Promise.all([
    loadCityTextures(renderer),
    look.photo ? loadPhotoTextures({ renderer, ground: look.photo }) : {},
    asset('map.json').then((r) => r.json()),
    asset('map_buildings.json').then((r) => r.json()),
    asset('dem.bin').then((r) => r.arrayBuffer()),
    loadSites(),
  ]);
  T.photo = photo; // (the ground and facade materials pick theirs up from the bundle)
  dressWalls(T, photo.walls, WALL_LAYERS);
  map.buildings = buildingsJson;
  stage('load', 0.12, 'Рельєф і вулиці…');

  const geo = guard('frame', () => S.frame?.FRAME_OF(map));
  const hf = createHeightField(map, new Int16Array(demBuf));
  if (S.rosevalley?.prepareRoseValley && geo) guard('Rose Valley prep', () => S.rosevalley.prepareRoseValley(map, geo)); // beach sand into the cover
  const HERO_SKIP = S.restinn?.HERO_SKIP ?? new Set();
  for (const b of map.buildings) if (HERO_SKIP.has(b.id)) hf.pad(ringPts(b.p), 30); // level the hero sites first
  if (S.landmarks?.levelStadium) guard('stadium terrain', () => S.landmarks.levelStadium(hf));
  if (S.zamkova?.shapeZamkova && geo) guard('Zamkova hora terrain', () => S.zamkova.shapeZamkova(hf, map, geo)); // the hilltop plateau, before ground + buildings
  if (S.zamkovapark?.shapeZamkovaPark && geo) guard('Zamkova park terrain', () => S.zamkovapark.shapeZamkovaPark(hf, map, geo)); // the park's plazas below it, level
  if (S.museum?.shapeMuseum) guard('museum terrain', () => S.museum.shapeMuseum(hf, map)); // the podium's high (west) side
  if (S.philharmonic?.shapePhilharmonic) guard('Philharmonic terrain', () => S.philharmonic.shapePhilharmonic(hf, map)); // a level lot on Khreshchatyk
  if (S.bilyidim?.shapeBilyiDim) guard('Bilyi dim terrain', () => S.bilyidim.shapeBilyiDim(hf, map)); // level lot + forecourt
  if (S.khrcity?.shapeKhrCity) guard('Khreshchatyk City terrain', () => S.khrcity.shapeKhrCity(hf, map)); // the mall's courtyard, level
  if (S.podatkova?.shapePodatkova) guard('tax office terrain', () => S.podatkova.shapePodatkova(hf, map)); // lot, courtyard and plaza, level
  if (S.lotus?.shapeLotus && geo) guard('White Lotus terrain', () => S.lotus.shapeLotus(hf, map, geo)); // the bank behind the temple
  if (S.station?.levelStation) guard('station terrain', () => S.station.levelStation(hf)); // the station yard, level
  if (S.lovebridge?.shapeLoveBridge && geo) guard('Bridge of Lovers terrain', () => S.lovebridge.shapeLoveBridge(hf, map, geo)); // the ravine under the bridge, before ground + buildings
  if (S.dniproplaza?.shapeDniproPlaza) guard('Dnipro Plaza terrain', () => S.dniproplaza.shapeDniproPlaza(hf, map)); // the mall's lot and forecourt, level
  if (S.boyan?.levelBoyan && geo) guard('Boyan square terrain', () => S.boyan.levelBoyan(hf, map, geo)); // the square round the pool, level
  if (S.urban?.levelUrban) guard('URBAN terrain', () => S.urban.levelUrban(hf)); // the shop row's lot, level
  if (S.chdbkbakery?.levelChdbkBakery) guard('bakery and car wash terrain', () => S.chdbkbakery.levelChdbkBakery(hf)); // the lot by Chornovola 164, level
  if (S.perlyna?.levelPerlyna) guard('Perlyna Dnipra terrain', () => S.perlyna.levelPerlyna(hf)); // the new block's lot, level
  if (S.harmony?.levelHarmony) guard('Harmony terrain', () => S.harmony.levelHarmony(hf)); // house 1's lot, level
  if (S.comfortpark?.levelComfortPark) guard('Comfort Park terrain', () => S.comfortpark.levelComfortPark(hf)); // the slab's lot on the slope, level
  if (S.ekvator?.levelEkvator) guard('Ekvator terrain', () => S.ekvator.levelEkvator(hf, map)); // the drift lot and the hall, level
  if (S.premierbay?.levelPremierBay) guard('Premier Bay terrain', () => S.premierbay.levelPremierBay(hf, map)); // the lot and the yard, at the driveways' level
  if (S.su7?.levelSu7 && geo) guard('Su-7 square terrain', () => S.su7.levelSu7(hf, map, geo)); // the square round the plinth, level
  if (S.railcut?.shapeRailCut && geo) guard('Lunacharka railway cutting', () => S.railcut.shapeRailCut(hf, map, geo));
  if (S.overpass?.shapeOverpass && geo) guard('Dakhnivska overpass terrain', () => S.overpass.shapeOverpass(hf, map, geo)); // the cutting under the bridge
  if (S.odeskabridge?.shapeOdeskaBridge) guard('Odeska interchange terrain', () => S.odeskabridge.shapeOdeskaBridge(hf, map)); // the streets lowered, the embankments raised
  if (S.ekohouse?.levelEkohouse) guard('Ekokhaus terrain', () => S.ekohouse.levelEkohouse(hf)); // the townhouse lot, level
  if (S.onix?.levelOnix) guard('ZhK Onix terrain', () => S.onix.levelOnix(hf)); // a level terrace under each block
  if (S.drama?.levelDrama) guard('drama theatre terrain', () => S.drama.levelDrama(hf)); // the theatre, its terrace and apron, level
  const strip = guard('shore strip', () => { const s = S.shore?.shoreStrip?.(map); return s ? { A: s.A, B: s.B, y0: S.shore.STRIP.y0, y1: S.shore.STRIP.y1 } : null; });
  if (S.signs?.ukrainianSigns) T.signs = guard('signs', () => S.signs.ukrainianSigns()); // storefront bands in Ukrainian
  const facadeMat = createFacadeMaterial(T), detailMat = createDetailMaterial(T);
  const root = Object.assign(new THREE.Group(), { name: 'city' });
  scene.add(root);

  // the ground and the buildings build in workers side by side; the hand-built sites run here meanwhile
  const url = (f) => `${import.meta.env?.BASE_URL ?? '/'}assets/cherkasy/${f}`;
  const fenceJob = guard('fences', () => startFences({ url: url('map_fences.json'), root, params })); // a worker fetches the fences while the city builds (?nofences: none)
  const collision = createCollisionWorld({ cell: 24 });
  const zips = { add() {}, edge() {} }; // the sites' roof anchors, from a climbing game: nothing reads them, so nothing keeps them
  const skip = new Set();
  for (const [mod, key] of [['landmarks', 'LANDMARK_SKIP'], ['restinn', 'HERO_SKIP'], ['yalynka', 'TREE_SKIP'], ['restaurants', 'RESTAURANT_SKIP'],
    ['beaches', 'BEACH_SKIP'], ['yachtclub', 'YACHT_SKIP'], ['zhuzhoma', 'ZHU_SKIP'], ['khimikiv', 'KHIM_SKIP'], ['druzhba', 'DRUZHBA_SKIP'], ['kobzar', 'KOBZAR_SKIP'], ['museum', 'MUSEUM_SKIP'], ['market', 'MARKET_SKIP'], ['wedding', 'WEDDING_SKIP'], ['bohdan', 'BOHDAN_SKIP'], ['philharmonic', 'PHIL_SKIP'], ['bilyidim', 'BILYIDIM_SKIP'], ['lotus', 'LOTUS_SKIP'], ['station', 'STATION_SKIP'],
    ['simeinyi', 'SIMEINYI_SKIP'], ['fitness34', 'FIT34_SKIP'], ['torhivli', 'TORHIVLI_SKIP'], ['chnu', 'CHNU_SKIP'], ['chdtu', 'CHDTU_SKIP'], ['bankinst', 'BANK_SKIP'], ['khrcity', 'KHRCITY_SKIP'], ['blakytnyi', 'BLAKYTNYI_SKIP'], ['nbu', 'NBU_SKIP'],
    ['spartak', 'SPARTAK_SKIP'], ['pioner', 'PIONER_SKIP'], ['slavutych', 'SLAVUTYCH_SKIP'], ['lyubava', 'LYUBAVA_SKIP'],
    ['budivelnyk', 'BUD_SKIP'], ['grandmarket', 'GRANDMARKET_SKIP'], ['epicentr', 'EPICENTR_SKIP'], ['dytlikarnya', 'DYTLIK_SKIP'],
    ['hoteldnipro', 'HOTEL_SKIP'], ['dniproplaza', 'DP_SKIP'], ['depot', 'DEPOT_SKIP'], ['politekhkoledzh', 'POLITEKH_SKIP'],
    ['podatkova', 'PODATKOVA_SKIP'], ['school17', 'SCHOOL17_SKIP'], ['kinoukraina', 'KINO_SKIP'], ['chnu3', 'CHNU3_SKIP'],
    ['miskrada', 'MISKRADA_SKIP'], ['poshtamt', 'POSHTAMT_SKIP'], ['oblbiblioteka', 'OBLBIB_SKIP'], ['medakademia', 'MEDAKAD_SKIP'], ['andriy', 'ANDRIY_SKIP'], ['boyan', 'BOYAN_SKIP'],
    ['delikat', 'DELIKAT_SKIP'], ['atb', 'ATB_SKIP'], ['atb26', 'ATB26_SKIP'], ['school7', 'SCHOOL7_SKIP'], ['mcdonalds', 'MCDONALDS_SKIP'], ['urban', 'URBAN_SKIP'], ['su7', 'SU7_SKIP'], ['catcafe', 'CATCAFE_SKIP'], ['praska', 'PRASKA_SKIP'], ['delikat399', 'DELIKAT399_SKIP'], ['glassrotunda', 'ROTUNDA_SKIP'],
    ['ekvator', 'EKVATOR_SKIP'], ['sportlife', 'SPORTLIFE_SKIP'], ['zamkovapark', 'ZAMKPARK_SKIP'], ['avrora', 'AVRORA_SKIP'],
    ['sviatotroitskyi', 'SVIATO_SKIP'], ['hd34', 'HD34_SKIP'], ['hrafskyi', 'HRAFSKYI_SKIP'], ['perlyna', 'PERLYNA_SKIP'], ['premierbay', 'PREMIERBAY_SKIP'], ['onix', 'ONIX_SKIP'], ['pasterivskyi', 'PASTER_SKIP'], ['voldim', 'VOLDIM_SKIP'], ['ridnyidim', 'RIDNYI_SKIP'], ['olimp', 'OLIMP_SKIP'], ['harmony', 'HARMONY_SKIP'], ['olimpmodern', 'OLIMPM_SKIP'], ['hoholia204', 'HOHOLIA204_SKIP'], ['pryportova', 'PRYPORTOVA_SKIP'], ['ekohouse', 'EKOHOUSE_SKIP'], ['narbutivska10', 'NARB10_SKIP'], ['parkovyi', 'PARKOVYI_SKIP'], ['shev22', 'SHEV22_SKIP'], ['shev184', 'SHEV184_SKIP'], ['comfortpark', 'COMFORTPARK_SKIP'], ['zhktemp', 'ZHKTEMP_SKIP'], ['smilianska', 'SMILIANSKA_SKIP'], ['ambrosa35', 'AMBROSA35_SKIP'], ['nadpilna249', 'NADP249_SKIP'], ['taraskova5', 'TARASKOVA5_SKIP'], ['chnudorms', 'CHNUDORMS_SKIP'], ['lunashops', 'LUNASHOPS_SKIP'], ['drama', 'DRAMA_SKIP'], ['smil117', 'SMIL117_SKIP'],
    ['queststreets', 'QUESTSTREETS_SKIP'], ['pryrody', 'PRYRODY_SKIP'], ['questcentre', 'QUEST_SKIP'], ['rosava', 'ROSAVA_SKIP'], ['pronya', 'PRONYA_SKIP'], ['maiboroda', 'MAIBORODA_SKIP'], ['simonenko', 'SIMONENKO_SKIP'], ['rafinad', 'RAFINAD_SKIP'], ['brewery', 'BREWERY_SKIP'], ['kobzarska', 'KOBZARSKA_SKIP'], ['bull', 'BULL_SKIP'], ['silk', 'SILK_SKIP'], ['sobornyi', 'SOBORNYI_SKIP'], ['chdbk', 'CHDBK_SKIP'], ['school8', 'SCHOOL8_SKIP'], ['school23', 'SCHOOL23_SKIP'], ['chdbkbakery', 'CHDBKBAKERY_SKIP']]) for (const id of S[mod]?.[key] ?? []) skip.add(id);
  let groundDone = false, bldF = 0;
  const report = () => onProgress?.(0.15 + 0.55 * (0.3 * (groundDone ? 1 : 0) + 0.7 * bldF), `Рельєф, вулиці, будинки… ${Math.round(100 * (0.3 * (groundDone ? 1 : 0) + 0.7 * bldF))}%`);
  const groundP = buildGroundAsync({ scene: root, T, map, hf, strip, renderer, mapUrl: url('map.json') }).then((g) => { groundDone = true; report(); return g; });
  const bldP = buildCityBuildings({ root, map, hf, solids: collision, skip, facadeMat, detailMat, useWorkers: !params.has('noworkers'),
    onProgress: (f) => { bldF = f; report(); } });
  // the raised line east of the centre (railbridge.js): the bed level the railways lay their tracks at there
  const railLevel = guard('raised railway', () => S.railbridge?.railLevelFn?.(geo, hf.heightAt));
  // landmarks, hero buildings and the hand-built sites ({ update?, clear?(x, z), spots?, footprints?, parked?, partners?, deckAt?(x, z), collide?(p, r, h) }). Those that
  // do not read `ground` build while its workers run (heightAt is the same height field), one per task so the worker
  // replies get through; the rest (GROUND_SITES) follow once it is in. The list order stays the order of `sites`.
  const base = { root, T, map, solids: collision, zips, heightAt: hf.heightAt, ground: null, geo, facadeMat, detailMat, railLevel };
  const before = new Set(root.children); // what the sites add is theirs (farcull.js); the ground and buildings land meanwhile
  // each site's painted canvases go, or shrink first, as soon as it is built: all of them at once are 600 MB
  const release = createReleaser({ scale: look.sites }), taken = new Set(before);
  const settle = () => { for (const o of root.children) if (!taken.has(o)) { taken.add(o); guard('release', () => release.take(o)); } dropBuilt(); };
  const landmarks = S.landmarks?.buildLandmarks ? guard('landmarks', () => S.landmarks.buildLandmarks(base), {}) : {};
  const yalynka = S.yalynka?.buildYalynka ? guard('yalynka', () => S.yalynka.buildYalynka(base), {}) : {};
  const hero = S.restinn?.buildRestInn ? guard('Rest Inn', () => S.restinn.buildRestInn(base), {}) : {};
  settle();
  const list = [['Pagorb Slavy', 'pagorb', 'buildPagorb'], ['Rose Valley', 'rosevalley', 'buildRoseValley'], ['restaurants', 'restaurants', 'buildRestaurants'],
    ['beaches', 'beaches', 'buildBeaches'], ['yacht club', 'yachtclub', 'buildYachtClub'], ['embankment', 'embankment', 'buildEmbankment'],
    ['Stara Prystan', 'prystan', 'buildPrystan'], ['dam', 'dam', 'buildDam'], ['Zhuzhomy street', 'zhuzhoma', 'buildZhuzhoma'],
    ['Khimikiv 44', 'khimikiv', 'buildKhimikiv'], ['Druzhba narodiv', 'druzhba', 'buildDruzhba'], ['Zamkova hora', 'zamkova', 'buildZamkova'], ['Zamkova park', 'zamkovapark', 'buildZamkovaPark'],
    ['billboards', 'billboards', 'buildBillboards'], ['Kobzar museum', 'kobzar', 'buildKobzar'], ['Local history museum', 'museum', 'buildMuseum'], ['Central market', 'market', 'buildMarket'], ['Wedding palace', 'wedding', 'buildWedding'], ['Bohdan Khmelnytsky monument', 'bohdan', 'buildBohdan'], ['Philharmonic', 'philharmonic', 'buildPhilharmonic'], ['Bilyi dim', 'bilyidim', 'buildBilyiDim'], ['White Lotus', 'lotus', 'buildLotus'], ['railway station', 'station', 'buildStation'], ['Bridge of Lovers', 'lovebridge', 'buildLoveBridge'],
    ['Simeinyi Lux', 'simeinyi', 'buildSimeinyi'], ['Fitness club 3-4', 'fitness34', 'buildFitness34'], ['Budynok torhivli', 'torhivli', 'buildTorhivli'],
    ['ChNU', 'chnu', 'buildChnu'], ['ChDTU', 'chdtu', 'buildChdtu'], ['Banking institute', 'bankinst', 'buildBankInst'],
    ['Khreshchatyk City', 'khrcity', 'buildKhrCity'], ['Blue Palace', 'blakytnyi', 'buildBlakytnyi'], ['National Bank', 'nbu', 'buildNbu'],
    ['Spartak', 'spartak', 'buildSpartak'], ['Pioneer', 'pioner', 'buildPioner'], ['Slavutych', 'slavutych', 'buildSlavutych'], ['Lyubava', 'lyubava', 'buildLyubava'],
    ['Budivelnyk sports palace', 'budivelnyk', 'buildBudivelnyk'], ['Grand Market', 'grandmarket', 'buildGrandMarket'], ['Epicentr', 'epicentr', 'buildEpicentr'], ["Children's hospital", 'dytlikarnya', 'buildDytlikarnya'],
    ['Hotel Dnipro', 'hoteldnipro', 'buildHotelDnipro'], ['Dnipro Plaza', 'dniproplaza', 'buildDniproPlaza'], ["DEPO't Center", 'depot', 'buildDepot'], ['Polytechnic college', 'politekhkoledzh', 'buildPolitekh'],
    ['Tax office', 'podatkova', 'buildPodatkova'], ['School 17', 'school17', 'buildSchool17'], ['Kino Ukraina', 'kinoukraina', 'buildKinoUkraina'], ['ChNU building 3', 'chnu3', 'buildChnu3'],
    ['City council', 'miskrada', 'buildMiskrada'], ['Head post office', 'poshtamt', 'buildPoshtamt'], ['Regional library', 'oblbiblioteka', 'buildOblBiblioteka'], ['Medical academy', 'medakademia', 'buildMedAkademia'],
    ['Balloon', 'balloon', 'buildBalloon'], ['Yacht', 'yacht', 'buildYacht'], ['Plane', 'plane', 'buildPlane'], ['St Andrew church', 'andriy', 'buildAndriy'], ['Boyan monument', 'boyan', 'buildBoyan'],
    ['Delikat on Blahovisna', 'delikat', 'buildDelikat'], ['ATB on Shevchenka 239', 'atb', 'buildAtb'], ['ATB on Dashkovycha 26', 'atb26', 'buildAtb26'], ['School 7 and footbridge', 'school7', 'buildSchool7'], ['Railway cutting', 'railcut', 'buildRailCut'], ["McDonald's", 'mcdonalds', 'buildMcDonalds'], ['Tors sign', 'tors', 'buildTors'], ['URBAN', 'urban', 'buildUrban'], ['Su-7 memorial', 'su7', 'buildSu7'],
    ['Dakhnivska overpass', 'overpass', 'buildOverpass'], ['Khimikiv viaduct', 'khimbridge', 'buildKhimBridge'], ['Railway bridges', 'railbridge', 'buildRailBridges'], ['Odeska interchange bridge', 'odeskabridge', 'buildOdeskaBridge'],
    ['Coat of arms stele', 'gerb', 'buildGerb'],
    ['Bull sculpture by the meat plant', 'bull', 'buildBull'], ['Silk combine', 'silk', 'buildSilk'], ['Sobornyi park', 'sobornyi', 'buildSobornyi'],
    ['School 8 on Smilianska', 'school8', 'buildSchool8'],
    ['ChDBK business college', 'chdbk', 'buildChdbk'],
    ['Bakery and car wash by ChDBK', 'chdbkbakery', 'buildChdbkBakery'],
    ['Collegium Berehynia (school 23)', 'school23', 'buildSchool23'],
    ['CatCafe block', 'catcafe', 'buildCatCafe'], ['Flatiron on Dashkovycha 4', 'praska', 'buildPraska'],
    ['Delikat on Shevchenka 399/2', 'delikat399', 'buildDelikat399'], ['Glass rotunda on Shevchenka', 'glassrotunda', 'buildGlassRotunda'],
    ['Ekvator', 'ekvator', 'buildEkvator'], ['Sport Life at Mytnytsia', 'sportlife', 'buildSportLife'], ['Avrora on Smilianska', 'avrora', 'buildAvrora'],
    ['ZhK Sviatotroitskyi', 'sviatotroitskyi', 'buildSviatotroitskyi'], ['Heroiv Dnipra 34', 'hd34', 'buildHd34'], ['ZhK Hrafskyi', 'hrafskyi', 'buildHrafskyi'], ['Perlyna Dnipra', 'perlyna', 'buildPerlyna'], ['Premier Bay', 'premierbay', 'buildPremierBay'], ['ZhK Onix', 'onix', 'buildOnix'], ['ZhK Pasterivskyi', 'pasterivskyi', 'buildPasterivskyi'], ['VOLDIM tower', 'voldim', 'buildVoldim'], ['ZhK Ridnyi Dim', 'ridnyidim', 'buildRidnyiDim'], ['ZhK Olimp', 'olimp', 'buildOlimp'], ['Harmony club houses', 'harmony', 'buildHarmony'], ['ZhK Olimp Modern', 'olimpmodern', 'buildOlimpModern'], ['Hoholia 204', 'hoholia204', 'buildHoholia204'], ['Pryportova 22/1', 'pryportova', 'buildPryportova'], ['KM Ekokhaus', 'ekohouse', 'buildEkohouse'], ['Narbutivska 10', 'narbutivska10', 'buildNarbutivska10'], ['ZhK Parkovyi kvartal', 'parkovyi', 'buildParkovyi'], ['Shevchenka 22', 'shev22', 'buildShev22'], ['Shevchenka 184-186', 'shev184', 'buildShev184'], ['ZhK Comfort Park', 'comfortpark', 'buildComfortPark'], ['ZhK Temp', 'zhktemp', 'buildZhkTemp'], ['Smilianska 48–54 / 52', 'smilianska', 'buildSmilianska'], ['Ambrosa 35', 'ambrosa35', 'buildAmbrosa35'], ['Nadpilna 249', 'nadpilna249', 'buildNadpilna249'], ['Taraskova 5', 'taraskova5', 'buildTaraskova5'], ['ChNU dorms 3 & 4', 'chnudorms', 'buildChnuDorms'], ['Lunacharka shops (Momota 1)', 'lunashops', 'buildLunaShops'], ['Drama theatre and Shevchenko monument', 'drama', 'buildDrama'], ['Smilianska 117 & 119', 'smil117', 'buildSmil117'],
    ['Quest street corners', 'queststreets', 'buildQuestStreets'], ['Budynok pryrody', 'pryrody', 'buildPryrody'], ['Quest houses: Belakhov, Sklovsky, Horodetsky gymnasium, tobacco works', 'questcentre', 'buildQuestCentre'], ['Rosava (appeal court) and the varenyk monument', 'rosava', 'buildRosava'], ['Pronya and Holokhvastov', 'pronya', 'buildPronya'], ['Maiboroda house', 'maiboroda', 'buildMaiboroda'], ['Shevchenka 345 (Symonenko house)', 'simonenko', 'buildSimonenko'], ['Old sugar refinery', 'rafinad', 'buildRafinad'], ['Brewery on Kobzarska', 'brewery', 'buildBrewery'], ['School 15 and the Monastyrska sign', 'kobzarska', 'buildKobzarska']];
  const built = list.map(() => null);
  const runSites = async (late) => {
    for (const [i, [label, mod, fn]] of list.entries()) {
      const f = S[mod]?.[fn];
      if (!f || GROUND_SITES.has(mod) !== late) continue;
      built[i] = guard(label, () => f(base));
      settle();
      await nextTask();
    }
  };
  await runSites(false);
  waterNormalTexture(!!look.photo); // the shared ripple texture (cached) is pure arithmetic: made here, in the wait, not after it
  const ground = await groundP;
  const heightAt = ground.heightAt;
  collision.setTerrain({ height: ground.terrainHeight, surface: (x, z) => (ground.onAsphalt(x, z) ? 'asphalt' : ground.isWater(x, z) ? 'water' : 'ground'), minY: ground.band.minY, maxY: ground.band.maxY });
  stage('ground', 0.35, 'Пам’ятки і набережна…'); // this stage holds the early sites too, 'sites' only GROUND_SITES
  base.ground = ground;
  await runSites(true);
  const sites = built.filter(Boolean);
  const movers = sites.filter((s) => s.collide);
  const fences = fenceJob ? guard('fences', () => fenceJob.place({ hf, collision, sites: [landmarks, yalynka, hero, ...sites], skip, map })) : null; // built off the sites' lots; lands when its worker answers
  stage('sites', 0.5, 'Будинки…');
  const Bld = await bldP;
  const B = Bld.B;
  const notSite = new Set([...before, ground.root, ...Bld.meshes]);
  const siteRoots = root.children.filter((o) => !notSite.has(o));
  const farCull = createFarCull(siteRoots, { parent: root });
  let proxies = null;
  for (const s of sites) if (s.footprints) B.footprints.push(...s.footprints);
  // replaced OSM buildings keep their footprints (trees avoid them, the minimap draws them)
  const kept = new Set([...(S.landmarks?.LANDMARK_SKIP ?? []), ...HERO_SKIP, ...(S.restaurants?.RESTAURANT_SKIP ?? []), 1011542999]);
  for (const b of map.buildings) if (kept.has(b.id)) B.footprints.push({ poly: ringPts(b.p), h: HERO_SKIP.has(b.id) ? 17 : Math.max(8, (b.lv || 3) * 3.2), kind: b.k, name: b.name });
  stage('buildings', 0.72, 'Вода і дерева…');
  await nextFrame();

  // water: the reservoir surface, wet bands along the embankments, ponds on the plateau
  const water = buildWater({ scene: root, T, renderer, shoreDist: ground.shoreDist, skirtWater: (dx) => dx > 0.15, fine: !!look.photo });
  const wet = buildWetBands({ scene: root, T, segs: ground.wetSegs, isWater: ground.isWater, chunk: 1024, fine: !!look.photo });
  for (const m of wet.meshes) ground.drawDist.add(m, 'wet'); // the shore out of sight or far away is not drawn
  for (const m of wet.foams) ground.drawDist.add(m, 'foam');
  if (fences) water.reflectSkip(fences.root); // the fences stay out of the river mirror: nobody sees them there
  const ponds = buildPonds({ scene: root, map, heightAt, fine: !!look.photo });

  // trees: generated spots + the sites' own plantings; trunks become switchable collision cylinders
  const occ = footprintRaster(B.footprints, map.region);
  const shore = strip && S.shore?.shoreStrip ? S.shore.shoreStrip(map) : null;
  // ?notreeplus: the trees as before the greenery upgrade (shapes, planting, no shrub layer), for A/B checks
  const treePlus = !params.has('notreeplus');
  const cleared = [landmarks, ...sites].filter((s) => s.clear).map((s) => s.clear);
  const isCleared = (x, z) => { for (let i = 0; i < cleared.length; i++) if (cleared[i](x, z)) return true; return false; };
  // the entrances the building pass built (doorways.js): no generated tree, shrub or street prop in a door's approach
  // (?nodoorclear: they stand as they fall, the A/B switch)
  const doorways = doorIndex(B.doors), doorClear = params.has('nodoorclear') ? null : doorways;
  const hedges = treePlus ? guard('hedges', () => hedgeRows({ ground, occ, clear: isCleared }), []) : []; // the OSM hedges (shrubbery.js)
  const spots = treeSpots({ map, ground, footprints: B.footprints, occ, clear: cleared, plus: treePlus, doors: doorClear,
    extra: sites.flatMap((s) => s.spots ?? []).concat(hedges), sparse: shore ? (x, z) => shore.lowK(x, heightAt(x, z), z) : null });
  // the winter holidays (holidays.js): decorated firs on бульвар Шевченка, stood among the trees that are there
  const holiday = isHoliday(new Date(), params), firs = holiday && treePlus ? guard('holiday firs', () => firSpots({ map, spots, onAsphalt: ground.onAsphalt, street: streetData }), []) : [];
  for (const s of firs) spots.push({ ...s, y: heightAt(s.x, s.z) + 0.15 });
  if (spots.stats) spots.stats.extra += firs.length;
  // floorY: the lowest terrain (carved ravines included) bounds how far a tree shadow can fall
  const trees = buildTrees({ scene: root, T, spots, plus: treePlus, leaves: photo.leaves ?? null, maxScale: 3.2, heightAt, floorY: hf.data.grid.reduce((m, h) => Math.min(m, h), Infinity) - 5 });
  // The shrub layer (shrubbery.js: bushes by the houses, front gardens, park belts) is not waited for: it is laid
  // out once the world is up, in slices between the frames (~0.3 s of work, 5-12 ms a slice: it is in about a
  // second after the start, sooner while nothing renders yet) and joins the trees then, dithering in over a second
  // and a half (trees.shrubJob's fadeIn) instead of popping. The sites' clear tests – three quarters of the old
  // layout's time, which a busy frame loop stretched to ten seconds – and the doors' approaches are left to the
  // layer: it drops those shrubs cell by cell as the camera comes near (`drop`). The shrubs keep off the fences
  // (their lines come with the fence worker's first reply, fences.js job.lines) and the street props; the job
  // starts as soon as both are in, and after six seconds with what has landed by then.
  let shrubStats = null, startShrubs = null;
  if (treePlus) startShrubs = (linesP, streetP, street) => {
    const tStart = performance.now();
    let fenceLines = null;
    const got = linesP ? linesP.then((F) => { fenceLines = F; }, () => {}) : null;
    const drop = (x, z, w, taper) => isCleared(x, z) || (!!doorClear && doorClear.at(x, z, doorFoot(w, taper)) >= 0);
    let began = 0;
    const job = (function* () {
      began = performance.now();
      const sh = yield* shrubSteps({ map, ground, footprints: B.footprints, occ, obstacles: () => ({ fences: fenceLines, props: street()?.props() ?? null }) });
      yield* trees.shrubJob(sh, { drop, fadeIn: 1.4 });
      shrubStats = { ...sh.stats, waitMs: Math.round(began - tStart), doneMs: Math.round(performance.now() - tStart) }; // from the end of the load
    })();
    const later = typeof requestIdleCallback === 'function' ? (f) => requestIdleCallback(f, { timeout: 16 }) : (f) => setTimeout(f, 0);
    let prev = performance.now();
    const slice = (idle) => {
      try {
        // what the frame leaves, and never under 5 ms or 0.3 of the time since the last slice (12 ms at most): a
        // machine with no idle time gives it a third of a second's frames and has the bushes in about a second
        const now = performance.now(), room = Math.min(12, Math.max(5, idle && !idle.didTimeout ? idle.timeRemaining() : 0, (now - prev) * 0.3));
        for (const until = now + room; ;) {
          if (job.next().done) return;
          if (performance.now() > until) break;
        }
        prev = performance.now();
        later(slice);
      } catch (e) { console.error('[cherkasy] shrubs failed', e); }
    };
    Promise.race([Promise.all([got, streetP]), new Promise((res) => setTimeout(res, 6000))]).then(() => later(slice));
  };
  const trunks = new Map();
  trees.addSolids((c) => { trunks.set(c.item, collision.cyl(c.x, c.z, c.y0, c.y1, c.r, c.r, 'tree')); });
  stage('trees', 0.78, 'Машини і люди…');
  await nextFrame();
  // street furniture of the generated streets (street.js): lamps, utility poles and wires, bus stops, benches, bins –
  // off the sites' own ground (their clear areas and decks), buildings and trunks; the poles join the collision world
  // The file is a 25th of the map's size, so it is here by now; on a link where it is not, the game starts without it
  // and the furniture is built when it lands (below; the collision grid rebuilds itself on the next query).
  const lampLight = renderer && !params.has('nolamps') ? createLampLight({ renderer }) : null; // (null in the painted look too: the lamps have their pools)
  const mkStreet = (d) => (d ? guard('street furniture', () => buildStreet({ scene: root, data: d, map, heightAt, ground, solids: collision, occ, spots, doors: doorClear,
    clear: [landmarks, ...sites].filter((s) => s.clear).map((s) => s.clear), decks: sites.filter((s) => s.deckAt).map((s) => s.deckAt), detailMat, lampLight })) : null);
  let street = mkStreet(streetData), streetDetail = null;

  // street life: traffic on the carriageways, people on the pavements, shared debris (each isolated)
  const debris = createGibs(root, (x, z, y) => collision.groundHeight(x, z, y ?? 1e4), { blood: params.has('blood') });
  const holidays = holiday ? guard('holidays', () => createHolidays({ scene: root, trees, heightAt, debris })) : null; // light snow, the firs' decorations
  if (holidays) water.reflectSkip(holidays.root);
  let traffic = null, people = null, carParks = null;
  if (!params.has('notraffic')) {
    // bridge lanes ride the hand-built decks (overpass.js, khimbridge.js, odeskabridge.js deckAt), not the terrain under them
    const decks = sites.filter((s) => s.deckAt); // two or three of the sites, not a scan of all of them per lane end
    const deckAt = (x, z) => { for (const s of decks) { const y = s.deckAt(x, z); if (y != null) return y; } return null; };
    const free = (x, z) => !ground.onAsphalt(x, z) && collision.topAt(x, z).id < 0;
    try { traffic = await buildCherkasyTraffic({ scene: root, map, ground, deckAt, free }); } catch (e) { console.error('[cherkasy] traffic failed', e); }
  }
  stage('traffic', 0.9, 'Люди…');
  if (!params.has('nopeds')) {
    // they walk round what stands there: everything solid, the street props without a collider, the traffic lights' posts
    const props = { near: (...q) => street?.near(...q), standing: (i) => street.standing(i) }, boughs = new Map(holidays?.firs.map((it) => [trunks.get(it), it.skirt]));
    people = guard('people', () => createPeople({ scene: root, map, ground: { heightAt, onAsphalt: ground.onAsphalt, isWater: ground.isWater, isBuilding: (x, z) => occ.get(x, z) === 1 },
      buildings: map.buildings, traffic, gibs: debris, stands: { solids: collision, reach: boughs.size ? (id) => boughs.get(id) : null, things: [props, posts(traffic?.signalPosts ?? [])] } }));
  }
  if (traffic) {
    traffic.attachSolids(collision, collision.groundHeight);
    traffic.sim.addParkingSpots(sites.flatMap((s) => s.parked ?? [])); // the sites' car parks get real, knockable cars
    // the other open-air car parks of map.json: bays laid out when a lot first streams in (carparks.js)
    carParks = guard('car parks', () => buildCarParks({ map, occ, heightAt, solids: collision, sites, scene: root, renderer }));
    if (carParks) traffic.sim.addParkingLots(carParks.lots);
    traffic.sim.setDebris(debris);
    if (people) traffic.setPeds(people);
  }
  if (globalThis.window && people) window.__cherkasyPeds = people;
  const treeBreak = createTreeBreaker({ scene: root, trees, collision, trunks, debris });
  fences?.arm({ debris, hedges: trees.hedge }); // the fences break the same way (fencebreak.js)
  collision.finalize();
  const geoDebug = createCollisionDebug(root, collision);
  geoDebug.enabled = params.has('coll');
  stage('life', 0.96, 'Шейдери…');

  // ---- spawn points
  const free = (x, z) => !ground.onAsphalt(x, z) && collision.topAt(x, z).id < 0;
  const spawn = new THREE.Vector3(SPAWN[0], 0, SPAWN[1]);
  const found = spiralFind(SPAWN[0], SPAWN[1], 2, 40, 8, free);
  if (found) spawn.set(found[0], 0, found[1]);
  spawn.y = collision.groundHeight(spawn.x, spawn.z);
  const spawnYaw = Math.atan2(SPAWN_LOOK[0] - spawn.x, SPAWN_LOOK[1] - spawn.z); // yaw 0 faces +z
  const car = carSpot(map, ground, collision, spawn);
  const carSpawn = car ? new THREE.Vector3(car.x, collision.groundHeight(car.x, car.z), car.z) : spawn.clone();
  const carSpawnYaw = car ? car.yaw : spawnYaw;

  let forced = params.get('cam') ? params.get('cam').split(',').map(Number) : null;
  const eye = spawn.clone().add(new THREE.Vector3(0, 1.7, 6)), aim = spawn.clone().add(new THREE.Vector3(0, 8, -200));
  const viewpoints = { street: { pos: eye, target: aim, subject: spawn.clone() } };
  const ramZero = () => ({ dv: new THREE.Vector3(), push: new THREE.Vector3(), hits: 0, knocked: 0, severity: 0 });
  let lifeErr = false;
  const camPos = new THREE.Vector3();

  // the lamps' light round the camera, with the headlights of the player's car and the nearest of the traffic
  const BEAM = 3.75, BEAMS = 2.4; // the player's headlights and the traffic's, by eye in the evening: the darkest hour the game shows (it skips the night)
  const nearCars = [], own = { x: 0, y: 0, z: 0, fx: 0, fz: 1, power: 0 };
  function shine(camera) {
    if (!lampLight) return;
    const k = nightFactor(), B = lampLight.beams; B.count = 0;
    if (k > 0.004) {
      const add = (x, y, z, fx, fz, w) => { if (B.count < B.max) { B.data.set([x, y, z, fx, fz, w], B.count * 6); B.count += 1; } };
      if (own.power > 0) add(own.x, own.y, own.z, own.fx, own.fz, own.power);
      for (const c of traffic?.sim?.queryCars(camPos.x, camPos.z, 170, nearCars) ?? []) if (!c.parked) add(c.x + c.fx * c.len * 0.5, c.y, c.z + c.fz * c.len * 0.5, c.fx, c.fz, BEAMS);
    }
    lampLight.update(camera, k);
  }

  const world = {
    lampLight, barriers: null,
    // the player's headlights: where the car stands, its heading (rad) and how high it flies (their light is lost up there)
    setHeadlights(p, yaw, alt = 0) { const s = Math.sin(yaw), c = Math.cos(yaw); Object.assign(own, { x: p.x + s * 2.6, y: p.y, z: p.z + c * 2.6, fx: s, fz: c, power: BEAM * Math.max(0, 1 - alt / 18) }); },
    raycast: (o, d, max) => collision.raycast(o, d, max),
    groundHeight: (x, z, yHint) => collision.groundHeight(x, z, yHint),
    surfaceAt: (x, z, yHint) => collision.surfaceAt(x, z, yHint),
    spawn, spawnYaw, carSpawn, carSpawnYaw, viewpoints,
    photo, // the photographic textures (kit/photo.js), {} without them: the sky takes its clouds from here
    // traffic first, then the moving sites (the yacht): the static solids grid cannot hold a body that keeps moving
    collideDynamic: traffic || movers.length ? (p, r, h) => traffic?.collideDynamic(p, r, h) ?? movers.reduce((hit, s) => hit ?? s.collide(p, r, h), null) : null,
    ram(q) {
      const r = traffic?.sim?.ram ? traffic.sim.ram(q) : ramZero();
      const tb = treeBreak.hit(q);
      if (tb.n) { r.dv.x -= q.v.x * (1 - tb.keep); r.dv.z -= q.v.z * (1 - tb.keep); r.trees = tb.n; r.severity = Math.max(r.severity, 0.35); }
      const bar = (b) => { if (b?.n) { r.dv.x -= q.v.x * (1 - b.keep); r.dv.z -= q.v.z * (1 - b.keep); r.fences = (r.fences ?? 0) + b.n; r.severity = Math.max(r.severity, b.severity); } };
      bar(fences?.hit(q)); bar(world.barriers?.hit(q));
      // a car standing next to someone never runs them over
      r.people = people?.hitBox && Math.hypot(q.v.x, q.v.y, q.v.z) > 3
        ? people.hitBox({ x: q.x, z: q.z, fx: q.fx, fz: q.fz, hl: q.hl, hw: q.hw, y0: q.y, y1: q.y + q.h, vx: q.v.x, vy: q.v.y, vz: q.v.z }) : 0;
      return r;
    },
    streetsAt: (x, z) => ({ type: ground.onAsphalt(x, z) ? 'street' : 'sidewalk' }),
    setPlayer: (pos, vel) => traffic?.setPlayer(pos, vel),
    alarm: (pos, r) => people?.alarm?.(pos, r),
    honk: (q) => people?.honk?.(q),
    life: { traffic: traffic?.sim ?? null, crowd: people },
    traffic, people, trees, water, debris, treeBreak, collision, geoDebug,
    bridgeLimit: null, bridgeDeckY: () => null,
    propAnchors: () => [], grabbables: () => [], grabProp: () => null, releaseProp: () => {},
    footprints: B.footprints,
    getMapFeatures: () => mapFeatures(map, B),
    places: guard('places', () => { // + the hand-built door / glow (Rest Inn, and any site that returns `partners`)
      const partners = Object.assign({}, ...sites.map((x) => x.partners), hero.partners);
      return resolvePlaces(map, geo).map((q) => Object.assign(q, partners[q.id]));
    }, []),
    textures: T, materials: { facade: facadeMat, detail: detailMat, ground: ground.root.children[0]?.material ?? null },
    cherkasy: { map, ground, hf, B, sites, landmarks, carParks, setCam: (c) => { forced = c; }, doorways,
      doorCensus() { // what stands in a door's approach now; the shrub layer is asked whole first (slow: tests, A/B)
        trees.shrubCheckAll(); world.street?.checkAll(); // and the street's cells: a prop a site drops is not counted
        const sp = trees.shrubSpots() ?? [], gen = spots.length - (spots.stats?.extra ?? 0);
        let nt = 0, ns = 0;
        for (let i = 0; i < gen; i++) if (doorways.at(spots[i].x, spots[i].z, TREE_R) >= 0) nt++;
        for (let i = 0; i < sp.length; i += 4) if (doorways.at(sp[i], sp[i + 1], doorFoot(sp[i + 2], sp[i + 3])) >= 0) ns++;
        return { doors: doorways.n, clearing: !!doorClear, props: world.street?.doorHits(doorways) ?? 0, trees: nt, shrubs: ns };
      },
      roadCensus: async (o) => { world.street?.checkAll(); return (await import('./roadcensus.js')).roadCensus(world, o); } }, // what stands on the roads (tests, A/B)
    update(dt, camera) {
      water.update(dt, camera); wet.update?.(dt); ponds.update?.(dt);
      if (!camera) return;
      if (forced) { camera.position.fromArray(forced); camera.lookAt(...forced.slice(3, 6)); }
      camPos.copy(camera.position);
      Bld.update(camPos);
      ground.update(dt, camera); // the ground's far sheets and the draw distances of its small detail
      fences?.update(camPos); // the fence chunks' draw distance, near detail and shadows
      trees.update(dt, camPos, camera); // the camera lets trees skip what cannot reach the image
      geoDebug.update(camera);
      landmarks.update?.(dt, camera); hero.update?.(dt, camera); yalynka.update?.(dt, camera);
      for (const s of sites) s.update?.(dt, camera);
      farCull.update(camPos); proxies?.update(camPos); farCull.graph();
      street?.update(dt, camera); holidays?.update(dt, camera); shine(camera);
      debris.update(dt); treeBreak.update(dt);
      try { traffic?.update(dt, camera); people?.update(dt, camera); } catch (e) { if (!lifeErr) { lifeErr = true; console.error('[cherkasy] life update failed', e); } }
    },
    view(camera, relight = false) {
      water.update(0, camera);
      camPos.copy(camera.position);
      Bld.update(camPos); trees.update(0, camPos, camera); farCull.update(camPos); proxies?.update(camPos); farCull.graph();
      ground.update(0, camera);
      street?.view(camera); holidays?.view(camera); shine(camera);
      fences?.update(camPos);
      if (relight) {
        landmarks.update?.(0, camera); hero.update?.(0, camera); yalynka.update?.(0, camera);
        for (const s of sites) s.update?.(0, camera);
        traffic?.models?.setNight?.(nightFactor()); // the cars' lamps (traffic.update does it while the game runs)
      }
      try { traffic?.redraw(camera); people?.redraw?.(camera); } catch (e) { if (!lifeErr) { lifeErr = true; console.error('[cherkasy] life redraw failed', e); } }
    },
    // the graphics level, live: see DETAIL; a group of settings may stand at a level of its own
    setQuality(q, of = () => q) {
      const row = (g) => DETAIL[of(g)] || DETAIL.high, D = row('detail'), P = row('plants'), S = row('shadows'), L = row('life'), W = row('effects').water;
      trees.setDetail({ ...P.trees, shadow: S.trees.shadow, shrubShadow: S.trees.shrubShadow });
      Bld.setDetail({ ...D.bld, detailShadow: S.bld.detailShadow, facadeShadow: S.bld.facadeShadow });
      farCull.set({ ...D.sites, shadow: S.sites.shadow }); proxies?.set(D.proxy); facadeMat.setDetail(D.facade);
      people?.setDrawDistance(...L.people); traffic?.setDrawDistance(...L.traffic);
      water.setReflection(W.on, W);
      ground.setDetail(D.ground);
      lampLight?.setDetail(row('effects').lamps); streetDetail = D.street; street?.setDetail(streetDetail); // (the light first: the lamps' pools stand in while it is off)
      fences?.setQuality(of('detail')); holidays?.setQuality(of('detail')); // their own tables (QUALITY in both)
    },
    stats: () => ({ loadMs: world.loadMs, stages, solids: collision.count, buildings: Bld.stats(), ground: ground.stats, trees: trees.stats(),
      spots: spots.stats, shrubSpots: shrubStats, carParks: carParks?.stats() ?? null, farCull: farCull.stats(), proxies: proxies?.stats() ?? null, traffic: traffic?.stats() ?? null, people: people?.stats?.() ?? null, treeBreak: treeBreak.stats(), holidays: holidays?.stats() ?? null, sites: sites.length, modules: Object.keys(S) }),
  };
  world.cherkasy.proxies = proxies = guard('proxies', () => createSiteProxies({ parent: root, roots: siteRoots, places: world.places, map, skip, heightAt, facadeMat, detailMat }));
  for (const o of siteRoots) guard('release', () => release.free(o)); // the stand-ins were the last to read the models' arrays
  world.cherkasy.release = release;
  dropBuilt();
  world.street = street; // street.js api (stats, setDetail), null with ?nostreet
  if (streetP && streetData === undefined) streetP.then((d) => { world.street = street = mkStreet(d); if (streetDetail) street?.setDetail(streetDetail); people?.rechart(); });
  { const stats = world.stats; world.stats = () => Object.assign(stats(), { street: street?.stats() ?? null }); }
  world.cherkasy.fences = fences; fences?.ready?.then(() => people?.rechart()); // a few hundred of them reach into a footway
  startShrubs?.(fenceJob?.lines ?? null, streetP, () => street); // the shrub layer's layout (see the trees above): now that the fences and the street props are on their way
  { const plain = world.stats; world.stats = () => ({ ...plain(), fences: fences?.stats() ?? null }); }
  world.loadMs = Math.round(performance.now() - t0);
  console.log(`[cherkasy] built in ${world.loadMs} ms: ${B.footprints.length} buildings, ${collision.count} solids, ${spots.length} trees, ${sites.length} sites | ${Object.entries(stages).map(([k, v]) => k + ' ' + v).join(', ')}`);
  return world;
}

// the car starts on the carriageway next to the spawn: nearest wide asphalt, the right-hand lane of the closest
// motor road, heading the way closest to CAR_DIR
function carSpot(map, ground, collision, spawn) {
  const A = (x, z) => ground.onAsphalt(x, z);
  const wide = (x, z) => [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]].every(([u, w]) => A(x + u, z + w)) && collision.topAt(x, z).id < 0;
  const best = spiralFind(spawn.x, spawn.z, 1, 30, 16, wide);
  if (!best) return null;
  let bd = Infinity, dir = CAR_DIR, foot = null;
  for (const rd of map.roads) {
    if (rd.k !== 'm') continue;
    for (let i = 2; i + 1 < rd.p.length; i += 2) {
      const ax = rd.p[i - 2], az = rd.p[i - 1], ex = rd.p[i] - ax, ez = rd.p[i + 1] - az, L2 = ex * ex + ez * ez;
      if (L2 < 1) continue;
      let f = ((best[0] - ax) * ex + (best[1] - az) * ez) / L2;
      f = f > 1 ? 1 : f < 0 ? 0 : f;
      const px = ax + f * ex, pz = az + f * ez, d = Math.hypot(best[0] - px, best[1] - pz);
      if (d >= bd) continue;
      bd = d; foot = [px, pz];
      const L = Math.sqrt(L2), sg = ex * CAR_DIR[0] + ez * CAR_DIR[1] < 0 ? -1 : 1;
      dir = [sg * ex / L, sg * ez / L];
    }
  }
  const at = foot && bd < 12 ? [foot[0] - dir[1] * 1.9, foot[1] + dir[0] * 1.9] : best; // 1.9 m right of the centreline
  return { x: at[0], z: at[1], yaw: Math.atan2(dir[0], dir[1]) };
}

// first point passing test(x, z) on rings of `count` points around (cx, cz), ring k at radius k * step (ring 0 = the centre)
function spiralFind(cx, cz, step, rings, count, test) {
  for (let k = 0; k < rings; k++) {
    const r = k * step;
    for (let m = 0; m < count; m++) {
      const x = cx + r * Math.cos(2 * Math.PI * m / count), z = cz + r * Math.sin(2 * Math.PI * m / count);
      if (test(x, z)) return [x, z];
    }
  }
  return null;
}

// minimap / map-menu features
function mapFeatures(map, B) {
  const R = map.region, rings = (list) => list.map((r) => ringPts(r[0]));
  return {
    bounds: { x0: R.x0 - 150, z0: R.z0 - 150, x1: R.x1 + 150, z1: R.z1 + 150, free: true },
    land: rings(map.land), farLand: [],
    blocks: map.land.map((r) => ({ poly: ringPts(r[0]), holes: r.slice(1).map(ringPts) })), // land minus the carriageways (even-odd)
    buildings: B.footprints.filter((f) => f.kind !== 'shed').map((f) => ({ ...bboxOf(f.poly), h: f.h, kind: f.kind, poly: f.poly })),
    streets: [], water: rings(map.water),
    parks: rings([...(map.cover.park ?? []), ...(map.cover.forest ?? [])]),
    parkWater: [], avenueNames: [], inPark: () => false, extent: 20000,
  };
}
