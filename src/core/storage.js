// The page's storage, or null where the browser refuses it ("block all cookies", a sandboxed frame): there even reading
// the property throws, so globalThis.localStorage must not stand in a default argument.
//   localStore() / sessionStore() -> Storage | null     (reads and writes can still throw: a full or read-only one)
const get = (k) => { try { return globalThis[k] ?? null; } catch { return null; } };
export const localStore = () => get('localStorage');
export const sessionStore = () => get('sessionStorage');
