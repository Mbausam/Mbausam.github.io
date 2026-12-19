/* audio.js — the sound of the valley, off until asked for (browsers only allow sound after a click or key).
 *
 *   river    filtered noise, louder as the camera comes down to the water
 *   wind     low noise that swells and falls
 *   birds    short sliding whistles by day: as many as there are birds, so they thin out when the willows go
 *   crickets pulsed high notes after dark, as many as the banks are green
 *   wolves   a howl or two at dusk, while there is a pack to howl
 *
 * Everything is synthesised here; there are no sound files. A limiter sits on the output.
 */
(function () {
  'use strict';
  const WS = window.WS;
  const { clamp, smooth } = WS;

  // the whole instrument, built on any audio context (a live one, or an offline one for measuring levels)
  function build(ctx) {
    const master = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -14; limiter.knee.value = 12; limiter.ratio.value = 8; limiter.attack.value = 0.004; limiter.release.value = 0.25;
    master.connect(limiter); limiter.connect(ctx.destination);

    const len = Math.floor(ctx.sampleRate * 2.6), ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3); }
    const room = ctx.createConvolver(); room.buffer = ir;
    const wet = ctx.createGain(); wet.gain.value = 0.3;
    room.connect(wet); wet.connect(master);

    const nb = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate), nd = nb.getChannelData(0);
    let last = 0;
    for (let i = 0; i < nd.length; i++) { last = (last + 0.04 * (Math.random() * 2 - 1)) / 1.04; nd[i] = last * 6 + (Math.random() * 2 - 1) * 0.25; }   // mostly low rumble, some hiss
    const noise = ctx.createBufferSource(); noise.buffer = nb; noise.loop = true; noise.start();
    const band = (type, f, q, g) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; const gn = ctx.createGain(); gn.gain.value = g; noise.connect(b); b.connect(gn); gn.connect(master); return gn; };
    const river = band('bandpass', 700, 0.5, 0.05), hiss = band('bandpass', 2600, 0.9, 0.012), wind = band('lowpass', 380, 0.3, 0.03);

    function voice(pan, toRoom) {
      const g = ctx.createGain(); g.gain.value = 0;
      const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      if (p) { p.pan.value = pan; g.connect(p); p.connect(master); if (toRoom) p.connect(room); } else { g.connect(master); if (toRoom) g.connect(room); }
      return g;
    }
    // a bird: a few quick whistles, each sliding in pitch
    function chirp(t, base, pan, vol) {
      const g = voice(pan, true), n = 2 + Math.floor(Math.random() * 4), up = Math.random() < 0.6 ? 1 : -1;
      let at = t;
      for (let k = 0; k < n; k++) {
        const o = ctx.createOscillator(), dur = 0.05 + Math.random() * 0.07, f = base * (1 + (Math.random() - 0.5) * 0.25);
        o.type = 'sine';
        o.frequency.setValueAtTime(f, at);
        o.frequency.exponentialRampToValueAtTime(f * (1 + up * (0.12 + Math.random() * 0.25)), at + dur);
        g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.012); g.gain.linearRampToValueAtTime(0, at + dur);
        o.connect(g); o.start(at); o.stop(at + dur + 0.02);
        at += dur + 0.03 + Math.random() * 0.06;
      }
      return at - t;
    }
    // a cricket: one high note switched on and off quickly, for about half a second
    function cricket(t, f, pan, vol) {
      const g = voice(pan, false), o = ctx.createOscillator(), pulses = 9 + Math.floor(Math.random() * 6), curve = new Float32Array(pulses * 8);
      for (let i = 0; i < curve.length; i++) curve[i] = (i % 8 < 4 ? vol : 0) * Math.sin(Math.PI * (i + 0.5) / curve.length);
      o.type = 'sine'; o.frequency.value = f;
      const dur = pulses * 0.036;
      g.gain.setValueCurveAtTime(curve, t, dur);
      o.connect(g); o.start(t); o.stop(t + dur + 0.02);
    }
    // a wolf: a slow rise, a long held note that wavers, and a fall
    function howl(t, pitch, pan, vol) {
      const g = voice(pan, true), o = ctx.createOscillator(), lp = ctx.createBiquadFilter(), vib = ctx.createOscillator(), vg = ctx.createGain();
      o.type = 'triangle'; lp.type = 'lowpass'; lp.frequency.value = 1100;
      o.frequency.setValueAtTime(pitch * 0.66, t);
      o.frequency.exponentialRampToValueAtTime(pitch, t + 0.7);
      o.frequency.setValueAtTime(pitch, t + 2.9);
      o.frequency.exponentialRampToValueAtTime(pitch * 0.74, t + 3.9);
      vib.frequency.value = 5.2; vg.gain.value = pitch * 0.012; vib.connect(vg); vg.connect(o.frequency);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.5); g.gain.setValueAtTime(vol, t + 2.9); g.gain.linearRampToValueAtTime(0, t + 4.1);
      o.connect(lp); lp.connect(g); o.start(t); vib.start(t); o.stop(t + 4.2); vib.stop(t + 4.2);
    }
    return { ctx, master, river, hiss, wind, chirp, cricket, howl };
  }

  WS.makeAudio = function (state) {
    const sim = state.sim, A = { on: false };
    let au = null, nextBird = 0, nextCricket = 0, lastHowl = -99, wasDusk = false, tick = 0;
    A.toggle = function () {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      if (!au) { au = build(new AC()); au.master.gain.value = 0; }
      A.on = !A.on;
      const now = au.ctx.currentTime;
      au.master.gain.cancelScheduledValues(now);
      au.master.gain.setTargetAtTime(A.on ? 1 : 0, now, 0.35);
      if (A.on) au.ctx.resume(); else setTimeout(() => { if (!A.on && au) au.ctx.suspend(); }, 1800);
      return A.on;
    };
    A.update = function (real) {
      if (!au || !A.on) return;
      if (state.paused) { if (au.ctx.state === 'running') au.ctx.suspend(); return; }
      if (au.ctx.state === 'suspended') au.ctx.resume();
      tick += real;
      if (tick < 0.2) return;
      tick = 0;
      const now = au.ctx.currentTime, cam = WS.cam, near = smooth(280, 45, cam.dist), day = state.env ? state.env.day : 1;
      au.river.gain.setTargetAtTime(0.03 + 0.07 * near, now, 0.4);
      au.hiss.gain.setTargetAtTime(0.006 + 0.02 * near, now, 0.4);
      au.wind.gain.setTargetAtTime(0.02 + 0.02 * (0.5 + 0.5 * Math.sin(now * 0.13)) * (1 - 0.5 * near), now, 0.8);
      // birds sing by day, more of them the more birds there are
      if (day > 0.5 && now > nextBird) {
        const many = clamp(sim.birds.length / 30, 0, 1.3);
        if (many > 0.03) au.chirp(now + 0.05, 2300 + Math.random() * 2100, Math.random() * 1.6 - 0.8, 0.018 + 0.02 * Math.random());
        nextBird = now + (0.5 + Math.random() * 2.2) / Math.max(0.15, many);
      }
      // crickets after dark, along green banks
      if (day < 0.25 && now > nextCricket) {
        const green = clamp(sim.cover || 0, 0, 1);
        if (green > 0.2) au.cricket(now + 0.05, 3900 + Math.random() * 700, Math.random() * 1.6 - 0.8, (0.006 + 0.008 * Math.random()) * green);
        nextCricket = now + 0.35 + Math.random() * 0.9 / Math.max(0.3, green);
      }
      // the pack howls as the light goes
      const dusk = sim.dayf > WS.DAYLIGHT - 0.05 && sim.dayf < WS.DAYLIGHT + 0.06;
      if (dusk && !wasDusk && sim.pack.n >= 2 && now - lastHowl > 40) {
        lastHowl = now;
        au.howl(now + 0.4, 430, -0.3, 0.045);
        au.howl(now + 2.3, 510, 0.35, 0.035);
      }
      wasDusk = dusk;
    };
    return A;
  };

  // for checking loudness without ears: render twelve busy seconds offline and report the levels second by second
  WS.audioTest = async function () {
    const rate = 44100, secs = 12, off = new OfflineAudioContext(2, rate * secs, rate), au = build(off);
    au.master.gain.value = 1; au.river.gain.value = 0.1; au.hiss.gain.value = 0.026; au.wind.gain.value = 0.04;
    for (let t = 0.2; t < 6; t += 0.45) au.chirp(t, 2300 + Math.random() * 2100, Math.random() * 1.6 - 0.8, 0.038);
    for (let t = 6; t < 11.5; t += 0.4) au.cricket(t, 3900 + Math.random() * 700, Math.random() * 1.6 - 0.8, 0.014);
    au.howl(6.5, 430, -0.3, 0.045); au.howl(8.2, 510, 0.35, 0.035);
    const buf = await off.startRendering(), out = [];
    for (let s = 0; s < secs; s++) {
      let peak = 0, sum = 0;
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        for (let i = s * rate; i < (s + 1) * rate; i++) { const v = Math.abs(d[i]); if (v > peak) peak = v; sum += v * v; }
      }
      out.push({ s, peak: +peak.toFixed(3), rms: +Math.sqrt(sum / (2 * rate)).toFixed(4) });
    }
    return out;
  };
})();
