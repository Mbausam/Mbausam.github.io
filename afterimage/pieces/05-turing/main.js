/* 05 — Turing
   The Gray–Scott reaction–diffusion system: two chemicals on a grid.

     U is fed in everywhere at rate F.     V turns U into more V (U + 2V → 3V) and decays at rate F + k.
     Both spread out, U about twice as fast as V.

     ∂u/∂t = Dᵤ∇²u − uv² + F(1 − u)
     ∂v/∂t = Dᵥ∇²v + uv² − (F + k)v

   Two numbers, F and k, decide everything: spots that divide like cells, coral, mazes, worms.
   Press A to lay the whole parameter space across the screen (k left to right, F bottom to top).

   The concentration of V is treated as a height field and lit as polished metal: the grid is
   resampled with a smooth bicubic filter first, so the reflections do not show the cells. */
(function () {
  'use strict';
  const { glsl, clamp, lerp } = Lab;
  const H = glsl.HEAD;

  const REGIMES = [
    { name: 'Coral', F: 0.0545, k: 0.062 },
    { name: 'Mitosis', F: 0.0367, k: 0.0649 },
    { name: 'Maze', F: 0.029, k: 0.057 },
    { name: 'Worms', F: 0.078, k: 0.061 },
    { name: 'Holes', F: 0.039, k: 0.058 },
  ];
  const METALS = { Mercury: 0, Gold: 1, Oil: 2 };

  const REACT = H + `
uniform sampler2D uState;
uniform vec2 uTexel, uA, uB;
uniform float uF, uK, uAtlas, uBrush, uAspect;
in vec2 vUv; out vec4 o;
void main() {
  vec2 c = texture(uState, vUv).rg;
  vec2 e = uTexel;
  vec2 lap = -c
    + 0.2 * (texture(uState, vUv + vec2(e.x, 0)).rg + texture(uState, vUv - vec2(e.x, 0)).rg
           + texture(uState, vUv + vec2(0, e.y)).rg + texture(uState, vUv - vec2(0, e.y)).rg)
    + 0.05 * (texture(uState, vUv + e).rg + texture(uState, vUv - e).rg
            + texture(uState, vUv + vec2(e.x, -e.y)).rg + texture(uState, vUv - vec2(e.x, -e.y)).rg);
  float F = mix(uF, mix(0.006, 0.09, vUv.y), uAtlas);
  float k = mix(uK, mix(0.042, 0.071, vUv.x), uAtlas);
  float r = c.r * c.g * c.g;
  c += vec2(lap.r - r + F * (1.0 - c.r), 0.5 * lap.g + r - (F + k) * c.g);      /* Dᵤ = 1, Dᵥ = ½ on this stencil */

  /* the brush: a capsule from where the pointer was to where it is */
  vec2 p = vUv - uA, d = uB - uA;
  p.x *= uAspect; d.x *= uAspect;
  float t = clamp(dot(p, d) / max(dot(d, d), 1e-8), 0.0, 1.0);
  float ink = smoothstep(uBrush, uBrush * 0.4, length(p - d * t));
  c = mix(c, vec2(0.35, 0.42), ink * step(1e-5, uBrush));
  o = vec4(clamp(c, 0.0, 1.0), 0.0, 1.0);
}`;

  /* bicubic (B-spline) resample of V at twice the grid resolution: four bilinear taps */
  const SMOOTH = H + `
uniform sampler2D uState; uniform vec2 uSize;
in vec2 vUv; out vec4 o;
void main() {
  vec2 st = vUv * uSize - 0.5, i = floor(st), f = st - i;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w2 = (1.0 + 3.0 * f + 3.0 * f * f - 3.0 * f * f * f) / 6.0, w3 = f * f * f / 6.0;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 h0 = (i - 0.5 + w1 / g0) / uSize, h1 = (i + 1.5 + w3 / g1) / uSize;
  float v = g0.y * (g0.x * texture(uState, vec2(h0.x, h0.y)).g + g1.x * texture(uState, vec2(h1.x, h0.y)).g)
          + g1.y * (g0.x * texture(uState, vec2(h0.x, h1.y)).g + g1.x * texture(uState, vec2(h1.x, h1.y)).g);
  o = vec4(v, 0.0, 0.0, 1.0);
}`;

  const METAL = H + `
uniform sampler2D uHeight; uniform vec2 uTexel; uniform float uMetal, uAtlas;
in vec2 vUv; out vec4 o;
const float TAU = 6.2831853;
void main() {
  float h = texture(uHeight, vUv).r;
  vec2 e = uTexel;
  vec2 g = vec2(texture(uHeight, vUv + vec2(e.x, 0)).r - texture(uHeight, vUv - vec2(e.x, 0)).r,
                texture(uHeight, vUv + vec2(0, e.y)).r - texture(uHeight, vUv - vec2(0, e.y)).r);
  vec3 n = normalize(vec3(-g * 5.5, 1.0));
  vec3 r = reflect(vec3(0.0, 0.0, -1.0), n);            /* looking straight down at the surface */
  float tilt = length(r.xy), az = atan(r.y, r.x);

  /* a small studio: a warm key light, a cool fill, a dark ceiling straight overhead */
  float ring = smoothstep(0.1, 0.5, tilt) * smoothstep(1.02, 0.72, tilt);
  float key = pow(max(cos(az - 0.95), 0.0), 2.0), fill = pow(max(cos(az - 0.95 - 3.1416), 0.0), 2.0);
  vec3 env = vec3(0.035, 0.04, 0.055) + ring * (key * vec3(1.0, 0.94, 0.86) * 1.7 + fill * vec3(0.3, 0.48, 0.95) * 0.75);
  env += smoothstep(0.55, 0.95, tilt) * vec3(0.16, 0.17, 0.2);

  float body = smoothstep(0.03, 0.22, h);                 /* 0 on the bare plate, 1 on the metal */
  float fres = pow(1.0 - n.z, 1.5);
  vec3 film = 0.5 + 0.5 * cos(TAU * (fres * 1.9 + h * 2.2 + vec3(0.0, 0.33, 0.67)));    /* thin-film colours */

  vec3 tint, col;
  if (uMetal < 0.5) tint = mix(vec3(0.86, 0.88, 0.93), film, 0.3);
  else if (uMetal < 1.5) tint = mix(vec3(1.0, 0.74, 0.32), film, 0.1);
  else tint = mix(vec3(0.5), film, 0.85);
  col = env * tint * mix(0.32, 1.0, body);
  col += vec3(0.012, 0.012, 0.018) * (1.0 - body);
  col *= mix(0.5, 1.0, smoothstep(0.0, 0.3, h));          /* the valleys sit in shadow */

  vec2 q = vUv - 0.5;
  col *= 1.0 - 0.5 * dot(q, q);
  o = vec4(col, 1.0);
}`;

  let gl, P = {}, post, sim = null, height = null, f32 = true;
  let cur = { F: REGIMES[0].F, k: REGIMES[0].k }, regime = 0, tour = 0, dropClock = 1.5, atlas = 0;
  const brush = { a: [0.5, 0.5], b: [0.5, 0.5], r: 0 };

  function upload(ctx, fill) {
    const w = sim.w, h = sim.h, data = new Float32Array(w * h * 2);
    for (let i = 0; i < w * h; i++) data[i * 2] = 1;
    fill(data, w, h);
    for (const t of [sim.read, sim.write]) {
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RG, gl.FLOAT, data);
    }
  }

  function seedBlobs(ctx) {
    upload(ctx, (data, w, h) => {
      for (let n = 0; n < 18; n++) {
        const cx = Math.floor(ctx.rand() * w), cy = Math.floor(ctx.rand() * h), r = 4 + Math.floor(ctx.rand() * 7);
        for (let y = -r; y <= r; y++)
          for (let x = -r; x <= r; x++) {
            if (x * x + y * y > r * r) continue;
            const i = (((cy + y + h) % h) * w + ((cx + x + w) % w)) * 2;
            data[i] = 0.35;
            data[i + 1] = 0.42;
          }
      }
    });
  }

  /* the first thing the chemistry gets to eat is the name of the piece */
  function seedTitle(ctx) {
    const w = sim.w, h = sim.h, c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `italic ${Math.round(Math.min(h * 0.62, w * 0.3))}px "Instrument Serif", Georgia, serif`;
    g.fillText('Turing', w * 0.5, h * 0.5);
    const px = g.getImageData(0, 0, w, h).data;
    upload(ctx, (data) => {
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const a = px[((h - 1 - y) * w + x) * 4] / 255, i = (y * w + x) * 2;
          data[i] = 1 - 0.65 * a;
          data[i + 1] = 0.42 * a;
        }
    });
  }

  function setRegime(ctx, i) {
    regime = ((i % REGIMES.length) + REGIMES.length) % REGIMES.length;
    ctx.setParam('regime', REGIMES[regime].name);
    ctx.setParam('F', REGIMES[regime].F);
    ctx.setParam('k', REGIMES[regime].k);
    ctx.label({ kicker: 'Reaction–diffusion — ' + REGIMES[regime].name });
  }

  function setAtlas(ctx, on) {
    ctx.setParam('atlas', on);
    ctx.label(on
      ? { kicker: 'Reaction–diffusion — the whole map', rule: 'kill rate k →    feed rate F ↑' }
      : { kicker: 'Reaction–diffusion — ' + REGIMES[regime].name, rule: ctx.piece.rule });
    if (on) seedBlobs(ctx);
  }

  Lab.run({
    id: '05-turing',
    pixelRatio: { max: 1.5, min: 0.6 },
    controls: [
      { type: 'choice', key: 'regime', label: 'Regime', options: REGIMES.map((r) => r.name), value: 'Coral' },
      { type: 'choice', key: 'metal', label: 'Metal', options: Object.keys(METALS), value: 'Mercury' },
      { type: 'range', key: 'F', label: 'Feed  F', min: 0.006, max: 0.09, step: 0.0005, value: REGIMES[0].F, format: (v) => v.toFixed(4) },
      { type: 'range', key: 'k', label: 'Kill  k', min: 0.042, max: 0.071, step: 0.0002, value: REGIMES[0].k, format: (v) => v.toFixed(4) },
      { type: 'range', key: 'speed', label: 'Speed', min: 1, max: 16, step: 1, value: 9 },
      { type: 'toggle', key: 'atlas', label: 'Map of all regimes', value: false },
      { type: 'button', label: 'Reseed', action: (ctx) => seedBlobs(ctx) },
    ],
    onParam(key, value, ctx) {
      if (key === 'regime') setRegime(ctx, REGIMES.findIndex((r) => r.name === value));
      if (key === 'atlas') setAtlas(ctx, value);
      tour = -25;
    },
    keys: {
      1: (ctx) => { setRegime(ctx, 0); tour = -25; },
      2: (ctx) => { setRegime(ctx, 1); tour = -25; },
      3: (ctx) => { setRegime(ctx, 2); tour = -25; },
      4: (ctx) => { setRegime(ctx, 3); tour = -25; },
      5: (ctx) => { setRegime(ctx, 4); tour = -25; },
      a: (ctx) => { setAtlas(ctx, !ctx.params.atlas); tour = -25; },
    },
    init(ctx) {
      gl = ctx.gl;
      f32 = ctx.caps.floatLinear;
      P.react = ctx.program(REACT, null, 'turing.react');
      P.smooth = ctx.program(SMOOTH, null, 'turing.smooth');
      P.metal = ctx.program(METAL, null, 'turing.metal');
      post = ctx.post();
      ctx.label({ kicker: 'Reaction–diffusion — Coral' });
      /* wait for the display face so the opening word is set in it */
      ctx.hold = document.fonts && document.fonts.load
        ? document.fonts.load('italic 120px "Instrument Serif"').then(() => { if (ctx.frame < 20) seedTitle(ctx); }, () => {})
        : null;
    },
    resize(ctx) {
      post.resize(ctx.w, ctx.h);
      if (!sim || Math.abs(sim.w / sim.h - ctx.aspect) > 0.02) {
        const sh = 288, sw = Math.round(sh * ctx.aspect);
        if (sim) { sim.dispose(); height.dispose(); }
        sim = ctx.double(sw, sh, { format: f32 ? 'rg32f' : 'rg16f', wrap: 'repeat' });
        height = ctx.target(sw * 2, sh * 2, { format: 'r16f', wrap: 'repeat' });
        seedBlobs(ctx);
      }
    },
    reset: seedBlobs,
    frame(ctx) {
      const dt = ctx.dt, ptr = ctx.pointer, e = 1 - Math.exp(-dt * 1.1);
      cur.F = lerp(cur.F, ctx.params.F, e);
      cur.k = lerp(cur.k, ctx.params.k, e);
      atlas = lerp(atlas, ctx.params.atlas ? 1 : 0, 1 - Math.exp(-dt * 2.5));

      /* brush: the visitor's while the button is down, otherwise an occasional stray drop */
      brush.r = 0;
      if (ptr.down) {
        brush.b = [ptr.u, ptr.v];
        brush.a = ptr.clicked ? brush.b : [ptr.u - ptr.du, ptr.v - ptr.dv];
        brush.r = 0.022;
      }
      if (ctx.idle > 4) {
        tour += dt;
        dropClock -= dt;
        if (dropClock < 0) {
          dropClock = 1.2 + ctx.rand() * 2.2;
          brush.a = brush.b = [ctx.rand(), ctx.rand()];
          brush.r = 0.012 + ctx.rand() * 0.02;
        }
        if (tour > 15 && !ctx.params.atlas) { tour = 0; setRegime(ctx, regime + 1); }
      }

      gl.disable(gl.BLEND);
      P.react.use().set({ uTexel: sim.texel, uF: cur.F, uK: cur.k, uAtlas: atlas, uAspect: ctx.aspect });
      const steps = Math.round(ctx.params.speed);
      for (let i = 0; i < steps; i++) {
        sim.write.bind();
        P.react.set({ uState: sim.read, uA: brush.a, uB: brush.b, uBrush: i === 0 ? brush.r : 0 });
        ctx.tri();
        sim.swap();
      }

      height.bind();
      P.smooth.use().set({ uState: sim.read, uSize: [sim.w, sim.h] });
      ctx.tri();

      post.scene.bind();
      P.metal.use().set({ uHeight: height, uTexel: height.texel, uMetal: METALS[ctx.params.metal] || 0, uAtlas: atlas });
      ctx.tri();
      post.render({ strength: 0.5, threshold: 0.85, knee: 0.5, exposure: 1.05, vignette: 0.3, grain: 0.03 });
    },
  });
})();
