// The way a car went through a race: a point every STEP s, small enough to send. The server checks a result by it (bot/packages/default/driver_races)
// and keeps it, so that the car can be shown to others later, a shadow to race against. Pure: no three.js, no page.
//   createTrace() -> rec
//     rec.add(t, x, y, z, yaw)   every frame; t: the driving time, s (the race's clock without its penalties). The points lie at whole STEPs, worked
//       out between the frames; a car put somewhere else is there at once, not on the way
//     rec.end() -> string | null   closes it with the last spot (the finish). null: nothing driven, or longer than LONGEST
//   readTrace(string) -> { n, X, Y, Z (m), yaw (rad) } | null   point i at i * STEP s, the last one at the finish; null: not a trace
// A point is x, y, z in dm, each as the change of its change, and the heading in 1/256 of a turn as its change: varints in base64, 5 bytes a point,
// 3 to 9 KB a race. With a curve through the points the way comes back to 0.2 m; a point a second would cut the bends by 2 to 5 m.
export const STEP = 0.5, LONGEST = 3600; // s
const JUMP = 15, TURN = 128 / Math.PI; // m between two frames that no car drives; 1/256 of a turn, per rad
const byte = (v) => ((Math.round(v) % 256) + 256) % 256;

export function createTrace() {
  const out = [], was = [0, 0, 0], step = [0, 0, 0]; let head = 0, n = 0, last = null;
  const put = (v) => { let z = v < 0 ? -2 * v - 1 : 2 * v; while (z > 127) { out.push((z & 127) | 128); z >>>= 7; } out.push(z); };
  function point(x, y, z, yaw) {
    [x, y, z].forEach((v, i) => { const q = Math.round(v * 10), d = q - was[i]; put(d - step[i]); step[i] = d; was[i] = q; });
    const h = byte(yaw * TURN); put(byte(h - head + 128) - 128); head = h; n += 1;
  }
  return {
    add(t, x, y, z, yaw) {
      const a = last, far = a && Math.hypot(x - a.x, z - a.z) > JUMP;
      for (; n * STEP <= t && n * STEP <= LONGEST; ) {
        const k = !a || far || t <= a.t ? 1 : Math.max(0, (n * STEP - a.t) / (t - a.t)), turn = a ? Math.atan2(Math.sin(yaw - a.yaw), Math.cos(yaw - a.yaw)) : 0;
        if (k >= 1) point(x, y, z, yaw); else point(a.x + (x - a.x) * k, a.y + (y - a.y) * k, a.z + (z - a.z) * k, a.yaw + turn * k);
      }
      last = { t, x, y, z, yaw };
    },
    end() {
      if (!n || !last || last.t > LONGEST) return null;
      point(last.x, last.y, last.z, last.yaw);
      let s = ''; for (let i = 0; i < out.length; i += 4096) s += String.fromCharCode(...out.slice(i, i + 4096));
      return btoa(s);
    },
  };
}

export function readTrace(str) {
  let s; try { s = atob(str); } catch { return null; }
  const V = []; let z = 0, k = 1;
  for (let i = 0; i < s.length; i++) { const b = s.charCodeAt(i); z += (b & 127) * k; if (b & 128) { k *= 128; if (k > 2 ** 35) return null; } else { V.push(z % 2 ? -(z + 1) / 2 : z / 2); z = 0; k = 1; } }
  const n = V.length / 4; if (k !== 1 || !Number.isInteger(n) || n < 2 || n > LONGEST / STEP + 2) return null;
  const P = [new Float32Array(n), new Float32Array(n), new Float32Array(n)], yaw = new Float32Array(n), was = [0, 0, 0], step = [0, 0, 0]; let head = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 3; j++) { step[j] += V[4 * i + j]; was[j] += step[j]; P[j][i] = was[j] / 10; }
    head = byte(head + V[4 * i + 3]); yaw[i] = (head > 127 ? head - 256 : head) / TURN;
  }
  return { n, X: P[0], Y: P[1], Z: P[2], yaw };
}
