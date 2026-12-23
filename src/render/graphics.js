// The graphics settings: one level for everything, and groups the player may set apart from it (the «Графіка» panel,
// ui/graphicspanel.js). A group's value is a level's name too: 'plants' at 'min' under 'medium' draws the trees of the
// lowest level and the rest of the middle one, so every module keeps one table by level and knows nothing of groups.
//
//   LEVELS ['min', 'low', 'medium', 'high'];  LEVEL_NAMES { level: Ukrainian name }
//   GROUPS { id: { name, hint } }, in the panel's order:
//     view (how far the city is drawn: sky.js REACH), resolution (post.js RES), shadows (shadows.js), plants (trees and
//     shrubs), life (traffic and people), detail (buildings, sites, ground, street furniture, fences), effects (contact
//     shadows, glow, smooth edges, the river mirror, clouds)
//     textures (the look, below: only from the next load on, group.reload)
//   createGraphicsSettings({ device, level = null, painted = false, storage = localStorage, now = Date.now }) -> G
//     level: a fixed start level (demos, tests): nothing saved is read then; painted: the painted look at any level (?nolook)
//     G.level, G.by ('user' | 'auto'), G.of(group) -> level, G.custom -> { group: level } the groups set apart, G.isCustom
//     G.setLevel(level, by = 'user') -> bool   everything to that level (the groups set apart go)
//     G.setGroup(group, level) -> bool         one group apart; the level its others share stays. The player's own doing
//     G.setAuto()                              back to the game's own pick; the player's choice is forgotten
//     G.next(-1 | +1) -> level                 one step down or up, going round (F9)
//     G.look { photo, sites }                  what this page was loaded with (below); G.wanted: what the settings ask for
//                                              now, for the next load; G.stale: the two differ
// The look. The game has two, and a load takes one of them by the level of its textures, for good: they differ in what is
// downloaded, in the trees' geometry and in every shader, so there is nothing to switch in play.
//   photo 0: the painted look, for the two lowest levels – procedural surfaces, puffed crowns, a plain tone curve. Nothing
//     of the other one is downloaded, built or compiled then
//   photo 512 | 1024: the photographic look – the size of its ground pictures (kit/photo.js), leafy crowns, the film stage
//     (film.js), the lamps' light and the clouds' shadows on everything (worldlight.js), the opening flight (ui/flyin.js)
//   sites: the share of their size the hand-built sites' own painted textures keep (world/release.js)
// main.js hands its parts out (createCore, startGame); no other module asks which look or level it is in: each works with
// what it is given and has a stand-in for what it is not.
// The player's own choice is saved as cd.quality (+ cd.graphics for the groups) and always wins. Without one the game
// picks: the level it lowered itself to on this machine before (cd.quality.auto { q, t }, forgotten after AUTO_TTL so a
// fixed machine gets its picture back), else a guess from the hardware (gpuinfo.js suggestQuality).
import { suggestQuality } from './gpuinfo.js';
import { localStore } from '../core/storage.js';

export const LEVELS = Object.freeze(['min', 'low', 'medium', 'high']);
export const LEVEL_NAMES = Object.freeze({ min: 'мінімальна', low: 'низька', medium: 'середня', high: 'висока' });
export const GROUPS = Object.freeze({
  view: { name: 'Дальність огляду', hint: 'як далеко видно місто' },
  resolution: { name: 'Чіткість', hint: 'роздільність картинки' },
  detail: { name: 'Деталі міста', hint: 'будинки, паркани, ліхтарі' },
  plants: { name: 'Дерева й кущі', hint: '' },
  shadows: { name: 'Тіні', hint: '' },
  life: { name: 'Машини й люди', hint: 'як далеко їх видно' },
  effects: { name: 'Ефекти', hint: 'сяйво, згладжування, річка' },
  textures: { name: 'Текстури', hint: 'з «середньо» – фотографічні', reload: true },
});
const LOOK = { min: { photo: 0, sites: 0.5 }, low: { photo: 0, sites: 0.5 }, medium: { photo: 512, sites: 1 }, high: { photo: 1024, sites: 1 } };
const TIGHT = { photo: 512, sites: 0.5 }, TIGHT_GB = 4; // at most this much where the browser reports little memory (navigator.deviceMemory: Chrome only)
const KEY = 'cd.quality', AUTO_KEY = 'cd.quality.auto', GROUP_KEY = 'cd.graphics', LOOK_KEY = 'cd.look', AUTO_TTL = 30 * 864e5;

export function createGraphicsSettings({ device = null, level: fixed = null, painted = false, storage = localStore(), now = Date.now } = {}) {
  const read = (k) => { try { return storage?.getItem(k) ?? null; } catch { return null; } };
  const write = (k, v) => { try { if (v === null) storage?.removeItem(k); else storage?.setItem(k, v); } catch { /* storage off */ } };
  const json = (k) => { try { return JSON.parse(read(k)); } catch { return null; } };
  const isLevel = (q) => LEVELS.includes(q);

  const pick = () => { const a = json(AUTO_KEY); return isLevel(a?.q) && now() - a.t < AUTO_TTL ? a.q : suggestQuality(device); };
  const saved = fixed ?? read(KEY);
  let by = isLevel(saved) ? 'user' : 'auto';
  let level = by === 'user' ? saved : pick();
  const custom = {};
  if (by === 'user' && !fixed) for (const [g, q] of Object.entries(json(GROUP_KEY) ?? {})) if (g in GROUPS && isLevel(q) && q !== level) custom[g] = q;

  const wanted = () => {
    const L = LOOK[custom.textures ?? level], most = device?.mem > 0 && device.mem <= TIGHT_GB && !custom.textures ? TIGHT : L;
    return { photo: painted ? 0 : Math.min(L.photo, most.photo), sites: Math.min(L.sites, most.sites) };
  };
  // the loading screen of the next visit is up long before these settings: it reads a note (index.html)
  const note = () => { if (!fixed && !painted) write(LOOK_KEY, wanted().photo ? null : 'painted'); };
  const look = Object.freeze(wanted());
  note();

  return {
    look,
    get wanted() { return wanted(); },
    get stale() { const w = wanted(); return w.photo !== look.photo || w.sites !== look.sites; },
    get level() { return level; },
    get by() { return by; },
    get custom() { return { ...custom }; },
    get isCustom() { return Object.keys(custom).length > 0; },
    of: (group) => custom[group] ?? level,
    setLevel(q, who = 'user') {
      if (!isLevel(q)) return false;
      level = q; by = who === 'auto' ? 'auto' : 'user';
      for (const g in custom) delete custom[g];
      if (by === 'user') { write(KEY, q); write(GROUP_KEY, null); } else write(AUTO_KEY, JSON.stringify({ q, t: now() }));
      note();
      return true;
    },
    setGroup(group, q) {
      if (!(group in GROUPS) || !isLevel(q)) return false;
      if (q === level) delete custom[group]; else custom[group] = q;
      by = 'user';
      write(KEY, level); write(GROUP_KEY, Object.keys(custom).length ? JSON.stringify(custom) : null);
      note();
      return true;
    },
    setAuto() {
      by = 'auto'; level = pick();
      for (const g in custom) delete custom[g];
      write(KEY, null); write(GROUP_KEY, null);
      note();
    },
    next(step = -1) { const n = LEVELS.length; return LEVELS[(LEVELS.indexOf(level) + step + n) % n]; },
  };
}
