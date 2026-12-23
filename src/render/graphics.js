// The graphics settings: one level for everything, and groups the player may set apart from it (the «Графіка» panel,
// ui/graphicspanel.js). A group's value is a level's name too: 'plants' at 'min' under 'medium' draws the trees of the
// lowest level and the rest of the middle one, so every module keeps one table by level and knows nothing of groups.
//
//   LEVELS ['min', 'low', 'medium', 'high'];  LEVEL_NAMES { level: Ukrainian name }
//   GROUPS { id: { name, hint } }, in the panel's order:
//     view (how far the city is drawn: sky.js REACH), resolution (post.js RES), shadows (shadows.js), plants (trees and
//     shrubs), life (traffic and people), detail (buildings, sites, ground, street furniture, fences), effects (contact
//     shadows, glow, smooth edges, the river mirror, clouds)
//     textures (the sites' painted textures, half size on the lower levels: only from the next load on, group.reload)
//   createGraphicsSettings({ device, level = null, storage = localStorage, now = Date.now }) -> G
//     level: a fixed start level (demos, tests): nothing saved is read then
//     G.level, G.by ('user' | 'auto'), G.of(group) -> level, G.custom -> { group: level } the groups set apart, G.isCustom
//     G.setLevel(level, by = 'user') -> bool   everything to that level (the groups set apart go)
//     G.setGroup(group, level) -> bool         one group apart; the level its others share stays. The player's own doing
//     G.setAuto()                              back to the game's own pick; the player's choice is forgotten
//     G.next(-1 | +1) -> level                 one step down or up, going round (F9)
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
  textures: { name: 'Текстури', hint: 'зміняться після оновлення сторінки', reload: true },
});
const KEY = 'cd.quality', AUTO_KEY = 'cd.quality.auto', GROUP_KEY = 'cd.graphics', AUTO_TTL = 30 * 864e5;

export function createGraphicsSettings({ device = null, level: fixed = null, storage = localStore(), now = Date.now } = {}) {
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

  return {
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
      return true;
    },
    setGroup(group, q) {
      if (!(group in GROUPS) || !isLevel(q)) return false;
      if (q === level) delete custom[group]; else custom[group] = q;
      by = 'user';
      write(KEY, level); write(GROUP_KEY, Object.keys(custom).length ? JSON.stringify(custom) : null);
      return true;
    },
    setAuto() {
      by = 'auto'; level = pick();
      for (const g in custom) delete custom[g];
      write(KEY, null); write(GROUP_KEY, null);
    },
    next(step = -1) { const n = LEVELS.length; return LEVELS[(LEVELS.indexOf(level) + step + n) % n]; },
  };
}
