// The DigitalOcean Function behind the races' table (web: raw; the browser may call it from anywhere, the platform answers the CORS questions).
//   GET  ?me=<player id>                         -> api.boards(me)
//   POST { a: 'run' | 'name' | 'forget', … }     -> api[a](…), always 200 with { ok }; the game sends it as text/plain, so no preflight is needed
// build.sh bundles this file with what it takes from the game (races/*.js) and the bot (spaces.js, readers.js) into the one file that is deployed.
//   main(event) -> { statusCode, headers, body }     event: the platform's raw web event, { http } or the older __ow_* fields     build(env, list?) -> api     with the settings of bot/.env (bot/races.mjs); list: circuits to go by
import spaces from '../driver_bot/spaces.js';
import readersOf from '../driver_bot/readers.js';
import { joinTracks } from '../../../../src/game/races/tracks.js';
import { createApi } from './api.js';

const SITE = 'https://driver.ck.ua/', KEEP = 600e3, SOON = 20e3, LARGE = 90e3; // ms the circuits are good for, and when somebody says they are not; bytes: a race of an hour
let api = null, kept = null, job = null, tried = 0;
async function circuits(fresh = false) { // from the site itself: what the players drive now
  if (kept && (Date.now() - kept.at < (fresh ? SOON : KEEP) || Date.now() - tried < SOON)) return kept.list; // (tried: the site may be down)
  tried = Date.now();
  job ??= fetch(`${process.env.GAME_URL && process.env.GAME_URL !== 'none' ? process.env.GAME_URL : SITE}assets/cherkasy/map_races.json`, { signal: AbortSignal.timeout(8000) })
    .then(async (r) => { if (!r.ok) throw new Error(`circuits: HTTP ${r.status}`); kept = { at: Date.now(), list: joinTracks(await r.json()) }; }).finally(() => { job = null; });
  try { await job; } catch (e) { if (!kept) throw e; console.warn(e.message); }
  return kept.list;
}
export function build(raw, list = null) {
  const env = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v === 'none' ? '' : v])); // (doctl takes no empty values)
  const readers = readersOf.chain(env, { timeouts: [8000, 10000], extra: { deepseek: { thinking: { type: 'disabled' } } } }); // (somebody waits for the answer)
  return createApi({ circuits: list ? async () => list : circuits, judge: (text) => readersOf.askReaders(readers, text), salt: env.SPACES_SECRET ?? '',
    store: spaces.createSpaces({ key: env.SPACES_KEY, secret: env.SPACES_SECRET, bucket: env.SPACES_BUCKET, region: env.SPACES_REGION || 'fra1', prefix: 'driver-races/' }) });
}

export async function main(event) {
  const h = event.http ?? { method: event.__ow_method, headers: event.__ow_headers, body: event.__ow_body, queryString: event.__ow_query, isBase64Encoded: event.__ow_isBase64Encoded }, hd = h.headers ?? {}, how = String(h.method).toUpperCase(), answer = (body, statusCode = 200) => ({ statusCode, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, body: JSON.stringify(body) });
  try {
    api ??= build(process.env);
    if (how === 'GET') { const me = new URLSearchParams(h.queryString ?? '').get('me'); return answer(await api.boards(/^[a-z0-9]{12}$/.test(me ?? '') ? me : null)); }
    const text = h.isBase64Encoded ? Buffer.from(h.body ?? '', 'base64').toString('utf8') : String(h.body ?? ''); if (how !== 'POST' || !text || text.length > LARGE) return answer({ ok: false, why: 'bad' }, 400);
    let q; try { q = JSON.parse(text); } catch { return answer({ ok: false, why: 'bad' }, 400); }
    if (!q || !['run', 'name', 'forget'].includes(q.a)) return answer({ ok: false, why: 'bad' }, 400);
    return answer(await api[q.a](q, String(hd['cf-connecting-ip'] ?? ''))); // (the caller's own address, from the platform's edge: seen live on 2026-12-25; without it only the day has a limit)
  } catch (e) { console.error('[driver_races]', String(e.stack || e).replace(/names\/[^/\s]+/g, 'names/…')); // (a name is in no log)
    return answer({ ok: false, why: 'busy' }, 500); }
}
