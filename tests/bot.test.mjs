// Telegram bot (bot/packages/default/driver_bot) against in-memory fakes of Telegram, GitHub, Spaces and the models:
// the request flows, the issue marker, GitHub events back to the chat, the two-fix limit, place parsing and the
// webhook auth in index.js. Run: node tests/bot.test.mjs
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const dir = '../bot/packages/default/driver_bot/';
const { createBot, markOf, markKey } = require(dir + 'bot.js');
const { parsePlace, fromStart, inCherkasy } = require(dir + 'place.js');
const { createProof, kyivNow } = require(dir + 'proof.js');

function fakes({ verdict = 'accept', commercial = false, kind = 'feature', proofs = [], arts = [] } = {}) {
  const sent = [], files = new Map(), issues = new Map();
  let msgId = 100, issueNo = 0;
  const tg = {
    send: async (chat, text, kb) => { sent.push({ chat, text, kb }); return { message_id: ++msgId }; },
    edit: async (chat, id, text, kb) => { sent.push({ chat, text, kb, edit: id }); return {}; },
    photo: async () => { throw new Error('no example'); },
    answer: async () => {},
    file: async () => Buffer.from('jpeg'),
    call: async (method, p) => { sent.push({ chat: p.chat_id, text: `[${method}]` }); return {}; },
  };
  const gh = {
    create: async ({ title, body, labels }) => { const n = ++issueNo; const i = { number: n, title, body, labels: labels.map((name) => ({ name })), state: 'open', comments: [], html_url: `https://gh/${n}`, created_at: new Date().toISOString() }; issues.set(n, i); return i; },
    get: async (n) => { const i = issues.get(n); if (!i) throw new Error('404'); return i; },
    comment: async (n, body) => { issues.get(n).comments.push(body); },
    labels: async (n, add = [], rm = []) => { const i = issues.get(n); i.labels = i.labels.filter((l) => !rm.includes(l.name)).concat(add.map((name) => ({ name }))); },
    state: async (n, s) => { issues.get(n).state = s; },
  };
  const store = {
    get: async (p) => files.get(p) ?? null,
    getJSON: async (p) => (files.has(p) ? JSON.parse(files.get(p)) : null),
    put: async (p, b) => { files.set(p, b); },
    list: async (p) => [...files.keys()].filter((k) => k.startsWith(p)).sort(),
    del: async (p) => files.delete(p),
    url: (p) => `https://cdn/${p}`,
  };
  const replies = { check: async () => ({ verdict, commercial, kind }), landmark: async ({ osm }) => (/wikidata/.test(osm || '') ? { p: 0.95, is: true, maybe: false } : { p: 0.1, is: false, maybe: false }) };
  const proof = { read: async () => ({ fields: {}, meta: { reader: 'fake', model: 'm', ms: 1200, tokens: { in: 300, out: 50, reasoning: 20 }, tried: ['openai: timeout'], judged: 'judge' } }), judge: () => proofs.shift() }; // each proof sent takes the next verdict
  const geo = { ...require(dir + 'geo.js'), geocode: async (t) => (/Хіміків/.test(t) ? { lat: 49.40684, lon: 32.04566, road: 'проспект Хіміків' } : null), reverse: async () => 'бульвар Шевченка',
    feature: async (w) => (/Дружба/.test(w?.text || '') ? { name: 'Палац культури Дружба Народів', kind: 'amenity/community_centre', osm: 'way/104299448', lat: 49.4378, lon: 32.0725, tags: { wikidata: 'Q12137549', wikipedia: 'uk:Палац культури «Дружба народів»' } } : null) };
  const moderate = { check: async () => arts.shift() || { verdict: 'ok', why: 'acceptable 0.97', p: 0.97, meta: { reader: 'fake', model: 'm', ms: 900 } } };
  return { sent, files, issues, bot: createBot({ tg, gh, store, replies, proof, moderate, geo, adminChat: 1 }) };
}
const CHAT = 42, from = { id: CHAT, username: 'tester', first_name: 'T' };
const msg = (text, extra = {}) => ({ message: { message_id: 1, chat: { id: CHAT, type: 'private' }, from, text, ...extra } });
const tap = (data) => ({ callback_query: { id: 'q', data, from, message: { message_id: 7, chat: { id: CHAT, type: 'private' } } } });
const last = (f) => f.sent.at(-1);
const buttons = (m) => (m.kb || []).flat().map((b) => b.data || b.url);

// place parsing
{
  const a = await parsePlace('https://www.google.com/maps/place/X/@49.44,32.05,17z/data=!3d49.44412!4d32.05912');
  assert.equal(a.lat, 49.44412); assert.equal(a.lon, 32.05912);
  const b = await parsePlace('49.44412, 32.05912');
  assert.ok(inCherkasy(b));
  assert.deepEqual(await parsePlace({ latitude: 49.4, longitude: 32.1 }).then((p) => [p.lat, p.lon]), [49.4, 32.1]);
  assert.equal((await parsePlace('вул. Жужоми, 10')).text, 'вул. Жужоми, 10');
  assert.ok(!inCherkasy(await parsePlace('50.45, 30.52'))); // Kyiv
  assert.deepEqual(fromStart('p4944412_3205912'), { lat: 49.44412, lon: 32.05912 });
  assert.equal(fromStart('p5045000_3052000'), null);
}

// proof judging: time window (Kyiv wall clock, 3 h slack), the 90% bar, the jar's IBAN from another bank
{
  const jar = { title: 'На матеріали', owner: 'Олександр З.', iban: 'UA743220010000026209329368928' };
  const { judge } = createProof({ jar }), judgeWith = (g, j, same = 0.95) => (fields, when) => judge({ ...fields, genuine: g, to_jar: j, same }, when);
  const created = new Date(Date.now() - 3600e3).toISOString(), now = kyivNow();
  const f = (o) => ({ is_payment: true, amount: 50, datetime: now, text: 'Банку поповнено', ...o });
  assert.equal((await judgeWith(0.97, 0.95)(f(), { min: 50, createdAt: created })).verdict, 'ok');
  assert.equal((await judgeWith(0.97, 0.95)(f({ amount: 20 }), { min: 50, createdAt: created })).verdict, 'low');
  assert.equal((await judgeWith(0.97, 0.95)(f({ datetime: kyivNow(new Date(Date.now() - 86400e3)) }), { min: 50, createdAt: created })).verdict, 'old');
  assert.equal((await judgeWith(0.6, 0.95)(f(), { min: 50, createdAt: created })).verdict, 'unsure');
  assert.equal((await judgeWith(0.95, 0.4)(f(), { min: 50, createdAt: created })).verdict, 'unsure');
  assert.equal((await judgeWith(0.95, 0.4)(f({ text: 'ПриватБанк. Платіж успішний', recipient: 'Олександр З., UA74 3220 0100 0002 6209 3293 6892 8' }), { min: 50, createdAt: created })).verdict, 'ok');
  // somebody else was paid and our jar stands in the comment: anybody can write it there
  for (const [j, verdict] of [[0.1, 'wrong_jar'], [0.5, 'unsure']]) assert.equal(judgeWith(0.95, j)(f({ recipient: 'Марія К.', comment: 'Банка «На матеріали» UA743220010000026209329368928', text: 'Переказ на картку\nМарія К.\n-50.00 ₴\nБанка «На матеріали» UA743220010000026209329368928' }), { min: 50, createdAt: created }).verdict, verdict);
  // a list of operations: the sum of one with the recipient of another; a month that does not exist
  assert.equal(judgeWith(0.97, 0.97, 0.3)(f({ amount: 500, recipient: 'Банка «На матеріали»' }), { min: 50, createdAt: created }).verdict, 'unsure'); assert.equal(judgeWith(0.97, 0.97)(f({ datetime: '2026-13-25 11:00' }), { min: 50, createdAt: created }).verdict, 'unreadable');
  // monobank's own operation screen: only the jar title in «quotes» next to "Банка"; the settled jar lowers the bar to 80%
  const mono = { text: 'Поповнення «На матеріали»\nБанка\n-50.00 ₴\nПовторити платіж', recipient: 'Банка «На матеріали»' };
  assert.equal((await judgeWith(0.87, 0.56)(f(mono), { min: 50, createdAt: created })).verdict, 'ok');
  assert.equal((await judgeWith(0.87, 0.56)(f({ text: 'Переказ на картку', recipient: 'На матеріали' }), { min: 50, createdAt: created })).verdict, 'unsure');
  assert.equal((await judgeWith(0.87, 0.95)(f(), { min: 50, createdAt: created })).verdict, 'unsure');
  assert.equal((await judgeWith(0.1, 0.9)(f(), { min: 50, createdAt: created })).verdict, 'unreadable');
  assert.equal((await judgeWith(0.95, 0.95)({ is_payment: false }, { min: 50, createdAt: created })).verdict, 'unreadable');
  assert.equal(judge(null, { min: 50, createdAt: created }).verdict, 'unsure'); assert.equal(judge({ ...f(mono), genuine: null, same: null, to_jar: null }, { min: 50, createdAt: created }).verdict, 'unsure'); // nobody read it, nobody judged it
}

// improve: where -> what -> photo -> confirm -> issue with marker, awaiting payment
{
  const f = fakes();
  await f.bot.onUpdate(msg('/start'));
  assert.match(last(f).text, /Cherkasy Drive/);
  await f.bot.onUpdate(tap('imp'));
  assert.match(last(f).text, /Покращення об'єкта/);
  await f.bot.onUpdate(msg('50.45, 30.52'));
  assert.match(last(f).text, /поза Черкасами/);
  await f.bot.onUpdate(msg('https://maps.google.com/?q=49.44412,32.05912'));
  assert.match(last(f).text, /Що змінити/);
  await f.bot.onUpdate(tap('b'));
  assert.match(last(f).text, /Який об'єкт покращити/);
  await f.bot.onUpdate(msg('49.44412, 32.05912'));
  await f.bot.onUpdate(msg('Фасад зараз бежевий, 9 поверхів, а не 5'));
  assert.match(last(f).text, /Фото/);
  await f.bot.onUpdate(msg(null, { photo: [{ file_id: 'a', file_unique_id: 'u1' }] }));
  assert.match(last(f).text, /Фото додано/);
  await f.bot.onUpdate(tap('n'));
  assert.match(last(f).text, /Перевірте заявку/); assert.match(last(f).text, /Фото: 1/); assert.match(last(f).text, /50 грн/); assert.match(last(f).text, /3D-кузні/);
  await f.bot.onUpdate(tap('sub'));
  const i = f.issues.get(1);
  assert.ok(i, 'issue created');
  assert.deepEqual(JSON.parse(f.files.get(markKey(1))), { chat: CHAT, kind: 'improve', at: [49.44412, 32.05912, 'бульвар Шевченка'] });
  assert.ok(!/tester|<!-- tg:|\b42\b/.test(i.body), i.body);
  assert.match(i.body, /<!-- at:\[49\.44412,32\.05912,"бульвар Шевченка"\] -->/);
  assert.ok(f.sent.some((s) => s.chat === 1 && /@tester/.test(s.text)), 'Oleg sees who asked');
  assert.ok(i.labels.some((l) => l.name === 'awaiting-donation') && i.labels.some((l) => l.name === 'object-improvement'));
  assert.match(i.body, /<img src="https:\/\/cdn\/media\/[0-9a-f]{12}\//);
  assert.ok(f.sent.some((s) => /Драйвер #1/.test(s.text) && /від 50 грн/.test(s.text)), 'donation how-to');
  assert.ok(buttons(last(f)).includes('https://send.monobank.ua/jar/6JmQWTvEpW'));
  assert.ok(f.sent.some((s) => s.chat === 1 && /#1/.test(s.text)), 'admin notified');
  // improve has no fix rounds: closing just reports done
  await f.bot.onGitHub('issues', { action: 'closed', issue: { ...i, state: 'closed', state_reason: 'completed' } });
  assert.match(last(f).text, /оновлено/);
  assert.deepEqual(buttons(last(f)), ['https://driver.ck.ua/?at=49.44412%2C32.05912&road=%D0%B1%D1%83%D0%BB%D1%8C%D0%B2%D0%B0%D1%80+%D0%A8%D0%B5%D0%B2%D1%87%D0%B5%D0%BD%D0%BA%D0%B0&utm_source=telegram']);
  // an older issue with only a typed address: geocoded when it closes
  // (a legacy issue: its mark in the body, none in Spaces)
  f.files.delete(markKey(1));
  f.issues.get(1).body = `${f.issues.get(1).body.replace(/\*\*Де:\*\*.*/, '**Де:**  Проспект Хіміків 44')}\n<!-- tg:{"chat":42,"kind":"improve"} -->`;
  await f.bot.onGitHub('issues', { action: 'closed', issue: { ...f.issues.get(1), state: 'closed', state_reason: 'completed' } });
  assert.match(buttons(last(f))[0], /at=49\.40684%2C32\.04566&road=/);
}

// donation proofs: sure -> donation-ok; partial amounts add up; unsure -> receipt, then a person; reuse refused
{
  const doc = (name = 'r.pdf') => msg(null, { document: { file_id: 'd', file_unique_id: 'u', mime_type: 'application/pdf', file_name: name } });
  const setup = async (proofs) => {
    const f = fakes({ proofs });
    await f.bot.onUpdate(tap('imp')); await f.bot.onUpdate(msg('вул. Смілянська, 2')); await f.bot.onUpdate(msg('Фасад не того кольору'));
    await f.bot.onUpdate(tap('n')); await f.bot.onUpdate(tap('sub'));
    return f;
  };
  let f = await setup([{ verdict: 'low', amount: 20, when: '2026-09-29 13:24', key: 'k1', why: 'g' }, { verdict: 'ok', amount: 30, when: '2026-09-29 13:30', key: 'k2', why: 'g' }]);
  await f.bot.onUpdate(msg('ось'));
  assert.match(last(f).text, /скріншот або квитанцію/);
  await f.bot.onUpdate(doc());
  assert.match(last(f).text, /20 грн.*мінімум.*50 грн/s);
  await f.bot.onUpdate(msg(null, { photo: [{ file_id: 'p', file_unique_id: 'u2' }] }));
  const i = f.issues.get(1);
  assert.ok(i.labels.some((l) => l.name === 'donation-ok') && !i.labels.some((l) => l.name === 'awaiting-donation'));
  assert.match(i.comments.at(-1), /разом 50 грн/); assert.match(i.comments.at(-1), /fake \(m\) за 1\.2 с.*20 на роздуми, оцінив judge.*openai: timeout/);
  assert.ok(f.sent.some((s) => s.chat === 1 && /copyMessage/.test(s.text)), 'proof copied to Oleg');
  await f.bot.onGitHub('issues', { action: 'labeled', label: { name: 'donation-ok' }, issue: i });
  assert.match(last(f).text, /Дякуємо за донат/);

  f = await setup([{ verdict: 'unsure', amount: 50, when: 'x', key: 'k3', why: 'genuine 0.6' }, { verdict: 'unsure', amount: 50, when: 'x', key: 'k3', why: 'genuine 0.7' }]);
  await f.bot.onUpdate(msg(null, { photo: [{ file_id: 'p', file_unique_id: 'u3' }] }));
  assert.match(last(f).text, /квитанція/);
  await f.bot.onUpdate(doc());
  assert.match(last(f).text, /ручну перевірку/); assert.ok(buttons(last(f)).includes('https://t.me/olegpasko'));
  assert.ok(f.issues.get(1).labels.some((l) => l.name === 'donation-review'));
  await f.bot.onUpdate(tap('i:1'));
  assert.match(last(f).text, /на перевірці/);

  f = await setup([{ verdict: 'ok', amount: 50, when: 'x', key: 'same', why: 'g' }]);
  f.files.set('proofs/same.json', '{"n":9}');
  await f.bot.onUpdate(doc());
  assert.match(last(f).text, /вже зараховане/);
  await f.bot.onUpdate(tap('i:1'));
  assert.ok(buttons(last(f)).includes('pf:1'));
}

// a business typed into the improvement flow is steered to ads
{
  const f = fakes({ commercial: true });
  await f.bot.onUpdate(tap('imp'));
  await f.bot.onUpdate(msg('Кав\'ярня Зерно на Смілянській'));
  assert.ok(buttons(last(f)).includes('ad') && buttons(last(f)).includes('go!'));
  await f.bot.onUpdate(tap('go!'));
  assert.match(last(f).text, /Що змінити/);
}

// junk is turned away
{
  const f = fakes({ verdict: 'junk' });
  await f.bot.onUpdate(tap('fb'));
  await f.bot.onUpdate(msg('asdkjh qwe'));
  assert.match(last(f).text, /не відповідь/);
  assert.equal(f.issues.size, 0);
}

// feedback: sorted, free, sent at once; GitHub comments come back, the user's reply goes in
{
  const f = fakes({ kind: 'bug' });
  await f.bot.onUpdate(tap('fb'));
  await f.bot.onUpdate(msg('Машина провалюється під міст біля порту'));
  assert.match(last(f).text, /Баг/);
  await f.bot.onUpdate(tap('sub'));
  const i = f.issues.get(1);
  assert.ok(i.labels.some((l) => l.name === 'bug'));
  assert.match(last(f).text, /прийнято/);
  await f.bot.onGitHub('issue_comment', { action: 'created', issue: i, comment: { body: 'Дякую, виправимо до п\'ятниці', user: { type: 'User' } } });
  assert.match(last(f).text, /Відповідь по заявці #1/); assert.match(last(f).text, /п'ятниці/);
  { // the team's screenshots in a comment go as an album above the text; foreign images stay links
    const M = 'https://everlabs-file-uploads.fra1.digitaloceanspaces.com/driver-bot/media/team/x/';
    const k = f.sent.length;
    await f.bot.onGitHub('issue_comment', { action: 'created', issue: i, comment: { body: `Готово!\n\n![a](${M}a.jpg)\n<img src="${M}b.jpg" width="320">\n![c](https://example.com/c.jpg)`, user: { type: 'User' } } });
    assert.equal(f.sent[k].text, '[sendMediaGroup]');
    assert.match(last(f).text, /Готово!/); assert.doesNotMatch(last(f).text, /a\.jpg|b\.jpg/); assert.match(last(f).text, /example\.com\/c\.jpg/);
  }
  const n = f.sent.length;
  await f.bot.onGitHub('issue_comment', { action: 'created', issue: i, comment: { body: '// internal note', user: { type: 'User' } } });
  await f.bot.onGitHub('issue_comment', { action: 'created', issue: i, comment: { body: 'x <!-- bot -->', user: { type: 'User' } } });
  assert.equal(f.sent.length, n, 'internal and echoed comments stay in GitHub');
  await f.bot.onUpdate(tap('s:1'));
  await f.bot.onUpdate(msg('Ще й на мості через Дніпро'));
  assert.match(i.comments.at(-1), /Користувач/); assert.match(i.comments.at(-1), /мості/);
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(f.sent.some((x) => x.chat === 1 && /Гравець відповів/.test(x.text) && /мості/.test(x.text)), 'the admin chat hears the reply');
  // reply-to-message shortcut
  await f.bot.onUpdate(msg('І ще одне', { reply_to_message: { from: { is_bot: true }, text: '💬 Відповідь по заявці #1' } }));
  assert.match(i.comments.at(-1), /І ще одне/);
  // someone else's issue is refused
  f.files.set(markKey(1), f.files.get(markKey(1)).replace('"chat":42', '"chat":7'));
  await f.bot.onUpdate(tap('i:1'));
  assert.match(last(f).text, /не знайдено/);
}

// van ad: no place step (vans drive all over the city); back from "what" returns to the formats
{
  const f = fakes();
  await f.bot.onUpdate(tap('ad'));
  assert.match(last(f).text, /бусах/);
  await f.bot.onUpdate(tap('t:van'));
  assert.match(last(f).text, /Що рекламуємо/);
  await f.bot.onUpdate(tap('b'));
  assert.match(last(f).text, /Оберіть формат/);
  await f.bot.onUpdate(tap('t:van'));
  await f.bot.onUpdate(msg('Пекарня Колосок. Хліб щоранку, доставка по місту. kolosok.ck.ua'));
  await f.bot.onUpdate(tap('n'));
  assert.match(last(f).text, /борту буса/);
  await f.bot.onUpdate(tap('n'));
  assert.match(last(f).text, /2 000 грн|2000 грн/);
  await f.bot.onUpdate(tap('sub'));
  assert.ok(f.issues.get(1).labels.some((l) => l.name === 'ad-van'));
}

// a landmark: the OSM object has wikidata -> `landmark` label and a note to add it to the maps; a plain house gets neither
{
  const f = fakes();
  await f.bot.onUpdate(tap('imp')); await f.bot.onUpdate(msg('Палац культури Дружба народів')); await f.bot.onUpdate(msg('Фасад зараз інший, з мозаїкою'));
  await f.bot.onUpdate(tap('n')); await f.bot.onUpdate(tap('sub'));
  const i = f.issues.get(1);
  assert.ok(i.labels.some((l) => l.name === 'landmark')); assert.match(i.body, /Схоже на лендмарк/); assert.match(i.body, /places\.js/);
  const g = fakes();
  await g.bot.onUpdate(tap('imp')); await g.bot.onUpdate(msg('вул. Смілянська, 2')); await g.bot.onUpdate(msg('Фасад не того кольору'));
  await g.bot.onUpdate(tap('n')); await g.bot.onUpdate(tap('sub'));
  assert.ok(!g.issues.get(1).labels.some((l) => l.name === 'landmark'));
}

// ad artwork: a clear no is turned away (not counted), an unsure one goes on the issue with `art-review`
{
  const f = fakes({ arts: [{ verdict: 'reject', reason: 'politics', why: 'acceptable 0.08' }, { verdict: 'review', why: 'acceptable 0.6' }] });
  const pic = (id) => msg(undefined, { document: { file_id: id, file_unique_id: id, mime_type: 'image/png', file_name: 'art.png' } });
  await f.bot.onUpdate(tap('ad'));
  await f.bot.onUpdate(tap('t:bb'));
  await f.bot.onUpdate(msg('49.43, 32.06'));
  await f.bot.onUpdate(msg('Кав\'ярня Зерно. Кава, сніданки. zerno.ck.ua'));
  await f.bot.onUpdate(tap('n'));
  assert.match(last(f).text, /для білборда/);
  await f.bot.onUpdate(pic('a1'));
  assert.match(last(f).text, /не можемо розмістити – політика/);
  await f.bot.onUpdate(pic('a2'));
  assert.match(last(f).text, /перегляне людина/);
  await f.bot.onUpdate(msg('Логотип по центру, будь ласка'));
  await f.bot.onUpdate(tap('n'));
  assert.match(last(f).text, /Макет: 1/);
  await f.bot.onUpdate(tap('b'));
  assert.match(last(f).text, /Ваша картинка/);
  await f.bot.onUpdate(tap('n'));
  await f.bot.onUpdate(tap('sub'));
  const i = f.issues.get(1);
  assert.ok(i.labels.some((l) => l.name === 'art-review'));
  assert.match(i.body, /Макет замовника/); assert.match(i.body, /⛔ відхилено/); assert.match(i.body, /Логотип по центру/);
}

// ad: type -> place -> what -> photos -> confirm; done -> check; two fixes, the third goes to Oleg
{
  const f = fakes();
  await f.bot.onUpdate(tap('ad'));
  await f.bot.onUpdate(tap('t:ad_bb'));
  assert.match(last(f).text, /вхід у ваш заклад/);
  await f.bot.onUpdate(tap('hm'));
  assert.match(last(f).text, /Затисніть пальцем/);
  await f.bot.onUpdate(msg('https://www.google.com/maps/@49.43,32.06,19z'));
  await f.bot.onUpdate(msg('Кав\'ярня Зерно. Кава, сніданки. zerno.ck.ua'));
  await f.bot.onUpdate(tap('n'));
  await f.bot.onUpdate(tap('n'));
  assert.match(last(f).text, /2 000 грн|2000 грн/);
  await f.bot.onUpdate(tap('sub'));
  const i = f.issues.get(1);
  assert.ok(i.labels.some((l) => l.name === 'ad-billboard'));
  const close = () => f.bot.onGitHub('issues', { action: 'closed', issue: { ...f.issues.get(1), state_reason: 'completed' } });
  await close();
  assert.deepEqual(buttons(last(f)).slice(1), ['ok:1', 'fx:1']); assert.match(buttons(last(f))[0], /^https:\/\/driver\.ck\.ua\/\?at=49\.43000/);
  for (const k of [1, 2]) {
    f.issues.get(1).state = 'closed'; f.issues.get(1).state_reason = 'completed';
    await f.bot.onUpdate(tap('fx:1'));
    assert.match(last(f).text, new RegExp(`правка ${k} з 2`));
    await f.bot.onUpdate(msg('Логотип замалий'));
    assert.equal(f.issues.get(1).state, 'open');
    assert.ok(f.issues.get(1).labels.some((l) => l.name === `rework-${k}`));
  }
  await f.bot.onUpdate(tap('fx:1'));
  assert.match(last(f).text, /@olegpasko/);
  f.issues.get(1).state = 'closed';
  await f.bot.onUpdate(tap('i:1'));
  assert.ok(buttons(last(f)).includes('ok:1'));
  await f.bot.onUpdate(tap('ok:1'));
  assert.ok(f.issues.get(1).labels.some((l) => l.name === 'confirmed'));
  await f.bot.onUpdate(tap('my'));
  assert.match(buttons(last(f))[0], /^i:1$/);
}

// deep link from the game map
{
  const f = fakes();
  await f.bot.onUpdate(msg('/start imp_p4944412_3205912'));
  assert.ok(f.sent.some((s) => /Точку з гри/.test(s.text)));
  assert.match(last(f).text, /Що змінити/);
}

// an ad from a map point: the type is asked, the place is not
{
  const f = fakes();
  await f.bot.onUpdate(msg('/start ad_p4944412_3205912'));
  assert.match(last(f).text, /Реклама в грі/);
  await f.bot.onUpdate(tap('t:bb'));
  assert.match(last(f).text, /Що рекламуємо/);
}

// news: offered on /start, subscribe by button or deep link, the menu flips to unsubscribe, /stop drops it
{
  const f = fakes();
  await f.bot.onUpdate(msg('/start'));
  assert.match(last(f).text, /Оновлення гри/);
  assert.equal(buttons(last(f))[0], 'nw:1');
  await f.bot.onUpdate(tap('nw:1'));
  assert.ok(f.files.has(`subs/${CHAT}.json`));
  assert.match(last(f).text, /підписані/);
  assert.equal(last(f).edit, undefined); // under a news post: answered below it, the post stays
  await f.bot.onUpdate(tap('m'));
  assert.ok(buttons(last(f)).includes('nw:0'));
  await f.bot.onUpdate(msg('/stop'));
  assert.ok(!f.files.has(`subs/${CHAT}.json`));
  await f.bot.onUpdate(msg('/start sub'));
  assert.ok(f.files.has(`subs/${CHAT}.json`));
  await f.bot.onUpdate(msg('/start'));
  assert.doesNotMatch(last(f).text, /Нічого не додали/);
}

// daily news (news.js): only after 21:00 Kyiv, the model only when main has new commits, one post a day, fallbacks
{
  const { createNews, kyiv } = require(dir + 'news.js');
  assert.deepEqual(kyiv(new Date('2026-09-30T18:00:00Z')), { day: '2026-09-30', hour: 21 }); // summer: UTC+3
  assert.deepEqual(kyiv(new Date('2026-12-01T19:30:00Z')), { day: '2026-12-01', hour: 21 }); // winter: UTC+2
  const f = fakes(), sent = f.sent, realFetch = globalThis.fetch;
  let head = 'a1', commits = [], asked = [], answers = [];
  const gh = { log: async (base) => { assert.equal(base, f.files.has('news/cursor.json') ? JSON.parse(f.files.get('news/cursor.json')).sha : 'a0'); return { head, commits }; } };
  globalThis.fetch = async (url, o) => { asked.push(url); const a = answers.shift(); if (a instanceof Error) throw a;
    return { ok: true, json: async () => ({ choices: [{ message: { content: a } }] }) }; };
  const tg = { send: async (chat, text, kb) => { if (chat === 13) { const e = new Error('tg: blocked'); e.tg = { error_code: 403 }; throw e; } sent.push({ chat, text, kb }); } };
  f.files.set('news/last.json', JSON.stringify({ day: '2026-09-29', sha: 'a0' }));
  for (const c of [42, 7, 13]) f.files.set(`subs/${c}.json`, '{}');
  const news = createNews({ tg, gh, store: { ...f.bot && {}, get: async (p) => f.files.get(p) ?? null, getJSON: async (p) => (f.files.has(p) ? JSON.parse(f.files.get(p)) : null),
    put: async (p, b) => { f.files.set(p, b); }, list: async (p) => [...f.files.keys()].filter((k) => k.startsWith(p)), del: async (p) => f.files.delete(p) },
    writers: [{ name: 'openai', url: 'u1', key: 'k', model: 'm' }, { name: 'deepseek', url: 'u2', key: 'k', model: 'g' }, { name: 'off', url: 'u3', key: '', model: 'x' }],
    adminChat: 1, sleep: async () => {} });
  const at = (h, d = '2026-09-30') => new Date(`${d}T${String(h - 3).padStart(2, '0')}:00:00Z`);
  try {
    assert.match((await news.daily({ now: at(20) })).skip, /before 21/);
    assert.match((await news.daily({ now: at(21) })).skip, /no new commits/); // same head: GitHub only, no model
    assert.equal(asked.length, 0);
    assert.equal(JSON.parse(f.files.get('news/cursor.json')).day, '2026-09-30');
    assert.match((await news.daily({ now: at(22) })).skip, /done for 2026-09-30/);
    head = 'b2'; commits = [{ sha: 'b1', message: 'Update docs' }, { sha: 'b2', message: 'Tidy tests' }]; answers = ['NONE'];
    assert.match((await news.daily({ now: at(21, '2026-10-01') })).skip, /nothing for players in 2 commits \(openai\)/);
    assert.equal(JSON.parse(f.files.get('news/cursor.json')).sha, 'b2');
    head = 'c1'; commits = [{ sha: 'c1', message: 'Hand-build the market' }];
    answers = [new Error('HTTP 500'), '🗞 <b>Що нового</b>\n\n🏛 Ри\u0301нок — як справжній, і з\'явився дах.'];
    const r = await news.daily({ now: at(21, '2026-10-02') });
    assert.deepEqual([r.writer, r.sent, r.dropped, r.sha], ['deepseek', 2, 1, 'c1']);
    assert.equal(r.text, '🗞 <b>Що нового</b>\n\n🏛 Ринок – як справжній, і з’явився дах.'); // no em-dash, no stress mark, a real apostrophe
    assert.deepEqual(asked, ['u1/chat/completions', 'u1/chat/completions', 'u2/chat/completions']); // the NONE run, then u1 fails, u2 writes
    assert.ok(!f.files.has('subs/13.json')); // blocked the bot: unsubscribed
    assert.equal(JSON.parse(f.files.get('news/last.json')).day, '2026-10-02');
    assert.ok(f.files.get('news/2026-10-02.html').startsWith('🗞'));
    assert.deepEqual(sent.filter((m) => m.chat !== 1).map((m) => m.kb.flat().map((b) => b.url || b.data)), [['https://driver.ck.ua/', 'nw:0'], ['https://driver.ck.ua/', 'nw:0']]);
    assert.match(sent.at(-1).text, /надіслано 2, відписались 1/); // the report to Oleg
    head = 'd1'; commits = [{ sha: 'd1', message: 'x' }]; answers = ['<script>x</script>', 'Просто текст'];
    await assert.rejects(news.daily({ now: at(22, '2026-10-03') }), /no writer: openai: bad shape; deepseek: bad shape/);
    assert.equal(sent.at(-1).text.startsWith('📰 Оновлення 2026-10-03 не вийшло'), true); // Oleg hears about it
    assert.equal(sent.filter((m) => m.chat !== 1).length, 2); // nobody else got anything; the cursor stays for a retry
    assert.equal(JSON.parse(f.files.get('news/cursor.json')).sha, 'c1');
    const n = sent.length; answers = ['🗞 ok']; const d = await news.daily({ now: at(23, '2026-10-03'), dry: true });
    assert.deepEqual([d.text, sent.length, JSON.parse(f.files.get('news/cursor.json')).sha], ['🗞 ok', n, 'c1']); // dry: nothing sent or stored
  } finally { globalThis.fetch = realFetch; }
}

// the models: GPT-6 Luna reads, writes the news and judges (the Decisions API), DeepSeek stands in for each
{
  const { chain, askReaders } = require(dir + 'readers.js'), { createDecide, top } = require(dir + 'decide.js'), { createReplies } = require(dir + 'replies.js'), { createModeration } = require(dir + 'moderate.js'), { buildNews } = require(dir + 'index.js');
  const realFetch = globalThis.fetch, warn = console.warn, AI = 'https://api.openai.com/v1/', DS = 'https://api.deepseek.com/chat/completions'; let asked = [], up = true, says = {}, decline = [], words = '{"amount": 50}'; console.warn = () => {};
  globalThis.fetch = async (url, { headers, body, signal }) => { // says: { [question]: p | { [value]: p } }, what the Decisions API answers; decline: the questions it does not; words: what a chat answers
    assert.ok(signal instanceof AbortSignal, 'nobody waits for ever'); const q = JSON.parse(body); asked.push([url, headers.authorization, q]); if (url.startsWith(AI) && !up) return { ok: false, status: 429, json: async () => ({ error: { code: 'rate_limit_exceeded' } }) };
    if (url === `${AI}decisions`) return { ok: true, json: async () => ({ model: q.model, usage: { input_tokens: 77 }, answers: odd ?? q.questions.map(({ type, name, choices }) => (decline.includes(name) ? { type: 'refusal', name } : type === 'predicate' ? { type, name, probability: says[name] ?? 0.02 }
      : { type, name, choice: top(says[name])[0], confidence: 0.9, probabilities: choices.map(({ value }) => ({ value, probability: says[name][value] ?? 0 })) })) }) };
    return { ok: true, json: async () => ({ model: q.model, usage: { prompt_tokens: 9, completion_tokens: 3 }, choices: [{ message: { content: typeof q.messages[0].content === 'string' ? '🗞 <b>Що нового</b>' : words } }] }) };
  };
  let odd = null; // the answers themselves, when they are not what the API promises
  const env = { OPENAI_API_KEY: 'o', DEEPSEEK_API_KEY: 'd' }, png = { image: Buffer.from([0]), mime: 'image/png' }, reset = (o = {}) => { asked = []; ({ up = true, says = {}, decline = [], words = '{"amount": 50}', odd = null } = o); };
  try {
    { // reading
      const seen = [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }, { type: 'text', text: '{"a":1}' }, { type: 'text', text: 'read' }], parts = [png, { a: 1 }, 'read'];
      let r = await askReaders(chain(env), parts); assert.deepEqual([r.fields.amount, r.meta.reader, r.meta.model, r.meta.tried, asked.length], [50, 'openai', 'gpt-6-luna', [], 1]);
      assert.equal(asked[0][1], 'Bearer o'); assert.deepEqual(asked[0][2], { model: 'gpt-6-luna', messages: [{ role: 'user', content: seen }], reasoning_effort: 'low' }); // no temperature: it sets its own
      reset({ up: false }); r = await askReaders(chain(env), parts); assert.deepEqual([r.meta.reader, r.meta.tried, asked[1][0], asked[1][1], asked[1][2].temperature, 'thinking' in asked[1][2]], ['deepseek', ['openai: HTTP 429'], DS, 'Bearer d', 0, false]);
      reset(); r = await askReaders(chain({ ...env, OPENAI_API_KEY: '' }), parts); assert.deepEqual([r.meta.reader, r.meta.tried, asked.length], ['deepseek', [], 1]); // no key: not even tried
    }
    { // judging: a yes or a no as a probability, a list as one for each value
      const decide = createDecide(env), Q = { rude: 'Is it rude?', kind: { ask: 'Which one?', of: { a: 'the first', b: 'the second' } } }, parts = ['A reply.', { reply: 'х' }, png];
      reset({ says: { rude: 0.3, kind: { a: 0.2, b: 0.8 } } }); let r = await decide(parts, Q); assert.deepEqual(r.answers, { rude: 0.3, kind: { a: 0.2, b: 0.8 } }); assert.deepEqual([r.meta.reader, r.meta.model, r.meta.tokens, r.meta.tried, asked.length], ['openai', 'gpt-6-luna', { in: 77 }, [], 1]); assert.deepEqual(top(r.answers.kind), ['b', 0.8]);
      assert.deepEqual(asked[0], [`${AI}decisions`, 'Bearer o', { model: 'gpt-6-luna', input: [{ role: 'user', content: [{ type: 'input_text', text: 'A reply.' }, { type: 'input_json', data: { reply: 'х' } }, { type: 'input_image', image_url: 'data:image/png;base64,AA==' }] }],
        questions: [{ type: 'predicate', name: 'rude', instructions: 'Is it rude?' }, { type: 'choice', name: 'kind', instructions: 'Which one?', choices: [{ value: 'a', description: 'the first' }, { value: 'b', description: 'the second' }] }] }]);
      // it fails, or declines one of them: DeepSeek gets all of them, in words; a list comes back as numbers that make 1, or as the value itself
      for (const o of [{ up: false }, { says: { rude: 0.3, kind: { a: 1 } }, decline: ['rude'] }]) { reset({ ...o, words: '{"rude": 0.9, "kind": {"a": 0.3, "b": 0.1}}' }); r = await decide(parts, Q); assert.deepEqual(r.answers, { rude: 0.9, kind: { a: 0.3 / 0.4, b: 0.1 / 0.4 } }); assert.deepEqual([r.meta.reader, r.meta.tried, asked.length], ['deepseek', [o.up === false ? 'openai: HTTP 429 rate_limit_exceeded' : 'openai: declined rude'], 2]); }
      const text = asked[1][2].messages[0].content.at(-1).text; for (const w of ['Is it rude?', 'Which one?', '"a": the first', '"b": the second', 'JSON only']) assert.ok(text.includes(w), w); assert.deepEqual(asked[1][2].messages[0].content.slice(0, 3).map((p) => p.type), ['text', 'text', 'image_url']); assert.deepEqual(asked[1][2].thinking, { type: 'disabled' }); // (somebody waits)
      // an answer that is none: a list without numbers, a word for a number, a question left out
      const fine = { type: 'predicate', name: 'rude', probability: 0.1 }; for (const bad of [[fine, { type: 'choice', name: 'kind', choice: 'a', probabilities: [] }], [{ ...fine, probability: 'unknown' }, { type: 'choice', name: 'kind', choice: 'a', probabilities: [{ value: 'a', probability: 1 }] }], [fine], []]) { reset({ odd: bad, words: '{"rude": 0.2, "kind": "b"}' }); r = await decide(parts, Q); assert.deepEqual([r.answers.rude, top(r.answers.kind)[0], r.meta.reader, r.meta.tried], [0.2, 'b', 'deepseek', ['openai: no numbers']], JSON.stringify(bad)); }
      reset({ up: false, words: '{"rude": 0, "kind": "b"}' }); assert.deepEqual((await decide(parts, Q)).answers, { rude: 0, kind: { a: 0, b: 1 } });
      for (const bad of ['{"rude": 0.9}', '{"rude": "yes", "kind": "a"}', '{"rude": 7, "kind": "a"}', '{"rude": 0.1, "kind": {"c": 1}}', '{"rude": 0.1, "kind": {"a": "much"}}', 'no idea']) { reset({ up: false, words: bad }); r = await decide(parts, Q); assert.equal(r.answers, null, bad); assert.match(r.meta.tried.at(-1), /^deepseek: no (numbers|JSON)$/, bad); }
      reset(); r = await createDecide({})(parts, Q); assert.deepEqual([r.answers, r.meta.tried, asked.length], [null, [], 0]); // no keys at all: it says so and does not throw
    }
    { // typed replies: turned away only when it is sure, let through when nobody can judge; a landmark
      const { check, landmark } = createReplies({ decide: createDecide(env) }), ask = { question: 'Which building?', message: 'школа 17' };
      reset(); assert.deepEqual(await check(ask), { verdict: 'accept', commercial: false, kind: undefined }); assert.deepEqual(asked[0][2].questions.map((q) => q.name), ['junk', 'off_topic']); assert.deepEqual(asked[0][2].input[0].content[1].data, { bot_question: 'Which building?', reply: 'школа 17' });
      for (const [p, verdict] of [[{ junk: 0.65, off_topic: 0.75 }, 'accept'], [{ junk: 0.9 }, 'junk'], [{ off_topic: 0.9 }, 'off_topic'], [{ junk: 0.9, off_topic: 0.95 }, 'junk']]) { reset({ says: p }); assert.equal((await check(ask)).verdict, verdict, JSON.stringify(p)); }
      reset({ says: { commercial: 0.8, kind: { feature: 0.1, bug: 0.7, feedback: 0.2 } } }); assert.deepEqual(await check({ ...ask, commercial: true, kind: true }), { verdict: 'accept', commercial: true, kind: 'bug' }); reset({ says: { commercial: 0.6 } }); assert.equal((await check({ ...ask, commercial: true })).commercial, false);
      reset({ up: false, words: 'hm' }); assert.deepEqual(await check(ask), { verdict: 'accept' }); assert.equal(await landmark({ request: 'театр', osm: null }), null);
      for (const [p, is, maybe] of [[0.88, true, false], [0.5, false, true], [0.2, false, false]]) { reset({ says: { landmark: p } }); assert.deepEqual(await landmark({ request: 'театр', osm: null }), { p, is, maybe }); } assert.deepEqual(asked[0][2].input[0].content[1].data, { request: 'театр', osm_object: 'not found' }); reset(); await check({ question: 'x', message: '' }); assert.equal(asked.length, 0);
    }
    { // artwork: the picture as a whole and each rule, the worst answer decides
      const { check } = createModeration({ decide: createDecide(env) });
      for (const [p, verdict, reason] of [[{ fit: 0.95 }, 'ok', null], [{ fit: 0.9, scam: 0.5 }, 'review', 'scam'], [{ fit: 0.6, scam: 0.22, politics: 0.22 }, 'review', null], [{ fit: 0.9, drugs: 0.93, scam: 0.4 }, 'reject', 'drugs'], [{ fit: 0.1 }, 'reject', null]]) { reset({ says: p }); const r = await check(png.image, 'image/png', { what: 'Кав’ярня' }); assert.deepEqual([r.verdict, r.reason], [verdict, reason]); assert.match(r.why, /^acceptable [01]\.\d\d$/); assert.equal(r.meta.reader, 'openai'); }
      assert.deepEqual(asked[0][2].input[0].content.map((c) => c.type), ['input_text', 'input_image', 'input_json']); reset({ up: false, words: '{}' }); assert.deepEqual([(await check(png.image, 'image/png')).verdict, (await check(png.image, 'image/png')).p], ['review', null]);
    }
    { // a donation: one look reads it, another judges what was read; what the reader itself says of "genuine" counts for nothing
      const jar = { title: 'На матеріали', owner: 'Олександр З.', iban: 'UA743220010000026209329368928' }, { read, judge } = createProof({ readers: chain(env), decide: createDecide(env), jar }), words = JSON.stringify({ is_payment: true, amount: 50, datetime: kyivNow(), recipient: null, text: 'Банку поповнено', genuine: 1, same: 1, to_jar: 1 }), when = { min: 50, createdAt: new Date(Date.now() - 3600e3).toISOString() };
      reset({ words, says: { genuine: 0.95, same: 0.9, to_jar: 0.93 } }); let r = await read(png.image, 'image/png'); assert.deepEqual([r.fields.genuine, r.fields.same, r.fields.to_jar, r.meta.reader, r.meta.judged, r.meta.pdf, judge(r.fields, when).verdict], [0.95, 0.9, 0.93, 'openai', 'openai', false, 'ok']); assert.deepEqual(asked.map((q) => q[0]), [`${AI}chat/completions`, `${AI}decisions`]);
      assert.deepEqual(asked[1][2].input[0].content[2].data, { payment: { amount: 50, time: JSON.parse(words).datetime, recipient: null }, expected_jar: jar });
      reset({ words, says: { genuine: 0.1 } }); r = await read(png.image, 'image/png'); assert.equal(judge(r.fields, when).verdict, 'unreadable');
      const mute = createProof({ readers: chain(env), decide: createDecide({}), jar }); reset({ words }); r = await mute.read(png.image, 'image/png'); assert.deepEqual([r.fields.genuine, r.fields.to_jar, r.meta.judged, mute.judge(r.fields, when).verdict], [null, null, null, 'unsure']); // nobody to judge: a person does
      reset({ up: false, words: JSON.stringify({ ...JSON.parse(words), genuine: 0.92, same: 0.9, to_jar: 0.91 }) }); r = await read(png.image, 'image/png'); assert.deepEqual([r.meta.reader, r.meta.judged, r.meta.tried, judge(r.fields, when).verdict], ['deepseek', 'deepseek', ['openai: HTTP 429', 'judge openai: HTTP 429 rate_limit_exceeded'], 'ok']); // DeepSeek does both
    }
    reset({ up: false }); const news = buildNews({ ...env, SPACES_KEY: 'none' }); assert.equal((await news.write([{ message: 'x' }])).writer, 'deepseek'); up = true; assert.equal((await news.write([{ message: 'x' }])).writer, 'openai');
    assert.match(asked.at(-1)[2].messages[0].content, /Lunacharka – Луначарка[^]*Коміти:\n- x$/); // the commits name places in Latin letters: a guess once made it «міст Луначарського»
    assert.deepEqual([asked.at(-1)[2].model, asked.at(-1)[2].reasoning_effort, 'temperature' in asked.at(-1)[2]], ['gpt-6-luna', 'high', false]);
  } finally { globalThis.fetch = realFetch; console.warn = warn; }
}

// webhook auth in index.js
{
  process.env.TELEGRAM_WEBHOOK_SECRET = 'tgs'; process.env.GITHUB_WEBHOOK_SECRET = 'ghs';
  const { main } = require(dir + 'index.js');
  assert.equal((await main({ __ow_headers: {}, __ow_body: '{}' })).statusCode, 403);
  assert.equal((await main({ __ow_headers: {}, __ow_body: '{}', job: 'news' })).statusCode, 403); // a web call never runs the news job
  assert.equal((await main({ __ow_headers: { 'x-telegram-bot-api-secret-token': 'nope' }, __ow_body: '{}' })).statusCode, 403);
  const body = JSON.stringify({ zen: 'hi' });
  const sig = 'sha256=' + crypto.createHmac('sha256', 'ghs').update(body).digest('hex');
  const r = await main({ __ow_headers: { 'x-hub-signature-256': sig, 'x-github-event': 'ping' }, __ow_body: body });
  assert.deepEqual([r.statusCode, r.body], [200, 'no marker']);
  assert.equal((await main({ __ow_headers: { 'x-hub-signature-256': 'sha256=00', 'x-github-event': 'ping' }, __ow_body: body })).statusCode, 403);
}

console.log('bot: ok');
