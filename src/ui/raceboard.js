// Everybody's table of a circuit, for the race menu and the finish card: the ten best with one car, the player's own row marked (added below when he is
// farther down), and under it his name – a field to write himself in, or the name with a way to change it. Texts and markup; the data are
// game/races/online.js's. It has no element of its own: the owner puts html() into his, and hands over the clicks and keys that fall into it.
//   createRaceBoard({ online, onChange }) -> panel       onChange(): something is different, draw again
//     panel.on (there is a table at all), panel.html(track, car) -> html, panel.restore(root) after it is drawn: the caret back in the field
//     panel.key(e) -> bool      a key for the field: true, the owner keeps his hands off it        panel.click(e) -> bool    the same for a click
//     panel.place(track, car) -> n | null      where the player is      panel.reset()   nothing typed, nothing said
//     panel.tell(why)     what became of a race that was sent by itself (online.js: why; 'slow': longer than a record of it goes); the net is told by online.state
//   nth(n) -> '4-те' (місце)
import { clock } from '../game/races/run.js';
import { NAME_MAX } from '../game/races/online.js';
import { track as report } from '../analytics.js';

const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const nth = (n) => `${n}-${n % 100 > 10 && n % 100 < 20 ? 'те' : n % 100 === 40 ? 'ве' : ['те', 'ше', 'ге', 'тє', 'те', 'те', 'те', 'ме', 'ме', 'те'][n % 10]}`;
const SAY = {
  short: 'Закоротко: треба щонайменше 2 літери.', long: `Задовго: щонайбільше ${NAME_MAX} літер.`, chars: 'Можна літери, цифри, пробіл, крапку, дефіс і апостроф.',
  rude: 'Таке ім’я не підійде. Спробуй інше.', ad: 'Схоже на рекламу. Спробуй інше ім’я.', taken: 'Це ім’я вже зайняте.', limit: 'Забагато спроб. Спробуй ще раз за годину.',
  busy: 'Зараз не вдалося перевірити ім’я. Результат збережено – спробуй трохи згодом.', net: 'Немає зв’язку з таблицею. Результат збережено – спробуй трохи згодом.',
  run: 'Сервер не прийняв цей заїзд.', slow: 'Ця гонка тривала понад годину – такі до таблиці не потрапляють.', old: 'Траса вже змінилася. Онови сторінку.', auth: 'Твоїх результатів уже немає в таблицях. Щоб повернутися, впиши ім’я ще раз.', other: 'В іншій вкладці гри ім’я вже інше.',
};

export function createRaceBoard({ online, onChange }) {
  let open = false, sure = false, busy = '', text = '', say = '', free = [], caret = -1, held = null, whose = null; // held: the button that has the focus; whose: online.who when the form was opened
  const reset = () => { open = sure = false; text = say = ''; free = []; caret = -1; };
  async function submit(name) {
    if (busy || !name.trim()) return; text = name; busy = 'Перевіряємо ім’я…'; say = ''; free = []; onChange();
    const first = !online.name, r = (first ? await online.send(name) : await online.rename(name, whose)) ?? { ok: false, why: 'net' }; busy = ''; report('race_name', { ok: r.ok, why: r.why ?? '', first });
    if (r.ok || r.why === 'other' || (first && online.name)) { reset(); tell(r.why); } else { say = SAY[r.why] ?? SAY.busy; free = r.free ?? []; if (caret < 0) caret = text.length; } onChange(); // (refused: the field has the keys again, whatever pressed the button)
  }
  function tell(why) { say = why && why !== 'net' && why !== 'busy' ? SAY[why] ?? '' : ''; }
  const form = () => `<div class="rb-form"><label><span>${online.name ? 'Нове ім’я' : 'Запиши себе в таблицю'}</span><input type="text" maxlength="${NAME_MAX}" placeholder="Твоє ім’я" value="${esc(text)}" autocomplete="nickname" spellcheck="false" ${busy ? 'disabled' : ''}></label>
    <button type="button" data-b="save" ${busy ? 'disabled' : ''}>${online.name ? 'Змінити' : 'Записати'}</button>${online.name ? '<button type="button" class="flat" data-b="cancel">Скасувати</button>' : ''}
    <p class="${say ? 'bad' : ''}">${busy ? busy : say ? esc(say) : online.name ? 'Ім’я зміниться на всіх твоїх результатах.' : 'Ім’я, авто, час і запис заїзду побачать усі гравці.'}</p>
    ${free.length ? `<div class="rb-free">Вільні: ${free.map((f) => `<button type="button" data-free="${esc(f)}">${esc(f)}</button>`).join('')}</div>` : ''}
    ${online.name && !busy ? (sure ? '<p>Ім’я й усі твої результати зникнуть з таблиць. <button type="button" class="flat bad" data-b="gone">Так, прибрати</button> <button type="button" class="flat" data-b="stay">Ні</button></p>' : '<button type="button" class="flat" data-b="forget">Прибрати мене з таблиць</button>') : ''}</div>`;
  const row = (r, place) => `<li class="${r.me ? 'me' : ''}"><span>${place}</span><i>${esc(r.name)}</i><b>${clock(r.t)}</b></li>`;
  function html(track, car) {
    if (open && !busy && online.who !== whose) reset(); // (another tab has renamed him, or he has left there)
    const b = online.board(track, car), wait = online.state === 'wait', mine = b?.me;
    const list = !b ? `<p class="rb-none">${wait ? 'Завантажуємо таблицю…' : online.state === 'lost' ? `Таблиця зараз недоступна.${online.waiting ? ' Твій результат збережено – надішлемо його згодом.' : ''}` : ''}</p>`
      : !b.n ? '<p class="rb-none">Поки порожньо – перше місце вільне.</p>'
        : `<ol>${b.top.map((r, i) => row(r, i + 1)).join('')}${mine && mine.place > b.top.length ? `<li class="gap">…</li>${row({ name: online.name, t: mine.t, me: true }, mine.place)}` : ''}</ol>`;
    const late = online.waiting && online.name ? (wait ? 'Надсилаємо твій результат… · ' : online.state === 'lost' ? 'Немає зв’язку: результат збережено, надішлемо згодом · ' : '') : '';
    const asks = online.name ? open : online.waiting || busy, foot = asks ? form() : online.name ? `<p class="rb-me">${late || (mine ? `${mine.place === 1 ? '🏆 Перше місце' : `Твоє місце – ${nth(mine.place)}`} з ${b.n} · ` : '')}<b>${esc(online.name)}</b> <button type="button" class="flat" data-b="edit">змінити ім’я</button></p>`
      : '<p class="rb-me">Фінішуй гонку – і запишеш у таблицю своє ім’я.</p>';
    return `<div class="rb">${list}${say && !asks ? `<p class="rb-me bad">${esc(say)}</p>` : ''}${foot}</div>`;
  }
  const field = (e) => e.target?.closest?.('.rb-form input') ?? null;
  return {
    get on() { return online.on; }, html, reset, tell, place: (track, car) => online.board(track, car)?.me?.place ?? null,
    key(e) {
      if (busy && !e.metaKey && !e.ctrlKey && !e.altKey && !/^(Escape|Tab|F\d+)$/.test(e.code)) { e.preventDefault(); e.stopImmediatePropagation(); return true; } // (Enter once more, out of impatience, is not «race again»)
      if (e.target?.closest?.('.rb button') && /^(Enter|NumpadEnter|Space|Tab)$/.test(e.code)) { e.stopImmediatePropagation(); return true; } // (Tab to the button, then Enter: the browser clicks it)
      const f = field(e); if (!f) return false;
      e.stopImmediatePropagation(); if (e.code === 'Enter' || e.code === 'NumpadEnter') { e.preventDefault(); if (!e.repeat && !e.isComposing) submit(f.value); } else if (e.code === 'Escape') { e.preventDefault(); f.blur(); if (open) { reset(); onChange(); } }
      return true;
    },
    click(e) {
      const b = e.target.closest?.('.rb button'); if (!b) return !!e.target.closest?.('.rb-form'); e.preventDefault(); const a = b.dataset.b;
      if (b.dataset.free) submit(b.dataset.free); else if (a === 'save') submit(b.closest('.rb-form').querySelector('input').value);
      else if (a === 'edit') { reset(); open = true; text = online.name; whose = online.who; caret = text.length; onChange(); } else if (a === 'cancel') { reset(); onChange(); } else if (a === 'forget' || a === 'stay') { sure = a === 'forget'; onChange(); }
      else if (a === 'gone') { busy = 'Прибираємо…'; onChange(); online.forget(whose).then((r) => { busy = ''; reset(); if (!r.ok) { open = r.why !== 'other'; whose = online.who; say = open ? 'Не вийшло: немає зв’язку. Спробуй ще раз.' : SAY.other; } onChange(); }); }
      return true;
    },
    // the owner draws anew while somebody types or goes from button to button: what is in the field, the caret and the focus stay
    save(root) { const a = root.ownerDocument?.activeElement, b = root.contains?.(a) ? a.closest('.rb button') : null; held = b && (b.dataset.b ? `[data-b="${b.dataset.b}"]` : `[data-free="${b.dataset.free}"]`); const f = root.querySelector?.('.rb-form input'); if (f && !f.disabled) { text = f.value; caret = f === f.ownerDocument.activeElement ? f.selectionStart : -1; } }, // (while the name is looked at the caret waits)
    restore(root) { if (held) root.querySelector?.(`.rb ${held}`)?.focus({ preventScroll: true }); const f = root.querySelector?.('.rb-form input'); if (f && caret >= 0 && !f.disabled) { f.focus({ preventScroll: true }); f.setSelectionRange(caret, caret); } if (f && (caret >= 0 || sure)) f.closest('.rb-form').scrollIntoView?.({ block: 'nearest' }); },
  };
}
