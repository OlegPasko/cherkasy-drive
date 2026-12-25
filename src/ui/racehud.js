// What a street race shows on the screen (src/game/races.js): the lap, the clock and the times to beat on the left, the
// next turn with its distance and street at the top (green while the speed is right for it, red when it is too much), the
// gap to the best lap at every checkpoint, the countdown, the warnings, the veil between places, the card at the finish and
// the side card that offers the first lap to somebody who has never raced. Texts and styles only, no game state.
//   createRaceHud({ hud, board?, container = document.body }) -> view     hud: src/ui/hud.js (root, mission.banner); board: ui/raceboard.js, everybody's times on the finish card
//     view.show({ name, laps, gates, trial (a lap that does not count), best (lap s | null), record (race s | null), keys }), view.hide()
//       a race of one lap counts its checkpoints (gates of them) instead
//     view.set({ time, lap, lapTime, best, way, gate (the next checkpoint's index) })   per frame
//     view.turn({ dist, ang, to, weave, word } | null, k)   the next turn, or the chicane { n, side }, or in a flight what `word` says (the arrow toward it); k: the car's speed over what the road ahead allows
//     view.lap(i, time, best)   a finished lap in the list;   view.split(d | null, text?)   the gap at a checkpoint
//     view.keys(html)   the keys at the bottom
//     view.warn(text | null, strong?), view.count(3 | 2 | 1 | 'go' | null), view.cover(null | { title, sub })
//     view.result(data | null, on)   the card at the finish: data as races.js makes it (see below), on(action) 'again' | 'next' | 'menu' | 'free'
//     view.board()   the leaders on the card are different now
//     view.invite({ onGo, onClose } | null)   view.cardOpen
//   bend(ang) -> svg path data of the turn arrow (up, then round by ang degrees, + right)     snake({ n, side }) -> the same for a
//     chicane of n barriers, the first on the left (side -1) or on the right     shortStreet(name)
import { clock, signed } from '../game/races/run.js';

const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const shortStreet = (n) => String(n || '').replace(/^вулиця\s+|\s+вулиця$/g, '');
export const CAR_NAMES = { cybertruck: 'Cybertruck', roadster: 'Roadster' };

export function bend(ang) {
  const a = Math.min(215, Math.abs(ang)) * Math.PI / 180, side = ang < 0 ? -1 : 1, R = Math.abs(ang) > 120 ? 9 : 12, y0 = Math.abs(ang) > 120 ? 2 : 5, P = [[0, 24], [0, y0]], f = (v) => +v.toFixed(1);
  for (let k = 1, n = Math.max(1, Math.round(a / 0.2)); k <= n; k++) { const q = a * k / n; P.push([side * (R - R * Math.cos(q)), y0 - R * Math.sin(q)]); }
  const [x, y] = P.at(-1), hx = side * Math.sin(a), hy = -Math.cos(a), L = Math.abs(ang) < 1 ? 14 : 6; P.push([x + hx * L, y + hy * L]);
  const [ex, ey] = P.at(-1), tip = (d, o) => `${f(ex + hx * d - hy * o)} ${f(ey + hy * d + hx * o)}`;
  return { line: `M${P.map((p) => p.map(f).join(' ')).join('L')}`, head: `M${tip(11, 0)}L${tip(-2, 9)}L${tip(-2, -9)}Z` };
}

export function snake({ n = 3, side = -1 }) {
  const f = (v) => +v.toFixed(1), P = Array.from({ length: 25 }, (_, i) => [-side * 11 * Math.sin(i / 24 * n * Math.PI), 25 - 29 * i / 24]);
  return { line: `M${P.map((p) => p.map(f).join(' ')).join('L')}L0 -7`, head: 'M0 -20L10 -5L-10 -5Z' };
}

export function createRaceHud({ hud, board = null, container = globalThis.document?.body }) {
  const doc = container.ownerDocument, make = (cls, html, parent) => { const e = doc.createElement('div'); e.className = cls; e.innerHTML = html; parent.appendChild(e); return e; };
  const root = make('race off', `
    <div class="rc-left"><div class="rc-name"></div>
      <div class="rc-lap"><span>КОЛО</span><b></b><i></i></div><div class="rc-time"></div>
      <div class="rc-row"><span>це коло</span><b class="now"></b></div><div class="rc-row"><span>найшвидше коло</span><b class="best"></b></div><div class="rc-row total"><span>рекорд гонки</span><b class="rec"></b></div>
      <div class="rc-way"><i></i></div><ol class="rc-laps"></ol></div>
    <div class="rc-turn"><svg viewBox="-34 -22 68 50" width="92" height="68"><path class="l"/><path class="h"/></svg><div><b></b><span></span></div></div>
    <div class="rc-split"></div><div class="rc-warn"></div><div class="rc-keys"></div>`, hud?.root ?? container);
  const count = make('rc-count', '', container), cover = make('race-cover', '<div><small></small><b></b></div>', container), card = make('race-card', '', container), side = make('race-invite', '', container);
  const $ = (q) => root.querySelector(q), el = { name: $('.rc-name'), word: $('.rc-lap span'), lap: $('.rc-lap b'), of: $('.rc-lap i'), time: $('.rc-time'), now: $('.now'), best: $('.best'), rec: $('.rec'), way: $('.rc-way i'), laps: $('.rc-laps'), turn: $('.rc-turn'), tl: $('.rc-turn .l'), th: $('.rc-turn .h'), td: $('.rc-turn b'), ts: $('.rc-turn span'), split: $('.rc-split'), warn: $('.rc-warn'), keys: $('.rc-keys') };
  const last = new Map(), text = (e, t) => { if (last.get(e) !== t) { last.set(e, t); e.textContent = t; } }, cls = (e, c, on) => { if (e.classList.contains(c) !== on) e.classList.toggle(c, on); };
  let turnKey = '', splitT = 0, onCard = null, shown = null, born = 0, bestLap = null, one = 0; // one: how many checkpoints a race of a single lap has

  // the finish card owns the keys while it is up
  const KEYS = { Enter: 'again', NumpadEnter: 'again', KeyN: 'next', KeyL: 'menu', Escape: 'free' };
  function act(a) { if (onCard && card.querySelector(`[data-a="${a}"]`)) { const f = onCard; view.result(null); f(a); } }
  function onKey(e) {
    if (onCard && board?.key(e)) return;
    if (!onCard || hud?.map?.isOpen || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !KEYS[e.code]) return; // (the city map over the card takes its keys first, and may be closed by them)
    e.preventDefault(); e.stopImmediatePropagation();
    if (!e.repeat && performance.now() - born > 500) act(card.dataset.enter && KEYS[e.code] === 'again' ? card.dataset.enter : KEYS[e.code]);
  }
  globalThis.addEventListener?.('keydown', onKey, true);
  card.addEventListener('click', (e) => { if (board?.click(e)) return; const b = e.target.closest?.('[data-a]'); if (b) { e.preventDefault(); act(b.dataset.a); } });
  for (const e of [card, side]) for (const t of ['mousedown', 'pointerdown', 'wheel']) e.addEventListener(t, (q) => q.stopPropagation());

  const view = {
    get cardOpen() { return !!onCard; },
    show({ name, laps, gates = 0, trial = false, best = null, record = null, keys = '' }) {
      one = laps === 1 && !trial ? gates : 0; root.classList.toggle('one', !!one);
      text(el.name, name); text(el.word, trial ? 'ОЗНАЙОМЧЕ КОЛО' : one ? 'ЧЕКПОЙНТ' : 'КОЛО'); text(el.of, trial ? '' : `/${one || laps}`); el.laps.replaceChildren(); bestLap = best; root.classList.toggle('trial', trial);
      text(el.best, clock(best)); text(el.rec, clock(record)); el.keys.innerHTML = keys; view.warn(null); view.split(null); view.turn(null); root.classList.remove('off');
    },
    hide() { root.classList.add('off'); view.count(null); view.warn(null); view.split(null); },
    set({ time, lap, lapTime, best, way, gate = 0 }) {
      text(el.lap, String(one ? Math.min(one, gate + 1) : lap)); text(el.time, clock(time)); text(el.now, clock(lapTime)); if (best !== undefined) text(el.best, clock(best));
      el.way.style.transform = `scaleX(${Math.min(1, Math.max(0, way)).toFixed(4)})`;
      if (splitT > 0 && performance.now() > splitT) view.split(null);
    },
    turn(t, k = 0) {
      cls(el.turn, 'off', !t); if (!t) { turnKey = ''; return; }
      const far = !t.word && t.dist > 330, wind = !far && t.weave, ang = far || wind ? 0 : Math.round(t.ang / 15) * 15 || (t.word ? 0 : t.ang < 0 ? -15 : 15), key = wind ? `z${wind.n}${wind.side}` : `${ang}`;
      if (key !== turnKey) { turnKey = key; const p = wind ? snake(wind) : bend(ang); el.tl.setAttribute('d', p.line); el.th.setAttribute('d', p.head); }
      cls(el.turn, 'far', far); cls(el.turn, 'warm', !far && k > 0.98 && k <= 1.12); cls(el.turn, 'hot', !far && k > 1.12);
      text(el.td, t.word ? `${Math.round(t.dist / 10) * 10} м` : t.dist < 8 ? (wind ? 'змійка' : 'поворот') : `${Math.round(t.dist / 10) * 10} м`); text(el.ts, t.word ? t.word : far ? '' : wind ? (t.dist < 8 ? '' : 'змійка') : shortStreet(t.to));
    },
    lap(i, time, best) {
      if (best) { bestLap = time; for (const li of el.laps.children) li.classList.remove('best'); }
      const li = doc.createElement('li'); li.innerHTML = `<span>${i}</span><b>${clock(time)}</b>`; if (best) li.className = 'best'; el.laps.appendChild(li); text(el.best, clock(bestLap));
    },
    split(d, label = '') {
      cls(el.split, 'on', d !== null || !!label); splitT = 0; if (d === null && !label) return;
      el.split.innerHTML = `${label ? `<small>${esc(label)}</small>` : ''}${d === null ? '' : `<b class="${d <= 0 ? 'good' : 'bad'}">${signed(d)}</b>`}`; splitT = performance.now() + 2600;
    },
    keys(html) { el.keys.innerHTML = html; },
    warn(t, strong = false) { cls(el.warn, 'on', !!t); cls(el.warn, 'strong', !!t && strong); if (t) text(el.warn, t); },
    count(n) {
      count.classList.remove('on', 'go'); if (n === null) return;
      count.textContent = n === 'go' ? 'ГАЗ!' : String(n); void count.offsetWidth; count.classList.add('on'); if (n === 'go') count.classList.add('go');
    },
    cover(v) { if (v) { cover.querySelector('b').textContent = v.title ?? ''; cover.querySelector('small').textContent = v.sub ?? ''; } cover.classList.toggle('on', !!v); },
    board() { const e = card.querySelector('.rr-board div'); if (!e || !shown) return; board.save(e); e.innerHTML = board.html(shown.track, shown.car); board.restore(e); },
    // data: { trial, title, track (id), car, time, laps [s], best (index of the best lap), place, record, before, lapRecord, opened (the circuit this finish has opened | null), all (the last of the ten is raced: the hidden ones are open), crown (and those too), bonus (it is one of those), reward, list [{ t, lap }], next (name | null), number (its number) }
    result(d, on = null) {
      onCard = d ? on : null; shown = d; card.classList.toggle('on', !!d); if (!d) return;
      view.split(null); born = performance.now(); card.dataset.enter = d.trial ? 'next' : '';
      const btn = (a, key, t, main = false) => `<button type="button" data-a="${a}" class="${main ? 'main' : ''}">${esc(t)} <kbd>${key}</kbd></button>`;
      if (d.trial) card.innerHTML = `<div class="rr-box" role="dialog" aria-label="Ознайомче коло пройдено"><div class="rr-tag">ОЗНАЙОМЧЕ КОЛО ПРОЙДЕНО · ${esc(CAR_NAMES[d.car])}</div><div class="rr-time">${clock(d.time)}</div>
        <p>Тепер справжня гонка: 3 кола на час. Дійдеш до фінішу – відкриється траса № 2, і так до десятої. Найкращі результати потрапляють у твій рейтинг, окремо для кожного авто.</p>
        <div class="rr-btns">${btn('next', 'Enter', 'Гонка, 3 кола', true)}${btn('menu', 'L', 'Усі траси')}${btn('free', 'Esc', 'Вільна їзда')}</div></div>`;
      else {
        const off = d.time - d.list[0].t, sec = (v) => `${Math.abs(v).toFixed(2).replace('.', ',')} с`; // (the list has this race in it)
        const say = d.record ? (d.before === null ? 'Твій перший рекорд на цій трасі' : `Новий рекорд! Швидше на ${sec(d.before - d.time)}`) : clock(d.time) === clock(d.before) ? 'Повтор рекорду. Сота в соту' : d.place ? `${d.place}-й результат · до рекорду ${sec(off)}` : `До рекорду ${sec(off)}`;
        card.innerHTML = `<div class="rr-box ${board?.on ? 'wide' : ''}" role="dialog" aria-label="Фініш"><div class="rr-tag">ФІНІШ · ${esc(d.title)} · ${esc(CAR_NAMES[d.car])}</div><div class="rr-time ${d.record ? 'rec' : ''}">${clock(d.time)}</div>
          <p class="rr-say">${esc(say)}${d.lapRecord && d.laps.length > 1 && !(d.record && d.before === null) ? ' · найшвидше коло!' : ''}${d.reward ? ` · +${d.reward} ₴` : ''}</p>${d.all ? '<p class="rr-open">🏆 Усі 10 трас пройдено!</p><p class="rr-open sky">🎁 Сюрприз! Відкрито ще 5 гонок: три з польотом над містом і дві у потоці машин</p>' : d.crown ? '<p class="rr-open">🏆 Усі 15 трас позаду. Черкаси твої!</p>' : d.opened ? `<p class="rr-open">🔓 Відкрито трасу № ${d.number} – ${esc(d.next)}</p>` : ''}
          <div class="rr-cols ${d.laps.length > 1 ? '' : 'one'}">${d.laps.length > 1 ? `<div><h4>Кола</h4><ol>${d.laps.map((t, i) => `<li class="${i === d.best ? 'best' : ''}"><span>${i + 1}</span><b>${clock(t)}</b></li>`).join('')}</ol></div>` : ''}
            <div><h4>Твої часи${board?.on ? '' : ` · ${esc(CAR_NAMES[d.car])}`}</h4><ol>${d.list.slice(0, 5).map((r, i) => `<li class="${i + 1 === d.place ? 'me' : ''}"><span>${i + 1}</span><b>${clock(r.t)}</b>${d.laps.length > 1 ? `<em>${board?.on ? 'коло' : 'найшвидше коло'} ${clock(r.lap)}</em>` : ''}</li>`).join('')}</ol></div>${board?.on ? `<div class="rr-board"><h4>Лідери · ${esc(CAR_NAMES[d.car])}</h4><div>${board.html(d.track, d.car)}</div></div>` : ''}</div>
          <div class="rr-btns">${btn('again', 'Enter', 'Ще раз', true)}${d.next ? btn('next', 'N', `Далі: ${d.next}`) : ''}${btn('menu', 'L', 'Усі траси')}${btn('free', 'Esc', 'Вільна їзда')}</div></div>`;
      }
    },
    invite(o) {
      side.classList.toggle('on', !!o); if (!o) return;
      side.innerHTML = `<button class="ri-x" type="button" title="Пізніше">✕</button><div class="ri-tag">НОВЕ</div><b>🏁 Гонки містом</b>
        <p>10 трас на перекритих вулицях Черкас – від Митниці до крутих узвозів. Почни з найпростішої – одне ознайомче коло без рейтингу.</p><button class="ri-go" type="button"><kbd>L</kbd> Спробувати</button>`;
      side.querySelector('.ri-go').onclick = (e) => { e.preventDefault(); o.onGo?.(); }; side.querySelector('.ri-x').onclick = (e) => { e.preventDefault(); o.onClose?.(); };
    },
    dispose() { globalThis.removeEventListener?.('keydown', onKey, true); for (const e of [root, count, cover, card, side]) e.remove(); },
  };
  return view;
}
