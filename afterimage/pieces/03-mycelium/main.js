/* 03 — Mycelium
   Physarum polycephalum, the slime mould that solves mazes, as a particle system
   (after Jeff Jones, 2010). Each agent knows four things: where it is, which way it faces,
   and what the trail smells like slightly to its left, ahead, and to its right.

     sense  → read the trail at three points in front of you
     turn   → towards the strongest
     step   → forward
     deposit→ leave a little trail where you land

   The trail blurs and fades each step. That is the whole program; the network is emergent.
   Agents live in a float texture and are updated by a fragment shader; they deposit by being
   drawn, one pixel each, into the trail map. Three strains keep to their own channel and avoid
   each other's, so three networks grow through one another. */
(function () {
  'use strict';
  const { glsl, clamp, lerp, srgb, TAU } = Lab;
  const H = glsl.HEAD;

  /*            sensor angle, turn angle, reach (px), step (px), fade per step */
  const STRAINS = {
    Veins: { sa: 22, ra: 45, so: 9, ss: 1.0, decay: 0.9 },
    Lace: { sa: 45, ra: 45, so: 22, ss: 1.5, decay: 0.93 },
    Coral: { sa: 34, ra: 14, so: 15, ss: 1.2, decay: 0.92 },
    Storm: { sa: 78, ra: 62, so: 6, ss: 2.2, decay: 0.86 },
  };
  const COLOURS = ['#3df2b4', '#ffae42', '#b06cff'];

  const UPDATE = H + glsl.HASH + `
uniform sampler2D uAgents, uTrail;
uniform vec2 uTrailSize, uPointer;
uniform float uSA, uRA, uSO, uSS, uSeed, uSpecies, uRepel, uPull, uAspect;
out vec4 o;
vec2 dir(float a) { return vec2(cos(a), sin(a)); }
float smell(vec2 p, vec3 w) {
  vec2 d = p - uPointer;
  d.x *= uAspect;
  return dot(textureLod(uTrail, p, 0.0).rgb, w) + uPull * exp(-dot(d, d) * 14.0);
}
void main() {
  ivec2 id = ivec2(gl_FragCoord.xy);
  vec4 a = texelFetch(uAgents, id, 0);
  int sp = int(floor(a.w * uSpecies));
  vec3 w = vec3(-uRepel);                     /* other strains smell bad */
  w[sp] = 1.0;
  vec2 px = 1.0 / uTrailSize;
  float F = smell(a.xy + dir(a.z) * uSO * px, w);
  float L = smell(a.xy + dir(a.z + uSA) * uSO * px, w);
  float R = smell(a.xy + dir(a.z - uSA) * uSO * px, w);
  float rnd = float(pcg(uint(id.x) + pcg(uint(id.y) + pcg(uint(uSeed))))) * (1.0 / 4294967296.0);
  float ang = a.z;
  if (F < L && F < R) ang += rnd < 0.5 ? uRA : -uRA;
  else if (L > F && L > R) ang += uRA;
  else if (R > F && R > L) ang -= uRA;
  ang += (rnd - 0.5) * 0.12;
  o = vec4(fract(a.xy + dir(ang) * uSS * px), ang, a.w);
}`;

  const DEPOSIT_VS = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uAgents;
uniform int uSide;
uniform vec2 uTrailSize;
uniform float uSpecies, uAmount;
out vec3 vC;
/* Each agent is one tiny triangle that covers exactly the centre of the pixel it stands on.
   (GL points would be the obvious choice, but Direct3D expands them through a geometry
   shader, which is several times slower on integrated graphics.) */
void main() {
  int id = gl_VertexID / 3, corner = gl_VertexID - id * 3;
  vec4 a = texelFetch(uAgents, ivec2(id % uSide, id / uSide), 0);
  vC = vec3(0.0);
  vC[int(floor(a.w * uSpecies))] = uAmount;
  vec2 off = corner == 0 ? vec2(0.05) : (corner == 1 ? vec2(1.9, 0.05) : vec2(0.05, 1.9));
  gl_Position = vec4((floor(a.xy * uTrailSize) + off) / uTrailSize * 2.0 - 1.0, 0.0, 1.0);
}`;
  const DEPOSIT_FS = H + `
in vec3 vC; out vec4 o;
void main() { o = vec4(vC, 0.0); }`;

  const DIFFUSE = H + `
uniform sampler2D uTrail; uniform vec2 uTexel; uniform float uDecay;
in vec2 vUv; out vec4 o;
void main() {
  vec2 h = uTexel * 0.5;                       /* four bilinear taps = a 3×3 tent blur */
  vec3 b = 0.25 * (texture(uTrail, vUv + vec2(-h.x, -h.y)).rgb + texture(uTrail, vUv + vec2(h.x, -h.y)).rgb
                 + texture(uTrail, vUv + vec2(-h.x, h.y)).rgb + texture(uTrail, vUv + vec2(h.x, h.y)).rgb);
  o = vec4(b * uDecay, 1.0);
}`;

  const SHOW = H + `
uniform sampler2D uTrail; uniform vec3 uC0, uC1, uC2; uniform float uGain;
in vec2 vUv; out vec4 o;
vec3 glow(float v, vec3 c) { return v * mix(c * 0.45, c + 0.22, v * v); }
void main() {
  vec3 v = 1.0 - exp(-texture(uTrail, vUv).rgb * uGain);
  vec2 q = vUv - 0.5;
  vec3 col = vec3(0.004, 0.011, 0.012) * (1.0 - dot(q, q));
  col += glow(v.r, uC0) + glow(v.g, uC1) + glow(v.b, uC2);
  o = vec4(col, 1.0);
}`;

  let gl, P = {}, post, agents, trail, side = 0, seedShape = 0;
  const cur = { sa: 22, ra: 45, so: 9, ss: 1, decay: 0.9 };
  let strainClock = 0, strainIndex = 0, steps = 0, lure = { u: 0.5, v: 0.5, pull: 0 };

  function seed(ctx) {
    const n = side * side, data = new Float32Array(n * 4), rnd = ctx.rand, a = ctx.aspect;
    const shape = seedShape++ % 3;
    for (let i = 0; i < n; i++) {
      let x, y, ang;
      const th = rnd() * TAU;
      if (shape === 0) {                      /* a ring, everyone facing the centre */
        const r = 0.34 + (rnd() - 0.5) * 0.05;
        x = 0.5 + (Math.cos(th) * r) / a; y = 0.5 + Math.sin(th) * r; ang = th + Math.PI;
      } else if (shape === 1) {               /* a disc, everyone facing out */
        const r = 0.2 * Math.sqrt(rnd());
        x = 0.5 + (Math.cos(th) * r) / a; y = 0.5 + Math.sin(th) * r; ang = th;
      } else {                                /* everywhere at once */
        x = rnd(); y = rnd(); ang = th;
      }
      data[i * 4] = x; data[i * 4 + 1] = y; data[i * 4 + 2] = ang; data[i * 4 + 3] = rnd();
    }
    if (agents) agents.dispose();
    agents = ctx.double(side, side, { format: 'rgba32f', filter: 'nearest', data });
    for (const t of [trail.read, trail.write]) {
      t.bind();
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
  }

  function applyStrain(ctx, name) {
    const s = STRAINS[name];
    ctx.setParam('strain', name);
    for (const k in s) ctx.setParam(k, s[k]);
  }

  function simulate(ctx) {
    const rad = Math.PI / 180;
    /* quality = how many agents are awake. The rest keep their place in the texture and simply
       sit out, so the count can follow the frame rate without reseeding the colony. */
    const rows = Math.max(16, Math.round(side * ctx.q));
    gl.disable(gl.BLEND);
    agents.write.bind();
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, side, rows);
    P.update.use().set({
      uAgents: agents.read, uTrail: trail.read, uTrailSize: [trail.w, trail.h],
      uSA: cur.sa * rad, uRA: cur.ra * rad, uSO: cur.so, uSS: cur.ss,
      uSeed: ++steps, uSpecies: ctx.params.species, uRepel: 0.9,
      uPointer: [lure.u, lure.v], uPull: lure.pull, uAspect: ctx.aspect,
    });
    ctx.tri();
    gl.disable(gl.SCISSOR_TEST);
    agents.swap();

    trail.read.bind();
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    P.deposit.use().set({ uAgents: agents.read, uSide: side, uTrailSize: [trail.w, trail.h], uSpecies: ctx.params.species, uAmount: 1 });
    gl.drawArrays(gl.TRIANGLES, 0, side * rows * 3);
    gl.disable(gl.BLEND);

    trail.write.bind();
    P.diffuse.use().set({ uTrail: trail.read, uTexel: trail.texel, uDecay: cur.decay });
    ctx.tri();
    trail.swap();
  }

  Lab.run({
    id: '03-mycelium',
    pixelRatio: { max: 1.25 },
    quality: { min: 0.3, start: 0.5 },
    controls: [
      { type: 'choice', key: 'strain', label: 'Strain', options: Object.keys(STRAINS), value: 'Veins' },
      { type: 'range', key: 'species', label: 'Colonies', min: 1, max: 3, step: 1, value: 3 },
      { type: 'range', key: 'sa', label: 'Sensor angle', min: 5, max: 110, step: 1, value: 22, format: (v) => Math.round(v) + '°' },
      { type: 'range', key: 'ra', label: 'Turn', min: 2, max: 90, step: 1, value: 45, format: (v) => Math.round(v) + '°' },
      { type: 'range', key: 'so', label: 'Reach', min: 2, max: 40, step: 0.5, value: 9, format: (v) => v.toFixed(1) + ' px' },
      { type: 'range', key: 'ss', label: 'Stride', min: 0.4, max: 3, step: 0.05, value: 1 },
      { type: 'range', key: 'decay', label: 'Memory', min: 0.7, max: 0.98, step: 0.005, value: 0.9, format: (v) => v.toFixed(3) },
      { type: 'button', label: 'Reseed', action: (ctx) => seed(ctx) },
    ],
    onParam(key, value, ctx) {
      if (key === 'strain') applyStrain(ctx, value);
      strainClock = -30;                         /* hands off: the visitor is driving */
    },
    keys: {
      1: (ctx) => { applyStrain(ctx, 'Veins'); strainClock = -30; },
      2: (ctx) => { applyStrain(ctx, 'Lace'); strainClock = -30; },
      3: (ctx) => { applyStrain(ctx, 'Coral'); strainClock = -30; },
      4: (ctx) => { applyStrain(ctx, 'Storm'); strainClock = -30; },
    },
    init(ctx) {
      gl = ctx.gl;
      P.update = ctx.program(UPDATE, null, 'mycelium.update');
      P.deposit = ctx.program(DEPOSIT_FS, DEPOSIT_VS, 'mycelium.deposit');
      P.diffuse = ctx.program(DIFFUSE, null, 'mycelium.diffuse');
      P.show = ctx.program(SHOW, null, 'mycelium.show');
      post = ctx.post();
      side = 640;
    },
    resize(ctx) {
      if (!post.scene || post.scene.w !== ctx.w || post.scene.h !== ctx.h) post.resize(ctx.w, ctx.h);
      /* the trail map follows the screen's shape, not its exact size, so a resolution change keeps the colony */
      const th = 640, tw = Math.round(th * ctx.aspect);
      if (!trail || Math.abs(trail.w / trail.h - ctx.aspect) > 0.02) {
        if (trail) trail.dispose();
        trail = ctx.double(tw, th, { format: 'rgba16f', wrap: 'repeat' });
        seed(ctx);
      }
    },
    reset: seed,
    frame(ctx) {
      const dt = ctx.dt, P0 = ctx.pointer, k = 1 - Math.exp(-dt * 1.4);
      for (const key in cur) cur[key] = lerp(cur[key], ctx.params[key], k);

      /* left alone, wander a slow lure around and drift from strain to strain */
      const auto = ctx.idle > 4;
      if (auto) {
        const t = ctx.t;
        lure.u = 0.5 + 0.36 * Math.sin(t * 0.21) * Math.cos(t * 0.13);
        lure.v = 0.5 + 0.3 * Math.sin(t * 0.17 + 1.3);
        lure.pull = lerp(lure.pull, 2.2, k);
        strainClock += dt;
        if (strainClock > 13) {
          strainClock = 0;
          strainIndex = (strainIndex + 1) % 3;      /* Storm is for the curious: it is not in the tour */
          applyStrain(ctx, Object.keys(STRAINS)[strainIndex]);
        }
      } else {
        lure.u = P0.u;
        lure.v = P0.v;
        lure.pull = lerp(lure.pull, P0.inside ? (P0.down ? -9 : 5) : 0, 1 - Math.exp(-dt * 6));
        if (strainClock > 0) strainClock = 0;
      }

      simulate(ctx);

      post.scene.bind();
      P.show.use().set({ uTrail: trail.read, uC0: srgb(COLOURS[0]), uC1: srgb(COLOURS[1]), uC2: srgb(COLOURS[2]), uGain: 0.1 });
      ctx.tri();
      post.render({ strength: 0.55, threshold: 0.6, knee: 0.5, exposure: 1.0, vignette: 0.5, grain: 0.03 });
    },
  });
})();
