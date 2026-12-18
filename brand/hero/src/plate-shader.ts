import type { ShaderSource } from './gpu/shader.ts';

/**
 * Flamme LivingPlate shader: 4-step depth parallax with clean-plate disocclusion,
 * rotating solar corona flare, eclipse diamond-ring shimmer, dichroic crystal wave,
 * orbital floor conduit pulse, depth-normal titanium speculars, and rising solar motes.
 */
export const plateShader: ShaderSource = {
  uniforms: {
    uResolution: 'vec2',
    uSpan: 'vec2',
    uCenter: 'vec2',
    uCamera: 'vec2',
    uLight: 'vec2',
    uTime: 'float',
    uReveal: 'float',
    uFocus: 'float',
    uActive: 'float',
    uImageSize: 'vec2',
    uArtPad: 'float',
    uPlateRect: 'vec2',
  },
  textures: [
    { name: 'uPlate', mipmaps: true },
    { name: 'uClean', mipmaps: false },
    { name: 'uData', mipmaps: false },
  ],
  body: `const float ASPECT = 2400.0 / 1028.0;
const vec2 SUN = vec2(0.500, 0.445);
const vec2 SUN_REFLECT = vec2(0.500, 0.880);
const vec2 ECLIPSE = vec2(0.276, 0.312);
const vec2 OCULUS = vec2(0.500, 0.080);

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float box(vec2 uv, vec4 rect, float feather) {
  vec2 lo = smoothstep(rect.xy - feather, rect.xy + feather, uv);
  vec2 hi = 1.0 - smoothstep(rect.zw - feather, rect.zw + feather, uv);
  return lo.x * lo.y * hi.x * hi.y;
}

float disc(vec2 uv, vec2 center, float radius, float feather) {
  vec2 d = (uv - center) * vec2(ASPECT, 1.0);
  return 1.0 - smoothstep(radius - feather, radius + feather, length(d));
}

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

float solarGoldOf(vec3 c) {
  float warm = (c.r - c.b) * smoothstep(-0.02, 0.22, c.g - c.b * 0.85);
  return smoothstep(0.08, 0.34, warm) * smoothstep(0.32, 0.85, luma(c));
}

float prismOf(vec3 c) {
  float cool = c.b - c.g * 0.65;
  float magenta = min(c.r, c.b) - c.g * 0.72;
  float cyan = min(c.g, c.b) - c.r * 0.55;
  return smoothstep(0.03, 0.20, max(max(cool, magenta), cyan)) * smoothstep(0.26, 0.80, luma(c));
}

float titaniumOf(vec3 c) {
  float hi = max(c.r, max(c.g, c.b));
  float lo = min(c.r, min(c.g, c.b));
  float sat = hi - lo;
  return smoothstep(0.06, 0.26, luma(c)) * (1.0 - smoothstep(0.18, 0.42, sat));
}

vec2 toArt(vec2 uv) {
  return vec2((uv.x * uImageSize.x - uArtPad) / 2400.0, uv.y);
}

vec2 toImage(vec2 screen) {
  vec2 uv = vec2(screen.x, 1.0 - screen.y);
  return (uv - 0.5) * uSpan + uCenter;
}

vec2 plateUv(vec2 uv) {
  return vec2((uv.x - uPlateRect.x) / uPlateRect.y, uv.y);
}

vec4 data(vec2 uv) {
  return texture(uData, uv);
}

vec2 parallax(vec2 uv, vec2 shift) {
  vec2 p = uv;
  for (int iteration = 0; iteration < 4; iteration++) {
    float depth = data(p).r;
    p = uv - shift * (depth - uFocus);
  }
  return p;
}

void main() {
  vec2 screen = vUv;
  vec2 base = toImage(screen);
  float t = uTime;

  vec2 edge = min(base, 1.0 - base);
  vec2 shift = uCamera * vec2(0.014, 0.009) * smoothstep(0.0, 0.05, edge.x) * smoothstep(0.0, 0.05, edge.y);

  vec2 fgUv = parallax(base, shift);
  vec2 bgUv = base - shift * (data(base).r * 0.35 - uFocus * 0.35);

  float matte = data(fgUv).g;
  float cut = data(bgUv).b;

  vec3 fg = texture(uPlate, plateUv(fgUv)).rgb;
  vec3 plateBg = texture(uPlate, plateUv(bgUv)).rgb;
  vec3 cleanBg = texture(uClean, bgUv).rgb;
  vec3 bg = mix(plateBg, cleanBg, cut);

  float apart = length((fgUv - bgUv) * uImageSize);
  float layered = smoothstep(0.25, 2.5, apart);
  float front = mix(1.0, matte, layered);
  vec3 color = mix(bg, fg, front);
  vec2 uv = mix(bgUv, fgUv, front);
  vec2 art = toArt(uv);

  vec3 glowLow = textureLod(uPlate, plateUv(uv), 4.2).rgb;
  vec3 glowWide = textureLod(uPlate, plateUv(uv), 6.2).rgb;

  float pulse = 0.5 + 0.5 * sin(t * 1.45);
  float wobble = pulse - 0.5;

  float gold = solarGoldOf(color);
  float prism = prismOf(color);
  float titanium = titaniumOf(color);

  vec2 sunVec = (art - SUN) * vec2(ASPECT, 1.0);
  float sunDist = length(sunVec);
  float sunAngle = atan2(sunVec.y, sunVec.x);
  float coronaRing = 1.0 - smoothstep(0.025, 0.105, abs(sunDist - 0.140));
  float coronaOrbit =
    pow(0.5 + 0.5 * cos(sunAngle * 2.0 - t * 0.72), 5.0) +
    pow(0.5 + 0.5 * cos(sunAngle * 3.0 + t * 0.48), 7.0) * 0.55;
  float sunDisc = disc(art, SUN, 0.21, 0.09);
  float reflectDisc = disc(art, SUN_REFLECT, 0.22, 0.10);

  vec2 ecVec = (art - ECLIPSE) * vec2(ASPECT, 1.0);
  float ecDist = length(ecVec);
  float ecAngle = atan2(ecVec.y, ecVec.x);
  float ecRing = 1.0 - smoothstep(0.008, 0.036, abs(ecDist - 0.072));
  float ecOrbit = pow(0.5 + 0.5 * cos(ecAngle - t * 0.55), 10.0);

  vec3 lit = color;
  lit += vec3(1.0, 0.84, 0.42) * coronaRing * coronaOrbit * (0.24 + 0.22 * uActive) * (0.45 + gold * 0.55);
  lit += color * sunDisc * gold * (0.16 * wobble + 0.16 * uActive);
  lit += vec3(1.0, 0.78, 0.34) * reflectDisc * gold * (0.12 * wobble + 0.10 * uActive);
  lit += vec3(1.0, 0.86, 0.48) * ecRing * (0.14 + 0.42 * ecOrbit);

  float crownZone = box(art, vec4(0.24, 0.18, 0.76, 0.68), 0.04);
  float prismWave = pow(0.5 + 0.5 * sin(art.x * 18.0 - art.y * 9.0 - t * 1.35), 7.0);
  vec3 prismTint = mix(vec3(0.68, 0.58, 1.0), vec3(0.45, 0.92, 1.0), 0.5 + 0.5 * sin(art.x * 12.0 + t * 0.8));
  lit += prismTint * crownZone * prism * (0.24 + 0.58 * prismWave);

  float floorZone = box(art, vec4(0.02, 0.67, 0.98, 0.99), 0.03);
  float radialDist = length((art - vec2(0.50, 0.69)) * vec2(ASPECT * 0.75, 1.35));
  float conduitWave = pow(0.5 + 0.5 * sin(radialDist * 22.0 - t * 1.75), 9.0);
  lit += vec3(1.0, 0.78, 0.30) * floorZone * gold * (0.16 + 0.44 * conduitWave);

  float oculusDisc = disc(art, OCULUS, 0.32, 0.16);
  float oculusBreath = 0.08 * sin(t * 0.95) + 0.04 * sin(t * 2.1 + 0.7);
  lit += glowLow * solarGoldOf(glowLow) * (sunDisc * 0.32 + crownZone * 0.16) * (0.42 + 0.35 * wobble);
  lit += glowWide * solarGoldOf(glowWide) * oculusDisc * (0.18 + oculusBreath);

  vec2 texel = 1.0 / uImageSize;
  float dx = data(uv + vec2(texel.x * 2.0, 0.0)).r - data(uv - vec2(texel.x * 2.0, 0.0)).r;
  float dy = data(uv + vec2(0.0, texel.y * 2.0)).r - data(uv - vec2(0.0, texel.y * 2.0)).r;
  vec3 normal = normalize(vec3(-dx * 52.0, dy * 52.0, 1.0));
  vec3 lightDir = normalize(vec3(uLight, 0.90));
  float spec = pow(max(dot(reflect(-lightDir, normal), vec3(0.0, 0.0, 1.0)), 0.0), 24.0);
  lit += vec3(0.98, 0.88, 0.68) * spec * titanium * (0.24 + 0.28 * uActive);
  lit += prismTint * spec * prism * (0.30 + 0.28 * uActive);

  vec3 motes = vec3(0.0);
  for (int layer = 0; layer < 3; layer++) {
    float fl = float(layer);
    float scale = 15.0 + fl * 9.0;
    vec2 p = screen * vec2(uResolution.x / uResolution.y, 1.0) * scale;
    p += uCamera * (1.8 + fl * 2.5);
    p.y += t * (0.13 + fl * 0.08);
    p.x += sin(t * 0.24 + fl * 1.6) * 0.42;
    vec2 cell = floor(p);
    vec2 local = fract(p) - 0.5;
    float seed = hash(cell + fl * 31.0);
    if (seed > 0.905) {
      vec2 offset = vec2(hash(cell + 3.1), hash(cell + 7.7)) - 0.5;
      float d = length(local - offset * 0.7);
      float size = 0.032 + 0.042 * hash(cell + 1.9);
      float twinkle = 0.5 + 0.5 * sin(t * (0.9 + seed * 2.2) + seed * 37.0);
      vec3 tint = mix(vec3(1.0, 0.86, 0.48), vec3(0.76, 0.68, 1.0), step(0.968, seed));
      motes += tint * smoothstep(size, 0.0, d) * twinkle * (0.34 - fl * 0.08);
    }
  }
  lit += motes;

  lit = mix(color, lit, smoothstep(0.0, 1.0, uReveal));
  outColor = vec4(lit, 1.0);
}
`,
};
