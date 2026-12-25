// The models that read for the bot and for the races' table: OpenAI-compatible chat endpoints tried in order until one answers with JSON – GPT-6 Luna
// first, DeepSeek when that fails. A timeout, an HTTP error or an answer without JSON moves on to the next.
//   askReaders(readers, content) -> { fields, meta: { reader, model, ms, tokens: { in, out, reasoning }, tried } } | { fields: null, meta: { tried } }
//     readers: [{ name, url, key, model, timeout?, extra? (more fields of the request, e.g. DeepSeek's thinking; undefined takes one out) }]; one without a key is skipped
//     content: the text, or the parts of a message with pictures
//   chain(env, { timeouts?, extra? }) -> readers     from the function's settings: OPENAI_API_KEY / _MODEL, DEEPSEEK_API_KEY / _MODEL; extra: { openai: {…}, deepseek: {…} }
function json(s) { const m = /\{[\s\S]*\}/.exec(s || ''); return m ? JSON.parse(m[0]) : null; }

async function askOne(rd, content) {
  const t = Date.now(), ctl = AbortSignal.timeout(rd.timeout || 15000);
  const r = await fetch(`${rd.url}/chat/completions`, {
    method: 'POST', signal: ctl,
    headers: { authorization: `Bearer ${rd.key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: rd.model, temperature: 0, messages: [{ role: 'user', content }], ...rd.extra }),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json(), u = j.usage || {};
  const fields = json(j.choices?.[0]?.message?.content);
  if (!fields || typeof fields !== 'object') throw new Error('no JSON');
  return { fields, meta: { reader: rd.name, model: j.model || rd.model, ms: Date.now() - t,
    tokens: { in: u.prompt_tokens, out: u.completion_tokens, reasoning: u.completion_tokens_details?.reasoning_tokens ?? null } } };
}
async function askReaders(readers, content) {
  const tried = [];
  for (const rd of readers.filter((x) => x.key)) {
    try { const out = await askOne(rd, content); out.meta.tried = tried; return out; }
    catch (e) { tried.push(`${rd.name}: ${e.name === 'TimeoutError' ? 'timeout' : e.message}`); console.warn('[readers]', rd.name, e.message); }
  }
  return { fields: null, meta: { tried } };
}

const chain = (env, { timeouts = [20000, 12000], extra = {} } = {}) => [
  // it thinks before it answers: a little is enough to read a picture or judge a name, and it sets its own temperature
  { name: 'openai', url: 'https://api.openai.com/v1', key: env.OPENAI_API_KEY, model: env.OPENAI_MODEL || 'gpt-6-luna', timeout: timeouts[0], extra: { temperature: undefined, reasoning_effort: 'low', ...extra.openai } },
  { name: 'deepseek', url: 'https://api.deepseek.com', key: env.DEEPSEEK_API_KEY, model: env.DEEPSEEK_MODEL || 'deepseek-flash', timeout: timeouts[1], extra: extra.deepseek },
];

module.exports = { askReaders, chain };
