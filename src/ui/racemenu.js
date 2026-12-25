// The race menu (L, src/game/races.js): the ten circuits as a list on the left, the easiest first, the chosen one on the
// right – how it drives, a line on the place, everybody's best times and the player's own with the car he sits in – and between
// them the city map with every circuit on it (ui/bigmap.js, open({ race })), where a click picks one too. The game is paused while it is open.
//   createRaceMenu({ container, map, board? }) -> menu       map: hud.map; board: ui/raceboard.js (none, or not `on`: only the player's own times)
//     menu.open(state, on)   state: { tracks (races/tracks.js, decoded), of(id, car) -> records.of, open(i) -> records.open (each circuit
//       opens once the one before it is raced), car, pick (id), trial (is the trial lap done: until then the start is that lap), strange(track) (not known
//       yet: the race begins with a lap that does not count, unless the switch over the start says otherwise), running (the name of the race that waits
//       under the menu | null) }
//       on: { start(id, warm), car(kind), close(), quit() }
//     menu.pick(id), menu.picked, menu.car;  menu.refresh(patch)  a changed state;  menu.close(), menu.isOpen
//       tracks: the ten and, once they are open, the hidden ones (T.bonus: with a flight, or T.live: in the traffic), each kind under a line of its own
//   LEVEL(i) -> { n 1 .. 5, name, color }   how hard the i-th circuit is, in five steps; past the tenth: a flight, the traffic     lapsOf(n) -> '3 кола'
import { clock } from '../game/races/run.js';
import { CARS_P } from '../game/races/line.js';
import { ringAt } from '../game/races/line.js';
import { BONUS, LAPS, TRACKS } from '../game/races/tracks.js';
import { CAR_NAMES } from './racehud.js';
import { nth } from './raceboard.js';

const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const STEPS = [['розминка', '#5fd38a'], ['легка', '#b9da52'], ['середня', '#f2c14e'], ['складна', '#f58f3d'], ['для майстрів', '#f0564a']];
export const LEVEL = (i) => { if (i >= TRACKS.length) return BONUS[i - TRACKS.length].live ? { n: 5, name: 'у потоці', color: '#d3a0ff' } : { n: 5, name: 'політ', color: '#6fc3ff' }; const n = Math.min(4, i >> 1); return { n: n + 1, name: STEPS[n][0], color: STEPS[n][1] }; };
const km = (m) => `${(m / 1000).toFixed(1).replace('.', ',')} км`;
const plural = (n, a, b, c) => (n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c);
export const lapsOf = (n) => `${n} ${plural(n, 'коло', 'кола', 'кіл')}`;
const KINDS = { [BONUS.find((T) => !T.live).id]: 'польоти над містом', [BONUS.find((T) => T.live).id]: 'велике коло, рух відкрито' }, SLOWED = 1.8; // over the first of each kind; what the traffic makes of a lap's time
const bars = (i) => { const l = LEVEL(i); if (i >= TRACKS.length) return `<span class="rm-fly" style="--c:${l.color}">${BONUS[i - TRACKS.length].live ? '🚦' : '✈'}</span>`; return `<span class="rm-lvl" style="--c:${l.color}" title="${l.name}">${Array.from({ length: 5 }, (_, k) => `<i class="${k < l.n ? 'on' : ''}"></i>`).join('')}</span>`; };

export function createRaceMenu({ container = globalThis.document?.body, map, board = null }) {
  const doc = container.ownerDocument, root = doc.createElement('div');
  root.className = 'race-menu'; root.innerHTML = '<aside class="rm-list"></aside><section class="rm-info"></section>'; container.appendChild(root);
  const list = root.querySelector('.rm-list'), info = root.querySelector('.rm-info');
  let S = null, on = null, isOpen = false, tab = 'all', said = new Map(); // said: what he has set the switch to, per circuit; tab: 'all' everybody's times, 'own' his own, 'way' the streets and the story (only a low window has it: races.css; a tall one shows all at once)
  const pad = () => { const a = list.getBoundingClientRect(), b = info.getBoundingClientRect(), W = globalThis.innerWidth || 1280; return a.right < b.left - 160 ? { l: a.right, r: W - b.left, t: 24, b: 40 } : { l: 0, r: 0, t: 24, b: 40 }; };
  const known = (T) => T.bonus || !S.trial || !open(T.i), warm = (T) => !known(T) && (said.get(T.id) ?? S.strange(T)); // known: there is no such lap here to choose
  const open = (i) => S.open(i), place = (t) => (board?.on ? board.place(t.id, S.car) : null);

  function render() {
    board?.save(info); const down = info.scrollTop;
    const T = S.tracks.find((t) => t.id === S.pick) ?? S.tracks[0], free = open(T.i), lvl = LEVEL(T.i), R = S.of(T.id, S.car), top = Math.round(T.laps * T.par[S.car] * (T.live ? SLOWED : 1.1) / 60), no = (t) => (t.bonus ? '★' : t.i + 1), fly = S.tracks.some((t) => t.bonus);
    const next = S.tracks.find((t) => open(t.i) && !S.of(t.id, S.car).runs); // the easiest open one not raced yet with this car
    const bends = T.turns.filter((t) => Math.abs(t.ang) > 40).length, snakes = T.weave.length, rings = T.gates.filter((_, i) => ringAt(T, i)).length;
    list.innerHTML = `<header><h2>🏁 Гонки містом</h2><button type="button" class="rm-x" data-a="close" title="${S.running ? 'До гонки' : 'Закрити'} (Esc)">✕</button><p>${fly ? 'Усі траси твої. Далі – небо й живе місто!' : S.trial ? `${lapsOf(LAPS)} на час. Пройдеш трасу – відкриється наступна` : 'Спершу ознайомче коло на трасі № 1. Пройдеш трасу – відкриється наступна'}</p></header>
      <ol class="${fly ? 'more' : ''}">${S.tracks.map((t) => { const r = S.of(t.id, S.car), ok = open(t.i); return `${KINDS[t.id] ? `<li class="rm-sky" style="--c:${LEVEL(t.i).color}">Бонус · ${KINDS[t.id]}</li>` : ''}<li><button type="button" data-id="${t.id}" class="${t === T ? 'sel' : ''} ${ok ? '' : 'lock'}" style="--c:${LEVEL(t.i).color}">
        <em>${no(t)}</em><span><b>${esc(t.name)}</b><small>${esc(t.area)} · ${km(t.len)}</small></span>${bars(t.i)}<strong>${!ok ? '🔒' : r.list[0] ? clock(r.list[0].t, 1) : t === next ? '<u>радимо</u>' : '–'}${place(t) ? `<mark>${nth(place(t))} місце</mark>` : ''}</strong></button></li>`; }).join('')}</ol>
      <footer><kbd>↑</kbd><kbd>↓</kbd> траса · <kbd>V</kbd> авто · <kbd>Enter</kbd> старт · <kbd>Esc</kbd> ${S.running ? 'до гонки' : 'назад'}</footer>`;
    const times = R.list.length ? `<ol>${R.list.slice(0, 5).map((q, i) => `<li><span>${i + 1}</span><b>${clock(q.t)}</b><em>${new Date(q.at).toLocaleDateString('uk-UA', { day: 'numeric', month: 'short' })}</em></li>`).join('')}</ol>${T.laps > 1 ? `<p>Найшвидше коло – <b>${clock(R.best?.lap)}</b></p>` : ''}`
      : `<p>${S.trial ? 'Поки порожньо. Перший результат стане твоїм рекордом.' : 'Ознайомче коло не зараховується: у рейтинг потрапляють лише завершені гонки.'}</p>`;
    const road = `<p class="rm-way">${T.streets.map(esc).join(' <i>→</i> ')}</p><p class="rm-story">${esc(T.story)}</p>`, tabs = [['all', 'Лідери'], ['own', 'Твої часи'], ['way', 'Маршрут']];
    info.innerHTML = `${S.running ? `<div class="rm-run"><span>⏸ Гонка на паузі: <b>${esc(S.running)}</b></span><button type="button" data-a="close">Продовжити</button><button type="button" data-a="quit">Вийти з гонки</button></div>` : ''}
      <div class="rm-tag" style="--c:${lvl.color}">${T.bonus ? '★ Бонус' : `№ ${T.i + 1}`} · ${esc(T.area)} · ${lvl.name}</div><h3>${esc(T.name)}</h3><p class="rm-about">${esc(T.about)}</p>
      <div class="rm-facts"><div><b>${km(T.len)}</b><span>коло</span></div>${rings ? `<div><b>${rings}</b><span>${plural(rings, 'кільце', 'кільця', 'кілець')} за коло</span></div>` : `<div><b>${bends}</b><span>${plural(bends, 'поворот', 'повороти', 'поворотів')}</span></div>`}${T.live ? `<div><b>${T.gates.length}</b><span>${plural(T.gates.length, 'чекпойнт', 'чекпойнти', 'чекпойнтів')}</span></div>` : ''}${snakes ? `<div><b>${snakes}</b><span>${plural(snakes, 'змійка', 'змійки', 'змійок')}</span></div>` : ''}<div><b>≈ ${top} хв</b><span>${lapsOf(T.laps)}</span></div></div>
      <div class="rm-place">${road}</div>
      <div class="rm-cars">${Object.keys(CARS_P).map((k) => `<button type="button" data-car="${k}" class="${k === S.car ? 'on' : ''}">${CAR_NAMES[k]}</button>`).join('')}</div>
      <div class="rm-times ${board?.on ? tab : 'own solo'}">${board?.on ? `<div class="rm-tabs">${tabs.map(([k, name]) => `<button type="button" data-tab="${k}" class="${k === tab ? 'on' : ''}">${name}</button>`).join('')}</div><div class="rm-all"><h4>Лідери · ${CAR_NAMES[S.car]}</h4>${board.html(T.id, S.car)}</div>` : ''}
        <div class="rm-own"><h4>Твої часи · ${CAR_NAMES[S.car]}</h4>${times}</div><div class="rm-road">${road}</div></div>
      <div class="rm-foot">${known(T) ? '' : `<button type="button" class="rm-warm ${warm(T) ? 'on' : ''}" data-a="warm" role="switch" aria-checked="${warm(T)}"><i></i><span>Спершу ознайомче коло<small>щоб побачити трасу, без рейтингу</small></span><kbd>Пробіл</kbd></button>`}
      <button type="button" class="rm-go" data-a="start" ${free ? '' : 'disabled'}>${!free ? `🔒 Відкриється після траси № ${T.i}` : S.trial ? `Старт · ${lapsOf(T.laps)}` : 'Ознайомче коло'} ${free ? '<kbd>Enter</kbd>' : ''}</button></div>`;
    info.scrollTop = down; board?.restore(info);
  }
  function show(t) { if (board?.on && t && t !== tab) { tab = t; render(); } }
  const turn = (d) => { const b = [...info.querySelectorAll('.rm-tabs button')].filter((e) => e.offsetParent); show(b[b.findIndex((e) => e.dataset.tab === tab) + d]?.dataset.tab); };
  function pick(id, fly = true) { if (!S.tracks.some((t) => t.id === id)) return; S.pick = id; info.scrollTop = 0; render(); if (fly) map.showRace(id); list.querySelector('.sel')?.scrollIntoView?.({ block: 'nearest' }); }
  const step = (d) => { const i = S.tracks.findIndex((t) => t.id === S.pick); pick(S.tracks[(i + d + S.tracks.length) % S.tracks.length].id); };
  function start() { const T = S.tracks.find((t) => t.id === S.pick); if (T && open(T.i)) on.start(T.id, warm(T)); }
  function flip() { const T = S.tracks.find((t) => t.id === S.pick); if (T && !known(T)) { said.set(T.id, !warm(T)); render(); } }
  const KEYS = { ArrowDown: () => step(1), ArrowUp: () => step(-1), KeyS: () => step(1), KeyW: () => step(-1), Enter: start, NumpadEnter: start, Space: flip, Escape: () => on.close(), KeyL: () => on.close(), KeyM: () => on.close(),
    ArrowLeft: () => turn(-1), ArrowRight: () => turn(1), KeyV: () => on.car(S.car === 'roadster' ? 'cybertruck' : 'roadster') };
  function onKey(e) { // the menu's own keys; the rest do nothing under it
    if (!isOpen || board?.key(e) || e.metaKey || e.ctrlKey || e.altKey || /^F\d+$/.test(e.code)) return;
    e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat || e.code.startsWith('Arrow')) KEYS[e.code]?.();
  }
  globalThis.addEventListener?.('keydown', onKey, true);
  root.addEventListener('click', (e) => {
    if (board?.click(e)) return; const b = e.target.closest?.('button'); if (!b || b.disabled) return; e.preventDefault(); b.blur();
    if (b.dataset.tab) show(b.dataset.tab); else if (b.dataset.id) pick(b.dataset.id); else if (b.dataset.car) on.car(b.dataset.car); else if (b.dataset.a === 'start') start(); else if (b.dataset.a === 'warm') flip(); else on[b.dataset.a]?.();
  });
  root.addEventListener('dblclick', (e) => { if (e.target.closest?.('[data-id]')) start(); });

  const menu = {
    get isOpen() { return isOpen; }, get picked() { return S?.pick ?? null; }, get car() { return S?.car ?? null; }, // the car chosen for the race: the player's own changes at the start only
    open(state, handlers) {
      S = { ...state }; on = handlers; isOpen = true; tab = 'all'; said = new Map(); board?.reset(); info.scrollTop = 0; render(); root.classList.add('on');
      map.close(); map.open({ race: S.pick, pad: pad() });
    },
    refresh(patch = {}) { if (!isOpen) return; Object.assign(S, patch); render(); },
    pick: (id) => { if (isOpen) pick(id); },
    close() { if (!isOpen) return; isOpen = false; root.classList.remove('on'); if (map.racing) map.close(); },
    dispose() { globalThis.removeEventListener?.('keydown', onKey, true); root.remove(); },
  };
  return menu;
}
