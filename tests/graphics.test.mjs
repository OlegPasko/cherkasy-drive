// node tests/graphics.test.mjs – the graphics settings (render/graphics.js): the player's choice, the game's own pick, the
// groups set apart, the look a load takes; the panel's copied line (ui/graphicspanel.js) and the reload on a lost context (ui/contextlost.js).
import assert from 'node:assert/strict';
import { createGraphicsSettings, GROUPS, LEVELS, LEVEL_NAMES } from '../src/render/graphics.js';
import { browserName } from '../src/ui/graphicspanel.js';
import { watchContext, LOST_KEY } from '../src/ui/contextlost.js';

const store = (o = {}) => { const m = new Map(Object.entries(o)); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
const IRIS = { gpu: 'Intel Iris Xe Graphics' }, T0 = 1.8e12;

// --- a first start: the guess; nothing is saved until somebody chooses
{
  const s = store(), g = createGraphicsSettings({ device: IRIS, storage: s, now: () => T0 });
  assert.equal(g.level, 'medium'); assert.equal(g.by, 'auto'); assert.equal(s.m.size, 0);
  for (const k of Object.keys(GROUPS)) assert.equal(g.of(k), 'medium');
  // the game steps down by itself: remembered for 30 days, still the game's
  assert.ok(g.setLevel('low', 'auto')); assert.equal(g.by, 'auto'); assert.equal(s.getItem('cd.quality'), null);
  assert.equal(createGraphicsSettings({ device: IRIS, storage: s, now: () => T0 + 29 * 864e5 }).level, 'low');
  assert.equal(createGraphicsSettings({ device: IRIS, storage: s, now: () => T0 + 31 * 864e5 }).level, 'medium', 'a fixed machine gets its picture back');
}
// --- the player's choice wins over both and is kept
{
  const s = store({ 'cd.quality.auto': JSON.stringify({ q: 'min', t: T0 }) }), g = createGraphicsSettings({ device: IRIS, storage: s, now: () => T0 });
  assert.equal(g.level, 'min');
  g.setLevel('high'); assert.equal(g.by, 'user');
  assert.equal(createGraphicsSettings({ device: IRIS, storage: s, now: () => T0 }).level, 'high');
  assert.ok(!g.setLevel('ultra')); assert.equal(g.level, 'high');
  // back to the game's own
  g.setGroup('shadows', 'min'); g.setAuto();
  assert.equal(g.by, 'auto'); assert.equal(g.level, 'min'); assert.ok(!g.isCustom);
  assert.equal(s.getItem('cd.quality'), null); assert.equal(s.getItem('cd.graphics'), null);
}
// --- groups apart
{
  const s = store(), g = createGraphicsSettings({ device: IRIS, storage: s });
  assert.ok(g.setGroup('plants', 'min')); assert.ok(g.setGroup('view', 'high'));
  assert.ok(!g.setGroup('nonsense', 'min')); assert.ok(!g.setGroup('plants', 'nonsense'));
  assert.equal(g.by, 'user', 'the player has chosen: the game no longer lowers the level by itself');
  assert.equal(g.level, 'medium'); assert.equal(g.of('plants'), 'min'); assert.equal(g.of('view'), 'high'); assert.equal(g.of('shadows'), 'medium');
  const again = createGraphicsSettings({ device: IRIS, storage: s });
  assert.deepEqual(again.custom, { plants: 'min', view: 'high' });
  g.setGroup('plants', 'medium'); assert.deepEqual(g.custom, { view: 'high' }, 'a group at the level\'s own value is not apart');
  g.setLevel('low'); assert.ok(!g.isCustom, 'a level is for everything'); assert.equal(s.getItem('cd.graphics'), null);
  const c = g.custom; c.life = 'min'; assert.equal(g.of('life'), 'low', 'custom is a copy');
}
// --- broken or missing storage; a fixed level (demos, tests)
assert.equal(createGraphicsSettings({ device: IRIS, storage: store({ 'cd.quality': 'ultra', 'cd.graphics': '{{', 'cd.quality.auto': '7' }) }).level, 'medium');
assert.equal(createGraphicsSettings({ device: IRIS, storage: null }).level, 'medium');
assert.equal(createGraphicsSettings({ device: IRIS, storage: { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() {} } }).level, 'medium');
{ const g = createGraphicsSettings({ level: 'high', storage: store({ 'cd.quality': 'min', 'cd.graphics': '{"view":"min"}' }) }); assert.equal(g.level, 'high'); assert.equal(g.of('view'), 'high'); }
{ const g = createGraphicsSettings({ level: 'min', storage: store() }); assert.equal(g.next(+1), 'low'); assert.equal(g.next(-1), 'high'); }
// --- the look of this load: photographic from medium on, for good; what the settings ask for since is `wanted`
{
  const UHD = { gpu: 'Intel UHD Graphics 620' }, at = (o, dev = IRIS, more = {}) => createGraphicsSettings({ device: dev, storage: store(o), now: () => T0, ...more });
  for (const [q, photo, sites] of [['min', 0, 0.5], ['low', 0, 0.5], ['medium', 512, 1], ['high', 1024, 1]]) assert.deepEqual(at({ 'cd.quality': q }).look, { photo, sites }, q);
  assert.deepEqual(at({}, UHD).look, { photo: 0, sites: 0.5 }, 'a weak card starts painted');
  assert.deepEqual(at({ 'cd.quality': 'high', 'cd.graphics': '{"textures":"low"}' }).look, { photo: 0, sites: 0.5 }, 'the textures\' row decides');
  assert.deepEqual(at({ 'cd.quality': 'low', 'cd.graphics': '{"textures":"high"}' }).look, { photo: 1024, sites: 1 });
  // little memory: smaller pictures, unless the player set the row by hand
  assert.deepEqual(at({ 'cd.quality': 'high' }, { ...IRIS, mem: 4 }).look, { photo: 512, sites: 0.5 });
  assert.deepEqual(at({ 'cd.quality': 'low' }, { ...IRIS, mem: 4 }).look, { photo: 0, sites: 0.5 });
  assert.deepEqual(at({ 'cd.quality': 'medium', 'cd.graphics': '{"textures":"high"}' }, { ...IRIS, mem: 4 }).look, { photo: 1024, sites: 1 });
  assert.deepEqual(at({ 'cd.quality': 'high' }, IRIS, { painted: true }).look, { photo: 0, sites: 1 }, '?nolook');
  // a change in play waits for the next load, and leaves the loading screen its note
  const s = store({ 'cd.quality': 'high' }), g = createGraphicsSettings({ device: IRIS, storage: s, now: () => T0 });
  assert.ok(!g.stale); assert.equal(s.getItem('cd.look'), null);
  g.setLevel('low'); assert.ok(g.stale); assert.equal(g.look.photo, 1024); assert.equal(g.wanted.photo, 0); assert.equal(s.getItem('cd.look'), 'painted');
  g.setLevel('min'); assert.equal(createGraphicsSettings({ device: IRIS, storage: s, now: () => T0 }).look.photo, 0);
  g.setGroup('textures', 'high'); assert.ok(!g.stale); assert.equal(s.getItem('cd.look'), null);
  g.setLevel('low', 'auto'); assert.equal(s.getItem('cd.look'), 'painted'); g.setAuto(); assert.equal(g.level, 'low'); assert.equal(s.getItem('cd.look'), 'painted');
  const low = at({ 'cd.quality': 'low' }); low.setLevel('min'); assert.ok(!low.stale, 'the two lowest levels load the same');
  const demo = store(); createGraphicsSettings({ level: 'min', storage: demo }); assert.equal(demo.m.size, 0, 'a demo\'s fixed level leaves no note');
}
for (const t of [...Object.values(LEVEL_NAMES), ...Object.values(GROUPS).flatMap((x) => [x.name, x.hint])]) assert.ok(!t.includes('—'), t);
assert.equal(LEVELS.length, Object.keys(LEVEL_NAMES).length);

// --- the browser's name in the copied line
for (const [ua, name] of [
  ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36', 'Chrome 143, Windows'],
  ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0', 'Edge 143, Windows'],
  ['Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 OPR/125.0.0.0', 'Opera 125, Linux'],
  ['Mozilla/5.0 (Windows NT 6.1; rv:115.0) Gecko/20100101 Firefox/115.0', 'Firefox 115, Windows'],
  ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15', 'Safari 18, macOS'],
  ['', 'невідомий браузер']]) assert.equal(browserName(ua), name);

// --- a lost context: one reload by itself, the game's own level one step down; soon after, the card instead
{
  const page = () => {
    const L = {}, D = {}, els = [];
    const doc = { hidden: false, addEventListener: (t, f) => { D[t] = f; }, removeEventListener: (t) => { delete D[t]; },
      createElement: () => { const e = { l: {}, addEventListener: (t, f) => { e.l[t] = f; } }; els.push(e); return e; } };
    return { canvas: { addEventListener: (t, f) => { L[t] = f; }, removeEventListener() {} }, container: { ownerDocument: doc, appendChild() {} }, lose: () => L.webglcontextlost(), doc, D, els };
  };
  const session = store(); let t = T0, reloads = 0, seen = [];
  const start = (g, p = page()) => { watchContext({ canvas: p.canvas, container: p.container, graphics: g, storage: session, now: () => t, reload: () => reloads++, onLost: (x) => seen.push(x.again) }); return p; };
  const auto = createGraphicsSettings({ device: IRIS, storage: store(), now: () => t });
  start(auto).lose();
  assert.equal(reloads, 1); assert.equal(auto.level, 'low', 'the game\'s own pick goes one step down'); assert.equal(auto.by, 'auto'); assert.equal(session.getItem(LOST_KEY), String(T0));
  t += 60e3; const p = start(auto); p.lose();
  assert.equal(reloads, 1, 'no loop of reloads'); assert.equal(p.els.length, 1); assert.ok(!p.els[0].innerHTML.includes('—'));
  p.els[0].l.click({ target: { closest: () => ({ dataset: { q: 'min' } }) }, stopPropagation() {} });
  assert.equal(reloads, 2); assert.equal(auto.level, 'min'); assert.equal(auto.by, 'user');
  t += 3600e3; const mine = createGraphicsSettings({ level: 'high', storage: store() }), q = page(); q.doc.hidden = true;
  start(mine, q).lose();
  assert.equal(reloads, 2, 'a tab in the background waits'); assert.equal(mine.level, 'high', 'the player\'s choice stays');
  q.doc.hidden = false; q.D.visibilitychange();
  assert.equal(reloads, 3); assert.ok(!q.D.visibilitychange); assert.deepEqual(seen, [false, true, false]);
  // a reload that cannot be remembered would look like the first one for ever: the card instead, at once
  for (const s of [{ getItem: () => null, setItem() { throw new Error('read-only'); } }, { getItem: () => null, setItem() {} }, null]) {
    const w = page(); watchContext({ canvas: w.canvas, container: w.container, graphics: mine, storage: s, now: () => t, reload: () => reloads++ }); w.lose();
    assert.equal(w.els.length, 1); assert.equal(reloads, 3, 'no reload by itself');
  }
}
// --- a browser that refuses storage throws on the very property
{
  const own = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
  assert.equal(createGraphicsSettings({ device: IRIS }).level, 'medium', 'the game starts without storage');
  if (own) Object.defineProperty(globalThis, 'localStorage', own); else delete globalThis.localStorage;
}
console.log('graphics ok');
