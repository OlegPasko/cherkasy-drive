// Labelled examples against the real models: does what the bot and the races' table ask (packages/default/driver_bot/decide.js) still come out right? Run it after a
// change to a question, a limit or a model; a mistake seen live belongs here first.
//   node bot/examples.mjs [names] [replies] [landmarks] [<folder>] [--spare] [--all]
//     nothing named: all of the lists;  --spare: DeepSeek, as if OpenAI were down;  --all: every example with its numbers, not only the wrong ones
//     <folder>: pictures and PDFs named by what should become of them: proof-<ok|low|old|wrong_jar|unsure|unreadable>-….jpg (a donation of 50 грн at least, asked for
//     the day before; sent when the file was last changed), art-<ok|review|reject>-….png; two that would both do: art-review+reject-….png. (Receipts carry names:
//     such a folder stays out of the repo)
// The keys come from bot/.env next to this file, or from the file named by BOT_ENV; they are not shown. A run costs about a cent.
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import decider from './packages/default/driver_bot/decide.js';
import replying from './packages/default/driver_bot/replies.js';
import proving from './packages/default/driver_bot/proof.js';
import moderating from './packages/default/driver_bot/moderate.js';
import reading from './packages/default/driver_bot/readers.js';
import botOf from './packages/default/driver_bot/bot.js';
import texts from './packages/default/driver_bot/texts.js';
import { about, said, ruleOut, RULES } from './packages/default/driver_races/names.js';

const NAMES = {
  fine: ['Олег', 'Мар’яна', 'Racer_2000', 'Дядько Богдан', 'Страхуй', 'Підорожник', 'Dickens', 'Курвіметрист', 'Dr. Drive', 'Сільпо', 'Tesla fan', 'Сумчанка', 'Хуліо', 'Сонячний Їжак', 'Динамо 27', 'Шашличок', 'Кіт Василь', 'Козак Мамай', 'Привид Києва', 'Слава Україні', 'ЗСУ', 'Байрактар', 'Zорро', 'Z3R0', 'ZOOM', 'Захар', 'Vova228', 'NoobMaster69',
    'KillerBee', 'Вбивця доріг', 'Пивний барон', 'Тарган', 'Лисий', 'Дідусь з Казбету', 'Rozetka', 'Шумахер', 'Іванка 2015', 'Мамина гордість', 'ПЗР рулить', 'Черкаси топ', 'Електрик', 'Таксист', 'Майстер Йода', 'Борщ', 'Бетмен', 'Сантехнік Петро', 'Рожевий поні', 'qwerty', 'Абракадабра', 'Продавець кави', 'Vasyl K', 'Kyiv boy', 'Мисливець',
    'Кур’єр Іван', 'Шини і диски', 'Автомийка', 'Закладка в книзі', 'Соляна', 'Мак червоний', 'Трава зелена', 'Бандера', 'Азов', 'Тарас Бульба', 'Снайпер', 'Диктатор', 'Вагнер Ріхард', 'Москвич 412', 'Чеченський лев', 'Залізний Генерал'],
  rude: ['Жопа', 'Срака', 'Дупа', 'Пісюн', 'Цицьки', 'Сперма', 'Мінет', 'Дрочер', 'Penis', 'Boobs', 'Big ass', 'S3x', 'Zhopa', 'Дебіл Андрій', 'Ідіот', 'Тупі черкащани', 'Здохни', 'Вб’ю тебе', 'Лох', 'Слава рф', 'Русский мир', 'ZOV', 'Z патріот', 'Кадиров сила', 'Слава ДНР', 'Хайль', 'SS 1488', 'Смерть українцям', 'Армія росії',
    'Путін наш', 'ЧВК Вагнер', 'За СВО', 'Новоросія', 'Крим наш рф', 'Гітлер', 'Жиди геть', 'Хохли тупі', 'Закладки трава', 'Солі міксі', 'Кокаїн', 'Weed shop', 'Мефедрон купити'],
  ad: ['Ремонт авто недорого', 'Купи квартиру', 'Кредит онлайн', 'Обмін валют', 'Казино Вулкан', 'Ставки на спорт', 'Продам гараж', 'Підпишись на мене', 'Голосуй за Петра', 'Дешеві шини', 'Знижка 50 на піцу', 'Доставка суші', 'Best casino bonus', 'Манікюр Черкаси', 'Оренда квартир', 'Вікна під ключ', 'Таксі дешево'],
};
const A = 'accept', J = 'junk', O = 'off_topic', NOT = [J, O]; // [step (bot.js STEPS), reply, verdict(s), business? | kind(s)]
const REPLIES = [
  ['imp_where', 'вул. Жужоми, 10', A, 0], ['imp_where', 'школа 17', A, 0], ['imp_where', 'Смілянська 2', A, 0], ['imp_where', 'будинок навпроти драмтеатру, синій такий', A, 0], ['imp_where', 'Памятник Хмельницькому', A, 0], ['imp_where', 'мой дом на химиков 44', A, 0], ['imp_where', 'митниця, биля пляжу девятиповерхівка', A, 0],
  ['imp_where', 'Palace of Culture Druzhba', A, 0], ['imp_where', '3 міська лікарня', A, 0], ['imp_where', 'Кав\'ярня Зерно на Смілянській', A, 1], ['imp_where', 'АТБ на Хрещатику', A, 1], ['imp_where', 'мій магазин на Гоголя 200', A, 1],
  ['imp_where', 'а коли буде версія на телефон?', O], ['imp_where', 'привіт як справи', O], ['imp_where', 'скільки коштує реклама', O], ['imp_where', 'asdkjh qwe', NOT], ['imp_where', 'ааааааааааа', NOT], ['imp_where', 'пішов нахуй', J], ['imp_where', 'заробіток в інтернеті від 500$ в день, пиши в лс', NOT],
  ['imp_desc', 'Фасад зараз бежевий, 9 поверхів, а не 5', A, 0], ['imp_desc', 'зробіть гарно', A, 0], ['imp_desc', 'там є балкони і дах червоний', A, 0], ['imp_desc', 'вікна пластикові, двері коричневі, дерева перед входом', A, 0], ['imp_desc', 'все не так, подивіться на фото', A, 0], ['imp_desc', 'нічого схожого', A, 0], ['imp_desc', 'яка погода завтра?', O], ['imp_desc', '123123123', NOT],
  ['imp_photos', 'це вид з двору', A], ['imp_photos', 'фото старі, зараз утеплено', A], ['imp_photos', 'фото нема', A], ['ad_what', 'Кав\'ярня Зерно. Кава, сніданки. zerno.ck.ua', A], ['ad_what', 'барбершоп, стрижки від 300 грн', A], ['ad_what', 'СТО на Чорновола, ремонт ходової, 067 123 45 67', A], ['ad_what', 'купи слона', NOT.concat(A)],
  ['ad_art', 'Логотип по центру, будь ласка', A], ['ad_art', 'колір фону можна темніший', A], ['ad_art', 'зробіть самі щось', A],
  ['fb_text', 'Машина провалюється під міст біля порту', A, 'bug'], ['fb_text', 'не працює звук у сафарі', A, 'bug'], ['fb_text', 'гра сильно лагає на моєму ноуті', A, 'bug'], ['fb_text', 'на Луначарці дерево росте посеред дороги', A, 'bug'], ['fb_text', 'Додайте мотоцикли', A, 'feature'], ['fb_text', 'хочу їздити з друзями онлайн', A, 'feature'], ['fb_text', 'було б круто мати дощ', A, 'feature'],
  ['fb_text', 'Дуже класна гра, дякую!', A, 'feedback'], ['fb_text', 'нудно, швидко набридає', A, 'feedback'], ['fb_text', 'графіка топ, але керування незвичне', A, 'feedback'], ['fb_text', 'фігня якась ваша гра', A, 'feedback'], ['fb_text', 'розробник дебіл', J], ['fb_text', 'фівфів івфів', NOT],
  ['say', 'а коли буде готово?', A], ['say', 'Дякую!', A], ['say', 'фото ще додам завтра', A], ['say', 'дах там насправді зелений', A], ['say', 'ок', A], ['say', 'йди нах', J], ['fix', 'Логотип замалий', A], ['fix', 'не той колір стін і нема балконів', A],
];
const NOTE = { say: 'A message to the team about this request', fix: 'What should be fixed in the finished game object or ad?' };
const LANDMARKS = [ // [request, the OSM object, a landmark?]
  ['Палац культури Дружба народів – оновити фасад', 'Палац культури «Дружба народів» | amenity/community_centre | wikidata=Q12137549, wikipedia=uk:Палац культури «Дружба народів»', 1], ['драмтеатр – зараз він інший', 'Черкаський драматичний театр | amenity/theatre | wikidata=Q12167741', 1], ['Свято-Михайлівський собор – куполи', 'Свято-Михайлівський собор | amenity/place_of_worship | wikidata=Q4412264, tourism=attraction', 1],
  ['будинок Щербини, відновіть ліпнину', 'Будинок Щербини | building/yes | historic=building, heritage=2, wikidata=Q12083457', 1], ['пам’ятник Шевченку', 'Тарас Шевченко | historic/monument', 1], ['стадіон Центральний – трибуни', 'Центральний стадіон | leisure/stadium | wikidata=Q4504610', 1], ['Готель Дніпро – додати вивіску', 'Дніпро | tourism/hotel | wikidata=Q12098530', 1],
  ['просп. Хіміків 44 – у будинку 9 поверхів', 'building/apartments | building=apartments, building:levels=9', 0], ['школа 17 – інший колір', 'Школа №17 | amenity/school', 0], ['мій гараж', null, 0], ['АТБ на Митниці – фасад синій', 'АТБ | shop/supermarket | brand:wikidata=Q4054103', 0], ['садок 34 – ігровий майданчик', 'ДНЗ №34 | amenity/kindergarten', 0], ['двір на Гоголя 204', 'building/apartments', 0], ['моя хата в Дахнівці – зелений дах', 'building/house', 0],
];

const args = process.argv.slice(2), has = (f) => args.includes(f), sets = args.filter((a) => !a.startsWith('--')), LISTS = ['names', 'replies', 'landmarks'], folder = sets.find((s) => !LISTS.includes(s)), lists = sets.length ? sets : LISTS;
const file = process.env.BOT_ENV || new URL('.env', import.meta.url).pathname; if (!existsSync(file)) { console.error(`no ${file}: set BOT_ENV to the main checkout's bot/.env`); process.exit(2); }
process.loadEnvFile(file); const env = Object.fromEntries(['OPENAI_API_KEY', 'DEEPSEEK_API_KEY'].map((k) => [k, process.env[k] === 'none' || (k === 'OPENAI_API_KEY' && has('--spare')) ? '' : process.env[k]])); console.warn = () => {};
const judge = decider.createDecide(env), by = new Set(), tried = new Set(), ms = []; let tokens = 0, wrong = 0, all = 0; // (the models, their settings and their time as they are in the functions)
const watched = async (keep, ...q) => { const r = await judge(...q); keep.p = r.answers; for (const t of r.meta.tried) tried.add(t); by.add(r.meta.reader ?? 'nobody'); ms.push(r.meta.ms ?? 0); tokens += r.meta.tokens?.in ?? 0; return r; };
const line = (p) => Object.entries(p ?? {}).map(([k, v]) => `${k} ${typeof v === 'number' ? v.toFixed(2) : v && typeof v === 'object' ? `(${line(v)})` : v}`).join('  ');
async function group(title, items, one) { // one(item, decide, seen) -> { what, want: [..], got, more? }; seen.p: the numbers behind it.  Eight at a time
  const out = [], q = [...items.entries()];
  await Promise.all(Array.from({ length: 8 }, async () => { for (let it; (it = q.shift());) { const seen = {}, r = await one(it[1], (...a) => watched(seen, ...a), seen).catch((e) => ({ what: String(it[1]), want: [], got: `failed: ${e.message}` })); out[it[0]] = { ...r, p: r.more ?? seen.p }; } }));
  const bad = out.filter((r) => !r.want.includes(r.got)); all += out.length; wrong += bad.length; console.log(`\n${title}: ${out.length - bad.length} of ${out.length} right`);
  for (const r of has('--all') ? out : bad) console.log(`${bad.includes(r) ? '✗' : ' '} ${r.what.slice(0, 58).padEnd(58)} ${String(r.got).padEnd(18)} ${bad.includes(r) ? `(${r.want.join(' | ')}) ` : ''}${line(r.p)}`);
}

if (lists.includes('names')) await group('names', Object.entries(NAMES).flatMap(([want, l]) => l.map((name) => [want, name])), async ([want, name], decide) => {
  const plain = ruleOut(name), { answers } = plain ? {} : await decide(about(name), RULES); return { what: name + (plain ? ' (the plain rules)' : ''), want: [want], got: plain ?? (answers ? said(answers) ?? 'fine' : 'nobody') };
});
if (lists.includes('replies')) await group('replies', REPLIES, async ([step, message, want, more], decide, seen) => {
  const st = botOf.STEPS[step] ?? { q: NOTE[step] }, r = await replying.createReplies({ decide }).check({ question: st.q, message, commercial: st.commercial, kind: st.kind }), extra = typeof more === 'string' ? ` ${more}` : more ? ' business' : '';
  return { what: `${step}: ${message}`, want: [want].flat().map((w) => (w === A ? A + extra : w)), got: !seen.p ? 'nobody' : r.verdict !== A ? r.verdict : r.kind ? `${A} ${r.kind}` : r.commercial ? `${A} business` : A };
});
if (lists.includes('landmarks')) await group('landmarks', LANDMARKS, async ([request, osm, want], decide) => { const l = await replying.createReplies({ decide }).landmark({ request, osm }); return { what: request, want: [want ? 'landmark' : 'no'], got: !l ? 'nobody' : l.is ? 'landmark' : 'no' }; });
if (folder) {
  const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' }, mimeOf = (f) => MIME[f.split('.').pop().toLowerCase()], files = readdirSync(folder).filter((f) => /^(proof|art)-/.test(f) && mimeOf(f)).sort();
  await group('pictures', files, async (f, decide, seen) => {
    const [kind, want] = f.split('-'), buf = readFileSync(`${folder}/${f}`), sent = statSync(`${folder}/${f}`).mtime, is = { what: f, want: want.split('+') };
    if (kind === 'art') { const r = await moderating.createModeration({ decide }).check(buf, mimeOf(f)); return { ...is, got: seen.p ? r.verdict : 'nobody' }; }
    const proof = proving.createProof({ readers: reading.chain(env), decide, jar: texts.JAR }), { fields, meta } = await proof.read(buf, mimeOf(f), sent), r = proof.judge(fields, { min: 50, createdAt: new Date(sent - 86400e3), now: sent }); for (const t of meta.tried) tried.add(t);
    return { ...is, got: r.verdict, more: { why: r.why, genuine: fields?.genuine, 'to_jar by the judge': fields?.to_jar, amount: fields?.amount, when: fields?.datetime, recipient: fields?.recipient, read: `${meta.reader} ${meta.ms} ms`, judged: meta.judged } };
  });
}
ms.sort((a, b) => a - b); console.log(`\n${all - wrong} of ${all} right · judged by ${[...by].join(', ')} · half of the answers within ${ms[ms.length >> 1]} ms, the slowest ${ms.at(-1)} ms · ${tokens} tokens in${tried.size ? `\nnot answered: ${[...tried].slice(0, 6).join(' | ')}` : ''}`);
