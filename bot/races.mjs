// The races' table by hand (the function driver_races does the rest on its own):
//   node bot/races.mjs boards [track]     who is where: place, time, name, player id; «!» a lap faster than the one worked out for the car – worth a look
//   node bot/races.mjs drop <player id>   a player and all his results go
//   node bot/races.mjs ban <name>         nobody may have this name; whoever has it goes
//   node bot/races.mjs serve [port] [demo]     the same function on this computer, nothing kept and no model asked (the plain rules look at a name);
//                                         demo: with made-up players. npm run dev, then http://127.0.0.1:5174/?raceapi=http://127.0.0.1:8788&nosound
// Secrets come from bot/.env next to this file, or from the file named by BOT_ENV; `serve` needs none.
import { readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { build } from './packages/default/driver_races/index.js';
import { createApi } from './packages/default/driver_races/api.js';
import { joinTracks } from '../src/game/races/tracks.js';
import { clock } from '../src/game/races/run.js';

const [cmd, arg, more] = process.argv.slice(2), list = joinTracks(JSON.parse(readFileSync(new URL('../public/assets/cherkasy/map_races.json', import.meta.url), 'utf8')));

export function memoryStore(now = Date.now, files = new Map()) { // Spaces, as far as api.js knows it
  let tick = 0; const entries = async (p) => [...files].filter(([k]) => k.startsWith(p)).map(([key, f]) => ({ key, at: f.at, size: f.body.length }));
  return { files, entries, list: async (p) => (await entries(p)).map((e) => e.key).sort(), get: async (p) => files.get(p)?.body ?? null, getJSON: async (p) => (files.has(p) ? JSON.parse(files.get(p).body) : null),
    put: async (p, body) => { files.set(p, { body, at: now() + ++tick / 1e3 }); }, del: async (p) => { files.delete(p); return true; } };
}

if (cmd === 'serve') {
  const port = Number(arg) || 8788, api = createApi({ store: memoryStore(), circuits: async () => list, judge: async () => ({ fields: { ok: true, why: null }, meta: { reader: 'nobody' } }) });
  if (more === 'demo') {
    const { drive } = await import('../tests/lib/racedrive.mjs'), NAMES = ['Марічка', 'Тарас', 'Оксана з Митниці', 'Racer_2000', 'Дядько Богдан', 'Соломія', 'Швидкий Їжак', 'Ч.К. Гонщик', 'Леся', 'Максим', 'Олександр з Казбету', 'Ivanka', 'Гнат', 'Кіт Мурчик'];
    for (const [i, name] of NAMES.entries()) for (const [j, T] of list.entries()) for (const car of ['cybertruck', 'roadster']) if ((i * 7 + j * 3 + (car === 'roadster')) % 5 < 5 - j / 3) await api.run({ player: { id: `demo${String(i).padStart(8, '0')}`, token: 'd'.repeat(32) }, name, run: drive(T, car, { pace: 1.05 + ((i * 5 + j) % 14) * 0.021 + (i % 3) * 0.004 }) }, '');
  }
  createServer(async (rq, rs) => {
    let text = ''; for await (const c of rq) text += c; let out, q = null;
    try { q = rq.method === 'POST' ? JSON.parse(text) : null; out = q ? await api[['run', 'name', 'forget'].includes(q.a) ? q.a : 'none'](q, rq.socket.remoteAddress) : await api.boards(new URL(rq.url, 'http://x').searchParams.get('me')); } catch (e) { if (!(e instanceof SyntaxError)) console.error(e); out = { ok: false, why: 'bad' }; }
    rs.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); rs.end(JSON.stringify(out)); console.log(rq.method, q?.a ?? '', '->', JSON.stringify(out).slice(0, 160)); // (never the body: the player's token is in it)
  }).listen(port, '127.0.0.1', () => console.log(`the races' table: http://127.0.0.1:${port}`));
} else if (['boards', 'drop', 'ban'].includes(cmd)) {
  const file = process.env.BOT_ENV || new URL('.env', import.meta.url).pathname; if (!existsSync(file)) { console.error(`no ${file}: set BOT_ENV to the main checkout's bot/.env`); process.exit(2); }
  const api = build(Object.fromEntries(readFileSync(file, 'utf8').split('\n').filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()])), list);
  if (cmd === 'boards') {
    const { boards } = await api.boards();
    for (const T of list) for (const car of ['cybertruck', 'roadster']) { const b = boards[`${T.id}.${car}`]; if ((arg && arg !== T.id) || !b.n) continue; console.log(`\n${T.name} · ${car} · ${b.n}`); b.top.forEach(([name, ms, at, id], i) => console.log(`${String(i + 1).padStart(3)}. ${clock(ms / 1000)} ${ms / 1000 < T.laps * T.par[car] ? '!' : ' '} ${name.padEnd(20)} ${id}  ${new Date(at * 1000).toISOString().slice(0, 16)}`)); }
  } else console.log(JSON.stringify(await api[cmd](process.argv.slice(3).join(' '))));
} else if (process.argv[1] === new URL(import.meta.url).pathname) { console.error('usage: node bot/races.mjs boards [track] | drop <player id> | ban <name> | serve [port] [demo]'); process.exit(2); }
