// Donation proofs: a screenshot or a receipt (PDF) of a donation to the jar. One model reads it (amount, date and time, recipient, receipt id, a transcription:
// readers.js), then a second look at the same picture judges what was read (decide.js): did this payment go through, is it one payment and not the sum of one with
// the recipient of another, did it go to our jar? Code checks what is plain arithmetic: the amount against the minimum, the time against the request's creation.
//   createProof({ readers, decide, jar }) -> {
//     read(buf, mime, now?) -> { fields, meta } (fields null when nothing could read it),
//     judge(fields, { min, createdAt, now? }) -> { verdict: 'ok' | 'low' | 'old' | 'unreadable' | 'wrong_jar' | 'unsure', amount, when, key, why } }
//   Images go in as images; a PDF's text layer is pulled out here (unpdf) and sent as text, since the chat endpoints take no files.
//   meta: the reader's { reader, model, ms, tokens: { in, out, reasoning }, pdf, tried: ['openai: timeout', …] } (a judge that failed is there as 'judge openai: …') and judged: who judged it, or null – logged on the issue
//   'ok' / 'low' need ~90% certainty (genuine and to our jar); anything between is 'unsure' – the bot then asks for a bank
//   receipt, and after that a person decides. Any Ukrainian bank counts: the jar is recognised by title, owner or IBAN.
//   Our IBAN, or the jar's exact title in «quotes» next to the word "банка" (monobank's own operation screen shows only
//   that), settles the jar in code – as the recipient only: anybody can write it into a comment. With the jar settled, 80% is enough for "genuine".
//   fields: { is_payment, amount, datetime ('YYYY-MM-DD HH:MM'), date_known, recipient, comment, receipt_id, text; genuine, same, to_jar: 0..1, null when nobody judged }
//   times are compared as Kyiv wall clock with 3 h of slack each way: phone screenshots show the device's own zone, and a
//   "jar topped up" screen has only the status-bar clock (today's date is assumed, sent right after paying)
const crypto = require('node:crypto');
const { askReaders } = require('./readers');

const PROMPT = `You read a screenshot or a receipt of a payment from any Ukrainian bank (monobank, PrivatBank, Oschadbank, …), usually a top-up of a monobank jar. Reply with JSON only, no markdown:
{"is_payment": bool, "amount": number|null, "datetime": "YYYY-MM-DD HH:MM"|null, "date_known": bool,
 "recipient": string|null, "comment": string|null, "receipt_id": string|null, "text": string}
- is_payment: true when it shows a payment that went through (a success screen, an operation in the history, a receipt).
- amount: the transferred sum in UAH as a positive number ("-1.00 ₴" -> 1), not a balance, a goal or a jar total.
- datetime: the transaction's own date and time. Ukrainian month names count ("29 вересня 2026, 12:24" -> "2026-09-29 12:24").
  If only the phone's status-bar clock is visible, use it with today's date (TODAY) and set date_known to false.
- recipient: who was paid, with the recipient's IBAN if shown: a jar as Банка «its title», a person by the name. Never from the comment: anybody can write anything there.
- comment: the payment purpose / comment line; receipt_id: a receipt number if any.
- text: a plain transcription of every visible line, top to bottom. Keep the recipient's IBAN; mask the payer's card and account numbers.`;

const kyivNow = (d = new Date()) => { // Kyiv wall clock as "YYYY-MM-DD HH:MM"
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
};
const minutes = (s) => Date.parse(s.replace(' ', 'T') + ':00Z') / 60000; // wall clock -> comparable minutes
const SLACK = 180, SURE = 0.9, SURE_KNOWN_JAR = 0.8, ONE = 0.7;

const ABOUT = 'A player sent this as the proof of a donation: a screenshot of a bank\'s app or a receipt, from any Ukrainian bank. `payment` is what was read from it, `expected_jar` is the monobank jar the donation has to go to.';
const QUESTIONS = {
  genuine: 'Does it confirm that `payment` has already gone through? Yes: a success screen («поповнено», «успішно», «готово»), an operation from the history with a date, a debited sum («-50.00 ₴») and actions such as «Повторити платіж» or «Квитанція», or a receipt (квитанція). No: a payment form still waiting for a sum or a button press, a jar\'s own page with its goal and total, a shop order, or something unrelated.',
  same: 'Do the amount, the recipient and the time of `payment` belong to one and the same payment? No: the sum of one payment stands with the recipient of another, as in a list of operations, or the amount is a balance, a goal or a total. A date or a recipient that is not shown is no mistake.',
  to_jar: 'Did `payment` go to the jar in `expected_jar`, recognisable by its title, its owner\'s name or its IBAN, from monobank or from another bank? Only the recipient counts, not the comment: that is whatever the payer has typed.',
};

async function pdfText(buf) {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(buf)), { mergePages: true });
  return text.trim();
}

function createProof({ readers = [], decide, jar }) {
  async function read(buf, mime, now = new Date()) {
    const pdf = mime === 'application/pdf'; let it;
    try { it = pdf ? { receipt_text: (await pdfText(buf)).slice(0, 6000) } : { image: buf, mime }; } catch (e) { return { fields: null, meta: { pdf, tried: [`pdf: ${e.message}`] } }; }
    const out = await askReaders(readers, [it, PROMPT.replace('TODAY', kyivNow(now).slice(0, 10))]), f = out.fields; let said = { meta: { tried: [] } };
    if (f) {
      said = await decide([ABOUT, it, { payment: { amount: f.amount, time: f.datetime, recipient: f.recipient, comment: f.comment }, expected_jar: { title: jar.title, owner: jar.owner, iban: jar.iban } }], QUESTIONS);
      for (const k of Object.keys(QUESTIONS)) f[k] = said.answers?.[k] ?? null;
    }
    Object.assign(out.meta, { pdf, judged: said.answers ? said.meta.reader : null, tried: [...out.meta.tried, ...said.meta.tried.map((s) => `judge ${s}`)] });
    return out;
  }

  function judge(f, { min, createdAt, now = new Date() }) {
    if (!f) return { verdict: 'unsure', why: 'no reader' };
    const amount = Math.abs(Number(f.amount)), when = /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(f.datetime || '') && Number.isFinite(minutes(f.datetime)) ? f.datetime : null; // (there is no 13th month)
    if (!f.is_payment || !(amount > 0) || !when) return { verdict: 'unreadable', amount, when, why: 'no amount / time' };
    const key = crypto.createHash('sha256').update(f.receipt_id ? `id:${f.receipt_id}` : `${amount}|${when}|${f.comment || ''}`).digest('hex').slice(0, 24);
    const t = minutes(when), t0 = minutes(kyivNow(new Date(createdAt))), t1 = minutes(kyivNow(now));
    if (t < t0 - SLACK) return { verdict: 'old', amount, when, key, why: 'before the request' };
    const to = `${f.recipient || ''}`, ibanHit = !!jar.iban && to.replace(/\s/g, '').includes(jar.iban), titleHit = !!jar.title && to.includes(`«${jar.title}»`) && /банк[аиу]/i.test(`${to} ${f.text || ''}`);
    const g = f.genuine ?? 0.5, one = f.same ?? 0.5, j = ibanHit ? 1 : titleHit ? Math.max(0.95, f.to_jar ?? 0) : f.to_jar ?? 0.5; // (nobody judged: unsure)
    const why = `genuine ${g.toFixed(2)}, one payment ${one.toFixed(2)}, jar ${j.toFixed(2)}${ibanHit ? ' (IBAN)' : titleHit ? ' (title)' : ''}${f.date_known === false ? ', date guessed' : ''}`;
    if (g < 0.2) return { verdict: 'unreadable', amount, when, key, why };
    if (g >= SURE && one >= ONE && j < 0.25) return { verdict: 'wrong_jar', amount, when, key, why };
    if (g < (ibanHit || titleHit ? SURE_KNOWN_JAR : SURE) || one < ONE || j < SURE || t > t1 + SLACK) return { verdict: 'unsure', amount, when, key, why };
    return { verdict: amount >= min ? 'ok' : 'low', amount, when, key, why };
  }

  return { read, judge };
}

module.exports = { createProof, kyivNow };
