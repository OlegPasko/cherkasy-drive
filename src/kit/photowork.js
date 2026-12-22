// Worker of kit/photo.js: fetches one strip picture and hands back its texels. message { id, url, kind, w, h } ->
// { id, data: Uint8Array RGBA, width, height } | { id, error }.  w, h: one cell; kinds: see kit/photodecode.js.
import { decode } from './photodecode.js';
self.onmessage = async ({ data: q }) => {
  try {
    const r = await decode(q);
    self.postMessage({ id: q.id, ...r }, [r.data.buffer]);
  } catch (e) { self.postMessage({ id: q.id, error: String(e?.message ?? e) }); }
};
