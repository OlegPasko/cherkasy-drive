// Two lights three has no object for (and a hold on what glows by itself: windows, signs), added to every lit material of
// the scene through three's own shader chunks:
//
//   installWorldLight()   patches the chunks, once; before the first material compiles (main.js createCore: a part of the
//     photographic look, graphics.js). Never called, no shader carries any of it and createLampLight() gives null.
//   cloudShade { x, y, z, w }   the clouds' shadows: large soft patches drifting over everything the sun lights, one tap of a
//     small tiling texture (two octaves of noise, drawn here once). x, y: the drift (tiles), z: 1 / the tile's size (m),
//     w: strength (0: none, no cost). sky.js writes it.
//   the lamps' light   the street lamps and the cars' headlights as a map: every lamp splats the light it throws on the
//     ground (and where it comes from) into a texture seen from above; a lit material reads it once and gets one more light
//     from it, so at night the road, the people on it, the cars and the walls beside it are lit, each by its own colour
//     and shape, whatever the number of lamps. By day it is off and costs a compare.
//     createLampLight({ renderer }) -> lampLight | null (not installed)
//       lampLight.setLamps(L)       L: Float32Array, 8 a lamp: x, y (the head), z, height over the ground, half reach
//                                   across and along the road (m), the road's direction (rad), power
//       lampLight.setPower(i, k)    one lamp's power (a lamp a site cleared: 0)
//       lampLight.beams             headlights of this frame: fill beams.data (6 a car: x, y, z, fx, fz, power), set
//                                   beams.count (up to BEAMS)
//       lampLight.update(camera, k) k: how much the lamps shine (nightFactor()); redraws the near half of the map round the
//                                   camera, and the far half when the camera has moved on or a lamp changed
//       lampLight.setDetail({ on }) off: no lamp light (the lower levels of the effects); lampLight.on tells
//       lampLight.strength          the light's brightness, live
//       lampLight.stats(), lampLight.dispose()
//
// The map: 512 x 1024 half floats in two halves. Near: 384 m round the view at 0.75 m a texel, drawn every frame; far:
// 2.4 km at 4.7 m, for the city seen from the air. A texel holds the flux arriving at the ground there: xy the horizontal
// part toward the lamps (a wall's light), z the vertical one (the road's), w = z x the lamps' height (over a base level),
// so the material knows how far under the lamp heads it is: above them there is no light. Not cast: shadows.
//
// How both reach the materials: ShaderLib's uniforms are cloned per material, but only three's own objects are copied; a
// plain object (and a texture that does not say it is one) stays shared, so one write is seen by all of them.
import * as THREE from 'three';

const CLOUD_CELLS = 16, CLOUD_CELL = 620; // noise cells across the tile, m a cell
export const cloudShade = { x: 0, y: 0, z: 1 / (CLOUD_CELLS * CLOUD_CELL), w: 0 };
function makeCloudMap() {
  const N = 256, px = new Uint8Array(N * N), hash = (i, j, k) => { const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return s - Math.floor(s); };
  const noise = (x, y, cells, k) => {
    const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, a = f * f * (3 - 2 * f), b = g * g * (3 - 2 * g), i1 = (i + 1) % cells, j1 = (j + 1) % cells;
    return (hash(i, j, k) * (1 - a) + hash(i1, j, k) * a) * (1 - b) + (hash(i, j1, k) * (1 - a) + hash(i1, j1, k) * a) * b;
  };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N * CLOUD_CELLS, v = y / N * CLOUD_CELLS, n = noise(u, v, CLOUD_CELLS, 1) * 0.72 + noise(u * 3, v * 3, CLOUD_CELLS * 3, 2) * 0.28;
    const t = Math.min(1, Math.max(0, (n - 0.5) / 0.22)); px[y * N + x] = Math.round(255 * t * t * (3 - 2 * t));
  }
  const tex = new THREE.DataTexture(px, N, N, THREE.RedFormat); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.name = 'cloud shadows'; tex.needsUpdate = true; tex.isTexture = false; // (shared by reference, see above)
  return tex;
}
const lampNear = { x: 0, y: 0, z: 1 / 384, w: 0 }, lampFar = { x: 0, y: 0, z: 1 / 2400, w: 0 }; // x, y: the centre (world x, z); z: 1 / size; near.w: strength, far.w: the base level
const SIZE = 512, NEAR = 384, FAR = 2400, BEAMS = 96, BEAM_LEN = 42, BEAM_W = 11;
let map = null; // the lamps' light (see above), from installWorldLight on

export function installWorldLight() {
  if (map) return;
  map = new THREE.WebGLRenderTarget(SIZE, SIZE * 2, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false });
  map.texture.name = 'lamp light'; map.texture.isTexture = false; // (shared by reference, see above)
  const C = THREE.ShaderChunk, clouds = makeCloudMap();
  C.lights_pars_begin = /* glsl */`uniform vec4 uCloudSh, uLampNear, uLampFar; uniform sampler2D tLampLight, tCloudSh;
float cloudLight( vec3 viewPos ) {
	if ( uCloudSh.w <= 0.0 ) return 1.0;
	return 1.0 - uCloudSh.w * texture2D( tCloudSh, ( cameraPosition + viewPos * mat3( viewMatrix ) ).xz * uCloudSh.z + uCloudSh.xy ).r;
}
// the lamps' light at a point: its flux (world, toward the lamps); .y = 0 above the lamp heads
vec3 lampFlux( vec3 p ) {
	vec2 q = ( p.xz - uLampNear.xy ) * uLampNear.z, f = ( p.xz - uLampFar.xy ) * uLampFar.z;
	float k = smoothstep( 0.43, 0.49, max( abs( q.x ), abs( q.y ) ) );
	vec4 m = vec4( 0.0 );
	if ( k < 1.0 ) m = texture2D( tLampLight, vec2( q.x + 0.5, clamp( q.y + 0.5, 0.002, 0.998 ) * 0.5 ) ) * ( 1.0 - k );
	if ( k > 0.0 && max( abs( f.x ), abs( f.y ) ) < 0.498 ) m += texture2D( tLampLight, vec2( f.x + 0.5, clamp( f.y + 0.5, 0.002, 0.998 ) * 0.5 + 0.5 ) ) * k;
	if ( m.z < 1e-4 ) return vec3( 0.0 );
	float under = m.w / m.z + uLampFar.w - p.y; // m below the lamp heads
	return vec3( m.x, m.z * clamp( under * 0.16, 0.0, 1.0 ), m.y ) * smoothstep( - 0.3, 1.8, under );
}
` + C.lights_pars_begin;
  C.lights_fragment_begin = C.lights_fragment_begin
    .replace('getSunLightInfo( sunLight, directLight );', 'getSunLightInfo( sunLight, directLight );\n\t\tdirectLight.color *= cloudLight( geometryPosition );')
    .replace('#if ( NUM_SUN_LIGHTS > 0 ) && defined( RE_Direct )', `#if defined( RE_Direct )
	{ // a lit window or a sign is bright, not a hole burnt in the picture: what glows over a fifth of white is held back
		float glowTop = max( totalEmissiveRadiance.r, max( totalEmissiveRadiance.g, totalEmissiveRadiance.b ) );
		if ( glowTop > 0.2 ) totalEmissiveRadiance *= ( 0.2 + ( glowTop - 0.2 ) * 0.36 ) / glowTop;
	}
	if ( uLampNear.w > 0.0 ) {
		vec3 lampF = lampFlux( cameraPosition + geometryPosition * mat3( viewMatrix ) );
		float lampE = length( lampF );
		if ( lampE > 1e-4 ) {
			directLight.color = vec3( 1.0, 0.8, 0.56 ) * ( lampE * uLampNear.w );
			directLight.direction = ( viewMatrix * vec4( lampF / lampE, 0.0 ) ).xyz;
			directLight.visible = true;
			RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
		}
	}
#endif

#if ( NUM_SUN_LIGHTS > 0 ) && defined( RE_Direct )`);
  for (const k of ['standard', 'physical', 'lambert', 'phong', 'toon']) if (THREE.ShaderLib[k]) Object.assign(THREE.ShaderLib[k].uniforms, { uCloudSh: { value: cloudShade }, tCloudSh: { value: clouds }, uLampNear: { value: lampNear }, uLampFar: { value: lampFar }, tLampLight: { value: map.texture } });
}

// ---------------------------------------------------------------------------------------------- drawing the map
const HEAD = 'precision highp float; uniform vec4 uTo; varying vec2 vQ; varying vec2 vOff; varying vec3 vL;'; // uTo: centre x, z, 1 / size, base level
const LAMP_VERT = /* glsl */`${HEAD}
attribute vec4 aLamp, aShape; // x, y, z, height; half reach across, along, direction, power
void main() {
	vQ = position.xy;
	float c = cos( aShape.z ), s = sin( aShape.z );
	vec2 r = position.xy * aShape.xy;
	vOff = vec2( c * r.x + s * r.y, c * r.y - s * r.x );
	vL = vec3( aLamp.w, aLamp.y - uTo.w, aShape.w );
	gl_Position = vec4( ( aLamp.xz + vOff - uTo.xy ) * uTo.z * 2.0, 0.0, 1.0 );
}`;
const LAMP_FRAG = /* glsl */`${HEAD}
void main() {
	float q = dot( vQ, vQ );
	if ( q >= 1.0 ) discard;
	float e = vL.z * ( 1.0 - q ) * ( 1.0 - q ) / ( 1.0 + 3.0 * q ); // the light on the ground, ending softly at the lamp's reach
	gl_FragColor = vec4( - vOff / vL.x * e, e, e * vL.y );
}`;
const BEAM_VERT = /* glsl */`${HEAD}
attribute vec4 aLamp; attribute vec2 aShape; attribute float aPower;
void main() {
	vQ = vec2( position.x * ${BEAM_W.toFixed(1)}, ( position.y * 0.5 + 0.5 ) * ${BEAM_LEN.toFixed(1)} ); // m aside, m ahead of the lamps
	vec2 f = aShape;
	vOff = f * vQ.y + vec2( f.y, - f.x ) * vQ.x; // (this side: the other one turns the quad over, and it is culled)
	vL = vec3( 0.0, aLamp.y + 2.6 - uTo.w, aPower );
	gl_Position = vec4( ( aLamp.xz + vOff - uTo.xy ) * uTo.z * 2.0, 0.0, 1.0 );
}`;
const BEAM_FRAG = /* glsl */`${HEAD}
void main() {
	float s = vQ.y, k = s / ${BEAM_LEN.toFixed(1)}, w = vQ.x / ( 0.95 + s * 0.17 );
	float e = vL.z * exp( - w * w ) * smoothstep( 0.0, 3.5, s ) * ( 1.0 - k ) * ( 1.0 - k );
	gl_FragColor = vec4( - normalize( vOff + 1e-3 ) * e * 1.1, e, e * vL.y );
}`;

export function createLampLight({ renderer }) {
  if (!map) return null;
  const uTo = { value: new THREE.Vector4() };
  const mat = (name, vertexShader, fragmentShader) => new THREE.ShaderMaterial({ name, vertexShader, fragmentShader, uniforms: { uTo }, depthTest: false, depthWrite: false, toneMapped: false, fog: false, transparent: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor });
  const quads = (n) => { const g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(2, 2); g.setAttribute('position', q.attributes.position); g.setIndex(q.index); g.instanceCount = n; return g; };
  const lampGeo = quads(0), beamGeo = quads(0), data = new Float32Array(BEAMS * 6);
  const beamA = new THREE.InstancedBufferAttribute(new Float32Array(BEAMS * 4), 4), beamF = new THREE.InstancedBufferAttribute(new Float32Array(BEAMS * 2), 2), beamP = new THREE.InstancedBufferAttribute(new Float32Array(BEAMS), 1);
  for (const [n, a] of [['aLamp', beamA], ['aShape', beamF], ['aPower', beamP]]) { a.setUsage(THREE.DynamicDrawUsage); beamGeo.setAttribute(n, a); }
  const stage = new THREE.Scene(), lens = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); // (the shaders place everything themselves)
  const lamps = new THREE.Mesh(lampGeo, mat('lamp light', LAMP_VERT, LAMP_FRAG)), rays = new THREE.Mesh(beamGeo, mat('headlights', BEAM_VERT, BEAM_FRAG));
  lamps.frustumCulled = rays.frustumCulled = false; stage.add(lamps, rays); stage.matrixWorldAutoUpdate = false;
  const clear = new THREE.Color(), look = new THREE.Vector3();
  let on = true, dirty = true, shape = null, nFar = 0, nNear = 0;
  const was = { x: Infinity, z: Infinity };

  function draw(half, x, z, metres) {
    const target = renderer.getRenderTarget(), alpha = renderer.getClearAlpha(), auto = renderer.shadowMap.autoUpdate, need = renderer.shadowMap.needsUpdate, clr = renderer.autoClear;
    renderer.getClearColor(clear);
    uTo.value.set(x, z, 1 / metres, lampFar.w);
    map.viewport.set(0, half * SIZE, SIZE, SIZE); map.scissor.copy(map.viewport); map.scissorTest = true;
    renderer.shadowMap.autoUpdate = renderer.shadowMap.needsUpdate = false; renderer.autoClear = false;
    renderer.setRenderTarget(map);
    renderer.setClearColor(0x000000, 0); renderer.clear(true, false, false);
    rays.visible = !half && beamGeo.instanceCount > 0;
    renderer.render(stage, lens);
    renderer.setClearColor(clear, alpha); renderer.autoClear = clr;
    renderer.shadowMap.autoUpdate = auto; renderer.shadowMap.needsUpdate = need;
    renderer.setRenderTarget(target);
  }

  const api = {
    strength: 1, beams: { data, count: 0, max: BEAMS }, texture: map.texture,
    setLamps(L) {
      const n = L.length / 8, a = new Float32Array(n * 4); shape = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
      for (let i = 0; i < n; i++) { a.set(L.subarray(i * 8, i * 8 + 4), i * 4); shape.array.set(L.subarray(i * 8 + 4, i * 8 + 8), i * 4); }
      lampGeo.setAttribute('aLamp', new THREE.InstancedBufferAttribute(a, 4)); lampGeo.setAttribute('aShape', shape); lampGeo.instanceCount = n; dirty = true;
    },
    setPower(i, k) { if (shape && shape.array[i * 4 + 3] !== k) { shape.array[i * 4 + 3] = k; shape.needsUpdate = true; dirty = true; } },
    setDetail({ on: want = true } = {}) { on = !!want; }, get on() { return on; },
    update(camera, k) {
      lampNear.w = on && k > 0.004 ? k * api.strength : 0;
      if (!lampNear.w || !renderer || !camera) { was.x = Infinity; return; }
      const p = camera.position, step = NEAR / SIZE;
      if (dirty || Math.hypot(p.x - was.x, p.z - was.z) > 220) {
        dirty = false; was.x = p.x; was.z = p.z;
        lampFar.x = p.x; lampFar.y = p.z; lampFar.w = Math.round(p.y > 200 ? 0 : p.y); // (the base only keeps the products small)
        draw(1, lampFar.x, lampFar.y, FAR); nFar++;
      }
      // the near half looks ahead; it moves by whole texels, so nothing swims
      look.set(0, 0, -1).applyQuaternion(camera.quaternion).setY(0); if (look.lengthSq() > 1e-4) look.normalize();
      lampNear.x = Math.round((p.x + look.x * NEAR * 0.3) / step) * step; lampNear.y = Math.round((p.z + look.z * NEAR * 0.3) / step) * step;
      const n = beamGeo.instanceCount = Math.min(BEAMS, api.beams.count);
      for (let i = 0; i < n; i++) { beamA.array.set(data.subarray(i * 6, i * 6 + 3), i * 4); beamF.array.set(data.subarray(i * 6 + 3, i * 6 + 5), i * 2); beamP.array[i] = data[i * 6 + 5]; }
      if (n) beamA.needsUpdate = beamF.needsUpdate = beamP.needsUpdate = true;
      draw(0, lampNear.x, lampNear.y, NEAR); nNear++;
    },
    stats: () => ({ lamps: lampGeo.instanceCount || 0, beams: beamGeo.instanceCount, near: nNear, far: nFar, on: lampNear.w > 0 }),
    dispose() { lampNear.w = 0; map.dispose(); lampGeo.dispose(); beamGeo.dispose(); lamps.material.dispose(); rays.material.dispose(); },
  };
  return api;
}
