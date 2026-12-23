// Procedural sky dome, clouds, sun / moon / stars, height haze and the PBR environment, all driven by daylight.js.
//
//   createSky({ scene, renderer, daylight, quality = 'high', cloudCover = 0.35, film = false }) -> sky
//     film: the picture goes through the film stage (post.js): the haze thins with the camera's height, the grade does the rest
//     sky.update(dt, camera, groundY = 0)   follow the camera, push daylight into the shader and fog, refresh the env map
//                                 lazily (at once after a sun jump of 6+ deg, a weather change or refreshEnvironment(); the
//                                 running clock's drift and the clouds' motion only every 2 min); sets camera.far to the
//                                 view distance while there is one
//     sky.refreshEnvironment()    force a new environment map on the next update
//     sky.setQuality('min' | 'low' | 'medium' | 'high'), sky.setCloudCover(0..1), sky.setHaze({ start, density })
//     sky.setCloudShade(0..0.9)   the clouds' drifting shadows on the ground (faint at street level, full from the air;
//                                 render/worldlight.js draws them, where it is installed)
//     sky.setClouds(texture | null)   photographic clouds from a panorama (kit/photo.js) instead of the noise ones
//     sky.setReach(m)             the view distance at street level (REACH has one per level; 0 or Infinity: all the way).
//                                 The haze closes before it, the dome takes the haze's colour below the horizon and just
//                                 over it, and the camera's far plane stands there, so three draws nothing beyond: on a
//                                 weak machine the far city is thousands of sub-pixel triangles nobody can see. It grows
//                                 by REACH_ALT m per metre over the ground: a flying car sees more
//     sky.mesh, sky.material, sky.fog (Haze), sky.envMap (current PMREM texture), sky.stats { envRefreshes, envMs }
//     sky.dispose()
//   Haze (extends THREE.Fog) – scene.fog replacement. near = clear radius around the eye (m), far = extinction per metre
//     at ground level; reach = where it closes altogether (0: nowhere). three hands a shader two numbers per fog, so
//     near carries both: whole metres of reach, start as a fraction of START. installHazeChunks() (runs on import) swaps three's fog chunks for an exponential-height haze with
//     a sun-side glow; every built-in and chunk-based material with fog: true gets it without per-material patching.
//
// The dome is drawn after the opaque pass at the far plane (depth test on, no depth write), so only visible sky pixels
// pay for clouds. The environment map is a PMREM of this very dome, re-rendered only when the sun moved noticeably,
// the weather changed or half a minute passed, never every frame.
import * as THREE from 'three';
import { cloudShade } from './worldlight.js';
import { ATMO } from './daylight.js';

// ---------------------------------------------------------------------------------------------- height haze
const HAZE_BASE = -2.0, HAZE_FALLOFF = 320.0, HAZE_SUN = 0.05;
const START = 4096; // m, the largest start the packed number can hold
export const REACH = Object.freeze({ min: 900, low: 1700, medium: 4200, high: 0 }), REACH_ALT = 2.5; // m per level; per metre of height

export class Haze extends THREE.Fog {
  constructor(color = 0xbfd0e0, start = 40, density = 0.00018) {
    super(color, 0, density);
    this.isHaze = true;
    this.name = 'Haze';
    this.start = start;
  }
  get start() { return (this.near - Math.floor(this.near)) * START; } set start(v) { this.near = Math.floor(this.near) + Math.min(START - 1, Math.max(0, v)) / START; }
  get reach() { return Math.floor(this.near); } set reach(v) { this.near = (Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0) + this.near - Math.floor(this.near); }
  get density() { return this.far; } set density(v) { this.far = v; }
}

let hazeInstalled = false;
export function installHazeChunks() {
  if (hazeInstalled) return;
  hazeInstalled = true;
  const C = THREE.ShaderChunk;
  C.fog_pars_vertex = `
#ifdef USE_FOG
	varying float vFogDepth;
	varying vec3 vFogWorld;
#endif`;
  C.fog_vertex = `
#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
	vFogWorld = ( mvPosition.xyz - viewMatrix[ 3 ].xyz ) * mat3( viewMatrix ); // view -> world without an inverse
#endif`;
  C.fog_pars_fragment = `
#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	varying vec3 vFogWorld;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif`;
  C.fog_fragment = `
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
		vec3 fogTint = fogColor;
	#else
		// optical depth of an exponential-height haze along the eye ray, skipping the first metres (Haze: near packs both)
		vec3 hzRay = vFogWorld - cameraPosition;
		float hzLen = max( length( hzRay ), 1e-4 );
		float hzReach = floor( fogNear );
		float hzRun = max( hzLen - ( fogNear - hzReach ) * ${START.toFixed(1)}, 0.0 );
		float hzY0 = cameraPosition.y + hzRay.y * ( 1.0 - hzRun / hzLen );
		float hzA = clamp( hzRay.y * hzRun / hzLen / ${HAZE_FALLOFF.toFixed(1)}, -40.0, 40.0 );
		float hzInt = abs( hzA ) > 1e-3 ? ( 1.0 - exp( - hzA ) ) / hzA : 1.0 - 0.5 * hzA;
		float hzTau = fogFar * exp( - clamp( ( hzY0 - ${HAZE_BASE.toFixed(1)} ) / ${HAZE_FALLOFF.toFixed(1)}, -4.0, 60.0 ) ) * hzRun * hzInt;
		float fogFactor = 1.0 - exp( - hzTau );
		if ( hzReach > 0.0 ) { float hzEnd = smoothstep( 0.45, 0.97, hzLen / hzReach ); fogFactor = 1.0 - ( 1.0 - fogFactor ) * ( 1.0 - hzEnd * hzEnd ); }
		vec3 fogTint = fogColor;
		#if defined( RE_Direct ) && NUM_SUN_LIGHTS > 0
			vec3 hzView = normalize( ( viewMatrix * vec4( hzRay, 0.0 ) ).xyz );
			fogTint += sunLights[ 0 ].color * ( ${HAZE_SUN} * pow( max( dot( hzView, sunLights[ 0 ].direction ), 0.0 ), 8.0 ) );
		#endif
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogTint, fogFactor );
#endif`;
}
installHazeChunks();

// ---------------------------------------------------------------------------------------------- dome shader
const CLOUD_ALT = 1600.0;

const VERT = /* glsl */`
varying vec3 vDir;
void main() {
	vec4 wp = modelMatrix * vec4( position, 1.0 );
	vDir = wp.xyz - cameraPosition;
	gl_Position = projectionMatrix * viewMatrix * wp;
	// pin to the far plane: 0 in a reversed [0,1] buffer, w (ndc 1) otherwise
	#ifdef USE_REVERSED_DEPTH_BUFFER
		gl_Position.z = gl_Position.w * 1e-7;
	#else
		gl_Position.z = gl_Position.w * 0.9999999;
	#endif
}`;

const FRAG = /* glsl */`
uniform vec3 uSunDir, uMoonDir, uSunRad, uTauR, uTauO, uNightSky, uBlueHour, uGround, uOvercastCol, uCloudSun, uCloudAmb, uCamPos;
uniform vec3 uHazeCol, uHazeSun, uLightDir;
uniform float uReach;
uniform float uTauM, uMieG, uSunGain, uSunMass, uHaze, uTwilight, uOvercast, uStarVis, uMoonVis, uTime, uCloudCover, uSunDisk;
uniform vec2 uWind;
uniform mat3 uStarRot;
varying vec3 vDir;

float airMass( float s ) {
	s = clamp( s, 0.0, 1.0 );
	return 1.0 / ( s + 0.50572 * pow( degrees( asin( s ) ) + 6.07995, -1.6364 ) );
}

vec3 clearSky( vec3 d ) {
	float up = max( d.y, 0.0 );
	float mu = dot( d, uSunDir );
	float tm = uTauM * ( 1.0 + 2.0 * uHaze );
	float g = uMieG;
	float k = 1.0 + g * g - 2.0 * g * mu;
	float pr = 0.0596831 * ( 1.0 + mu * mu );
	float pm = 0.0795775 * ( 1.0 - g * g ) / ( k * sqrt( k ) );
	vec3 ext = uTauR + uTauO + tm;
	float ms = uSunMass * ( 0.3 + 0.7 * pow( 1.0 - up, 3.0 ) ); // shorter sun path for light scattered up high
	vec3 L = uSunGain * exp( - ext * ms ) * ( uTauR * pr + tm * pm ) / ext * ( 1.0 - exp( - ext * airMass( up ) ) );
	return L + uNightSky * ( 0.6 + 0.4 * up ) + uBlueHour * uTwilight * ( 0.5 + 0.5 * up );
}

float h21( vec2 p ) { return fract( sin( dot( p, vec2( 41.37, 289.13 ) ) ) * 17493.137 ); }
float h31( vec3 p ) { return fract( sin( dot( p, vec3( 17.13, 113.71, 61.29 ) ) ) * 23142.61 ); }

float vnoise( vec2 p ) {
	vec2 i = floor( p ), f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	float a = h21( i ), b = h21( i + vec2( 1.0, 0.0 ) ), c = h21( i + vec2( 0.0, 1.0 ) ), e = h21( i + vec2( 1.0, 1.0 ) );
	return mix( mix( a, b, f.x ), mix( c, e, f.x ), f.y );
}

float fbm( vec2 p ) {
	float v = 0.0, amp = 0.52;
	const mat2 turn = mat2( 1.62, 1.18, -1.18, 1.62 );
	for ( int i = 0; i < CLOUD_OCTAVES; i ++ ) { v += amp * vnoise( p ); p = turn * p + 9.31; amp *= 0.5; }
	return v;
}

vec3 starField( vec3 d ) {
	vec3 p = d * 170.0, c = floor( p ), f = p - c;
	float h = h31( c );
	if ( h > 0.04 ) return vec3( 0.0 );
	vec3 at = 0.15 + 0.7 * vec3( h31( c + 3.1 ), h31( c + 5.7 ), h31( c + 8.3 ) );
	float glow = 1.0 - smoothstep( 0.0, 0.13, length( f - at ) );
	float mag = 0.015 + 0.12 * pow( 1.0 - h / 0.04, 6.0 );
	vec3 tint = mix( vec3( 1.0, 0.86, 0.72 ), vec3( 0.78, 0.86, 1.0 ), h31( c + 1.9 ) );
	return tint * glow * mag;
}

#ifdef CLOUD_PHOTO
// Clouds from a panorama (kit/photo.js clouds: r the cumulus' own light, g its cover, b the cirrus' cover; 180 degrees
// of azimuth, up to 60 above the horizon). The light in the picture is only where the cloud is bright or grey: the
// colours are this sky's, so they go gold and grey with the sun. Two layers drift at their own pace.
uniform sampler2D uClouds;
vec4 cloudLayer( vec3 d, vec3 behind ) {
	if ( d.y < 0.001 || uCloudCover <= 0.001 ) return vec4( 0.0 );
	float az = atan( d.z, d.x ) / 3.14159265, v = asin( min( d.y, 1.0 ) ) / 1.0471976;
	float lod = max( 0.0, log2( length( fwidth( d ) ) * 652.0 ) - 0.5 ); // (explicit: the azimuth jumps at its seam)
	float top = 1.0 - smoothstep( 0.8, 1.0, v ), mu = max( dot( d, uSunDir ), 0.0 );
	vec2 c = textureLod( uClouds, vec2( az + uTime * 0.0004, v ), lod ).rg;
	float ci = textureLod( uClouds, vec2( az * 1.0 + 0.31 + uTime * 0.00019, v ), lod ).b;
	float a = c.g * top * smoothstep( 0.02, 0.3, uCloudCover ), thin = ci * top * 0.8 * smoothstep( 0.0, 0.25, uCloudCover );
	float lit = c.r * c.r; // display value -> light
	lit *= 1.0 - 0.45 * smoothstep( 0.75, 1.0, mu ) * a; // against the sun a thick cloud shows its shaded side ...
	float rim = 4.0 * c.g * ( 1.0 - c.g ) * pow( mu, 10.0 ); // ... in a bright rim
	vec3 cum = uCloudSun * ( 1.15 * lit + 1.6 * rim ) + uCloudAmb * ( 0.55 + 0.45 * c.r );
	vec3 cir = uCloudSun * ( 0.72 + 1.2 * pow( mu, 8.0 ) ) + uCloudAmb * 0.8;
	float far = exp( - d.y * 11.0 ); // low clouds are far ones: they sink into the haze
	cum = mix( cum, behind, 0.85 * far ); cir = mix( cir, behind, far );
	float cover = a + thin * ( 1.0 - a );
	return vec4( mix( cir * thin, cum, a ) / max( mix( thin, 1.0, a ), 1e-3 ), cover * smoothstep( 0.0, 0.03, d.y ) );
}
#else
// rgb = lit cloud colour, a = coverage
vec4 cloudLayer( vec3 d, vec3 behind ) {
	if ( d.y < 0.015 || uCloudCover <= 0.001 ) return vec4( 0.0 );
	float t = ( ${CLOUD_ALT.toFixed(1)} - uCamPos.y ) / d.y;
	vec2 p = ( uCamPos.xz + d.xz * t ) * 0.00028 + uWind * uTime;
	float thr = mix( 0.7, 0.2, uCloudCover );
	float dens = smoothstep( thr, thr + 0.28, fbm( p ) );
	if ( dens <= 0.0 ) return vec4( 0.0 );
	#ifdef CLOUD_SELF_SHADOW
		float shade = 1.0 - 0.55 * smoothstep( thr, thr + 0.5, fbm( p + uSunDir.xz * 0.12 ) );
	#else
		float shade = 1.0 - 0.35 * dens;
	#endif
	float silver = 1.0 + 1.4 * pow( max( dot( d, uSunDir ), 0.0 ), 12.0 );
	vec3 col = uCloudSun * shade * silver + uCloudAmb;
	col = mix( col, behind, 1.0 - exp( - t * 0.00005 ) ); // aerial perspective over the long slant
	return vec4( col, dens * smoothstep( 0.015, 0.12, d.y ) );
}
#endif

void main() {
	vec3 d = normalize( vDir );
	vec3 dh = normalize( vec3( d.x, max( d.y, 0.0 ), d.z ) );
	vec3 sky = clearSky( dh );
	vec3 horizon = sky;

	if ( uStarVis > 0.0 ) sky += starField( uStarRot * d ) * uStarVis * smoothstep( 0.0, 0.2, d.y );

	float mm = dot( d, uMoonDir );
	if ( uMoonVis > 0.0 && mm > 0.9998 ) {
		vec3 ax = normalize( cross( uMoonDir, vec3( 1e-3, 1.0, 0.0 ) ) ), ay = cross( ax, uMoonDir );
		vec2 q = vec2( dot( d, ax ), dot( d, ay ) ) / 0.0105;
		float r2 = dot( q, q );
		if ( r2 < 1.0 ) {
			vec3 nrm = q.x * ax + q.y * ay - sqrt( 1.0 - r2 ) * uMoonDir; // the face turned to us
			float lit = max( dot( nrm, uSunDir ), 0.0 ) * 0.9 + 0.03; // phase: lit where the sun faces the disk
			float mottle = 0.78 + 0.22 * vnoise( q * 3.0 + 4.0 );
			float edge = 1.0 - smoothstep( 0.85, 1.0, r2 );
			sky = mix( sky, vec3( 1.6, 1.58, 1.5 ) * lit * mottle, edge * uMoonVis );
		}
	}

	float mu = dot( d, uSunDir );
	float disk = smoothstep( 0.99996, 0.999975, mu );
	sky += uSunRad * ( disk * uSunDisk + 0.3 * pow( max( mu, 0.0 ), 4000.0 ) ) * ( 1.0 - uOvercast );

	vec4 cl = cloudLayer( d, horizon );
	sky = mix( sky, cl.rgb, cl.a );

	float below = 1.0 - smoothstep( -0.3, 0.0, d.y );
	sky = mix( sky, uGround, below * 0.55 );
	sky = mix( sky, uOvercastCol * ( 0.8 + 0.35 * max( d.y, 0.0 ) ), uOvercast * 0.85 );
	// with a view distance the city ends in plain haze: the dome goes on in the same colour where the ground stops
	if ( uReach > 0.0 ) sky = mix( sky, uHazeCol + uHazeSun * pow( max( dot( d, uLightDir ), 0.0 ), 8.0 ), 1.0 - smoothstep( 0.0, 0.07, d.y ) );

	gl_FragColor = vec4( sky, 1.0 );
	#include <colorspace_fragment>
}`;

const Q = {
  min: { octaves: 2, selfShadow: false, envSize: 64 },
  low: { octaves: 3, selfShadow: false, envSize: 64 },
  medium: { octaves: 4, selfShadow: true, envSize: 128 },
  high: { octaves: 5, selfShadow: true, envSize: 128 },
};

export function createSky({ scene, renderer, daylight, quality = 'high', cloudCover = 0.35, film = false } = {}) {
  const S = daylight.state;
  const u = {
    uSunDir: { value: new THREE.Vector3() }, uMoonDir: { value: new THREE.Vector3() },
    uSunRad: { value: new THREE.Vector3() }, uTauR: { value: new THREE.Vector3(...ATMO.tauR) }, uTauO: { value: new THREE.Vector3(...ATMO.tauO) },
    uNightSky: { value: new THREE.Vector3(...ATMO.nightSky) }, uBlueHour: { value: new THREE.Vector3(...ATMO.blueHour) },
    uGround: { value: new THREE.Vector3() }, uOvercastCol: { value: new THREE.Vector3() },
    uCloudSun: { value: new THREE.Vector3() }, uCloudAmb: { value: new THREE.Vector3() }, uCamPos: { value: new THREE.Vector3() },
    uTauM: { value: ATMO.tauM }, uMieG: { value: ATMO.mieG }, uSunGain: { value: 0 }, uSunMass: { value: 1 }, uHaze: { value: 0 }, uTwilight: { value: 0 },
    uOvercast: { value: 0 }, uStarVis: { value: 0 }, uMoonVis: { value: 0 }, uTime: { value: 0 },
    uCloudCover: { value: cloudCover }, uSunDisk: { value: 1.2 },
    uWind: { value: new THREE.Vector2(0.0041, 0.0017) }, uStarRot: { value: new THREE.Matrix3() },
    uHazeCol: { value: new THREE.Vector3() }, uHazeSun: { value: new THREE.Vector3() }, uLightDir: { value: new THREE.Vector3() }, uReach: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    name: 'SkyDome', uniforms: u, vertexShader: VERT, fragmentShader: FRAG,
    side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false, toneMapped: false,
    defines: { CLOUD_OCTAVES: 5, CLOUD_SELF_SHADOW: 1 },
  });
  const geo = new THREE.SphereGeometry(10, 48, 24);
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'sky';
  mesh.frustumCulled = false;
  mesh.renderOrder = 1e6;              // after all opaque geometry: only uncovered pixels shade clouds
  mesh.castShadow = mesh.receiveShadow = false;
  mesh.matrixAutoUpdate = true;
  scene.add(mesh);

  const fog = new Haze(0xbfd0e0, 120, 0.0001);
  let baseDensity = 0.0001, shade = 0, reach = 0, openFar = 0; // openFar: the camera's own far plane, given back when the view distance goes
  scene.fog = fog;

  // env capture: the same material on a dome at the origin of a private scene
  const envScene = new THREE.Scene();
  const envMesh = new THREE.Mesh(geo, material);
  envMesh.frustumCulled = false;
  envScene.add(envMesh);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envTarget = null, envSize = 128, envDirty = true, envClock = 1e9, envAge = 0;
  const ENV_SLOW = 120, ENV_JUMP = Math.cos(6 * Math.PI / 180); // s between drift refreshes; a sun step counted as a jump
  const lastSun = new THREE.Vector3(0, -2, 0);
  let lastOvercast = -1, lastCover = -1;
  const stats = { envRefreshes: 0, envMs: 0 };

  function setQuality(q) {
    const c = Q[q] || Q.high;
    material.defines.CLOUD_OCTAVES = c.octaves;
    if (c.selfShadow) material.defines.CLOUD_SELF_SHADOW = 1; else delete material.defines.CLOUD_SELF_SHADOW;
    material.needsUpdate = true;
    if (envSize !== c.envSize) { envSize = c.envSize; envDirty = true; }
  }
  setQuality(quality);

  const tmp = new THREE.Vector3();
  function pushUniforms(camera) {
    u.uSunDir.value.copy(S.sunDir); u.uMoonDir.value.copy(S.moonDir);
    u.uSunRad.value.set(...S.sunRadiance);
    u.uSunGain.value = S.sunGain; u.uSunMass.value = S.sunMass;
    u.uHaze.value = S.overcast; u.uOvercast.value = S.overcast; u.uTwilight.value = S.twilight;
    u.uStarVis.value = S.starVis;
    u.uMoonVis.value = THREE.MathUtils.smoothstep(S.moonDir.y, -0.02, 0.06) * (1 - S.overcast) * Math.max(0.15, S.night);
    u.uStarRot.value.copy(S.starRot);
    const oc = S.overcastColor; u.uOvercastCol.value.set(oc.r, oc.g, oc.b);
    // ground seen below the horizon: albedo x (direct + sky) irradiance, then mostly haze in the shader
    const irr = S.lightIntensity * Math.max(S.lightDir.y, 0), a = S.groundAlbedo, h = S.horizonColor;
    u.uGround.value.set(a[0] * (irr * S.lightColor.r + h.r * 2), a[1] * (irr * S.lightColor.g + h.g * 2), a[2] * (irr * S.lightColor.b + h.b * 2));
    const k = 1.0 / ATMO.skyGain, moon = (1 - S.overcast) * S.night * 0.035;
    const m = moon * (material.defines.CLOUD_PHOTO ? 0.22 : 1); // the photographed clouds cover much more of the sky: by the moon they only just show
    u.uCloudSun.value.set(S.sunRadiance[0] * k + m * 0.8, S.sunRadiance[1] * k + m * 0.9, S.sunRadiance[2] * k + m);
    tmp.set(S.zenithColor.r, S.zenithColor.g, S.zenithColor.b).lerp(u.uOvercastCol.value, 0.3);
    u.uCloudAmb.value.set(h.r, h.g, h.b).add(tmp).multiplyScalar(0.45);
    if (camera) u.uCamPos.value.set(camera.position.x, Math.min(camera.position.y, CLOUD_ALT - 150), camera.position.z);
  }

  function refreshEnv() {
    const t0 = performance.now(), cut = u.uReach.value;
    u.uReach.value = 0; // the ambient light from below stays the ground's, not the haze's
    const next = pmrem.fromScene(envScene, 0, 0.1, 100, { size: envSize });
    u.uReach.value = cut;
    scene.environment = next.texture;
    envTarget?.dispose();
    envTarget = next;
    stats.envRefreshes++; stats.envMs = performance.now() - t0;
    lastSun.copy(S.sunDir); lastOvercast = S.overcast; lastCover = u.uCloudCover.value;
    envDirty = false; envAge = 0;
  }

  // the far plane moves in steps of 2 %: a new projection matrix every frame would keep the shadow cascades re-fitting
  function pickReach(camera, groundY) {
    const want = reach ? reach + REACH_ALT * Math.max(0, camera.position.y - groundY - 10) : 0;
    openFar ||= camera.far;
    if (!want) { if (fog.reach) { fog.reach = 0; camera.far = openFar; camera.updateProjectionMatrix(); } return; }
    const r = Math.min(want, openFar);
    if (Math.abs(r - fog.reach) < 0.02 * r) return;
    fog.reach = r; camera.far = r; camera.updateProjectionMatrix();
  }

  function update(dt, camera, groundY = 0) {
    dt = Math.min(Math.max(dt || 0, 0), 0.25);
    u.uTime.value += dt;
    if (camera) { mesh.position.copy(camera.position); pickReach(camera, groundY); }
    pushUniforms(camera);
    fog.color.copy(S.fogColor);
    u.uReach.value = fog.reach > 0 ? 1 : 0;
    u.uHazeCol.value.set(S.fogColor.r, S.fogColor.g, S.fogColor.b); u.uLightDir.value.copy(S.lightDir);
    u.uHazeSun.value.set(S.lightColor.r, S.lightColor.g, S.lightColor.b).multiplyScalar(HAZE_SUN * S.lightIntensity);
    // from high up the haze would lie over the whole city like milk: it thins with the camera's height
    const high = film && camera ? THREE.MathUtils.smoothstep(camera.position.y, 60, 420) : 0;
    fog.far = baseDensity * (1 + 1.8 * S.overcast) * (1 - 0.45 * high);
    cloudShade.x = u.uTime.value * 0.00047; cloudShade.y = u.uTime.value * 0.00019; // (~4.6 m/s)
    cloudShade.w = shade * (0.25 + 0.75 * THREE.MathUtils.smoothstep(camera?.position.y ?? 0, 25, 160)) * (1 - S.overcast) * (1 - S.night);
    scene.environmentIntensity = S.envIntensity;

    envClock += dt; envAge += dt;
    // a jump of the sun (T, the night skip, a preset blend) or a weather change refreshes at once; the running clock's
    // slow drift (0.1 deg/s at the game's day-per-hour) and the clouds' motion only every ENV_SLOW s: a bake is six
    // faces of the cloud shader plus the PMREM blur, a hitch not worth paying every few seconds
    const jump = lastSun.dot(S.sunDir) < ENV_JUMP, moved = lastSun.dot(S.sunDir) < 0.99994; // ~0.6 deg
    const weather = Math.abs(lastOvercast - S.overcast) > 0.03 || Math.abs(lastCover - u.uCloudCover.value) > 0.03;
    if ((envDirty || jump || weather) && envClock > 0.2) { envClock = 0; refreshEnv(); }
    else if ((moved || envAge > ENV_SLOW) && envClock > ENV_SLOW) { envClock = 0; refreshEnv(); }
  }

  return {
    mesh, material, fog, uniforms: u, stats,
    get envMap() { return envTarget?.texture ?? null; },
    update,
    setQuality,
    setReach(m) { reach = m > 0 && Number.isFinite(m) ? m : 0; if (fog.reach) fog.reach = 1; }, // (picked anew on the next update)
    get reach() { return reach; },
    refreshEnvironment() { envDirty = true; },
    // the cloud panorama (kit/photo.js clouds); null: back to the painted clouds
    setClouds(tex) {
      u.uClouds = { value: tex };
      if (tex) material.defines.CLOUD_PHOTO = 1; else delete material.defines.CLOUD_PHOTO;
      material.needsUpdate = true; envDirty = true;
    },
    setCloudShade(k) { shade = Math.min(0.9, Math.max(0, k)); }, // how dark the clouds' shadows are (0: none)
    setCloudCover(v) { u.uCloudCover.value = Math.min(1, Math.max(0, v)); },
    setHaze({ start, density } = {}) {
      if (start !== undefined) fog.start = Math.min(400, Math.max(0, start));
      if (density !== undefined) baseDensity = Math.min(0.002, Math.max(0, density));
    },
    dispose() {
      scene.remove(mesh);
      if (scene.fog === fog) scene.fog = null;
      if (scene.environment === envTarget?.texture) scene.environment = null;
      envTarget?.dispose(); pmrem.dispose(); geo.dispose(); material.dispose();
    },
  };
}
