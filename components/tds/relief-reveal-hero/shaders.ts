// WebGL 1 shaders for the reveal. Two passes each frame:
// 1. SIM_FRAG keeps a "dye" field: the cursor gently deposits ink that is nudged along by its motion,
//    carried by a slow curl-noise flow, blurred, and slowly evaporates.
// 2. OUT_FRAG draws the cover colour, dissolving it along fibrous edges where the dye is, and lifts the
//    art beneath toward the viewer: relief lighting from the image's own brightness, a slight
//    magnification and a soft shadow cast onto the cover.

const NOISE = `
vec3 permute(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m; m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}
`;

export const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }
`;

export const SIM_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uPrev;
uniform vec2 uTexel;
uniform float uAspect;
uniform float uTime;
uniform float uDt;
uniform vec2 uMouse;
uniform vec2 uPrevMouse;
uniform float uRadius;
uniform float uStrength;
uniform float uDrift;
${NOISE}
vec2 curl(vec2 p) {
  float e = 0.02;
  float a = snoise(p + vec2(0.0, e));
  float b = snoise(p - vec2(0.0, e));
  float c = snoise(p + vec2(e, 0.0));
  float d = snoise(p - vec2(e, 0.0));
  return vec2(a - b, -(c - d)) / (2.0 * e);
}
void main() {
  vec2 asp = vec2(uAspect, 1.0);
  vec2 p = vUv * asp;

  vec2 a = uPrevMouse * asp;
  vec2 ab = uMouse * asp - a;
  float h0 = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
  float fall = 0.0;
  // Only pay for the noisy brush shape near the cursor.
  if (uStrength > 0.001 && length(p - a - ab * h0) < uRadius * 3.0) {
    // The brush is distorted by evolving noise so it is never a clean circle.
    vec2 pw = p + vec2(snoise(p * 3.2 + uTime * 0.12), snoise(p * 3.2 + vec2(7.3, -2.1) - uTime * 0.1)) * uRadius * 0.9
                + vec2(snoise(p * 9.0 - uTime * 0.2), snoise(p * 9.0 + 4.0)) * uRadius * 0.3;
    float h = clamp(dot(pw - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
    float dist = length(pw - a - ab * h);
    fall = exp(-dist * dist / (uRadius * uRadius));
  }

  vec2 flow = curl(p * 1.8 + uTime * 0.03) * 0.00034;
  flow *= uDrift;
  flow += (uMouse - uPrevMouse) * fall * 0.22;
  vec2 src = vUv - flow * uDt;

  float d = texture2D(uPrev, src).r;
  float blur = (texture2D(uPrev, src + vec2(uTexel.x, 0.0)).r + texture2D(uPrev, src - vec2(uTexel.x, 0.0)).r
              + texture2D(uPrev, src + vec2(0.0, uTexel.y)).r + texture2D(uPrev, src - vec2(0.0, uTexel.y)).r) * 0.25;
  d = mix(d, blur, 0.22);
  d = max(0.0, d * (1.0 - 0.0065 * uDt) - 0.0045 * uDt);

  // Gentle, slightly uneven deposit so the reveal swells in gradually.
  float g = fall > 0.001 ? 0.5 + 0.5 * snoise(p * 5.0 + uTime * 0.15) : 0.0;
  d = min(1.0, d + fall * uStrength * (0.4 + 0.8 * g) * 0.16 * uDt * (1.0 - 0.6 * d));
  gl_FragColor = vec4(d, 0.0, 0.0, 1.0);
}
`;

export const OUT_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uDye;
uniform sampler2D uImage;
uniform vec2 uDyeTexel;
uniform vec2 uImgTexel;
uniform vec2 uImgScale;
uniform vec2 uParallax;
uniform vec2 uMouse;
uniform vec3 uColor;
uniform float uTime;
uniform float uAspect;
${NOISE}
float dye(vec2 uv) { return texture2D(uDye, uv).r; }
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec2 coverUv(vec2 uv) { return (uv - 0.5) * uImgScale * 0.94 + 0.5; }

float maskAt(vec2 uv, float tex) {
  // Warp the lookup so the rim wanders into lobes and inlets instead of a round edge.
  vec2 q = uv * vec2(uAspect, 1.0) * 2.4;
  vec2 w = vec2(snoise(q + uTime * 0.05), snoise(q + vec2(4.3, 1.7) - uTime * 0.04));
  float d = dye(uv + w * 0.06);
  // A threshold that varies across the surface: some regions open readily, others resist,
  // so the shape breaks into irregular patches and wisps.
  float th = mix(0.08, 0.5, clamp(0.5 + 0.5 * snoise(q * 1.3 - uTime * 0.03) * 1.2, 0.0, 1.0));
  th = mix(th, th * 0.6, tex);
  float m = smoothstep(max(th - 0.14, 0.04), th + 0.14, d);
  return m * m * (3.0 - 2.0 * m);
}

void main() {
  vec2 p = vUv * vec2(uAspect, 1.0);
  float n = 0.5 + 0.5 * snoise(p * 3.5 + vec2(uTime * 0.02, -uTime * 0.015));
  float f = 0.5 + 0.5 * snoise(vec2(p.x * 20.0 + p.y * 6.0, p.y * 5.0 - p.x * 3.0) + uTime * 0.04);
  float tex = n * 0.65 + f * 0.35;

  float m = maskAt(vUv, tex);

  // Elevation follows a wide, smooth version of the dye field (not the noisy mask),
  // so the art swells forward as one surface instead of smearing.
  vec2 e = uDyeTexel * 14.0;
  float dl = dye(vUv - vec2(e.x, 0.0));
  float dr = dye(vUv + vec2(e.x, 0.0));
  float dd = dye(vUv - vec2(0.0, e.y));
  float du = dye(vUv + vec2(0.0, e.y));
  float lift = smoothstep(0.0, 0.7, (dl + dr + dd + du) * 0.25);
  vec2 gd = vec2(dr - dl, du - dd);

  vec2 iuv = coverUv(vUv + uParallax * (0.012 + 0.018 * lift));
  vec2 focus = coverUv(uMouse);
  iuv = (iuv - focus) * (1.0 - 0.03 * lift) + focus; // lifted art sits closer to the viewer
  iuv -= gd * 0.006 * uImgScale;

  vec3 img = texture2D(uImage, iuv).rgb;
  vec2 ie = uImgTexel * 3.0;
  float hx = lum(texture2D(uImage, iuv + vec2(ie.x, 0.0)).rgb) - lum(texture2D(uImage, iuv - vec2(ie.x, 0.0)).rgb);
  float hy = lum(texture2D(uImage, iuv + vec2(0.0, ie.y)).rgb) - lum(texture2D(uImage, iuv - vec2(0.0, ie.y)).rgb);
  float relief = 1.8 * lift;
  vec3 N = normalize(vec3(-hx * relief, -hy * relief, 1.0));
  vec3 L = normalize(vec3(-0.45 + uParallax.x * 0.4, 0.55 - uParallax.y * 0.4, 0.7));
  float shade = clamp(dot(N, L) - L.z, -0.35, 0.25);
  float spec = pow(max(dot(reflect(-L, N), vec3(0.0, 0.0, 1.0)), 0.0), 24.0);
  vec3 art = img * (1.0 + shade * 0.9) + spec * 0.04 * lift;
  art *= 1.0 + 0.05 * lift; // the raised surface catches a touch more light

  // Soft contact shadow the raised art casts onto the remaining cover.
  float ms = smoothstep(0.1, 0.6, dye(vUv + vec2(0.006 / uAspect, 0.009)));
  vec3 cover = uColor * (1.0 - 0.07 * ms * (1.0 - m));

  vec3 col = mix(cover, art, m);

  // Pale, fibrous fringe confined to thin streaks along the dissolving rim.
  float edge = smoothstep(0.0, 0.35, m) * (1.0 - smoothstep(0.35, 0.9, m));
  float streak = smoothstep(0.55, 0.85, f);
  vec3 iri = 0.5 + 0.5 * cos(6.2831 * (tex * 1.1 + uTime * 0.02 + vec3(0.0, 0.12, 0.3)));
  iri = mix(iri, vec3(0.93, 0.92, 0.7), 0.7);
  col = mix(col, iri, edge * streak * 0.45);

  gl_FragColor = vec4(col, 1.0);
}
`;
