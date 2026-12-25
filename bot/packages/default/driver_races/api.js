// Everybody's table of the city races: names, the best time of each player per circuit and car, and the way it was driven. No database: small files in
// Spaces, and the name of a file is the index – a listing of a board comes sorted by the time, so two finishes at once never lose each other.
//   createApi({ store, circuits, judge, salt?, now?, rnd? }) -> api
//     store: spaces.js with a prefix of its own; circuits(fresh?) -> Promise<[track]> (joinTracks() of the game, from the site; fresh: ask it again, a race
//     came from a circuit laid anew); judge(question) -> Promise<{ fields: { ok, why } | null, meta }> (readers.js askReaders); salt: for the hash that stands for an address
//     api.boards(me?) -> { ok, boards: { '<track>.<car>': { n (players), top: [[name, ms, at (s), id], … TOP], me: [place, ms] | null } }, name? (his, as it is now | null) }
//     api.run({ player: { id, token }, name?, run }, ip ('': not known, then only the day has a limit)) -> { ok, name, better (than his own best until now), board } | { ok: false, why, free? }
//       run: { track, rev, car, time (s), laps, late, trace }; a player the table does not know yet needs a name with his first race
//     api.name({ player, name }, ip) -> { ok, name } | { ok: false, why, free? }     another name, on all his results
//     api.forget({ player }) -> { ok }     the player and everything of his are gone, and his id never comes back
//     api.drop(id) -> { runs, all }, api.ban(name)     the same by hand (all: nothing is left to delete later), and a name that nobody may have (bot/races.mjs)
//   why: 'bad' (not a request of ours), 'auth' (somebody else's player, or one who has left), 'old' (the circuit has been laid anew since), 'new' (a circuit this function does not know yet: the race waits), 'run' (nobody can have driven this),
//     'name' (it needs one), 'short' | 'long' | 'chars' | 'rude' | 'ad' (names.js, the model), 'taken' (free: [names to offer]), 'limit' (too many
//     names from there: in an hour), 'busy' (nobody could look at the name now, or too many today: later)
// A player makes his id and his token up himself (races/online.js) and keeps them; here is only the token's hash. So a request can be sent again.
// Files: players/<id>.json { id, name, fold, hash, at } · names/<fold>/<id>.<at> (a claim: the first one has the name; a new file each time) · runs/<track>.<rev>.<car>/<ms>.<at>.<id>
//   { …run, id, at } (the best one of each player) · gone/<id> (who has left) · verdicts/<hash of the fold>.json { ok, why, by, at } (a model's) ·
//   banned/<the same hash> (by hand) · limits/<day>/<hour>.<who>.<rnd> (a name shown to a model)
// Leaving is the mark gone/<id> and nothing else: from the moment it is written he is in no table and his name is free. His files go right after it, and
// again with the looks at the tables: the mark is emptied only when nothing of him is left a minute later, for what was on its way when he left is here by then.
// The tokens of the models: a name is shown to them only with a race that can be true or by a player who has one, only when the plain rules let it pass,
// once for ever (the verdict is kept), and at most PER_HOUR times from an address and PER_DAY in all.
import crypto from 'node:crypto';
import { checkRun } from './check.js';
import { tidy, fold, ruleOut, variants, ask } from './names.js';

export const TOP = 10, PER_HOUR = 30, PER_DAY = 1500; // (a school class behind one address; a name costs some 500 tokens)
const FRESH = 20e3, KNOWN = 60e3, ENDED = 60e3; // ms a listing, a name is good for; a request that began so long ago has ended (30 s is its limit)
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex'), CARS = ['cybertruck', 'roadster'], ms = (t) => Math.round(t * 1000), no = (why, more) => ({ ok: false, why, ...more });

export function createApi({ store, circuits, judge, salt = '', now = Date.now, rnd = Math.random }) {
  const lists = new Map(), names = new Map(), dir = (T, car) => `runs/${T.id}.${T.rev}.${car}/`, json = { type: 'application/json' }; let marks = null;

  async function rows(T, car, fresh = false) { // the board as it is: a row a player, the fastest first
    const d = dir(T, car), kept = lists.get(d); if (!fresh && kept && now() - kept.at < FRESH) return kept.rows;
    const [keys, gone] = await Promise.all([store.list(d), leavers()]), seen = new Map(), late = [];
    for (const key of keys) { const [t, at, id] = key.slice(d.length).split('.'), r = seen.get(id); if (gone.has(id)) late.push(key); else if (r) r.more.push(key); else seen.set(id, { id, ms: +t, at: parseInt(at, 36), key, more: [] }); }
    await Promise.all(late.map((key) => store.del(key).catch(() => false))); const out = [...seen.values()]; lists.set(d, { at: now(), rows: out }); return out;
  }
  async function nameOf(id) {
    const kept = names.get(id); if (kept && now() - kept.at < KNOWN) return kept.name;
    const name = store.getJSON(`players/${id}.json`).then((p) => p?.name ?? null); names.set(id, { at: now(), name }); // (the promise: a player on twenty boards is read once)
    name.catch(() => names.delete(id)); return name;
  }
  async function board(T, car, me = null, fresh = false) {
    const all = await rows(T, car, fresh), i = me ? all.findIndex((r) => r.id === me) : -1;
    const top = await Promise.all(all.slice(0, TOP).map(async (r) => [await nameOf(r.id) ?? '–', r.ms, Math.round(r.at / 1000), r.id]));
    return { n: all.length, top, me: i < 0 ? null : [i + 1, all[i].ms] };
  }

  // ---------------------------------------------------------------- who has left
  const left = async (id) => (await store.get(`gone/${id}`)) !== null;
  async function leavers() { // the ids of all of them; whoever has still something here loses it now
    if (marks && now() - marks.at < FRESH) return marks.ids;
    const ids = store.entries('gone/').then(async (all) => { await Promise.all(all.filter((e) => e.size).map((e) => sweep(e.key.slice(5), now() - e.at > ENDED))); return new Set(all.map((e) => e.key.slice(5))); });
    marks = { at: now(), ids }; ids.catch(() => { if (marks?.ids === ids) marks = null; }); return ids; // (the promise: twenty boards ask at once)
  }
  async function sweep(id, last = false) { // -> { runs, all }     every file of his, found by his id; it never throws. last: nothing of his can be on its way any more
    try {
      const keys = (await Promise.all([store.list('runs/'), store.list('names/')])).flat().filter((k) => k.endsWith(`.${id}`) || k.includes(`/${id}.`)), gone = await Promise.all([...keys, `players/${id}.json`].map((k) => store.del(k).catch(() => false)));
      if (last && gone.every(Boolean)) await store.put(`gone/${id}`, ''); return { runs: keys.filter((k) => k.startsWith('runs/')).length, all: gone.every(Boolean) };
    } catch (e) { console.warn('[gone] the rest later:', e.message); return { runs: 0, all: false }; }
  }
  async function drop(id) { await store.put(`gone/${id}`, '1'); lists.clear(); names.delete(id); marks = null; return sweep(id); }

  // ---------------------------------------------------------------- players and names
  async function who(player) { // -> { id, hash, rec: his file | null, gone: he has left } | null: not a player, or somebody else's
    if (!/^[a-z0-9]{12}$/.test(player?.id ?? '') || !/^[a-z0-9]{32}$/.test(player?.token ?? '')) return null;
    const hash = sha(player.token), [rec, gone] = await Promise.all([store.getJSON(`players/${player.id}.json`), left(player.id)]); return rec && rec.hash !== hash ? null : { id: player.id, hash, rec, gone };
  }
  async function holder(f) { // whose name it is: the first claim with a player behind it. One left behind (he has another name by now, a file was not written) goes, but not a young one: its player's file may be on its way. (Were he to come back to the name right then, his new claim is another file)
    for (const c of (await store.entries(`names/${f}/`)).sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1))) {
      const id = c.key.split('/')[2].split('.')[0]; if (!(await left(id)) && (now() - c.at < ENDED || (await store.getJSON(`players/${id}.json`))?.fold === f)) return id; await store.del(c.key);
    }
    return null;
  }
  const hashOf = (f) => sha(`name ${f}`).slice(0, 24), banned = async (f) => (await store.get(`banned/${hashOf(f)}`)) !== null; // (the name itself is not kept: it may be gone tomorrow)
  async function verdict(name, f, ip) { // what a model says of it, once for ever -> null (fine) | why
    const file = `verdicts/${hashOf(f)}.json`, known = await store.getJSON(file); if (known) return known.ok ? null : known.why;
    const day = new Date(now()).toISOString(), today = `limits/${day.slice(0, 10)}/`, mine = `${today}${day.slice(11, 13)}.${sha(`${salt}${day.slice(0, 10)}${ip}`).slice(0, 12)}.`;
    const over = async (k) => {
      const all = await store.list('limits/'), shown = all.filter((q) => q >= today); await Promise.all(all.filter((q) => q < today).slice(0, 100).map((q) => store.del(q))); // (yesterday's go)
      return ip && shown.filter((q) => q.startsWith(mine)).length >= PER_HOUR + k ? 'limit' : shown.length >= PER_DAY + k ? 'busy' : null;
    };
    let stop = await over(0); if (stop) return stop;
    await store.put(`${mine}${Math.floor(rnd() * 36 ** 8).toString(36)}`, ''); stop = await over(1); if (stop) return stop; // (many at once: each has left its mark before it counts)
    const { fields, meta } = await judge(ask(name));
    console.log('[name]', JSON.stringify({ ok: fields?.ok, why: fields?.why, by: meta.reader, ms: meta.ms, tokens: meta.tokens, tried: meta.tried })); // (never the name)
    if (typeof fields?.ok !== 'boolean') return 'busy';
    const why = fields.ok ? null : fields.why === 'ad' ? 'ad' : 'rude';
    await store.put(file, JSON.stringify({ ok: fields.ok, why, by: meta.reader, at: now() }), json); return why;
  }
  async function setName({ id, hash, rec }, raw, ip) { // -> { name } | { why, free? }
    const name = tidy(raw), bad = ruleOut(name), f = fold(name); if (bad) return { why: bad };
    if (rec?.name === name) return { name };
    const taken = async () => { const free = []; for (const v of variants(name, rnd)) { if (free.length < 3 && !(await holder(fold(v)))) free.push(v); if (free.length >= 3) break; } return { why: 'taken', free }; };
    const has = await holder(f); if (has && has !== id) return taken();
    const why = (await banned(f)) ? 'rude' : await verdict(name, f, ip); if (why) return { why };
    const claim = `names/${f}/${id}.${now().toString(36)}${Math.floor(rnd() * 36 ** 4).toString(36)}`; await store.put(claim, ''); const first = await holder(f), never = await banned(f); // (somebody else, or a ban by hand, a moment earlier)
    if (first !== id || never) { await store.del(claim); return (await left(id)) ? { why: 'auth' } : never ? { why: 'rude' } : taken(); }
    await store.put(`players/${id}.json`, JSON.stringify({ id, name, fold: f, hash, at: rec?.at ?? now() }), json); names.set(id, { at: now(), name });
    if (await left(id)) { await drop(id); return { why: 'auth' }; } // (while the model was reading)
    return { name }; // (the claim to his old name stays till somebody asks for it, see holder: another tab may be giving him that name right now)
  }

  return {
    async boards(me = null) {
      const [L, his] = await Promise.all([circuits(), me && store.getJSON(`players/${me}.json`)]), name = his?.name ?? null, out = {}; if (name) names.set(me, { at: now(), name });
      await Promise.all(L.flatMap((T) => CARS.map(async (car) => { out[`${T.id}.${car}`] = await board(T, car, me); }))); return { ok: true, boards: out, ...(me && { name }) };
    },
    async run({ player, name, run }, ip) {
      const car = run?.car, find = async (fresh) => (await circuits(fresh)).find((t) => t.id === run?.track); if (typeof run?.track !== 'string' || !CARS.includes(car)) return no('bad');
      let T = await find(); if (T?.rev !== run.rev) T = await find(true); if (T?.rev !== run.rev) return no(!T || run.rev > T.rev ? 'new' : 'old'); // (the page may know a circuit laid anew, or one more, before this function does)
      const off = checkRun(T, car, run); if (off) { console.warn('[run] refused', T.id, car, run.time, off); return no('run'); }
      const p = await who(player); if (!p || p.gone) return no('auth');
      let mine = p.rec?.name; if (!p.rec || (name && tidy(name) !== mine)) { if (!name) return no('name'); const r = await setName(p, name, ip); if (r.why) return no(r.why, { free: r.free }); mine = r.name; }
      const before = (await rows(T, car, true)).find((r) => r.id === p.id), t = ms(run.time), better = !before || t < before.ms;
      if (better) {
        const { laps, late, trace } = run, key = `${dir(T, car)}${String(t).padStart(8, '0')}.${now().toString(36)}.${p.id}`;
        await store.put(key, JSON.stringify({ track: T.id, rev: T.rev, car, time: t, laps: laps.map(ms), late, trace, id: p.id, at: now() }), json);
        if (await left(p.id)) { await drop(p.id); return no('auth'); } // (while this was on its way)
        if (before) await Promise.all([before.key, ...before.more].map((k) => store.del(k)));
      }
      mine = (await store.getJSON(`players/${p.id}.json`))?.name ?? mine; names.set(p.id, { at: now(), name: mine }); // (renamed meanwhile, by another tab)
      return { ok: true, name: mine, better, board: await board(T, car, p.id, true) };
    },
    async name({ player, name }, ip) {
      const p = await who(player); if (!p?.rec || p.gone) return no('auth');
      const r = await setName(p, name, ip); return r.why ? no(r.why, { free: r.free }) : { ok: true, name: r.name };
    },
    async forget({ player }) { const p = await who(player); if (!p) return no('auth'); if (p.rec) await drop(p.id); return { ok: true }; },
    drop,
    async ban(raw) { const name = tidy(raw), f = fold(name); await store.put(`banned/${hashOf(f)}`, ''); const id = await holder(f); return { name, dropped: id && (await drop(id)) }; },
  };
}
