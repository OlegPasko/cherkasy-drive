# AGENTS.md

Cherkasy Drive is an open-world driving and flying game set in the real city of Cherkasy, Ukraine. You drive a
Cybertruck-style car that can also fly (or, switched with V at any time, a Roadster that leaps on cold gas). The city has traffic, pedestrians, landmarks along the Dnipro, and
street races on ten circuits, a quest book, and missions a player can switch on: couriers, taxi, chases and muggings. It is built with three.js r186 and Vite, as plain ES modules
without a framework. The code is open source under the GNU AGPL-3.0 (see `LICENSE`).

## Run

    npm install
    npm run dev                  # http://127.0.0.1:5174  (the game)
    npm run build                # production build into dist/
    for t in tests/*.mjs; do node $t; done   # headless tests, no framework

The dev server serves the demo pages. Each one isolates a single subsystem on the real city data:
`/demos/{render,buildings,nature,collision,traffic,people,landmarks,world,car}.html`.

## Layout

See `ARCHITECTURE.md` for the module map. Where things live:

- `src/main.js` – `createCore` (renderer, scene, camera, input, daylight, sky, shadows, post, systems loop) and
  `startGame` (world → car → HUD → missions).
  - Frame order: input → daylight → systems (car → traffic player sync → world → missions → HUD) → sky →
    shadows → post.
- `src/render/` – renderer, post chain, sky and haze, daylight, shadows.
  - The game has **two looks, one per load** (`graphics.js` `G.look`, chosen by the level of the «Текстури» group): the *painted*
    one at min and low – procedural surfaces, puffed crowns, a plain tone curve, the picture as it was before 2026-12-23 – and
    the *photographic* one at medium and high – photographs on the ground, walls, windows, leaves and clouds, the film stage, the
    lamps' light and the clouds' shadows, the opening flight. They differ in downloads, geometry and shaders, so there is
    nothing to switch in play: a level changed later scales the look that was loaded, and the panel offers a reload when the
    settings ask for the other one (`G.wanted`, `G.stale`; the pill of `ui/perfhint.js` says so too, and it is true: low
    loaded as such is a third faster than low reached from high, with 0.8 GB on the card instead of 2.2). Only `main.js`
    hands the look out: `installWorldLight()` and `film` in `createCore`, `look` to `buildCherkasy`, the flight. No other module
    asks which look or level it is in: each takes an ingredient (`T.photo.leaves`, `film`, `lampLight`, `fine`) and has a
    stand-in for a missing one, and in the painted look compiles the shaders it had. So keep it that way: nothing new may
    cost the painted look anything, and what you add must look right in both (`?nolook` loads the painted one at any level).
    `cd.look` is a note for the inline script of `index.html`: whether the next loading screen shows the still.
    `tests/look.test.mjs`, `tests/graphics.test.mjs`.
  - The post chain is N8AO (half size) → bloom + the film stage (PBR Neutral tone mapping in the painted look) → SMAA.
  - `film.js` – what turns the scene's light into the picture, in place of a plain tone curve (`?nofilm` brings that back):
    a GPU meter that eases the exposure, local exposure (a street's shade stays readable, the sky does not burn), white
    balance from the daylight, a soft curve, a light grade, vignette and grain. Every number is in `film.look`, live.
    `post.resetHistory()` makes it settle at once: call it on a camera cut.
  - `worldlight.js` – two lights for every lit material, patched into three's own shader chunks by `installWorldLight()` (before
    any material compiles; the painted look never calls it): the clouds' drifting shadows, and the lamps' light – street lamps
    and headlights splatted into a map seen from above that a material reads once, whatever their number. By day it costs a
    compare; no lamps' light at low and min (`DETAIL.lamps`); `?nolamps` turns it off.
  - `sky.js` – the clouds are a photographic panorama lit by the sky's own sun (`setClouds`), the painted ones without it.
  - `daylight.js` exports `nightFactor()` and `nightK`; `setClouds(v)` sets the least overcast every preset gets (the winter
    holidays).
  - `adaptive.js` – adaptive resolution: when the real frame interval stays over 1/48 s and the CPU is not the limit, it
    lowers the render pixel ratio in ~0.2 steps (1.6 → 1.4 → 1.2 → 1.0 …) down to `post.minDpr` – the level's own floor (`RES` in
    `post.js`: 0.85 at high, 0.7 medium, 0.5 low, 0.4 min), at most 0.7 on a window over 1300 CSS px high and 0.5 over 1900 –
    and gives it back once there is room; reset when the player picks a level, kept when the game steps one down itself,
    never saved. A pause is an interval that stands out from those before it, so a machine at 3 fps counts as slow; a page
    drawn once a second to the hundredth (nobody sees it) does not (`isPause`).
    `?noadapt` turns it off.
  - `gpuinfo.js` – what the game runs on (`renderer.userData.caps.device`, `ctx.device`): the graphics card's short name,
    whether the browser draws in software, the screen, cores. `perfsample.js` – the real frame rate after 60 s and 300 s of
    play. Both go to analytics (`game_ready`, `perf`), so slow machines can be told by their hardware; `tests/perfsample.test.mjs`.
  - `warmup.js` – the shader programs of the first frame. A first visit has no shader cache: a program costs ~100 ms, half
    to compile and half at its first draw. The first frame needed ~200 of them and stood still for 10–20 s on a fast
    laptop; now it is ~90 and they are ready behind the loading screen. `unifyMaterials` gives the hand-built sites'
    plain materials one set of features (a blank texture, a blank glow map and white vertex colours where they have
    none: the same picture), so they share a few programs; `warmupShaders` (`renderer.js`) compiles for a render target,
    as the post chain draws into one (a program for the screen is another program); `warmupDraws` draws one thing per
    program a few a frame, so the loading screen moves; then one whole frame is drawn before it opens. So: a value that
    differs per material goes into a uniform, never into a define or `customProgramCacheKey` (`decalBias`'s level and
    `floodlit`'s lamps are done so), and a patch that works with any set of textures says `userData.unify = true`.
    `isBlank(texture)` tells the blank one for code that reads a material's textures. `tests/warmup.test.mjs`.
  - Shadows use three's `SunLight` with 2 cascades.
  - Graphics levels: `graphics.js` holds the settings – four levels `min` / `low` / `medium` / `high` and eight groups a player can
    set apart from the level (`GROUPS`: view, resolution, detail, plants, shadows, life, effects, textures); all live but
    the textures: they choose the look, from the next load on (the hand-built sites' own painted textures are half size at
    min / low; on ≤ 4 GB machines too, with the 512 px ground, unless the player set the group). `ui/graphicspanel.js` is the
    «Графіка» panel (G or its chip): the levels, a row per group, the frame rate, what holds the game back and a button that
    copies one line about the machine for a player's feedback; F9 cycles the levels. The player's own choice is saved
    (`cd.quality`, the groups in `cd.graphics`) and always wins. Without one the game picks (`ctx.qualityBy` 'auto'): a first
    start gets a guess from the graphics card's name (`gpuinfo.js suggestQuality`: software → min, small integrated chips →
    low, better ones and older gaming cards → medium, two cores or 4 GB one step off), and while the game stays slow
    `ui/perfhint.js` steps the level down by itself, never up; that pick is kept as `cd.quality.auto` for 30 days.
    A module keeps one table by level and knows nothing of groups: `main.js applyGraphics` and `city.js setQuality(q, of)` hand
    each its group's level. The tables: `post.js` (`QUALITY`: AO, AA, glow's mip levels; `RES`: render scale, max and min pixel
    ratio), `shadows.js` (map size, reach, rate), `sky.js` (cloud octaves, env size, `REACH`), `street.js` / `fences.js` /
    `holidays.js`, and `DETAIL` in `city.js` for what the city draws: tree LOD bands and tree-shadow reach
    (`trees.setDetail`), roof-detail and building-shadow reach (`buildings.js setDetail`), the hand-built sites' cull
    (`world/farcull.js`: small far meshes and fine far detail leave the picture, long meshes are drawn in 256 m cells, a site with
    nothing drawn leaves the scene graph), the hand-built buildings' far stand-ins (`world/cherkasy/proxies.js`: beyond 140 / 220 /
    450 m at min / low / medium a site holding a `places.js` building is hidden and drawn as plain city-generator boxes on its
    footprints, at the model's height and wall colour, merged per 512 m cell; landmarks with a telling silhouette are kept), the
    ground (`ground.js setDetail({ near })`: below high every unit is its far sheet and only the full tiles' 128 m pieces round
    the camera lie on top; the sheet stands a hair behind its place there, or the two would fight for the same pixels), people, traffic and signal draw reach (`setDrawDistance`; the simulation, mission actors and the
    traffic's on-screen logic stay the same), the river mirror (off at min / low, 8 Hz at a smaller size at medium) and the facade
    window detail (`facadeMat.setDetail`). 'high' is the full picture, every module's default. Trees and buildings keep their
    colliders at every level. `tests/graphics.test.mjs`, `tests/weakpc.test.mjs`.
  - The view distance (`sky.js REACH`: 900 / 1700 / 4200 m at min / low / medium, none at high; more with height): the haze closes
    the view and `camera.far` ends there, so what is beyond is not drawn at all. The reach rides in the fog's `near` with the
    haze's start (`Haze.reach`, `Haze.start`: the only fog numbers three hands to every shader); a `ShaderMaterial` with the three
    fog chunks gets it for free.
  - Memory: the page lets go of what the card has. `world/release.js` takes the hand-built sites' painted canvases and vertex
    arrays (and packs their normals into 4 bytes, colours into 4 x 16 bits), `kit/batch.js`, the facades and the fences drop theirs,
    `kit/mesh.js dropBuilt()` empties every builder after each site: 4 GB → 2.2 GB for page and card together. What the load is done
    with goes at once, not when the collector gets to it (`kit/mem.js`: `free`, `resized`): the page alone peaks at 1.8 GB instead of
    2.6 (1.9 at high). So a site must
    not read or write its geometry after the load: mark what you animate `DynamicDrawUsage`, a texture you paint again
    `tex.userData.live = true`, a whole object `userData.live`; a root that moves `userData.moves = true` (farcull keeps it in the graph).
    A lost WebGL context therefore cannot be restored: `ui/contextlost.js` reloads the page (the car comes back to its spot; the
    game's own level goes one step down), and a second loss within 3 minutes, or a reload it could not note down, shows a card
    instead of looping.
  - `stillmatrix.js` – three recomposes every object's matrix each frame; here an object whose position, rotation and scale have
    not changed keeps it (`Object3D.updateMatrix` patched on import; `tests/stillmatrix.test.mjs` plays the same scene both ways).
  - Weak machines, what to watch: draw calls first (25–40 µs each on a slow processor), then the number of objects in the graph,
    triangles, pixels. Colours of 3 and of 4 components, or a see-through `DoubleSide` material without `forceSinglePass`, on
    one material are two programs that switch every frame. n8ao looks for glass and draws everything see-through twice more
    unless `autoDetectTransparency` is off.
- `src/kit/` – mesh building blocks:
  - `mesh.js` – `MeshBuilder`/`MB`, `M4`, `hexLin`;
  - `logo.js` – brand SVGs from `public/assets/brand/` as recoloured textures (the Everlabs plate on the car, roof signs), or in their own colours (`color: null`, the Торс disc, the URBAN letters); a new logo adds its aspect to `ASPECT`;
  - `batch.js` – spatial tiles;
  - `mem.js` – memory given back at once: `free(array)` for one nobody reads any more, `resized(array, n)` for a store that
    grows or is cut to size (the old array is empty then). For the load's own big arrays, not for a site's;
  - `fastbounds.js` – bounding boxes and spheres in a plain loop, bit for bit what three gives; importing it puts it in the place of
    three's own (`tests/fastbounds.test.mjs`);
  - `instances.js` – LOD pools;
  - `textures.js` – procedural textures;
  - `photo.js` – the photographic textures: strips in `public/assets/look/` (leaves, ground, walls, window panes, clouds),
    decoded in workers beside the map and turned into array textures. Everything they feed has a procedural stand-in, so a strip
    that fails leaves its part painted. ~4 MB to fetch at high, ~2 MB at medium (the 512 px ground), nothing in the painted
    look. The pixels leave the page once the card has them, so read them before the first frame, as `dressWalls` does. The
    pictures are generated, no stock and nothing to credit: `tools/look/prompts.md` says how each was asked for,
    `node tools/look/pack.mjs` packs the originals (`tools/look/raw/`, gitignored) into the strips.
- `src/world/` – general world systems:
  - `facade.js` and `materials.js` – the facade shader, lit windows and the `DP` part ids;
  - `buildings.js` – OSM building extrusion; townhouse rows (OSM `terrace`, or `row` from the map build: untagged outlines
    in a cottage quarter, which also gets no borrowed nine storeys – issue #45, вул. Руставі) are gabled two-storey rows
    that the facade kit gives doors, canopies and party-wall ribs (`tests/townhouses.test.mjs`); a unit is two of
    the facade shader's window bays and its door stands in the pier between them (`dressRow`, `piers`), never across a
    window;
    - Building types and entrances (`docs/cherkasy-facades.md` is the reference; `tests/facadeplus.test.mjs`): with
      `plus` (only the city pass sets it, `cherkasy/buildings.js`; `?nofacadeplus` turns it off) `typify` gives an
      apartment, public or industrial building a type and plans its entrances (`A.entr`: one per section on the yard
      side, toward the street on public ones). The type rides in the facade vertex's spare byte (`PLUS` in
      `facade.js`) and the shader draws it only where window detail shows: panel joints, brick lintel courses and
      aprons, a pre-war block's rustication, string course and cornice, a mix of old brown and new white frames,
      downpipes. The stair column over an entrance is its own one-bay quad (`STYLE.STAIR`). Walls without the byte
      (the hand-built sites, `proxies.js`) come out byte for byte as before. `facadekit.js` builds the doors: portals
      with canopies, porches, glazed lobbies, public stairs under a slab on piers, industrial gates, lamps, plates,
      benches. That small geometry goes to the tile's `near` builder, merged behind the detail of its 512 m group
      and drawn through the draw range only within 220 m (less on the lower levels), so it adds no mesh.
    - Where the entrances are (`cherkasy/doorways.js`, `tests/doorways.test.mjs`): the kit hands out every entrance
      it builds – apartment entrances, public doors, industrial gates, row and house doors that face a street, one
      per main-street shop unit (its porch, else the middle of its glazing) – as
      six numbers (`doors`: x, z on the wall line, the outward normal, the door's half width, the reach of its
      approach: 4 m, more for a deep porch, 8 m for a gate), `generate` returns them, the city pass packs them through
      the workers and the single-thread path alike (`B.doors`, ~27 thousand), and `doorIndex` answers "is this spot
      in a door's approach" (the door's width plus 0.5 m each side). Nothing generated stands there: `street.js`
      steps a prop along its street or drops it, `greenery.js treeSpots` plants no tree (an OSM-mapped one steps to
      the approach's side), the shrub layer drops its bushes (`drop`, below). The hand-built sites' plantings and
      props are theirs. `?nodoorclear` turns the three off; `world.cherkasy.doorCensus()` counts what stands in an
      approach. A main-street shop porch (the old kit, `dressApt`) follows the entrances' carriageway rule too
      (`roadAt`): a porch that would reach a carriageway becomes a 0.55 m doorstep, or nothing where even that would.
    - Archways: a building with `arch` in the map (a road runs through it, `tools/cherkasy/fit_roads.mjs`) has its walls
      open there up to the second floor's line, with two sides, a ceiling and no solid in the passage. `A.open` lists the
      openings, so the kit keeps doors, shop units, gates and balconies out of them (`tests/roadclear.test.mjs`).
  - `trees.js` – procedural trees with LODs and breakable items;
    - The species (`nature/treegeo.js RECIPES`): crowns are photographed twig sprays (`kit/photo.js` leaves) standing like
      shingles all over a few puffs on the limbs, cut out by their alpha and lit through from behind; without the pictures
      (the painted look) smooth lobed puffs. A leafy pool draws its depth first (`depthFirst` in `trees.js`), so only the front layer of leaves is
      shaded. `foliage(material)` lays the same leaves on a plain mesh (the Rose Valley's mounds). A near and a mid mesh from one
      layout; linden, chestnut and Scots pine come in two shapes, plus maple, oak, elm, birch, fruit, a young street tree
      (`sapling`), the Lombardy poplar, the weeping willow (hanging ribbons), spruce and the hedge block. The shader gives
      every tree its own shape from the shared mesh (a squash, a twist, a crown sweep, a stretch, keyed by the tree's
      phase and weighted so the trunk foot stays on its collider), flecks leaves and bark from the local position and
      paints a limewashed trunk foot where a spot says `wash`; the shadow pass draws the same shapes (a depth material
      with the same warp). One mid pool per variant serves the camera and the shadow pass (rows ordered casters /
      shadow-only / the rest).
    - The shrub layer (`nature/shrubs.js`, fed by `cherkasy/shrubbery.js`): ~109 thousand bushes, lilacs, flowering
      shrubs, thujas and junipers as one instanced bush in two pools (a detailed one near that casts shadows, a plain
      one to the layer's reach), tapered and flecked per instance. Scenery only: no items, no colliders, nothing to
      break, nothing the people know of. Its own short draw distances per graphics level (`DETAIL.trees.shrubNear` /
      `shrubOut` / `shrubShadow` in `city.js`, through `trees.setDetail`): 160 / 105 / 62 m. The city lays the shrubs
      out after the load (`shrubSteps`, then `trees.shrubJob`: generators run in slices of 5–12 ms a frame, ~0.3 s of
      work), so they are in a second or two after the start, and the layer fades them in over 1.4 s (`fadeIn`, the
      `uGrow` uniform: the LOD fade's own dither, a shadow that grows with it) instead of popping. The layout does not
      ask the sites' `clear` functions (they were most of its time): a bush on a site's ground or in a door's approach
      keeps its place in the layout and is dropped by the layer, per 32 m cell, when the cell first comes into reach
      (`createShrubLayer({ drop })`).
      Where they grow (`shrubbery.js`): by the walls and in the gardens of private houses (behind the lot's street
      fence: 3.5 m off a carriageway, 5.3 m off a main street), front gardens of the blocks of flats, thuja rows along
      public buildings, belts inside park edges, groups on lawns, OSM scrub / flowerbeds / allotments, clipped lines on
      some main-street verges. Not along a wall with a public face: a footprint's `fronts` (`buildings.js`: the edges
      with a storefront ground floor, a public building's entrance wall) get no front garden and no formal row. A bush's mesh foot reaches below its origin and it is set into the lowest ground under
      it, so none floats on a slope; the flower flecks dim with `daylight.state.night`.
      The shrubs keep off the other layers (`obstacleIndex` in `shrubbery.js`): one that would touch a fence
      (`map_fences.json`: the fence worker's first reply carries the parsed lines, `fenceJob.lines`) or a street prop
      (`street.props()`) is pushed off it by up to 3 m, one in a gate's mouth is left out; the job starts as soon as
      both have landed (6 s at most, then it uses what is there). The hedges are hedge blocks of the tree system on the fences' own `hedge` pieces, cut where a block would
      touch another fence, a gate's mouth or a street prop (`hedges_data.js`, made by
      `node tools/cherkasy/build_hedges.mjs` from `map_fences.json` and `map_street.json`: run it again after
      `build_fences.mjs` or `build_street.mjs`).
    - Planting (`cherkasy/greenery.js`): a street is an alley of one species picked by its name (бульвар Шевченка is
      the chestnut alley), limewashed on some streets and in private yards, a young tree here and there; the pine woods
      are Scots pines in two shapes; weeping willows along the Dnipro shore and round the ponds.
    - `?notreeplus` builds the trees as before this upgrade (`nature/treegeo_legacy.js`, the old shader and planting,
      no shrubs) for A/B checks; `tests/greenery.test.mjs`, `tests/nature.test.mjs`.
  - `farcull.js` – the draw-distance cull of the hand-built sites on the lower graphics levels; `release.js` – the sites' canvases
    and vertex arrays leave the page once the card has them (both under Graphics levels / Memory above);
  - `drawdist.js` – draw distances per class for small repeated detail cut into chunks (kerb faces, road paint, sleepers,
    rails, the shore's wet bands and foam): a chunk beyond its class's distance is not drawn. The ground owns the
    registry (`ground.drawDist`); the distances come from `DETAIL.ground` in `city.js`;
  - `water.js`;
  - `snowfall.js` – light snow round the camera, one GPU-animated mesh fixed to the world (only in the winter holidays);
  - `collision.js` – boxes, cylinders and prisms in a grid, with `walkSlope`; `cut(id, parts)` swaps a solid for what is
    left of it while the game runs (a broken fence), without rebuilding the grid.
- `src/world/cherkasy/` – the city itself:
  - `city.js` – `buildCherkasy`, which returns the world; its API is documented in the file header;
  - `ground.js` – terrain, roads, markings, kerbs and shore, built in workers;
    - Level of detail (`groundfar.js`; `tests/groundlod.test.mjs`): the city is 1 km units on the height field's own
      frame. Near the camera a unit draws in full (four 512 m tiles, 20–170 thousand triangles); beyond the level's
      `far` distance (`DETAIL.ground` in `city.js`: 2200 / 1100 / 500 m at high / medium / low, live through
      `world.setQuality`, and for the photo mode's camera through `world.view`) it draws as one far sheet: a few
      thousand triangles that never rise above the terrain, coloured by the same shader from a 1 m map of surface ids
      (one layer per unit in two array textures, one material for every sheet). Only a unit wholly within 900 m of
      the region gets one: farther out the tiles are draped in 64 m cells and a sheet would not match them. A fourth
      worker builds the sheets after the ground is in (~0.7 s, not waited for; until then every unit is full). Kerb faces and road paint are
      512 m chunks with their own draw distances. Only what is drawn hangs in the scene graph: a hidden tile or chunk
      leaves `ground.root.children` (`ground.meshes()` lists all), because three and the post chain walk the graph
      several times a frame. Nothing physical changes: `heightAt`, `terrainHeight`, `onAsphalt`, collision and the
      lanes read the height field and rasters, never a mesh. A site that edits ground meshes (`resurface`,
      `dropPaint`, the railway cutting) does it while it builds; a site's height overlay names its box in
      `hf.overlays` so the far sheets stay under it.
  - `geo.js` – shared 2D helpers;
  - the hand-made landmarks: `landmarks`, `pagorb`, `rosevalley`, `restinn`, `embankment`, `dam`, `yachtclub`,
    `beaches`, `zhuzhoma`, `prystan`, `restaurants`, `yalynka`, `facadekit`, `khimikiv`, `druzhba` (Palace of Culture
    and its square; its fountain is `druzhbafountain`: the 2012 pointed-arch granite bowl on the OSM outline with the
    raised shield pool, the jets animated on the wall clock in a wave program, coloured lights at night, colliders for
    the rim, the pools and the shield wall; `tests/druzhba.test.mjs`);
  - `zamkova.js` – Zamkova hora: the hilltop lift (`shapeZamkova`, the terrain hook in `city.js`), platform, wall, monuments;
  - `zamkovapark.js` – the planned park at the foot of Zamkova hora, between the hill, Князя Ольгерда and Замковий узвіз
    (a project, not built yet): the round fountain with animated jets on its levelled plaza (`shapeZamkovaPark`, the only
    terrain change), light paths, lawns, rose beds, hedges, trees (`spots` / `clear`), benches, lamps, the playground,
    wooden pavilions and pergolas on the east, kiosks round a small plaza on the west, a bus shelter, and zig-zag stairs
    up the slope to the platform of `zamkova.js` (it reuses `PLATEAU` / `VIEW` from there). The park's ground is its own
    draped mesh painted from the plan (the ground workers read `map.json` themselves). It also restores two old houses in
    place of their OSM ids (`ZAMKPARK_SKIP`): the Kupershtein «Будинок з грифонами» (Замковий узвіз 1, 1890s, as it
    stood before the 2024 rebuild: two storeys, whitewashed, hipped roof) and the small stone house with the arched gate
    (Замковий узвіз 7). On the maps the park is a sight (`zamkpark`), the house an `improved` object (`kupershtein`).
  - more hand-built sights: `market` (the round covered market), `bilyidim` (Budynok rad), `kobzar`, `museum` (local
    history), `philharmonic` (with the «Висока нота» violinist), `wedding` (Palace of weddings), `bohdan` (the
    Khmelnytsky monument; it shares its bronze helpers with the others), `boyan` (the Boyan monument on площа 700-річчя Черкас: the seated
    singer, the three spears, the granite pool with jets), `su7` (the Су-7БКЛ memorial at the park 30-річчя Перемоги entrance by the Смілянська roundabout: the jet climbing
    on its slanted pylon over the white wedge and the red granite plinth, in the 2020 blue-and-yellow stripes), `lotus` (White Lotus temple on its slope), `lovebridge` (Bridge of Lovers over a carved
    ravine), `andriy` (the church of St Andrew the First-Called by the Mytnytsia roundabout, with its gate belfry,
    brick fence and thujas), `station` (railway station, platforms, footbridge, parked trains) and `station_rails` (the whole `rails`
    layer: track, level crossings – none where the road or the line is on an OSM bridge –, catenary on the electrified lines).
    `overpass` (issues #21 / #22) is road infrastructure, not a sight: the Дахнівська overpass over Сумгаїтська and the
    line to the dam by the Sosnivka park. `shapeOverpass` cuts the lower road and the track into a cutting along their own
    grades (the DEM sees one flat hilltop), the deck spans every height-lattice cell the cut touched, with piers, blue
    railings and lamps, plus the pipeline footbridge beside it and guard rails in the cutting; the ground's Дахнівська strip
    under the deck turns to lawn. Its `deckAt(x, z)` reaches the lane network (`buildCherkasyTraffic({ deckAt })`), so
    the bridge lanes ride the deck. `khimbridge` (issue #24) raises просп. Хіміків on its 1983 viaduct («Горбатий міст»,
    OSM 72051299) over the station tracks: an ~8.4 m crest, closed ramps between retaining walls at each end, an open
    deck on paired round columns where it clears the tracks and the side streets, lamps and railings; its `deckAt` feeds the
    lanes too. `railbridge` (issue #24) lays the line east of the centre on an embankment (a mesh in the ground material,
    no terrain change) with short beam bridges over Смілянська, Байди Вишневецького, Грушевського and Сумгаїтська;
    `railLevelFn` gives `station_rails` the bed height there (`buildStation({ railLevel })`). `bridgekit` holds the
    helpers the three bridge modules share (frames along an axis, planar prisms, resurfacing, paint drop, deck meshes).
    `odeskabridge` (issue #38) is the Lunacharka interchange: Н-16 on a beam bridge over Одеська, the dam railway (in
    its `railcut` trench) and Сумгаїтська, the four loop ramps down to the streets. `shapeOdeskaBridge` (after
    `shapeRailCut`) lowers the valley floor along the line by 3 m under it and raises short embankments at the deck
    ends, so the streets get ~5 m under the girders; its `deckAt` feeds the lanes (`tests/odeskabridge.test.mjs`).
    `gerb` is the coat-of-arms stele (Стела з гербом України, 2017) on the Велике коло, площа Перемоги.
    `drama` is the drama theatre (бульвар Шевченка 234, as rebuilt in 2021: seven glazed bays between white pilasters, the
    red granite canopy and terrace, the name on the attic, the hipped roof, the service block, the fly tower and the back
    annex; lit foyer and facade lamps at night) with the square in front – paving, beds, lamps, benches – and the 1964
    Shevchenko monument (bronze figure on a granite shaft with the kobzar and Kateryna groups, place `shevchenko`);
    `levelDrama` levels the lot, `tests/drama.test.mjs` also guards against coplanar faces (the old model's roof z-fought). Several shape the terrain with a guarded
    `shape*` / `level*` hook next to `shapeZamkova`. A site builder that reads `ground` must be listed in `GROUND_SITES`
    in `city.js`; the others build while the ground workers run.
  - hand-built ordinary buildings (not sights, not in `places.js`): `simeinyi` (ЖК «Сімейний Lux», Героїв Дніпра 4),
    `fitness34` (fitness club «3-4», Надпільна 252), `torhivli` (Будинок торгівлі with the corner pavilion), `chnu` (ЧНУ
    main building), `chdtu` (ЧДТУ campus: корпуси 1–4 and the canteen), `bankinst` (the banking institute, Чорновола 164). `khrcity`
    (ТРЦ «Хрещатик-Сіті», Дашковича 19: the horseshoe round its courtyard, the arch, the towers and the atrium pavilions)
    is built the same way and marked on the maps as an `improved` object. So are its two neighbours at the Khreshchatyk
    crossing, `improved` under their own names: `blakytnyi` (Блакитний палац, the former hotel «Слов’янський», Дашковича 20:
    the ochre two-storey hotel with lancet windows, pinnacles, the chamfered corner with its balcony, gable, turrets and slate
    spire, round a courtyard, plus the plain five-storey office wing of the same OSM relation) and `nbu` (the National Bank's
    Cherkasy office, Дашковича 21: a cheap rebuild with the four-column portico and pediment, arched windows, hipped roofs).
    `civic.js` also holds the arch, face-polygon and hipped-roof helpers they share.
    Twenty more well-known buildings are built the same way, each marked as an `improved` object: `miskrada` (city
    council), `poshtamt` (head post office), `oblbiblioteka` (regional library), `medakademia` (medical academy),
    `podatkova` (tax office, Хрещатик 235), `school17`, `kinoukraina` (Ukraina cinema), `chnu3` (ЧНУ building 3),
    `epicentr`, `grandmarket`, `dytlikarnya` (regional children's hospital), `budivelnyk` and `spartak` (sports palaces),
    `lyubava`, `pioner`, `slavutych`, `dniproplaza` and `depot` (malls), `hoteldnipro` and `politekhkoledzh` (the
    polytechnic college in the old wine warehouse). Two supermarkets from issue #12 are built the same way and marked `improved`:
    `delikat` («Делікат», Благовісна 300) and `atb` (АТБ, бульвар Шевченка 239), and so is
    `mcdonalds` (McDonald's, Смілянська 31: the McDrive lane, the terrace and the pylon). A player's idea (issue #20) added two
    more, both `improved`: `catcafe` (the nine-storey block at Байди Вишневецького 19 with its shop annex and CatCafe's front)
    and `praska` (the ten-storey «будинок-праска» at Остафія Дашковича 4: red-banded balconies, Gothic gables, a round nose). Issue #27 added two more on бульвар Шевченка, both `improved`: `delikat399` (the «Делікат» at 399/2:
    a one-storey ribbed-sheet box with a taupe band and a glazed entrance block; it reuses `signTex` from `delikat.js`) and
    `glassrotunda` (the bar next to it, drawn without its name or any lettering: a cassette-clad cube with a glass drum, a
    canopy ring, a terrace and a curved steel screen).
    Issue #25 added two more, both `improved`: `ekvator` (ТЦ «Екватор», просп. Хіміків 74: the 470 m grey hall with the orange
    entrance block and its sign frame, and its parking lot on Лейтенанта Мукана made a drift lot – `levelEkvator` levels the lot
    to its own median and the hall to the lot (`hf.pad(ring, margin, level)`), and the lot is one flat asphalt slab 0.22 m over
    it with a matching collision prism, ramps on its open edges, painted stalls, light poles only round the edges;
    `tests/ekvator.test.mjs`) and `sportlife` (the Sport Life club at Митниця, Козацька 2: silver panels, the blue-and-red
    portal with its sign, the glazed hall).
    Issue #26 added
    `avrora` (the «Аврора» multimarket in the old wholesale-market hall at Смілянська 144/2: the yellow portal with the shop's own sign,
    the old wing's docks, the yard, the car park with bays the traffic sim parks in), `improved`; the map region's x0 moved out to reach it.
    `onix` (ЖК Onix, вул. Сковороди / Теліги in Sosnivka, from the developer's renders and site plan on lun.ua: two U-shaped
    nine-storey blocks of ten sections, laid out in `onix_data.js` (shared with `places.js`, whose `rings` give an `improved`
    object footprints OSM lacks); `levelOnix` cuts a level terrace under each block; the lot is cleared of the pine wood and
    draped with pavements, lawns, car parks; `tests/onix.test.mjs`). They share five small wall kits: `civic.js`, `blockkit.js`,
    `bldkit.js`, `shellkit.js` and `slabkit.js` (walls per footprint edge, windows with reveals, collision, mesh wrap-up).
    `sviatotroitskyi` (ЖК «Святотроїцький», бульвар Шевченка 202, still being built: the 26-storey tower as the lun.ua renders show it –
    an L of two sections over a black glass podium, the round bronze curtain-glass corner, white render, a dark top and a wavy crown frame) is `improved` too.
    `hd34` is a new build OSM lacks, `improved` too: the nine-storey block at Героїв Дніпра 34 (four sections, built as
    rendered on lun.ua), laid out in its own plan frame from the pin `HD34_LL`; places.js keeps its outline as `HD34_RING`.
    `hrafskyi` (ЖК «Графський», Байди Вишневецького 68 / Добровольчих Батальйонів 201–203: ten 15- and 17-storey brick
    sections round one yard and the corner shop podium; a window or loggia stack is one pane whose texture holds eight
    storeys with their own lit pattern; `tests/hrafskyi.test.mjs`), `improved`.
    `perlyna` (ЖК «Перлина Дніпра», Героїв Дніпра 77, under construction, `improved`): a 17-storey L of two sections built
    as rendered, on its own outline (`PERLYNA_RING` in `places.js`; not in OSM yet), its lot levelled by `levelPerlyna`; the
    upper storeys carry a tiling facade texture with lit-window and glass twins.
    `premierbay` (ЖК Premier Bay at Героїв Дніпра / Козацька, still being built, as the developer's renders show it: four
    ten-storey bars round a yard, white over a brick podium with brick towers and glass balconies; its walls are
    facade-shader quads; `levelPremierBay` levels the lot to the driveways round it and the open corners let a car drive
    into the yard) is `improved` too.
    `pasterivskyi` (ЖК «Пастерівський», Маламужа 31 at Пастерівська, in project, built after the lun.ua and developer renders, no
    signage): eight 10-storey sections as the four OSM bars, white render with violet standing-seam end towers and glowing branch
    screens, shopfronts / garages on a graphite ground floor, end-wall balconies; the garage block on Пастерівська, the glass
    pavilion, the playground, the sports court and the car parks (`parked`), `improved`.
    `voldim` (ЖК VOLDIM, Володимира Великого 41/3, under construction, built as rendered: the 16-storey yellow-and-green
    point tower with its glazed loggia stacks on the fenced, planted lot) is `improved` too.
    `ridnyidim` (ЖК «Рідний Дім», Надпільна 222 / Байди Вишневецького 101–103, `improved`): the five ten-storey OSM slabs as
    the lun.ua renders show them – colour zones down the long fronts with orange, green or teal accents, framed loggia
    stacks, shops on the west ground floors, balconies on the gables – and two playgrounds with pergolas in each yard on a
    draped paving / lawn / rubber floor; `tests/ridnyidim.test.mjs`.
    `shev22` (the new eight-storey block at бульвар Шевченка 22 / Степана Бандери 35, not in OSM yet, `improved`, as the
    lun.ua / developer renders show it): charcoal brick with cream pylons framing two-window glazing stacks, a brick corner
    tower ringed by cream bands, shops between dark marble piers under a deep fascia, a paved forecourt and fenced yard;
    `SHEV22_BOX` (places.js keeps `SHEV22_RING`); `tests/shev22.test.mjs`.
    `olimp` (ЖК «Олімп», Сумгаїтська 15/5, the four OSM parts of relation 21402178: an L of sections on the Квіткова
    corner, cream panels with AC baskets and white-framed loggia stacks over a dark stone shop storey, the glazed bow on
    the chamfer, the drive-through under section 2) is `improved` too.
    `harmony` (house 1 of the club complex Harmony, просп. Перемоги 69, the only finished one: four storeys on the OSM outline,
    the avenue front bay by bay from the developer's photos – graphite-framed window bays, recessed white bays with timber
    strips, white pilasters under dark caps, a graphite shop storey –, white ends, the yard side still bare brick; its lot
    levelled by `levelHarmony`; `tests/harmony.test.mjs`) is `improved` too.
    `olimpmodern` (ЖК «Олімп Модерн», Квіткова 10, on the OSM construction lot; house 1 is OSM way 1526504590, the rest
    as rendered on lun.ua): a closed quarter of 9–10-storey sections round a yard, laid out as rectangles in its lot frame
    (`OLIMPM_SECTIONS`), each facade from a module string read off the renders; the yard is draped lawn and paving with
    the fountain, playground and court. places.js keeps the section outlines as `OLIMPM_RINGS` (a place's `ring` may be a
    list of rings); `tests/olimpmodern.test.mjs`. `improved`.
    `hoholia204` (the new 14-storey slab of «Надія» at вул. Гоголя 204, in the yard behind the street, built section by section
    from the lun.ua renders: teal-and-glass loggia bays, white-framed grey render panels, pilasters, the stair core's dark
    balcony stack on the yard side, glazed cantilevers over the dark south-west end and the car park's ramp house; one tile
    atlas, ~5k vertices; `tests/hoholia204.test.mjs`), `improved`.
    `pryportova` (the new block at Припортова 22/1, under construction, built as the lun.ua renders show it: three 17-storey
    sections set corner to corner, white below a chocolate / taupe top, wood-banded loggia stacks, round wood balconies, white fins;
    the dark-glass shop podium, the paved yard with the castle playground) is `improved` too.
    `ekohouse` (КМ «Екохаус», Сагайдачного at Симиренківська, after the lun.ua photos and renders, no signage): 33 two-storey
    townhouses in four sawtooth rows of gabled bays (a narrow and a wide type) round two paved courts, white frames, larch,
    balconies, gardens with screens and pergolas, the fenced lot levelled by `levelEkohouse`, a car park (`parked`), `improved`.
    `narbutivska10` (the new block at Нарбутівська 10, still being built, as the lun.ua renders show it; not in OSM, its
    outline `NARB10_RING` placed from the site plan and replacing the old houses on the lot: four storeys of red brick
    and a dark standing-seam mansard, glazed bays with white slab bands, a steep gable roof with brick gables and
    chimneys, canopies, the street fence) is `improved` too.
    `parkovyi` (ЖК «Парковий квартал», Івана Кожедуба 59 at Вергая, `improved`): the seven ten-storey OSM sections (буд 1–5 in
    service, the NE and SE wings planned) as the lun.ua renders show them – white / chocolate storey bands and turquoise runs
    from a paint atlas (one quad per zone strip), window and loggia stacks, glazed bay loggias on the Кожедуба front, banded
    blind gables – and the yard (driveway, round playground plaza, paths, pitch) on one draped texture; `tests/parkovyi.test.mjs`.
    `shev184` (the new nine-storey block of developer «Надія» at бульвар Шевченка 184–186, not in OSM yet: placed from
    the lun.ua site plan over the old lot houses, built section by section from the renders – the rounded glazed corner
    tower between timber strips and mint pilasters with green LED lines, the white balcony bay and the arched pediments
    with an oculus, grey render with timber spandrels, a dark shop storey under a fascia, a two-storey drive-through to
    the yard; places.js keeps its outline as `SHEV184_RING`; `tests/shev184.test.mjs`) is `improved` too.
    `comfortpark` (ЖК «Комфорт Парк», Чорновола 243/1, OSM way 411921795, `improved`): the rebuilt 87 m office slab from
    the lun.ua photos – graphite bays between lime-edged pilasters, ground storey and four of flats, the white shop storey
    up its steps and the green podium with its roof terrace on the street front, a glazed vestibule at the street end;
    its lot on the slope levelled by `levelComfortPark`; `tests/comfortpark.test.mjs`.
    `zhktemp` (ЖК «Темп», вул. Юрія Іллєнка 4: the nine-storey block (OSM 117808102) and its one-storey shop annex (996032042),
    face by face from the lun.ua photos and renders – cream render over a brown plinth under a brown band, the street side's
    loggia stacks, French and wide windows with the brown upper middle, the yard's proud end piers and stair head, the ends'
    balcony stack –, the paved forecourt and the bar fence round the lot with the yard gate; ~6.6k vertices;
    `tests/zhktemp.test.mjs`), `improved`.
    `smilianska` (the two 17-storey towers of «Надія» behind вул. Смілянська: 48, 50, 54, finished, over OSM 546773841, and 52,
    built as rendered over the misplaced marker 1124412970; one mirrored design from the lun.ua renders and site photos: a
    chamfered square with loggia bays round a white balcony stack, a wide bay between white strips, brown / ochre / cream
    zoning; the yard with its playground between them; one tile atlas, ~7.4k vertices for both; places.js keeps the 52 tower's
    outline as `SMIL52_RING`; `tests/smilianska.test.mjs`), two `improved` entries.
    `ambrosa35` (the 9-storey block of «Надія» at Сергія Амброса 35 on the Різдвяна corner, on the OSM outline, built face by
    face from the lun.ua renders: a teal shop storey, white render with green / sand spandrels and orange-green «8» frames,
    orange-banded loggia stacks, the bowed glazed corner bay under a green crown, the sand stair core recessed in the yard
    front, the blank north-west end with its orange triangle; `tests/ambrosa35.test.mjs`) is `improved` too.
    `nadpilna249` (the new club house at Надпільна 249, finished 2025, from the lun.ua construction photos and the developer's
    gallery; not in OSM, on the construction lot by the lane, `NADP249_RING` in places.js): three charcoal-brick sections
    stepped corner to corner away from the street, joined by pale-brick stair cores, a standing-seam metal top storey,
    hipped roofs, the street section on columns over an open car port the car can drive into, yard doors under steel
    canopies, the yellow gas pipe, the yard fence and gate; `tests/nadpilna249.test.mjs`. `improved`.
    `taraskova5` (the new ten-storey block at вул. Тараскова 5, Перемога, as the lun.ua photos show it built; OSM's 11-Б and
    11-А, `improved`): six sections squared up from the OSM outlines, each on its own floor level down the slope – white
    render, canted ribbon-glazed bays with olive spandrels on the upper floors, graphite panels over the top storeys, gables
    with nested olive / grey Г-stripes, yard entrances under dark canopies, and a graphite shop podium on a raised terrace
    along Тараскова; `tests/taraskova5.test.mjs`.
    `chnudorms` (issue #35, `improved`): the ЧНУ dormitories №3 and №4 (Хрещатик 64 / 62), twin five-storey blocks of
    light sand-lime brick whose entrances face each other across one yard, from the university's photos – №4's peach
    vestibule under a brown canopy with steps, a ramp and yellow loggia stacks, №3's wide canopy between dark-red walls
    with the yellow gas pipe – and the yard's pavements in detail: the asphalt drive and forecourts, block-paver walks,
    the diagonal path, both Хрещатик pavements, flower beds, benches, bins, thujas and lamps; kerbs are found by
    rasterising the surfaces (0.1 m) and edging paving against lawn or ground; `tests/chnudorms.test.mjs`.
    `smil117` (issue #40, two `improved` entries `smil117` / `smil119`): the twin five-storey 1969 large-panel blocks at
    вул. Смілянська 117 and 119 (OSM had no levels, so they stood nine storeys), from the 2015 Street View on Смілянська:
    grey panels with dark seams (one wall quad per face and section over a painted 8 x 5 panel atlas), a window per panel,
    balcony stacks with the blue-diamond fronts, some glazed; the yard's entrances under canopies are the series' layout,
    a guess. One section per stair, each on its own level, so No.119 steps up its slope; No.119's shop porch with the red
    fascia, No.117's pink-rendered shop strip; `tests/smil117.test.mjs`. The yard behind both (issue #44, from a player's
    balcony photos): nose-in pull-ins of trodden earth off the drive (`parked`), a dense belt of old poplars, elms and
    overgrown shrubs (its own `spots`; `clear` takes the generated trees out of the yard), the open lawn with a trodden
    path to the bins, the light-blue climbing arch and П-frame, washing-line posts, and a patchy fence of grey FBS blocks
    (colliders kept bumper-high) on the OSM landuse edge, moved 5 m in as the photos show it. Beyond it six depot outlines (132613632 / 625 / 636 / 647 / 674 / 685,
    no levels in OSM, so they extruded two to nine storeys) are rebuilt as one-storey brick sheds with grey or dark gabled
    roofs, two partly roofless, as the aerial imagery and the photos show them (`SHEDS`, in `SMIL117_SKIP`).
  - `queststreets.js` – the street cards of «Таємниці Черкас» made visible (`kavkazka`, `gogol`, `gurzhiivska`, `rozkopna`,
    `cherkasy2`; it reads their `ll` from `game/quests/secrets.js`): beside the road at each card's spot (`findSpot`: the
    first place along the street clear of the carriageways and buildings) a post with the old enamel name plate under
    today's (Новочигиринська, Кладовищенська…), Гоголя's arrow «НА ЧИГИРИН», and a story stand; at the end of
    Грушевського the never-built Черкаси-2 bridge as a dashed blueprint and a «0 м» marker. Canvas texts, a faint glow
    at night. On Розкопна ten near-rectangular one-storey OSM houses are rebuilt as 19th-century town houses (high
    plinth, white casings, shutters on the street side, hipped iron roofs; the type, no photos found), one `improved`
    entry `rozkopnahouses`; `tests/queststreets.test.mjs`.
  - `pryrody` (Будинок природи, Верхня Горова 1, OSM relation 12524139, a `sight`): the Society for Nature Protection's
    two-storey modernist ring on Дзеленьгора, where the old castle and the Миколаївський собор stood – a glazed ground floor
    behind square columns on three sides, the blank panelled front box with the green «БУДИНОК ПРИРОДИ» and the tree badge,
    rows of windows elsewhere and a lower storey where the hill falls to the Dnipro; the open hexagonal courtyard (paving
    bands, a stepped planter) and the raised hexagonal hall traced from the aerial view, two antenna masts;
    `tests/pryrody.test.mjs`.
  - `questcentre` (four `improved` entries `belakhov` / `sklovsky` / `horodetsky` / `tobacco`, the cards of the quest
    «Таємниці Черкас» with those ids): Будинок Белахова (Хрещатик 219: shopfronts, the yellow-brick upper floor with the
    diamond frieze, the arched balcony window, two crenellated turrets, the oculus attic, the roof railing), Будинок
    Скловського (Слави 11: the yellow-and-green ground floor with sunrise lunettes, two sand-brick floors with
    balconies), Жіноча гімназія Городецького (Смілянська 33: the chevron plan, two pedimented 45-degree fronts with fluted
    pilasters and the triglyph frieze, end blocks with attics, the Chikovani plaque) and the tobacco works (Благовісна
    170 / Дашковича: four storeys of yellow brick and pink render on rubble granite, the cream hall with the red roof and
    loading canopy, the forecourt fence; how the parts split over the three OSM outlines is a guess); one group per
    building, the ironwork, friezes and lunettes from one alpha-tested atlas; `tests/questcentre.test.mjs`.
  - Quest «Таємниці Черкас» places (each `improved`; `tests/questrosava.test.mjs`): `rosava` (the former hotel «Росава»,
    Верхня Горова 29, the appeal court since 2013: the two-storey podium with brick-red fins, the nine-storey tower with
    its sawtooth balcony sides and the stair block with the emblem panel, and in front the Пам’ятник варенику as it stood
    in 2006–2013 – the ceramic Mamai with his pot and the crescent varenyk, a smooth SG skin; its own place `varenyk`),
    `pronya` (Проня Прокопівна і Голохвастов on вул. Небесної Сотні, the two painted-bronze figures and the kerb fence),
    `maiboroda` (Будинок Майбороди, бульвар Шевченка 287: one tall storey over a rusticated plinth, the arched risalits
    with pediments, the portal and attic, the balustrade, a hip roof), `simonenko` (бульвар Шевченка 345, the П-shaped
    five-storey red-brick block with Василь Симоненко's memorial plaque on its west wall; the rest of the block a guess).
  - Quest places of «Таємниці Черкас» in the south, each `improved`: `rafinad` (the old sugar refinery on Сінна, OSM's one
    outline split into the brick wings, the pale mill block with its roof lantern, the red tower and the banded chimney),
    `brewery` (the brewery's front on Кобзарська: tiled office and brewhouse tower, the gate, the gatehouse, the brick
    block, the fence, and a guessed sculpture with the plant's medals at OSM node 13034435620) and `kobzarska` (school №15
    on the old convent's site, Кобзарська 77, with the swallows mural over its columned porch, and a «вул. Монастирська»
    heritage sign at the card's spot, its own root `monastyrska-sign`). Their walls are bay-atlas quads (`bayatlas.js`:
    one quad per face carries a canvas of bays x storeys, an emissive mask lights some windows; plus gable / hip / flat
    roofs); `tests/questsouth.test.mjs`.
  - Three places of the quest «Таємниці Черкас» (`src/game/quests/secrets.js`): `bull` (the bull sculpture by the meat plant
    at Смілянська / Сковороди, OSM node «Скульптура Бика»: the charcoal bull on its white pedestal that widens upward, a
    pink wall and the plant's white ribbed fence behind it, a guessed gate with a checkpoint; `improved`, outline
    `BULL_RING` in places.js; `tests/bull.test.mjs`), `silk` (Черкаський шовковий комбінат, Чорновола 170: the three-storey
    front block, OSM 132429626, with ribbon windows, the glazed entrance hall and canopy, and the open gate on the yard road –
    the facade is a guess, no street photo; `improved`; `tests/silk.test.mjs`) and `sobornyi` (Соборний парк, a `sight`: the
    entrance rotundas with their wings, the Chornobyl memorial, the «Зруйнованим храмам» chapel with the monk (OSM 969866184),
    the police memorial, the «Жертвам фашизму» stele, the Holodomor cross on its boulder and the church «Чорнобильський Спас»
    (OSM 415330174) on one paved plaza, and instanced lamps and benches along the OSM footways; the generated trees stay;
    `tests/sobornyi.test.mjs`).
  - `school8` (issue #47, `improved`): Черкаська ЗОШ I–III ступенів №8, вул. Смілянська 88/2, on its lot off Оборонна (OSM
    583918763), from the school site's forecourt photo and the aerial: the orange-brick H of OSM 158844435 – the three-storey
    classroom block under a low dark gable roof with its taller flat-topped south-west end and the stair tower with an
    open canopy on posts, the one-storey glazed entrance hall between the bars (dark red piers, two white door bays, the
    red roof edge), the two-storey north-west bar with the gym's high windows (a guess) – and the one-storey block OSM
    158844436; the asphalt forecourt, firs and a chestnut, a worn grass pitch with goals, an asphalt basketball court, a
    jump pit with bars, and the lot's green bar fence with the gate open at the drive; `tests/school8.test.mjs`.
  - `chdbk` (issue #49, `improved`): ЧДБК, the state business college at Чорновола 243, its whole campus from the
    college's photos and the aerial – the red-rendered three-storey wing on Чиковані with grey corner cassettes, a blue
    hipped roof and its portico (four piers, the polycarbonate vault under a white arch, the college's own sign
    «ЧЕРКАСЬКИЙ ДЕРЖАВНИЙ БІЗНЕС-КОЛЕДЖ» with the trident), the blocks behind it with the first-floor bridge the yard
    drive passes under, the five-storey banded-brick dormitory with its blue porch on Чорновола; the grounds: the street
    fence (brick piers with blue caps, grey ornamental iron, open gates), inner and back fences, the paved forecourt,
    bollards, spruces, the OSM football field marked out with goals, the small pitch, the basketball hoops and bars;
    `tests/chdbk.test.mjs`.
  - `school23` (issue #49, `improved`): Черкаський колегіум «Берегиня» (until 1994 school №23, opened 1974), вул. Хоменка
    14/1, the ring of OSM relation 1516158 split into six volumes – the three-storey classroom wings (beige tile, white
    ribbon windows between brown piers, a grey rendered ground floor, the open undercroft entrance under the street front),
    the one-storey glazed link to the forecourt with the porch (pink piers, the greeting banner, red doors), the gym and
    assembly hall block, the two-storey east link; skins start above a neighbour's roof (`cover`). The grounds from the
    aerial and the photos: the lot's fence (OSM 203521511: whitewashed brick plinth with blue chain-link on Лук'янова,
    plain panels elsewhere, open gates at the drive and the footway), the sign wall with the blue plates, the forecourt,
    the 200 m track round a grass infield with goals (OSM's pitch), jump pits, bars, spruces and birches;
    `tests/school23.test.mjs`.
  - `chdbkbakery` (issue #49, two `improved` entries `chdbkbakery` / `chdbkwash`): the bakery-café and the self-service
    car wash behind it at Чорновола 164 / 164-б, across the street from ЧДБК, both new since 2023 (OSM has only the car
    park; outlines `CHDBK_BAKERY_RING` / `CHDBK_WASH_RING` in places.js). No business name anywhere, on the owner's
    rule: a blank fascia, a plain canopy, generic notes. The bakery from its street photos: one glazed storey (seven
    black-framed bays, the double door in the middle) under a deep flat slab with a greige panel fascia and a soffit
    with downlights, the terrace with bistro tables, the bed of grasses and lavender with stepping slabs to the pavement.
    The wash: six bays round a cream technical container under a polycarbonate barrel on bent steel posts, tinted glass
    partitions, a pedestal and a hose boom per bay, green post LEDs at night, vacuum stands, the apron and car parks
    (`parked`). `levelChdbkBakery` levels the lot without touching Чорновола's grade; `tests/chdbkbakery.test.mjs`.
  - `places.js` – the sights, the paying partners (kind `ad`) and the non-landmark objects rebuilt on request (kind
    `improved`: a grey footprint only, "Покращений об’єкт" in the big map's legend) for both maps: icon, name, note, the OSM buildings
    whose footprints get highlighted, and for partners the site `url` (with `utm_source=driver.ck.ua`) and the pitch
    lines. `world.places` is the resolved list. Only paid placements are ads: today U space (the south tower of the
    Rest Inn block) and Everlabs (the offices over the hotel next to it, a lit logo on the roof), both built in
    `restinn.js`, and Торс (the rehabilitation centre at бульвар Шевченка 266: `tors.js` hangs a small lit logo disc on the
    OSM block's wall toward the boulevard and its door with a fascia on the annex; a site's `partners` gives the ring its door and glow), and
    URBAN (street food, Надпільна 252/1А: `urban.js` builds the whole one-storey brick shop row with the «Маркет води» unit, the
    lettering, blue awnings and bins, and – a proof of concept, not real – a steel stair up to a roof terrace with thujas, tables
    and umbrellas; a new building OSM lacks, placed by its `SITE` line, mirrored by `URBAN_RING` for the maps, its lot levelled by
    `levelUrban`); the other hand-built venues stay in the world unadvertised.
  - `balloon.js` – a hot-air balloon in the pixel tower's colours, its band sold through the bot's `ad-balloon` flow, today U space's
  ad (logo `public/assets/brand/uspace.svg`, the offer, the address and the phone): it hangs over the Rose Valley fountain, then drifts at a walker's pace along the Dnipro shore,
    over the water, to the river station and back (wall-clock paced); it bobs, turns and fires its burner (a night glow).
  - `plane.js` – a light plane, a Super Cub style taildragger in a Ukrainian livery (fuselage blue over yellow, the fin
    and rudder the flag, yellow wings with blue tips, the fictional registration UR-CKD; one ~4k-vertex mesh, the livery and
    glossy windows painted on a canvas): one 13 km closed loop (a spline) at ~190 m, down the Dnipro off the beaches and the
    embankment to the river station, back over bul. Shevchenka and the centre, a lap in ~8 min, wall-clock paced like the
    balloon. It banks into the turns, the prop is a blurred disc, nav lights and strobes show at night; no collision, not on
    the maps (the balloon is not either). Its engine loop (`plane_engine`) is heard only within ~120 m of it (`audio/game.js`).
  - `yacht.js` – an 11 m cruising sloop (white hull, navy boot stripe, teak deck, bellied main and jib, rigging as lines, a
    Ukrainian flag) sailing a ~2 km loop of open water off the Rose Valley, short of the yacht club, at 2.5 m/s (a lap in ~13 min,
    wall-clock paced like the balloon). A fixed cross-river breeze trims it: boom and jib go to leeward by the point of sail and
    cross over at the loop's ends, it heels, bobs, the sails flog head to wind; a foam wake; masthead and red / green bow lights
    by `nightK`. Its `collide(p, r, h)` (hull box + mast) joins `world.collideDynamic` after the traffic, so the car cannot
    drive or fly through it. Five draw calls, ~3.1k vertices; `tests/yacht.test.mjs`.
  - `holidays.js` – the winter holidays, every year from 22 December to 7 January by the calendar in Kyiv (`isHoliday`, asked
    once at the load; `?holiday` / `?noholiday`): light snow under a paler sky, and ~80 decorated firs on бульвар Шевченка. They
    stand in the gaps of the promenade's two rows of trees (`firSpots`: 40 m apart or more, their boughs clear of the
    carriageways, trunks, street props and the footpaths across) and are ordinary items of the tree system (variant `xmas`:
    a spruce with `still`, so what hangs on it fits), so they collide, cast shadows and get rammed like any tree; `item.stand`
    makes `treebreak.js` tip one over whole, without a stump. Baubles, star, stand and presents are two instanced meshes
    within 180 / 120 / 80 m; the garlands are one cloud of points and their light on the paving one mesh, on
    `street.js`'s lamp shaders. A fallen fir goes dark and its presents fly. People walk round a standing one, boughs and all
    (`item.skirt`, passed to the people as a trunk's `reach` in `city.js`). ~0.3 ms a frame; `tests/holidays.test.mjs`.
  - `billboards.js` – roadside billboards sold through the bot: the `BILLBOARDS` list (spot, facing, art) and the
    builder; unsold ones show the "ваша реклама / @driver_game_bot" placeholder. The header says how to add a real one.
  - `carparks.js` – parked cars on the ordinary car parks: map.json `parking` (the open-air OSM lots; build_map leaves
    out underground / multi-storey / roof / garage rows / `parking=lane`) minus the lots a site fills with its own
    `parked` or keeps empty (a site's `lot.ring`: Ekvator's drift lot). A lot is laid out on its first approach (rows of
    2.5 x 5 m stalls with 6 m aisles, or parallel bays in a strip, off buildings, roads, footways, trees and solids;
    50–85 % taken, seeded by the OSM id) and its stalls get faint painted lines (one mesh for all lots). The traffic sim
    streams the cars (`sim.addParkingLots`): lots within 0.6 x the traffic draw reach (420 / 300 / 210 m) hold cars,
    dropped 80 m past it, at most 900 / 600 / 360 live; the sites' `parked` spots stream the same way. Parked cars keep
    their lamps dark at night (`fleet.add(..., off)`). `tests/carparks.test.mjs`.
  - `street.js` – the generated streets' furniture, city-wide (`tests/street.test.mjs`): street lamps at OSM's own
    `highway=street_lamp` positions (a steel pole with one arm on the main roads, two on бульвар Шевченка, a shorter one
    on residential streets, a square concrete post in the yards, a ball lantern on the footways), concrete utility poles
    with four sagging wires along the private-sector streets (a mapped lamp there hangs on the pole), the trolleybus
    contact wires with a span wire from each lamp pole, bus-stop shelters and signs, benches, bins, container sites
    and crossing signs. The data is `public/assets/cherkasy/map_street.json` (236 KB), compiled by
    `tools/cherkasy/build_street.mjs` from the raw OSM extracts (`fetch_osm.mjs street` adds the street nodes;
    `build_map.mjs` and `map.json` are not involved); it downloads beside the map and is never waited for (if it lands
    after the start, the furniture is built then). Everything is
    world-space geometry merged per 48 m cell on first use and copied into four meshes (near models with shadows, far
    stand-ins, wires, one glow sprite per head) when the camera changes cell – nothing per
    frame; distances per level in `DETAIL.street`. Lamps glow by `nightFactor()` and light what stands round them through
    the lamp light's map (`render/worldlight.js`), with no light objects; without it (the painted look) each lays a soft pool on
    the ground, one more mesh. Poles, shelter
    walls and container sites collide, the small props do not. No prop stands on a carriageway, in a building or on
    water; a site's own ground (`clear`, `deckAt`) drops the props in it when the camera first comes within 640 m (the
    ~120 `clear` functions are too slow to ask for 20 thousand props at the load). No prop stands in a fence either: the
    compiler reads `map_fences.json` (run `build_fences.mjs` first when the fences change) and steps a prop clear of a
    fence line, to the road's side, or drops it; in the game the same cell check drops what still has a `wall` solid
    across its foot (a site's wall, a pole that stepped round a trunk) and leaves out a wire span that would pass
    through a solid, and asks again when the collision world grows (the fences land from a worker). No prop stands in a
    door's approach (`doorways.js`): at the build one that would is stepped along its street (a bench or a shelter
    sideways) by up to 6 m onto free ground, or left out with its wires. `?nostreet` turns it all off.
  - `roadcensus.js` – what stands on the roads: `await world.cherkasy.roadCensus()` walks every carriageway and footway of
    the map against the finished collision world and lists each house corner, tree, lamp or fence in the way (whose it is,
    how far in, where), and the trees, props and fences that stand inside a house. Run it after a change to the map, a site
    or a generated layer. Loaded on demand only.
  - `fences.js` + `fencework.js` – the city's fences, walls, hedges and gates (~620 km): the private sector's street
    fronts (profiled sheet between brick or steel posts, old plank, picket and slate, concrete panels, forged bars; a
    gate and a wicket per lot, open gates over driveways), the fences between lots, and the concrete / bar / mesh fences
    of plants, schools and pitches. The lines are `public/assets/cherkasy/map_fences.json` (2.4 MB), compiled by
    `node tools/cherkasy/build_fences.mjs` from the raw OSM barriers (`poi.json`) and `map.json`: OSM fronts on a
    pavement band move back to its edge, lots are split at side fences or between houses, and house lots with no OSM
    fence get a generated front; nothing stands on a carriageway, a driveway, a footway crossing or in a building, and
    a house on the street line is its own front. A stub the cuts leave joined to nothing (under 4 m of fence, not
    between buildings) is dropped; an open gate's leaves swing into the lot, clear of roads, pavements and buildings,
    else the gate keeps its posts only. A worker (`fencework.js`, no three: it also runs in node) fetches the
    file and builds the atlas and the 512 m chunks while the city loads; `fences.js` drops the pieces on hand-built
    sites' lots (a site's `clear`, footprints, `lot.ring`, the OSM buildings it replaces), draws a chunk within `far`
    (700 / 450 / 260 m at high / medium / low), its posts, plinths and open gates within `near`, shadows within
    `shadow` (panels only), and keeps the fences out of the river mirror (`water.reflectSkip`). Every fence is a `wall`
    solid, one per straight run (~41k, each within 0.25 m of the line and 1.2 m of ground rise). `?nofences` turns them
    off. They break like the trees (`fencebreak.js`, wired through `world.ram`): a car fast enough across the fence (9 km/h
    for boards, pickets and mesh, 13 for sheet, slate and bars, 29 for concrete and masonry: `BREAK` in `fencework.js`)
    goes through by whole boards, sheets, panels, gate leaves or hedge blocks. The solid is cut (`collision.cut`), the
    shader leaves the hole out (the 32 nearest, as uniforms: nothing is re-meshed), the pieces fly (`gibs.js piece`), brick
    posts stay unless hit themselves; the gap lasts until the page is reloaded. The hand-built sites' own fences are part of
    their models and do not break. `tests/fencebreak.test.mjs`. No fence runs down a footway: one traced along it steps
    aside to its edge, a street front stands behind every pavement mapped along its street. Rerun the compiler after every
    map rebuild (`build_map.mjs` does not), then `build_hedges.mjs` (the hedge blocks stand on its hedge pieces).
    `tests/fences.test.mjs`.
  - The generated private sector's houses (`facadekit.js dressHouse` / `dressShed`): a front door in a pier between
    windows (the facade shader's own window layout, `piers`) – at the floor line over a stoop or a porch slab with a
    step, or flush at ground level where a carriageway is within ~4 m (`roadAt`) –, a frame and a pent canopy on some,
    sunk panels and a handle on the street wall's door; a brick chimney through some pitched roofs, a gas pipe; a door
    on two sheds in five. The doors and steps are in the tile's near builder (`t.near`, drawn within 220 m), the
    chimney and the pipe in the far detail. About 8 near and 4 far triangles a house on purpose: the far detail is
    drawn to 2.6 km and in the river mirror, and a 512 m group draws its near part as a whole and again in the shadow
    cascades (~2.3 frame triangles each). No solids.
  - Requests #28–#30: `atb26` rebuilds the supermarket at Остафія Дашковича 26 with a charcoal shopfront beneath
    the three-storey tiled street block; `school7` builds both school №7 blocks at Добровольчих батальйонів 13 and
    the yellow-railed Odeska pedestrian bridge over the roads, garages and railway. Both schools and ATB are
    `improved` places with phone peeks. `railcut.shapeRailCut` makes the OSM railway cutting before `shapeOverpass`:
    not in the 16 m lattice (that tilted Одеська and Сумгаїтська beside it, issue #34) but as its own 2 m height
    function that `hf.heightAt` takes the minimum with, its walls kept short of the streets, garages and houses;
    `buildRailCut` re-lays the ground triangles it touches onto it after ground creation. The playable south-east boundary reaches z=5800
    to include Петра Дорошенка and more of Чигиринська.
  - Issue #34: `lunashops` rebuilds the shop annex of вул. Генерала Момота, 1 in Луначарка (АТБ, Прем'єр and their
    neighbours; OSM 1041448576 used to extrude as a second nine-storey slab) as one storey with shop fronts and a
    canopy, plus the car park in front in the ground material (bays, `parked`) and the lane down to the service road;
    `improved`. Facades are guesses (no street photos found). `greenery.js BARE_ROADS` keeps street rows off вул.
    Онопрієнка, the road to Геронимівка, and no generated tree grows on farmland.
- `src/npc/` – everything that moves on its own:
  - `lanes.js` – the lane graph and signals (ways cut 100 m past `map.region`, where the asphalt ends); with `opts.deckAt` (a site's deck heights) the lanes of a chain with an
    OSM bridge way take the deck's height where they end on it, split into pieces of at most `DECK_STEP` (16 m) on a
    deck so they follow a humped one. `map.json` thins every road on its own, so about a quarter of the points two streets
    share are lost there; `knit` puts them back first (streets that cross, side streets that end on a road), or their
    cars would drive through each other with no junction, lights or turns. A bridge joins others only at its ends;
  - `vehicles.js` – loads the glb models, instanced fleet, `makeMesh`; the ad tiles on vans, bus sides and backs and roof signs (tile 1 is URBAN's, paid: a quarter of the 12 m buses wear it in URBAN blue) and `makeUrbanLivery`, the URBAN box-truck livery (sides and back doors) a quarter of the box trucks wear; both are picked by `urbanDress` in `traffic.js`, which every dress hook calls last (`defaultDress` there, `dressCar` in `world/cherkasy/traffic.js`);
  - `traffic.js` and `wrecks.js` – the traffic sim, rigid-body wrecks and dents. No car is ever inside another on its
    way (`tests/traffic.test.mjs` checks every frame of two unseeded minutes): a new one starts only where everybody can
    still brake (`fits`), a car looks ahead through the bends to the next stop line (`leaderOf`), and two lanes becoming one
    give way as at a junction (`node.merge`). The car rams through `ram(q)`; car-park cars stream by lot through a
    128 m grid at each 0.5 s refresh (`addParkingLots`, `setParkReach`). A race shuts its streets with `closeRoads(test)` (the lanes and the
    turns on them, and the lanes that only led there) and parks vehicles across others with `setBlockers(list)`; a race in the open traffic asks
    for green lights ahead instead: `setGreen(axes)` (`lanes.js createSignalHold`: the street across goes red through its amber, never are both open,
    and a light let go returns to its own time). The signal posts step off the asphalt and clear of
    anything solid (`settlePosts` in `world/cherkasy/traffic.js`);
  - `people.js` and `people/` – procedural, GPU-animated pedestrians and pigeons; `people/area.js` keeps them inside
    `map.region`, near buildings or in parks (map.json's ways run on into the fields past the region);
    - They walk round what stands on the pavement (`people/detour.js`, `tests/detour.test.mjs`): trunks, posts, porches and
      walls out of the collision world, benches, bins, signs and shelters from `street.near()`, the traffic lights' posts.
      Every path is charted once, when the network lays it (`chart`, ~10 µs a path): what reaches into its band, and on which
      side there is room, if need be a step off the band. A walker looks 12 m ahead on the chart (`steer`) and keeps to the
      side that stays free the longest, so a row of trees is passed in one line, not in a slalom; they move aside by at most
      0.5 m a metre walked, so nobody jumps. Whatever breaks or is dropped stops counting at once (a solid's `isEnabled`, a
      prop's `standing`; what is left of a broken fence is not charted again). Where a wall leaves no room they walk through
      it. A walk from path to path goes round what stands between them (`bend`), a standing group picks a free spot
      (`stand`). `people.rechart()` looks again once the fences, or street furniture on a slow link, have landed;
  - `gibs.js` – gore chunks and debris; `piece()` throws one box of a given size and colour (a fence's board).
- `src/game/` – gameplay:
  - `car/` – `car.js` (control, flight, camera; `CARS` holds the two player cars, `swap(kind)` changes car in place,
    keeping position, velocity and heading), `model.js` (the Cybertruck), `roadster.js` (the Roadster, after the Tesla
    Roadster shown on 2026-10-16, rebuilt view by view against the reveal photos with Codex scoring: a hull lofted
    through ~30 cross-sections from z-keyed tables and shaded as sculpted steel (corner normals smooth along each strip
    and across the soft lines, split at the deliberate creases) – a faintly crowned, bowed bonnet running into two fender
    pods with one crease each side (a short inner chamfer at the nose, a crisp crest, a long triangular facet under it),
    pod front faces canted out with a raked brow holding the inverted-triangle headlight, a chin bevel and a narrow corner
    bevel, a thin light line over a tall black recessed fascia
    and a swept splitter, a wide windshield on thin A-pillars (the steel's inner side is dark matte trim, so from the seat the pillars and roof
    rails read as thin black lining), one arched black glass canopy to the deck, side glass under
    a white roof rail, a thin black sill; butterfly doors that open when parked; a sharp Kamm tail with the red light line
    (brighter centre), the Everlabs plate, a diffuser with thin fins and four bronze cold-gas nozzles; six-blade aero
    wheels; a rear wing that is up while driving on the ground (over `WING_UP`, 100 km/h; down under `WING_DOWN`, 85 km/h) and
    folds when stopped or flying, easing both ways (`model.wing`); white sport seats, a yoke and a canvas screen; the
    Cybertruck's stainless; ~27.5k vertices / 74 meshes, under the Cybertruck's 33.6k / 77), `collide.js` (car
    collider). The Roadster drives ~1.5x faster (87 m/s limiter) on more grip; it has no wings: Shift held on the ground
    charges a jump for up to 10 s (a gauge at the bottom; a full charge clears ~48 m), the release leaps straight up, and
    in the air the belly jets catch the fall into a glide, Shift hovers / climbs, W thrusts on the rear nozzles; gas puffs
    are a world-space `THREE.Points` pool plus additive jet cones. Its ram box is a wedge (`ram(q)` with `wedge: 1`,
    `npc/wrecks.js`): struck cars are thrown up and over it, tumbling. `tests/roadster.test.mjs`;
  - `garage.js` – which car: both are open from the start (the Roadster was once earned by finding every sight, no
    more), V or the "V" chip after "На старт" (it names the other car) switches, the choice is kept as `cherkasy.car`;
  - `partners.js` – a partner's soft pink ring at its door, the building's light-up on approach, and the card that
    slides in on the right inside the ring (O or a click opens the site in a new tab);
  - `explore.js` – the standing quest "visit every sight": every `places.js` sight counts once the car comes within
    reach; visited ids (and the ids already known, so a returning player hears about new ones) live in localStorage
    under `cherkasy.explore`; +50 ₴ per sight. Sights get `visited` true/false, which the map badges show (dim until
    visited, then a green check) and the HUD counter under the money. A new sight in `places.js` joins it by itself;
  - `quests.js` – the quest book (K, or the "🗝️" chip under the sights counter; the game pauses while it is open): the player
    picks one quest at a time and collects its cards by driving to them. A card is a hidden place with a story: the big map
    shows only a grey dashed search circle (its centre shifted off the spot), the book shows its hint (and a pill keeps it
    up while the car is inside the circle), the world a grey light on the road edge beside the place, fainter than a
    mission's, seen from ~650 m; driving into it opens the story card with its source and pays. A found card keeps a
    quieter light and a small mark on the big map; driving into it shows the story again. The quests are data in `src/game/quests/` (`index.js` lists them; the first is `secrets.js`, «Таємниці
    Черкас»: 20 lesser-known places with their stories). Progress lives in localStorage under `cherkasy.quests`;
    `tests/quests.test.mjs` checks the data (inside the map, near a road, a source, no em-dashes) and the logic.
    `tools/cherkasy/inregion.mjs lat lon` tells whether a point is inside the map and its nearest named road;
  - `races.js` + `races/` – the city races (L, or the «🏁 Гонки» chip over the minimap): ten circuits on real streets, the
    easiest first, three laps against the clock (`LAPS`), the player's own ten best times per circuit and per car (localStorage
    `cherkasy.races`) and everybody's best ones (below). The circuits open one after another: a finished race, with either
    car, opens the next one (`records.open(i)`; `passed` in the storage keeps it when a circuit is laid anew). Somebody
    who has never raced gets a side card (on three starts at most) and begins with one lap on the first circuit that counts for nothing (the trial).
    A circuit not raced yet begins with such a lap too («ознайомче коло», `races.warm`): at its end the veil comes down, the car stands on the grid again
    and the race is on, so every time in the tables is one from the grid; Enter goes there at once, the switch in the menu (Space) turns the lap on or off.
    `window.__races`; `tests/races.test.mjs`.
    - `races/tracks.js` – what the player reads: the name (tied to the district), the streets in driving order from the
      start line (the test holds them against the circuit), `about` how it drives, `story` a line on the place (from
      research with sources: no claim without one, nothing tragic, no war).
    - `races/line.js` – the circuit's geometry and the speed profile, pure functions the compiler, the game and the tests
      share; `races/run.js` – the run (checkpoints in order, gaps to the best lap, missed / wrong way / off the road) and the
      records, no three.js either.
    - `races/props.js` – what stands on the streets for the race: the gantry with its lights, fences, flags and cheering
      people at the start, an inflatable arch per checkpoint (it steps along the road where a leg would meet a tree or a pole)
      with a curtain of light in the next one, arrow boards round the outside of a sharp turn, 150 / 100 / 50 m boards
      before it, and what bars the side streets: a tyre wall with arrows straight on at a turn (the one solid), plastic
      blocks, banner fences, cars, trucks and buses parked across. Up to a third of the side streets stay open, never one at
      a turn. Because the city's streets are straight, chicanes stand on the long ones: two or three tyre walls from the left
      and the right kerb by turns, a flag at each open end, a «змійка» sign before them. The driving line on the asphalt is green / yellow / red by the car's speed against the profile. Two merged
      meshes and a few planes, built under the veil at the start and disposed after: a race costs the frame nothing
      measurable. All but the tyre walls and the vehicles breaks (`world.barriers`, asked by `world.ram` like the fences).
    - Five hidden circuits (`BONUS` in `tracks.js`): nothing in the menu, on the map or in the
      texts tells of them until all ten are passed, then all five open at once (`records.open`, `api.lock`). Keep it so, in player
      news and commit messages too. Three have a flight (3 / 2 / 2 laps): a lap runs up on a street, lifts off at speed (30 m/s at least, never from the spot), flies
      through rings hung from balloons and lands on a street. `tools/cherkasy/flights.mjs` holds the way (ground route, sky points
      with heights over the ground, a smooth curve and slopes), `line.js` the height (`T.Y`, `flown`, `ringAt`, `FLY`),
      `car.js setFlight` the one guided air step both cars share: the height comes from the line (Space / X move it a few metres),
      the driver steers and picks the speed (Shift faster, S slower); between the trees near both ends the wheel finds the middle
      by itself (`guide.pull`). A ring flown past within 170 m costs `PENALTY` 5 s, a crash or a roof puts the car back at the
      last ring, flying. After a change to a way fly it with both cars and check it against the collision world.
      Two are one big lap round the city in its ordinary traffic (`live: true`, 11–12 km, about three times an ordinary lap): no street is closed, no
      fence, no barrier, no chicane, no lap to get to know it, one lap that counts. `tools/cherkasy/livelaps.mjs` lays the way over the traffic's own
      lanes (one-way streets, the turns the cars make, the right half of the street) and measures the kerbs of the whole carriageway; the compiler puts a
      checkpoint every 420 m at most with no leg of its arch on asphalt. The controller keeps 130 m round the grid free of cars until the
      go, takes them off the spot R goes back to, and holds the traffic lights of the next 700 m green (`lightsOn`, `wave`): without that the queues at the
      red ones closed the boulevard. After a change drive both with a pilot that overtakes.
    - The controller's phases: `cover` (the veil comes down) → `settle` (`sim.closeRoads`, `people.closeRoads`, the props, the
      car on the grid) → `grid` → `race` → `done` (the card) → `leave` (the veil again). A control override keeps the car on
      the ground; R or B puts it back at the last checkpoint, so does the river; Backspace twice leaves. Missions, the
      sights, the quest cards and the partners' rings wait (`missions.setHold`, `racing()` in `main.js`). The clock stands
      while a menu or the map is open (the game is paused then).
    - The circuits are `public/assets/cherkasy/map_races.json`, compiled by `node tools/cherkasy/build_tracks.mjs` from the
      junction lists in `tools/cherkasy/tracks.mjs`, `flights.mjs` and `livelaps.mjs` (`streetgraph.mjs`: the street graph and the way between them). It
      places the chicanes (`weave` there: a chicane per so many metres of straight, its barriers, the speed it asks for),
      bends a racing line through the way and round them, places checkpoints (one behind every real turn and every chicane,
      none farther than 330 m), chooses the barriers and scores the difficulty; `TRACKS` there and in `races/tracks.js` keep
      that order. A changed line needs
      a new `rev`: the old times of that circuit are dropped (so does another number of laps). Check a new circuit by driving it: `__races.start(id)` and an
      autopilot through `input.poll`, one picture before and in every turn (what the ten went through).
    - Everybody's times: a race to the finish is recorded (`races/trace.js`: a point every 0.5 s, 3–8 KB; a point a second would cut
      the bends by metres) and waits in localStorage (`cherkasy.races.out.<track>.<car>`, the best one of each) until the server has it;
      the name is asked for once, on the finish card, and can be changed or taken out with all results from the table itself
      (`cherkasy.player`: an id, a secret token, the name). `races/online.js` talks to the function `driver_races` (`bot/README.md`),
      `ui/raceboard.js` draws the ten best with the player's own place, in the race menu (tabs «Лідери» / «Твої часи», all at
      once in a tall window) and on the finish card. Only on driver.ck.ua; on a local host with
      `?raceapi=http://127.0.0.1:8788` and `node bot/races.mjs serve 8788 demo`. The laps before a race are not sent. The server checks a
      race by its trace (`driver_races/check.js`): an honest race must never fail there, so after a change to the check, the run or
      the cars' numbers let the wandering pilot (`stray` in `tests/lib/racedrive.mjs`, 30 ms a race) drive some thousands against
      it. The recordings are kept for the next step: a see-through rival driving somebody's race. `tests/raceapi.test.mjs`.
  - `missions.js` – the dispatcher and the five mission types; fines; off until the player switches them on (J, kept as
    `cherkasy.missions`); money is stored in localStorage under `cherkasy.money`;
  - `testworld.js` – a small flat world for car tests.
- `src/ui/flyin.js` – the opening of the photographic look (the painted one starts at the car): the loading screen shows a still of the city from the air (`public/assets/look/opening.webp`, shot
  in the game at `fly.pose(0)`; `index.html #loading .open`, plain CSS), then the live camera takes the same framing over and
  dives to the car in 5.4 s. The way down that meets no building is picked first; a car that starts elsewhere gets a white veil over
  the change of picture; any key hurries it, and so does a machine too slow for it; none with reduced motion, in a hidden tab or with `?nofly`. The car, the missions
  and the HUD wait for the landing, the traffic keeps the spot clear. When the city's look from there changes, take the still
  again, or the hand-over shows.
- `src/ui/roadsternews.js` and `roadsternews.css` – the Roadster's one-time news card after the consent card (what it
  does, that it is open from the start, the key; any key closes it, V or the button switches); seen once ->
  `cherkasy.news.roadster2` (the key moved on when the unlock went, so those who saw the old "earn it" card see it too).
- `src/audio/` – the sound, all recorded with ElevenLabs:
  - `engine.js` – the sample player: buses (sfx, ui, amb, motor, dispatcher `vo` with a radio band-pass, passenger
    `pax`), positional one-shots, seamless loops, one voice line at a time with ducking;
  - `game.js` – the car's electric motor, drift squeal, fans and wind from car state; the place ambience (city,
    Sosnivka forest from `map.cover.forest`, altitude, day/night); the plane's engine (full within 30 m, silent beyond
    120 m, panned; `planeGain`); event one-shots; mission lines;
  - `radio.js` – the car radio (Q on / off, E next; off by default): Oleg's own songs, credited "ANATHEM (with
    Suno)". Nothing is fetched until it is turned on, then only the playing track, streamed. Add songs with
    `node tools/audio/radio.mjs <files…>` (levels, encodes to `public/assets/radio/`, appends to `tracks.json`).
  - `cue.js` – `cue(name, data)`, how world modules (wrecks, trees, people, birds, missions, partners) ask for a sound.
    Running people over is a soft "chpok", never a scream.
  - Assets: `public/assets/audio/<group>/<id>_<k>.mp3` + `index.json`, made by `node tools/audio/gen.mjs` from
    `tools/audio/sounds.json` (prompts, voice lines, gains). The key is the keychain item `ELEVENLABS_MACOS_LOCAL`.
    Existing files are kept; `--only id,id` redoes some, `--index` rebuilds the index. Dispatcher voice: Alex Nekrasov
    (shared library); passenger: Volodymyr.
- `src/ui/hud.js` and `hud.css` – speed/altitude readout, minimap (with a few street names, pinned to their streets), the in-flight "S – glide down" tip, objective, the edge-pinned mission marker,
  damage bars, money and help. UI text is Ukrainian.
  - `mapdraw.js` – the painter both maps share: feature index, canvas tiles per zoom level (one LRU cache), place
    badges, the street-name chains built from `map.json` road names and `layAlong`, which lays a name's glyphs along a
    street for both maps. Motor-road bridges (`br`) are drawn last, with a dark edge each side, so a road or a railway
    under one reads as passing under it. The game's maps are `quiet` (the explore quest): improved objects look like
    any building (the big map names them on hover), a sight not found yet is a grey footprint with a dashed gold outline
    and a nameless "?" badge («Невідома пам’ятка» on hover), and only visited sights light up gold with their emoji and
    name (`painter.refresh(place)` repaints the tiles under one when it is found). The phone page marks every place.
  - `perfhint.js` – watches the real frame rate, once the adaptive resolution has nothing lower left to try: while the
    level is the game's own pick it lowers it one step by itself after ~10 s under 40 fps (~6 s under 25; under 15 without
    waiting for the resolution, under 8 by two levels) and says so in a pill at the bottom; after the player has chosen a level it only offers a simpler one there (after ~6 s under 40 fps), and
    while that offer stands G takes it; otherwise G opens the graphics panel. F9 cycles the levels upward.
  - `graphicspanel.js` (+ css) – the «Графіка» panel; `contextlost.js` – the reload after a lost WebGL context.
  - `bigmap.js` – the full-screen map on M: north up, wheel / drag / arrows or the + / − buttons, street names along the streets, sight and
    partner badges with hover notes, mission markers and the objective. A left click elsewhere plants the player's own mark (a yellow flag; a click on it
    clears it, driving within 25 m clears it too; `cherkasy.mark` in localStorage), which the minimap shows as a flag or a
    yellow arrow on its rim. A click on a paying partner asks
    "Переміститись сюди?" and moves the car to the road beside it (`hud.onGo` in `main.js`, missions carry on; the
    site stays in its ring in the world); only paid placements are teleport targets – sights and improved objects are reached by driving.
    A 🏁 marks each race circuit's start line (the «Гонки» layer; hovering shows the circuit, a click opens the race menu), and
    `open({ race, pad })` is that menu's own map: streets and circuits only.
    The game pauses while it is open (`ctx.paused`: only systems added with `{ always: true }` run, nothing renders).
- `src/ui/racemenu.js`, `racehud.js`, `raceboard.js` (everybody's table, in both) and `races.css` – the race menu (the list by difficulty, the circuit's card with the
  car switch and the player's times, the big map between them), the race's readouts (lap, clock, gap at a checkpoint, the
  next turn with its street, warnings, countdown), the finish card, the veil and the invitation. The cards own the keys
  while they are up; `.hud.racing` hides the chips a race has no use for.
- `src/ui/photomode.js` and `photomode.css` – the photo mode (P, or the camera chip after "Бот"; not over the big map,
  the quest book or the news card): `ctx.frozen` stops every system but the `always` ones and the clock (no daylight,
  traffic, people, car, wrecks, movers, water or fountains; the clouds hold), yet the frame keeps rendering; the world
  draws for the free camera through `world.view(camera)` (LOD and culls only). `body.photo-mode` hides every other page
  layer; the camera is `core/flycam.js` (WASD / arrows, Space / Ctrl, Shift, wheel speed, drag-look via
  `input.dragLook`), held out of solids (`pushSphere`), over the ground and the river and inside `map.region`; a field of
  view slider, T jumps the time of day at once. Enter or «Зробити фото» renders one frame at up to 2x device pixels
  (`post.setCaptureDpr`), stamps the driver.ck.ua / CHERKASY DRIVE mark with the favicon bottom right and shows the
  preview: «Скасувати», «Зберегти» (`cherkasy-drive-YYYYMMDD-HHMMSS.png`), «Поділитися» (Web Share with the file, else
  the clipboard with «Скопійовано»; hidden when neither). P / Esc go back to the car's camera, the HUD as it was (F2
  kept). `track('photo', { action })`; `tests/photomode.test.mjs`.
- `src/ui/softwarewarn.js` and `softwarewarn.css` – the «Гра йде без відеокарти» card at the start when the browser
  draws in software (`ctx.device.software`): how to turn the graphics acceleration on, before the Roadster's news card;
  Enter / Space / Esc or the button close it, at most once a day (`cherkasy.softwarn`); `tests/softwarewarn.test.mjs`.
- `src/ui/consent.js` and `consent.css` – the consent card on the loading screen: the main keys and the terms (an
  entertainment game, toy people not modelled on real residents, toy crashes, open-data city with nothing military or
  live). Any key (browser shortcuts aside) or a click anywhere accepts it, a press during the load as soon as the game is
  ready; the game reads keys by `e.code`, so a Cyrillic layout works the same. The loop starts once it is accepted; acceptance is stored as `cherkasy.consent` = the `TERMS` version, so bump
  `TERMS` when the text changes materially and everyone sees it again.
- `src/ui/botlink.js` – links into the Telegram bot: the "Бот" chip next to H, the "🔔 Оновлення" chip (`?start=sub`), the H card line, the big-map button,
  the right-click menu (improve / advertise at that point) and the partner card line.
- `src/analytics.js` – Google Analytics 4: loads only on `driver.ck.ua` (never in dev, demos or tests); `track(name, params)`
  sends the game events listed in its header (missions, partner clicks, sights, load time with the graphics card and screen, the frame rate after 1 and 5 min).
- `src/mapview.js` and `ui/mapview.css` – the phone page: `index.html` sends touch-only devices and phone user agents here
  instead of the game (`?mobile` / `?desktop` force either). The two `import()`s there stay in arrows of their own: the bundler folds
  `phone ? import(a) : import(b)` into one call with the game's files (phones got no styles that way, and only in the build:
  `tests/build.test.mjs` builds the page and checks what each side loads). It loads only `map.json` + `map_buildings.json` and opens the
  big map with no car (`createBigMap({ player: null })`; one finger pans, two pinch (or the + / − buttons), a tap shows a badge's card and a
  second tap opens a partner's site), under a card that says the ride is on a computer. A second tap on a sight or an improved
  object with a hand-built model opens `ui/peek3d.js`: the map centres on it, and the site module the game uses (the `SITES`
  table there: place id -> module, builder, terrain hook) builds it on its own, cropped to a disc round the place, on the
  map's tiles draped over the DEM with the OSM neighbours as a white massing model. It rises out of the map, then one finger turns it and two
  zoom. three.js, the textures, `dem.bin` and the module load only on the first peek, and the game never imports it; a new hand-built
  object joins by a line in `SITES`. `__mapview.peek.tick(n)` steps it by hand (a hidden tab has no frames).
- `bot/` – `@driver_game_bot`, a DigitalOcean Function (Node 24, one npm dep: `unpdf`) outside the game bundle. It turns
  requests (object improvement, ads, billboard, van livery, balloon – paid as a minimum donation to the 3D forge's monobank jar and proven by a screenshot or receipt; free ideas and feedback) into GitHub issues in
  this repo and relays comments and statuses back to Telegram. GPT-6 Luna judges typed input, donation proofs, ad artwork and the names in the races' table (`decide.js`, OpenAI's Decisions API) and reads the proofs,
  with DeepSeek as the fallback; sessions and photos are in Spaces. After a change to a question, a limit or a model run `node bot/examples.mjs` (labelled examples, the real models, needs `bot/.env`). Players can subscribe to the game news: the function itself posts what reached the game each day at 21:00 Kyiv (`news.js`, written by GPT-6 Luna from the day's commits; `docs/news.md`). `docs/improve-object.md` is the step-by-step playbook for building a requested object (and adding a landmark to the maps); `docs/agent-brief.md` is the standing prompt for a subagent that builds anything in the city (research order, budgets, verification, when to ask Codex, the report), so a task only needs a short card. `bot/README.md` covers the flows, how to work the issues (`//` = internal comment,
  `in-progress`, closing), deploy and setup. The secrets live only in `bot/.env` (gitignored). Test with
  `node tests/bot.test.mjs`. A second function there, `driver_races`, is the races' table of names and best times (files in Spaces, no
  database; `bot/races.mjs` is its hand tool). A push does not deploy either function: `doctl serverless deploy` does.
- `public/assets/cherkasy/` – `map.json`, `map_buildings.json` and `dem.bin`, compiled by
  `tools/cherkasy/build_map.mjs`.
  - That script reads the raw data from `tools/cherkasy/raw/`, which is gitignored and fetched with
    `fetch_osm.mjs` and `fetch_dem.mjs`.
  - A full rebuild takes about 45 seconds, and the output is deterministic (`clipperfast.mjs`: clipper-lib with its
    quadratic lists replaced, the same digits).
  - `fit_roads.mjs` fits the roads between the buildings before the asphalt is poured, so no house stands on a
    carriageway: OSM gives a road's line and rarely its width. A line too near a wall moves off it (1.6 m at most, shared
    nodes together), a road still too wide for its gap gets narrower (down to 4.5 m for a residential street, only the
    tight stretch of a driveway), a corner still in the way is cut back, a road through a tall enough building opens an
    archway there (`arch` in `map_buildings.json`), a small shed over a driveway becomes a canopy, and a road that only
    runs into a building ends at its wall. A hand-built site's model is closed (its OSM ids in the site's code, comments
    aside, or its `ring` in `places.js`): roads end at its walls and keep their line beside it; a model with a real
    passage goes into `SITE_GATES` in `build_map.mjs`. `tests/roadclear.test.mjs` checks the compiled map: 0 generated
    buildings on 938 km of carriageways.
  - Three more data files hang off the map and are not rebuilt by `build_map.mjs`. After a map rebuild run them in this
    order, each reads the one before: `build_fences.mjs` (`map_fences.json`), `build_street.mjs` (`map_street.json`;
    needs `raw/street.json` from `fetch_osm.mjs street`), `build_hedges.mjs` (`src/world/cherkasy/hedges_data.js`).
    `build_tracks.mjs` (`map_races.json`, the race circuits) reads only the map: run it too, then `tests/races.test.mjs`.
- `public/assets/vehicles/*.glb` – generated by `tools/blender/cars_small.py` and `cars_big.py`.
  - Mesh naming is `type`, `type_l1`, `type_l2`.
  - `uv1.x` holds the part id and `COLOR_0` holds the baked AO.

## Conventions

- Every module exports `create*` or `build*` and returns a plain object with `update(dt, …)` where needed.
- Each file starts with a short header comment that states its contract: exports, arguments and the returned
  shape. Keep that header up to date.
- The code is compact, and comments explain *why*. Code, comments and commit messages are in English; UI text is
  in Ukrainian.
- Static geometry is merged and tiled; anything repeated is instanced.
- `map.json` is the only source of city data.
- Performance target: 60 fps on an M-series laptop with the full city loaded.
  - The city has about 55k buildings, 92k trees, 130 cars and 600 people.
  - It loads in about 2–3 s.

## Debugging and verification

- URL flags:
  - `?testworld` – the flat test world;
  - `?paused` – start without the loop;
  - `?notraffic`, `?nopeds`, `?noworkers`;
  - `?blood` – blood droplets and splats on pedestrian hits (off by default);
  - `?fresh` – ignore the saved car position (`cherkasy.pos` in localStorage, saved every 10 s) and start at the
    default spawn;
  - `?coll` – collision overlay;
  - `?cam=x,y,z,tx,ty,tz`.
  - `?at=lat,lon[&road=street]` – start on the road beside that point, with the point ahead on the right (`src/game/placeat.js`);
    the Telegram bot's "🚗 Подивитись у грі" links use it.
  - `?noga` – no Google Analytics on the production site;
  - `?noadapt` – no adaptive resolution (steady pixel ratio for perf measurements);
  - `?nofly` – no opening flight (use it for every scripted check); `?nolook` – the painted look at any level; `?nofilm` – the plain tone
    curve instead of the film stage; `?nolamps` – street lamps and headlights light nothing (all A/B switches);
  - `?nofences` – no fences (`fences.js`; A/B for perf measurements);
  - `?notreeplus` – the trees as before the greenery upgrade and no shrub layer (A/B checks of look and cost);
  - `?nofacadeplus` – the generated buildings without their type detail and entrances (the A/B switch for `plus`);
  - `?stilltime` – the clock stands still (the game runs a day per hour of play and skips the night, `startGame` in `main.js`);
  - `?nostreet` – no street furniture (`street.js`): the A/B switch for its cost;
  - `?holiday` / `?noholiday` – the winter holidays (`holidays.js`: snow, the firs) on or off whatever the date;
  - `?nodoorclear` – props, trees and shrubs may stand in front of the generated buildings' doors again (`doorways.js`; A/B);
  - `?nosound` – no sound at all (no AudioContext, nothing fetched, the radio muted); use it for every dev and test run;
  - `?mobile` / `?desktop` – force the phone map page or the game (`src/mapview.js`).
  - `?raceapi=http://127.0.0.1:8788` – on a local host only: the races' table from `node bot/races.mjs serve` (without it a dev server has none).
  - `?softwarn` – dev builds only: shows the software-rendering card (`ui/softwarewarn.js`).
- Handles: `window.__game` (ctx with `world`, `car`, `hud` (`hud.map`, `hud.painter`), `missions`, `garage`, `perf`, `photo`), `window.__car`,
  `window.__missions`, `window.__races`, `window.__cherkasyTraffic`, `window.__cherkasyPeds`.
- `window.tick(n, dt)` pauses the loop, steps n frames deterministically and returns a snapshot.
  `__game.start()` resumes the loop. Use this for scripted checks.
- In the game: M opens the city map (Esc or M closes it), H (or the always-visible H chip) shows the controls card –
  every key, grouped; add new keys to `HELP` in `hud.js` –, F2 hides the HUD, T jumps to a time of day (morning, midday, evening – the clock runs on from there, a day per hour, and skips the night; the evening has the lights on: windows, lamps, signs, car lights, from `daylight.state.lamps`),
  V switches between the Cybertruck and the Roadster (any time; `cherkasy.car` keeps the choice), Q turns the radio on / off and E skips a track, F honks the horn (people in a cone ahead dash off to the sides), G (or the «Графіка» chip) opens the graphics panel
  (four levels, eight groups of settings, the frame rate), F9 cycles the levels, B (or Home, or the "На старт" chip) takes a stuck car back to the start, N skips a mission call, L (or the «🏁 Гонки» chip) opens the race menu – in a race it pauses –, J (or the «Місії» chip over the minimap) turns the missions on and off (off by default: just driving, no calls; kept as `cherkasy.missions`), K opens the quest book, O opens a partner's site inside its ring, P opens the photo mode (a frozen world, a free camera, Enter shoots, P / Esc back), Enter retries after a failure, and Backspace abandons a mission.
- Chrome gives hidden tabs no animation frames, so a background tab looks frozen. Keep the tab in front, or use
  `tick()`.
- Reversed depth buffer: use `decalBias()` from `render/renderer.js` for decals and road markings, never
  negative `polygonOffsetUnits`.
- Custom `ShaderMaterial`s need the three fog chunks to receive the height haze.
- Known gap: the dam road and bridge are not in `map.json`, so on the minimap that area shows as water.

## Working agreements (Oleg)

- Reply in the language of Oleg's message; he usually writes Ukrainian. Use en-dashes (–), never em-dashes.
- Never add a Co-Authored-By or any other Claude attribution line to commits. Commit and push only when asked.
- Nothing gets published (share links, public repos) without an explicit request.
