/* main.js — starts the valley, keeps time, moves the camera, listens to the mouse and keys.
 *
 * URL parameters (all optional):
 *   ?seed=N     a different valley            ?warm=DAYS  days lived before the first frame (default 2)
 *   ?speed=X    1, 4 or 16                    ?tod=0..1   hold the sun still at this time of day
 *   ?az= ?el= ?dist=   camera                 ?still      no idle camera sway
 *   ?q=0.5..1   fix the picture size          ?aa=0       no edge smoothing        ?bare   no panels
 */
(function () {
  'use strict';
  const WS = window.WS, mat = WS.mat;
  const { clamp, lerp, smooth, WX, WZ } = WS;
  const query = new URLSearchParams(location.search);
  const num = (k, d) => { const v = parseFloat(query.get(k)); return Number.isFinite(v) ? v : d; };
  const DEFAULT_SEED = 42;
  const seed = query.has('seed') ? (parseInt(query.get('seed'), 10) >>> 0) : DEFAULT_SEED;

  // let the page paint its words first; growing the valley and compiling shaders takes a second or two
  requestAnimationFrame(() => setTimeout(boot, 30));
  function boot() {
  const canvas = document.getElementById('view');
  const fail = (msg) => { const el = document.getElementById('fail'); el.textContent = msg; el.hidden = false; document.body.classList.remove('loading'); };
  const G = WS.makeGL(canvas);
  if (!G) { fail('Watershed needs WebGL2, which this browser did not provide.'); return; }
  const gl = G.gl;

  const W = WS.makeWorld(seed), sim = WS.makeSim(W);
  for (let n = Math.round(num('warm', 2.5) * WS.DAY * 30); n > 0; n--) sim.step(1 / 30);
  let R;
  try { R = WS.makeRenderer(G, W, sim); } catch (err) { console.error(err); fail('The graphics card refused a shader: ' + err.message); return; }

  /* ---------- time ---------- */
  const H = 1 / 60;
  const state = WS.state = { speed: num('speed', 1), paused: false, follow: null, seed, fps: 60, q: 1, sim, W };
  const holdTod = query.has('tod') ? num('tod', 0.3) : -1;
  let acc = 0, last = 0, time = 0, hurry = 0;

  /* ---------- camera: circles a point on the valley floor ---------- */
  const cam = WS.cam = { az: num('az', 0.3), el: num('el', 0.6), dist: 200, tx: WX / 2, ty: 3, tz: WZ / 2 + 6, fov: 0.5,
    eye: [0, 0, 0], view: mat.create(), proj: mat.create(), vp: mat.create() };
  const home = { az: cam.az, el: cam.el, tx: cam.tx, tz: cam.tz };
  const noSway = query.has('still') || matchMedia('(prefers-reduced-motion: reduce)').matches;
  let userDist = query.has('dist'), sway = 0, calm = 0, base = cam.az, shift = 0;
  // with the words showing, the valley sits a little right of centre to leave them a clear strip of sky
  const roomy = () => innerWidth > 860 && innerHeight > 620 && !document.body.classList.contains('bare');
  if (userDist) cam.dist = num('dist', 200);
  // the one staged moment: open close on the rapids, then draw back until the whole block is in view
  const rapids = W.pointAt(W.sCascade + 4, {});
  let intro = noSway || userDist || query.has('az') ? -1 : 0;
  function fitDistance() {
    const aspect = canvas.width / canvas.height;
    return clamp(Math.max((roomy() ? 140 : 126) / (Math.tan(cam.fov / 2) * aspect), 190), 150, 560);
  }
  function placeCamera() {
    const ce = Math.cos(cam.el), se = Math.sin(cam.el);
    cam.eye[0] = cam.tx + Math.sin(cam.az) * ce * cam.dist;
    cam.eye[1] = cam.ty + se * cam.dist;
    cam.eye[2] = cam.tz + Math.cos(cam.az) * ce * cam.dist;
    mat.perspective(cam.proj, cam.fov, canvas.width / canvas.height, Math.max(2, cam.dist * 0.06), cam.dist + 520);
    cam.proj[8] = -shift;
    mat.lookAt(cam.view, cam.eye[0], cam.eye[1], cam.eye[2], cam.tx, cam.ty, cam.tz, 0, 1, 0);
    mat.mul(cam.vp, cam.proj, cam.view);
  }
  // where a point of the valley is on the screen, in CSS pixels (null if behind the camera)
  const clip = [0, 0, 0, 0];
  WS.toScreen = function (x, y, z) {
    mat.apply(cam.vp, x, y, z, clip);
    if (clip[3] <= 0) return null;
    return { x: (clip[0] / clip[3] * 0.5 + 0.5) * innerWidth, y: (0.5 - clip[1] / clip[3] * 0.5) * innerHeight, w: clip[3] };
  };

  /* ---------- picture size: as sharp as the graphics card can keep up with ---------- */
  const fixedQ = query.has('q');
  let q = num('q', 0.85), samples = num('aa', 4), ceiling = 1, ema = 0, frames = 0, quiet = 0, since = 0, refresh = 1 / 60;
  function fit() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(2, Math.round(innerWidth * dpr)), h = Math.max(2, Math.round(innerHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    R.size(Math.max(2, Math.round(w * q)), Math.max(2, Math.round(h * q)), samples);
    if (!userDist) cam.dist = fitDistance();
  }
  addEventListener('resize', fit);
  function pace(real) {
    if (fixedQ || !(real > 0)) return;
    const goal = Math.max(refresh, 1 / 75);
    if (!ema) ema = goal;
    ema += (real - ema) * 0.08;
    since += real;
    if (++frames < 45) return;
    if (ema > goal * 1.17 && samples > 2 && !query.has('aa')) {       // first give up some edge smoothing, then picture size
      samples = 2; frames = 0; quiet = 0; ema = goal; fit();
    } else if (ema > goal * 1.17 && q > 0.6) {
      q = Math.max(0.6, q * 0.86); ceiling = q; since = 0; frames = 0; quiet = 0; ema = goal; fit();
    } else if (ema < goal * 1.045 && q < ceiling) {
      if (++quiet > 150) { q = Math.min(ceiling, q / 0.86); frames = 0; quiet = 0; fit(); }
    } else quiet = 0;
    if (since > 25 && ceiling < 1) { ceiling = Math.min(1, ceiling / 0.86); since = 0; }
  }

  /* ---------- mouse: drag to turn, wheel to come closer, right-drag to slide, click an animal to follow it ---------- */
  let drag = null;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, pan: e.button !== 0 || e.shiftKey, moved: false };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY;
    if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 4) drag.moved = true;
    if (!drag.moved) return;
    calm = time + 14; stopTour();
    if (WS.hud) WS.hud.touched();
    if (drag.pan) {
      const k = cam.dist * 0.0011;
      cam.tx = clamp(cam.tx - (Math.cos(cam.az) * dx + Math.sin(cam.az) * dy / Math.max(0.3, Math.sin(cam.el))) * k, 0, WX);
      cam.tz = clamp(cam.tz - (-Math.sin(cam.az) * dx + Math.cos(cam.az) * dy / Math.max(0.3, Math.sin(cam.el))) * k, 0, WZ);
      state.follow = null;
    } else {
      cam.az -= dx * 0.005; base = cam.az;
      cam.el = clamp(cam.el + dy * 0.004, 0.16, 1.35);
    }
  });
  const release = (e) => {
    if (drag && !drag.moved && e.type === 'pointerup') pick(e.clientX, e.clientY);
    drag = null;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    cam.dist = clamp(cam.dist * Math.exp(e.deltaY * 0.0012), 32, 560);
    userDist = true; calm = time + 14; stopTour();
    if (WS.hud) WS.hud.touched();
  }, { passive: false });

  const KINDS = ['deer', 'wolves', 'foxes', 'rabbits', 'bear'];
  function pick(px, py) {
    let best = 30, hit = null;
    for (const k of KINDS) {
      for (const a of (k === 'bear' ? (sim.bear ? [sim.bear] : []) : sim[k])) {
        if (a.hidden) continue;
        const p = WS.toScreen(a.x, W.groundY(a.x, a.z) + 0.8, a.z);
        if (!p) continue;
        const d = Math.hypot(p.x - px, p.y - py);
        if (d < best) { best = d; hit = a; }
      }
    }
    stopTour();
    state.follow = hit;
    if (hit) { userDist = true; if (cam.dist > 95) zoomTo = 70; }
    if (WS.hud) WS.hud.followed(hit);
  }
  let zoomTo = 0;
  WS.goHome = function () { state.follow = null; zoomTo = fitDistance(); userDist = false; cam.tx = home.tx; cam.tz = home.tz; cam.el = home.el; base = cam.az = home.az; if (WS.hud) WS.hud.followed(null); };

  /* ---------- stills and video ---------- */
  let wantStill = false, recorder = null;
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  WS.record = function () {
    if (!recorder) {
      recorder = WS.videoRecorder(canvas, { name: () => `watershed-${seed}`, interval: () => refresh, save: download,
        status: (s) => {
          document.body.classList.toggle('rec', !!s);
          if (s) document.getElementById('rec').textContent = s === 'starting' ? 'Getting ready to record…' : s === 'saving' ? 'Saving the video…' : 'Recording. Press V to stop.';
        } });
    }
    recorder.toggle();
  };
  WS.still = () => { wantStill = true; };
  // how long one frame really takes to draw, in milliseconds (draws n frames back to back and waits for the card to finish)
  WS.R = R;
  WS.bench = function (n) {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) R.draw(cam, state.env, 1, time, lens);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    return (performance.now() - t0) / n;
  };
  WS.stepCost = function (n) { const t0 = performance.now(); for (let i = 0; i < n; i++) sim.step(1 / 30); return (performance.now() - t0) / n; };

  /* ---------- "show me around": the camera goes looking for something to watch ---------- */
  const tour = WS.tour = { on: false, until: 0, shot: 0, el: 0.56 };
  WS.toggleTour = function () {
    tour.on = !tour.on; tour.until = 0;
    if (WS.hud) WS.hud.touched();
    if (!tour.on) WS.goHome();
    if (WS.hud) WS.hud.sync();
  };
  function stopTour() { if (tour.on) { tour.on = false; if (WS.hud) WS.hud.sync(); } }
  const anyOf = (list, ok) => { const c = list.filter(ok); return c.length ? c[Math.floor(Math.random() * c.length)] : null; };
  function look(a, dist, el) { state.follow = a; userDist = true; zoomTo = dist; tour.el = el; if (WS.hud) WS.hud.followed(a); }
  function tourStep() {
    const p = sim.pack;
    if (p.st === 'hunt' && p.target && p.target.alive && state.follow !== p.target) { tour.until = time + 14; look(p.target, 66, 0.5); return; }
    if (time < tour.until) return;
    tour.shot++;
    const kind = tour.shot % 6;
    let a = null;
    if (kind === 0) {                       // every so often, step back and take in the whole valley
      state.follow = null; if (WS.hud) WS.hud.followed(null);
      zoomTo = fitDistance(); userDist = false; cam.tx = home.tx; cam.tz = home.tz; tour.el = 0.6; tour.until = time + 11;
      return;
    }
    if (kind === 1 || kind === 4) a = anyOf(sim.deer, (d) => d.st === 'graze' || d.st === 'drink' || d.st === 'follow');
    else if (kind === 2) a = p.leader && p.leader.alive ? p.leader : anyOf(sim.foxes, (f) => f.st !== 'rest');
    else if (kind === 3) a = (sim.bear && sim.bear.st !== 'sleep' ? sim.bear : null) || anyOf(sim.foxes, (f) => f.st !== 'rest') || anyOf(sim.rabbits, (r) => !r.hidden);
    else a = anyOf(sim.rabbits, (r) => !r.hidden) || anyOf(sim.deer, () => true);
    if (!a) { tour.until = time + 1; return; }
    look(a, a.kind === 'rabbit' ? 40 : a.kind === 'deer' ? 58 : 50, 0.36 + Math.random() * 0.22);
    tour.until = time + 12 + Math.random() * 5;
  }
  WS.setSpeed = (s) => { state.speed = s; state.paused = false; if (WS.hud) WS.hud.sync(); };
  WS.togglePause = () => { state.paused = !state.paused; if (WS.hud) WS.hud.sync(); };

  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === ' ') { WS.togglePause(); e.preventDefault(); }
    else if (k === '1') WS.setSpeed(1);
    else if (k === '2') WS.setSpeed(4);
    else if (k === '3') WS.setSpeed(16);
    else if (k === 's') WS.still();
    else if (k === 'v') WS.record();
    else if (k === 'f') { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); }
    else if (k === 'h') document.body.classList.toggle('bare');
    else if (k === 't') WS.toggleTour();
    else if (k === 'a') { if (WS.audio) { WS.audio.toggle(); if (WS.hud) WS.hud.sync(); } }
    else if (k === 'w') { sim.setWolves(!sim.wolvesAllowed); if (WS.hud) WS.hud.sync(); }
    else if (k === 'escape' || k === '0') { stopTour(); WS.goHome(); }
    else if (k === 'r') { const p = new URLSearchParams(location.search); p.set('seed', String((Math.random() * 1e6) >>> 0)); location.search = p.toString(); }
    else if (WS.hud && WS.hud.key) WS.hud.key(k);
  });

  /* ---------- the loop ---------- */
  const lens = WS.lens = { focus: 0.5, band: 0.13, blur: 7, grain: 0.022, wall0: 0, wall1: 0 };
  function frame(now) {
    const real = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
    last = now;
    time += real;
    const h = state.speed >= 8 ? H * 2 : H;        // hurried along, the valley takes longer strides (half the work)
    if (!state.paused) {
      acc += real * state.speed;
      let n = 0;
      while (acc >= h && n < 30) { sim.step(h); acc -= h; n++; }
      if (acc >= h) acc = 0;
    }
    hurry += ((state.speed >= 8 && !state.paused ? 1 : 0) - hurry) * Math.min(1, real * 1.5);

    // the camera: follows a chosen animal, otherwise drifts a little from side to side when left alone
    if (tour.on) { tourStep(); cam.el += (tour.el - cam.el) * Math.min(1, real * 0.9); cam.az += real * 0.035; base = cam.az; }
    const f = state.follow;
    if (f && !f.alive) { state.follow = null; if (WS.hud) WS.hud.followed(null); }
    if (state.follow) {
      const k = Math.min(1, real * 3);
      cam.tx += (f.x - cam.tx) * k; cam.tz += (f.z - cam.tz) * k; cam.ty += (W.groundY(f.x, f.z) + 1 - cam.ty) * k;
    } else cam.ty += (3 - cam.ty) * Math.min(1, real * 2);
    if (zoomTo) { cam.dist += (zoomTo - cam.dist) * Math.min(1, real * 2.5); if (Math.abs(zoomTo - cam.dist) < 0.5) zoomTo = 0; }
    if (!noSway && !tour.on && time > calm && !drag) { sway += real * 0.045; cam.az = base + 0.24 * Math.sin(sway) * smooth(0, 6, time - calm); }
    else if (!tour.on) { base = cam.az; sway = 0; }
    if (intro >= 0) {
      intro += real;
      const k = smooth(0.4, 5.6, intro);
      cam.dist = lerp(64, fitDistance(), k); cam.tx = lerp(rapids.x, home.tx, k); cam.tz = lerp(rapids.z, home.tz, k); cam.el = lerp(0.4, home.el, k);
      if (intro > 5.8 || drag || userDist || tour.on || state.follow) intro = -1;
    }
    const room = roomy();
    shift += ((room ? 0.15 : 0) - shift) * Math.min(1, real * 3);
    if (!userDist && !zoomTo) cam.dist += (fitDistance() - cam.dist) * Math.min(1, real * 3);
    lens.wall0 = room ? 210 / innerWidth : 0; lens.wall1 = room ? 480 / innerWidth : 0;
    placeCamera();

    const dayf = holdTod >= 0 ? holdTod : sim.dayf;
    const env = R.environment(dayf, holdTod >= 0 ? 0 : hurry);
    lens.blur = 3.5 + 10 * smooth(230, 60, cam.dist);
    lens.band = 0.13 + 0.09 * smooth(60, 240, cam.dist);
    R.draw(cam, env, state.paused ? 1 : Math.min(1, acc / h), time, lens);
    if (recorder) recorder.grab();
    if (wantStill) { wantStill = false; canvas.toBlob((b) => b && download(b, `watershed-${seed}.png`), 'image/png'); }

    pace(real);
    state.fps += (1 / Math.max(real, 1e-3) - state.fps) * 0.05;
    state.q = q; state.env = env; state.time = time;
    if (WS.hud) WS.hud.update(real);
    if (WS.audio) WS.audio.update(real);
    requestAnimationFrame(frame);
  }

  fit();
  placeCamera();
  if (WS.makeAudio) WS.audio = WS.makeAudio(state);
  if (WS.makeHud && !query.has('bare')) WS.hud = WS.makeHud(state);
  else if (query.has('bare')) document.body.classList.add('bare');
  // a few idle frames first, to learn how often this display really refreshes
  const gaps = [];
  let prev = 0;
  (function listen(now) {
    if (prev) gaps.push((now - prev) / 1000);
    prev = now;
    if (gaps.length < 9) { requestAnimationFrame(listen); return; }
    gaps.sort((a, b) => a - b);
    refresh = clamp(gaps[4], 1 / 240, 1 / 20);
    requestAnimationFrame(frame);
  })(0);
  document.body.classList.remove('loading');
  state.loadMs = Math.round(performance.now());
  }
})();
