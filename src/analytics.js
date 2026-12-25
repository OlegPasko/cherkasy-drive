// Google Analytics 4 (gtag.js). It loads only on the production host, so dev servers, demos, tests and previews never
// report; ?noga turns it off there too. Everything else calls track(), which stays a no-op until init has run.
//   initAnalytics({ mode: 'game' | 'map' }) -> bool (loaded)   once, from index.html; mode goes out as the page's `mode`
//   track(name, params?)                                          a GA4 event, e.g. track('mission_end', { mission_type, ok })
// Events sent today: game_ready (load_ms, quality, quality_by: user | auto, and the machine: gpu – the graphics card's name –, software – the browser
// draws without it –, screen in device pixels, view – the window –, dpr_dev, cores, mem; render/gpuinfo.js), perf (at: 60 | 300 s
// of play, fps, low – the slowest tenth of frames –, js_ms, quality, dpr, cpu_bound, gpu, software, screen: how it really runs
// there; render/perfsample.js), quality (quality, by: user | auto: a graphics level change, by the graphics panel / F9 or by the slow-frame watch), graphics (group, quality, level: one group of
// settings set apart in the panel), context_lost (gpu, quality, again, s – seconds of play: the card dropped the game, ui/contextlost.js), software_warn (gpu: the
// "no graphics card" card was shown), mission_start / mission_end (mission_type, ok), race_start (track, car, trial) / race_end (track, car, trial, result: finish | quit, lap,
// time, best_lap, record: a city race, game/races.js), race_sent (track, car, place, better: a result in everybody's table), race_name (ok, why, first: a name given or
// refused, never the name itself; ui/raceboard.js), partner_open
// (partner, via: key | card | map), sight_visited (sight), adaptive_res (dpr, step, reason, quality: the adaptive
// resolution changed the render pixel ratio on a slow machine), teleport (place: the big map moved the car there), photo (action: capture | save | share: the photo mode, ui/photomode.js). Outbound link clicks (the Telegram bot) come from GA's own
// enhanced measurement.
export const GA_ID = 'G-6DK19V1WXV';
const PROD = /(^|\.)driver\.ck\.ua$/;

let on = false;

export function initAnalytics({ mode = 'game' } = {}) {
  if (on || typeof document === 'undefined') return on;
  if (!PROD.test(location.hostname) || new URLSearchParams(location.search).has('noga')) return false;
  window.dataLayer = window.dataLayer || [];
  // gtag reads the Arguments object itself, not an array: keep this a plain function
  window.gtag = function gtag() { window.dataLayer.push(arguments); };
  window.gtag('js', new Date());
  window.gtag('config', GA_ID, { mode });
  const s = document.createElement('script');
  s.async = true; s.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
  document.head.appendChild(s);
  return (on = true);
}

export function track(name, params) {
  if (on) try { window.gtag('event', name, params); } catch { /* a blocked gtag must never break the game */ }
}
