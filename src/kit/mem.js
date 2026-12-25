// Memory given back at once. A dropped array waits for the garbage collector, and the collector takes its time: at the
// end of the load half a gigabyte of outgrown and merged arrays lay about, which on a machine with 4-8 GB for the system,
// the browser and the graphics chip is the swap file. ArrayBuffer.transfer moves the bytes to a new owner and empties the
// old one there and then (Chrome 114, Firefox 122, Safari 17.4; before those the collector does it, as it always did).
//   free(array)          a typed array nobody reads any more is empty from here on. Only one that has its buffer to itself:
//                        a view of a part of a buffer is left to the collector, the other parts may still be read
//   resized(array, n) -> its elements in an array of n (the rest zeros); the old one is empty then
const CAN = typeof ArrayBuffer.prototype.transfer === 'function';
const whole = (a) => a.byteOffset === 0 && a.byteLength === a.buffer.byteLength && a.buffer instanceof ArrayBuffer;

export function free(a) { if (CAN && a?.byteLength && whole(a)) a.buffer.transfer(0); }
export function resized(a, n) {
  if (CAN && whole(a)) return new a.constructor(a.buffer.transfer(n * a.BYTES_PER_ELEMENT));
  const b = new a.constructor(n); b.set(n < a.length ? a.subarray(0, n) : a); return b;
}
