// What the races share with the other players: the player's name, everybody's boards, and the finished races on their way to the server – the function
// bot/packages/default/driver_races (its api.js has the contract and what each `why` means). Nothing leaves the computer before the player gives a name.
//   createOnline({ storage?, url?, fetch?, onChange? }) -> online       onChange(): another tab has changed the player or the waiting races
//     url: the function; null: nobody to talk to (a copy of the game on another address, a dev server without ?raceapi=): online.on is false, the rest is quiet
//     online.on, online.name (the player's | null), online.waiting (finished races the server has not got yet), online.state ('ok' | 'wait': an answer is
//       on its way | 'lost': the last question got none)
//     online.keep(run)        run: { track, rev, car, time (s), laps, late, trace }; it waits in the storage, the best one per circuit and car
//     online.send(name?) -> Promise<{ ok, why?, free?, better? } | null>   everything that waits; the first time with the name. null: nothing to send, or no name yet
//     online.load(age = 30) -> Promise<bool>     everybody's boards, unless they are fresher than `age` s
//     online.board(track, car) -> { n (players), top: [{ name, t (s), at (ms), id, me }], me: { place, t } | null } | null (not known)
//     online.who -> string | null      who sits here, name and all: a form keeps it and hands it back, so that it never acts for somebody who has come since
//     online.rename(name, who?) -> Promise<{ ok, why?, free? }>     online.forget(who?) -> Promise<{ ok, why? }>    the name and all results go, here and
//       there; why 'other': another tab has somebody else by now, nothing is done
//   apiUrl(location) -> string | null       NAME_MAX: letters in a name
// localStorage: 'cherkasy.player' { id, token, name | null } (made up here once; the token is what makes the results his), 'cherkasy.races.out.<track>.<car>' { …run, at }
//   (a race that waits; each has its own key, so two tabs never write over each other's)
import { localStore } from '../../core/storage.js';

export const NAME_MAX = 20;
const FRESH = 25e3; // ms: the server's answer to a race is newer than the boards it hands out (api.js keeps its listings for 20 s)
const API = 'https://faas-fra1-afec6ce7.doserverless.co/api/v1/web/fn-b232f523-d5f9-406f-a57e-07822415627b/default/driver_races';
const ME = 'cherkasy.player', OUT = 'cherkasy.races.out.', GONE = new Set(['old', 'run', 'bad']), NAME = new Set(['name', 'short', 'long', 'chars', 'rude', 'ad', 'taken']), LATER = new Set(['net', 'busy', 'new']); // what the server will never take; what is wrong with a name; nobody's fault
export function apiUrl(loc = globalThis.location) {
  if (!loc) return null; if (/(^|\.)driver\.ck\.ua$/.test(loc.hostname)) return API;
  return /^(localhost|127\.0\.0\.1)$/.test(loc.hostname) ? new URLSearchParams(loc.search).get('raceapi') : null;
}
const word = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => (b % 36).toString(36)).join('');

export function createOnline({ storage = localStore(), url = apiUrl(), fetch: ask = (...a) => globalThis.fetch(...a), onChange = () => {} } = {}) {
  const read = (k) => { try { return JSON.parse(storage?.getItem(k) || 'null'); } catch { return null; } };
  const write = (k, v) => { try { if (v) storage.setItem(k, JSON.stringify(v)); else storage.removeItem(k); return true; } catch { return false; } }; // false: it is off, or full
  const player = () => { const p = read(ME); return /^[a-z0-9]{12}$/.test(p?.id ?? '') && /^[a-z0-9]{32}$/.test(p?.token ?? '') ? p : null; };
  const better = (a, b) => !a || b.rev > a.rev || (b.rev === a.rev && b.time < a.time); // of two races on a circuit with a car: is b the one to keep
  let me = null, stored = false, late = false, out = {}, loose = {}, boards = {}, told = {}, at = -Infinity, job = null, line = Promise.resolve(), on = 0, lost = false; // stored: the storage has him; late: but not his last name; loose: races: there was no room, they live as long as the page
  const kept = () => { try { return Object.fromEntries(Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((k) => k.startsWith(OUT)).map((k) => [k.slice(OUT.length), read(k)]).filter(([, run]) => run?.trace)); } catch { return {}; } };
  // The storage is right about who sits here and what waits, for another tab may have changed it. So it is read before every step, and what had no room goes in when there is some
  function sync() {
    const was = me?.id, p = player(), all = kept();
    if (p ? p.id !== was : stored) { me = p; stored = !!p; late = false; if (was) loose = {}; left(was); } // somebody has come or gone in another tab
    else { if (me && (late || !stored)) keepMe(); else me = p; sign(); } // (or has another name there)
    for (const [k, run] of Object.entries(loose)) if (!better(all[k], run)) delete loose[k]; else { all[k] = run; if (write(OUT + k, run)) delete loose[k]; }
    out = Object.fromEntries(Object.entries(all).sort(([, a], [, b]) => a.at - b.at)); // the newest last
  }
  function left(id) { // whoever had this id is in no table any more (none: nobody has gone)
    for (const b of Object.values(boards)) { if (id && b.me) b.n -= 1; b.me = null; b.top = b.top.filter((r) => r.id !== id); } told = {}; at = -Infinity; sign();
  }
  function sign() { for (const b of Object.values(boards)) for (const r of b.top) { r.me = r.id === me?.id; if (r.me && me.name) r.name = me.name; } } // «that's you», and his name as it is here: an answer may be older
  function keepMe() { late = !write(ME, me); stored ||= !late; }
  function nobody() { const { id } = me; me = null; stored = late = false; if (player()?.id === id) write(ME, null); left(id); }
  const done = (key, run) => { // that very race, not a better one that has come meanwhile
    if (loose[key]?.trace === run.trace) delete loose[key]; if (read(OUT + key)?.trace === run.trace) write(OUT + key, null); sync();
  };
  const queue = (f) => { const p = line.then(f); line = p.catch(() => {}); return p; }; // a race, another name, leaving: one after the other
  async function talk(path, opts, s) { // -> the server's answer, or why there is none
    on += 1; let r = null; try { r = await (await ask(url + path, { ...opts, signal: AbortSignal.timeout(s * 1000) })).json(); if (typeof r?.ok !== 'boolean') r = { ok: false, why: 'busy' }; } catch { r = { ok: false, why: 'net' }; }
    on -= 1; lost = LATER.has(r.why); sync(); return r;
  }
  const call = (body, s) => talk('', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ ...body, player: { id: me.id, token: me.token } }) }, s); // (plain text: the browser asks no permission first)
  const known = (b) => b && { n: b.n, top: b.top.map(([name, ms, s, id]) => ({ name, t: ms / 1000, at: s * 1000, id })), me: b.me && { place: b.me[0], t: b.me[1] / 1000 } }; // (then sign())
  const named = (name) => { me.name = name; keepMe(); sign(); };
  async function send(name) {
    sync(); if (me?.name) name = undefined; if (!url || !Object.keys(out).length || !(name || me?.name)) return null; // (somebody has introduced himself in another tab)
    if (!me) { me = { id: word(12), token: word(32), name: null }; keepMe(); } // (kept before it is sent: an answer that is lost on the way costs nothing)
    let last = null; const { id } = me;
    for (const key of Object.keys(out).reverse()) { // the newest first: its answer is the one to give
      if (!out[key]) continue; const { at: _, ...run } = out[key], was = me.name; // (none: another tab has sent it)
      let r = await call({ a: 'run', run, ...(name && { name }) }, 25);
      if (r.why === 'name' && !name && me?.id === id && me.name) r = await call({ a: 'run', run, name: me.name }, 25); // (the server has lost him)
      if (me?.id !== id) return { ok: false, why: me ? 'other' : 'auth' }; // (he has left in another tab)
      if (r.ok || GONE.has(r.why)) done(key, run);
      if (r.ok) { if (me.name === was) named(r.name); name = undefined; boards[key] = known(r.board); told[key] = performance.now(); sign(); } // (a name that another tab has changed meanwhile stays)
      else if (GONE.has(r.why)) console.warn('[races] not taken by the server:', key, r.why);
      else if (r.why !== 'new') { if (r.why === 'auth') nobody(); else if (NAME.has(r.why) && !name) named(null); return (LATER.has(r.why) && last) || r; } // the name or the net: the others would meet the same (a name taken away by hand: he introduces himself anew; 'new', a circuit the server does not know yet: that one waits, the others go on)
      last ??= r;
    }
    return last;
  }
  function load(age = 30) {
    if (!url) return Promise.resolve(false); if (performance.now() - at < age * 1000) return Promise.resolve(true);
    const id = me?.id ?? '', name = me?.name; if (job?.id === id) return job.p;
    const p = talk(id && `?me=${id}`, {}, 12).then((d) => {
      if (job?.p === p) job = null; if (!d.boards) return false; if ((me?.id ?? '') !== id) return load(); // (asked for somebody who sits here no more)
      const was = boards, now = performance.now(); boards = Object.fromEntries(Object.entries(d.boards).map(([k, b]) => [k, now - told[k] < FRESH ? was[k] : known(b)])); at = now; if (d.name && me.name === name && d.name !== name) named(d.name); else sign(); return true; // (the server knows his name best, unless it has changed here meanwhile)
    }); job = { id, p }; return p;
  }
  const who = () => (me ? `${me.id} ${me.name ?? ''}` : null);
  const mine = (whose, f) => queue(async () => { sync(); if (!url) return { ok: false, why: 'net' }; if (who() !== whose) return { ok: false, why: 'other' }; return me ? f(me.id, me.name) : { ok: false, why: 'auth' }; });
  sync(); if (url) globalThis.addEventListener?.('storage', (e) => { if (e.key === null || e.key === ME || e.key.startsWith(OUT)) { sync(); onChange(); } }); // another tab
  return {
    get on() { return !!url; }, get name() { return me?.name ?? null; }, get who() { return who(); }, get waiting() { return Object.keys(out).length; }, get state() { return on ? 'wait' : lost ? 'lost' : 'ok'; }, load,
    keep(run) { if (!url || !run?.trace) return; sync(); const key = `${run.track}.${run.car}`; if (better(out[key], run)) { loose[key] = { ...run, at: Date.now() }; sync(); } },
    send: (name) => queue(() => send(name)),
    board: (track, car) => boards[`${track}.${car}`] ?? null,
    rename: (name, whose = who()) => mine(whose, async (id, was) => { const r = await call({ a: 'name', name }, 25); if (me?.id === id) { if (r.why === 'auth') nobody(); else if (r.ok && me.name === was) named(r.name); } return r; }), // (or another tab has renamed him since)
    forget: (whose = who()) => mine(whose, async (id) => { loose = {}; for (const k of Object.keys(kept())) write(OUT + k, null); sync(); // what waits is his, too, and goes first: whatever comes while we wait for the answer is somebody else's
      const r = await call({ a: 'forget' }, 15); if (!r.ok && r.why !== 'auth') return r; if (me?.id === id) { nobody(); at = performance.now(); } return { ok: true }; }), // (at: the server may show the old listing for a few seconds, here he is gone already)
  };
}
