// The built page (vite build in memory, ~1 s): what the entry preloads for each of its two pages. The dev server serves
// every module by itself, so a wrong list only shows on the site: phones once got the game's code and none of their styles.
import { build } from 'vite';
import { fileURLToPath } from 'node:url';

let fails = 0; const ok = (c, t) => { if (c) console.log('ok   ' + t); else { fails++; console.error('FAIL ' + t); } };
const r = await build({ root: fileURLToPath(new URL('..', import.meta.url)), publicDir: false, logLevel: 'silent', build: { write: false } });
const out = (Array.isArray(r) ? r[0] : r).output, by = new Map(out.map((o) => [o.fileName, o])), code = out.find((o) => o.type === 'chunk' && o.isEntry).code;
const files = JSON.parse('[' + (code.match(/m\.f=\[([^\]]*)\]/)?.[1] ?? '') + ']');
// the files a page asks for: the list beside its import(), and what those chunks import in turn
function filesOf(name) {
  const at = code.search(new RegExp('import\\([`"\']\\./' + name + '-')), list = at < 0 ? null : code.slice(at).match(/__vite__mapDeps\(\[([\d,]*)\]\)/);
  if (!list) return null;
  const all = new Set(list[1].split(',').filter(Boolean).map((i) => files[i])), own = out.find((o) => o.type === 'chunk' && o.name === name); all.add(own.fileName);
  for (const f of all) for (const g of by.get(f)?.imports ?? []) all.add(g);
  const css = [...all].filter((f) => f.endsWith('.css')).map((f) => String(by.get(f).source)).join('\n'), js = [...all].filter((f) => f.endsWith('.js'));
  return { css, js, kb: Math.round(js.reduce((s, f) => s + by.get(f).code.length, 0) / 1024), names: js.map((f) => by.get(f).name) };
}
const phone = filesOf('mapview'), game = filesOf('main');
ok(phone && game, 'the entry lists the files of both pages');
if (phone && game) {
  ok(/\.pk-canvas/.test(phone.css) && /\.bm-head/.test(phone.css), 'the phone page gets its own styles and the map\'s');
  ok(!phone.names.some((n) => /^main$|^three/.test(n)) && phone.kb < 260, `and neither three.js nor the game: ${phone.kb} KB of code (${phone.names.join(', ')})`);
  ok(/\.bm-head/.test(game.css) && /\.photo-mode/.test(game.css) && !game.names.includes('mapview'), `the game gets its styles (${game.kb} KB of code)`);
}
console.log(fails ? `\n${fails} FAILED` : '\nall ok'); process.exit(fails ? 1 : 0);
