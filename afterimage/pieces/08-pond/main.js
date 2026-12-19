/* 08 — Pond
   A dark pond seen from above. Four things are going on:

     1. The surface is a height field obeying the wave equation  ∂²h/∂t² = c²∇²h  (two small
        textures, a few lines of shader). The pointer, the rain and the fish all push on it.
     2. Under it, koi. Each is a chain of points following its head ("follow the leader"),
        with a travelling wave down the body. They wander, avoid each other, race for food
        and bolt from a splash. Their skins are procedural: noise decides where the red goes.
     3. The surface bends what you see: every pixel looks up the scene below at an offset given
        by the local slope of the water. Where the surface curves like a lens, light gathers.
     4. Lily pads float on top and do not refract. They cast shadows on what swims beneath. */
(function () {
  'use strict';
  const { glsl, clamp, lerp, TAU } = Lab;
  const H = glsl.HEAD;

  const NFISH = 9, SEG = 13, NPAD = 8, NDROP = 8, NPELLET = 8;
  const TNOISE = `
uniform sampler2D uNoise;
float tnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return textureLod(uNoise, (i + f + 0.5) / 256.0, 0.0).r;     /* explicit LOD: safe inside loops and branches on Direct3D */
}`;

  /* ── shaders ───────────────────────────────────────────── */

  const WAVE = H + `
uniform sampler2D uState; uniform vec2 uTexel; uniform vec4 uDrop[${NDROP}]; uniform float uAspect;
in vec2 vUv; out vec4 o;
void main() {
  vec2 s = texture(uState, vUv).rg;
  float sum = texture(uState, vUv + vec2(uTexel.x, 0)).r + texture(uState, vUv - vec2(uTexel.x, 0)).r
            + texture(uState, vUv + vec2(0, uTexel.y)).r + texture(uState, vUv - vec2(0, uTexel.y)).r;
  float v = (s.g + 0.24 * (sum - 4.0 * s.r)) * 0.9935;
  float h = (s.r + v) * 0.9992;
  for (int i = 0; i < ${NDROP}; i++) {
    vec2 d = vUv - uDrop[i].xy;
    d.x *= uAspect;
    h += uDrop[i].w * exp(-dot(d, d) / (uDrop[i].z * uDrop[i].z));
  }
  o = vec4(h, v, 0.0, 1.0);
}`;

  /* the bed of the pond: silt and scattered stones. Static, painted once. */
  const BED = H + glsl.HASH + glsl.NOISE + `
uniform float uAspect;
in vec2 vUv; out vec4 o;
void main() {
  vec2 p = vec2(vUv.x * uAspect, vUv.y);
  vec3 col = mix(vec3(0.035, 0.055, 0.05), vec3(0.1, 0.125, 0.095), fbm(p * 3.2));
  col *= 0.75 + 0.5 * vnoise(p * 23.0);
  for (int layer = 0; layer < 2; layer++) {
    vec2 g = p * (layer == 0 ? 4.5 : 9.0) + float(layer) * 31.7, id = floor(g), f = g - id;
    float best = 9.0; vec2 who = id, rel = vec2(0.0);
    for (int y = -1; y <= 1; y++)
      for (int x = -1; x <= 1; x++) {
        vec2 c = id + vec2(float(x), float(y));
        vec2 r = vec2(float(x), float(y)) + 0.15 + 0.7 * hash22(c) - f;
        float d = dot(r, r);
        if (d < best) { best = d; who = c; rel = r; }
      }
    float size = 0.12 + 0.24 * hash21(who + 3.0), present = step(layer == 0 ? 0.86 : 0.8, hash21(who + 11.0));
    float d = sqrt(best) / size * (0.8 + 0.45 * vnoise(g * 2.3 + who));        /* not quite round */
    float stone = present * smoothstep(1.0, 0.7, d) * 0.75;
    vec3 sc = mix(vec3(0.08, 0.09, 0.085), vec3(0.15, 0.135, 0.105), hash21(who + 5.0)) * (0.8 + 0.4 * vnoise(g * 9.0));
    sc *= 0.55 + 0.6 * clamp(0.5 + dot(-rel / size, normalize(vec2(-0.6, 0.8))) * 0.6, 0.0, 1.0) * (1.0 - 0.5 * d * d);
    col = mix(col * (1.0 - 0.18 * present * smoothstep(1.6, 0.9, d)), sc, stone);
  }
  vec2 q = vUv - 0.5;
  col *= 1.0 - 0.9 * dot(q, q);
  o = vec4(col, 1.0);
}`;

  const UNDER = H + `
uniform sampler2D uBed, uAfloat; uniform float uAspect;
in vec2 vUv; out vec4 o;
void main() {
  vec2 at = vUv - vec2(0.012 / uAspect, -0.02), e = vec2(0.004 / uAspect, 0.004);
  float shade = 0.25 * (texture(uAfloat, at + e).a + texture(uAfloat, at - e).a
                      + texture(uAfloat, at + vec2(e.x, -e.y)).a + texture(uAfloat, at - vec2(e.x, -e.y)).a);
  o = vec4(texture(uBed, vUv).rgb * (1.0 - 0.6 * shade), 1.0);
}`;

  const FISH_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec4 aBody;          /* s along the body, side across it, seed, kind */
layout(location = 2) in float aWidth;        /* half-width here, as a fraction of body length */
uniform float uAspect;
uniform vec2 uOffset;
out vec4 vBody;
out float vWidth;
void main() {
  vBody = aBody;
  vWidth = aWidth;
  vec2 p = aPos + uOffset;
  gl_Position = vec4(p.x / uAspect * 2.0 - 1.0, p.y * 2.0 - 1.0, 0.0, 1.0);
}`;
  const FISH_FS = H + TNOISE + `
in vec4 vBody; in float vWidth;
uniform float uShadow;
out vec4 o;
void main() {
  float s = vBody.x, side = vBody.y, seed = vBody.z;
  float round = sqrt(max(1.0 - side * side, 0.0));
  vec3 col = vec3(0.0);
  float alpha;
  if (uShadow > 0.5) {
    alpha = 0.5 * round * round * (1.0 - smoothstep(0.86, 1.0, s) * 0.6);
  } else if (vBody.w > 0.5) {
    /* a pectoral fin: pale, thin, ribbed */
    col = mix(vec3(0.95, 0.9, 0.82), vec3(1.0, 0.55, 0.25), fract(seed * 3.7) * 0.6) * (0.55 + 0.25 * sin(s * 40.0));
    alpha = 0.5 * smoothstep(1.0, 0.75, abs(side)) * smoothstep(1.0, 0.6, s);
  } else {
    /* which koi is this? the seed picks a variety, noise paints it */
    float kind = fract(seed * 7.31);
    vec2 pc = vec2(s * 3.0, side * vWidth * 9.0) + seed * 23.0;
    float n1 = 0.65 * tnoise(pc * 1.15) + 0.35 * tnoise(pc * 2.9 + 4.0);
    float n2 = 0.6 * tnoise(pc * 1.7 + 19.0) + 0.4 * tnoise(pc * 4.3 + 7.0);
    vec3 white = vec3(0.93, 0.9, 0.84), red = vec3(0.92, 0.17, 0.03), gold = vec3(1.0, 0.56, 0.06), ink = vec3(0.025, 0.025, 0.035);
    if (kind < 0.36) {            /* kohaku: red on white */
      col = mix(white, red, smoothstep(0.5, 0.56, n1 + 0.1 * smoothstep(0.3, 0.0, s)));
    } else if (kind < 0.58) {     /* sanke: red and small ink marks on white */
      col = mix(white, red, smoothstep(0.52, 0.58, n1));
      col = mix(col, ink, smoothstep(0.66, 0.7, n2));
    } else if (kind < 0.76) {     /* showa: mostly ink */
      col = mix(ink, red, smoothstep(0.5, 0.56, n1));
      col = mix(col, white, smoothstep(0.62, 0.68, n2));
    } else if (kind < 0.9) {      /* ogon: one sheet of gold */
      col = gold * (0.85 + 0.3 * n1);
    } else {                      /* platinum */
      col = white * (0.92 + 0.15 * n1);
    }
    /* scales, a rounded back, a wet highlight along the spine */
    col *= 0.92 + 0.08 * sin(s * 70.0) * sin(side * 9.0 + s * 35.0);
    col *= 0.38 + 0.72 * round;
    col += 0.2 * pow(round, 8.0) * smoothstep(0.85, 0.15, s);
    /* eyes */
    vec2 e = vec2((s - 0.085) * 1.0, (abs(side) - 0.7) * vWidth);
    col = mix(col, vec3(0.01), smoothstep(0.016, 0.011, length(e)));
    /* the tail: translucent, rayed, forked */
    float tail = smoothstep(0.8, 0.9, s);
    col = mix(col, col * 0.6 + vec3(0.25, 0.18, 0.12), tail * 0.7);
    float fork = smoothstep(0.0, 0.25, abs(side) - (s - 0.9) * 5.0);
    alpha = smoothstep(1.0, 0.86, abs(side)) * mix(1.0, (0.55 + 0.2 * sin(side * 26.0)) * fork, tail);
  }
  o = vec4(col, alpha);
}`;

  const SURFACE = H + TNOISE + `
uniform sampler2D uUnder, uWater, uAfloat;
uniform vec2 uWTexel;
uniform float uTime, uAspect, uBend;
in vec2 vUv; out vec4 o;
const float TAU = 6.2831853;

void main() {
  float hc = texture(uWater, vUv).r;
  float hl = texture(uWater, vUv - vec2(uWTexel.x, 0)).r, hr = texture(uWater, vUv + vec2(uWTexel.x, 0)).r;
  float hb = texture(uWater, vUv - vec2(0, uWTexel.y)).r, ht = texture(uWater, vUv + vec2(0, uWTexel.y)).r;
  vec2 slope = vec2(hr - hl, ht - hb);
  /* a slow swell keeps the surface alive even when nothing touches it */
  vec2 w = vec2(vUv.x * uAspect, vUv.y);
  slope += 0.02 * vec2(tnoise(w * 3.0 + vec2(uTime * 0.13, 0.0)) - 0.5, tnoise(w * 3.0 + vec2(7.0, uTime * 0.11)) - 0.5);
  vec3 n = normalize(vec3(-slope * 4.5, 1.0));
  float lens = hl + hr + hb + ht - 4.0 * hc;

  /* refraction: look at the scene below, displaced by the tilt of the surface */
  vec2 ruv = vUv + n.xy * vec2(0.05 / uAspect, 0.05) * uBend;
  vec3 under = texture(uUnder, ruv).rgb;

  /* caustics: a drifting web of light, plus real focusing where the surface is concave */
  vec2 cp = vec2(ruv.x * uAspect, ruv.y) * 5.5 + n.xy * 1.5;
  float r1 = 1.0 - abs(2.0 * tnoise(cp + vec2(uTime * 0.21, uTime * 0.13)) - 1.0);
  float r2 = 1.0 - abs(2.0 * tnoise(cp * 1.31 + vec2(-uTime * 0.17, uTime * 0.19) + 9.0) - 1.0);
  float web = pow(r1 * r2, 5.0) * 3.2 + pow(min(r1, r2), 14.0) * 0.6;
  under *= 0.62 + 0.75 * web + clamp(-lens * 26.0, -0.3, 1.6);
  under *= vec3(0.72, 1.0, 0.9);

  /* the surface itself: a little sky and overhanging leaves in the reflection, sun glints on the slopes */
  float fres = 0.035 + 0.75 * pow(1.0 - n.z, 1.4);
  vec2 sp = w * 1.3 + n.xy * 2.5;
  vec3 sky = mix(vec3(0.5, 0.68, 0.8), vec3(0.02, 0.05, 0.035), smoothstep(0.42, 0.62, tnoise(sp + 3.0) * 0.7 + tnoise(sp * 2.7) * 0.3));
  float glint = pow(max(dot(n, normalize(vec3(-0.3, 0.42, 0.86))), 0.0), 240.0);
  vec3 col = under + sky * fres + vec3(1.0, 0.96, 0.88) * glint * 2.6;

  /* floating things do not refract; they ride the surface */
  vec4 fl = texture(uAfloat, vUv + n.xy * vec2(0.006 / uAspect, 0.006));
  col = col * (1.0 - fl.a) + fl.rgb;
  o = vec4(col, 1.0);
}`;

  /* lily pads (and the two that carry a flower), each on its own small quad */
  const PAD_VS = `#version 300 es
precision highp float;
uniform vec4 uPad[${NPAD}];
uniform float uAspect;
out vec2 vP;
flat out vec2 vInfo;                         /* rotation, index */
void main() {
  vec2 c = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vec4 P = uPad[gl_InstanceID];
  vP = c * 1.08;
  vInfo = vec2(P.w, float(gl_InstanceID));
  gl_Position = vec4((P.xy + vP * P.z * vec2(1.0 / uAspect, 1.0)) * 2.0 - 1.0, 0.0, 1.0);
}`;
  const PAD_FS = H + TNOISE + `
in vec2 vP; flat in vec2 vInfo;
out vec4 o;
void main() {
  float r = length(vP), index = vInfo.y;
  float a = atan(vP.y, vP.x) - vInfo.x;
  a = atan(sin(a), cos(a));
  float notch = smoothstep(0.0, 0.035, abs(a) - 0.2 * smoothstep(0.05, 1.0, r));     /* the slit every lily pad has */
  float cover = smoothstep(1.0, 0.965, r + 0.02 * sin(a * 9.0 + index)) * notch;
  float veins = pow(abs(sin(a * 8.5)), 26.0) * smoothstep(0.08, 0.5, r) + smoothstep(0.03, 0.0, abs(a) - 3.1);
  vec3 c = mix(vec3(0.07, 0.24, 0.06), vec3(0.02, 0.11, 0.045), smoothstep(0.1, 1.0, r));
  c = mix(c, vec3(0.16, 0.36, 0.1), 0.45 * veins);
  c *= 0.8 + 0.35 * tnoise(vP * 6.0 + index * 9.0);
  c *= 1.0 - 0.5 * smoothstep(0.86, 1.0, r);
  c += vec3(0.1, 0.14, 0.09) * smoothstep(0.9, 0.0, length(vP - vec2(-0.32, 0.36)));     /* sky on the waxy top */

  if (index < 1.5) {                           /* a water lily */
    vec2 d = (vP - vec2(cos(vInfo.x + 2.2), sin(vInfo.x + 2.2)) * 0.18) / 0.42;
    float lr = length(d), la = atan(d.y, d.x);
    float outer = 0.62 + 0.38 * pow(abs(cos(la * 3.5)), 0.7), inner = 0.3 + 0.3 * pow(abs(cos(la * 3.5 + 1.2)), 0.7);
    vec3 fc = mix(vec3(1.0, 0.86, 0.9), vec3(0.92, 0.34, 0.56), smoothstep(0.15, 1.0, lr / outer));
    fc = mix(fc, vec3(1.0, 0.93, 0.95), smoothstep(inner, inner - 0.05, lr) * 0.8);
    fc *= 0.86 + 0.14 * smoothstep(0.0, 0.25, abs(cos(la * 3.5)));
    fc = mix(fc, vec3(1.0, 0.75, 0.12), smoothstep(0.16, 0.1, lr));
    float fcover = smoothstep(outer, outer - 0.06, lr);
    c = mix(c, fc, fcover);
    cover = max(cover, fcover);
  }
  o = vec4(c, cover);
}`;

  const PELLET_VS = `#version 300 es
precision highp float;
uniform vec3 uPellet[${NPELLET}];
uniform float uAspect;
out vec2 vP;
flat out float vOn;
void main() {
  vec2 c = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vec3 P = uPellet[gl_InstanceID];
  vP = c;
  vOn = P.z;
  gl_Position = vec4((P.xy + c * 0.0065 * vec2(1.0 / uAspect, 1.0)) * 2.0 - 1.0, 0.0, 1.0);
}`;
  const PELLET_FS = H + `
in vec2 vP; flat in float vOn;
out vec4 o;
void main() {
  float r = length(vP);
  o = vec4(vec3(0.42, 0.25, 0.1) * (0.7 + 0.7 * smoothstep(0.6, 0.0, length(vP - vec2(-0.25, 0.3)))), smoothstep(0.9, 0.65, r) * vOn);
}`;

  /* ── koi ───────────────────────────────────────────────── */

  const fish = [], pads = [], pellets = [], drops = [];
  const padU = new Float32Array(NPAD * 4), dropU = new Float32Array(NDROP * 4), noDrops = new Float32Array(NDROP * 4), pelletU = new Float32Array(NPELLET * 3);
  const VERT = 7, MAXV = NFISH * ((SEG - 1) * 6 + 12);
  const mesh = new Float32Array(MAXV * VERT);
  let meshCount = 0, finCount = 0;

  /* half-width of the body at s (0 nose → 1 tail tip), as a fraction of length */
  function profile(s) {
    const body = s < 0.86 ? 0.14 * Math.pow(Math.sin(Math.PI * Math.pow(s / 0.86, 0.75)), 0.7) : 0;
    const tail = s > 0.8 ? 0.028 + 0.13 * Math.pow((s - 0.8) / 0.2, 1.3) : 0;
    return Math.max(body, tail);
  }

  function makeFish(ctx, i) {
    const a = ctx.aspect, L = 0.155 + 0.11 * ctx.rand() * ctx.rand() + (i === 0 ? 0.07 : 0);
    const f = {
      x: 0.15 * a + ctx.rand() * 0.7 * a, y: 0.15 + ctx.rand() * 0.7, th: ctx.rand() * TAU,
      v: 0.07, cruise: 0.055 + 0.05 * ctx.rand(), L, seed: ctx.rand(), swim: ctx.rand() * TAU,
      k1: ctx.rand() * TAU, k2: ctx.rand() * TAU, startle: 0, sx: new Float32Array(SEG), sy: new Float32Array(SEG),
    };
    for (let k = 0; k < SEG; k++) {
      f.sx[k] = f.x - Math.cos(f.th) * (k / (SEG - 1)) * L;
      f.sy[k] = f.y - Math.sin(f.th) * (k / (SEG - 1)) * L;
    }
    return f;
  }

  function splash(u, v, radius, amount) {
    if (drops.length < NDROP) drops.push([u, v, radius, amount]);
  }

  function wrapAngle(a) {
    return Math.atan2(Math.sin(a), Math.cos(a));
  }

  function swim(ctx, f, dt) {
    const a = ctx.aspect, t = ctx.t;
    let turn = 0.55 * Math.sin(t * 0.37 + f.k1) + 0.35 * Math.sin(t * 0.83 + f.k2);
    let want = f.cruise;

    /* stay in the pond */
    const m = 0.14, cx = a * 0.5, cy = 0.5;
    const out = Math.max(0, m - f.x) + Math.max(0, f.x - (a - m)) + Math.max(0, m - f.y) + Math.max(0, f.y - (1 - m));
    if (out > 0) turn += wrapAngle(Math.atan2(cy - f.y, cx - f.x) - f.th) * (1.5 + out * 30);

    /* give each other room */
    for (const g of fish) {
      if (g === f) continue;
      const dx = f.x - g.x, dy = f.y - g.y, d = Math.hypot(dx, dy);
      if (d < 0.2 && d > 1e-4) turn += wrapAngle(Math.atan2(dy, dx) - f.th) * (0.2 - d) * 10;
    }

    /* food beats everything except fear */
    let best = null, bd = 0.55;
    for (const p of pellets) {
      const d = Math.hypot(p.x - f.x, p.y - f.y);
      if (d < bd) { bd = d; best = p; }
    }
    if (best && f.startle <= 0) {
      turn = wrapAngle(Math.atan2(best.y - f.y, best.x - f.x) - f.th) * 4.5;
      want = 0.19;
      if (bd < 0.022 + f.L * 0.08) {
        best.eaten = true;
        splash(best.x / a, best.y, 0.012, -0.05);
      }
    }

    if (f.startle > 0) {
      f.startle -= dt;
      want = 0.5;
      turn = wrapAngle(f.flee - f.th) * 9;
    }

    f.th += clamp(turn, -4.5, 4.5) * dt;
    f.v += (want - f.v) * Math.min(1, dt * (want > f.v ? 5 : 0.9));
    f.x += Math.cos(f.th) * f.v * dt;
    f.y += Math.sin(f.th) * f.v * dt;
    f.swim += dt * (3.2 + (f.v / f.L) * 5.5);

    /* the body follows the head */
    f.sx[0] = f.x;
    f.sy[0] = f.y;
    const seg = f.L / (SEG - 1);
    for (let k = 1; k < SEG; k++) {
      let dx = f.sx[k] - f.sx[k - 1], dy = f.sy[k] - f.sy[k - 1];
      const d = Math.hypot(dx, dy) || 1;
      f.sx[k] = f.sx[k - 1] + (dx / d) * seg;
      f.sy[k] = f.sy[k - 1] + (dy / d) * seg;
    }
    /* a fast fish leaves a wake */
    if (f.v > 0.16 && ctx.frame % 5 === 0) splash(f.sx[SEG - 1] / a, f.sy[SEG - 1], 0.016, 0.012 + f.v * 0.05);
  }

  function push(x, y, s, side, seed, kind, w) {
    const o = meshCount * VERT;
    mesh[o] = x; mesh[o + 1] = y; mesh[o + 2] = s; mesh[o + 3] = side; mesh[o + 4] = seed; mesh[o + 5] = kind; mesh[o + 6] = w;
    meshCount++;
  }

  const X = new Float32Array(SEG), Y = new Float32Array(SEG), NXv = new Float32Array(SEG), NYv = new Float32Array(SEG), Wd = new Float32Array(SEG);

  function buildMesh() {
    meshCount = 0;
    /* fins first, so the bodies cover their roots */
    for (let pass = 0; pass < 2; pass++) {
      for (const f of fish) {
        const amp = 0.035 + Math.min(f.v / f.L, 4) * 0.012;
        for (let k = 0; k < SEG; k++) {
          const s = k / (SEG - 1);
          const k0 = Math.max(0, k - 1), k1 = Math.min(SEG - 1, k + 1);
          let tx = f.sx[k0] - f.sx[k1], ty = f.sy[k0] - f.sy[k1];
          const tl = Math.hypot(tx, ty) || 1;
          tx /= tl; ty /= tl;
          const wave = amp * f.L * (0.12 + s * s) * Math.sin(f.swim - s * 5.2);     /* the travelling wave */
          NXv[k] = -ty; NYv[k] = tx;
          X[k] = f.sx[k] - ty * wave; Y[k] = f.sy[k] + tx * wave;
          Wd[k] = profile(s);
        }
        if (pass === 0) {
          const i = 3, j = 4, back = 0.75 + 0.25 * Math.sin(f.swim * 0.5);
          for (const sgn of [-1, 1]) {
            const bx0 = X[i] + NXv[i] * Wd[i] * f.L * sgn * 0.85, by0 = Y[i] + NYv[i] * Wd[i] * f.L * sgn * 0.85;
            const bx1 = X[j] + NXv[j] * Wd[j] * f.L * sgn * 0.85, by1 = Y[j] + NYv[j] * Wd[j] * f.L * sgn * 0.85;
            const tx = (X[i] - X[j]) / (f.L / (SEG - 1)), ty = (Y[i] - Y[j]) / (f.L / (SEG - 1));
            const ox = NXv[i] * sgn, oy = NYv[i] * sgn, r = f.L * 0.17;
            const t0x = bx0 + (ox * 0.95 - tx * 0.25 * back) * r, t0y = by0 + (oy * 0.95 - ty * 0.25 * back) * r;
            const t1x = bx1 + (ox * 0.7 - tx * 0.75 * back) * r, t1y = by1 + (oy * 0.7 - ty * 0.75 * back) * r;
            push(bx0, by0, 0, -1, f.seed, 1, 0); push(bx1, by1, 0, 1, f.seed, 1, 0); push(t0x, t0y, 1, -1, f.seed, 1, 0);
            push(bx1, by1, 0, 1, f.seed, 1, 0); push(t1x, t1y, 1, 1, f.seed, 1, 0); push(t0x, t0y, 1, -1, f.seed, 1, 0);
          }
        } else {
          for (let k = 0; k < SEG - 1; k++) {
            const s0 = k / (SEG - 1), s1 = (k + 1) / (SEG - 1), w0 = Wd[k] * f.L, w1 = Wd[k + 1] * f.L;
            const ax = X[k] - NXv[k] * w0, ay = Y[k] - NYv[k] * w0, bx = X[k] + NXv[k] * w0, by = Y[k] + NYv[k] * w0;
            const cx = X[k + 1] - NXv[k + 1] * w1, cy = Y[k + 1] - NYv[k + 1] * w1, dx = X[k + 1] + NXv[k + 1] * w1, dy = Y[k + 1] + NYv[k + 1] * w1;
            push(ax, ay, s0, -1, f.seed, 0, Wd[k]); push(bx, by, s0, 1, f.seed, 0, Wd[k]); push(cx, cy, s1, -1, f.seed, 0, Wd[k + 1]);
            push(bx, by, s0, 1, f.seed, 0, Wd[k]); push(dx, dy, s1, 1, f.seed, 0, Wd[k + 1]); push(cx, cy, s1, -1, f.seed, 0, Wd[k + 1]);
          }
        }
      }
      if (pass === 0) finCount = meshCount;
    }
  }

  /* ── setup ─────────────────────────────────────────────── */

  let gl, P = {}, post, water = null, bed = null, under = null, afloat = null, noise, vao, vbo, f32 = true;
  let rainClock = 1, feedClock = 6, last = null;

  function populate(ctx) {
    fish.length = pads.length = pellets.length = 0;
    for (let i = 0; i < NFISH; i++) fish.push(makeFish(ctx, i));
    const a = ctx.aspect;
    /* pads keep to the banks, in loose clusters, so the middle stays open */
    const spots = [[0.11, 0.8, 0.105], [0.2, 0.9, 0.07], [0.9, 0.2, 0.11], [0.82, 0.1, 0.075], [0.93, 0.36, 0.06], [0.07, 0.6, 0.06], [0.72, 0.9, 0.085], [0.3, 0.07, 0.065]];
    for (let i = 0; i < NPAD; i++) {
      const [u, v, r] = spots[i];
      pads.push({ u, v, r: r * (a > 1 ? 1 : 0.8), rot: ctx.rand() * TAU, ph: ctx.rand() * TAU });
    }
  }

  function feed(ctx, u, v) {
    const a = ctx.aspect;
    for (let i = 0; i < 4 && pellets.length < NPELLET; i++) {
      pellets.push({ x: clamp(u * a + (ctx.rand() - 0.5) * 0.07, 0.03, a - 0.03), y: clamp(v + (ctx.rand() - 0.5) * 0.07, 0.03, 0.97), age: 0, eaten: false });
    }
    splash(u, v, 0.02, -0.16);
  }

  function scare(ctx, u, v, reach) {
    const a = ctx.aspect;
    for (const f of fish) {
      const dx = f.x - u * a, dy = f.y - v, d = Math.hypot(dx, dy);
      if (d < reach) {
        f.startle = 0.5 + ctx.rand() * 0.4;
        f.flee = Math.atan2(dy, dx) + (ctx.rand() - 0.5) * 0.8;
      }
    }
  }

  Lab.run({
    id: '08-pond',
    pixelRatio: { max: 1.5, min: 0.6 },
    controls: [
      { type: 'toggle', key: 'rain', label: 'Rain', value: false },
      { type: 'range', key: 'bend', label: 'Refraction', min: 0, max: 2, step: 0.05, value: 1 },
      { type: 'button', label: 'Feed the koi', action: (ctx) => feed(ctx, 0.35 + ctx.rand() * 0.3, 0.35 + ctx.rand() * 0.3) },
      { type: 'button', label: 'Still the water', action: () => { for (const t of [water.read, water.write]) { t.bind(); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); } } },
    ],
    keys: {
      n: (ctx) => ctx.setParam('rain', !ctx.params.rain),
    },
    init(ctx) {
      gl = ctx.gl;
      f32 = ctx.caps.floatLinear;
      P.wave = ctx.program(WAVE, null, 'pond.wave');
      P.bed = ctx.program(BED, null, 'pond.bed');
      P.under = ctx.program(UNDER, null, 'pond.under');
      P.fish = ctx.program(FISH_FS, FISH_VS, 'pond.fish');
      P.surface = ctx.program(SURFACE, null, 'pond.surface');
      P.pad = ctx.program(PAD_FS, PAD_VS, 'pond.pad');
      P.pellet = ctx.program(PELLET_FS, PELLET_VS, 'pond.pellet');
      post = ctx.post();

      const rnd = Lab.rng(11), bytes = new Uint8Array(256 * 256 * 4);
      for (let i = 0; i < bytes.length; i++) bytes[i] = rnd() * 256;
      noise = ctx.target(256, 256, { format: 'rgba8', wrap: 'repeat', data: bytes });

      vao = gl.createVertexArray();
      vbo = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.byteLength, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, VERT * 4, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, VERT * 4, 8);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, VERT * 4, 24);
      gl.bindVertexArray(null);
    },
    resize(ctx) {
      post.resize(ctx.w, ctx.h);
      if (under) { under.dispose(); bed.dispose(); afloat.dispose(); }
      under = ctx.target(ctx.w, ctx.h, { format: 'rgba16f' });
      afloat = ctx.target(ctx.w, ctx.h, { format: 'rgba8' });
      bed = ctx.target(ctx.w, ctx.h, { format: 'rgba8' });
      bed.bind();
      gl.disable(gl.BLEND);
      P.bed.use().set({ uAspect: ctx.aspect });
      ctx.tri();
      if (!water || Math.abs(water.w / water.h - ctx.aspect) > 0.02) {
        if (water) water.dispose();
        const wh = 240, ww = Math.round(wh * ctx.aspect);
        water = ctx.double(ww, wh, { format: f32 ? 'rg32f' : 'rg16f' });
        populate(ctx);
      }
    },
    reset: populate,
    frame(ctx) {
      const dt = Math.min(ctx.dt, 1 / 30), ptr = ctx.pointer, a = ctx.aspect, t = ctx.t;

      /* the pointer drags a furrow; a click drops food; a hard splash sends them running */
      if (ptr.inside && (ptr.du || ptr.dv)) {
        const sp = Math.hypot(ptr.du * a, ptr.dv) / dt;
        splash(ptr.u, ptr.v, 0.012, clamp(sp * 0.035, 0, 0.11));
        if (sp > 1.6) scare(ctx, ptr.u, ptr.v, 0.16);
      }
      if (ptr.clicked) { feed(ctx, ptr.u, ptr.v); scare(ctx, ptr.u, ptr.v, 0.07); }

      rainClock -= dt;
      if (rainClock < 0) {
        rainClock = ctx.params.rain ? 0.05 + ctx.rand() * 0.16 : ctx.idle > 4 ? 1.6 + ctx.rand() * 2.6 : 1e9;
        splash(ctx.rand(), ctx.rand(), 0.008 + ctx.rand() * 0.008, -(0.08 + ctx.rand() * 0.14));
      }
      if (ctx.idle > 4) {
        feedClock -= dt;
        if (feedClock < 0) { feedClock = 13 + ctx.rand() * 6; feed(ctx, 0.3 + ctx.rand() * 0.4, 0.3 + ctx.rand() * 0.4); }
      }

      for (const f of fish) swim(ctx, f, dt);
      for (let i = pellets.length - 1; i >= 0; i--) {
        pellets[i].age += dt;
        if (pellets[i].eaten || pellets[i].age > 40) pellets.splice(i, 1);
      }
      buildMesh();

      padU.fill(0); dropU.fill(0); pelletU.fill(0);
      pads.forEach((p, i) => {
        padU[i * 4] = p.u + 0.004 * Math.sin(t * 0.21 + p.ph);
        padU[i * 4 + 1] = p.v + 0.004 * Math.cos(t * 0.17 + p.ph);
        padU[i * 4 + 2] = p.r;
        padU[i * 4 + 3] = p.rot + 0.12 * Math.sin(t * 0.09 + p.ph);
      });
      drops.forEach((d, i) => dropU.set(d, i * 4));
      pellets.forEach((p, i) => { pelletU[i * 3] = p.x / a; pelletU[i * 3 + 1] = p.y; pelletU[i * 3 + 2] = Math.min(1, p.age * 6); });

      /* 1 — the surface */
      gl.disable(gl.BLEND);
      P.wave.use().set({ uTexel: water.texel, uAspect: a });
      for (let i = 0; i < 2; i++) {
        water.write.bind();
        P.wave.set({ uState: water.read, uDrop: i === 0 ? dropU : noDrops });
        ctx.tri();
        water.swap();
      }
      drops.length = 0;

      /* 2 — what floats: pads, lilies, food. A few small quads into their own layer. */
      afloat.bind();
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      ctx.tri.bind();
      P.pad.use().set({ uNoise: noise, uPad: padU, uAspect: a });
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, NPAD);
      if (pellets.length) {
        P.pellet.use().set({ uPellet: pelletU, uAspect: a });
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, pellets.length);
      }
      gl.disable(gl.BLEND);

      /* 3 — what lies beneath: bed, shadows, koi */
      under.bind();
      P.under.use().set({ uBed: bed, uAfloat: afloat, uAspect: a });
      ctx.tri();
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh, 0, meshCount * VERT);
      P.fish.use().set({ uNoise: noise, uAspect: a, uOffset: [0.014, -0.022], uShadow: 1 });
      gl.drawArrays(gl.TRIANGLES, finCount, meshCount - finCount);
      P.fish.set({ uOffset: [0, 0], uShadow: 0 });
      gl.drawArrays(gl.TRIANGLES, 0, meshCount);
      gl.disable(gl.BLEND);

      /* 4 — seen through the water */
      post.scene.bind();
      P.surface.use().set({ uUnder: under, uWater: water.read, uAfloat: afloat, uNoise: noise, uWTexel: water.texel, uTime: t, uAspect: a, uBend: ctx.params.bend });
      ctx.tri();
      post.render({ strength: 0.45, threshold: 0.9, knee: 0.5, exposure: 1.15, vignette: 0.55, grain: 0.03 });
    },
  });
})();
