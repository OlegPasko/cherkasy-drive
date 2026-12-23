// Light snow round the camera, animated on the GPU: one draw call and nothing per frame but a few uniforms.
//
//   createSnowfall({ scene, count = 2400 }) -> { mesh, update(dt, camera), view(camera), setDetail(k), dispose() }
//     update: every frame of the running game; view: the photo mode's (the flakes hang still for its free camera)
//     setDetail(k): the share of the flakes that is drawn (0..1)
//
// A flake lives in a box that repeats in space, and the shader picks the copy nearest to the eye: the snow is fixed to
// the world, not to the camera, and there is no end to it. Three box sizes hold the same number of flakes, so the
// picture has near, middle and far ones at every depth. Each is a soft quad drawn out along its way over a short
// exposure as seen from the moving camera (fast driving turns dots into faint streaks), fading out close to the eye
// (none in the cabin) and at the box's edge.
import * as THREE from 'three';

const FALL = 1.15, WIND = [0.55, 0.3]; // m/s
const SHUTTER = 0.008;                 // s: the exposure the streaks are drawn for

const VERT = /* glsl */`
attribute vec2 corner; attribute vec4 seed; // seed: the flake's place in its box (0..1), its random number
uniform float uTime, uShutter, uPx; uniform vec3 uCam; // uPx: metres to a pixel, a metre away
varying vec2 vUv; varying float vLen, vA;
#include <fog_pars_vertex>
void main() {
  float r = seed.w, box = 26.0 * exp2( floor( fract( r * 7.0 ) * 3.0 ) ); // 26, 52 or 104 m
  vec3 v = vec3( ${WIND[0]} * ( 0.6 + r ), - ${FALL} * ( 0.75 + 0.5 * fract( r * 13.0 ) ), ${WIND[1]} * ( 1.4 - r ) );
  vec3 p = seed.xyz * box + v * uTime + 0.3 * vec3( sin( uTime * 1.3 + r * 40.0 ), 0.0, cos( uTime * 1.1 + r * 60.0 ) );
  p = mod( p - cameraPosition, box ) - 0.5 * box; // the copy round the eye, relative to it
  float d = length( p ), size = 0.016 * ( 0.7 + 0.8 * fract( r * 29.0 ) ) * box / 26.0;
  vA = smoothstep( 0.07 * box, 0.16 * box, d ) * ( 1.0 - smoothstep( 0.36 * box, 0.5 * box, d ) );
  mat3 view = mat3( viewMatrix );
  vec3 c = view * p, h = view * ( v - uCam ) * uShutter * 0.5, a = c - h, b = c + h; // both ends of the exposure
  gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
  vUv = vec2( 0.0 ); vLen = 0.0;
  if ( vA > 0.0 && max( a.z, b.z ) < - 0.5 ) {
    size = max( size, 0.9 * uPx * - c.z );       // never thinner than a pixel or so
    vec2 s = b.xy / - b.z - a.xy / - a.z; float l = length( s ); s = l > 1e-5 ? s / l : vec2( 1.0, 0.0 );
    vLen = 0.5 * l * - c.z / size;               // half the streak, in flake sizes
    vec3 q = mix( a, b, corner.x * 0.5 + 0.5 );
    q.xy += ( s * corner.x + vec2( - s.y, s.x ) * corner.y ) * size;
    vUv = vec2( corner.x * ( 1.0 + vLen ), corner.y );
    vA *= 1.0 / ( 1.0 + 0.9 * vLen );            // the same light over a longer way
    gl_Position = projectionMatrix * vec4( q, 1.0 );
  }
  vec4 mvPosition = vec4( c, 1.0 );
  #include <fog_vertex>
}`;
const FRAG = /* glsl */`
varying vec2 vUv; varying float vLen, vA;
#include <fog_pars_fragment>
void main() {
  float d = length( vec2( max( abs( vUv.x ) - vLen, 0.0 ), vUv.y ) );
  float a = vA * ( 1.0 - smoothstep( 0.25, 1.0, d ) );
  if ( a < 0.004 ) discard;
  float sky = dot( fogColor, vec3( 0.25, 0.6, 0.15 ) ); // lit by the sky: as bright as the haze, but white even at sunset
  gl_FragColor = vec4( mix( vec3( sky ), fogColor, 0.25 ) * 1.25 + 0.03, a * 0.9 );
}`;

export function createSnowfall({ scene, count = 2400 }) {
  const geo = new THREE.BufferGeometry(), corner = new Int8Array(count * 8), seed = new Float32Array(count * 16), idx = new Uint16Array(count * 6);
  let s = 77; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < count; i++) {
    const q = [r(), r(), r(), r()];
    for (let k = 0; k < 4; k++) { corner[i * 8 + k * 2] = k === 1 || k === 2 ? 1 : -1; corner[i * 8 + k * 2 + 1] = k > 1 ? 1 : -1; seed.set(q, (i * 4 + k) * 4); }
    idx.set([0, 1, 2, 0, 2, 3].map((k) => i * 4 + k), i * 6);
  }
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 12), 3)); // three wants one; the shader does not read it
  geo.setAttribute('corner', new THREE.BufferAttribute(corner, 2)); geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
  const U = { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uTime: { value: 0 }, uShutter: { value: SHUTTER }, uCam: { value: new THREE.Vector3() }, uPx: { value: 0.001 } };
  const mat = new THREE.ShaderMaterial({ name: 'snowfall', uniforms: U, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide });
  const mesh = Object.assign(new THREE.Mesh(geo, mat), { name: 'snowfall', frustumCulled: false, matrixAutoUpdate: false, renderOrder: 5 });
  mesh.userData.treatAsOpaque = true; // the AO pass would draw it a second time
  const size = new THREE.Vector2();
  mesh.onBeforeRender = (renderer, _, camera) => { U.uPx.value = 2 / ((renderer.getRenderTarget()?.height ?? renderer.getDrawingBufferSize(size).y) * camera.projectionMatrix.elements[5]); };
  scene.add(mesh);
  const last = new THREE.Vector3(NaN), v = new THREE.Vector3();
  return {
    mesh,
    update(dt, camera) {
      U.uTime.value += dt;
      if (!(dt > 0) || !camera) return;
      v.copy(camera.position).sub(last).divideScalar(dt); last.copy(camera.position);
      if (!(v.length() < 200)) v.set(0, 0, 0); // the first frame, or a teleport
      U.uCam.value.lerp(v, 1 - Math.exp(-dt * 12));
    },
    view() { U.uCam.value.set(0, 0, 0); last.x = NaN; },
    setDetail(k) { geo.setDrawRange(0, Math.round(count * k) * 6); },
    dispose() { mesh.removeFromParent(); geo.dispose(); mat.dispose(); },
  };
}
