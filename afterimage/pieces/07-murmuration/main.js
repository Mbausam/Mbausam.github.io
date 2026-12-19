/* 07 — Murmuration
   A few thousand starlings over a lake at dusk. Nobody leads. Each bird looks only at its
   seven nearest neighbours (the number field studies of real flocks arrived at) and

     · keeps a little distance from them        separation
     · turns to fly the way they fly            alignment
     · drifts towards where they are            cohesion
     · and gets away from the falcon            fear

   The simulation runs on the CPU with a spatial hash, so finding neighbours costs the same
   whether the flock is spread out or packed tight. Birds bank into their turns; a banked
   bird shows the viewer more wing, which is why dark bands ripple through a real flock.
   Each bird is drawn as a tiny elliptical splat whose shape is its projected wing and body,
   widened by one pixel of blur, so thousands of sub-pixel birds do not shimmer. */
(function () {
  'use strict';
  const { glsl, clamp, lerp, M4, TAU } = Lab;
  const H = glsl.HEAD;

  /* ── the flock ─────────────────────────────────────────── */

  const MAXN = 5000, K = 7;
  const R = 3.2, R2 = R * R;                   /* how far a bird looks, metres */
  const CROWD = 9;                             /* in a packed cell, a bird only takes in this many others */
  const SPEED = 11;
  const GX = -190, GY = 0, GZ = -215, NX = 119, NY = 28, NZ = 60, NCELL = NX * NY * NZ;

  const px = new Float32Array(MAXN), py = new Float32Array(MAXN), pz = new Float32Array(MAXN);
  const vx = new Float32Array(MAXN), vy = new Float32Array(MAXN), vz = new Float32Array(MAXN);
  const ax = new Float32Array(MAXN), ay = new Float32Array(MAXN), az = new Float32Array(MAXN);
  const roll = new Float32Array(MAXN), phase = new Float32Array(MAXN);
  const cellStart = new Int32Array(NCELL + 1), cursor = new Int32Array(NCELL), cellOf = new Int32Array(MAXN), order = new Int32Array(MAXN);
  const nbI = new Int32Array(K), nbD = new Float32Array(K);
  const inst = new Float32Array((MAXN + 1) * 9);

  const home = [0, 36, -112];                  /* where the flock wants to be; it wanders */
  const falcon = { x: 80, y: 70, z: -112, vx: 1, vy: 0, vz: 0, roll: 0, power: 0 };
  const centroid = [0, 36, -112];
  let now = 0;
  let count = 0, seed = 1234567, tick = 0, diveClock = 5, dive = -1, stoop = 0;

  function rnd() {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed >>> 8) / 16777216;
  }

  function spawn(i) {
    const th = rnd() * TAU, r = 40 * Math.cbrt(rnd()), h = (rnd() - 0.5) * 24;
    px[i] = home[0] + Math.cos(th) * r;
    py[i] = home[1] + h;
    pz[i] = home[2] + Math.sin(th) * r * 0.7;
    vx[i] = -Math.sin(th) * SPEED;
    vy[i] = (rnd() - 0.5) * 2;
    vz[i] = Math.cos(th) * SPEED;
    ax[i] = ay[i] = az[i] = 0;
    roll[i] = 0;
    phase[i] = rnd();
  }

  function buildGrid() {
    cellStart.fill(0);
    for (let i = 0; i < count; i++) {
      const cx = clamp(((px[i] - GX) / R) | 0, 0, NX - 1), cy = clamp(((py[i] - GY) / R) | 0, 0, NY - 1), cz = clamp(((pz[i] - GZ) / R) | 0, 0, NZ - 1);
      const c = (cz * NY + cy) * NX + cx;
      cellOf[i] = c;
      cellStart[c + 1]++;
    }
    for (let c = 0; c < NCELL; c++) cellStart[c + 1] += cellStart[c];
    cursor.set(cellStart.subarray(0, NCELL));
    for (let i = 0; i < count; i++) order[cursor[cellOf[i]]++] = i;
  }

  function steer(i, P) {
    const x = px[i], y = py[i], z = pz[i];
    const c = cellOf[i], cx = c % NX, cy = ((c / NX) | 0) % NY, cz = (c / (NX * NY)) | 0;
    let n = 0;
    for (let dz = -1; dz <= 1; dz++) {
      const zz = cz + dz;
      if (zz < 0 || zz >= NZ) continue;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = cy + dy;
        if (yy < 0 || yy >= NY) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = cx + dx;
          if (xx < 0 || xx >= NX) continue;
          const cc = (zz * NY + yy) * NX + xx;
          for (let k = cellStart[cc], e = Math.min(cellStart[cc + 1], k + CROWD); k < e; k++) {
            const j = order[k];
            if (j === i) continue;
            const ex = px[j] - x, ey = py[j] - y, ez = pz[j] - z, d2 = ex * ex + ey * ey + ez * ez;
            if (d2 >= R2) continue;
            /* keep the K nearest, sorted */
            let m;
            if (n < K) m = n++;
            else if (d2 < nbD[K - 1]) m = K - 1;
            else continue;
            while (m > 0 && nbD[m - 1] > d2) { nbD[m] = nbD[m - 1]; nbI[m] = nbI[m - 1]; m--; }
            nbD[m] = d2;
            nbI[m] = j;
          }
        }
      }
    }

    let fx = 0, fy = 0, fz = 0;
    if (n > 0) {
      let sx = 0, sy = 0, sz = 0, mx = 0, my = 0, mz = 0, qx = 0, qy = 0, qz = 0;
      for (let k = 0; k < n; k++) {
        const j = nbI[k], d = Math.sqrt(nbD[k]) + 1e-4;
        if (d < P.sepR) {
          const f = (1 - d / P.sepR) / d;
          sx += (x - px[j]) * f; sy += (y - py[j]) * f; sz += (z - pz[j]) * f;
        }
        mx += vx[j]; my += vy[j]; mz += vz[j];
        qx += px[j]; qy += py[j]; qz += pz[j];
      }
      const inv = 1 / n;
      fx = sx * P.sep + (mx * inv - vx[i]) * P.ali + (qx * inv - x) * P.coh;
      fy = sy * P.sep + (my * inv - vy[i]) * P.ali + (qy * inv - y) * P.coh;
      fz = sz * P.sep + (mz * inv - vz[i]) * P.ali + (qz * inv - z) * P.coh;
    }

    /* the roost: free inside an ellipsoid, pulled back with growing force outside it, with a slow swirl */
    const hx = x - home[0], hy = y - home[1], hz = z - home[2];
    const m = Math.sqrt((hx * hx) / 3000 + (hy * hy) / 280 + (hz * hz) / 1100);
    const pull = 0.02 + (m > 1 ? ((m - 1) / m) * 1.0 : 0);
    fx += -hx * pull + hz * 0.045;
    fy += -hy * pull * 1.6;
    fz += -hz * pull - hx * 0.045;
    if (y < 12) fy += (12 - y) * 3;

    /* the evening air: slow, large eddies that shear the flock and fold it over itself */
    fx += 3.4 * Math.sin(0.052 * z + 0.61 * now) + 2.2 * Math.cos(0.085 * y - 0.43 * now);
    fy += 1.5 * Math.sin(0.047 * x + 0.52 * now + 1.3);
    fz += 3.0 * Math.cos(0.043 * x - 0.47 * now) + 1.8 * Math.sin(0.09 * y + 0.33 * now);

    /* the falcon */
    const gx = x - falcon.x, gy = y - falcon.y, gz = z - falcon.z, g2 = gx * gx + gy * gy + gz * gz;
    const fr = P.fearR * (1 + stoop * 0.9);
    if (g2 < fr * fr) {
      const g = Math.sqrt(g2) + 1e-3, s = 1 - g / fr, f = (P.fear * (1 + stoop * 2.5) * s * s * falcon.power) / g;
      fx += gx * f; fy += gy * f * 0.7; fz += gz * f;
    }

    fx += (rnd() - 0.5) * 7; fy += (rnd() - 0.5) * 4; fz += (rnd() - 0.5) * 7;
    const a2 = fx * fx + fy * fy + fz * fz;
    if (a2 > 1600) { const s = 40 / Math.sqrt(a2); fx *= s; fy *= s; fz *= s; }
    ax[i] = fx; ay[i] = fy; az[i] = fz;
  }

  function simulate(dt, P) {
    buildGrid();
    /* thinking is the expensive part, so each bird reconsiders on every third frame (20 times a second) */
    for (let i = tick++ % 3; i < count; i += 3) steer(i, P);

    let sx = 0, sy = 0, sz = 0;
    const turn = Math.min(1, dt * 5), settle = Math.min(1, dt * 2.5);
    for (let i = 0; i < count; i++) {
      let ux = vx[i] + ax[i] * dt, uy = vy[i] + ay[i] * dt, uz = vz[i] + az[i] * dt;
      const sp = Math.sqrt(ux * ux + uy * uy + uz * uz) + 1e-6, k = 1 + (SPEED / sp - 1) * settle;
      ux *= k; uy *= k; uz *= k;
      vx[i] = ux; vy[i] = uy; vz[i] = uz;
      px[i] += ux * dt; py[i] += uy * dt; pz[i] += uz * dt;
      /* bank into the turn: sideways acceleration tips the wings */
      const hl = Math.sqrt(ux * ux + uz * uz) + 1e-6, lat = (ax[i] * -uz + az[i] * ux) / hl;
      roll[i] += (clamp(lat * 0.085, -1.35, 1.35) - roll[i]) * turn;
      sx += px[i]; sy += py[i]; sz += pz[i];
    }
    if (count) { centroid[0] = sx / count; centroid[1] = sy / count; centroid[2] = sz / count; }
  }

  /* ── shaders ───────────────────────────────────────────── */

  /* the sky, its clouds and the far shore: static, so painted once per resize */
  const SKY = H + glsl.HASH + glsl.NOISE + `
uniform vec2 uRes; uniform mat3 uCam; uniform float uTan;
in vec2 vUv; out vec4 o;
void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 d = normalize(uCam * vec3(ndc.x * uTan * uRes.x / uRes.y, ndc.y * uTan, 1.0));
  float el = asin(clamp(d.y, -1.0, 1.0)), az = atan(d.x, -d.z);

  vec3 c = mix(vec3(1.25, 0.6, 0.24), vec3(0.95, 0.36, 0.3), smoothstep(0.0, 0.11, el));
  c = mix(c, vec3(0.36, 0.2, 0.42), smoothstep(0.05, 0.3, el));
  c = mix(c, vec3(0.05, 0.065, 0.17), smoothstep(0.2, 0.72, el));

  vec3 sun = normalize(vec3(-0.44, -0.012, -1.0));
  float sd = max(dot(d, sun), 0.0);
  c += vec3(1.0, 0.42, 0.14) * (pow(sd, 5.0) * 0.5 + pow(sd, 40.0) * 1.2 + pow(sd, 600.0) * 6.0);

  /* high streaks of cloud, lit from underneath by a sun that has already set for us */
  vec2 p = d.xz / (d.y + 0.1);
  float cl = fbm(vec2(p.x * 0.55 + 4.0, p.y * 2.3)) * 0.65 + fbm(vec2(p.x * 1.7, p.y * 6.0 + 9.0)) * 0.35;
  float cover = smoothstep(0.5, 0.74, cl) * smoothstep(0.02, 0.16, el) * 0.85;
  vec3 lit = mix(vec3(0.16, 0.1, 0.2), vec3(1.5, 0.5, 0.32), pow(sd, 3.0) * smoothstep(0.5, 0.05, el));
  c = mix(c, lit, cover);

  /* hills in the haze, then the far tree line */
  float hill = 0.012 + 0.028 * vnoise(vec2(az * 5.0 + 2.0, 1.0)) + 0.008 * vnoise(vec2(az * 23.0, 4.0));
  c = mix(c, vec3(0.2, 0.1, 0.17), smoothstep(hill, hill - 0.004, el) * 0.82);
  float trees = 0.006 + 0.011 * vnoise(vec2(az * 90.0, 7.0)) + 0.012 * pow(vnoise(vec2(az * 31.0, 2.0)), 3.0) + 0.004 * vnoise(vec2(az * 340.0, 3.0));
  c = mix(c, vec3(0.012, 0.01, 0.02), smoothstep(trees, trees - 0.0018, el));
  o = vec4(c, 1.0);
}`;

  const COPY = H + `
uniform sampler2D uTex;
in vec2 vUv; out vec4 o;
void main() { o = texture(uTex, vUv); }`;

  const BIRD_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aVel;
layout(location = 2) in vec3 aMisc;          /* roll, wingbeat phase, size */
uniform mat4 uVP;
uniform vec2 uRes;
uniform float uTime;
out vec2 vD;
flat out vec3 vWing, vBody;                  /* inverse covariance of each splat: xx, xy, yy */
flat out vec2 vAmp;

void splat(mat2 S, out vec3 conic, out float amp) {
  float det0 = max(S[0][0] * S[1][1] - S[0][1] * S[1][0], 0.0);
  S[0][0] += 0.34; S[1][1] += 0.34;          /* one pixel's worth of blur keeps tiny birds from flickering */
  float det = S[0][0] * S[1][1] - S[0][1] * S[1][0];
  conic = vec3(S[1][1], -S[0][1], S[0][0]) / det;
  amp = sqrt(det0 / det);                    /* same total darkness, spread over a larger footprint */
}

void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vec3 f = normalize(aVel);
  vec3 s0 = normalize(cross(f, vec3(0.0, 1.0, 0.0))), u0 = cross(s0, f);
  vec3 side = s0 * cos(aMisc.x) + u0 * sin(aMisc.x);
  float flap = sin(uTime * 31.0 + aMisc.y * 6.2832);
  vec3 wing = side * (0.62 + 0.16 * flap) * aMisc.z, body = f * 0.4 * aMisc.z;

  vec4 c = uVP * vec4(aPos, 1.0), cb = uVP * vec4(aPos + body, 1.0), cw = uVP * vec4(aPos + wing, 1.0);
  vec2 pc = c.xy / c.w;
  vec2 a = (cb.xy / cb.w - pc) * uRes * 0.5, b = (cw.xy / cw.w - pc) * uRes * 0.5;   /* half-length and half-span in pixels */

  mat2 A = mat2(a.x * a.x, a.x * a.y, a.x * a.y, a.y * a.y), B = mat2(b.x * b.x, b.x * b.y, b.x * b.y, b.y * b.y);
  float ampWing, ampBody;
  splat(B * 0.25 + A * 0.05, vWing, ampWing);
  splat(A * 0.25 + B * 0.03, vBody, ampBody);
  vAmp = vec2(ampWing, ampBody);

  float ext = 3.0 * sqrt(max(dot(a, a), dot(b, b)) * 0.25 + 0.34);
  vD = corner * ext;
  gl_Position = vec4(pc + vD * 2.0 / uRes, 0.0, 1.0);
}`;
  const BIRD_FS = H + `
in vec2 vD;
flat in vec3 vWing, vBody;
flat in vec2 vAmp;
out vec4 o;
void main() {
  float w = vAmp.x * exp(-0.5 * (vWing.x * vD.x * vD.x + 2.0 * vWing.y * vD.x * vD.y + vWing.z * vD.y * vD.y));
  float b = vAmp.y * exp(-0.5 * (vBody.x * vD.x * vD.x + 2.0 * vBody.y * vD.x * vD.y + vBody.z * vD.y * vD.y));
  o = vec4(0.006, 0.005, 0.012, 1.0 - (1.0 - min(w * 1.25, 1.0)) * (1.0 - min(b * 1.25, 1.0)));
}`;

  /* everything above the waterline is mirrored below it, rippled; then the reeds in front */
  const LAKE = H + glsl.HASH + glsl.NOISE + `
uniform sampler2D uScene;
uniform float uHorizon, uTime, uAspect;
in vec2 vUv; out vec4 o;

float reeds(vec2 uv, float n, float tall, float seedOff) {
  float m = 0.0, cell = floor(uv.x * n);
  for (int k = -2; k <= 2; k++) {
    float id = cell + float(k);
    float r1 = hash21(vec2(id, seedOff)), r2 = hash21(vec2(id, seedOff + 7.0)), r3 = hash21(vec2(id, seedOff + 13.0));
    float x0 = (id + r1) / n;
    float edge = abs(x0 * 2.0 - 1.0);
    float h = tall * (0.35 + 0.65 * r2) * (0.3 + 0.7 * edge * edge);            /* taller towards the corners */
    float f = uv.y / h;
    if (f > 1.0) continue;
    float lean = (r3 - 0.5) * 0.05 + 0.006 * sin(uTime * 0.9 + x0 * 21.0 + r1 * 6.0);
    float cx = x0 + lean * f * f;
    float wd = 0.0011 * (1.0 - 0.8 * f) + (r3 > 0.62 ? 0.0024 * smoothstep(0.78, 0.84, f) * smoothstep(1.0, 0.94, f) : 0.0);
    m = max(m, smoothstep(wd, wd * 0.45, abs(uv.x - cx) * (0.6 + 0.4 * uAspect / 1.78)));
  }
  return m;
}

void main() {
  vec2 uv = vUv;
  vec3 col;
  if (uv.y >= uHorizon) {
    col = texture(uScene, uv).rgb;
  } else {
    float near = (uHorizon - uv.y) / uHorizon;                                   /* 0 at the far shore, 1 at our feet */
    vec2 wp = vec2((uv.x - 0.5) * uAspect, 1.0) / (near + 0.06);                 /* a point on the water plane */
    float n1 = vnoise(vec2(wp.x * 2.2, wp.y * 9.0 + uTime * 0.55)), n2 = vnoise(vec2(wp.x * 7.0 + 3.0, wp.y * 24.0 - uTime * 0.8));
    float n = (n1 - 0.5) * 0.7 + (n2 - 0.5) * 0.3;
    vec2 ruv = vec2(uv.x + n * 0.02 * (0.25 + near), 2.0 * uHorizon - uv.y + n * 0.07 * near);
    col = texture(uScene, clamp(ruv, vec2(0.0, uHorizon + 0.002), vec2(1.0, 0.999))).rgb;
    col *= mix(vec3(0.86, 0.84, 0.92), vec3(0.3, 0.3, 0.42), smoothstep(0.0, 1.0, near));
    col += vec3(0.02, 0.012, 0.02) * (1.0 - near);
  }
  if (uv.y < 0.275) {
    float r = max(reeds(uv, 150.0, 0.2, 1.0) * 0.82, reeds(uv, 95.0, 0.27, 5.0));
    col = mix(col, vec3(0.008, 0.007, 0.014), r);
  }
  o = vec4(col, 1.0);
}`;

  let gl, P = {}, post, sky = null, scene = null, vao, vbo;
  const cam = { eye: [0, 1.7, 0], target: [0, 29, -112], fov: (50 * Math.PI) / 180 };
  let R3 = [1, 0, 0], U3 = [0, 1, 0], F3 = [0, 0, -1], tanF = 1, horizon = 0.25;

  function camera() {
    const e = cam.eye, t = cam.target;
    let f = [t[0] - e[0], t[1] - e[1], t[2] - e[2]];
    const fl = Math.hypot(f[0], f[1], f[2]);
    f = f.map((v) => v / fl);
    let r = [-f[2], 0, f[0]];
    const rl = Math.hypot(r[0], r[2]);
    r = r.map((v) => v / rl);
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    R3 = r; U3 = u; F3 = f;
    tanF = Math.tan(cam.fov / 2);
    horizon = 0.5 - (0.5 * (f[1] / Math.hypot(f[0], f[2]))) / tanF;
  }

  /* where on the flock's plane is the pointer? */
  function unproject(ctx, u, v, depthZ) {
    const nx = (u * 2 - 1) * tanF * ctx.aspect, ny = (v * 2 - 1) * tanF;
    const d = [F3[0] + R3[0] * nx + U3[0] * ny, F3[1] + R3[1] * nx + U3[1] * ny, F3[2] + R3[2] * nx + U3[2] * ny];
    const t = (depthZ - cam.eye[2]) / d[2];
    return [cam.eye[0] + d[0] * t, cam.eye[1] + d[1] * t, depthZ];
  }

  function reset(ctx) {
    seed = ctx.capture ? 1234567 : (Math.random() * 1e9) | 0;
    for (let i = 0; i < MAXN; i++) spawn(i);
    tick = 0;
  }

  Lab.run({
    id: '07-murmuration',
    pixelRatio: { max: 1.5 },
    quality: { min: 0.35, start: 0.7 },
    controls: [
      { type: 'range', key: 'ali', label: 'Alignment', min: 0, max: 6, step: 0.05, value: 2.4 },
      { type: 'range', key: 'coh', label: 'Cohesion', min: 0, max: 3, step: 0.05, value: 0.55 },
      { type: 'range', key: 'sep', label: 'Separation', min: 0, max: 60, step: 1, value: 11 },
      { type: 'range', key: 'fear', label: 'Fear', min: 0, max: 400, step: 5, value: 210 },
      { type: 'button', label: 'Scatter', action: reset },
    ],
    init(ctx) {
      gl = ctx.gl;
      P.sky = ctx.program(SKY, null, 'murmuration.sky');
      P.copy = ctx.program(COPY, null, 'murmuration.copy');
      P.bird = ctx.program(BIRD_FS, BIRD_VS, 'murmuration.bird');
      P.lake = ctx.program(LAKE, null, 'murmuration.lake');
      post = ctx.post();

      vao = gl.createVertexArray();
      vbo = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, inst.byteLength, gl.DYNAMIC_DRAW);
      for (let a = 0; a < 3; a++) {
        gl.enableVertexAttribArray(a);
        gl.vertexAttribPointer(a, 3, gl.FLOAT, false, 36, a * 12);
        gl.vertexAttribDivisor(a, 1);
      }
      gl.bindVertexArray(null);
      camera();
      reset(ctx);
      ctx.canvas.style.cursor = 'none';        /* the falcon is the cursor */
    },
    resize(ctx) {
      if (post.scene && post.scene.w === ctx.w && post.scene.h === ctx.h) return;
      post.resize(ctx.w, ctx.h);
      if (sky) { sky.dispose(); scene.dispose(); }
      sky = ctx.target(ctx.w, ctx.h, { format: 'rgba16f' });
      scene = ctx.target(ctx.w, ctx.h, { format: 'rgba16f' });
      sky.bind();
      gl.disable(gl.BLEND);
      P.sky.use().set({ uRes: [ctx.w, ctx.h], uCam: [R3[0], R3[1], R3[2], U3[0], U3[1], U3[2], F3[0], F3[1], F3[2]], uTan: tanF });
      ctx.tri();
    },
    reset,
    frame(ctx) {
      const dt = Math.min(ctx.dt, 1 / 30), t = ctx.t, ptr = ctx.pointer;
      count = Math.round(MAXN * ctx.q);

      /* the roost drifts, so the flock is always on its way somewhere */
      now = t;
      home[0] = 48 * Math.sin(t * 0.17) + 12 * Math.sin(t * 0.41 + 1);
      home[1] = 37 + 9 * Math.sin(t * 0.23 + 2);
      home[2] = -112 + 22 * Math.sin(t * 0.13 + 0.5);

      /* the falcon: the pointer if there is one, otherwise it hunts on its own schedule */
      let tx, ty, tz;
      if (ctx.idle < 4 && ptr.inside) {
        [tx, ty, tz] = unproject(ctx, ptr.u, Math.max(ptr.v, horizon + 0.02), centroid[2]);
        tx += 5 * Math.cos(t * 1.7); ty += 3 * Math.sin(t * 1.7);                 /* it never quite hovers */
        falcon.power = lerp(falcon.power, 1, dt * 4);
        if (ptr.clicked) stoop = 1;
        dive = -1;
        diveClock = 4;
      } else {
        diveClock -= dt;
        if (dive < 0 && diveClock < 0) { dive = 0; diveClock = 7 + rnd() * 5; if (rnd() < 0.5) stoop = 1; }
        if (dive >= 0) {
          dive += dt / 3.2;
          const s = dive * 2 - 1, side = diveClock > 9.5 ? -1 : 1;                  /* a pass straight through the middle */
          tx = centroid[0] + side * s * 90; ty = centroid[1] + 30 * s * s - 3; tz = centroid[2] + 10 * s;
          falcon.power = lerp(falcon.power, 1, dt * 3);
          if (dive >= 1) dive = -1;
        } else {
          tx = centroid[0] + 105 * Math.cos(t * 0.31); ty = centroid[1] + 44; tz = centroid[2] + 45 * Math.sin(t * 0.31);
          falcon.power = lerp(falcon.power, 0, dt * 2);
        }
      }
      const k = 1 - Math.exp(-dt * 5), ox = falcon.x, oy = falcon.y, oz = falcon.z;
      falcon.x = lerp(falcon.x, tx, k); falcon.y = lerp(falcon.y, ty, k); falcon.z = lerp(falcon.z, tz, k);
      const fvx = (falcon.x - ox) / dt, fvy = (falcon.y - oy) / dt, fvz = (falcon.z - oz) / dt;
      if (Math.hypot(fvx, fvy, fvz) > 0.5) {
        const hl = Math.hypot(falcon.vx, falcon.vz) + 1e-6, turn = (fvx - falcon.vx) * -falcon.vz + (fvz - falcon.vz) * falcon.vx;
        falcon.roll = lerp(falcon.roll, clamp((turn / hl) * 0.06, -1.2, 1.2), k);
        falcon.vx = lerp(falcon.vx, fvx, k); falcon.vy = lerp(falcon.vy, fvy, k); falcon.vz = lerp(falcon.vz, fvz, k);
      }
      stoop = Math.max(0, stoop - dt * 1.4);

      simulate(dt, { sep: ctx.params.sep, sepR: 1.3, ali: ctx.params.ali, coh: ctx.params.coh, fear: ctx.params.fear, fearR: 30 });

      for (let i = 0, o = 0; i < count; i++, o += 9) {
        inst[o] = px[i]; inst[o + 1] = py[i]; inst[o + 2] = pz[i];
        inst[o + 3] = vx[i]; inst[o + 4] = vy[i]; inst[o + 5] = vz[i];
        inst[o + 6] = roll[i]; inst[o + 7] = phase[i]; inst[o + 8] = 0.62 + 0.3 * phase[i];
      }
      const o = count * 9;
      inst[o] = falcon.x; inst[o + 1] = falcon.y; inst[o + 2] = falcon.z;
      inst[o + 3] = falcon.vx; inst[o + 4] = falcon.vy; inst[o + 5] = falcon.vz;
      inst[o + 6] = falcon.roll; inst[o + 7] = 0.3; inst[o + 8] = 2.6;

      /* sky → birds on top → mirrored into the lake → finishing */
      gl.disable(gl.BLEND);
      scene.bind();
      P.copy.use().set({ uTex: sky });
      ctx.tri();

      const VP = M4.mul(M4.perspective(cam.fov, ctx.aspect, 1, 800), M4.lookAt(cam.eye, cam.target, [0, 1, 0]));
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      P.bird.use().set({ uVP: VP, uRes: [ctx.w, ctx.h], uTime: t });
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, inst, 0, (count + 1) * 9);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count + 1);
      gl.disable(gl.BLEND);

      post.scene.bind();
      P.lake.use().set({ uScene: scene, uHorizon: horizon, uTime: t, uAspect: ctx.aspect });
      ctx.tri();
      post.render({ strength: 0.3, threshold: 0.9, knee: 0.6, exposure: 0.95, vignette: 0.42, grain: 0.03 });
    },
  });
})();
