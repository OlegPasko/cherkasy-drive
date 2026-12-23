// The «Графіка» panel (G, or its chip in the top row): one graphics level for everything and, under it, the groups of
// settings a player can set apart from it (render/graphics.js). It floats on the left while the game runs on, so every
// click shows at once, with the frame rate beside it; under 45 frames a second it says what holds the game back – the
// processor or the graphics card – and which rows help with that (and on a chip built into the processor, how to give the
// browser a laptop's other card). The last button copies one line about the machine and
// the frame rate, for a player who writes to us that the game is slow.
//
//   createGraphicsPanel({ container, graphics, device, setLevel, setGroup, setAuto, getStats?, feedbackUrl?, reload?, onOpen? }) -> panel
//     container     the HUD root (F2 hides the panel with it)
//     graphics      createGraphicsSettings' object: read only here
//     device        render/gpuinfo.js deviceInfo
//     setLevel(q), setGroup(group, q), setAuto()   what the clicks do (main.js: the ctx setters)
//     getStats() -> { cpuBound, dpr, calls, triangles, work (JS ms a frame) }   for the tip and the copied line
//     panel.isOpen, open(), close(), toggle()
//     panel.update()      once per running frame: the frame rate (not called while the game is paused)
//     panel.refresh()     after a change from elsewhere (F9, an automatic step)
//     panel.report()      the line the copy button takes
//     panel.dispose()
// The styles are in graphicspanel.css (main.js imports it: node tests load this file without a css loader).
import { GROUPS, LEVELS, LEVEL_NAMES } from '../render/graphics.js';

const SHORT = { min: 'мінімум', low: 'менше', medium: 'середньо', high: 'повністю' };
const FRAMES = 240, WINDOW = 1000, SHOW_MS = 500, SLOW = 45;
const TIPS = {
  cpu: 'Стримує процесор: найбільше дадуть «Дальність огляду», «Деталі міста», «Машини й люди».',
  gpu: 'Стримує відеокарта: найбільше дадуть «Чіткість», «Ефекти», «Тіні».',
  two: ' Ноутбук має ще одну, потужнішу? Параметри Windows → Дисплей → Графіка → браузер → «Висока продуктивність».',
  ok: 'Кожну зміну видно одразу. Рядки можна міняти окремо від рівня.',
  auto: 'Авто: гра сама обирає рівень і знижує його, якщо гальмує.',
};
const COPY = 'Скопіювати дані для відгуку';
const INTEGRATED = /intel(?!.*\barc [ab]\d)|radeon(?!.*\b(rx|pro|hd|r9)\b)/i;
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// 'Chrome 143, Windows' out of a user agent string
export function browserName(ua = '') {
  const b = /(Edg|OPR|Firefox|SamsungBrowser|Chrome)\/(\d+)/.exec(ua.replace(/Chrome\/\d+(?=.*(?:Edg|OPR)\/)/, '')) ?? /(Version)\/(\d+)/.exec(ua);
  const os = /Windows|CrOS|Android|iPhone|iPad|Mac OS X|Linux/.exec(ua)?.[0] ?? '';
  const name = { Edg: 'Edge', OPR: 'Opera', Version: 'Safari' }[b?.[1]] ?? b?.[1];
  return [name && `${name} ${b[2]}`, os === 'Mac OS X' ? 'macOS' : os].filter(Boolean).join(', ') || 'невідомий браузер';
}

export function createGraphicsPanel({ container, graphics, device = {}, setLevel, setGroup, setAuto, getStats = () => ({}), feedbackUrl = '',
  reload = () => globalThis.location?.reload(), onOpen = null }) {
  const doc = container.ownerDocument;
  const el = doc.createElement('div');
  el.className = 'gfx';
  const seg = (g) => LEVELS.map((q) => `<button type="button" data-group="${g}" data-q="${q}" title="${SHORT[q]}"></button>`).join('');
  el.innerHTML = `<header><h4>ГРАФІКА</h4><span class="fps"></span><button type="button" class="x" data-act="close" title="Закрити (G)">✕</button></header>
    <div class="lv"><button type="button" data-act="auto">Авто</button>${LEVELS.map((q) => `<button type="button" data-level="${q}">${cap(LEVEL_NAMES[q])}</button>`).join('')}</div>
    <div class="rows">${Object.entries(GROUPS).map(([g, { name, hint, reload }]) => `<div class="r" data-row="${g}"><span class="n">${name}${hint ? `<small>${hint}</small>` : ''}${reload ? '<button type="button" class="re" data-act="reload">оновити сторінку ↻</button>' : ''}</span>
      <span class="s">${seg(g)}</span><span class="v"></span></div>`).join('')}</div>
    <p class="tip"></p>
    <footer><span class="hw">${esc([device.gpu, device.cores && `${device.cores} ядер`, device.mem && `${device.mem} ГБ`].filter(Boolean).join(' · '))}</span>
      <button type="button" data-act="copy" title="Відеокарта, екран, налаштування й кадри за секунду одним рядком">${COPY}</button>
      ${feedbackUrl ? `<a href="${esc(feedbackUrl)}" target="_blank" rel="noopener">✈ Відгук у боті</a>` : ''}</footer>`;
  container.appendChild(el);
  const $ = (q) => el.querySelector(q);
  const fpsEl = $('.fps'), tip = $('.tip'), copy = $('[data-act="copy"]');

  let isOpen = false, last = 0, shownAt = 0, n = 0, fps = 0, low = 0, copied = 0;
  const T = new Float32Array(FRAMES);
  const texturesAtLoad = graphics.of('textures');

  function refresh() {
    for (const b of el.querySelectorAll('[data-level]')) b.classList.toggle('on', b.dataset.level === graphics.level);
    $('[data-act="auto"]').classList.toggle('on', graphics.by === 'auto');
    for (const row of el.querySelectorAll('[data-row]')) {
      const g = row.dataset.row, q = graphics.of(g), at = LEVELS.indexOf(q);
      row.classList.toggle('own', g in graphics.custom);
      row.querySelector('.v').textContent = SHORT[q];
      row.querySelectorAll('[data-q]').forEach((b, i) => b.classList.toggle('on', i <= at));
    }
    el.classList.toggle('stale', graphics.of('textures') !== texturesAtLoad); // the textures wait for a reload
    say();
  }
  function say() {
    const s = getStats(), cpu = s.cpuBound || s.work * fps > 800; // (most of each frame is the page's own work)
    tip.textContent = !(fps > 0 && fps < SLOW) ? TIPS[graphics.by === 'auto' ? 'auto' : 'ok'] : cpu ? TIPS.cpu : TIPS.gpu + (INTEGRATED.test(device.gpu) ? TIPS.two : '');
  }
  function measure() { // the last second's frame rate, and the worst frames' (1 %) of the last 240
    let t = 0, k = 0;
    const have = Math.min(n, FRAMES);
    while (k < have && t < WINDOW) t += T[(n - 1 - k++) % FRAMES];
    fps = k ? 1000 * k / t : 0;
    const worst = Array.from(T.subarray(0, have)).sort((a, b) => b - a);
    low = have ? 1000 / worst[Math.floor(have * 0.01)] : 0;
  }
  function update() {
    if (!isOpen) return;
    const now = performance.now(), d = now - last;
    last = now;
    if (!(d > 0 && d < 2000)) return; // a pause, not a frame
    T[n++ % FRAMES] = d;
    if (now - shownAt < SHOW_MS) return;
    shownAt = now;
    measure();
    fpsEl.textContent = `${Math.round(fps)} к/с`;
    fpsEl.dataset.s = fps >= 50 ? 'good' : fps >= 30 ? 'fair' : 'bad';
    say();
    if (copied && now > copied) { copied = 0; copy.textContent = COPY; }
  }
  function report() {
    const s = getStats(), own = Object.entries(graphics.custom).map(([g, q]) => `${GROUPS[g].name.toLowerCase()}: ${SHORT[q]}`);
    const win = doc.defaultView ?? globalThis;
    return ['Cherkasy Drive', `${device.gpu ?? '?'}${device.software ? ' (без прискорення)' : ''}`,
      `екран ${device.screen ?? '?'}, вікно ${win.innerWidth}x${win.innerHeight} @${device.dpr ?? 1}`,
      `${device.cores || '?'} ядер, пам’ять ${device.mem ? `${device.mem} ГБ` : '?'}`,
      `графіка: ${LEVEL_NAMES[graphics.level]}${graphics.by === 'auto' ? ' (авто)' : ''}${own.length ? ` (${own.join(', ')})` : ''}`,
      `${Math.round(fps)} к/с, найгірші ${Math.round(low)}`,
      `чіткість ${(+s.dpr || 0).toFixed(2)}, JS ${(+s.work || 0).toFixed(1)} мс, ${s.calls ?? '?'} викликів, ${Math.round((s.triangles || 0) / 1000)} тис. трикутників`,
      browserName(win.navigator?.userAgent)].join(' | ');
  }
  async function toClipboard(text) {
    try { await doc.defaultView.navigator.clipboard.writeText(text); return true; } catch { /* not allowed: the old way */ }
    const t = Object.assign(doc.createElement('textarea'), { value: text });
    doc.body.appendChild(t); t.select();
    let ok = false; try { ok = doc.execCommand('copy'); } catch { /* no clipboard at all */ }
    t.remove(); return ok;
  }

  const acts = {
    close: () => close(), auto: () => setAuto(), reload: () => reload(),
    async copy() { copy.textContent = await toClipboard(report()) ? 'Скопійовано ✓' : 'Не вийшло скопіювати'; copied = performance.now() + 2500; },
  };
  // the buttons never take the focus: Space is the handbrake, not a click on the last button
  el.addEventListener('mousedown', (e) => { if (!e.target.closest('a')) e.preventDefault(); });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    e.stopPropagation(); b.blur();
    if (b.dataset.level) setLevel(b.dataset.level); else if (b.dataset.group) setGroup(b.dataset.group, b.dataset.q); else acts[b.dataset.act]?.();
    refresh();
  });
  const onKey = (e) => { if (isOpen && e.code === 'Escape') close(); };
  doc.addEventListener('keydown', onKey);

  function open() { if (isOpen) return; isOpen = true; n = 0; fps = 0; last = performance.now(); fpsEl.textContent = ''; el.classList.add('on'); refresh(); onOpen?.(); }
  function close() { isOpen = false; el.classList.remove('on'); }
  refresh();
  return {
    get isOpen() { return isOpen; }, open, close, toggle: () => (isOpen ? close() : open()), update, refresh, report,
    dispose() { doc.removeEventListener('keydown', onKey); el.remove(); },
  };
}
