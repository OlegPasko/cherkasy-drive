// The film stage of the post chain: metering, local exposure, white balance, the tone curve and a light grade. It turns
// the scene's linear HDR into the picture (linear 0..1; the last pass encodes sRGB) and replaces the plain tone mapping.
//
//   new FilmEffect({ hdr = true }) -> a postprocessing Effect (merge it after the bloom in one EffectPass)
//     film.exposure      the base exposure (the daylight's, with the user's EV); the meter works on top of it
//     film.setBalance(r, g, b)   white balance gains (see balanceFor)
//     film.look          { key, holds, lifts, contrast, toe, punch, saturation, vignette, grain, auto: [darkest, brightest EV] }:
//                        uniforms' values, live
//     film.snap()        forget the adaptation (a camera cut, a teleport, a time jump): the next frames settle at once
//   balanceFor(daylight.state, out = [r, g, b])   gains that take most of the light's own tint out of the picture by day
//     and leave most of it at sunrise and in the evening, the way an eye or a camera set to "daylight" sees it
//
// What happens to a pixel: exposure x the meter's correction (a GPU-side 1x1 target: the centre-weighted mean of the
// picture's log luminance, eased over ~0.6 s to a brighter scene and ~1.2 s to a darker one, within look.auto) -> local
// exposure (dodge and burn: a wide blur of the log luminance says how bright the neighbourhood is; bright ones are held
// back by `holds` of their distance to the key, dark ones lifted by `lifts`, so a street's shade stays readable without
// burning the sky) -> balance -> the curve (Uchimura's: a soft toe, a straight middle, a soft shoulder; half of it on
// the brightest channel, which keeps hues from skewing) -> saturation, vignette and a grain that also hides banding.
// Cost: four passes at 1/4 and 1/16 size and one 1x1, plus the merged fragment; nothing is read back to the CPU.
import * as THREE from 'three';
import { Effect, BlendFunction } from 'postprocessing';

const LUMA = 'vec3(0.2126, 0.7152, 0.0722)';
const QUAD_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }';

const FRAG = /* glsl */`
uniform sampler2D uArea, uMeter;
uniform float uExposure, uKey, uHolds, uLifts, uContrast, uToe, uSat, uVignette, uGrain, uTick, uPunch;
uniform vec3 uBalance;
// Uchimura's curve: toe, linear section from m over length l, shoulder up to 1
vec3 filmCurve( vec3 x ) {
	const float P = 1.0, m = 0.22, l = 0.4;
	float a = uContrast, c = uToe;
	float l0 = ( P - m ) * l / a, S0 = m + l0, S1 = m + a * l0, C2 = a * P / ( P - S1 );
	vec3 w0 = 1.0 - smoothstep( 0.0, m, x ), w2 = step( m + l0, x ), w1 = 1.0 - w0 - w2;
	vec3 T = m * pow( max( x, 0.0 ) / m, vec3( c ) );
	vec3 L = m + a * ( x - m );
	vec3 S = P - ( P - S1 ) * exp( - C2 * ( x - S0 ) / P );
	return T * w0 + L * w1 + S * w2;
}
float filmHash( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) + uTick * 7.13 ) * 43758.5453 ); }
void mainImage( const in vec4 inputColor, const in vec2 uv, out vec4 outputColor ) {
	float ev = texture2D( uMeter, vec2( 0.5 ) ).r;
	vec3 c = max( inputColor.rgb, 0.0 ) * uExposure * exp2( ev );
	float area = texture2D( uArea, uv ).r + log2( uExposure ) + ev - log2( uKey ); // the neighbourhood, in stops from the key
	c *= exp2( - ( area > 0.0 ? min( area * uHolds, 1.6 ) : max( area * uLifts, - 1.1 ) ) );
	c *= uBalance;
	float y = dot( c, ${LUMA} );
	c = mix( vec3( y ), c, 0.95 ); // a little crosstalk, as in film: very saturated light does not clip to a flat patch
	float top = max( max( c.r, c.g ), max( c.b, 1e-5 ) );
	vec3 keep = c * ( filmCurve( vec3( top ) ).r / top );
	c = clamp( mix( filmCurve( c ), keep, 0.5 ), 0.0, 1.0 );
	// an S round the picture's middle, in display values: deeper darks and cleaner lights without clipping either
	vec3 e = pow( c, vec3( 0.4545 ) );
	e += uPunch * e * ( 1.0 - e ) * ( e - 0.4 );
	c = pow( clamp( e, 0.0, 1.0 ), vec3( 2.2 ) );
	y = dot( c, ${LUMA} );
	c = clamp( mix( vec3( y ), c, uSat ), 0.0, 1.0 );
	vec2 q = ( uv - 0.5 ) * vec2( min( 1.6, resolution.x / resolution.y ), 1.0 );
	c *= 1.0 - dot( q, q ) * uVignette;
	float g = filmHash( floor( uv * resolution ) ) - 0.5, s = sqrt( y );
	c += g * ( uGrain * smoothstep( 0.02, 0.3, s ) * ( 1.1 - s ) * max( s, 0.1 ) + 1.0 / 255.0 * max( s, 0.08 ) * 1.4 );
	outputColor = vec4( max( c, 0.0 ), inputColor.a );
}`;

// log2 luminance of the picture, four bilinear taps spread over the destination texel
const LOG_FRAG = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uStep; varying vec2 vUv;
float lum( vec2 o ) { return log2( max( dot( texture2D( tSrc, vUv + o * uStep ).rgb, ${LUMA} ), 1e-4 ) ); }
void main() { gl_FragColor = vec4( clamp( 0.25 * ( lum( vec2( -1.0, -1.0 ) ) + lum( vec2( 1.0, -1.0 ) ) + lum( vec2( -1.0, 1.0 ) ) + lum( vec2( 1.0 ) ) ), -13.0, 6.0 ), 0.0, 0.0, 1.0 ); }`;
const DOWN_FRAG = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uStep; varying vec2 vUv;
void main() { gl_FragColor = vec4( 0.25 * ( texture2D( tSrc, vUv + uStep * vec2( -1.0, -1.0 ) ).r + texture2D( tSrc, vUv + uStep * vec2( 1.0, -1.0 ) ).r
	+ texture2D( tSrc, vUv + uStep * vec2( -1.0, 1.0 ) ).r + texture2D( tSrc, vUv + uStep ).r ), 0.0, 0.0, 1.0 ); }`;
const BLUR_FRAG = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uStep; varying vec2 vUv;
void main() {
	float s = 0.0, w = 0.0;
	for ( int i = -8; i <= 8; i ++ ) { float k = exp( - float( i * i ) / 40.0 ); s += k * texture2D( tSrc, vUv + uStep * float( i ) ).r; w += k; }
	gl_FragColor = vec4( s / w, 0.0, 0.0, 1.0 );
}`;
const METER_FRAG = /* glsl */`
uniform sampler2D tSrc, tWas; uniform float uDt, uKeyLog, uBase, uLow, uHigh;
void main() {
	float s = 0.0, w = 0.0;
	for ( int j = 0; j < 8; j ++ ) for ( int i = 0; i < 12; i ++ ) {
		vec2 q = ( vec2( float( i ), float( j ) ) + 0.5 ) / vec2( 12.0, 8.0 ), d = ( q - vec2( 0.5, 0.42 ) ) * vec2( 1.5, 2.2 );
		float k = exp( - dot( d, d ) ) + 0.12; // centre-weighted, a little under the middle: the road and what stands on it, not the sky
		s += k * clamp( texture2D( tSrc, q ).r, -9.0, 3.0 ); w += k;
	}
	// half of the distance to the key is corrected: a dark place stays a dark place
	float want = clamp( ( uKeyLog - ( s / w + uBase ) ) * 0.55, uLow, uHigh ), was = texture2D( tWas, vec2( 0.5 ) ).r;
	float k = uDt < 0.0 ? 1.0 : 1.0 - exp( - uDt / ( want < was ? 0.6 : 1.2 ) );
	gl_FragColor = vec4( mix( was, want, k ), 0.0, 0.0, 1.0 );
}`;

const U = (v) => new THREE.Uniform(v);

export class FilmEffect extends Effect {
  constructor({ hdr = true } = {}) {
    super('FilmEffect', FRAG, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map([
        ['uArea', U(null)], ['uMeter', U(null)], ['uExposure', U(1)], ['uKey', U(0.2)], ['uHolds', U(0.26)], ['uLifts', U(0.3)],
        ['uContrast', U(1.08)], ['uToe', U(1.3)], ['uSat', U(1.04)], ['uVignette', U(0.16)], ['uGrain', U(0.02)], ['uTick', U(0)],
        ['uBalance', U(new THREE.Vector3(1, 1, 1))], ['uPunch', U(1.1)],
      ]),
    });
    this.exposure = 1;
    this.auto = [-0.9, 0.9];
    const type = hdr ? THREE.HalfFloatType : THREE.UnsignedByteType; // (without float targets the area map is off: see update)
    this.usable = hdr;
    const rt = (name, filter = THREE.LinearFilter) => {
      const t = new THREE.WebGLRenderTarget(1, 1, { type, format: hdr ? THREE.RedFormat : THREE.RGBAFormat, minFilter: filter, magFilter: filter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false });
      t.texture.name = `film.${name}`; return t;
    };
    this.quarter = rt('log'); this.small = rt('small'); this.blurA = rt('blurA'); this.area = rt('area');
    this.cells = [rt('meterA', THREE.NearestFilter), rt('meterB', THREE.NearestFilter)];
    this.turn = 0; this.settle = 3; this.time = 0;
    const mat = (name, fragmentShader, uniforms) => new THREE.ShaderMaterial({ name: `film.${name}`, vertexShader: QUAD_VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, fog: false });
    const step = () => ({ value: new THREE.Vector2() }), src = () => ({ value: null });
    this.mLog = mat('log', LOG_FRAG, { tSrc: src(), uStep: step() });
    this.mDown = mat('down', DOWN_FRAG, { tSrc: src(), uStep: step() });
    this.mBlur = mat('blur', BLUR_FRAG, { tSrc: src(), uStep: step() });
    this.mMeter = mat('meter', METER_FRAG, { tSrc: src(), tWas: src(), uDt: { value: 0 }, uKeyLog: { value: 0 }, uBase: { value: 0 }, uLow: { value: -1 }, uHigh: { value: 1 } });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mLog);
    this.quad.frustumCulled = false;
    this.stage = new THREE.Scene(); this.stage.add(this.quad); this.stage.matrixWorldAutoUpdate = false;
    this.lens = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); // (the vertex shader ignores it)
    this.w = this.h = 1;
    const u = this.uniforms, link = (k) => ({ enumerable: true, get: () => u.get(k).value, set: (v) => { u.get(k).value = v; } });
    this.look = Object.defineProperties({}, {
      key: link('uKey'), holds: link('uHolds'), lifts: link('uLifts'), contrast: link('uContrast'), toe: link('uToe'), saturation: link('uSat'),
      vignette: link('uVignette'), grain: link('uGrain'), punch: link('uPunch'), auto: { enumerable: true, get: () => this.auto, set: (v) => { this.auto = v; } },
    });
  }

  setBalance(r, g, b) { this.uniforms.get('uBalance').value.set(r, g, b); }
  snap() { this.settle = 3; }

  setSize(w, h) {
    this.w = w; this.h = h;
    const q = (n) => [Math.max(1, Math.round(w / n)), Math.max(1, Math.round(h / n))];
    this.quarter.setSize(...q(4));
    for (const t of [this.small, this.blurA, this.area]) t.setSize(...q(16));
  }

  pass(renderer, material, target) {
    this.quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(this.stage, this.lens);
  }

  update(renderer, inputBuffer, dt = 1 / 60) {
    const u = this.uniforms;
    u.get('uExposure').value = this.exposure;
    u.get('uTick').value = (u.get('uTick').value + 1) % 61;
    const { mLog, mDown, mBlur, mMeter, quarter, small, blurA, area } = this;
    const auto = renderer.shadowMap.autoUpdate, need = renderer.shadowMap.needsUpdate; // these little renders must not eat the shadow redraw
    renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = false;
    mLog.uniforms.tSrc.value = inputBuffer.texture; mLog.uniforms.uStep.value.set(1 / this.w, 1 / this.h);
    this.pass(renderer, mLog, quarter);
    mDown.uniforms.tSrc.value = quarter.texture; mDown.uniforms.uStep.value.set(1 / quarter.width, 1 / quarter.height);
    this.pass(renderer, mDown, small);
    mBlur.uniforms.tSrc.value = small.texture; mBlur.uniforms.uStep.value.set(1 / small.width, 0);
    this.pass(renderer, mBlur, blurA);
    mBlur.uniforms.tSrc.value = blurA.texture; mBlur.uniforms.uStep.value.set(0, 1 / small.height);
    this.pass(renderer, mBlur, area);
    const was = this.cells[this.turn]; this.turn ^= 1; const now = this.cells[this.turn], M = mMeter.uniforms;
    M.tSrc.value = small.texture; M.tWas.value = was.texture;
    M.uDt.value = this.settle > 0 ? -1 : dt; if (this.settle > 0) this.settle--;
    M.uKeyLog.value = Math.log2(this.look.key); M.uBase.value = Math.log2(Math.max(this.exposure, 1e-4));
    M.uLow.value = this.auto[0]; M.uHigh.value = this.auto[1];
    this.pass(renderer, mMeter, now);
    renderer.shadowMap.autoUpdate = auto; renderer.shadowMap.needsUpdate = need;
    u.get('uArea').value = area.texture; u.get('uMeter').value = now.texture;
  }

  dispose() {
    super.dispose();
    for (const t of [this.quarter, this.small, this.blurA, this.area, ...this.cells]) t.dispose();
    for (const m of [this.mLog, this.mDown, this.mBlur, this.mMeter]) m.dispose();
    this.quad.geometry.dispose();
  }
}

// How much of the light's own tint the picture keeps. The light on a grey card lying in the sun: the sun's part and the
// sky's; the gains undo it by `share`: most of it with a high sun, little with a low one (an evening must stay golden).
export function balanceFor(S, out = [1, 1, 1]) {
  const up = Math.max(0, S.lightDir.y), k = S.lightIntensity * up, a = S.lightColor, z = S.zenithColor, h = S.horizonColor;
  const amb = 1.4 * S.envIntensity;
  const L = [a.r * k + (z.r + h.r) * amb, a.g * k + (z.g + h.g) * amb, a.b * k + (z.b + h.b) * amb];
  const t = Math.min(1, up / 0.45), share = (0.3 + 0.5 * t * t) * (1 - 0.6 * S.night);
  const g = Math.max(L[1], 1e-5);
  out[0] = Math.min(1.35, Math.max(0.75, (g / Math.max(L[0], 1e-5)) ** share)); out[1] = 1;
  out[2] = Math.min(1.35, Math.max(0.75, (g / Math.max(L[2], 1e-5)) ** share));
  return out;
}
