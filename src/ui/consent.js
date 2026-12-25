// The consent card on the loading screen: the main keys, and the terms the player accepts by starting (an entertainment
// game, toy people and cars not modelled on real residents, toy crashes, the city from open data with nothing military
// and nothing live, not for navigation or safety). It shows while the city loads, so it costs no waiting; the button
// unlocks when the game is ready; any key or a click anywhere starts it then (a press during the load starts it as soon as
// it is ready). Keys are matched by e.code everywhere in the game, so the layout (Cyrillic or Latin) does not matter. Acceptance is stored per TERMS version, so a returning player skips it until the
// terms change. The keys card in the game (H) stays the full list.
//   showConsent({ overlay }) -> { accepted: Promise<void>, ready(), needed: bool }
//     overlay: the #loading element (its .msg keeps the load progress); ready() enables the button and any key / click
import './consent.css';

const KEY = 'cherkasy.consent', TERMS = 2; // 2: a name in the races' table
const KEYS = [
  ['W A S D', 'їзда'], ['Shift', 'тримай – злетіти'], ['Space', 'ручник, у польоті – вгору'], ['F', 'сигнал'],
  ['C', 'камера'], ['M', 'мапа міста'], ['B', 'застряг – на старт'], ['H', 'усі клавіші'],
];
const POINTS = [
  'Це розважальна гра – щоб відпочити й роздивитися місто. Усе, що в ній відбувається, вигадане.',
  'Люди, авто, пасажири й події навмисно іграшкові й не зображують жодних реальних мешканців міста. Будь-які збіги випадкові.',
  'У грі бувають аварії, погоні й збиті іграшкові пішоходи – без реалістичної крові. Якщо для вас чи вашої дитини це неприйнятно, будь ласка, не запускайте гру.',
  'Місто спрощене й зібране з відкритих даних OpenStreetMap. У грі немає військових об’єктів, реальної обстановки чи подій у реальному часі, тож вона не годиться ні для навігації, ні для рішень про безпеку. Під час тривоги – в укриття, а не в гру.',
  'Не повторюйте побачене на справжніх дорогах: там – Правила дорожнього руху.',
  'Гра працює у вашому браузері, без жодних реєстрацій. Прогрес (гроші, місце авто) зберігається лише в ньому, а ми отримуємо тільки анонімну статистику Google Analytics. Якщо ж ви самі впишете ім’я в таблицю гонок, воно й записи ваших заїздів зберігатимуться на сервері, і їх бачитимуть усі. Прибрати їх можна там само, будь-коли.',
];

const kbd = (k) => k.split(' ').map((w) => `<kbd>${w}</kbd>`).join('');

export function showConsent({ overlay }) {
  let stored = null;
  try { stored = +localStorage.getItem(KEY); } catch { /* storage off: ask every time */ }
  if (!overlay || stored >= TERMS) return { accepted: Promise.resolve(), ready() {}, needed: false };

  const card = overlay.ownerDocument.createElement('div');
  card.className = 'consent';
  card.innerHTML = `
    <div class="c-keys">${KEYS.map(([k, t]) => `<div class="r"><span class="k">${kbd(k)}</span><span>${t}</span></div>`).join('')}</div>
    <div class="c-terms"><h4>Запускаючи гру, ви погоджуєтесь, що:</h4><ul>${POINTS.map((p) => `<li>${p}</li>`).join('')}</ul></div>
    <button type="button" disabled>Завантаження…</button>
    <div class="c-next">Натисніть будь-яку клавішу або клацніть, щоб почати: починаючи гру, ви даєте згоду з цими умовами.<br>
      Розкладка не важлива – кирилиця теж працює. У грі <kbd>H</kbd> покаже всі клавіші керування.</div>
    <div class="c-foot">Відкритий код, GNU AGPL-3.0</div>`;
  overlay.classList.add('with-consent');
  overlay.querySelector('.bar')?.after(card);
  const btn = card.querySelector('button');

  let go, isReady = false, wanted = false, done = false;
  const accepted = new Promise((r) => { go = r; });
  const accept = () => {
    if (done) return;
    if (!isReady) { wanted = true; btn.textContent = 'Запуск…'; return; }
    done = true;
    try { localStorage.setItem(KEY, String(TERMS)); } catch { /* storage off */ }
    removeEventListener('keydown', onKey, true);
    overlay.removeEventListener('click', accept);
    go();
  };
  // any key starts, but browser shortcuts (Cmd+R, Ctrl+Shift+I, F5, F12, Tab focus) and bare modifiers stay theirs;
  // the starting key is swallowed so it does not also act in the game
  const onKey = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || /^(Meta|Control|Alt|OS|Tab|F\d+)/.test(e.code)) return;
    e.preventDefault(); e.stopImmediatePropagation(); accept();
  };
  overlay.addEventListener('click', accept);
  addEventListener('keydown', onKey, true);
  return {
    accepted, needed: true,
    ready() {
      isReady = true;
      if (wanted) return accept();
      btn.disabled = false; btn.textContent = 'Погоджуюсь – поїхали';
      overlay.classList.add('ready');
      btn.focus({ preventScroll: true });
    },
  };
}
