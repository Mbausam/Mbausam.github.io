/* kit.js — the small shared runtime behind every piece.
 *
 * A classic script (not an ES module) so pieces open straight from disk.
 *
 *   Kit.seed, Kit.rand()      seeded randomness — ?seed=123 reproduces a run
 *   Kit.num(name, fallback)   numeric URL parameter
 *   Kit.stage(opts)           full-window canvas (2D or WebGL2), DPR-aware
 *   Kit.run({step, draw})     main loop + pause / save / record / reseed keys
 *   Kit.caption({...})        title and premise overlay (shy: true for pieces played with the pointer)
 *   Kit.key(k, fn)            extra keyboard shortcut for a piece
 *   Kit.sound(build)          opt-in audio, switched with the A key; Kit.reverb(ctx, seconds) is a ready-made room
 *   Kit.target(gl), Kit.pace() draw a costly shader pass smaller than the screen, sized by real frame times (?q=1 forces full)
 *
 * URL parameters every piece understands:
 *   ?seed=N    fixed random seed          ?t=SECONDS  start the clock later
 *   ?speed=X   time multiplier            ?warm=N     run N steps before frame one
 *   ?embed     thumbnail mode (no text)   ?shot       keep GL buffer for screenshots
 *   ?hero      backdrop of another page: no text, pointer and pause arrive by message
 */
(function (global) {
  'use strict';

  const query = new URLSearchParams(location.search);
  const num = (name, fallback) => {
    const v = parseFloat(query.get(name));
    return Number.isFinite(v) ? v : fallback;
  };
  const embed = query.has('embed');
  const shot = query.has('shot');
  // ?hero: the piece is the backdrop of another page (the portfolio's first screen). It shows no text of its
  // own, and the page around it passes the pointer on and pauses it, by message, so the page can still scroll.
  const hero = query.has('hero');

  /* ---------- seeded randomness ---------- */
  function mulberry32(a) {
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const seed = query.has('seed')
    ? (parseInt(query.get('seed'), 10) >>> 0)
    : ((Math.random() * 4294967296) >>> 0);
  const rand = mulberry32(seed);
  const range = (a, b) => a + (b - a) * rand();
  const irange = (a, b) => Math.floor(range(a, b + 1));
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const gauss = () => {
    let u = 0;
    while (u === 0) u = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
  };
  const shuffle = (arr) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };

  /* ---------- small math helpers ---------- */
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };

  /* ---------- page furniture ---------- */
  const style = document.createElement('style');
  style.textContent = `
    html, body { margin: 0; height: 100%; overflow: hidden; background: #0b0c10; }
    canvas.kit-stage { position: fixed; left: 0; top: 0; width: 100vw; height: 100vh; display: block; }
    .kit-cap { position: fixed; left: 28px; bottom: 24px; max-width: min(540px, 78vw); z-index: 5;
      color: #f4efe4; font: 15px/1.5 "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif;
      text-shadow: 0 1px 14px rgba(0,0,0,.7), 0 0 2px rgba(0,0,0,.5);
      transition: opacity 1.4s; pointer-events: none; }
    .kit-cap.kit-ink { color: #1b1a22; text-shadow: 0 1px 12px rgba(255,255,255,.85), 0 0 2px rgba(255,255,255,.6); }
    .kit-cap.kit-dim { opacity: 0; }
    .kit-cap h1 { font-size: 30px; font-weight: 500; font-style: italic; margin: 0 0 4px; letter-spacing: .01em; }
    .kit-cap p { margin: 0; }
    .kit-cap .kit-keys { margin-top: 9px; font: 11px/1.5 ui-monospace, Consolas, monospace; opacity: .62; letter-spacing: .03em; }
    .kit-cap a { pointer-events: auto; display: inline-block; margin-bottom: 10px; color: inherit; opacity: .62;
      font: 11px ui-monospace, Consolas, monospace; text-decoration: none; letter-spacing: .03em; }
    .kit-cap a:hover { opacity: 1; }
    .kit-badge { position: fixed; top: 16px; right: 18px; z-index: 6; padding: 4px 9px; border-radius: 3px;
      font: 11px ui-monospace, Consolas, monospace; color: #fff; background: #c8322b; letter-spacing: .05em; }
    .kit-fail { position: fixed; inset: 0; display: grid; place-items: center; padding: 40px; text-align: center;
      color: #f4efe4; font: 16px/1.5 Georgia, serif; }
    .kit-note { position: fixed; right: 18px; bottom: 20px; z-index: 6; padding: 5px 10px; border-radius: 3px;
      font: 11px ui-monospace, Consolas, monospace; letter-spacing: .05em; color: #f4efe4; background: rgba(12,13,17,.72);
      opacity: 0; transition: opacity .4s; pointer-events: none; }
    .kit-note.kit-on { opacity: 1; }
  `;
  document.head.appendChild(style);

  function fail(message) {
    const el = document.createElement('div');
    el.className = 'kit-fail';
    el.textContent = message;
    document.body.appendChild(el);
  }

  /* ---------- the stage: one full-window canvas ---------- */
  let main = null;
  function stage(opts) {
    opts = opts || {};
    const canvas = document.createElement('canvas');
    canvas.className = 'kit-stage';
    document.body.appendChild(canvas);
    const st = { canvas, w: 0, h: 0, dpr: 1, scale: 1, onResize: null };
    if (opts.gl) {
      const attrs = { antialias: false, alpha: false, depth: false, stencil: false,
        powerPreference: 'high-performance', preserveDrawingBuffer: shot };
      st.gl = canvas.getContext('webgl2', attrs);
      if (!st.gl) fail('This piece needs WebGL2, which this browser did not provide.');
    } else {
      st.ctx = canvas.getContext('2d', { alpha: false });
    }
    st.fit = function () {
      const dpr = Math.min(global.devicePixelRatio || 1, opts.maxDpr || 2) * st.scale;
      const w = Math.max(2, Math.round(innerWidth * dpr));
      const h = Math.max(2, Math.round(innerHeight * dpr));
      if (w === st.w && h === st.h) return;
      canvas.width = w; canvas.height = h;
      st.w = w; st.h = h; st.dpr = dpr; st.dirty = true;
      if (st.onResize) st.onResize(st);
    };
    addEventListener('resize', st.fit);
    st.fit();
    if (!main) main = st;
    return st;
  }

  /* ---------- drawing the expensive part small ----------
   * For shader pieces whose light is costly to work out. Kit.target(gl) is an off-screen picture a
   * shader can draw into at any size; the piece then lays ink, edges and grain over it at full
   * resolution, so only the soft part is ever blurry. Kit.pace() picks that size from how long
   * frames are really taking: smaller when they run long, back up when there is room. */
  function target(gl, layers) {
    layers = layers || 1;                               // a shader may write several pictures at once
    const texs = [], fbo = gl.createFramebuffer();
    for (let i = 0; i < layers; i++) texs.push(gl.createTexture());
    let w = 0, h = 0;
    return {
      get w() { return w; },
      get h() { return h; },
      // start drawing into it; its layers are left bound to texture units unit, unit + 1, ...
      begin(nw, nh, unit) {
        const fresh = nw !== w || nh !== h;
        w = nw; h = nh;
        for (let i = 0; i < layers; i++) {
          gl.activeTexture(gl.TEXTURE0 + unit + i);
          gl.bindTexture(gl.TEXTURE_2D, texs[i]);
          if (!fresh) continue;
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        if (fresh) {
          const all = [];
          for (let i = 0; i < layers; i++) {
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, texs[i], 0);
            all.push(gl.COLOR_ATTACHMENT0 + i);
          }
          gl.drawBuffers(all);
        }
        gl.viewport(0, 0, w, h);
      },
      end() { gl.bindFramebuffer(gl.FRAMEBUFFER, null); },
      // only look at it: bind its layers to texture units without drawing into it
      show(unit) {
        for (let i = 0; i < layers; i++) {
          gl.activeTexture(gl.TEXTURE0 + unit + i);
          gl.bindTexture(gl.TEXTURE_2D, texs[i]);
        }
      },
    };
  }
  let refresh = 1 / 60;                               // the display's own frame interval, measured when a piece starts
  function pace(o) {
    o = o || {};
    const min = o.min || 0.25, down = 0.8;
    let q = num('q', shot ? 1 : embed ? (o.embed || 0.45) : (o.start || 0.5));
    const fixed = shot || embed || query.has('q');     // thumbnails are throttled and would talk themselves down
    let ema = 0, frames = 0, calm = 0, ceiling = 1, since = 0;
    return {
      get q() { return q; },
      tick(real) {
        if (fixed || !(real > 0)) return;
        const goal = Math.max(refresh, 1 / 75);         // what one frame should take; no need to chase 144 a second
        if (!ema) ema = goal;
        ema += (real - ema) * 0.08;
        since += real;
        if (++frames < 45) return;
        if (ema > goal * 1.17 && q > min) {             // about one frame in six is late: draw the light smaller,
          q = Math.max(min, q * down); ceiling = q;     // and do not climb back here for a while
          since = 0; frames = 0; calm = 0; ema = goal;
        } else if (ema < goal * 1.045 && q < ceiling) { // hardly any late: after a calm stretch, try a little sharper
          if (++calm > 120) { q = Math.min(ceiling, q / down); frames = 0; calm = 0; }
        } else calm = 0;
        if (since > 20 && ceiling < 1) { ceiling = Math.min(1, ceiling / down); since = 0; }
      },
    };
  }

  /* ---------- saving stills and video ---------- */
  let pieceName = 'piece';
  function download(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  function savePNG() {
    if (!main) return;
    main.canvas.toBlob((b) => b && download(b, `${pieceName}-${seed}.png`), 'image/png');
  }
  /* ---------- saving video ----------
   * Frames go straight from the canvas to an H.264 encoder (the graphics card's own, where it has one) and are
   * written out here as a plain MP4, which every player opens.
   *
   * The browser's built-in recorder was used at first and measured wanting on a small laptop: as WebM it kept
   * only 6-10 frames a second, with a transparency layer that most players cannot show; as MP4 it left a hole
   * of two or three seconds just after the start. So this talks to the encoder itself (WebCodecs), throws away
   * the frames the encoder needs while it wakes up, and only then starts the film.
   * If the card's encoder does not answer within eight seconds the processor's is used instead, at half size so
   * that it can keep up; where WebCodecs or H.264 is missing altogether it falls back to the built-in recorder.
   * For finding out what a machine can do: ?rec=soft skips the card's encoder, ?rec=browser uses the built-in recorder.
   *
   *   const rec = videoRecorder(canvas, { name, status, interval, save });
   *   rec.toggle()   start, or stop and save        rec.grab()   call once after each frame is drawn
   *   name() -> file name without extension          status('starting' | 'recording' | 'saving' | '')
   *   interval() -> seconds per display frame        save(blob, fileName)
   */
  function videoRecorder(canvas, opts) {
    const host = typeof window !== 'undefined' ? window : globalThis;
    const TICKS = 90000;                 // the film's clock: ticks per second
    let mode = 'idle';                   // idle | warming | recording | saving | builtin
    let enc = null, desc = null, samples = [], bytes = 0, w = 0, h = 0, ew = 0, eh = 0, t0 = 0, lastKey = 0, wantKey = true;
    let warmAt = 0, fedAt = 0, warmed = 0, configs = [], builtin = null;
    const forced = host.location ? new URLSearchParams(host.location.search).get('rec') : null;

    /* --- a minimal MP4 writer: one H.264 track, index first so it starts playing at once --- */
    const text = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
    const u32 = (n) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
    const u16 = (n) => new Uint8Array([(n >>> 8) & 255, n & 255]);
    const zeros = (n) => new Uint8Array(n);
    function join(parts) {
      let n = 0;
      for (const p of parts) n += p.length;
      const out = new Uint8Array(n);
      let o = 0;
      for (const p of parts) { out.set(p, o); o += p.length; }
      return out;
    }
    const box = (type, ...parts) => { const body = join(parts); return join([u32(body.length + 8), text(type), body]); };
    const full = (type, flags, ...parts) => box(type, u32(flags), ...parts);          // version 0 plus its flags
    const UNIT = join([u32(0x10000), u32(0), u32(0), u32(0), u32(0x10000), u32(0), u32(0), u32(0), u32(0x40000000)]);
    function mp4() {
      const n = samples.length, frame = Math.max(1, Math.round(opts.interval() * TICKS));
      let total = 0;
      for (let i = 0; i < n; i++) {
        const gap = i + 1 < n ? (samples[i + 1].ts - samples[i].ts) * TICKS / 1e6 : frame;
        samples[i].dur = Math.max(1, Math.round(gap / frame)) * frame;                // whole display frames: steady motion is written as a steady rate
        total += samples[i].dur;
      }
      const runs = [];
      for (const s of samples) { const r = runs[runs.length - 1]; if (r && r[1] === s.dur) r[0]++; else runs.push([1, s.dur]); }
      const keys = [];
      samples.forEach((s, i) => { if (s.key) keys.push(i + 1); });
      const movie = Math.round(total / TICKS * 1000);
      const entry = box('avc1', zeros(6), u16(1), zeros(16), u16(ew), u16(eh), u32(0x480000), u32(0x480000), u32(0), u16(1), zeros(32), u16(24), u16(0xffff), box('avcC', desc));
      const moov = (dataAt) => box('moov',
        full('mvhd', 0, u32(0), u32(0), u32(1000), u32(movie), u32(0x10000), u16(0x100), zeros(10), UNIT, zeros(24), u32(2)),
        box('trak',
          full('tkhd', 3, u32(0), u32(0), u32(1), u32(0), u32(movie), zeros(8), u16(0), u16(0), u16(0), u16(0), UNIT, u32(ew * 65536), u32(eh * 65536)),
          box('mdia',
            full('mdhd', 0, u32(0), u32(0), u32(TICKS), u32(total), u16(0x55c4), u16(0)),
            full('hdlr', 0, u32(0), text('vide'), zeros(12), text('VideoHandler\0')),
            box('minf',
              full('vmhd', 1, zeros(8)),
              box('dinf', full('dref', 0, u32(1), full('url ', 1))),
              box('stbl',
                full('stsd', 0, u32(1), entry),
                full('stts', 0, u32(runs.length), ...runs.map((r) => join([u32(r[0]), u32(r[1])]))),
                full('stss', 0, u32(keys.length), ...keys.map(u32)),
                full('stsc', 0, u32(1), u32(1), u32(n), u32(1)),
                full('stsz', 0, u32(0), u32(n), ...samples.map((s) => u32(s.data.length))),
                full('stco', 0, u32(1), u32(dataAt)))))));
      const ftyp = box('ftyp', text('isom'), u32(0x200), text('isomiso2avc1mp41'));
      const index = moov(ftyp.length + moov(0).length + 8);                          // the pictures begin after ftyp, the index and mdat's own header
      return new Blob([ftyp, index, u32(bytes + 8), text('mdat'), ...samples.map((s) => s.data)], { type: 'video/mp4' });
    }

    /* --- the encoder --- */
    function onChunk(chunk, meta) {
      const d = meta && meta.decoderConfig && meta.decoderConfig.description;
      if (d) desc = new Uint8Array(d.buffer ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d.slice(0));
      if (chunk.timestamp < 0) {                       // an answer to a wake-up frame: the encoder is running, the film can begin
        if (mode === 'warming') { mode = 'recording'; wantKey = true; t0 = 0; opts.status('recording'); }
        return;
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, ts: chunk.timestamp, key: chunk.type === 'key', dur: 0 });
      bytes += data.length;
    }
    function submit(ts, key) {
      let f = null;
      try {
        f = new VideoFrame(canvas, { timestamp: ts, alpha: 'discard', visibleRect: { x: 0, y: 0, width: w, height: h }, displayWidth: ew, displayHeight: eh });
        enc.encode(f, { keyFrame: key });
      } catch (e) { if (f) f.close(); failed(e); return; }
      f.close();
      if (ts >= 0 && key) { lastKey = ts; wantKey = false; }
    }
    function failed(e) {
      if (e) console.warn('video:', e);
      const was = mode;
      try { if (enc && enc.state !== 'closed') enc.close(); } catch (e2) { /* already closed */ }
      enc = null;
      if (was === 'warming') wake();                                                  // it never answered: try the next kind of encoder
      else if (was === 'recording') finish();                                         // keep what was filmed so far
    }
    function finish() {
      if (samples.length > 1 && desc) opts.save(mp4(), opts.name() + '.mp4');
      samples = []; bytes = 0; mode = 'idle'; opts.status('');
    }
    // the next encoder to try: the graphics card's first, then the processor's
    function wake() {
      const config = configs.shift();
      if (!config) { enc = null; startBuiltin(); return; }
      samples = []; bytes = 0; desc = null; t0 = 0; lastKey = 0; wantKey = true; warmAt = 0; fedAt = 0; warmed = 0;
      ew = config.width; eh = config.height;
      try {
        enc = new host.VideoEncoder({ output: onChunk, error: failed });
        enc.configure(config);
      } catch (e) { enc = null; wake(); }
    }
    async function start() {
      mode = 'warming';
      opts.status('starting');
      w = canvas.width & ~1; h = canvas.height & ~1;                                  // H.264 wants even sizes: an odd last row or column is left off
      const fps = Math.round(1 / opts.interval());
      const describe = (cw, ch, hw) => {
        const blocks = Math.ceil(cw / 16) * Math.ceil(ch / 16);
        const level = blocks <= 8704 && blocks * fps <= 522240 ? '2A' : blocks <= 36864 && blocks * fps <= 983040 ? '33' : '34';
        return { codec: 'avc1.6400' + level, width: cw, height: ch, framerate: fps, bitrate: Math.min(24e6, Math.max(3e6, cw * ch * fps * 0.08)),
          latencyMode: 'realtime', avc: { format: 'avc' }, hardwareAcceleration: hw };
      };
      const half = w * h > 1.2e6;                                                     // the processor manages about a quarter of the pixels in time
      const wanted = forced === 'browser' ? [] : [describe(w, h, 'prefer-hardware'), describe(half ? (w >> 1) & ~1 : w, half ? (h >> 1) & ~1 : h, 'prefer-software')];
      if (forced === 'soft') wanted.shift();
      configs = [];
      if (host.VideoEncoder && host.VideoFrame) {
        for (const c of wanted) {
          try { if ((await host.VideoEncoder.isConfigSupported(c)).supported) configs.push(c); } catch (e) { /* not this one */ }
        }
      }
      if (mode !== 'warming') return;
      wake();
    }
    function startBuiltin() {
      enc = null; samples = []; bytes = 0;
      const kinds = [['video/mp4;codecs=avc1.64002A', 'mp4', 60], ['video/mp4;codecs=avc1.42E01F', 'mp4', 60], ['video/webm;codecs=vp8', 'webm', 30],
        ['video/webm;codecs=vp9', 'webm', 30], ['video/webm', 'webm', 30]];
      const kind = host.MediaRecorder ? kinds.find((k) => host.MediaRecorder.isTypeSupported(k[0])) : null;
      if (!kind) { mode = 'idle'; opts.status(''); return; }
      const chunks = [];
      builtin = new host.MediaRecorder(canvas.captureStream(kind[2]), { mimeType: kind[0], videoBitsPerSecond: 10e6 });
      builtin.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      builtin.onstop = () => { opts.save(new Blob(chunks, { type: kind[0].split(';')[0] }), opts.name() + '.' + kind[1]); builtin = null; mode = 'idle'; opts.status(''); };
      builtin.start();
      mode = 'builtin';
      opts.status('recording');
    }
    async function toggle() {
      if (mode === 'saving') return;
      if (mode === 'builtin') { builtin.stop(); return; }
      if (mode === 'idle') { start(); return; }
      const was = mode;
      mode = 'saving';
      opts.status('saving');
      // wait for the last frames to come out of the encoder, but never for ever
      try { if (enc && was === 'recording') await Promise.race([enc.flush(), new Promise((r) => setTimeout(r, 4000))]); } catch (e) { /* take what there is */ }
      try { if (enc && enc.state !== 'closed') enc.close(); } catch (e) { /* already closed */ }
      enc = null;
      if (was !== 'recording') samples = [];
      finish();
    }
    // call once after each frame has been drawn
    function grab() {
      if (!enc || (mode !== 'warming' && mode !== 'recording')) return;
      if ((canvas.width & ~1) !== w || (canvas.height & ~1) !== h) { toggle(); return; }   // the picture changed size: end the film here
      const now = performance.now();
      if (mode === 'warming') {                        // a steady trickle of frames until the encoder answers; these are not kept
        if (!warmAt) warmAt = now;
        if (now - fedAt > 100 && enc.encodeQueueSize <= 3) { fedAt = now; submit(-1 - warmed, warmed === 0); warmed++; }
        if (now - warmAt > 8000) failed(new Error('this encoder did not answer in eight seconds'));
        return;
      }
      if (!t0) t0 = now;
      if (enc.encodeQueueSize > 2) return;             // the encoder is behind: let this frame go rather than fall further back
      const ts = Math.round((now - t0) * 1000);
      submit(ts, wantKey || ts - lastKey > 2e6);
      if (bytes > 1.5e9 || ts > 20 * 60e6) toggle();   // stop before the file outgrows one MP4 data box, or memory
    }
    return { toggle, grab, get mode() { return mode; } };
  }
  let rec = null, badge = null;
  function recStatus(state) {
    if (!state) { if (badge) { badge.remove(); badge = null; } return; }
    if (!badge) { badge = document.createElement('div'); badge.className = 'kit-badge'; document.body.appendChild(badge); }
    badge.textContent = state === 'starting' ? '● starting…' : state === 'saving' ? 'saving the video…' : '● REC — press V to stop';
  }
  function toggleRecording() {
    if (!main) return;
    if (!rec) rec = videoRecorder(main.canvas, { name: () => `${pieceName}-${seed}`, status: recStatus, interval: () => refresh, save: download });
    rec.toggle();
  }

  /* ---------- sound ----------
   * Opt-in: browsers only allow audio after a key or click, so nothing plays until A is pressed.
   * A piece registers a builder:  Kit.sound((audioContext, output) => { ...connect nodes to output... })
   * The kit owns the on/off fade and a limiter, so a piece cannot blast anyone's ears. */
  let soundBuild = null, audio = null, soundOn = false, noteTimer = 0;
  const sound = (build) => { soundBuild = build; };
  function note(text) {
    let el = document.querySelector('.kit-note');
    if (!el) {
      el = document.createElement('div');
      el.className = 'kit-note';
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.classList.add('kit-on');
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => el.classList.remove('kit-on'), 2200);
  }
  function toggleSound() {
    if (!soundBuild || embed || hero) return;
    const AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) { note('no sound in this browser'); return; }
    if (!audio) {
      const ctx = new AC();
      const master = ctx.createGain();
      master.gain.value = 0;
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -12; limiter.knee.value = 12; limiter.ratio.value = 8;
      limiter.attack.value = 0.003; limiter.release.value = 0.25;
      master.connect(limiter);
      limiter.connect(ctx.destination);
      audio = { ctx, master };
      Promise.resolve().then(() => soundBuild(ctx, master)).catch((err) => {
        console.warn(err);
        note('sound failed to start');
      });
    }
    soundOn = !soundOn;
    const now = audio.ctx.currentTime;
    audio.master.gain.cancelScheduledValues(now);
    audio.master.gain.setTargetAtTime(soundOn ? 1 : 0, now, 0.3);
    if (soundOn) audio.ctx.resume();
    else setTimeout(() => { if (!soundOn && audio) audio.ctx.suspend(); }, 1800);
    note(soundOn ? 'sound on' : 'sound off');
  }
  // a plain reverb: noise that dies away, used as the room
  function reverb(ctx, seconds) {
    const n = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3);
    }
    const node = ctx.createConvolver();
    node.buffer = buf;
    return node;
  }

  /* ---------- keys ---------- */
  const extraKeys = {};
  const key = (k, fn) => { extraKeys[k.toLowerCase()] = fn; };

  /* ---------- main loop ---------- */
  function run(o) {
    const speed = num('speed', 1);
    const warm = Math.max(0, Math.floor(num('warm', 0)));
    let t = num('t', 0), last = 0, paused = false, wantStill = false, redraw = true;

    for (let i = 0; i < warm; i++) { if (o.step) o.step(1 / 60, t); t += 1 / 60; }

    function frame(now) {
      const real = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
      last = now;
      if (!paused) {
        const dt = real * speed;
        if (o.step) o.step(dt, t);
        t += dt;
      }
      // while paused the picture is only redrawn when something asks for it, so a paused piece costs nothing
      if (!paused || redraw || wantStill || (main && main.dirty)) {
        o.draw(t, paused ? 0 : real);
        if (rec) rec.grab();               // a frame for the film, taken while the picture is fresh
        redraw = false;
        if (main) main.dirty = false;
        if (!announced) { announced = true; global.parent.postMessage({ kit: 'ready' }, '*'); }   // the page can lift its still picture now
      }
      if (wantStill) { wantStill = false; savePNG(); }
      requestAnimationFrame(frame);
    }
    function setPaused(p) {
      paused = p; redraw = true;
      if (audio && soundOn) { if (p) audio.ctx.suspend(); else audio.ctx.resume(); }
    }
    // the gallery pauses previews that have scrolled out of view
    if (embed || hero) addEventListener('message', (e) => {
      const m = e.data;
      if (!m || typeof m !== 'object') return;
      if (m.kit === 'pause') setPaused(true);
      else if (m.kit === 'play') setPaused(false);
      else if (hero && m.kit === 'pointer' && Number.isFinite(m.x) && Number.isFinite(m.y)) {
        // the page outside owns the real pointer; it sends where it is as fractions of this window,
        // and the piece hears an ordinary pointer event, so no piece needs to know about any of this
        dispatchEvent(new PointerEvent(m.down ? 'pointerdown' : 'pointermove', {
          clientX: clamp(m.x, 0, 1) * innerWidth, clientY: clamp(m.y, 0, 1) * innerHeight,
          bubbles: true, pointerType: 'mouse', isPrimary: true,
        }));
      }
    });
    let announced = !hero || global.parent === global;

    addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === ' ') { setPaused(!paused); e.preventDefault(); }
      else if (k === 's') wantStill = true;
      else if (k === 'v') toggleRecording();
      else if (k === 'a') toggleSound();
      else if (k === 'f') {
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen().catch(() => {});
      } else if (k === 'r') {
        const p = new URLSearchParams(location.search);
        p.set('seed', String((Math.random() * 4294967296) >>> 0));
        p.delete('t'); p.delete('warm');
        location.search = p.toString();
      } else if (k === 'h') {
        const cap = document.querySelector('.kit-cap');
        if (cap) cap.style.display = cap.style.display === 'none' ? '' : 'none';
      } else if (extraKeys[k]) extraKeys[k](e);
    });

    o.draw(t, 0);               // never show a blank first frame
    // a few idle frames first, to learn how often this display really refreshes (pace() judges frames against it)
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
    return { get t() { return t; }, get paused() { return paused; } };
  }

  /* ---------- caption ---------- */
  function caption(c) {
    document.title = c.title;
    pieceName = c.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (embed || hero) return;
    const el = document.createElement('div');
    el.className = 'kit-cap' + (c.ink ? ' kit-ink' : '');
    const back = document.createElement('a');
    back.href = '../index.html';
    back.textContent = '← all pieces';
    const h = document.createElement('h1');
    h.textContent = c.title;
    const p = document.createElement('p');
    p.textContent = c.premise;
    const k = document.createElement('p');
    k.className = 'kit-keys';
    k.textContent = (c.keys ? c.keys + '   ·   ' : '') +
      'space pause  ·  S still  ·  V video  ·  R reseed  ·  F fullscreen  ·  H hide text';
    el.append(back, h, p, k);
    document.body.appendChild(el);
    let timer = 0;
    const wake = () => {
      el.classList.remove('kit-dim');
      clearTimeout(timer);
      timer = setTimeout(() => el.classList.add('kit-dim'), 9000);
    };
    // a piece played with the pointer (shy: true) would never let its caption fade,
    // so there the text only comes back when the pointer visits its corner
    addEventListener('pointermove', (e) => {
      if (!c.shy || (e.clientX < 620 && e.clientY > innerHeight - 230)) wake();
    });
    wake();
  }

  global.Kit = {
    seed, rand, range, irange, pick, gauss, shuffle,
    clamp, lerp, smooth,
    num, embed, shot, hero, query,
    stage, run, caption, key, fail,
    sound, reverb, note,
    get sounding() { return soundOn; },
    target, pace,
  };
})(window);
