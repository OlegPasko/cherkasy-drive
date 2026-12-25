// Bounds without the detour: three reads every position through a vector and an accessor call, three times over for a
// box and a sphere, and the load measures ten million vertices. Importing this module (kit/batch.js and kit/mesh.js do, so
// the workers have it too) gives BufferGeometry the same two methods with a plain loop for plain positions (three floats a
// vertex, one array, no morph targets); the numbers come out the same to the last bit, the sign of a zero aside
// (tests/fastbounds.test.mjs), and anything else, a NaN among the positions included, goes to three's own.
//   boundsOf(geometry)   box and sphere together, in one look fewer
import { BufferGeometry, Box3, Sphere } from 'three';

const P = BufferGeometry.prototype, B = new Float64Array(6);
const ownBox = P.computeBoundingBox, ownSphere = P.computeBoundingSphere;
// the plain positions of a geometry with their box in B, or null
function scan(g) {
  const p = g.attributes.position;
  if (!(p?.array instanceof Float32Array) || p.isInterleavedBufferAttribute || g.morphAttributes.position) return null;
  const a = p.array, n = a.length;
  if (!n || p.count * 3 !== n) return null; // (three to a vertex, that is)
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < n; i += 3) {
    const x = a[i], y = a[i + 1], z = a[i + 2];
    if (!(x - x + (y - y) + (z - z) === 0)) return null; // not finite
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  B[0] = x0; B[1] = y0; B[2] = z0; B[3] = x1; B[4] = y1; B[5] = z1;
  return a;
}
function setBox(g) {
  g.boundingBox ??= new Box3();
  g.boundingBox.min.set(B[0], B[1], B[2]); g.boundingBox.max.set(B[3], B[4], B[5]);
}
function setSphere(g, a) {
  const cx = (B[0] + B[3]) * 0.5, cy = (B[1] + B[4]) * 0.5, cz = (B[2] + B[5]) * 0.5;
  let r = 0;
  for (let i = 0; i < a.length; i += 3) { const x = cx - a[i], y = cy - a[i + 1], z = cz - a[i + 2], d = x * x + y * y + z * z; if (d > r) r = d; }
  g.boundingSphere ??= new Sphere();
  g.boundingSphere.center.set(cx, cy, cz); g.boundingSphere.radius = Math.sqrt(r);
}
P.computeBoundingBox = function () { if (scan(this)) setBox(this); else ownBox.call(this); };
P.computeBoundingSphere = function () { const a = scan(this); if (a) setSphere(this, a); else ownSphere.call(this); };
export function boundsOf(g) {
  const a = scan(g);
  if (a) { setBox(g); setSphere(g, a); } else { ownBox.call(g); ownSphere.call(g); }
}
