/* Afterimage — the gallery page.
   Builds the index from shared/manifest.js, plays a preview clip when a card is hovered,
   and paints the hero background: light that lingers where it has been (an afterimage). */
(function () {
  'use strict';
  const site = window.AFTERIMAGE;
  const $ = (s) => document.querySelector(s);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ── words ─────────────────────────────────────────────── */

  const NUMBERS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
  $('#count').textContent = NUMBERS[site.pieces.length] || String(site.pieces.length);
  $('#year').textContent = $('#foot-year').textContent = site.year;
  $('#author').textContent = site.author;
  $('#tagline').textContent = site.tagline;
  $('#intro').textContent = site.intro;

  const title = $('#title');
  title.textContent = '';
  title.setAttribute('aria-label', site.name);
  [...site.name].forEach((ch, i) => {
    const span = document.createElement('span');
    span.className = 'ch';
    span.style.setProperty('--i', i);
    span.setAttribute('aria-hidden', 'true');
    span.textContent = ch;
    title.appendChild(span);
  });

  /* ── the index ─────────────────────────────────────────── */

  const grid = $('#grid');
  const cards = site.pieces.map((p, i) => {
    const a = document.createElement('a');
    a.className = 'card' + (i % 5 === 0 ? ' wide' : '');      /* one wide, four regular, repeat */
    a.href = `pieces/${p.slug}/index.html`;
    a.style.setProperty('--accent', p.accent);
    a.setAttribute('aria-label', `${p.num} ${p.title}: ${p.kicker}`);
    /* the copy on the portfolio site carries the posters but not the preview clips (manifest: clips: false) */
    const clip = site.clips === false ? '' : `<video muted loop playsinline preload="none" src="media/${p.slug}.mp4"></video>`;
    a.innerHTML = `
      <img src="media/${p.slug}.jpg" alt="" loading="lazy" decoding="async">
      ${clip}
      <ul class="tags">${p.tags.map((t) => `<li>${t}</li>`).join('')}</ul>
      <div class="meta">
        <div>
          <span class="num">${p.num}</span><span class="kicker">${p.kicker}</span>
          <h3>${p.title}</h3>
          <p class="rule">${p.rule}</p>
        </div>
        <span class="enter">Step inside <b>→</b></span>
      </div>`;
    /* no clips rendered yet? the card still works, on a wash of its own colour */
    a.querySelector('img').addEventListener('error', (e) => {
      e.target.remove();
      a.style.background = `radial-gradient(120% 120% at 20% 20%, ${p.accent}44, #0b0b0e 62%)`;
    });
    const video = a.querySelector('video');
    if (video) {
      video.addEventListener('playing', () => a.classList.add('playing'));
      video.addEventListener('error', () => video.remove());
    }
    grid.appendChild(a);
    return a;
  });

  const play = (card) => {
    const v = card.querySelector('video');
    if (!v) return;
    const p = v.play();
    if (p && p.catch) p.catch(() => {});
  };
  const stop = (card) => {
    const v = card.querySelector('video');
    card.classList.remove('playing');
    if (v) v.pause();
  };

  if (window.matchMedia('(hover: hover)').matches) {
    for (const c of cards) {
      c.addEventListener('pointerenter', () => play(c));
      c.addEventListener('pointerleave', () => stop(c));
      c.addEventListener('focus', () => play(c));
      c.addEventListener('blur', () => stop(c));
    }
  } else if ('IntersectionObserver' in window) {
    /* no hover on a phone: play whichever card is properly in view */
    const seen = new IntersectionObserver((entries) => {
      for (const e of entries) (e.intersectionRatio > 0.7 ? play : stop)(e.target);
    }, { threshold: [0, 0.7, 1] });
    cards.forEach((c) => seen.observe(c));
  }

  if ('IntersectionObserver' in window && !reduced) {
    const reveal = new IntersectionObserver((entries) => {
      entries.filter((e) => e.isIntersecting).forEach((e, k) => {
        e.target.style.transitionDelay = k * 90 + 'ms';
        e.target.classList.add('in');
        reveal.unobserve(e.target);
      });
    }, { threshold: 0.12 });
    cards.forEach((c) => reveal.observe(c));
  } else {
    cards.forEach((c) => c.classList.add('in'));
  }

  /* soft cut to black on the way into a piece; undo it if the browser brings this page back from cache */
  for (const c of cards) {
    c.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      document.body.classList.add('leaving');
      setTimeout(() => { location.href = c.href; }, 280);
    });
  }
  window.addEventListener('pageshow', (e) => { if (e.persisted) document.body.classList.remove('leaving'); });

  /* ── the hero: light that lingers ──────────────────────── */

  (function glow() {
    const canvas = $('#glow');
    const gl = !reduced && canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false });
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) {
      canvas.remove();
      return;
    }

    const VERT = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
    /* yesterday's light, carried along a slow swirling current and fading, plus three moving sources */
    const TRAIL = `#version 300 es
precision highp float;
uniform sampler2D uPrev;
uniform float uTime, uDt, uAspect;
uniform vec3 uLight[3], uColour[3];
in vec2 vUv; out vec4 o;
vec2 current(vec2 p, float t) {
  float a = 1.7 * p.x + 0.31 * t, b = 2.3 * p.y - 0.23 * t, c = 3.1 * p.x - 2.7 * p.y + 0.4 * t;
  return vec2(-2.3 * sin(a) * sin(b) - 1.35 * cos(c), -1.7 * cos(a) * cos(b) - 1.55 * cos(c));
}
void main() {
  vec2 p = vec2(vUv.x * uAspect, vUv.y);
  vec2 v = current(p, uTime) * 0.04;
  vec3 c = texture(uPrev, vUv - v * uDt * vec2(1.0 / uAspect, 1.0)).rgb * exp(-uDt * 0.4);
  for (int i = 0; i < 3; i++) {
    vec2 d = p - vec2(uLight[i].x * uAspect, uLight[i].y);
    c += uColour[i] * uLight[i].z * uDt * exp(-dot(d, d) / 0.0016);
  }
  o = vec4(c, 1.0);
}`;
    const SHOW = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uTime;
in vec2 vUv; out vec4 o;
float grain(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + uTime) * 43758.5453); }
void main() {
  vec3 c = 1.0 - exp(-texture(uTex, vUv).rgb * 1.25);
  vec2 q = vUv - 0.5;
  c *= (1.0 - 1.1 * dot(q, q)) * mix(0.42, 1.0, smoothstep(0.0, 0.55, vUv.y));     /* keep the text side calm */
  c = pow(c + vec3(0.0005, 0.0005, 0.0009), vec3(1.0 / 2.2));
  o = vec4(c + (grain(gl_FragCoord.xy) - 0.5) * 0.028, 1.0);
}`;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const program = (fs) => {
      const p = gl.createProgram();
      gl.attachShader(p, compile(gl.VERTEX_SHADER, VERT));
      gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(p);
      return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null;
    };
    const trail = program(TRAIL), show = program(SHOW);
    if (!trail || !show) {
      canvas.remove();
      return;
    }
    const U = (p, n) => gl.getUniformLocation(p, n);
    const vao = gl.createVertexArray();

    let buf = [null, null], w = 0, h = 0;
    function target() {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return { tex, fbo };
    }
    function fit() {
      const cw = window.innerWidth, ch = window.innerHeight;
      canvas.width = Math.round(cw * Math.min(window.devicePixelRatio || 1, 1.5));
      canvas.height = Math.round(ch * Math.min(window.devicePixelRatio || 1, 1.5));
      /* the trail buffer is small: the picture is soft by nature */
      const nw = Math.max(64, Math.round(Math.min(cw, 1400) * 0.5)), nh = Math.max(64, Math.round(nw * (ch / cw)));
      if (nw === w && nh === h) return;
      w = nw; h = nh;
      buf.forEach((b) => { if (b) { gl.deleteTexture(b.tex); gl.deleteFramebuffer(b.fbo); } });
      buf = [target(), target()];
    }
    fit();
    window.addEventListener('resize', fit);

    const linear = (hex) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.pow(c / 255, 2.2)); };
    const palette = site.pieces.map((p) => linear(p.accent));
    const colourAt = (x) => {
      const n = palette.length, i = Math.floor(x), f = x - i, s = f * f * (3 - 2 * f);
      const a = palette[((i % n) + n) % n], b = palette[(((i + 1) % n) + n) % n];
      return [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * s);
    };

    const ptr = { u: 0.5, v: 0.5, power: 0 };
    window.addEventListener('pointermove', (e) => {
      const u = e.clientX / window.innerWidth, v = 1 - e.clientY / window.innerHeight;
      ptr.power = Math.min(7, ptr.power + Math.hypot(u - ptr.u, v - ptr.v) * 60);
      ptr.u = u; ptr.v = v;
    });

    let visible = 1, last = 0, t = 0, running = false;
    function onScroll() {
      visible = Math.max(0, 1 - window.scrollY / (window.innerHeight * 0.85));
      canvas.style.opacity = visible.toFixed(3);
      if (visible > 0 && !running) { running = true; last = 0; requestAnimationFrame(frame); }
    }
    window.addEventListener('scroll', onScroll, { passive: true });

    const lights = new Float32Array(9), colours = new Float32Array(9);
    function frame(now) {
      if (visible <= 0 || document.hidden) { running = false; return; }
      requestAnimationFrame(frame);
      const dt = Math.min(last ? (now - last) / 1000 : 1 / 60, 0.05);
      last = now;
      t += dt;
      ptr.power *= Math.exp(-dt * 3.5);

      lights.set([ptr.u, ptr.v, ptr.power,
        0.5 + 0.36 * Math.sin(t * 0.23), 0.58 + 0.27 * Math.sin(t * 0.31 + 1.2), 2.3,
        0.5 + 0.4 * Math.cos(t * 0.17 + 2), 0.52 + 0.3 * Math.sin(t * 0.27), 2.3]);
      colours.set([...colourAt(t * 0.21 + 3), ...colourAt(t * 0.11), ...colourAt(t * 0.11 + 3.5)]);

      gl.bindVertexArray(vao);
      gl.bindFramebuffer(gl.FRAMEBUFFER, buf[1].fbo);
      gl.viewport(0, 0, w, h);
      gl.useProgram(trail);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, buf[0].tex);
      gl.uniform1i(U(trail, 'uPrev'), 0);
      gl.uniform1f(U(trail, 'uTime'), t);
      gl.uniform1f(U(trail, 'uDt'), dt);
      gl.uniform1f(U(trail, 'uAspect'), w / h);
      gl.uniform3fv(U(trail, 'uLight'), lights);
      gl.uniform3fv(U(trail, 'uColour'), colours);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      buf.reverse();

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(show);
      gl.bindTexture(gl.TEXTURE_2D, buf[0].tex);
      gl.uniform1i(U(show, 'uTex'), 0);
      gl.uniform1f(U(show, 'uTime'), t % 10);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    document.addEventListener('visibilitychange', onScroll);
    onScroll();
  })();
})();
