/* 06 — Chaos
   Every pixel is its own double pendulum. A pixel's position sets the two starting angles
   (x → θ₁, y → θ₂); then they are all let go at the same instant and integrated on the GPU
   with fourth-order Runge–Kutta. The state (θ₁, θ₂, ω₁, ω₂) of each lives in a float texture.

   Colour is read off the two angles. Where neighbouring pixels still agree,
   the picture glows; where they have lost track of one another, it goes dark. So the light
   is literally a map of what the system still remembers about how it started.

   Move to pull one pendulum out and watch it. Click to zoom into that neighbourhood of
   starting angles and release everything again: the boundary is a fractal. */
(function () {
  'use strict';
  const { glsl, clamp, lerp, TAU } = Lab;
  const H = glsl.HEAD;

  const DERIV = `
const float G = 9.81;
vec4 deriv(vec4 s) {                          /* equal masses, equal arms of 1 m */
  float d = s.x - s.y, sd = sin(d), cd = cos(d);
  float den = 3.0 - cos(2.0 * d);
  float a1 = (-3.0 * G * sin(s.x) - G * sin(s.x - 2.0 * s.y) - 2.0 * sd * (s.w * s.w + s.z * s.z * cd)) / den;
  float a2 = (2.0 * sd * (2.0 * s.z * s.z + 2.0 * G * cos(s.x) + s.w * s.w * cd)) / den;
  return vec4(s.z, s.w, a1, a2);
}`;

  const RELEASE = H + `
uniform vec2 uCentre, uHalf;
in vec2 vUv; out vec4 o;
void main() { o = vec4(uCentre + (vUv - 0.5) * 2.0 * uHalf, 0.0, 0.0); }`;

  const STEP = H + DERIV + `
uniform sampler2D uState; uniform float uDt;
out vec4 o;
vec4 rk4(vec4 s, float h) {
  vec4 k1 = deriv(s), k2 = deriv(s + 0.5 * h * k1), k3 = deriv(s + 0.5 * h * k2), k4 = deriv(s + h * k3);
  return s + h / 6.0 * (k1 + 2.0 * k2 + 2.0 * k3 + k4);
}
void main() {
  vec4 s = texelFetch(uState, ivec2(gl_FragCoord.xy), 0);
  s = rk4(s, uDt);
  o = rk4(s, uDt);
}`;

  /* state → colour, at the simulation's resolution, eased over a few frames so the lost regions shimmer rather than flicker */
  const PAINT = H + `
uniform sampler2D uState, uPrev; uniform float uBlend;
out vec4 o;
const float TAU = 6.2831853;
vec3 hue(float t) { return max(vec3(0.5, 0.45, 0.4) + vec3(0.5, 0.45, 0.45) * cos(TAU * (t + vec3(0.0, 0.12, 0.3))), 0.0); }   /* gold → garnet → sapphire → aqua */
float apart(vec2 a, vec2 b) { vec2 s = sin((a - b) * 0.5); return dot(s, s); }
void main() {
  ivec2 id = ivec2(gl_FragCoord.xy), top = textureSize(uState, 0) - 1;
  vec4 s = texelFetch(uState, id, 0);
  vec2 tip = vec2(sin(s.x) + sin(s.y), -cos(s.x) - cos(s.y)) * 0.5;      /* end of the second arm, unit disc */
  float reach = length(tip);
  float d = apart(s.xy, texelFetch(uState, min(id + ivec2(1, 0), top), 0).xy)
          + apart(s.xy, texelFetch(uState, max(id - ivec2(1, 0), ivec2(0)), 0).xy)
          + apart(s.xy, texelFetch(uState, min(id + ivec2(0, 1), top), 0).xy)
          + apart(s.xy, texelFetch(uState, max(id - ivec2(0, 1), ivec2(0)), 0).xy);
  float agree = exp(-d * 9.0);
  vec3 c = hue(0.02 + 0.2 * s.x + 0.33 * s.y) * (0.35 + 0.65 * reach);
  c = mix(vec3(0.028, 0.036, 0.055) * (0.4 + 1.2 * c.g + 0.6 * c.r), pow(c, vec3(1.5)), agree);
  o = vec4(mix(texelFetch(uPrev, id, 0).rgb, c, uBlend), 1.0);
}`;

  const SHOW = H + `
uniform sampler2D uPaint;
in vec2 vUv; out vec4 o;
void main() {
  vec2 q = vUv - 0.5;
  o = vec4(texture(uPaint, vUv).rgb * (1.0 - 0.6 * dot(q, q)), 1.0);
}`;

  let gl, P = {}, post, state = null, paint = null, overlay, g2;
  const HOME = { cx: 0, cy: 0, hx: 2.55, hy: 2.95, depth: 0 };   /* enough to hold the whole island of stability */
  const view = Object.assign({}, HOME);
  let simTime = 0, tour = 0, labelClock = 0, fresh = true;
  const probe = { u: 0.5, v: 0.5, id: -1, trail: [], buf: new Float32Array(4) };

  function release(ctx) {
    gl.disable(gl.BLEND);
    for (const t of [state.read, state.write]) {
      t.bind();
      P.release.use().set({ uCentre: [view.cx, view.cy], uHalf: [view.hx, view.hy] });
      ctx.tri();
    }
    simTime = 0;
    fresh = true;
    probe.trail.length = 0;
  }

  function zoomAt(ctx, u, v) {
    if (view.depth >= 6) return;
    view.cx += (u - 0.5) * 2 * view.hx;
    view.cy += (v - 0.5) * 2 * view.hy;
    view.hx /= 2.6;
    view.hy /= 2.6;
    view.depth++;
    release(ctx);
  }

  function home(ctx) {
    Object.assign(view, HOME);
    release(ctx);
  }

  /* the same colour rule as the shader, for the inspector's bob */
  function tipColour(a, b) {
    const x = (Math.sin(a) + Math.sin(b)) / 2, y = (-Math.cos(a) - Math.cos(b)) / 2, reach = Math.hypot(x, y);
    const t = 0.02 + 0.2 * a + 0.33 * b, A = [0.5, 0.45, 0.4], B = [0.5, 0.45, 0.45], D = [0, 0.12, 0.3];
    return D.map((d, i) => Math.round(255 * Math.pow(Math.max(0.12, Math.pow(Math.max(0, A[i] + B[i] * Math.cos(TAU * (t + d))) * (0.35 + 0.65 * reach), 1.5)), 1 / 2.2)));
  }

  function drawInspector(ctx) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (overlay.width !== Math.round(ctx.cw * dpr) || overlay.height !== Math.round(ctx.ch * dpr)) {
      overlay.width = Math.round(ctx.cw * dpr);
      overlay.height = Math.round(ctx.ch * dpr);
    }
    g2.setTransform(dpr, 0, 0, dpr, 0, 0);
    g2.clearRect(0, 0, ctx.cw, ctx.ch);

    /* read that one pendulum back from the GPU */
    const ix = clamp(Math.floor(probe.u * state.w), 0, state.w - 1), iy = clamp(Math.floor(probe.v * state.h), 0, state.h - 1);
    gl.bindFramebuffer(gl.FRAMEBUFFER, state.read.fbo);
    gl.readPixels(ix, iy, 1, 1, gl.RGBA, gl.FLOAT, probe.buf);
    const [a, b] = probe.buf;
    if (!Number.isFinite(a) || !Number.isFinite(b)) return;
    const id = iy * state.w + ix;
    if (id !== probe.id) { probe.id = id; probe.trail.length = 0; }

    const px = probe.u * ctx.cw, py = (1 - probe.v) * ctx.ch, R = Math.min(92, ctx.ch * 0.14), L = R * 0.43;
    /* the glass sits beside the point, on whichever side has room */
    const ox = px + (px > ctx.cw - 2.6 * R ? -1.5 * R : 1.5 * R), oy = clamp(py - 1.2 * R, R + 14, ctx.ch - R - 34);
    const x1 = ox + Math.sin(a) * L, y1 = oy + Math.cos(a) * L, x2 = x1 + Math.sin(b) * L, y2 = y1 + Math.cos(b) * L;
    probe.trail.push(x2 - ox, y2 - oy);
    if (probe.trail.length > 240) probe.trail.splice(0, 2);
    const rgb = tipColour(a, b).join(',');

    g2.lineCap = 'round';
    g2.lineJoin = 'round';
    g2.strokeStyle = 'rgba(244,240,232,0.75)';
    g2.lineWidth = 1;
    g2.beginPath(); g2.arc(px, py, 5, 0, TAU); g2.stroke();
    g2.strokeStyle = 'rgba(244,240,232,0.28)';
    const ang = Math.atan2(oy - py, ox - px);
    g2.beginPath(); g2.moveTo(px + Math.cos(ang) * 5, py + Math.sin(ang) * 5); g2.lineTo(ox - Math.cos(ang) * R, oy - Math.sin(ang) * R); g2.stroke();

    g2.fillStyle = 'rgba(6,6,9,0.82)';
    g2.beginPath(); g2.arc(ox, oy, R, 0, TAU); g2.fill();
    g2.strokeStyle = 'rgba(244,240,232,0.3)';
    g2.stroke();

    const n = probe.trail.length / 2;
    g2.lineWidth = 1.4;
    for (let i = 1; i < n; i++) {
      g2.strokeStyle = `rgba(${rgb},${(0.75 * i) / n})`;
      g2.beginPath();
      g2.moveTo(ox + probe.trail[i * 2 - 2], oy + probe.trail[i * 2 - 1]);
      g2.lineTo(ox + probe.trail[i * 2], oy + probe.trail[i * 2 + 1]);
      g2.stroke();
    }
    g2.strokeStyle = 'rgba(244,240,232,0.9)';
    g2.lineWidth = 1.6;
    g2.beginPath(); g2.moveTo(ox, oy); g2.lineTo(x1, y1); g2.lineTo(x2, y2); g2.stroke();
    g2.fillStyle = 'rgba(244,240,232,0.95)';
    g2.beginPath(); g2.arc(ox, oy, 2.2, 0, TAU); g2.fill();
    g2.beginPath(); g2.arc(x1, y1, 3.4, 0, TAU); g2.fill();
    g2.fillStyle = `rgb(${rgb})`;
    g2.beginPath(); g2.arc(x2, y2, 5, 0, TAU); g2.fill();

    const deg = (r) => { const d = ((((r * 180) / Math.PI + 180) % 360) + 360) % 360 - 180; return (d < 0 ? '−' : '+') + Math.abs(d).toFixed(0).padStart(3, '0') + '°'; };
    g2.font = '10.5px "DM Mono", Consolas, monospace';
    g2.textAlign = 'center';
    g2.fillStyle = 'rgba(244,240,232,0.8)';
    g2.fillText(`θ₁ ${deg(a)}   θ₂ ${deg(b)}`, ox, oy + R + 18);
  }

  Lab.run({
    id: '06-chaos',
    pixelRatio: { max: 1.5, min: 0.6 },
    controls: [
      { type: 'range', key: 'speed', label: 'Time', min: 0.1, max: 2, step: 0.05, value: 1, format: (v) => v.toFixed(2) + '×' },
      { type: 'toggle', key: 'glass', label: 'Inspector', value: true },
      { type: 'button', label: 'Release again', action: (ctx) => release(ctx) },
      { type: 'button', label: 'Zoom all the way out', action: (ctx) => home(ctx) },
    ],
    keys: {
      o: (ctx) => home(ctx),
    },
    init(ctx) {
      gl = ctx.gl;
      P.release = ctx.program(RELEASE, null, 'chaos.release');
      P.step = ctx.program(STEP, null, 'chaos.step');
      P.paint = ctx.program(PAINT, null, 'chaos.paint');
      P.show = ctx.program(SHOW, null, 'chaos.show');
      post = ctx.post();
      overlay = document.createElement('canvas');
      overlay.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:2';
      document.body.appendChild(overlay);
      g2 = overlay.getContext('2d');
    },
    resize(ctx) {
      post.resize(ctx.w, ctx.h);
      if (!state || Math.abs(state.w / state.h - ctx.aspect) > 0.02) {
        const sh = 360, sw = Math.round(sh * ctx.aspect);
        if (state) { state.dispose(); paint.dispose(); }
        state = ctx.double(sw, sh, { format: 'rgba32f', filter: 'nearest' });
        paint = ctx.double(sw, sh, { format: 'rgba16f' });
        release(ctx);
      }
    },
    reset: home,
    frame(ctx) {
      const ptr = ctx.pointer, auto = ctx.idle > 4;
      if (ptr.clicked) { zoomAt(ctx, ptr.u, ptr.v); tour = -20; }

      /* left alone: release, watch for a while, dive into the fractal edge, come back out */
      if (auto) {
        tour += ctx.dt;
        const t = ctx.t;
        probe.u = lerp(probe.u, 0.5 + 0.2 * Math.cos(t * 0.19 + 1) + 0.06 * Math.sin(t * 0.53), 0.04);
        probe.v = lerp(probe.v, 0.5 + 0.24 * Math.sin(t * 0.23) + 0.05 * Math.cos(t * 0.61), 0.04);
        if (tour > 24) {
          tour = 0;
          if (view.depth >= 2) home(ctx);
          else zoomAt(ctx, view.depth === 0 ? 0.73 : 0.42, view.depth === 0 ? 0.36 : 0.6);
        }
      } else if (ptr.inside) {
        probe.u = ptr.u;
        probe.v = ptr.v;
      }

      const dt = (Math.min(ctx.dt, 1 / 30) * ctx.params.speed) / 2;
      gl.disable(gl.BLEND);
      state.write.bind();
      P.step.use().set({ uState: state.read, uDt: dt });
      ctx.tri();
      state.swap();
      simTime += dt * 2;

      paint.write.bind();
      P.paint.use().set({ uState: state.read, uPrev: paint.read, uBlend: fresh ? 1 : 0.3 });
      ctx.tri();
      paint.swap();
      fresh = false;

      post.scene.bind();
      P.show.use().set({ uPaint: paint.read });
      ctx.tri();
      post.render({ strength: 0.4, threshold: 0.75, knee: 0.5, exposure: 1.0, vignette: 0.25, grain: 0.025 });

      if (ctx.params.glass) drawInspector(ctx);
      else g2.clearRect(0, 0, overlay.width, overlay.height);

      labelClock -= ctx.dt;
      if (labelClock < 0) {
        labelClock = 0.25;
        const zoom = Math.pow(2.6, view.depth);
        ctx.label({ rule: `every pixel is a pendulum:  (x, y) → (θ₁, θ₂)      t = ${simTime.toFixed(1)} s${view.depth ? '      ×' + (zoom < 10 ? zoom.toFixed(1) : Math.round(zoom)) : ''}` });
      }
    },
  });
})();
