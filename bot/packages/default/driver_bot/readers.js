// The models that read for the bot (a receipt, for proof.js) and answer in JSON: OpenAI-compatible chat endpoints tried in order until one does – GPT-6 Luna
// first, DeepSeek when that fails. A timeout, an HTTP error or an answer without JSON moves on to the next. What is a yes or a no goes to decide.js instead.
//   askReaders(readers, parts) -> { fields, meta: { reader, model, ms, tokens: { in, out, reasoning }, tried } } | { fields: null, meta: { tried } }
//     readers: [{ name, url, key, model, timeout?, extra? (more fields of the request, e.g. DeepSeek's thinking; undefined takes one out) }]; one without a key is skipped
//     parts: what they see, in order: a text, a picture { image: Buffer, mime }, or any other object – data, shown as JSON
//   chain(env) -> readers     from the function's settings: OPENAI_API_KEY / _MODEL, DEEPSEEK_API_KEY / _MODEL
//   dataUrl(picture) -> string      as the APIs take one
function json(s) { const m = /\{[\s\S]*\}/.exec(s || ''); return m ? JSON.parse(m[0]) : null; }
const dataUrl = (p) => `data:${p.mime};base64,${p.image.toString('base64')}`;
const chat = (p) => (p.image ? { type: 'image_url', image_url: { url: dataUrl(p) } } : { type: 'text', text: typeof p === 'string' ? p : JSON.stringify(p) });

async function askOne(rd, parts) {
  const t = Date.now(), ctl = AbortSignal.timeout(rd.timeout || 15000);
  const r = await fetch(`${rd.url}/chat/completions`, {
    method: 'POST', signal: ctl,
    headers: { authorization: `Bearer ${rd.key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: rd.model, temperature: 0, messages: [{ role: 'user', content: parts.map(chat) }], ...rd.extra }),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json(), u = j.usage || {};
  const fields = json(j.choices?.[0]?.message?.content);
  if (!fields || typeof fields !== 'object') throw new Error('no JSON');
  return { fields, meta: { reader: rd.name, model: j.model || rd.model, ms: Date.now() - t,
    tokens: { in: u.prompt_tokens, out: u.completion_tokens, reasoning: u.completion_tokens_details?.reasoning_tokens ?? null } } };
}
async function askReaders(readers, parts) {
  const tried = [];
  for (const rd of readers.filter((x) => x.key)) {
    try { const out = await askOne(rd, parts); out.meta.tried = tried; return out; }
    catch (e) { tried.push(`${rd.name}: ${e.name === 'TimeoutError' ? 'timeout' : e.message}`); console.warn('[readers]', rd.name, e.message); }
  }
  return { fields: null, meta: { tried } };
}

const chain = (env) => [
  // it thinks before it answers: a little is enough to read a picture, and it sets its own temperature
  { name: 'openai', url: 'https://api.openai.com/v1', key: env.OPENAI_API_KEY, model: env.OPENAI_MODEL || 'gpt-6-luna', timeout: 20000, extra: { temperature: undefined, reasoning_effort: 'low' } },
  { name: 'deepseek', url: 'https://api.deepseek.com', key: env.DEEPSEEK_API_KEY, model: env.DEEPSEEK_MODEL || 'deepseek-flash', timeout: 12000 },
];

module.exports = { askReaders, chain, dataUrl };
