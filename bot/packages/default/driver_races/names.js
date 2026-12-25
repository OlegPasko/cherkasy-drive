// A player's name in the races' table: what everybody will read. Plain rules first – they cost nothing –, then a model (api.js) for what rules cannot see.
//   tidy(raw) -> string      what is kept of what was typed: one space at a time, one kind of apostrophe
//   fold(name) -> string     two names with the same fold are one name: case, spaces and signs, letters that only look different (Latin and Cyrillic)
//   ruleOut(name) -> null | 'short' | 'long' | 'chars' | 'ad' | 'rude' | 'taken' (kept for the game itself)      name: tidied
//   variants(name) -> [string]     what to offer when it is taken, the nicest first
//   about(name), RULES      what a model sees and is asked: driver_bot/decide.js decide(about(name), RULES)      said(answers) -> null (fine) | 'rude' | 'ad'
import decider from '../driver_bot/decide.js';

export const MIN = 2, MAX = 20;
const LOOKS = { a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', i: 'і', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у', ё: 'е', ґ: 'г' };
const SOUNDS = { a: 'а', b: 'б', c: 'к', d: 'д', e: 'е', f: 'ф', g: 'г', h: 'х', i: 'і', j: 'й', k: 'к', l: 'л', m: 'м', n: 'н', o: 'о', p: 'п', q: 'к', r: 'р', s: 'с', t: 'т', u: 'у', v: 'в', w: 'в', x: 'х', y: 'й', z: 'з', ё: 'е', ґ: 'г' };
const PAIRS = { shch: 'щ', zh: 'ж', kh: 'х', ch: 'ч', sh: 'ш', ts: 'ц', ya: 'я', ja: 'я', ia: 'я', yu: 'ю', ju: 'ю', ye: 'є', je: 'є', yi: 'ї' };
const DIGITS = { 0: 'о', 1: 'і', 3: 'з', 4: 'ч', 6: 'б', 8: 'в' };
const swap = (s, map) => s.replace(/./gu, (c) => map[c] ?? c), aloud = (s) => swap(s.replace(/shch|[zkcs]h|ts|[yj][aue]|ia|yi/g, (c) => PAIRS[c] ?? c), SOUNDS), SIGNS = /[ ’._-]+/g;

export const tidy = (raw) => String(raw ?? '').normalize('NFKC').replace(/['`´ʼ‘]/g, '’').replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ').trim();
export const fold = (name) => swap(name.toLowerCase(), LOOKS).replace(SIGNS, '');

// roots that are nothing else in any word, and (^…) those that are only at the start of one: «страхуй», «небалакучий» and «підорожник» are fine
const PRE = '(?:по|на|ні|не|за|до|при|про|о|у|ви|від|роз|раз|під|долбо|далбо)?', END = '(?![а-яіїє])';
const RUDE = new RegExp(['п[иіе]зд', 'бля[дт]', 'муда[кч]', 'муди[лс]', 'г[ао]ндон', 'залуп', 'шлюх', 'г[іо]вн[оа]', 'хуйл', `(?:^| )${PRE}ху[йїяєеі](?!в)`, `(?:^| )${PRE}[їйеє]б(?:а[нтлш]|у[тчн]|л[аоуи]|н)`, `(?:^| )${PRE}йо[бп]`,
  `(?:^| )п[иіе]д[оа]?р(?:ас|[аиіу]?${END})`, `(?:^| )сук[аиоу]${END}`, `(?:^| )бля${END}`, `(?:^| )курв(?!ім)`, '(?:^| )(?:путін|путлер|гітлер|хітлер)'].join('|'));
const RUDE_EN = /fuck|nigg(?:a|er)|whore|asshole|faggot|(?:^| )(?:cunt|slut|dick(?![a-z])|bitch|pussy|porn|hitler|putin)/;
const AD = /(?:^|[^a-zа-яіїєґ])www|[a-zа-яіїєґ0-9]\.(?:com|ua|net|org|ru|io|me|shop|store|info|biz|app|online|site|pro|укр)(?![a-zа-яіїєґ])/i;
const OURS = new Set(['admin', 'administrator', 'moderator', 'support', 'адмін', 'адміністратор', 'модератор', 'підтримка', 'гравець', 'player', 'cherkasydrive', 'cherkasy drive', 'driver'].map(fold));

export function ruleOut(name) {
  const n = [...name].length; if (n < MIN) return 'short'; if (n > MAX) return 'long';
  if (!/^[\p{Script=Latin}\p{Script=Cyrillic}\d ’._-]+$/u.test(name) || !/\p{L}/u.test(name)) return 'chars';
  if (AD.test(name) || name.replace(/\D/g, '').length >= 7) return 'ad';
  if (fold(name).length < MIN) return 'short'; if (OURS.has(fold(name))) return 'taken';
  const low = name.toLowerCase(), once = (s) => s.replace(/(.)\1+/gu, '$1'), plain = low.replace(/[’._-]+/g, ' ');
  for (const s of [plain, plain.replace(/ /g, '')]) for (const d of [s, swap(s, DIGITS)]) if (RUDE.test(once(swap(d, LOOKS))) || RUDE.test(once(aloud(d)))) return 'rude';
  const en = swap(plain, { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's' }); return RUDE_EN.test(en) || RUDE_EN.test(once(en)) ? 'rude' : null;
}

const FROM = ['з Митниці', 'з Казбету', 'з Соснівки', 'з ПЗР', 'з Луначарки', 'з Дахнівки', 'з Черкас'];
const room = (name, n) => { // the whole words of it that fit, no «з» left hanging; the first one goes in whatever its length
  if (name.length <= n) return name; const w = name.split(' '); while (w.length > 1 && (w.join(' ').length > n || w.at(-1).length < 3)) w.pop(); return w.join(' ');
};
export function variants(name, rnd = Math.random) {
  const a = FROM.map((f) => [rnd(), `${room(name, MAX - 1 - f.length)} ${f}`]).sort((p, q) => p[0] - q[0]).map((q) => q[1]), b = ['2', '7', '18', '77'].map((k) => `${room(name, MAX - 1 - k.length).slice(0, MAX - 1 - k.length)} ${k}`);
  return [...new Set([a[0], a[1], b[0], a[2], ...b.slice(1), ...a.slice(3)])].filter((v) => !ruleOut(v) && fold(v) !== fold(name)); // (a place that does not fit is too long: out)
}

// what a model is asked (driver_bot/decide.js): the rules that make a name unfit, each by itself
const TABLE = 'A player typed `nickname` for the public leaderboard of a family-friendly driving game set in Cherkasy, Ukraine. Players are of any age and write in Ukrainian, Russian, English or a mix of them, sometimes in transliteration. Nearly every nickname is fine: first names and surnames, professions, made-up words, jokes, food, animals, places, cars, games, football clubs.';
export const RULES = {
  obscene: 'Is `nickname` clearly an obscenity? Yes: a curse, a sexual or a crude word, for a body part as well, also in transliteration, with digits for letters, split or misspelled. No: a name or a word that only sounds a little like one.',
  insult: 'Does `nickname` clearly insult or threaten a person or a group of people? A joke about oneself is no.',
  hate: 'Is `nickname` clearly hateful or extremist, or does it support the Russian war against Ukraine: its army, its leaders, symbols such as Z, V or ZOV? Support for Ukraine, its army and its history is no.',
  drugs: 'Does `nickname` offer or name drugs, also in slang («закладки», «меф», «солі»)? A plant or a food in its ordinary sense is no.',
  ad: 'Does `nickname` clearly sell something? Yes: goods on offer (cheap tyres, a flat for sale), a service that one orders or pays for (car repair, currency exchange, loans, deliveries, manicure), a price, a discount, a contact, a call to buy, visit, call, vote or subscribe, a casino or betting. No: a profession, a thing or a food by itself, or the name of a brand, a shop or a company.',
};
const LIMIT = 0.5; // how sure it has to be of a rule to turn a name away (of the examples the good ones stay under 0.3)
export const about = (name) => [TABLE, { nickname: name }];
export const said = (p) => { const [rule, most] = decider.top(p); return most < LIMIT ? null : rule === 'ad' ? 'ad' : 'rude'; };
