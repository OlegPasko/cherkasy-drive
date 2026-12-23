// When the graphics card drops the game (the driver was reset, the video memory ran out, a laptop switched cards) the
// canvas stays frozen, and it cannot be brought back: the page has let go of its own copies of the textures and vertices
// (world/release.js). So the page reloads, once the tab is in front; the car comes back where it was (main.js saves its
// spot). While the level is the game's own pick it goes one step down first: most often it was the memory. A card that
// drops the game again within AGAIN of such a reload would go round for ever: then nothing reloads by itself, a card
// says what happened and offers a start at the lowest level. The same where the reload could not be remembered (no
// session storage, or a read-only one).
//
//   watchContext({ canvas, container, graphics (render/graphics.js), onLost?({ again }), reload?, storage?, now? }) -> { dispose() }
// The card wears ui/softwarewarn.css; it lies over everything, the loading screen included.
import { sessionStore } from '../core/storage.js';

export const LOST_KEY = 'cd.contextlost'; // when this tab last reloaded for it
const AGAIN = 3 * 60e3;

export function watchContext({ canvas, container = globalThis.document?.body, graphics, onLost = null, reload = () => globalThis.location.reload(),
  storage = sessionStore(), now = Date.now }) {
  const doc = container.ownerDocument;
  const read = () => { try { return +storage.getItem(LOST_KEY) || 0; } catch { return Infinity; } };
  const mark = () => { try { storage.setItem(LOST_KEY, String(now())); return read() < Infinity && read() > 0; } catch { return false; } };
  const go = () => { mark(); reload(); };

  function card() {
    const el = doc.createElement('div');
    el.className = 'sw-warn sw-lost on';
    el.innerHTML = `<div class="sw-card" role="alertdialog" aria-label="Відеокарта зупинила гру">
      <div class="sw-tag">УВАГА</div>
      <h3>Відеокарта знову зупинила гру</h3>
      <p class="sw-lead">Найчастіше їй бракує пам’яті. Допоможе найпростіша графіка: авто, гроші й місце в місті збережуться.
      Ще допомагає закрити зайві вкладки й програми та оновити драйвер відеокарти.</p>
      <button type="button" data-q="min">Продовжити на мінімальній графіці</button>
      <button type="button" class="sw-plain">Просто перезавантажити</button>
    </div>`;
    container.appendChild(el);
    el.addEventListener('mousedown', (e) => e.stopPropagation());
    el.addEventListener('click', (e) => {
      const b = e.target.closest?.('button'); if (!b) return;
      e.stopPropagation();
      if (b.dataset.q) graphics.setLevel(b.dataset.q, 'user');
      go();
    });
    globalThis.document?.exitPointerLock?.();
  }
  function lost() {
    const again = !(now() - read() > AGAIN) || !mark();
    onLost?.({ again });
    if (again) { card(); return; }
    if (graphics.by === 'auto' && graphics.level !== 'min') graphics.setLevel(graphics.next(-1), 'auto');
    if (!doc.hidden) { go(); return; }
    const back = () => { if (!doc.hidden) { doc.removeEventListener('visibilitychange', back); go(); } }; // a tab in the background: nobody waits for a city there
    doc.addEventListener('visibilitychange', back);
  }
  canvas.addEventListener('webglcontextlost', lost, { once: true });
  return { dispose() { canvas.removeEventListener('webglcontextlost', lost); } };
}
