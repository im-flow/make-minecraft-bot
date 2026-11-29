// GLSL ES 3.0 sources. Four small programs: the textured voxel world, untextured solid
// geometry (mobs, pickups, particles, clouds), an analytic sky (gradient, sun, moon, stars)
// and a flat colour line program for the block outline.

export const CHUNK_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUV;
layout(location = 2) in float aShade;
uniform mat4 uViewProj;
out vec2 vUV;
out float vShade;
out vec3 vWorld;
void main() {
  vUV = aUV;
  vShade = aShade;
  vWorld = aPos;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

export const CHUNK_FS = `#version 300 es
precision highp float;
in vec2 vUV;
in float vShade;
in vec3 vWorld;
uniform sampler2D uTex;
uniform vec3 uFogColor;
uniform vec3 uEye;
uniform float uFogNear;
uniform float uFogFar;
uniform float uAmbient;
uniform float uAlpha;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform int uLightCount;
uniform vec3 uLightPos[8];
uniform vec3 uLightColor[8];
uniform float uLightRadius[8];
out vec4 outColor;
void main() {
  vec4 texel = texture(uTex, vUV);
  if (texel.a < 0.3) discard;
  // Torches bake a shade above 1: they keep their own light at night.
  float ambient = mix(uAmbient, 1.0, clamp((vShade - 1.0) * 4.0, 0.0, 1.0));
  // The face normal, rebuilt from the world position so the baked cube shading gains a real
  // sun: faces turned to a low sunset glow warm, faces in shadow cool down.
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  if (dot(n, uEye - vWorld) < 0.0) n = -n;
  float sunUp = smoothstep(-0.08, 0.2, uSunDir.y);
  float warm = max(dot(n, uSunDir), 0.0) * sunUp;
  vec3 sunTint = mix(vec3(1.0), uSunColor, warm * 0.42);
  vec3 lit = texel.rgb * vShade * ambient * sunTint * (0.9 + 0.18 * warm);
  // Torch pools: warm (or violet) light that falls off with distance.
  for (int i = 0; i < 8; i++) {
    if (i >= uLightCount) break;
    float d = distance(vWorld, uLightPos[i]);
    float atten = clamp(1.0 - d / uLightRadius[i], 0.0, 1.0);
    atten *= atten;
    lit += texel.rgb * uLightColor[i] * atten * 0.85;
  }
  float fog = smoothstep(uFogNear, uFogFar, distance(vWorld, uEye));
  outColor = vec4(mix(lit, uFogColor, fog), texel.a * uAlpha);
}`;

export const SOLID_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aColor;
uniform mat4 uViewProj;
out vec4 vColor;
out vec3 vWorld;
void main() {
  vColor = aColor;
  vWorld = aPos;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

export const SOLID_FS = `#version 300 es
precision highp float;
in vec4 vColor;
in vec3 vWorld;
uniform vec3 uFogColor;
uniform vec3 uEye;
uniform float uFogNear;
uniform float uFogFar;
uniform float uAmbient;
uniform float uUnlit;
uniform int uLightCount;
uniform vec3 uLightPos[8];
uniform vec3 uLightColor[8];
uniform float uLightRadius[8];
out vec4 outColor;
void main() {
  vec3 lit = vColor.rgb * mix(uAmbient, 1.0, uUnlit);
  for (int i = 0; i < 8; i++) {
    if (i >= uLightCount) break;
    float d = distance(vWorld, uLightPos[i]);
    float atten = clamp(1.0 - d / uLightRadius[i], 0.0, 1.0);
    atten *= atten;
    lit += vColor.rgb * uLightColor[i] * atten * 0.8;
  }
  float fog = smoothstep(uFogNear, uFogFar, distance(vWorld, uEye));
  outColor = vec4(mix(lit, uFogColor, fog), vColor.a);
}`;

export const SKY_VS = `#version 300 es
layout(location = 0) in vec2 aPos;
out vec2 vNdc;
void main() {
  vNdc = aPos;
  gl_Position = vec4(aPos, 0.999, 1.0);
}`;

export const SKY_FS = `#version 300 es
precision highp float;
in vec2 vNdc;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uForward;
uniform float uTanHalf;
uniform float uAspect;
uniform vec3 uSunDir;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunColor;
uniform vec3 uCloudColor;
uniform vec3 uEye;
uniform float uNight;
uniform float uTime;
out vec4 outColor;

float hash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float hash2(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y * 43758.5453);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash2(i);
  float b = hash2(i + vec2(1.0, 0.0));
  float c = hash2(i + vec2(0.0, 1.0));
  float d = hash2(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float cloudNoise(vec2 p) {
  float v = 0.0;
  float amp = 0.55;
  for (int i = 0; i < 4; i++) {
    v += amp * vnoise(p);
    p = p * 2.03 + vec2(19.7, 7.3);
    amp *= 0.5;
  }
  return v;
}

// A soft cloud deck: intersect the view ray with a horizontal plane and read drifting noise.
float cloudDeck(vec3 dir, float height, float scale, float threshold) {
  if (abs(dir.y) < 0.012) return 0.0;
  float t = (height - uEye.y) / dir.y;
  if (t < 4.0) return 0.0;
  vec2 p = (uEye.xz + dir.xz * t) * scale;
  p += vec2(uTime * 0.004, uTime * 0.0016);
  float n = cloudNoise(p);
  float cover = smoothstep(threshold, threshold + 0.17, n);
  float edge = smoothstep(0.0, 0.16, abs(dir.y));
  float near = smoothstep(4.0, 46.0, t);
  float far = 1.0 - smoothstep(240.0, 460.0, t);
  return cover * edge * near * far;
}

void main() {
  vec3 dir = normalize(uForward + uRight * (vNdc.x * uTanHalf * uAspect) + uUp * (vNdc.y * uTanHalf));

  // A soft vertical gradient from horizon haze to zenith blue.
  float h = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 base = mix(uHorizon, uZenith, pow(clamp(dir.y, 0.0, 1.0), 0.55));
  base = mix(base, uHorizon * 0.72, smoothstep(0.0, -0.35, dir.y));

  // The sun: a disc, a tight flare and a wide warm halo.
  float sunDot = dot(dir, uSunDir);
  float sunDisc = smoothstep(0.9986, 0.9994, sunDot);
  float flare = pow(max(sunDot, 0.0), 900.0) * 0.9;
  float halo = pow(max(sunDot, 0.0), 14.0) * 0.55;
  base += uSunColor * (sunDisc * 2.4 + flare + halo) * (1.0 - uNight * 0.75);

  // The moon: smaller, cooler, with a mottled face.
  vec3 moonDir = -uSunDir;
  float moonDot = dot(dir, moonDir);
  float moonDisc = smoothstep(0.9990, 0.99955, moonDot);
  vec3 moonTint = vec3(0.84, 0.88, 1.0);
  float mottle = 0.82 + 0.18 * sin(dir.x * 260.0 + uTime * 0.2) * sin(dir.y * 210.0);
  base = mix(base, moonTint * mottle, moonDisc * 0.95);
  base += vec3(0.22, 0.26, 0.4) * pow(max(moonDot, 0.0), 60.0) * 0.35;

  // Stars: one point per spherical cell, brighter near the zenith, only at night.
  vec3 cell = floor(dir * 210.0);
  float star = hash(cell);
  float sparkle = step(0.9975, star);
  float twinkle = 0.65 + 0.35 * sin(uTime * 2.1 + star * 90.0);
  float starMask = smoothstep(0.0, 0.35, dir.y) * (1.0 - smoothstep(0.0, 0.4, sunDot));
  base += vec3(0.85, 0.9, 1.0) * sparkle * twinkle * uNight * starMask * 1.5;

  // Two soft cloud decks: a high sheet above the archipelago and a low one under it, so the
  // sky has depth whether the player looks up or falls up beneath an island.
  float highDeck = cloudDeck(dir, 124.0, 0.05, 0.56);
  float lowDeck = cloudDeck(dir, 21.0, 0.06, 0.58);
  float deck = max(highDeck, lowDeck);
  float sunWash = pow(max(sunDot, 0.0), 6.0) * 0.5;
  vec3 cloudTint = uCloudColor * (0.92 + sunWash) + uSunColor * sunWash * 0.16;
  cloudTint = mix(cloudTint, uHorizon * 0.78, (1.0 - uNight) * 0.25);
  base = mix(base, cloudTint, deck * (0.55 + 0.35 * (1.0 - uNight)));

  // A warm band along the horizon at dawn and dusk.
  float band = smoothstep(0.35, 0.0, abs(dir.y)) * pow(max(sunDot, 0.0), 3.0);
  base += uSunColor * band * 0.35;

  outColor = vec4(base, 1.0);
}`;

export const LINE_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
uniform mat4 uViewProj;
void main() {
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

export const LINE_FS = `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 outColor;
void main() {
  outColor = uColor;
}`;
