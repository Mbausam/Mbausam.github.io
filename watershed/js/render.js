/* render.js — draws the valley.
 *
 * Each frame: (1) the scene as the sun sees it, depths only, to know what is in shadow;
 * (2) the scene itself into an off-screen picture: sky, land, walls of the block, trees,
 * animals, then the river over the top of its bed; (3) that picture through a "lens" that
 * blurs the near and far edges, which is what makes it read as a small model on a table.
 *
 * The river is never rebuilt as geometry. Every corner of the land knows how far along the
 * river it is and how far from the centre line; the graphics card cuts the channel from a
 * 128-entry table of width, depth, level and mud, so the banks can move every frame for free.
 */
(function () {
  'use strict';
  const WS = window.WS;
  const { clamp, lerp, smooth, WX, WZ, RIV, BOTTOM } = WS;

  const HEAD = '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\nprecision highp sampler2DShadow;\n';
  const RIVER = `
uniform sampler2D u_riv;
uniform float u_rivL;
vec4 rivAt(float s) {
  float u = clamp(s / u_rivL * ${RIV}.0 - 0.5, 0.0, ${RIV - 1}.0);
  float j = min(floor(u), ${RIV - 2}.0);
  return mix(texelFetch(u_riv, ivec2(int(j), 0), 0), texelFetch(u_riv, ivec2(int(j) + 1, 0), 0), u - j);
}
float carve(float h, float s, float d) {
  vec4 r = rivAt(s);
  float t = abs(d), bank = 1.4 + 0.45 * r.x;
  if (t >= r.x + bank) return h;
  if (t < r.x) { float q = t / r.x; return r.z - r.y * (1.0 - q * q); }
  float k = (t - r.x) / bank;
  k = k * k * (3.0 - 2.0 * k);
  return r.z + (h - r.z) * k;
}`;
  const NOISE = `
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}`;
  const LIGHT = `
uniform vec3 u_sunDir, u_sunCol, u_skyCol, u_groundCol, u_fogCol, u_eye;
uniform sampler2DShadow u_shadow;
uniform mat4 u_shadowMat;
uniform vec3 u_fog;
uniform float u_time, u_cloud;
float cloudShade(vec3 wp) {
  float n = noise(wp.xz * 0.021 + vec2(u_time * 0.034, u_time * 0.012)) * 0.7 + noise(wp.xz * 0.063 - vec2(u_time * 0.02, 0.0)) * 0.3;
  return 1.0 - u_cloud * smoothstep(0.5, 0.74, n);
}
float shadowAt(vec3 wp, float ndl) {
  vec4 sc = u_shadowMat * vec4(wp, 1.0);
  vec3 p = sc.xyz;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
  p.z -= 0.0010 + 0.0035 * (1.0 - ndl);
  const float t = 1.0 / 2048.0;
  return 0.25 * (texture(u_shadow, vec3(p.xy + vec2(-0.6, -0.3) * t, p.z)) + texture(u_shadow, vec3(p.xy + vec2(0.3, -0.6) * t, p.z))
    + texture(u_shadow, vec3(p.xy + vec2(0.6, 0.3) * t, p.z)) + texture(u_shadow, vec3(p.xy + vec2(-0.3, 0.6) * t, p.z)));
}
vec3 fogged(vec3 c, vec3 wp) {
  float f = clamp((length(u_eye - wp) - u_fog.x) * u_fog.y, 0.0, 1.0);
  return mix(c, u_fogCol, f * f * u_fog.z);
}
// flat shading: the facet's direction comes from the surface itself
vec3 shade(vec3 albedo, vec3 wp) {
  vec3 n = normalize(cross(dFdx(wp), dFdy(wp)));
  if (dot(n, u_eye - wp) < 0.0) n = -n;
  float ndl = max(dot(n, u_sunDir), 0.0);
  float sh = ndl > 0.0 ? shadowAt(wp, ndl) : 0.0;
  vec3 amb = mix(u_groundCol, u_skyCol, n.y * 0.5 + 0.5);
  return fogged(albedo * (amb + u_sunCol * ndl * sh * cloudShade(wp)), wp);
}`;
  const LIT_FS = HEAD + NOISE + LIGHT + `
in vec3 v_wp; in vec3 v_col; out vec4 frag;
void main() { frag = vec4(shade(v_col, v_wp), 1.0); }`;
  const DEPTH_FS = HEAD + 'void main() {}';

  const TERRAIN_VS = HEAD + RIVER + `
layout(location=0) in vec3 a_pos;
layout(location=1) in vec2 a_riv;
layout(location=2) in vec4 a_cen;
layout(location=3) in vec4 a_mat;
uniform mat4 u_vp;
uniform sampler2D u_veg;
uniform float u_dry;
out vec3 v_wp; out vec3 v_col;
void main() {
  vec3 wp = a_pos;
  if (abs(a_riv.y) < 13.5) wp.y = carve(a_pos.y, a_riv.x, a_riv.y);
  // one colour for the whole triangle, read at its centre
  vec4 rc = vec4(3.0, 1.5, 0.0, 0.0);
  if (abs(a_cen.w) < 13.5) rc = rivAt(a_cen.z);
  float t = abs(a_cen.w), bank = 1.4 + 0.45 * rc.x;
  vec4 veg = textureLod(u_veg, a_cen.xy / vec2(${WX}.0, ${WZ}.0), 0.0);
  float g = veg.r, w = veg.g;
  vec3 straw = vec3(0.78, 0.70, 0.42), lush = mix(vec3(0.40, 0.63, 0.22), vec3(0.62, 0.62, 0.30), u_dry), soil = vec3(0.52, 0.41, 0.28);
  vec3 grass = mix(straw, lush, smoothstep(0.10, 0.62, g));
  grass = mix(grass, lush * vec3(0.78, 0.92, 0.80), smoothstep(0.62, 1.0, g) * 0.6);
  vec3 col = mix(soil, grass, smoothstep(0.02, 0.2, g));
  col = mix(col, vec3(0.29, 0.41, 0.19), w * 0.5);
  col = mix(col, vec3(0.22, 0.33, 0.18), a_mat.g * 0.8);
  col = mix(col, vec3(0.52, 0.51, 0.49), a_mat.r);
  col = mix(col, vec3(0.94, 0.96, 0.98), a_mat.b);
  float shore = 1.0 - smoothstep(rc.x, rc.x + bank * 0.8, t);
  vec3 mud = mix(vec3(0.66, 0.60, 0.44), vec3(0.50, 0.40, 0.28), rc.w);
  col = mix(col, mud, shore * (1.0 - w * 0.55));
  if (t < rc.x) { float q = t / rc.x; col = mix(vec3(0.60, 0.56, 0.44), mix(vec3(0.30, 0.34, 0.32), vec3(0.42, 0.36, 0.26), rc.w), 1.0 - q * q); }
  v_col = col * (0.92 + 0.16 * a_mat.a);
  v_wp = wp;
  gl_Position = u_vp * vec4(wp, 1.0);
}`;

  const WALL_VS = HEAD + RIVER + `
layout(location=0) in vec3 a_pos;
layout(location=1) in vec3 a_riv;       // s, d, and which corner: 0 top of wall, 1 bottom, 2 water line
uniform mat4 u_vp;
out vec3 v_wp; out vec3 v_info;
void main() {
  float top = carve(a_pos.y, a_riv.x, a_riv.y);
  vec4 r = rivAt(a_riv.x);
  float y = a_riv.z < 0.5 ? top : a_riv.z < 1.5 ? ${BOTTOM}.0 : max(top, abs(a_riv.y) < r.x ? r.z : top);
  v_wp = vec3(a_pos.x, y, a_pos.z);
  v_info = vec3(top, a_pos.x + a_pos.z, r.w);
  gl_Position = u_vp * vec4(v_wp, 1.0);
}`;
  const WALL_FS = HEAD + NOISE + LIGHT + `
in vec3 v_wp; in vec3 v_info; out vec4 frag;
uniform float u_cap;
void main() {
  if (u_cap > 0.5) {                      // the cut end of the river: a slab of water seen from the side
    vec3 c = mix(vec3(0.10, 0.40, 0.50), vec3(0.48, 0.40, 0.26), v_info.z);
    c *= u_skyCol * 1.3 + u_sunCol * 0.45;
    frag = vec4(fogged(c, v_wp), 0.86);
    return;
  }
  float y = v_wp.y, n = noise(vec2(v_info.y * 0.13, y * 0.7));
  float band = fract((y + n * 1.8) * 0.19);
  vec3 col = mix(vec3(0.44, 0.33, 0.23), vec3(0.55, 0.43, 0.30), smoothstep(0.30, 0.36, band));
  col = mix(col, vec3(0.36, 0.28, 0.21), smoothstep(0.70, 0.76, band));
  col = mix(col, vec3(0.45, 0.44, 0.43), (1.0 - smoothstep(-11.0, -5.0, y + n * 2.0)) * 0.7);
  col = mix(col, vec3(0.22, 0.17, 0.12), 1.0 - smoothstep(0.3, 0.9, v_info.x - y));
  col *= 0.9 + 0.2 * noise(vec2(v_info.y * 0.9, y * 1.7));
  col = shade(col, v_wp);
  frag = vec4(mix(col, u_fogCol, 1.0 - smoothstep(${BOTTOM}.0, -6.5, y)), 1.0);
}`;

  const WATER_VS = HEAD + RIVER + `
layout(location=0) in vec3 a_pos;
layout(location=1) in vec2 a_riv;
uniform mat4 u_vp;
out vec3 v_wp; out vec2 v_riv; out vec4 v_r; out float v_fall;
void main() {
  vec4 r = rivAt(a_riv.x);
  v_wp = vec3(a_pos.x, r.z, a_pos.z);
  v_riv = a_riv; v_r = r;
  v_fall = (rivAt(a_riv.x - 1.5).z - rivAt(a_riv.x + 1.5).z) / 3.0;
  gl_Position = u_vp * vec4(v_wp, 1.0);
}`;
  const WATER_FS = HEAD + NOISE + LIGHT + `
in vec3 v_wp; in vec2 v_riv; in vec4 v_r; in float v_fall; out vec4 frag;
uniform vec3 u_skyRefl;
void main() {
  float hw = v_r.x, dep = v_r.y, mud = v_r.w;
  float t = abs(v_riv.y) / hw;
  if (t > 1.03) discard;
  float depth = dep * max(0.0, 1.0 - t * t);
  float rapid = smoothstep(0.06, 0.28, v_fall);
  // the current: fastest in the middle, and faster where the river drops
  float sp = (1.0 - 0.75 * t * t) * (1.0 + 2.5 * rapid);
  float s = v_riv.x, u = v_riv.y;
  float n1 = noise(vec2(s * 0.42 - u_time * sp * 1.1, u * 1.5));
  float n2 = noise(vec2(s * 1.1 - u_time * sp * 2.1, u * 3.3 + 7.0));
  float n3 = noise(vec2(s * 2.6 - u_time * sp * 3.4, u * 7.0 + 3.0));
  vec3 clear = mix(vec3(0.33, 0.70, 0.68), vec3(0.06, 0.33, 0.47), smoothstep(0.0, 1.5, depth));
  vec3 brown = mix(vec3(0.66, 0.56, 0.36), vec3(0.50, 0.40, 0.25), smoothstep(0.0, 0.9, depth));
  vec3 col = mix(clear, brown, mud);
  float alpha = mix(mix(0.30, 0.90, smoothstep(0.0, 1.1, depth)), 0.96, mud);
  vec3 n = normalize(vec3((n1 - 0.5) * 0.55 + (n3 - 0.5) * 0.25, 1.0, (n2 - 0.5) * 0.55));
  vec3 v = normalize(u_eye - v_wp);
  float sh = shadowAt(v_wp, 1.0) * cloudShade(v_wp);
  float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  vec3 lit = col * (u_skyCol * 1.25 + u_sunCol * (0.25 + 0.6 * sh) * max(u_sunDir.y, 0.1));
  lit = mix(lit, u_skyRefl, fres * 0.6 * (1.0 - 0.5 * mud));
  lit += u_sunCol * pow(max(dot(reflect(-u_sunDir, n), v), 0.0), 70.0) * sh * 1.4;
  lit += u_sunCol * smoothstep(0.66, 0.92, n1 * 0.55 + n2 * 0.45) * 0.09 * (0.5 + 0.5 * sh);
  float foam = smoothstep(0.84, 1.0, t) * (0.35 + 0.65 * n2) * (1.0 - 0.6 * mud);
  foam = max(foam, rapid * smoothstep(0.35, 0.8, n2 * 0.6 + n3 * 0.5));
  lit = mix(lit, (u_skyCol + u_sunCol * (0.3 + 0.7 * sh)) * 0.95, foam);
  frag = vec4(fogged(lit, v_wp), max(alpha, foam));
}`;

  const FALL_VS = HEAD + RIVER + `
layout(location=0) in vec3 a_pos;      // x, row (0 lip .. 1 far below), z
layout(location=1) in vec2 a_riv;
uniform mat4 u_vp;
out vec3 v_wp; out vec3 v_uv;
void main() {
  vec4 r = rivAt(a_riv.x);
  float row = a_pos.y;
  v_wp = vec3(a_pos.x, r.z - row * row * 44.0 - 0.02, a_pos.z + 0.1 + 1.5 * sqrt(row));
  v_uv = vec3(a_pos.x, row, r.w);
  // only the stretch of the edge that the river crosses
  gl_Position = u_vp * vec4(v_wp, 1.0);
  v_wp.x = 1.0 - smoothstep(r.x - 0.7, r.x, abs(a_riv.y));
}`;
  const FALL_FS = HEAD + NOISE + `
in vec3 v_wp; in vec3 v_uv; out vec4 frag;
uniform float u_time;
uniform vec3 u_sunCol, u_skyCol;
void main() {
  float inside = v_wp.x;
  if (inside < 0.02) discard;
  float y = v_uv.y;
  float st = noise(vec2(v_uv.x * 2.6, y * 16.0 - u_time * 4.5)) * 0.6 + noise(vec2(v_uv.x * 8.0, y * 34.0 - u_time * 8.0)) * 0.4;
  vec3 water = mix(vec3(0.50, 0.78, 0.84), vec3(0.72, 0.63, 0.44), v_uv.z);
  vec3 col = mix(water, vec3(1.0), smoothstep(0.38, 0.8, st + y * 0.5));
  col *= u_skyCol * 1.1 + u_sunCol * 0.6;
  frag = vec4(col, inside * (0.93 - 0.93 * smoothstep(0.2, 0.98, y)));
}`;

  const PLANT_VS = HEAD + `
layout(location=0) in vec3 a_pos;
layout(location=1) in vec4 a_col;
layout(location=3) in vec4 i_pos;       // x, y, z, size
layout(location=4) in vec4 i_misc;      // turn, tint, how much the wind catches it, -
uniform mat4 u_vp;
uniform float u_time;
out vec3 v_wp; out vec3 v_col;
void main() {
  float c = cos(i_misc.x), s = sin(i_misc.x);
  vec3 p = a_pos * i_pos.w;
  p.xz = vec2(p.x * c + p.z * s, -p.x * s + p.z * c);
  float gust = sin(u_time * 1.25 + i_pos.x * 0.19 + i_pos.z * 0.13) * 0.6 + sin(u_time * 2.7 + i_pos.x * 0.47 - i_pos.z * 0.31) * 0.25;
  p.x += a_col.a * gust * 0.32 * i_misc.z * i_pos.w;
  p.z += a_col.a * gust * 0.14 * i_misc.z * i_pos.w;
  v_wp = i_pos.xyz + p;
  float k = i_misc.y;
  v_col = a_col.rgb * mix(vec3(0.86, 0.92, 0.88), vec3(1.12, 1.08, 0.96), k);
  gl_Position = u_vp * vec4(v_wp, 1.0);
}`;

  const ANIMAL_VS = HEAD + `
layout(location=0) in vec3 a_pos;
layout(location=1) in vec4 a_col;
layout(location=2) in vec3 a_piv;
layout(location=3) in vec4 i_pos;       // x, y, z, heading
layout(location=4) in vec4 i_pose;      // size, gait phase, stride, head down
layout(location=5) in vec4 i_more;      // lying, antlers, -, -
layout(location=6) in vec4 i_tint;
uniform mat4 u_vp;
uniform float u_dip;
out vec3 v_wp; out vec3 v_col;
void main() {
  vec3 p = a_pos;
  int part = int(a_col.a * 255.0 + 0.5);
  float ph = i_pose.y, amp = i_pose.z;
  if (part == 1) {                         // a leg swings at the hip, and folds away when lying down
    float a = amp * sin(ph + a_piv.z), c = cos(a), s = sin(a);
    vec2 d = p.yz - a_piv.xy;
    p.yz = a_piv.xy + vec2(d.x * c - d.y * s, d.x * s + d.y * c);
    p.y = mix(p.y, a_piv.x, i_more.x * 0.9);
  } else if (part == 2 || part == 6) {     // neck and head dip to graze or drink; antlers go with them
    if (part == 6) p = mix(vec3(0.0, 2.3, 1.0), p, i_more.y);
    float a = i_pose.w * u_dip, c = cos(a), s = sin(a);
    vec2 d = p.yz - a_piv.xy;
    p.yz = a_piv.xy + vec2(d.x * c - d.y * s, d.x * s + d.y * c);
  } else if (part == 4) {                  // wings
    float a = (0.12 + 0.95 * sin(ph)) * sign(p.x), c = cos(a), s = sin(a);
    p.xy = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
  } else if (part == 5) {                  // a fish is all tail
    p.x += sin(ph + p.z * 5.0) * 0.1 * (0.42 - p.z);
  }
  if (part != 1 && part != 4 && part != 5) p.y += abs(sin(ph)) * amp * 0.07;
  p *= i_pose.x;
  float c = cos(i_pos.w), s = sin(i_pos.w);
  v_wp = i_pos.xyz + vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
  v_col = a_col.rgb * i_tint.rgb;
  gl_Position = u_vp * vec4(v_wp, 1.0);
}`;

  const QUAD_VS = HEAD + `
out vec2 v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
  const SKY_FS = HEAD + NOISE + `
in vec2 v_uv; out vec4 frag;
uniform vec3 u_top, u_bot;
uniform vec3 u_misc;      // night, time, aspect
void main() {
  vec3 c = mix(u_bot, u_top, pow(smoothstep(0.0, 1.0, v_uv.y), 0.85));
  if (u_misc.x > 0.01) {
    vec2 p = v_uv * vec2(u_misc.z, 1.0) * 150.0, g = floor(p);
    float h = hash(g), spot = 1.0 - smoothstep(0.08, 0.46, length(fract(p) - 0.5 - (vec2(hash(g + 3.1), hash(g + 7.7)) - 0.5) * 0.4));
    c += step(0.982, h) * spot * (0.75 + 0.25 * sin(u_misc.y * (1.0 + h * 3.0) + h * 40.0)) * (0.5 + 30.0 * (h - 0.982)) * 1.5 * u_misc.x * vec3(0.85, 0.9, 1.0) * smoothstep(0.1, 0.6, v_uv.y);
  }
  frag = vec4(c, 1.0);
}`;
  const POST_FS = HEAD + NOISE + `
in vec2 v_uv; out vec4 frag;
uniform sampler2D u_scene;
uniform vec2 u_px;
uniform vec4 u_lens;      // focus line, sharp band, most blur (in scene pixels), grain
uniform float u_time;
uniform vec3 u_top, u_bot;
uniform vec2 u_wall;      // a strip of plain sky down the left side, for the words to sit on
const vec2 TAPS[12] = vec2[12](vec2(-0.326, -0.406), vec2(-0.840, -0.074), vec2(-0.696, 0.457), vec2(-0.203, 0.621), vec2(0.962, -0.195), vec2(0.473, -0.480),
  vec2(0.519, 0.767), vec2(0.185, -0.893), vec2(0.507, 0.064), vec2(0.896, 0.412), vec2(-0.322, -0.933), vec2(-0.792, -0.598));
void main() {
  float coc = u_lens.z * smoothstep(u_lens.y, u_lens.y + 0.36, abs(v_uv.y - u_lens.x));
  vec3 c = texture(u_scene, v_uv).rgb;
  if (coc > 0.3) {
    for (int i = 0; i < 12; i++) c += texture(u_scene, v_uv + TAPS[i] * coc * u_px).rgb;
    c /= 13.0;
  }
  if (u_wall.y > 0.0) c = mix(mix(u_bot, u_top, pow(smoothstep(0.0, 1.0, v_uv.y), 0.85)), c, smoothstep(u_wall.x, u_wall.y, v_uv.x));
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(l), c, 1.14);
  c = c * (1.0 + 0.06 * (c - 0.5));
  vec2 q = v_uv - 0.5;
  c *= 1.0 - 0.42 * dot(q, q);
  c += (hash(gl_FragCoord.xy + fract(u_time) * 91.7) - 0.5) * u_lens.w;
  frag = vec4(c, 1.0);
}`;
  const POINT_VS = HEAD + `
layout(location=0) in vec4 a_pos;       // x, y, z, size
layout(location=1) in vec4 a_col;
uniform mat4 u_vp;
uniform float u_scale;
out vec4 v_col;
void main() {
  gl_Position = u_vp * vec4(a_pos.xyz, 1.0);
  gl_PointSize = max(1.0, a_pos.w * u_scale / gl_Position.w);
  v_col = a_col;
}`;
  const POINT_FS = HEAD + `
in vec4 v_col; out vec4 frag;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = 1.0 - smoothstep(0.25, 1.0, d);
  frag = vec4(v_col.rgb * v_col.a * a, v_col.a * a);
}`;

  const SPECIES = {
    deer: { dip: 2.0, max: 200 }, wolf: { dip: 1.3, max: 24 }, fox: { dip: 1.3, max: 24 },
    rabbit: { dip: 0, max: 200 }, fish: { dip: 0, max: 160 }, bird: { dip: 0, max: 80 }, bear: { dip: 0.9, max: 2 },
  };

  WS.makeRenderer = function (G, W, sim) {
    const gl = G.gl, mat = WS.mat;
    const R = { tris: 0 };
    const riv = W.riv;

    /* ---------- programs ---------- */
    const P = {
      terrain: G.program(TERRAIN_VS, LIT_FS, 'terrain'), terrainD: G.program(TERRAIN_VS, DEPTH_FS, 'terrainD'),
      wall: G.program(WALL_VS, WALL_FS, 'wall'),
      water: G.program(WATER_VS, WATER_FS, 'water'), fall: G.program(FALL_VS, FALL_FS, 'fall'),
      plant: G.program(PLANT_VS, LIT_FS, 'plant'), plantD: G.program(PLANT_VS, DEPTH_FS, 'plantD'),
      animal: G.program(ANIMAL_VS, LIT_FS, 'animal'), animalD: G.program(ANIMAL_VS, DEPTH_FS, 'animalD'),
      sky: G.program(QUAD_VS, SKY_FS, 'sky'), post: G.program(QUAD_VS, POST_FS, 'post'), point: G.program(POINT_VS, POINT_FS, 'point'),
    };

    /* ---------- textures: 0 river table, 1 vegetation, 2 shadow, 3 scene ---------- */
    const rivData = new Float32Array(RIV * 4);
    const rivTex = G.texture(0, RIV, 1, gl.RGBA32F, gl.RGBA, gl.FLOAT, rivData, gl.NEAREST);
    const vegData = new Uint8Array(WX * WZ * 4);
    const vegTex = G.texture(1, WX, WZ, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, vegData, gl.LINEAR);
    const shadow = G.shadowTarget(2048, 2);
    const scene = G.sceneTarget(3);
    let rivVersion = -1, vegAge = 99;
    function uploadRiver() {
      if (riv.version === rivVersion) return false;
      rivVersion = riv.version;
      for (let j = 0; j < RIV; j++) { rivData[j * 4] = riv.hw[j]; rivData[j * 4 + 1] = riv.dep[j]; rivData[j * 4 + 2] = riv.wy[j]; rivData[j * 4 + 3] = riv.turb[j]; }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, rivTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, RIV, 1, gl.RGBA, gl.FLOAT, rivData);
      return true;
    }
    function uploadVeg() {
      const g = sim.grass, w = sim.willow, rp = W.ripar;
      for (let i = 0, o = 0; i < WX * WZ; i++, o += 4) {
        vegData[o] = Math.min(255, g[i] * 255);
        vegData[o + 1] = rp[i] > 0.02 ? Math.min(255, w[i] / rp[i] * 255 * Math.min(1, rp[i] * 2)) : 0;
        vegData[o + 3] = 255;
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, vegTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, WX, WZ, gl.RGBA, gl.UNSIGNED_BYTE, vegData);
    }

    /* ---------- the land ---------- */
    const VX = WX + 1, rnd = WS.rng(W.seed ^ 0x2f6b);
    let terrainVao, terrainN, wallVao, wallN, capN, waterVao, waterN, fallVao, fallN;
    (function buildLand() {
      const N = WX * WZ * 6, f = new Float32Array(N * 9), m = new Uint8Array(N * 4);
      let o = 0, q = 0;
      const corner = (ix, iz, cx, cz, cs, cd, mat) => {
        const v = iz * VX + ix;
        f[o++] = ix; f[o++] = W.h0[v]; f[o++] = iz; f[o++] = W.vs[v]; f[o++] = W.vd[v];
        f[o++] = cx; f[o++] = cz; f[o++] = cs; f[o++] = cd;
        m[q++] = mat[0]; m[q++] = mat[1]; m[q++] = mat[2]; m[q++] = mat[3];
      };
      const tri = (a, b, c, i) => {
        const va = a[1] * VX + a[0], vb = b[1] * VX + b[0], vc = c[1] * VX + c[0];
        const cx = (a[0] + b[0] + c[0]) / 3, cz = (a[1] + b[1] + c[1]) / 3;
        let cs = (W.vs[va] + W.vs[vb] + W.vs[vc]) / 3, cd = (W.vd[va] + W.vd[vb] + W.vd[vc]) / 3;
        if (Math.abs(cd) < 30) { const p = W.nearest(cx, cz); cs = p.s; cd = p.d; }
        const mat = [W.rock[i] * 255, W.forest[i] * 255, W.snow[i] * 255, rnd() * 255];
        corner(a[0], a[1], cx, cz, cs, cd, mat); corner(b[0], b[1], cx, cz, cs, cd, mat); corner(c[0], c[1], cx, cz, cs, cd, mat);
      };
      for (let iz = 0; iz < WZ; iz++) {
        for (let ix = 0; ix < WX; ix++) {
          const i = iz * WX + ix, a = [ix, iz], b = [ix + 1, iz], c = [ix, iz + 1], d = [ix + 1, iz + 1];
          if (W.diag[i] === 0) { tri(a, c, d, i); tri(a, d, b, i); } else { tri(a, c, b, i); tri(b, c, d, i); }
        }
      }
      const fb = G.buffer(f), mb = G.buffer(m);
      terrainVao = G.vao([
        { buf: fb, loc: 0, size: 3, stride: 36, offset: 0 }, { buf: fb, loc: 1, size: 2, stride: 36, offset: 12 },
        { buf: fb, loc: 2, size: 4, stride: 36, offset: 20 }, { buf: mb, loc: 3, size: 4, type: gl.UNSIGNED_BYTE, norm: true },
      ]);
      terrainN = N;

      // the four cut faces of the block, then the slabs of water where the river meets the front and back faces
      const wall = [], cap = [];
      const edge = [];
      for (let ix = 0; ix < WX; ix++) edge.push([ix, 0, ix + 1, 0]);
      for (let iz = 0; iz < WZ; iz++) edge.push([WX, iz, WX, iz + 1]);
      for (let ix = WX; ix > 0; ix--) edge.push([ix, WZ, ix - 1, WZ]);
      for (let iz = WZ; iz > 0; iz--) edge.push([0, iz, 0, iz - 1]);
      const put = (arr, ix, iz, k) => { const v = iz * VX + ix; arr.push(ix, W.h0[v], iz, W.vs[v], W.vd[v], k); };
      for (const e of edge) {
        put(wall, e[0], e[1], 0); put(wall, e[2], e[3], 0); put(wall, e[2], e[3], 1);
        put(wall, e[0], e[1], 0); put(wall, e[2], e[3], 1); put(wall, e[0], e[1], 1);
        if (e[1] === e[3]) {
          put(cap, e[0], e[1], 0); put(cap, e[2], e[3], 0); put(cap, e[2], e[3], 2);
          put(cap, e[0], e[1], 0); put(cap, e[2], e[3], 2); put(cap, e[0], e[1], 2);
        }
      }
      wallN = wall.length / 6; capN = cap.length / 6;
      const wb = G.buffer(new Float32Array(wall.concat(cap)));
      wallVao = G.vao([{ buf: wb, loc: 0, size: 3, stride: 24, offset: 0 }, { buf: wb, loc: 1, size: 3, stride: 24, offset: 12 }]);

      // the water: the cells near the river, laid flat at the river's level; the land hides the rest
      const wat = [];
      for (let iz = 0; iz < WZ; iz++) {
        for (let ix = 0; ix < WX; ix++) {
          const v = iz * VX + ix;
          const near = Math.min(Math.abs(W.vd[v]), Math.abs(W.vd[v + 1]), Math.abs(W.vd[v + VX]), Math.abs(W.vd[v + VX + 1]));
          if (near > 8.2) continue;
          const c = (x, z) => { const k = z * VX + x; wat.push(x, 0, z, W.vs[k], W.vd[k]); };
          c(ix, iz); c(ix, iz + 1); c(ix + 1, iz + 1); c(ix, iz); c(ix + 1, iz + 1); c(ix + 1, iz);
        }
      }
      waterN = wat.length / 5;
      const tb = G.buffer(new Float32Array(wat));
      waterVao = G.vao([{ buf: tb, loc: 0, size: 3, stride: 20, offset: 0 }, { buf: tb, loc: 1, size: 2, stride: 20, offset: 12 }]);

      // the fall over the front edge
      const fall = [], ROWS = 8;
      for (let ix = 0; ix < WX; ix++) {
        const va = WZ * VX + ix, vb = va + 1;
        if (Math.min(Math.abs(W.vd[va]), Math.abs(W.vd[vb])) > 8.2) continue;
        for (let r = 0; r < ROWS; r++) {
          const y0 = r / ROWS, y1 = (r + 1) / ROWS;
          const c = (x, y, v) => fall.push(x, y, WZ, W.vs[v], W.vd[v]);
          c(ix, y0, va); c(ix + 1, y0, vb); c(ix + 1, y1, vb); c(ix, y0, va); c(ix + 1, y1, vb); c(ix, y1, va);
        }
      }
      fallN = fall.length / 5;
      const lb = G.buffer(new Float32Array(fall));
      fallVao = G.vao([{ buf: lb, loc: 0, size: 3, stride: 20, offset: 0 }, { buf: lb, loc: 1, size: 2, stride: 20, offset: 12 }]);
    })();

    /* ---------- things that stand on the land ---------- */
    const models = WS.models();
    function meshBuffers(m) {
      return { pos: G.buffer(new Float32Array(m.pos)), col: G.buffer(new Uint8Array(m.col)), piv: G.buffer(new Float32Array(m.piv)),
        idx: G.buffer(new Uint16Array(m.idx), gl.STATIC_DRAW, gl.ELEMENT_ARRAY_BUFFER), n: m.idx.length };
    }
    function plantBatch(mesh, max) {
      const mb = meshBuffers(mesh), data = new Float32Array(max * 8), buf = G.buffer(data, gl.DYNAMIC_DRAW);
      const vao = G.vao([
        { buf: mb.pos, loc: 0, size: 3 }, { buf: mb.col, loc: 1, size: 4, type: gl.UNSIGNED_BYTE, norm: true },
        { buf, loc: 3, size: 4, stride: 32, offset: 0, div: 1 }, { buf, loc: 4, size: 4, stride: 32, offset: 16, div: 1 },
      ], mb.idx);
      return { vao, n: mb.n, data, buf, count: 0, max,
        put(k, x, y, z, size, rot, tint, wind) { const o = k * 8; data[o] = x; data[o + 1] = y; data[o + 2] = z; data[o + 3] = size; data[o + 4] = rot; data[o + 5] = tint; data[o + 6] = wind; },
        upload() { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, this.count * 8); } };
    }
    const plants = {};
    (function placePlants() {
      const kinds = [W.trees.filter((t) => t.kind === 0), W.trees.filter((t) => t.kind === 1)];
      const names = ['conifer', 'leafy'];
      kinds.forEach((list, k) => {
        const b = plants[names[k]] = plantBatch(models.plants[names[k]], Math.max(1, list.length));
        list.forEach((t, i) => b.put(i, t.x, W.groundY(t.x, t.z) - 0.1, t.z, t.scale, t.rot, t.tint, 1));
        b.count = list.length; b.upload();
      });
      const rk = plants.rock = plantBatch(models.plants.rock, Math.max(1, W.rocks.length));
      W.rocks.forEach((r, i) => rk.put(i, r.x, W.groundY(r.x, r.z) - 0.05, r.z, r.scale, r.rot, r.tint, 0));
      rk.count = W.rocks.length; rk.upload();
      const homes = [{ x: W.den.x, z: W.den.z, s: 1.9 }].concat(W.warrens.map((w) => ({ x: w.x, z: w.z, s: 0.7 })), W.foxDens.map((w) => ({ x: w.x, z: w.z, s: 1.0 })));
      const bw = plants.burrow = plantBatch(models.plants.burrow, homes.length);
      homes.forEach((h, i) => bw.put(i, h.x, W.groundY(h.x, h.z) - 0.05, h.z, h.s, i * 2.4, 0.5, 0));
      bw.count = homes.length; bw.upload();
      plants.willow = plantBatch(models.plants.willow, W.shrubs.length);
      plants.carcass = plantBatch(models.plants.carcass, 24);
    })();
    let shrubAge = 99;
    function updateShrubs(force) {
      const b = plants.willow, w = sim.willow, rp = W.ripar;
      W.shrubs.forEach((s, i) => {
        const want = rp[s.cell] > 0.02 ? clamp(w[s.cell] / rp[s.cell], 0, 1) : 0;
        s.grown += (want - s.grown) * (force ? 1 : 0.25);
        const drowned = W.depthAt(s.x, s.z) > 0.25;
        const size = drowned ? 0 : s.scale * (0.12 + 0.88 * s.grown) * smooth(0.02, 0.2, s.grown);
        b.put(i, s.x, W.groundY(s.x, s.z) - 0.08, s.z, size, s.rot, s.tint * (0.4 + 0.6 * s.grown), 1);
      });
      b.count = W.shrubs.length; b.upload();
    }

    function animalBatch(name) {
      const sp = SPECIES[name], mb = meshBuffers(models.animals[name]), data = new Float32Array(sp.max * 16), buf = G.buffer(data, gl.DYNAMIC_DRAW);
      const vao = G.vao([
        { buf: mb.pos, loc: 0, size: 3 }, { buf: mb.col, loc: 1, size: 4, type: gl.UNSIGNED_BYTE, norm: true }, { buf: mb.piv, loc: 2, size: 3 },
        { buf, loc: 3, size: 4, stride: 64, offset: 0, div: 1 }, { buf, loc: 4, size: 4, stride: 64, offset: 16, div: 1 },
        { buf, loc: 5, size: 4, stride: 64, offset: 32, div: 1 }, { buf, loc: 6, size: 4, stride: 64, offset: 48, div: 1 },
      ], mb.idx);
      return { vao, n: mb.n, data, buf, count: 0, dip: sp.dip, max: sp.max };
    }
    const animals = {};
    for (const name in SPECIES) animals[name] = animalBatch(name);
    const TAU = Math.PI * 2;
    const turn = (a, b, t) => a + WS.wrap(b - a) * t;
    function put(b, x, y, z, hd, size, ph, amp, head, lie, antler, r, g, bl) {
      if (b.count >= b.max) return;
      const d = b.data, o = b.count++ * 16;
      d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = hd; d[o + 4] = size; d[o + 5] = ph; d[o + 6] = amp; d[o + 7] = head;
      d[o + 8] = lie; d[o + 9] = antler; d[o + 12] = r; d[o + 13] = g; d[o + 14] = bl;
    }
    // where each animal stands this frame (between the last two steps of the simulation), and its pose
    function updateAnimals(alpha) {
      for (const k in animals) animals[k].count = 0;
      const DAY = WS.DAY, Pm = WS.P;
      const ground = (a, x, z, size, legs) => {
        const g = W.groundY(x, z);
        if (a.wet > 0.05) { const r = W.rivAt(W.cs[W.cellAt(x, z)]); return Math.max(g, r.wy - legs * size * 0.95) - a.lie * legs * size * 0.8; }
        return g - a.lie * legs * size * 0.8;
      };
      for (const d of sim.deer) {
        const x = lerp(d.px, d.x, alpha), z = lerp(d.pz, d.z, alpha), grown = clamp(d.age / Pm.deerAdult, 0, 1);
        const size = lerp(0.5, 1, grown) * (d.female ? 0.94 : 1.04), thin = 0.86 + 0.14 * clamp(d.e * 1.6, 0, 1);
        const tone = grown < 1 ? 1.12 : d.age > 0.85 * d.life ? 0.86 : 1;
        put(animals.deer, x, ground(d, x, z, size, 1.0), z, turn(d.phd, d.hd, alpha), size, d.ph, clamp(d.v * 0.1, 0, 0.75), d.head, d.lie,
          !d.female && grown >= 1 ? 1 : 0, tone * thin, tone * thin, tone);
      }
      for (const w of sim.wolves) {
        const x = lerp(w.px, w.x, alpha), z = lerp(w.pz, w.z, alpha), size = lerp(0.5, 1.12, clamp(w.age / Pm.wolfAdult, 0, 1));
        put(animals.wolf, x, ground(w, x, z, size, 0.62), z, turn(w.phd, w.hd, alpha), size, w.ph, clamp(w.v * 0.1, 0, 0.8), w.head, w.lie, 0, 1, 1, 1);
      }
      for (const f of sim.foxes) {
        const x = lerp(f.px, f.x, alpha), z = lerp(f.pz, f.z, alpha), size = lerp(0.42, 0.7, clamp(f.age / Pm.foxAdult, 0, 1));
        put(animals.fox, x, ground(f, x, z, size, 0.62), z, turn(f.phd, f.hd, alpha), size, f.ph, clamp(f.v * 0.11, 0, 0.8), f.head, f.lie, 0, 1, 1, 1);
      }
      if (sim.bear) {
        const b = sim.bear, x = lerp(b.px, b.x, alpha), z = lerp(b.pz, b.z, alpha);
        put(animals.bear, x, ground(b, x, z, 1.25, 0.72), z, turn(b.phd, b.hd, alpha), 1.25, b.ph, clamp(b.v * 0.14, 0, 0.6), b.head, b.lie, 0, 1, 1, 1);
      }
      for (const r of sim.rabbits) {
        if (r.hidden) continue;
        const x = lerp(r.px, r.x, alpha), z = lerp(r.pz, r.z, alpha), size = lerp(0.9, 1.5, clamp(r.age / Pm.rabAdult, 0, 1));
        const hop = r.v > 0.2 ? Math.abs(Math.sin(r.ph * 0.5)) * 0.28 : 0;
        put(animals.rabbit, x, W.groundY(x, z) + hop, z, turn(r.phd, r.hd, alpha), size, 0, 0, 0, 0, 0, 1, 1, 1);
      }
      for (const f of sim.fish) {
        const x = lerp(f.px, f.x, alpha), z = lerp(f.pz, f.z, alpha), r = W.rivAt(f.s);
        const leap = f.jump > 0 ? Math.sin(f.jump * Math.PI) * 1.1 : 0;
        put(animals.fish, x, r.wy - Math.min(0.5, f.depth * 0.55) + leap, z, turn(f.phd, f.hd, alpha), f.size * 1.25, f.ph, 0, 0, 0, 0, 1, 1, 1);
      }
      for (const b of sim.birds) {
        put(animals.bird, lerp(b.px, b.x, alpha), lerp(b.py, b.y, alpha), lerp(b.pz, b.z, alpha), turn(b.phd, b.hd, alpha), 1.25, b.ph, 0, 0, 0, 0, 1, 1, 1);
      }
      for (const k in animals) {
        const b = animals[k];
        if (!b.count) continue;
        gl.bindBuffer(gl.ARRAY_BUFFER, b.buf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, b.data, 0, b.count * 16);
      }
      const cb = plants.carcass;
      cb.count = Math.min(cb.max, sim.carcasses.length);
      for (let i = 0; i < cb.count; i++) {
        const c = sim.carcasses[i], age = (sim.t - c.t) / (0.7 * DAY);
        cb.put(i, c.x, W.groundY(c.x, c.z) - 0.05 - age * 0.25, c.z, c.size * (1 - 0.3 * age), c.hd, 0.5, 0);
      }
      if (cb.count) cb.upload();
    }

    /* ---------- small lights and specks ---------- */
    const MAXP = 700, pdata = new Float32Array(MAXP * 4), pcol = new Uint8Array(MAXP * 4);
    const pbuf = G.buffer(pdata, gl.DYNAMIC_DRAW), pcbuf = G.buffer(pcol, gl.DYNAMIC_DRAW);
    const pvao = G.vao([{ buf: pbuf, loc: 0, size: 4 }, { buf: pcbuf, loc: 1, size: 4, type: gl.UNSIGNED_BYTE, norm: true }]);
    const flies = [];
    for (let i = 0; i < 260; i++) {
      const sh = W.shrubs[rnd.int(W.shrubs.length)];
      flies.push({ shrub: sh, a: rnd() * TAU, r: 0.5 + rnd() * 3.5, h: 0.5 + rnd() * 2.2, sp: 0.3 + rnd() * 0.7, ph: rnd() * TAU });
    }
    let pcount = 0;
    function updatePoints(time, env) {
      pcount = 0;
      const add = (x, y, z, size, r, g, b, a) => {
        if (pcount >= MAXP) return;
        const o = pcount * 4;
        pdata[o] = x; pdata[o + 1] = y; pdata[o + 2] = z; pdata[o + 3] = size;
        pcol[o] = r; pcol[o + 1] = g; pcol[o + 2] = b; pcol[o + 3] = a;
        pcount++;
      };
      // fireflies over the willows after dark: as many as the banks are green
      if (env.night > 0.05) {
        for (const f of flies) {
          const s = f.shrub;
          if (s.grown < 0.35) continue;
          const blink = Math.max(0, Math.sin(time * f.sp * 2.2 + f.ph));
          if (blink < 0.25) continue;
          const a = f.a + time * 0.2 * f.sp;
          add(s.x + Math.cos(a) * f.r, W.groundY(s.x, s.z) + f.h + Math.sin(time * f.sp + f.ph) * 0.4, s.z + Math.sin(a * 1.3) * f.r, 0.5, 210, 255, 120, Math.round(255 * blink * env.night));
        }
      }
      // spray where the river leaves the block
      const m = W.pointAt(W.sMax + 1.5, {}), r = W.rivAt(W.sMax);
      for (let i = 0; i < 46; i++) {
        const t = (time * 0.33 + i * 0.137) % 1, u = (i * 0.618) % 1;
        add(m.x + (u - 0.5) * r.hw * 2.2 + Math.sin(i * 12.9) * t * 2, r.wy - 3 - t * 26, WZ + 1.2 + t * 2.5 + Math.sin(i * 7.1) * 0.8, 2.5 + 5 * t,
          255, 255, 255, Math.round(60 * (1 - t) * (0.4 + 0.6 * env.day)));
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, pbuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, pdata, 0, pcount * 4);
      gl.bindBuffer(gl.ARRAY_BUFFER, pcbuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, pcol, 0, pcount * 4);
    }

    /* ---------- light through the day ---------- */
    const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
    const mul3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
    R.environment = function (dayf, hurry) {
      const DL = WS.DAYLIGHT;
      const a = dayf < DL ? dayf / DL : (dayf - DL) / (1 - DL);
      let hgt = dayf < DL ? Math.sin(Math.PI * a) : -Math.sin(Math.PI * a);
      const up = smooth(0.04, 0.5, hgt);
      let day = smooth(-0.1, 0.2, hgt);
      day = Math.max(day, 0.6 * hurry);                       // when time is hurried along, nights only dim
      const env = { day, night: 1 - day, hgt };
      const sun = [Math.cos(Math.PI * a) * 0.95, 0.14 + 0.8 * Math.max(0, hgt), 0.5];
      const moon = [-0.45, 0.72, 0.55];
      const key = hgt > 0 ? sun : moon, l = Math.hypot(key[0], key[1], key[2]);
      env.sunDir = [key[0] / l, key[1] / l, key[2] / l];
      env.sunCol = hgt > 0
        ? mul3(mix3([1.0, 0.52, 0.24], [1.0, 0.95, 0.85], up), 1.12 * smooth(0, 0.1, hgt))
        : mul3([0.38, 0.48, 0.74], (0.45 + 0.5 * hurry) * smooth(0, 0.3, -hgt));
      const dusk = [0.50, 0.40, 0.50], noon = [0.50, 0.62, 0.80], dark = [0.09, 0.12, 0.23];
      env.skyCol = mix3(mul3(dark, 0.62), mul3(mix3(dusk, noon, up), 0.6), day);
      env.groundCol = mix3([0.03, 0.04, 0.07], mul3([0.36, 0.31, 0.24], 0.5), day);
      env.top = mix3([0.025, 0.04, 0.10], mix3([0.36, 0.42, 0.66], [0.56, 0.74, 0.90], up), day);
      env.bot = mix3([0.07, 0.10, 0.20], mix3([0.99, 0.70, 0.50], [0.93, 0.95, 0.93], up), day);
      env.fogCol = mix3(env.bot, env.top, 0.35);
      env.skyRefl = mix3(env.top, env.bot, 0.4);
      return env;
    };

    /* ---------- one frame ---------- */
    const lightView = mat.create(), lightProj = mat.create(), lightVP = mat.create(), shadowMat = mat.create(), tmp4 = [0, 0, 0, 0];
    const BIAS = new Float32Array([0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0.5, 0.5, 0.5, 1]);
    function fitLight(dir) {
      const cx = WX / 2, cy = 8, cz = WZ / 2, D = 260;
      const up = Math.abs(dir[1]) > 0.98 ? [0, 0, 1] : [0, 1, 0];
      mat.lookAt(lightView, cx + dir[0] * D, cy + dir[1] * D, cz + dir[2] * D, cx, cy, cz, up[0], up[1], up[2]);
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (let k = 0; k < 8; k++) {
        mat.apply(lightView, k & 1 ? WX : 0, k & 2 ? 46 : -1, k & 4 ? WZ : 0, tmp4);
        x0 = Math.min(x0, tmp4[0]); x1 = Math.max(x1, tmp4[0]); y0 = Math.min(y0, tmp4[1]); y1 = Math.max(y1, tmp4[1]);
        z0 = Math.min(z0, tmp4[2]); z1 = Math.max(z1, tmp4[2]);
      }
      mat.ortho(lightProj, x0, x1, y0, y1, -z1 - 2, -z0 + 2);
      mat.mul(lightVP, lightProj, lightView);
      mat.mul(shadowMat, BIAS, lightVP);
    }
    function common(p, cam, env) {
      p.use().m4('u_vp', cam.vp).i('u_riv', 0).f('u_rivL', W.river.L).i('u_veg', 1).i('u_shadow', 2).m4('u_shadowMat', shadowMat)
        .v3('u_sunDir', env.sunDir).v3('u_sunCol', env.sunCol).v3('u_skyCol', env.skyCol).v3('u_groundCol', env.groundCol)
        .v3('u_fogCol', env.fogCol).v3('u_eye', cam.eye).v3('u_fog', [cam.dist * 0.75, 1 / (cam.dist * 1.1), 0.5])
        .f('u_time', R.time).f('u_cloud', 0.5 * env.day);
      return p;
    }
    function drawPlants(prog, time) {
      prog.f('u_time', time);
      for (const k in plants) {
        const b = plants[k];
        if (!b.count) continue;
        gl.bindVertexArray(b.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, b.n, gl.UNSIGNED_SHORT, 0, b.count);
        R.tris += b.n / 3 * b.count;
      }
    }
    function drawAnimals(prog, skipFish, onlyFish) {
      for (const k in animals) {
        const b = animals[k];
        if (!b.count || (skipFish && k === 'fish') || (onlyFish && k !== 'fish')) continue;
        prog.f('u_dip', b.dip);
        gl.bindVertexArray(b.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, b.n, gl.UNSIGNED_SHORT, 0, b.count);
        R.tris += b.n / 3 * b.count;
      }
    }

    R.size = function (w, h, samples) { scene.size(w, h, samples); };
    R.scene = scene;
    R.draw = function (cam, env, alpha, time, lens) {
      R.tris = 0; R.time = time;
      if (uploadRiver()) shrubAge = 99;
      if (++vegAge > 8) { vegAge = 0; uploadVeg(); }
      if (++shrubAge > 40) { shrubAge = 0; updateShrubs(false); }
      updateAnimals(alpha);
      updatePoints(time, env);

      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.disable(gl.BLEND);

      /* 1: what the sun can see */
      R.count = (R.count | 0) + 1;
      if (!R.skipShadow && (R.count & 1)) {
      fitLight(env.sunDir);
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.fbo);
      gl.viewport(0, 0, shadow.size, shadow.size);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(2.5, 6);
      const lc = { vp: lightVP, eye: cam.eye, dist: cam.dist };
      common(P.terrainD, lc, env);
      gl.bindVertexArray(terrainVao);
      gl.drawArrays(gl.TRIANGLES, 0, terrainN);
      common(P.plantD, lc, env);
      drawPlants(P.plantD, time);
      common(P.animalD, lc, env);
      drawAnimals(P.animalD, true);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      }

      /* 2: the scene */
      scene.begin();
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST);
      P.sky.use().v3('u_top', env.top).v3('u_bot', env.bot).v3('u_misc', [env.night, time, scene.w / scene.h]);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.DEPTH_TEST);

      common(P.terrain, cam, env).f('u_dry', sim.t < sim.droughtUntil ? 1 : 0);
      gl.bindVertexArray(terrainVao);
      gl.drawArrays(gl.TRIANGLES, 0, terrainN);
      R.tris += terrainN / 3;
      common(P.wall, cam, env).f('u_cap', 0);
      gl.bindVertexArray(wallVao);
      gl.drawArrays(gl.TRIANGLES, 0, wallN);
      common(P.plant, cam, env);
      drawPlants(P.plant, time);
      common(P.animal, cam, env);
      drawAnimals(P.animal, false);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      common(P.water, cam, env).v3('u_skyRefl', env.skyRefl);
      gl.bindVertexArray(waterVao);
      gl.drawArrays(gl.TRIANGLES, 0, waterN);
      common(P.wall, cam, env).f('u_cap', 1);
      gl.bindVertexArray(wallVao);
      gl.drawArrays(gl.TRIANGLES, wallN, capN);
      common(P.fall, cam, env).f('u_time', time);
      gl.bindVertexArray(fallVao);
      gl.drawArrays(gl.TRIANGLES, 0, fallN);
      if (pcount) {
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        P.point.use().m4('u_vp', cam.vp).f('u_scale', scene.h * 1.6);
        gl.bindVertexArray(pvao);
        gl.drawArrays(gl.POINTS, 0, pcount);
      }
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      scene.end();

      /* 3: through the lens, onto the screen */
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.disable(gl.DEPTH_TEST);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, scene.tex);
      P.post.use().i('u_scene', 3).v3('u_top', env.top).v3('u_bot', env.bot).v2('u_wall', lens.wall0 || 0, lens.wall1 || 0).v2('u_px', 1 / scene.w, 1 / scene.h).v4('u_lens', lens.focus, lens.band, lens.blur * scene.h / 1080, lens.grain).f('u_time', time);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    uploadRiver(); uploadVeg(); updateShrubs(true);
    return R;
  };
})();
