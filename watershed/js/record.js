/* record.js — saving video from the valley (the V key).
 * The recorder itself is shared with the Unseen gallery's kit; this file only hangs it on WS.
 */
(function () {
  'use strict';
  const WS = window.WS;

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

  WS.videoRecorder = videoRecorder;
})();
