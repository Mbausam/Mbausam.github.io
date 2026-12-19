/* 04 — Strange
   Strange attractors: systems of three ordinary differential equations whose solutions never
   settle, never repeat and never escape. Every particle here obeys the same equations;
   the shape you see is simply where trajectories spend their time.

   Positions live in a float texture and are advanced by a fragment shader (midpoint method,
   three sub-steps a frame). Each frame every particle draws the short segment it has just
   travelled into a buffer that fades slowly, so the paths join up into continuous threads,
   like a long exposure of moving lights. Changing attractor does not move the particles:
   it cross-fades the *velocity field*, and they flow to the new shape. */
(function () {
  'use strict';
  const { glsl, clamp, lerp, srgb, M4 } = Lab;

  /* each system is recentred, rescaled to roughly unit size and retimed to a similar pace */
  const ATTRACTORS = [
    { name: 'Lorenz', rule: 'ẋ = σ(y − x)   ẏ = x(ρ − z) − y   ż = xy − βz' },
    { name: 'Aizawa', rule: 'ẋ = (z − b)x − dy   ẏ = dx + (z − b)y   ż = c + az − z³⁄3 − (x² + y²)(1 + ez) + fzx³' },
    { name: 'Thomas', rule: 'ẋ = sin y − bx   ẏ = sin z − by   ż = sin x − bz' },
    { name: 'Halvorsen', rule: 'ẋ = −ax − 4y − 4z − y²   ẏ = −ay − 4z − 4x − z²   ż = −az − 4x − 4y − x²' },
    { name: 'Dadras', rule: 'ẋ = y − ax + byz   ẏ = cy − xz + z   ż = dxy − ez' },
    { name: 'Chen–Lee', rule: 'ẋ = ax − yz   ẏ = by + xz   ż = cz + xy⁄3' },
    { name: 'Rössler', rule: 'ẋ = −y − z   ẏ = x + ay   ż = b + z(x − c)' },
  ];
  const PALETTES = {
    Dusk: ['#2146ff', '#ff3f9a', '#ffcf70'],
    Ember: ['#a3122c', '#ff6a1f', '#ffe9b0'],
    Ice: ['#1456c8', '#35d6e6', '#f2fbff'],
    Bone: ['#8f8a80', '#d8d2c6', '#ffffff'],
  };

  const FIELD = `
uniform int uA, uB;
uniform float uMix;
vec3 field(int k, vec3 p) {
  vec3 v, q;
  if (k == 0) {
    q = p * 26.0 + vec3(0.0, 0.0, 24.8);
    v = vec3(10.0 * (q.y - q.x), q.x * (28.0 - q.z) - q.y, q.x * q.y - 2.666667 * q.z) * (0.25 / 26.0);
  } else if (k == 1) {
    q = p * 1.55 + vec3(0.0, 0.0, 0.74);
    v = vec3((q.z - 0.7) * q.x - 3.5 * q.y, 3.5 * q.x + (q.z - 0.7) * q.y,
             0.6 + 0.95 * q.z - q.z * q.z * q.z / 3.0 - (q.x * q.x + q.y * q.y) * (1.0 + 0.25 * q.z) + 0.1 * q.z * q.x * q.x * q.x) * (0.55 / 1.55);
  } else if (k == 2) {
    q = p * 4.4;
    v = vec3(sin(q.y) - 0.208186 * q.x, sin(q.z) - 0.208186 * q.y, sin(q.x) - 0.208186 * q.z) * (5.5 / 4.4);
  } else if (k == 3) {
    q = p * 11.0 - 2.9;
    v = vec3(-1.89 * q.x - 4.0 * q.y - 4.0 * q.z - q.y * q.y, -1.89 * q.y - 4.0 * q.z - 4.0 * q.x - q.z * q.z,
             -1.89 * q.z - 4.0 * q.x - 4.0 * q.y - q.x * q.x) * (0.26 / 11.0);
  } else if (k == 4) {
    q = p * 15.0 + vec3(-0.3, -1.8, 0.0);
    v = vec3(q.y - 3.0 * q.x + 2.7 * q.y * q.z, 1.7 * q.y - q.x * q.z + q.z, 2.0 * q.x * q.y - 9.0 * q.z) * (1.1 / 15.0);
  } else if (k == 5) {
    q = p * 16.0 + vec3(0.0, 0.0, 9.3);
    v = vec3(5.0 * q.x - q.y * q.z, -10.0 * q.y + q.x * q.z, -0.38 * q.z + q.x * q.y / 3.0) * (0.75 / 16.0);
  } else {
    q = p * 12.0 + vec3(0.5, -1.0, 9.0);
    v = vec3(-q.y - q.z, q.x + 0.2 * q.y, 0.2 + q.z * (q.x - 5.7)) * (1.25 / 12.0);
  }
  return v;
}
vec3 flow(vec3 p) {
  vec3 a = field(uA, p);
  return uMix > 0.001 ? mix(a, field(uB, p), uMix) : a;
}
float lifeOf(ivec2 id) { return 5.0 + 9.0 * float(pcg(uint(id.x) + pcg(uint(id.y)))) * (1.0 / 4294967296.0); }
`;

  const UPDATE = glsl.HEAD + glsl.HASH + FIELD + `
uniform sampler2D uState;
uniform float uDt, uSeed;
out vec4 o;
void main() {
  ivec2 id = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(uState, id, 0);
  vec3 p = s.xyz;
  float h = uDt / 3.0;
  p += h * flow(p + 0.5 * h * flow(p));
  p += h * flow(p + 0.5 * h * flow(p));
  p += h * flow(p + 0.5 * h * flow(p));
  float age = s.w + uDt;
  /* worn out, flung away, or not a number any more: start again near the middle */
  if (age > lifeOf(id) || !(dot(p, p) < 9.0)) {
    uint n = pcg(uint(id.x) + pcg(uint(id.y) + pcg(uint(uSeed))));
    uint n2 = pcg(n), n3 = pcg(n2);
    p = (vec3(float(n), float(n2), float(n3)) * (1.0 / 4294967296.0) - 0.5) * 0.6;
    age = 0.0;
  }
  o = vec4(p, age);
}`;

  const LINE_VS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
` + glsl.HASH + FIELD + `
uniform sampler2D uState;
uniform int uSide;
uniform mat4 uVP;
uniform vec2 uRes;
uniform vec3 uC0, uC1, uC2;
uniform float uStreak, uGain, uDist;
out vec3 vCol;
void main() {
  int i = gl_VertexID >> 1;
  float tail = float(gl_VertexID & 1);
  ivec2 id = ivec2(i % uSide, i / uSide);
  vec4 s = texelFetch(uState, id, 0);
  vec3 v = flow(s.xyz);
  /* the attractors are drawn z-up */
  vec4 head = uVP * vec4(s.xzy, 1.0);
  vec4 back = uVP * vec4((s.xyz - v * uStreak).xzy, 1.0);
  float len = length((head.xy / head.w - back.xy / back.w) * uRes * 0.5);

  float t = clamp(length(v) / 1.5, 0.0, 1.0);
  vec3 c = mix(mix(uC0, uC1, smoothstep(0.0, 0.5, t)), uC2, smoothstep(0.45, 1.0, t));
  float life = lifeOf(id);
  float fade = smoothstep(0.0, 0.7, s.w) * smoothstep(life, life - 0.8, s.w);
  float depth = mix(1.0, 0.3, smoothstep(uDist - 1.1, uDist + 1.1, head.w));
  /* the same light spread over a longer segment is fainter, as on film */
  vCol = c * uGain * fade * depth / sqrt(1.0 + max(len - 1.0, 0.0));
  gl_Position = tail > 0.5 ? back : head;
}`;
  const LINE_FS = glsl.HEAD + `
in vec3 vCol; out vec4 o;
void main() { o = vec4(vCol, 1.0); }`;

  const FADE = glsl.HEAD + `
uniform sampler2D uTex; uniform float uKeep;
in vec2 vUv; out vec4 o;
void main() { o = vec4(texture(uTex, vUv).rgb * uKeep, 1.0); }`;

  const DEVELOP = glsl.HEAD + `
uniform sampler2D uFilm;
in vec2 vUv; out vec4 o;
void main() {
  vec2 q = vUv - 0.5;
  o = vec4(vec3(0.007, 0.008, 0.02) * (1.0 - 1.4 * dot(q, q)) + texture(uFilm, vUv).rgb, 1.0);
}`;

  let gl, P = {}, post, state, film, cam, side = 0, seeds = 0;
  let from = 0, to = 0, mix = 0, tourClock = 0, dragged = 0;

  function seed(ctx) {
    const n = side * side, data = new Float32Array(n * 4), rnd = ctx.rand;
    for (let i = 0; i < n; i++) {
      data[i * 4] = (rnd() - 0.5) * 0.6;
      data[i * 4 + 1] = (rnd() - 0.5) * 0.6;
      data[i * 4 + 2] = (rnd() - 0.5) * 0.6;
      data[i * 4 + 3] = rnd() * 5;                /* staggered ages, so they do not all expire together */
    }
    if (state) state.dispose();
    state = ctx.double(side, side, { format: 'rgba32f', filter: 'nearest', data });
  }

  function goTo(ctx, index) {
    const n = ATTRACTORS.length;
    index = ((index % n) + n) % n;
    if (index === to && mix === 0) return;
    if (mix > 0.5) from = to;                     /* interrupted mid-morph: carry on from wherever is closer */
    to = index;
    mix = 1e-4;
    ctx.setParam('attractor', ATTRACTORS[to].name);
    ctx.label({ kicker: 'Strange attractors — ' + ATTRACTORS[to].name, rule: ATTRACTORS[to].rule });
  }

  Lab.run({
    id: '04-strange',
    pixelRatio: { max: 1.5 },
    quality: { min: 0.3, start: 0.6 },
    controls: [
      { type: 'choice', key: 'attractor', label: 'Attractor', options: ATTRACTORS.map((a) => a.name), value: 'Lorenz' },
      { type: 'choice', key: 'palette', label: 'Light', options: Object.keys(PALETTES), value: 'Dusk' },
      { type: 'range', key: 'speed', label: 'Time', min: 0.1, max: 2.5, step: 0.05, value: 1 },
      { type: 'range', key: 'exposure', label: 'Exposure', min: 0.03, max: 0.9, step: 0.01, value: 0.22, format: (v) => v.toFixed(2) + ' s' },
    ],
    onParam(key, value, ctx) {
      if (key === 'attractor') {
        goTo(ctx, ATTRACTORS.findIndex((a) => a.name === value));
        tourClock = -20;
      }
    },
    keys: {
      n: (ctx) => { goTo(ctx, to + 1); tourClock = -20; },
    },
    init(ctx) {
      gl = ctx.gl;
      P.update = ctx.program(UPDATE, null, 'strange.update');
      P.line = ctx.program(LINE_FS, LINE_VS, 'strange.line');
      P.fade = ctx.program(FADE, null, 'strange.fade');
      P.develop = ctx.program(DEVELOP, null, 'strange.develop');
      post = ctx.post();
      side = 512;
      seed(ctx);
      cam = Lab.orbit(ctx, { yaw: 0.7, pitch: 0.3, dist: 2.75, minDist: 1.2, maxDist: 9, spin: 0.11 });
      ctx.label({ kicker: 'Strange attractors — Lorenz' });
    },
    resize(ctx) {
      if (!post.scene || post.scene.w !== ctx.w || post.scene.h !== ctx.h) {
        post.resize(ctx.w, ctx.h);
        if (film) film.dispose();
        film = ctx.double(ctx.w, ctx.h, { format: 'rgba16f' });
      }
    },
    reset(ctx) {
      seed(ctx);
    },
    frame(ctx) {
      const dt = Math.min(ctx.dt, 1 / 30), ptr = ctx.pointer;
      cam.update(dt);

      /* a click that was not a drag moves on to the next attractor */
      if (ptr.down) dragged += Math.abs(ptr.du) + Math.abs(ptr.dv);
      if (ptr.clicked) dragged = 0;
      if (ptr.released && dragged < 0.012) { goTo(ctx, to + 1); tourClock = -10; }

      tourClock += dt;
      if (ctx.idle > 4 && tourClock > 10.5) { tourClock = 0; goTo(ctx, to + 1); }

      if (mix > 0) {
        mix = Math.min(1, mix + dt / 2.6);
        if (mix >= 1) { from = to; mix = 0; }
      }
      const ease = mix * mix * (3 - 2 * mix);
      const rows = Math.max(16, Math.round(side * ctx.q));
      const flowU = { uA: from, uB: to, uMix: ease };

      gl.disable(gl.BLEND);
      state.write.bind();
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, 0, side, rows);
      P.update.use().set(Object.assign({ uState: state.read, uDt: dt * ctx.params.speed, uSeed: ++seeds }, flowU));
      ctx.tri();
      gl.disable(gl.SCISSOR_TEST);
      state.swap();

      const proj = M4.perspective((40 * Math.PI) / 180, ctx.aspect, 0.1, 50);
      /* nudge the subject right of centre so the caption has room */
      const shift = Lab.bare ? 0 : 0.28 * clamp(ctx.aspect - 1, 0, 1);
      const eye = cam.eye, r = [Math.cos(cam.yaw), 0, -Math.sin(cam.yaw)];
      const off = [-r[0] * shift, 0.05, -r[2] * shift];
      const view = M4.lookAt([eye[0] + off[0], eye[1] + off[1], eye[2] + off[2]], off, [0, 1, 0]);
      const pal = PALETTES[ctx.params.palette] || PALETTES.Dusk;

      /* the film: yesterday's light, a little fainter, plus this frame's segments */
      const tau = ctx.params.exposure;
      film.write.bind();
      P.fade.use().set({ uTex: film.read, uKeep: Math.exp(-dt / tau) });
      ctx.tri();
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      P.line.use().set(Object.assign({
        uState: state.read, uSide: side, uVP: M4.mul(proj, view), uRes: [ctx.w, ctx.h],
        uC0: srgb(pal[0]), uC1: srgb(pal[1]), uC2: srgb(pal[2]),
        uStreak: dt * ctx.params.speed, uDist: cam.dist,
        /* the film integrates light for about tau seconds, so each frame adds a 1/tau share */
        uGain: (0.19 / ctx.q) * (ctx.h / 768) * clamp(2.75 / cam.dist, 0.5, 2.2) * (1 - Math.exp(-dt / tau)),
      }, flowU));
      gl.drawArrays(gl.LINES, 0, side * rows * 2);
      gl.disable(gl.BLEND);
      film.swap();

      post.scene.bind();
      P.develop.use().set({ uFilm: film.read });
      ctx.tri();

      post.render({ strength: 0.7, threshold: 0.55, knee: 0.6, exposure: 1.0, vignette: 0.55, grain: 0.03 });
    },
  });
})();
