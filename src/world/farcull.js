// Draw-distance cull for the hand-built sites (landmarks, hero buildings, monuments: ~1300 meshes, about half of a
// frame's draw calls in the centre, drawn at any distance). On the lower graphics levels a mesh too small to read at its
// distance leaves the picture, and a far one stops casting a shadow; at 'high' nothing changes.
//
//   createFarCull(roots, { parent = null }) -> cull      roots: Object3D[] whose meshes (Mesh / InstancedMesh / Line /
//       Points) it manages, just built (their vertex arrays still there); parent: the group they hang in, for graph()
//     cull.set({ ratio = 0, detail = 0, shadow = Infinity })   takes effect on the next update:
//       ratio    a mesh whose bounding-sphere radius is under ratio x its distance (camera to the sphere's surface) is
//                not drawn (0 = all drawn)
//       detail   a mesh is not drawn beyond detail x the size of its typical triangle (m per m, 0 = no such limit, never
//                under NEAREST m): railings, lamps and window frames go long before the walls. By then they are a
//                shimmer a pixel wide, and small triangles are the dearest thing a weak graphics chip draws
//       shadow   no shadow cast beyond that distance (m)
//     cull.update(camPos)   re-checks after the camera moved 8 m, or every 0.5 s for the meshes that moved meanwhile
//       (the balloon, the yacht, the plane, and any mesh whose vertices are written as it goes, usage not static: the
//       yacht's wake; a static mesh costs three compares then)
//     cull.graph()          after everything that shows or hides sites this frame: a site with nothing drawn (all of it
//       culled, or hidden by its stand-in, cherkasy/proxies.js) leaves parent.children and comes back with its first
//       visible mesh. three walks every object of the graph several times a frame, drawn or not, and that walk is the
//       largest part of a weak processor's frame. Not a root with userData.moves (its place would freeze)
//     cull.stats() -> { meshes, hidden, noShadow, parts, parked }
// Long meshes (a 5 km dam, all the beaches' furniture, the city's chimneys: one mesh each) are drawn in CELL m cells on
// the lower levels (ratio or detail given), over the same vertex buffers: what is out of sight or out of reach stays
// out. At 'high' they are one draw, as they were built; so they are with a short `shadow` alone, which would only make
// more draws of them.
// Hidden means layer 0 off (the main, shadow and river-mirror cameras all draw layer 0), so a site that toggles its own
// meshes' `visible` or `castShadow` is not overridden: castShadow is only ever turned off where the site had it on,
// and given back as it was. Skipped: meshes with frustumCulled off (meant to draw always), skinned meshes and
// instanced meshes with per-frame instance updates (their bounds move).
import { BufferGeometry, Mesh, Sphere, StaticDrawUsage, Vector3 } from 'three';
import { cellRanges } from '../kit/batch.js';

const LONG = 150, CELL = 256, NEAREST = 90;

// the size of a geometry's typical triangle, as the side of a square twice its area (the 80th percentile of a sample:
// a mesh merges a few large faces with many small ones)
export function triangleSize(g) {
  const P = g?.attributes?.position?.array, I = g?.index?.array; if (!P?.length) return Infinity;
  const n = Math.floor((I ? I.length : P.length / 3) / 3), st = Math.max(1, Math.floor(n / 120)), A = [];
  for (let t = 0; t < n; t += st) {
    const a = 3 * (I ? I[3 * t] : 3 * t), b = 3 * (I ? I[3 * t + 1] : 3 * t + 1), c = 3 * (I ? I[3 * t + 2] : 3 * t + 2);
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    A.push(Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx));
  }
  A.sort((x, y) => x - y);
  return A.length ? Math.sqrt(A[Math.floor(0.8 * (A.length - 1))]) : Infinity;
}

export function createFarCull(roots, { parent = null } = {}) {
  const items = [], sites = [], longs = [];
  const flows = (o) => Object.values(o.geometry?.attributes ?? {}).some((a) => a.usage !== StaticDrawUsage);
  const item = (o, site, size, cast) => ({ o, site, size, cast, flows: flows(o), hidden: false, mute: false, whole: false, px: NaN, py: NaN, pz: NaN }); // p*: world position at the last check
  for (const r of roots) {
    if (!r?.traverse) continue;
    const site = { o: r, shown: 0, keep: !!r.userData.moves, out: false };
    r.traverse((o) => {
      if (o.isLight || o.isSprite) site.keep = true;
      if (!(o.isMesh || o.isLine || o.isPoints)) return;
      if (o.isSkinnedMesh || o.frustumCulled === false || (o.isInstancedMesh && o.instanceMatrix.usage !== StaticDrawUsage)) { site.keep = true; return; }
      const it = item(o, site, o.isMesh ? triangleSize(o.geometry) : Infinity, o.castShadow), g = o.geometry;
      items.push(it); site.shown++;
      if (!o.isMesh || o.isInstancedMesh || Array.isArray(o.material) || o.children.length || g.groups.length || g.drawRange.start || g.drawRange.count !== Infinity || !(g.index?.array.length > 3000)) return;
      if (!g.boundingSphere) g.computeBoundingSphere();
      if (!(g.boundingSphere.radius > LONG) || it.flows) return;
      const cells = cellRanges(g, CELL);
      if (cells.length > 1) longs.push({ it, cells, parts: null });
    });
    sites.push(site);
  }
  const cfg = { ratio: 0, detail: 0, shadow: Infinity }, last = new Vector3(1e9, 0, 0), sph = new Sphere();
  let clock = 0, dirty = true, hidden = 0, mute = 0, cut = false, frames = 0, parked = 0;

  function show(it, on) {
    if (it.hidden === !on) return;
    it.hidden = !on; it.site.shown += on ? 1 : -1;
    if (on) it.o.layers.enable(0); else it.o.layers.disable(0);
  }
  // the long meshes as cells (on) or whole: a cell is a child of its mesh, a draw range over the mesh's buffers
  function part({ it, cells }) {
    const o = it.o, src = o.geometry;
    return cells.map(({ start, count, box: b }) => {
      const g = new BufferGeometry();
      for (const k in src.attributes) g.setAttribute(k, src.attributes[k]);
      g.setIndex(src.index); g.setDrawRange(start, count);
      g.boundingSphere = new Sphere(new Vector3((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2), Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) / 2);
      const m = Object.assign(new Mesh(g, o.material), { name: o.name, castShadow: it.cast, receiveShadow: o.receiveShadow, renderOrder: o.renderOrder, matrixAutoUpdate: false,
        customDepthMaterial: o.customDepthMaterial, customDistanceMaterial: o.customDistanceMaterial });
      m.matrixWorld.copy(o.matrixWorld);
      return item(m, it.site, it.size, it.cast);
    });
  }
  function split(on) {
    if (on === cut) return;
    cut = on;
    for (const L of longs) {
      const { it } = L, parts = L.parts ??= part(L);
      if (on) { for (const p of parts) { it.o.add(p.o); items.push(p); it.site.shown++; } } else {
        for (const p of parts) { it.o.remove(p.o); items.splice(items.indexOf(p), 1); show(p, true); it.site.shown--; if (p.mute) { p.o.castShadow = p.cast; p.mute = false; } }
      }
      show(it, !on); it.whole = on;
    }
  }

  const bounds = (o) => {
    if (o.isInstancedMesh) { if (!o.boundingSphere) o.computeBoundingSphere(); return sph.copy(o.boundingSphere).applyMatrix4(o.matrixWorld); }
    const g = o.geometry; if (!g) return null;
    if (!g.boundingSphere) g.computeBoundingSphere();
    return sph.copy(g.boundingSphere).applyMatrix4(o.matrixWorld);
  };

  function update(cam) {
    if (!cam) return;
    clock++; frames++;
    if (!dirty && cam.distanceToSquared(last) < 64 && clock < 30) return;
    const idle = !cfg.ratio && !cfg.detail && cfg.shadow === Infinity;
    if (!dirty && idle && !hidden && !mute) { last.copy(cam); clock = 0; return; } // 'high': idle
    // the camera standing still: only the timer fired, for the moving sites – a mesh whose world position has not
    // changed keeps its verdict, so the pass is three compares per static mesh instead of a bounds transform
    const still = !dirty && cam.distanceToSquared(last) < 64;
    dirty = false; clock = 0;
    if (!still) last.copy(cam); // (not by the timer alone: a slow approach adds up to the 8 m of the next full check)
    split(cfg.ratio > 0 || cfg.detail > 0);
    if (!still) { hidden = 0; mute = 0; }
    for (const it of items) {
      if (it.whole) continue; // drawn as its cells
      const o = it.o, e = o.matrixWorld.elements;
      if (still && !it.flows && e[12] === it.px && e[13] === it.py && e[14] === it.pz) continue;
      it.px = e[12]; it.py = e[13]; it.pz = e[14];
      const s = bounds(o);
      if (!s || !Number.isFinite(s.radius)) continue;
      const d = Math.max(0, cam.distanceTo(s.center) - s.radius);
      const hide = (cfg.ratio > 0 && s.radius < cfg.ratio * d) || (cfg.detail > 0 && d > Math.max(NEAREST, cfg.detail * it.size));
      if (hide !== it.hidden) { show(it, !hide); if (still) hidden += hide ? 1 : -1; }
      // the site's own castShadow is respected: remember it while muted, give it back after
      const m = d > cfg.shadow;
      if (m !== it.mute) { if (m) { it.cast = o.castShadow; o.castShadow = false; } else o.castShadow = it.cast; it.mute = m; if (still && it.cast) mute += m ? 1 : -1; }
      if (!still) { hidden += hide; mute += m && it.cast; }
    }
  }

  function graph() {
    if (!parent || frames < 30) return; // (the loading screen's shader warm-up walks the whole scene first)
    for (const s of sites) {
      const out = !s.keep && (!s.o.visible || s.shown <= 0);
      if (out === s.out) continue;
      s.out = out; parked += out ? 1 : -1;
      const C = parent.children, i = C.indexOf(s.o);
      if (out) { if (i >= 0) C.splice(i, 1); } else if (i < 0) C.push(s.o);
    }
  }

  return {
    update, graph,
    set({ ratio = 0, detail = 0, shadow = Infinity } = {}) { Object.assign(cfg, { ratio, detail, shadow }); dirty = true; },
    stats: () => ({ meshes: items.length, hidden, noShadow: mute, parts: cut ? longs.reduce((n, L) => n + L.parts.length, 0) : 0, parked }),
  };
}
