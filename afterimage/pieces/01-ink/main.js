/* 01 — Ink
   Incompressible Navier–Stokes on the GPU (Stam's "stable fluids" scheme):
     advect → add forces → make divergence-free (pressure projection) → repeat.
   The velocity field lives in a small texture; the dye it carries lives in a large one.
   Two ways of seeing the dye: as light on black, or as pigment soaking into paper
   (Beer–Lambert absorption, so blue over yellow really does give green). */
(function () {
  'use strict';
  const { clamp, lerp, srgb, TAU, glsl } = Lab;
  const H = glsl.HEAD;

  const PALETTES = {
    Nebula: ['#ff2a78', '#6a35ff', '#12c2ff', '#ffab1a'],
    Ember: ['#ff3a1c', '#ff8a00', '#ffd447', '#c2124a'],
    Glacier: ['#2f8dff', '#1fe0c2', '#b29cff', '#dff1ff'],
    Mono: ['#ffffff', '#cfdcff', '#ffe9cf'],
  };
  /* inks as you would see them on paper; converted to absorbance when laid down */
  const INKS = ['#15151b', '#17398f', '#cf3a26', '#bd861b', '#17705a'];

  const PRESSURE_ITERATIONS = 22;
  let gl, P = {}, sim = null, sheet = null, post, auto = 0, strokeHue = 0, lastMove = 0, burstClock = 2.5;
  const emitters = [0, 1, 2].map((i) => ({ k: i * 2.399 + 0.7, x: 0.5, y: 0.5, fresh: true }));

  /* ── shaders ───────────────────────────────────────────── */

  const FS = {
    advect: `
uniform sampler2D uVelocity, uSource; uniform vec2 uScale; uniform float uDt, uDissipation;
in vec2 vUv; out vec4 o;
void main() {
  vec2 from = vUv - uDt * texture(uVelocity, vUv).xy * uScale;
  o = texture(uSource, from) / (1.0 + uDissipation * uDt);
}`,
    curl: `
uniform sampler2D uVelocity; uniform vec2 uTexel;
in vec2 vUv; out vec4 o;
void main() {
  float l = texture(uVelocity, vUv - vec2(uTexel.x, 0)).y, r = texture(uVelocity, vUv + vec2(uTexel.x, 0)).y;
  float b = texture(uVelocity, vUv - vec2(0, uTexel.y)).x, t = texture(uVelocity, vUv + vec2(0, uTexel.y)).x;
  o = vec4(0.5 * (r - l - t + b), 0, 0, 1);
}`,
    /* vorticity confinement: push energy back into the small swirls the grid smears out */
    vorticity: `
uniform sampler2D uVelocity, uCurl; uniform vec2 uTexel; uniform float uStrength, uDt;
in vec2 vUv; out vec4 o;
void main() {
  float l = abs(texture(uCurl, vUv - vec2(uTexel.x, 0)).x), r = abs(texture(uCurl, vUv + vec2(uTexel.x, 0)).x);
  float b = abs(texture(uCurl, vUv - vec2(0, uTexel.y)).x), t = abs(texture(uCurl, vUv + vec2(0, uTexel.y)).x);
  float c = texture(uCurl, vUv).x;
  vec2 f = vec2(t - b, l - r);
  f = f / (length(f) + 1e-5) * uStrength * c;
  vec2 v = texture(uVelocity, vUv).xy + f * uDt;
  o = vec4(clamp(v, -8.0, 8.0), 0, 1);
}`,
    divergence: `
uniform sampler2D uVelocity; uniform vec2 uTexel;
in vec2 vUv; out vec4 o;
void main() {
  vec2 c = texture(uVelocity, vUv).xy;
  float l = texture(uVelocity, vUv - vec2(uTexel.x, 0)).x, r = texture(uVelocity, vUv + vec2(uTexel.x, 0)).x;
  float b = texture(uVelocity, vUv - vec2(0, uTexel.y)).y, t = texture(uVelocity, vUv + vec2(0, uTexel.y)).y;
  if (vUv.x - uTexel.x < 0.0) l = -c.x;
  if (vUv.x + uTexel.x > 1.0) r = -c.x;
  if (vUv.y - uTexel.y < 0.0) b = -c.y;
  if (vUv.y + uTexel.y > 1.0) t = -c.y;
  o = vec4(0.5 * (r - l + t - b), 0, 0, 1);
}`,
    jacobi: `
uniform sampler2D uPressure, uDivergence; uniform vec2 uTexel;
in vec2 vUv; out vec4 o;
void main() {
  float l = texture(uPressure, vUv - vec2(uTexel.x, 0)).x, r = texture(uPressure, vUv + vec2(uTexel.x, 0)).x;
  float b = texture(uPressure, vUv - vec2(0, uTexel.y)).x, t = texture(uPressure, vUv + vec2(0, uTexel.y)).x;
  o = vec4((l + r + b + t - texture(uDivergence, vUv).x) * 0.25, 0, 0, 1);
}`,
    gradient: `
uniform sampler2D uPressure, uVelocity; uniform vec2 uTexel;
in vec2 vUv; out vec4 o;
void main() {
  float l = texture(uPressure, vUv - vec2(uTexel.x, 0)).x, r = texture(uPressure, vUv + vec2(uTexel.x, 0)).x;
  float b = texture(uPressure, vUv - vec2(0, uTexel.y)).x, t = texture(uPressure, vUv + vec2(0, uTexel.y)).x;
  o = vec4(texture(uVelocity, vUv).xy - 0.5 * vec2(r - l, t - b), 0, 1);
}`,
    scale: `
uniform sampler2D uTex; uniform float uScale;
in vec2 vUv; out vec4 o;
void main() { o = texture(uTex, vUv) * uScale; }`,
    splat: `
uniform vec2 uPoint; uniform float uAspect, uRadius; uniform vec3 uValue;
in vec2 vUv; out vec4 o;
void main() {
  vec2 p = vUv - uPoint; p.x *= uAspect;
  o = vec4(uValue * exp(-dot(p, p) / (uRadius * uRadius)), 0.0);
}`,
    /* dye as light: a little relief shading so it reads as liquid, then bloom does the rest */
    light: `
uniform sampler2D uDye; uniform vec2 uTexel;
in vec2 vUv; out vec4 o;
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
void main() {
  vec3 c = texture(uDye, vUv).rgb;
  vec2 e = uTexel * 1.5;
  float l = lum(texture(uDye, vUv - vec2(e.x, 0)).rgb), r = lum(texture(uDye, vUv + vec2(e.x, 0)).rgb);
  float b = lum(texture(uDye, vUv - vec2(0, e.y)).rgb), t = lum(texture(uDye, vUv + vec2(0, e.y)).rgb);
  vec3 n = normalize(vec3(l - r, b - t, 0.09));
  vec3 L = normalize(vec3(-0.4, 0.55, 0.72));
  float d = lum(c);
  float spec = pow(max(dot(reflect(-L, n), vec3(0, 0, 1)), 0.0), 18.0);
  c *= smoothstep(0.0, 0.22, d);                 /* a soft toe keeps the negative space clean */
  vec3 col = c * (0.72 + 0.55 * dot(n, L));
  col += spec * smoothstep(0.02, 0.6, d) * (0.5 * c + 0.1);
  vec2 q = vUv - 0.5;
  vec3 bg = vec3(0.010, 0.009, 0.018) * (1.0 - dot(q, q));
  o = vec4(bg + max(col, 0.0), 1.0);
}`,
    /* the sheet itself: tooth in r, long fibres in g. Static, so it is baked once per resize. */
    sheet: glsl.HASH + glsl.NOISE + `
in vec2 vUv; out vec4 o;
void main() {
  vec2 g = gl_FragCoord.xy;
  float tooth = 0.6 * fbm(g * 0.19) + 0.4 * vnoise(g * 0.83);
  float fibre = vnoise(vec2(g.x * 0.035 + 3.0 * vnoise(g * 0.01), g.y * 0.9));
  o = vec4(tooth, fibre, 0, 1);
}`,
    /* dye as pigment: transmitted light = paper × exp(−absorbance) */
    paper: glsl.HASH + glsl.FINISH + `
uniform sampler2D uDye, uSheet; uniform vec2 uTexel; uniform vec3 uPaper; uniform float uTime;
in vec2 vUv; out vec4 o;
float dens(vec2 uv) { vec3 p = texture(uDye, uv).rgb; return (p.r + p.g + p.b) / 3.0; }
void main() {
  vec3 p = texture(uDye, vUv).rgb;
  float d = (p.r + p.g + p.b) / 3.0;
  vec2 e = uTexel * 1.5;
  float edge = length(vec2(dens(vUv + vec2(e.x, 0)) - dens(vUv - vec2(e.x, 0)), dens(vUv + vec2(0, e.y)) - dens(vUv - vec2(0, e.y))));
  vec2 sheet = texture(uSheet, vUv).rg;
  p *= 0.7 + 0.65 * sheet.r;                     /* pigment settles into the paper's tooth */
  p *= 1.0 + 5.0 * edge / (d + 0.12);            /* and pools at the wet edge */
  vec3 col = uPaper * (0.955 + 0.05 * sheet.r + 0.03 * sheet.g) * exp(-p);
  vec2 q = vUv - 0.5;
  col *= 1.0 - 0.32 * smoothstep(0.15, 0.9, dot(q, q) * 2.0);
  o = vec4(toScreen(col, gl_FragCoord.xy, uTime), 1.0);
}`,
  };

  /* ── simulation targets ────────────────────────────────── */

  function alloc(ctx) {
    const S = ctx.capture ? 192 : 168, D = ctx.capture ? 720 : 600;
    const a = ctx.aspect;
    const size = (n) => (a >= 1 ? [Math.round(n * a), n] : [n, Math.round(n / a)]);
    const [sw, sh] = size(S), [dw, dh] = size(D);
    if (sim) for (const k of ['vel', 'prs', 'div', 'curl', 'dye']) sim[k].dispose();
    sim = {
      aspect: a,
      vel: ctx.double(sw, sh, { format: 'rg16f' }),
      prs: ctx.double(sw, sh, { format: 'r16f', filter: 'nearest' }),
      div: ctx.target(sw, sh, { format: 'r16f', filter: 'nearest' }),
      curl: ctx.target(sw, sh, { format: 'r16f', filter: 'nearest' }),
      dye: ctx.double(dw, dh, { format: 'rgba16f' }),
    };
  }

  function clear(t) {
    t.bind();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  function reset(ctx) {
    for (const d of [sim.vel, sim.prs, sim.dye]) { clear(d.read); clear(d.write); }
    emitters.forEach((e) => (e.fresh = true));
    burstClock = 0.6;
  }

  /* ── putting things into the fluid ─────────────────────── */

  function splat(ctx, target, u, v, radius, value) {
    const px = radius * 3.4 * target.h;
    target.bind();
    gl.scissor(Math.max(0, Math.floor(u * target.w - px)), Math.max(0, Math.floor(v * target.h - px)), Math.ceil(px * 2) + 1, Math.ceil(px * 2) + 1);
    P.splat.set({ uPoint: [u, v], uRadius: radius, uValue: value });
    ctx.tri();
  }

  /* what a colour means depends on the mode: emitted light, or absorbance of an ink */
  function dyeValue(ctx, index, amount) {
    if (ctx.params.paper) {
      const c = srgb(INKS[((Math.floor(index) % INKS.length) + INKS.length) % INKS.length]);
      return c.map((x) => -Math.log(clamp(x, 0.02, 1)) * amount * 0.6);
    }
    const pal = PALETTES[ctx.params.palette] || PALETTES.Nebula;
    const i = Math.floor(index), f = index - i;
    const a = srgb(pal[((i % pal.length) + pal.length) % pal.length]), b = srgb(pal[(((i + 1) % pal.length) + pal.length) % pal.length]);
    const s = f * f * (3 - 2 * f);
    return [0, 1, 2].map((k) => lerp(a[k], b[k], s) * amount);
  }

  function burst(ctx, u, v, power, index) {
    const n = 10, a = sim.aspect, spin = ctx.rand() * TAU;
    for (let i = 0; i < n; i++) {
      const th = spin + (i / n) * TAU, cx = Math.cos(th), cy = Math.sin(th);
      splat(ctx, sim.vel.read, u + (cx * 0.035) / a, v + cy * 0.035, 0.035, [cx * power, cy * power, 0]);
    }
    splat(ctx, sim.dye.read, u, v, 0.06, dyeValue(ctx, index, ctx.params.paper ? 1.6 : 2.2));
  }

  function inputs(ctx, dt) {
    const ptr = ctx.pointer, a = sim.aspect, brush = ctx.params.brush;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.enable(gl.SCISSOR_TEST);
    P.splat.use().set({ uAspect: a });

    /* the visitor */
    if (ptr.inside && (ptr.du || ptr.dv)) {
      if (ctx.t - lastMove > 0.45) strokeHue = Math.floor(strokeHue) + 1;
      lastMove = ctx.t;
      strokeHue += dt * 0.35;
      const dx = ptr.du * a, dy = ptr.dv, dist = Math.hypot(dx, dy);
      const speed = dist / dt, r = 0.03 * brush;
      const steps = clamp(Math.ceil(dist / (r * 0.5)), 1, 10);
      const push = 0.42 / steps, ink = (ctx.params.paper ? 0.22 : 0.5) * clamp(0.25 + speed * 0.9, 0, 2.2) / steps;
      for (let i = 0; i < steps; i++) {
        const f = (i + 1) / steps;
        const u = ptr.u - ptr.du * (1 - f), v = ptr.v - ptr.dv * (1 - f);
        splat(ctx, sim.vel.read, u, v, r, [(dx / dt) * push, (dy / dt) * push, 0]);
        splat(ctx, sim.dye.read, u, v, r, dyeValue(ctx, strokeHue, ink));
      }
    }
    if (ptr.clicked) {
      strokeHue = Math.floor(strokeHue) + 1;
      burst(ctx, ptr.u, ptr.v, 2.6, strokeHue);
    }

    /* the autopilot: three slow jets that keep the composition alive when nobody is touching it */
    auto = lerp(auto, ctx.idle > 3.5 ? 1 : 0, 1 - Math.exp(-dt * 1.2));
    if (auto > 0.01) {
      const t = ctx.t;
      for (const e of emitters) {
        const k = e.k;
        const x = 0.5 + 0.33 * Math.sin(t * 0.29 + k) + 0.11 * Math.sin(t * 0.83 + 2.3 * k);
        const y = 0.5 + 0.27 * Math.sin(t * 0.35 + 1.7 * k + 1) + 0.13 * Math.cos(t * 0.67 + k);
        if (!e.fresh) {
          const dx = (x - e.x) * a, dy = y - e.y, len = Math.hypot(dx, dy) + 1e-6;
          const jet = 3.2 * dt * auto;
          splat(ctx, sim.vel.read, x, y, 0.045, [(dx / len) * jet, (dy / len) * jet, 0]);
          const rate = (ctx.params.paper ? 0.8 : 1.5) * dt * auto;
          splat(ctx, sim.dye.read, x, y, 0.034, dyeValue(ctx, k * 1.3 + t * 0.11, rate * 2.2));
        }
        e.x = x; e.y = y; e.fresh = false;
      }
      burstClock -= dt;
      if (burstClock <= 0) {
        burstClock = 4.5 + ctx.rand() * 4;
        burst(ctx, 0.2 + ctx.rand() * 0.6, 0.22 + ctx.rand() * 0.56, 1.9 * auto, Math.floor(ctx.rand() * 8));
      }
    } else {
      emitters.forEach((e) => (e.fresh = true));
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
  }

  /* ── one frame ─────────────────────────────────────────── */

  function frame(ctx) {
    const dt = Math.min(ctx.dt, 1 / 30);
    const { vel, prs, div, curl, dye } = sim;
    const tx = vel.texel;

    inputs(ctx, dt);

    curl.bind();
    P.curl.use().set({ uVelocity: vel.read, uTexel: tx });
    ctx.tri();

    vel.write.bind();
    P.vorticity.use().set({ uVelocity: vel.read, uCurl: curl, uTexel: tx, uStrength: ctx.params.swirl, uDt: dt });
    ctx.tri();
    vel.swap();

    div.bind();
    P.divergence.use().set({ uVelocity: vel.read, uTexel: tx });
    ctx.tri();

    prs.write.bind();
    P.scale.use().set({ uTex: prs.read, uScale: 0.8 });
    ctx.tri();
    prs.swap();

    P.jacobi.use().set({ uDivergence: div, uTexel: tx });
    for (let i = 0; i < PRESSURE_ITERATIONS; i++) {
      prs.write.bind();
      P.jacobi.set({ uPressure: prs.read });
      ctx.tri();
      prs.swap();
    }

    vel.write.bind();
    P.gradient.use().set({ uPressure: prs.read, uVelocity: vel.read, uTexel: tx });
    ctx.tri();
    vel.swap();

    const scale = [1 / sim.aspect, 1];
    vel.write.bind();
    P.advect.use().set({ uVelocity: vel.read, uSource: vel.read, uScale: scale, uDt: dt, uDissipation: 0.22 });
    ctx.tri();
    vel.swap();

    dye.write.bind();
    P.advect.set({ uVelocity: vel.read, uSource: dye.read, uDissipation: ctx.params.fade * (ctx.params.paper ? 0.45 : 1) });
    ctx.tri();
    dye.swap();

    if (ctx.params.paper) {
      ctx.screen();
      P.paper.use().set({ uDye: dye.read, uSheet: sheet, uTexel: dye.texel, uPaper: srgb('#f3ecdc'), uTime: ctx.t });
      ctx.tri();
    } else {
      post.scene.bind();
      P.light.use().set({ uDye: dye.read, uTexel: dye.texel });
      ctx.tri();
      post.render({ strength: 0.55, threshold: 0.75, knee: 0.6, exposure: 1.05, vignette: 0.45, grain: 0.028 });
    }
  }

  function setPaper(ctx, on) {
    ctx.setParam('paper', on);
    Lab.theme(on ? 'light' : 'dark');
    if (sim) reset(ctx);
  }

  Lab.run({
    id: '01-ink',
    pixelRatio: { max: 1.5, min: 0.5 },
    controls: [
      { type: 'toggle', key: 'paper', label: 'Ink on paper', value: false },
      { type: 'choice', key: 'palette', label: 'Light', options: Object.keys(PALETTES), value: 'Nebula' },
      { type: 'range', key: 'swirl', label: 'Swirl', min: 0, max: 60, step: 1, value: 11 },
      { type: 'range', key: 'fade', label: 'Fade', min: 0.02, max: 1.2, step: 0.01, value: 0.4 },
      { type: 'range', key: 'brush', label: 'Brush', min: 0.4, max: 2.6, step: 0.05, value: 1 },
      { type: 'button', label: 'Clear', action: reset },
    ],
    onParam(key, value, ctx) {
      if (key === 'paper') setPaper(ctx, value);
    },
    keys: {
      m: (ctx) => setPaper(ctx, !ctx.params.paper),
    },
    init(ctx) {
      gl = ctx.gl;
      for (const k in FS) P[k] = ctx.program(H + FS[k], null, 'ink.' + k);
      post = ctx.post();
      if (new URLSearchParams(location.search).has('paper')) setPaper(ctx, true);
    },
    resize(ctx) {
      if (!sim || Math.abs(sim.aspect - ctx.aspect) > 0.02) alloc(ctx);
      post.resize(ctx.w, ctx.h);
      if (sheet) sheet.dispose();
      sheet = ctx.target(ctx.w, ctx.h, { format: 'rgba8' });
      sheet.bind();
      P.sheet.use();
      ctx.tri();
    },
    reset,
    frame,
  });
})();
