# Architecture

Three.js (r186) + Vite, plain ES modules, no framework. One page, one canvas, one render loop.
Units: metres, seconds, y up. The world frame is the one `tools/cherkasy/build_map.mjs` writes (+x north-east toward
the Dnipro, +z south-east, origin at Soborna square).

## Layout

    src/
      main.js                 bootstrap: renderer, scene, camera, world, car, hud, missions, loop
      core/
        input.js              keyboard + mouse + gamepad -> action state (held / pressed this frame / axes)
        events.js             tiny pub/sub used between systems
        storage.js            localStorage / sessionStorage, or null where the browser refuses them (reading throws there)
      render/
        renderer.js           WebGLRenderer setup (reversed depth, shadows, colour space)
        warmup.js             the first frame's shader programs: fewer of them, built behind the loading screen
        film.js               the picture from the light: metering, local exposure, balance, curve, grade (photographic look)
        worldlight.js         clouds' shadows and the lamps' light, for every lit material (photographic look)
        post.js               post chain: SSAO (n8ao), bloom, the film stage or a plain tone curve, AA (postprocessing lib)
        graphics.js           the graphics settings: four levels, the groups a player sets apart, what is saved; the look of
                              this load (painted at min / low, photographic at medium / high), handed out by main.js alone
        adaptive.js           adaptive render resolution: steps the pixel ratio down on a machine that misses 48 fps
        stillmatrix.js        objects that stand still keep their matrices (three recomposes all of them every frame)
        gpuinfo.js            the graphics card's name, software rendering and the screen (analytics, renderer caps.device)
        perfsample.js         the frame rate after 60 s and 300 s of play, sent to analytics as `perf`
        sky.js                sky dome, sun/moon, fog and the view distance of the lower levels, environment map
        daylight.js           time of day; nightFactor() in [0..1] used by lamps and windows
        shadows.js            cascaded sun shadows (three's CSM addon)
      kit/
        mesh.js               MeshBuilder: merges boxes / cylinders / prisms / extrusions / quads with per-vertex colour
                              into one BufferGeometry; small 4x4 transform helpers; colour helpers (hex -> linear)
        batch.js              splits big static geometry into spatial tiles for culling
        instances.js          instanced pools with distance LOD
        textures.js           procedural canvas textures (asphalt, pavement, grass, brick, plaster, glass)
        photo.js              photographic textures (leaves, ground, walls, panes, clouds) from public/assets/look, decoded in
                              workers; none in the painted look, and everything has a stand-in for them
      world/
        facade.js             building facade material: window grid, floors, lit windows at night, per-building style
        buildings.js          extruded OSM footprints -> walls + roofs using facade.js; archways where a road runs through
        trees.js              procedural low-poly trees, instanced LODs, breakable items
        nature/               treegeo.js: the species' meshes (treegeo_legacy.js: the old ones, ?notreeplus);
                              shrubs.js: the shrub layer (instanced bushes, scenery only, its own short draw distance)
        farcull.js            draw-distance cull of the hand-built sites on the lower graphics levels (layer 0 off; long
                              meshes in cells; a site with nothing drawn leaves the graph)
        release.js            the sites' canvases and vertex arrays leave the page once the graphics card has them
        drawdist.js           draw distances per class for chunked small detail (kerb faces, road paint, sleepers, rails,
                              the shore's wet bands and foam); the ground owns the registry (ground.drawDist)
        water.js              river surface, reflections, wet shoreline bands
        snowfall.js           light snow round the camera, animated in the shader (the winter holidays)
        collision.js          static collision world: grid of boxes / cylinders / prisms; ray, ground height,
                              capsule / box push-out
        cherkasy/             Oleg's Cherkasy modules: landmarks, ground, city assembly; proxies.js: far boxes for the hand-built buildings
                              ground.js + groundfar.js: the ground in 1 km units, full tiles near the camera, one far sheet
                              (a few thousand triangles + a map of surface ids) beyond the level's far distance; on the lower
                              levels sheets everywhere and 128 m pieces of the full ground round the camera
                              street.js: the generated streets' furniture (lamps, utility poles and wires, bus stops,
                              benches, bins) from map_street.json, merged per 48 m cell into five meshes round the camera
                              fences.js + fencework.js (worker) + fencebreak.js: the city's fences from map_fences.json, and
                              how a car breaks through them (the solid is cut, the shader leaves the hole out)
                              holidays.js: 22 December to 7 January: decorated firs on бульвар Шевченка (trees.js items), snow
                              roadcensus.js: on demand, what stands on the roads and paths (houses, trees, lamps, fences)
      npc/
        lanes.js              lane graph from OSM roads; junctions; traffic lights
        vehicles.js           loads public/assets/vehicles/*.glb; instanced bodies with LOD and paint colours
        traffic.js            traffic simulation + wrecks (rigid bodies, dents)
        people.js             pedestrians: procedural low-poly people, instanced, walk / run / idle / flee; people/network.js:
                              the paths they walk, people/detour.js: round trees, posts, benches and walls
        gibs.js               debris and gibs
      game/
        car/                  the flying Cybertruck
        missions.js           dispatcher + mission types (ported)
        races.js              city races (L): the controller; races/: tracks.js (texts), line.js (geometry), run.js (checkpoints,
                              laps, records), props.js (arches, barriers, boards, the driving line), trace.js (the way of a race, two
                              points a second), online.js (names and everybody's times, with bot/packages/default/driver_races)
        partners.js           partner rings at the door, building light-up, the site card (O opens the site)
        explore.js            standing quest: visit every sight (proximity), visited ids in localStorage, map marks
      audio/
        engine.js             sample player: buses, positional one-shots, loops, one voice line at a time + ducking
        game.js               car motor / fans / wind, place ambience, event sounds, dispatcher and passenger lines
        radio.js              car radio (Q / E): Oleg's songs, fetched only once turned on, streamed
        cue.js                cue(name, data): world modules ask for a sound without holding the audio system
      ui/
        flyin.js              the opening of the photographic look: from the loading screen's still of the city down to the car
        hud.js, hud.css       speed, minimap, objective, mission marker at the screen edge, damage bars, money
        mapdraw.js            shared map painter: feature index, cached tiles per zoom level, place badges, street chains
        bigmap.js             full-screen city map (M): zoom / pan, street names, sights, partners, missions;
                              right click -> the Telegram bot at that point
        racemenu.js, racehud.js, races.css   the race menu over the map; lap, clock, next turn, finish card, invitation
        raceboard.js          the leaders of a circuit and the field for the player's name, in both
        botlink.js            t.me links into @driver_game_bot (game x/z -> lat/lon for the /start payload)
        perfhint.js           slow-frame watch: lowers the graphics level by itself (the game's pick) or offers G (the player's)
        graphicspanel.js, .css the «Графіка» panel (G): levels, groups, frame rate, a line about the machine to copy
        contextlost.js        the graphics card dropped the game: reload, or a card when it happens again soon
        softwarewarn.js, .css the "no graphics card" card when the browser draws in software
        photomode.js, .css    photo mode (P): ctx.frozen world, free camera (core/flycam.js), watermarked PNG, save / share
        peek3d.js             the phone map's 3D peek: one hand-built site built on its own over the map (mapview.js only)

    bot/                      the Telegram bot (DigitalOcean Function, nodejs:24): requests -> GitHub issues,
                              issue comments / statuses -> the player; see bot/README.md

## Rules

- Each module exports a `create*` / `build*` function that returns a plain object with `update(dt, ...)` where it
  needs one. No globals except `window.__game` for debugging (and the single listener slot in `audio/cue.js`).
- Static world geometry is merged and tiled; everything repeated is instanced.
- The map JSON is the only source of city data.
- One look per load (`render/graphics.js`): a module takes what the look gives it (pictures, the film stage, the lamps'
  light) and has a stand-in for what is missing; it never asks which look or level it is in. The painted look must not pay for
  the other one: no download, no shader text, no geometry.
- Code comments in English; UI text in Ukrainian.
