// Objects that stand still keep their matrices. three composes every object's local matrix anew each frame, moved or
// not, and that marks it as changed, so its world matrix and those of everything below it are multiplied again too: for
// a city of ~2000 objects of which a few dozen move, a quarter of the frame's JS on a weak processor.
// Importing this module (render/renderer.js does) makes Object3D.updateMatrix return at once while position, rotation
// and scale are what they were when the matrix was last composed. The rest of three's contract holds: a parent that
// moves still carries its children, matrixAutoUpdate = false still means by hand (tests/stillmatrix.test.mjs plays the
// same random scene both ways).
// What changes: a matrix written by hand on an object that has matrixAutoUpdate on is no longer overwritten next frame.
import { Object3D } from 'three';

const P = Object3D.prototype;
if (!P.isStillMatrix) {
  const compose = P.updateMatrix, add = P.add;
  P.isStillMatrix = true;
  P.updateMatrix = function () {
    const p = this.position, q = this.quaternion, s = this.scale;
    let k = this._composed;
    if (k === undefined || this.pivot !== null) k = this._composed = new Float64Array(10).fill(NaN);
    else if (k[0] === p.x && k[1] === p.y && k[2] === p.z && k[3] === q._x && k[4] === q._y && k[5] === q._z && k[6] === q._w && k[7] === s.x && k[8] === s.y && k[9] === s.z) return;
    k[0] = p.x; k[1] = p.y; k[2] = p.z; k[3] = q._x; k[4] = q._y; k[5] = q._z; k[6] = q._w; k[7] = s.x; k[8] = s.y; k[9] = s.z;
    compose.call(this);
  };
  // three's own (r186) but for one line: an object brought up to date out of turn (getWorldPosition of something below
  // it) clears its mark, and the rest of its children would never hear that it moved – three counts on their composing
  // themselves every frame
  P.updateWorldMatrix = function (updateParents, updateChildren, force = false) {
    const parent = this.parent;
    if (updateParents === true && parent !== null) parent.updateWorldMatrix(true, false);
    if (this.matrixAutoUpdate) this.updateMatrix();
    if (this.matrixWorldNeedsUpdate || force) {
      if (this.matrixWorldAutoUpdate === true) {
        if (parent === null) this.matrixWorld.copy(this.matrix); else this.matrixWorld.multiplyMatrices(parent.matrixWorld, this.matrix);
      }
      this.matrixWorldNeedsUpdate = false;
      force = true;
      if (updateChildren !== true) for (const c of this.children) c.matrixWorldNeedsUpdate = true; // the line
    }
    if (updateChildren === true) for (const c of this.children) c.updateWorldMatrix(false, true, force);
  };
  // under a new parent the old world matrix is wrong though nothing of its own has changed
  P.add = function (...objects) {
    for (const o of objects) if (o?.isObject3D) o.matrixWorldNeedsUpdate = true;
    return add.apply(this, objects);
  };
}
