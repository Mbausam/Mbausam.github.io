/* Afterimage — shared runtime.
   One classic script (no modules, no build step) so every piece opens straight from disk.

   Lab.run({ id, init, frame, resize, ... }) gives a piece:
     · a WebGL2 context and small helpers for programs, render targets and bloom
     · a clock that is real-time on screen and frame-stepped under ?capture (for recording)
     · resolution that adapts to the machine, so a weak GPU drops pixels instead of frames
     · unified mouse / touch input, an idle timer for autopilot, keyboard shortcuts
     · the on-screen label, navigation and tuning panel
*/
(function () {
  'use strict';

  const SITE = window.AFTERIMAGE || { name: 'Afterimage', pieces: [] };
  const qs = new URLSearchParams(location.search);
  const CAPTURE = qs.has('capture');
  const BARE = CAPTURE || qs.has('bare');

  const Lab = (window.Lab = { capture: CAPTURE, bare: BARE });

  /* ── maths ─────────────────────────────────────────────────────────── */

  const TAU = Math.PI * 2;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  /* '#rrggbb' in sRGB → linear-light [r, g, b] */
  function srgb(hex) {
    const n = parseInt(hex.replace('#', ''), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.pow(c / 255, 2.2));
  }

  const M4 = {
    perspective(fovy, aspect, near, far) {
      const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
      return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
    },
    lookAt(e, c, u) {
      let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2];
      let l = 1 / Math.hypot(zx, zy, zz); zx *= l; zy *= l; zz *= l;
      let xx = u[1] * zz - u[2] * zy, xy = u[2] * zx - u[0] * zz, xz = u[0] * zy - u[1] * zx;
      l = 1 / Math.hypot(xx, xy, xz); xx *= l; xy *= l; xz *= l;
      const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
      return new Float32Array([
        xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
        -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1,
      ]);
    },
    mul(a, b) {
      const o = new Float32Array(16);
      for (let c = 0; c < 4; c++)
        for (let r = 0; r < 4; r++)
          o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      return o;
    },
  };

  Object.assign(Lab, { TAU, clamp, lerp, smooth, rng, srgb, M4, site: SITE });

  /* ── GLSL building blocks ──────────────────────────────────────────── */

  const glsl = (Lab.glsl = {});
  glsl.HEAD = '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\n';
  /* one oversized triangle covering the viewport; vUv runs 0..1 */
  glsl.VERT = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
  glsl.HASH = `
uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
float hash11(float p) { return float(pcg(uint(int(floor(p))))) * (1.0 / 4294967296.0); }
float hash21(vec2 p) { ivec2 q = ivec2(floor(p)); return float(pcg(uint(q.x) + pcg(uint(q.y)))) * (1.0 / 4294967296.0); }
float hash31(vec3 p) { ivec3 q = ivec3(floor(p)); return float(pcg(uint(q.x) + pcg(uint(q.y) + pcg(uint(q.z))))) * (1.0 / 4294967296.0); }
vec2 hash22(vec2 p) { ivec2 q = ivec2(floor(p)); uint h = pcg(uint(q.x) + pcg(uint(q.y))); return vec2(float(h), float(pcg(h))) * (1.0 / 4294967296.0); }
vec3 hash33(vec3 p) { ivec3 q = ivec3(floor(p)); uint h = pcg(uint(q.x) + pcg(uint(q.y) + pcg(uint(q.z)))); uint h2 = pcg(h); return vec3(float(h), float(h2), float(pcg(h2))) * (1.0 / 4294967296.0); }
`;
  glsl.NOISE = `
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1, 0, 0)), f.x), mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), f.x), mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.3; a *= 0.5; }
  return s;
}
`;
  /* tone curve + a pinch of noise so dark gradients never band on an 8-bit screen */
  glsl.FINISH = `
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 toScreen(vec3 linearColor, vec2 fragCoord, float t) {
  vec3 c = pow(max(linearColor, 0.0), vec3(1.0 / 2.2));
  ivec2 q = ivec2(fragCoord);
  uint h = pcg(uint(q.x) + pcg(uint(q.y) + pcg(uint(int(t * 60.0)))));
  return c + (float(h) * (1.0 / 4294967296.0) - 0.5) * (1.5 / 255.0);
}
`;

  /* ── WebGL helpers ─────────────────────────────────────────────────── */

  function compile(gl, type, src, label) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(s) || 'unknown error';
      const m = /ERROR: \d+:(\d+)/.exec(log);
      const lines = src.split('\n');
      let around = '';
      if (m) {
        const n = +m[1];
        around = lines.slice(Math.max(0, n - 3), n + 2).map((l, i) => `${Math.max(1, n - 2) + i}: ${l}`).join('\n');
      }
      throw new Error(`Shader "${label}" failed to compile.\n${log}\n${around}`);
    }
    return s;
  }

  function makeProgram(gl, vs, fs, label) {
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, vs, label + '.vert'));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, fs, label + '.frag'));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(`Program "${label}" failed to link.\n${gl.getProgramInfoLog(prog)}`);
    }
    const U = {};
    gl.useProgram(prog);
    let units = 0;
    const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(prog, i);
      const u = { loc: gl.getUniformLocation(prog, info.name), type: info.type, size: info.size };
      if (info.type === gl.SAMPLER_2D) {
        u.unit = units++;
        gl.uniform1i(u.loc, u.unit);
      }
      U[info.name.replace(/\[0\]$/, '')] = u;
    }
    const api = {
      prog,
      use() {
        gl.useProgram(prog);
        return api;
      },
      /* set({ uName: value }) — type comes from the shader, textures bind themselves */
      set(values) {
        for (const k in values) {
          const u = U[k];
          if (!u) continue;
          const v = values[k];
          switch (u.type) {
            case gl.FLOAT: if (u.size > 1) gl.uniform1fv(u.loc, v); else gl.uniform1f(u.loc, v); break;
            case gl.FLOAT_VEC2: gl.uniform2fv(u.loc, v); break;
            case gl.FLOAT_VEC3: gl.uniform3fv(u.loc, v); break;
            case gl.FLOAT_VEC4: gl.uniform4fv(u.loc, v); break;
            case gl.INT: case gl.BOOL: gl.uniform1i(u.loc, v); break;
            case gl.INT_VEC2: gl.uniform2iv(u.loc, v); break;
            case gl.FLOAT_MAT3: gl.uniformMatrix3fv(u.loc, false, v); break;
            case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.loc, false, v); break;
            case gl.SAMPLER_2D:
              gl.activeTexture(gl.TEXTURE0 + u.unit);
              gl.bindTexture(gl.TEXTURE_2D, v && v.tex ? v.tex : v);
              break;
          }
        }
        return api;
      },
    };
    return api;
  }

  const FORMATS = (gl) => ({
    rgba8: [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE],
    rgba16f: [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT],
    rg16f: [gl.RG16F, gl.RG, gl.HALF_FLOAT],
    r16f: [gl.R16F, gl.RED, gl.HALF_FLOAT],
    rgba32f: [gl.RGBA32F, gl.RGBA, gl.FLOAT],
    rg32f: [gl.RG32F, gl.RG, gl.FLOAT],
    r32f: [gl.R32F, gl.RED, gl.FLOAT],
  });

  function makeTarget(gl, w, h, opt) {
    const o = Object.assign({ format: 'rgba16f', filter: 'linear', wrap: 'clamp', data: null }, opt);
    const [internal, format, type] = FORMATS(gl)[o.format];
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const f = o.filter === 'nearest' ? gl.NEAREST : gl.LINEAR;
    const wr = o.wrap === 'repeat' ? gl.REPEAT : o.wrap === 'mirror' ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wr);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wr);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, o.data);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (!o.data) {
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    return {
      tex, fbo, w, h,
      texel: [1 / w, 1 / h],
      bind() {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.viewport(0, 0, w, h);
      },
      dispose() {
        gl.deleteTexture(tex);
        gl.deleteFramebuffer(fbo);
      },
    };
  }

  function makeDouble(gl, w, h, opt) {
    const d = {
      read: makeTarget(gl, w, h, opt),
      write: makeTarget(gl, w, h, opt),
      w, h,
      texel: [1 / w, 1 / h],
      swap() {
        const t = d.read;
        d.read = d.write;
        d.write = t;
      },
      dispose() {
        d.read.dispose();
        d.write.dispose();
      },
    };
    return d;
  }

  /* ── bloom + finishing pass ────────────────────────────────────────── */

  function makePost(ctx, opt) {
    const gl = ctx.gl;
    const levels = (opt && opt.levels) || 5;
    const H = glsl.HEAD;
    const pre = ctx.program(H + `
uniform sampler2D uTex; uniform vec2 uTexel; uniform float uThreshold, uKnee;
in vec2 vUv; out vec4 o;
void main() {
  vec3 c = 0.25 * (texture(uTex, vUv + uTexel * vec2(-1, -1)).rgb + texture(uTex, vUv + uTexel * vec2(1, -1)).rgb
                 + texture(uTex, vUv + uTexel * vec2(-1, 1)).rgb + texture(uTex, vUv + uTexel * vec2(1, 1)).rgb);
  c = min(c, vec3(64.0));
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1e-4);
  o = vec4(c * max(soft, br - uThreshold) / max(br, 1e-4), 1.0);
}`, null, 'bloom.pre');
    const down = ctx.program(H + `
uniform sampler2D uTex; uniform vec2 uTexel;
in vec2 vUv; out vec4 o;
void main() {
  vec3 s = texture(uTex, vUv).rgb * 4.0;
  s += texture(uTex, vUv + uTexel).rgb + texture(uTex, vUv - uTexel).rgb;
  s += texture(uTex, vUv + vec2(uTexel.x, -uTexel.y)).rgb + texture(uTex, vUv - vec2(uTexel.x, -uTexel.y)).rgb;
  o = vec4(s * 0.125, 1.0);
}`, null, 'bloom.down');
    const up = ctx.program(H + `
uniform sampler2D uTex; uniform vec2 uTexel;
in vec2 vUv; out vec4 o;
void main() {
  vec2 h = uTexel * 0.5;
  vec3 s = texture(uTex, vUv + vec2(-2.0 * h.x, 0)).rgb + texture(uTex, vUv + vec2(2.0 * h.x, 0)).rgb
         + texture(uTex, vUv + vec2(0, 2.0 * h.y)).rgb + texture(uTex, vUv + vec2(0, -2.0 * h.y)).rgb;
  s += 2.0 * (texture(uTex, vUv + vec2(-h.x, h.y)).rgb + texture(uTex, vUv + vec2(h.x, h.y)).rgb
            + texture(uTex, vUv + vec2(h.x, -h.y)).rgb + texture(uTex, vUv + vec2(-h.x, -h.y)).rgb);
  o = vec4(s / 12.0, 1.0);
}`, null, 'bloom.up');
    const comp = ctx.program(H + glsl.HASH + glsl.FINISH + `
uniform sampler2D uScene, uBloom;
uniform float uStrength, uExposure, uVignette, uGrain, uTime;
in vec2 vUv; out vec4 o;
void main() {
  vec3 c = texture(uScene, vUv).rgb + texture(uBloom, vUv).rgb * uStrength;
  vec2 q = vUv - 0.5;
  c *= uExposure * (1.0 - uVignette * smoothstep(0.1, 0.95, dot(q, q) * 2.0));
  c = aces(c);
  vec3 s = toScreen(c, gl_FragCoord.xy, uTime);
  s += (hash21(gl_FragCoord.xy + fract(uTime) * 311.0) - 0.5) * uGrain;
  o = vec4(s, 1.0);
}`, null, 'bloom.comp');

    const post = { scene: null, mips: [] };
    post.resize = function (w, h) {
      if (post.scene) post.scene.dispose();
      post.mips.forEach((m) => m.dispose());
      post.scene = makeTarget(gl, w, h, { format: 'rgba16f' });
      post.mips = [];
      let mw = w, mh = h;
      for (let i = 0; i < levels; i++) {
        mw = Math.max(2, mw >> 1);
        mh = Math.max(2, mh >> 1);
        post.mips.push(makeTarget(gl, mw, mh, { format: 'rgba16f' }));
      }
    };
    post.render = function (o) {
      const s = Object.assign({ strength: 0.6, threshold: 0.8, knee: 0.5, exposure: 1, vignette: 0.35, grain: 0.03 }, o);
      const m = post.mips;
      gl.disable(gl.BLEND);
      m[0].bind();
      pre.use().set({ uTex: post.scene, uTexel: post.scene.texel, uThreshold: s.threshold, uKnee: s.knee });
      ctx.tri();
      down.use();
      for (let i = 1; i < m.length; i++) {
        m[i].bind();
        down.set({ uTex: m[i - 1], uTexel: m[i - 1].texel });
        ctx.tri();
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      up.use();
      for (let i = m.length - 1; i > 0; i--) {
        m[i - 1].bind();
        up.set({ uTex: m[i], uTexel: m[i].texel });
        ctx.tri();
      }
      gl.disable(gl.BLEND);
      ctx.screen();
      comp.use().set({
        uScene: post.scene, uBloom: m[0], uStrength: s.strength, uExposure: s.exposure,
        uVignette: s.vignette, uGrain: s.grain, uTime: ctx.t,
      });
      ctx.tri();
    };
    return post;
  }

  /* ── orbit camera (drag, inertia, wheel, idle drift) ───────────────── */

  Lab.orbit = function (ctx, opt) {
    const s = Object.assign(
      { yaw: 0, pitch: 0.3, dist: 5, minPitch: -1.45, maxPitch: 1.45, minDist: 1, maxDist: 60, spin: 0.06, sens: 3.4, damp: 3.2, target: [0, 0, 0] },
      opt
    );
    let vy = 0, vp = 0, goal = s.dist, drift = 0;
    ctx.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      goal = clamp(goal * Math.exp(e.deltaY * 0.0012), s.minDist, s.maxDist);
    }, { passive: false });
    s.zoomTo = (d) => { goal = clamp(d, s.minDist, s.maxDist); };
    s.update = function (dt) {
      const P = ctx.pointer;
      if (P.down) {
        const dy = -P.du * s.sens * ctx.aspect, dp = -P.dv * s.sens;
        s.yaw += dy;
        s.pitch += dp;
        const k = 1 / Math.max(dt, 1e-3);
        vy = lerp(vy, dy * k, 0.35);
        vp = lerp(vp, dp * k, 0.35);
        drift = 0;
      } else {
        s.yaw += vy * dt;
        s.pitch += vp * dt;
        const d = Math.exp(-s.damp * dt);
        vy *= d;
        vp *= d;
        drift = lerp(drift, ctx.idle > 1.5 ? 1 : 0, 1 - Math.exp(-dt * 0.8));
        s.yaw += s.spin * drift * dt;
      }
      s.pitch = clamp(s.pitch, s.minPitch, s.maxPitch);
      s.dist = lerp(s.dist, goal, 1 - Math.exp(-dt * 6));
      const cp = Math.cos(s.pitch);
      s.eye = [s.target[0] + s.dist * cp * Math.sin(s.yaw), s.target[1] + s.dist * Math.sin(s.pitch), s.target[2] + s.dist * cp * Math.cos(s.yaw)];
      return s;
    };
    s.update(0);
    return s;
  };

  /* ── DOM helpers ───────────────────────────────────────────────────── */

  function el(tag, cls, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }

  function fail(message) {
    document.body.classList.add('ready');
    const box = el('div', 'fail', `<p>${String(message).replace(/</g, '&lt;').replace(/\n/g, '<br>')}</p><a href="../../index.html">← back to ${SITE.name}</a>`);
    document.body.appendChild(box);
    console.error('[afterimage] ' + message);
  }

  /* soft page transitions; also un-stick the fade if the browser restores the page from cache */
  function wireNav(root) {
    root.querySelectorAll('a[data-nav]').forEach((a) => {
      a.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        document.body.classList.add('leaving');
        setTimeout(() => { location.href = a.href; }, 280);
      });
    });
  }
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) document.body.classList.remove('leaving');
  });
  Lab.wireNav = wireNav;
  /* a piece with a bright image (paper, sky) flips its label to dark ink */
  Lab.theme = (name) => document.documentElement.classList.toggle('light', name === 'light');

  /* ── the tuning panel ──────────────────────────────────────────────── */

  function buildPanel(def, ctx, host) {
    const wrap = el('div', 'tune');
    const btn = el('button', 'tune-btn', '<i></i>Tune');
    btn.type = 'button';
    const panel = el('div', 'panel');
    wrap.append(btn, panel);
    host.appendChild(wrap);
    const toggle = (on) => wrap.classList.toggle('open', on);
    btn.addEventListener('click', () => toggle());
    const widgets = {};

    for (const c of def.controls) {
      const row = el('div', 'row row-' + c.type);
      if (c.type === 'range') {
        ctx.params[c.key] = c.value;
        const fmt = c.format || ((v) => (Math.abs(c.step || 0.01) >= 1 ? String(Math.round(v)) : v.toFixed(2)));
        row.innerHTML = `<label><span>${c.label}</span><output>${fmt(c.value)}</output></label><input type="range" min="${c.min}" max="${c.max}" step="${c.step || 0.01}" value="${c.value}">`;
        const input = row.querySelector('input'), out = row.querySelector('output');
        const paint = () => input.style.setProperty('--fill', ((input.value - c.min) / (c.max - c.min)) * 100 + '%');
        input.addEventListener('input', () => {
          const v = parseFloat(input.value);
          ctx.params[c.key] = v;
          out.textContent = fmt(v);
          paint();
          if (def.onParam) def.onParam(c.key, v, ctx);
        });
        paint();
        widgets[c.key] = (v) => { input.value = v; ctx.params[c.key] = v; out.textContent = fmt(v); paint(); };
      } else if (c.type === 'choice') {
        ctx.params[c.key] = c.value;
        row.innerHTML = `<label><span>${c.label}</span></label><div class="seg">${c.options.map((o) => `<button type="button" data-v="${o}">${o}</button>`).join('')}</div>`;
        const buttons = [...row.querySelectorAll('button')];
        const mark = (v) => buttons.forEach((b) => b.classList.toggle('on', b.dataset.v === v));
        buttons.forEach((b) =>
          b.addEventListener('click', () => {
            ctx.params[c.key] = b.dataset.v;
            mark(b.dataset.v);
            if (def.onParam) def.onParam(c.key, b.dataset.v, ctx);
          })
        );
        mark(c.value);
        widgets[c.key] = (v) => { ctx.params[c.key] = v; mark(v); };
      } else if (c.type === 'toggle') {
        ctx.params[c.key] = !!c.value;
        row.innerHTML = `<label class="switch"><span>${c.label}</span><input type="checkbox" ${c.value ? 'checked' : ''}><b></b></label>`;
        const input = row.querySelector('input');
        input.addEventListener('change', () => {
          ctx.params[c.key] = input.checked;
          if (def.onParam) def.onParam(c.key, input.checked, ctx);
        });
        widgets[c.key] = (v) => { input.checked = !!v; ctx.params[c.key] = !!v; };
      } else if (c.type === 'button') {
        row.innerHTML = `<button type="button" class="act">${c.label}</button>`;
        row.querySelector('button').addEventListener('click', () => c.action(ctx));
      }
      panel.appendChild(row);
    }
    /* let a piece move its own sliders (presets, keyboard shortcuts) */
    ctx.setParam = (key, v) => { if (widgets[key]) widgets[key](v); else ctx.params[key] = v; };
    return { toggle };
  }

  /* ── run a piece ───────────────────────────────────────────────────── */

  Lab.run = function (def) {
    const pieces = SITE.pieces;
    const piece = pieces.find((p) => p.slug === def.id) || { slug: def.id, num: '00', title: def.id, kicker: '', rule: '', blurb: '', hints: [] };
    const root = document.documentElement;
    root.style.setProperty('--accent', piece.accent || '#ffb86b');
    if (BARE) root.classList.add('bare');
    document.title = `${piece.title} — ${SITE.name}`;

    const canvas = document.getElementById('stage');
    const ctx = {
      canvas, piece, params: {}, t: 0, dt: 0, frame: 0, w: 0, h: 0, cw: 0, ch: 0, pr: 1, aspect: 1,
      idle: CAPTURE ? 1e9 : 0, capture: CAPTURE,
      rand: rng(CAPTURE ? 20261127 : (Date.now() ^ (Math.random() * 0x7fffffff)) >>> 0),
      setParam(key, v) { ctx.params[key] = v; },
      label() {},
    };

    let gl = null;
    if (def.context === '2d') {
      ctx.c2d = canvas.getContext('2d', { alpha: false });
    } else {
      gl = canvas.getContext('webgl2', Object.assign(
        { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false },
        def.attrs
      ));
      if (!gl) return fail('This piece needs WebGL2, which this browser or device does not provide.');
      ctx.gl = gl;
      ctx.caps = {
        floatTarget: !!gl.getExtension('EXT_color_buffer_float'),
        floatLinear: !!gl.getExtension('OES_texture_float_linear'),
      };
      if (def.needsFloat !== false && !ctx.caps.floatTarget) {
        return fail('This piece renders into floating-point textures, which this GPU does not support.');
      }
      const vao = gl.createVertexArray();
      ctx.tri = () => { gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, 3); };
      ctx.tri.bind = () => gl.bindVertexArray(vao);         /* for other attribute-less draws */
      ctx.screen = () => { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, ctx.w, ctx.h); };
      ctx.program = (fs, vs, label) => makeProgram(gl, vs || glsl.VERT, fs, label || def.id);
      ctx.target = (w, h, o) => makeTarget(gl, w, h, o);
      ctx.double = (w, h, o) => makeDouble(gl, w, h, o);
      ctx.post = (o) => makePost(ctx, o);
      canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); cancelAnimationFrame(raf); });
      canvas.addEventListener('webglcontextrestored', () => location.reload());
    }

    /* resolution: start where the piece asks, then follow the frame rate */
    const prCfg = Object.assign({ max: 1.5, min: 0.45, start: 1 }, def.pixelRatio);
    const prAsk = parseFloat(qs.get('pr'));
    const prCap = Math.min(window.devicePixelRatio || 1, prCfg.max);
    const prMin = Math.min(prCfg.min, prCap);
    let pr = prAsk || (CAPTURE ? 1 : prCap * prCfg.start);
    const adaptive = !CAPTURE && !prAsk && !qs.get('q') && def.adaptive !== false;
    let started = false;

    function fit(force) {
      const cw = Math.max(1, window.innerWidth), ch = Math.max(1, window.innerHeight);
      const w = Math.max(2, Math.round(cw * pr)), h = Math.max(2, Math.round(ch * pr));
      if (!force && w === ctx.w && h === ctx.h) return;
      canvas.width = w;
      canvas.height = h;
      Object.assign(ctx, { w, h, cw, ch, pr, aspect: w / h });
      if (started && def.resize) def.resize(ctx);
      settle = 20;
    }

    /* pointer: u,v run 0..1 with v pointing up, to match texture space */
    const P = (ctx.pointer = { x: 0, y: 0, u: 0.5, v: 0.5, du: 0, dv: 0, down: false, clicked: false, released: false, inside: false, button: 0 });
    let lastActive = -1e9;
    function track(e) {
      const r = canvas.getBoundingClientRect();
      const u = (e.clientX - r.left) / r.width, v = 1 - (e.clientY - r.top) / r.height;
      if (P.inside) { P.du += u - P.u; P.dv += v - P.v; }
      P.u = u; P.v = v; P.x = e.clientX - r.left; P.y = e.clientY - r.top;
      P.inside = true;
      lastActive = performance.now();
    }
    if (!CAPTURE) {
      canvas.addEventListener('pointermove', track);
      canvas.addEventListener('pointerdown', (e) => {
        P.inside = false;
        track(e);
        P.down = true;
        P.clicked = true;
        P.button = e.button;
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      });
      const lift = () => { if (P.down) P.released = true; P.down = false; };
      canvas.addEventListener('pointerup', lift);
      canvas.addEventListener('pointercancel', lift);
      canvas.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'mouse' || !P.down) P.inside = false; });
      canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    /* label, navigation, panel */
    let hud = null, statsEl = null, panel = null;
    if (!BARE) {
      const i = pieces.indexOf(piece), n = pieces.length;
      const prev = pieces[(i - 1 + n) % n], next = pieces[(i + 1) % n];
      const chips = (piece.hints || []).concat([['space', 'pause'], ['F', 'fullscreen'], ['H', 'hide']])
        .map(([k, v]) => `<span><kbd>${k}</kbd>${v}</span>`).join('');
      hud = el('div', 'hud');
      hud.innerHTML = `
        <a class="hud-back" data-nav href="../../index.html"><b>←</b> ${SITE.name}</a>
        <div class="hud-tune"></div>
        <div class="hud-info">
          <div class="hud-kicker"><span>${piece.num}</span>${piece.kicker}</div>
          <h1>${piece.title}</h1>
          <div class="hud-rule">${piece.rule}</div>
          <p>${piece.blurb}</p>
          <div class="hud-hints">${chips}</div>
        </div>
        <div class="hud-foot">
          <div class="hud-stats"></div>
          ${n > 1 ? `<nav><a data-nav rel="prev" href="../${prev.slug}/index.html"><b>←</b> ${prev.num} ${prev.title}</a><a data-nav rel="next" href="../${next.slug}/index.html">${next.num} ${next.title} <b>→</b></a></nav>` : ''}
        </div>`;
      document.body.appendChild(hud);
      statsEl = hud.querySelector('.hud-stats');
      /* a piece can rewrite its own caption as it changes state (which attractor, which regime…) */
      ctx.label = (o) => {
        if (o.rule != null) hud.querySelector('.hud-rule').textContent = o.rule;
        if (o.kicker != null) hud.querySelector('.hud-kicker').lastChild.textContent = o.kicker;
      };
      if (def.controls && def.controls.length) panel = buildPanel(def, ctx, hud.querySelector('.hud-tune'));
      wireNav(hud);

      const card = el('div', 'titlecard', `<div><span>${piece.num} — ${piece.kicker}</span><h1>${piece.title}</h1></div>`);
      document.body.appendChild(card);
      setTimeout(() => card.remove(), 2600);

      let hideTimer = 0;
      const wake = () => {
        hud.classList.remove('idle');
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => { if (!hud.querySelector(':hover')) hud.classList.add('idle'); }, 4200);
      };
      window.addEventListener('pointermove', wake);
      window.addEventListener('keydown', wake);
      canvas.addEventListener('pointerdown', () => hud.classList.add('quiet'));
      window.addEventListener('pointerup', () => hud.classList.remove('quiet'));
      setTimeout(wake, 2400);
    } else if (def.controls) {
      for (const c of def.controls) if (c.key) ctx.params[c.key] = c.value;
    }

    /* keyboard */
    let paused = false, wantShot = false;
    const api = {
      ctx,
      get paused() { return paused; },
      pause(v) { paused = v == null ? !paused : v; root.classList.toggle('paused', paused); },
      reset() { if (def.reset) def.reset(ctx); },
    };
    if (!CAPTURE) {
      window.addEventListener('keydown', (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && e.key !== 'Escape') return;
        const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
        if (def.keys && def.keys[k]) { def.keys[k](ctx, e); e.preventDefault(); return; }
        const go = (rel) => { const a = hud && hud.querySelector(`a[rel="${rel}"]`); if (a) a.click(); };
        if (k === ' ') { api.pause(); e.preventDefault(); }
        else if (k === 'r') api.reset();
        else if (k === 'h' && hud) hud.classList.toggle('hidden');
        else if (k === 'c' && panel) panel.toggle();
        else if (k === 's') wantShot = true;
        else if (k === 'f') { if (document.fullscreenElement) document.exitFullscreen(); else root.requestFullscreen && root.requestFullscreen().catch(() => {}); }
        else if (k === 'ArrowLeft') go('prev');
        else if (k === 'ArrowRight') go('next');
        else if (k === 'Escape' && hud) hud.querySelector('.hud-back').click();
      });
    }

    /* frame-rate governor: shed resolution when frames run long, win it back carefully */
    /* What gets traded for speed. By default it is canvas resolution. A piece can instead declare
       `quality: { min, start }` and read ctx.q itself (say, to shrink one expensive buffer). */
    const own = def.quality ? Object.assign({ min: 0.35, start: 1 }, def.quality) : null;
    const lvMin = own ? own.min : prMin, lvMax = own ? 1 : prCap;
    let level = own ? parseFloat(qs.get('q')) || (CAPTURE ? 1 : own.start) : pr;
    ctx.q = own ? level : 1;
    function setLevel(v) {
      level = clamp(v, lvMin, lvMax);
      if (own) {
        ctx.q = level;
        if (def.resize) def.resize(ctx);
        settle = 20;
      } else {
        pr = level;
        fit();
      }
    }

    /* The governor. `target` is the display's own frame interval (measured before the first frame),
       so a 48 Hz laptop panel is not mistaken for a struggling GPU. Dropping more than about one
       frame in eight sheds quality; three calm seconds earn a cautious step back up, and a step
       that turns out to be too much is undone and not retried for a while. */
    let acc = 0, cnt = 0, slow = 0, fast = 0, settle = 20, backoff = 8000, holdUntil = 0, ema = 16.7;
    let target = 16.67, lastGood = level, raisedAt = -1e9;

    /* Where the browser has a GPU timer we can see the headroom that vsync hides,
       and only step up when there is clearly room. One query in flight at a time. */
    const tq = gl && adaptive ? gl.getExtension('EXT_disjoint_timer_query_webgl2') : null;
    let gpuMs = 0, tqOpen = null, tqWait = null;
    function gpuBegin() {
      if (!tq) return;
      if (tqWait && gl.getQueryParameter(tqWait, gl.QUERY_RESULT_AVAILABLE)) {
        if (!gl.getParameter(tq.GPU_DISJOINT_EXT)) {
          const ms = gl.getQueryParameter(tqWait, gl.QUERY_RESULT) / 1e6;
          gpuMs = gpuMs ? gpuMs + (ms - gpuMs) * 0.12 : ms;
        }
        gl.deleteQuery(tqWait);
        tqWait = null;
      }
      if (!tqWait) {
        tqOpen = gl.createQuery();
        gl.beginQuery(tq.TIME_ELAPSED_EXT, tqOpen);
      }
    }
    function gpuEnd() {
      if (!tqOpen) return;
      gl.endQuery(tq.TIME_ELAPSED_EXT);
      tqWait = tqOpen;
      tqOpen = null;
    }

    function govern(ms) {
      ema += (ms - ema) * 0.08;
      if (!adaptive || ms > 250) return;
      if (settle > 0) { settle--; return; }
      const now = performance.now();
      const probation = now - raisedAt < 5000 && lastGood < level;   /* just stepped up: judge it quickly */
      acc += ms;
      if (++cnt < (probation ? 14 : 30)) return;
      const avg = acc / cnt;
      acc = 0; cnt = 0;
      if (avg > target * 1.13) {
        fast = 0;
        if ((probation || ++slow >= 2) && level > lvMin + 1e-3) {
          slow = 0;
          if (probation) backoff = Math.min(backoff * 2, 120000);
          holdUntil = now + backoff;
          raisedAt = -1e9;
          gpuMs = 0;
          setLevel(probation ? lastGood : level * (avg > target * 1.8 ? 0.72 : 0.86));
        }
      } else if (avg < target * 1.05) {
        slow = 0;
        const room = !tq || (gpuMs > 0 && gpuMs * 1.22 < target * 0.68);
        if (++fast >= 6 && level < lvMax - 1e-3 && now > holdUntil && room) {
          fast = 0;
          lastGood = level;
          raisedAt = now;
          gpuMs = 0;
          setLevel(level * 1.08);
        }
      } else {
        slow = 0;
        fast = 0;
      }
    }

    function step(dt) {
      ctx.dt = dt;
      ctx.t += dt;
      ctx.frame++;
      ctx.idle = CAPTURE ? 1e9 : (performance.now() - lastActive) / 1000;
      def.frame(ctx);
      P.du = P.dv = 0;
      P.clicked = P.released = false;
      if (wantShot) {
        wantShot = false;
        canvas.toBlob((blob) => {
          const a = el('a');
          a.href = URL.createObjectURL(blob);
          a.download = `${SITE.name.toLowerCase()}-${piece.slug}.png`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        }, 'image/png');
      }
    }

    let raf = 0, last = 0, statClock = 0, dead = false;
    function tick(now) {
      if (dead) return;
      raf = requestAnimationFrame(tick);
      const ms = last ? now - last : 16.7;
      last = now;
      if (document.hidden) return;
      govern(ms);
      if (statsEl && now - statClock > 500) {
        statClock = now;
        statsEl.textContent = `${Math.round(1000 / ema)} fps · ${ctx.w}×${ctx.h}`;
      }
      if (paused) return;
      try {
        gpuBegin();
        step(Math.min(ms / 1000, 0.05));
        gpuEnd();
      } catch (err) {
        dead = true;
        fail(err.message || String(err));
      }
    }

    try {
      fit(true);
      if (def.init) def.init(ctx);
      started = true;
      if (def.resize) def.resize(ctx);
    } catch (err) {
      return fail(err.message || String(err));
    }
    let resizeTimer = 0;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => fit(), 80);
    });

    /* hooks for the capture tools (and for poking at a piece from the console) */
    window.__lab = {
      ctx, def, api,
      step(dt, n) {
        for (let i = 0; i < (n || 1); i++) step(dt || 1 / 60);
        return ctx.frame;
      },
      stats: () => ({ fps: Math.round(10000 / ema) / 10, ms: Math.round(ema * 100) / 100, pr: Math.round(pr * 100) / 100, q: Math.round(ctx.q * 100) / 100, gpuMs: Math.round(gpuMs * 100) / 100, w: ctx.w, h: ctx.h, frame: ctx.frame, t: ctx.t }),
    };

    if (CAPTURE) {
      /* a piece that needs something asynchronous first (a font, say) sets ctx.hold to a promise */
      Promise.resolve(ctx.hold).then(() => {
        try { step(1 / 60); } catch (err) { return fail(err.message || String(err)); }
        document.body.classList.add('ready');
        window.__lab.ready = true;
      });
    } else {
      const stamps = [];
      const probe = (now) => {
        stamps.push(now);
        if (stamps.length < 10) return requestAnimationFrame(probe);
        const gaps = stamps.slice(1).map((x, i) => x - stamps[i]).sort((a, b) => a - b);
        target = clamp(gaps[gaps.length >> 1], 16.67, 34);
        tick(now);
        document.body.classList.add('ready');
        window.__lab.ready = true;
      };
      raf = requestAnimationFrame(probe);
    }
    return api;
  };
})();
