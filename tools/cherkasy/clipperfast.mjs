// clipper-lib with its two sorted lists made fast; import ClipperLib from here in the map compilers. The library keeps the
// local minima and the pending scanlines of a clip in linked lists and finds every new one's place by walking from the
// head: quadratic, and with the city's outlines in one clip that walk was most of build_map.mjs's time. Here the
// minima are sorted once, when the clip starts, and the scanlines sit in a heap. The order is the library's own to the
// last tie (a later minimum goes before an equal one, an equal scanline counts once), so the results are the same digits.
import ClipperLib from 'clipper-lib';

const base = ClipperLib.ClipperBase.prototype, reset = base.Reset, dispose = base.DisposeLocalMinimaList;
const fast = {
  InsertLocalMinima(lm) { (this.minima ??= []).push(lm); },
  DisposeLocalMinimaList() { this.minima = []; dispose.call(this); },
  Reset() {
    const L = this.minima ?? [], order = L.map((_, i) => i).sort((a, b) => L[b].Y - L[a].Y || b - a);
    order.forEach((i, k) => { L[i].Next = k + 1 < order.length ? L[order[k + 1]] : null; });
    this.m_MinimaList = order.length ? L[order[0]] : null; this.beams = [];
    reset.call(this);
  },
  InsertScanbeam(Y) { // a heap, the largest first
    const h = this.beams; let i = h.length; h.push(Y);
    while (i) { const p = (i - 1) >> 1; if (h[p] >= Y) break; h[i] = h[p]; i = p; }
    h[i] = Y;
  },
  PopScanbeam(out) {
    const h = this.beams; if (!h?.length) { out.v = 0; return false; }
    const top = h[0];
    while (h.length && h[0] === top) { // (an equal one is the same line)
      const v = h.pop(), n = h.length; if (!n) break;
      let i = 0; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && h[c + 1] > h[c]) c++; if (h[c] <= v) break; h[i] = h[c]; i = c; } h[i] = v;
    }
    out.v = top; return true;
  },
};
Object.assign(base, fast); Object.assign(ClipperLib.Clipper.prototype, fast); // (the library copies the base's methods when it loads)
export default ClipperLib;
