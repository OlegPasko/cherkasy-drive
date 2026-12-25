// Donation proofs: a screenshot or a receipt (PDF) of a donation to the jar. One model reads it (amount, date and time, recipient, receipt id, a transcription:
// readers.js) while another look at the same picture judges it (decide.js): did a payment go through, is it one and not a list of them, is it to our jar? Code
// checks what has to match to the letter: the recipient against the jar, the amount against the minimum, the time against the request's creation.
//   createProof({ readers, decide, jar }) -> {
//     read(buf, mime, now?) -> { fields, meta } (fields null when nothing could read it),
//     judge(fields, { min, createdAt, now? }) -> { verdict: 'ok' | 'low' | 'old' | 'unreadable' | 'wrong_jar' | 'unsure', amount, when, key, why } }
//   Images go in as images; a PDF's text layer is pulled out here (unpdf) and sent as text, since the endpoints take no files.
//   fields: { is_payment, amount, datetime ('YYYY-MM-DD HH:MM'), date_known, recipient, comment, receipt_id, text; genuine, single, to_jar: 0..1, null when nobody judged }
//   meta: the reader's { reader, model, ms, tokens: { in, out, reasoning }, tried: ['openai: timeout', 'judge openai: …', …] }, pdf, judged (who did, or null) – logged on the issue
//   'ok' / 'low' need every answer to be SURE; anything between is 'unsure' – the bot then asks for a bank receipt, and after that a person decides. Any
//   Ukrainian bank counts. The jar's title in «quotes» (all that monobank's own screen shows), its owner or its IBAN settles the jar in code – as the recipient
//   only: anybody can write it into a comment. The judge's word on it counts when none of them could be read.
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
const SLACK = 180, SURE = 0.8;

// about the picture itself, never about what was read: a glance knows what a screen is, but it cannot compare two sums or two IBANs
const ABOUT = 'A player sent this as the proof of a donation: a screenshot of a bank\'s app or a receipt, from any Ukrainian bank. `expected_jar` is the monobank jar the donation has to go to.';
const QUESTIONS = {
  genuine: 'Does it confirm a payment that has already gone through? Yes: a success screen («поповнено», «успішно», «готово»), an operation from the history with a date, a debited sum («-50.00 ₴») and actions such as «Повторити платіж» or «Квитанція», or a receipt (квитанція). No: a payment form still waiting for a sum or a button press, a jar\'s own page with its goal and total, a shop order, a payment that was declined, or something unrelated.',
  single: 'Does it show one single payment? Yes: the screen or the receipt of one operation. No: a list of several operations, as in the history of a card or in a statement.',
  to_jar: 'Is the recipient of the payment shown here the jar in `expected_jar`? Its title, its owner\'s name or its IBAN is enough, from monobank or from another bank. The comment does not count: that is whatever the payer has typed.',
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
    const [out, said] = await Promise.all([askReaders(readers, [it, PROMPT.replace('TODAY', kyivNow(now).slice(0, 10))]), decide([ABOUT, it, { expected_jar: { title: jar.title, owner: jar.owner, iban: jar.iban } }], QUESTIONS)]);
    if (out.fields) for (const k of Object.keys(QUESTIONS)) out.fields[k] = said.answers?.[k] ?? null;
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
    const to = `${f.recipient || ''}`, ours = to.includes(`«${jar.title}»`) ? 'title' : to.replace(/\s/g, '').includes(jar.iban) ? 'IBAN' : to.includes(jar.owner) ? 'owner' : null;
    const [g, one, j] = [f.genuine, f.single, ours ? 1 : f.to_jar].map((p) => p ?? 0.5), why = `genuine ${g.toFixed(2)}, one payment ${one.toFixed(2)}, our jar ${j.toFixed(2)}${ours ? ` (${ours})` : ''}${f.date_known === false ? ', date guessed' : ''}`; // (nobody judged: unsure)
    if (g < 0.2) return { verdict: 'unreadable', amount, when, key, why };
    if (Math.min(g, one) >= SURE && j < 0.2) return { verdict: 'wrong_jar', amount, when, key, why };
    if (Math.min(g, one, j) < SURE || t > t1 + SLACK) return { verdict: 'unsure', amount, when, key, why };
    return { verdict: amount >= min ? 'ok' : 'low', amount, when, key, why };
  }

  return { read, judge };
}

module.exports = { createProof, kyivNow };
