/* sim.js — everything that lives in the valley, and how each thing leans on the others.
 *
 *   grass   grows where the ground is moist; deer and rabbits crop it
 *   willows root along the banks; deer browse them down if they are left in peace there
 *   deer    graze, drink, bed down, breed when well fed, starve when not, and remember danger
 *   wolves  one pack with a den; it patrols the river, hunts the weak, and leaves fear behind it
 *   rabbits live around warrens; foxes stalk them; both breed only as fast as their food allows
 *   fish    are as many as the river is deep, shaded and clear
 *   river   keeps its narrow, deep, clear shape only while willow roots hold its banks
 *
 * No browser API in here: WS.makeSim(world) can be stepped in Node to check the balance holds.
 */
(function (root) {
  'use strict';
  const WS = root.WS;
  const { clamp, lerp, smooth, TAU, wrap, WX, WZ, RIV } = WS;

  const DAY = 96;                 // seconds in a day at normal speed
  const DAYLIGHT = 0.76;          // share of the day the sun is up
  WS.DAY = DAY; WS.DAYLIGHT = DAYLIGHT;

  const P = WS.P = {
    grassR: 2.3 / DAY, willowR: 1.1 / DAY,

    deerBite: 0.5, deerGain: 0.03, deerBurn: 0.46 / DAY, deerThirst: 1.3 * DAY,
    deerWalk: 2.3, deerRun: 8.4,
    deerLife: 20 * DAY, deerAdult: 3 * DAY, deerWean: 1.5 * DAY, deerGest: 1.4 * DAY, deerCool: 2.0 * DAY,
    deerFertE: 0.68, deerConceive: 1.3 / DAY, deerCap: 150,
    deerSee: 15, deerSeeStalk: 12.5, fearW: 1.3, bankRisk: 1.5, willowTaste: 0.9,

    wolfTrot: 4.2, wolfStalk: 2.9, wolfSprint: 9.0, wolfTired: 6.8, wolfStam: 7.5,
    wolfHungerT: 1.05 * DAY, wolfStarve: 2.3, wolfKill: 0.5, meals: 3.6,
    wolfLife: 26 * DAY, wolfAdult: 2.5 * DAY, wolfCap: 9, litterEvery: 4 * DAY, deerPerWolf: 5.5,
    fearDep: 0.4, fearT: 0.75 * DAY,

    rabBite: 0.06, rabGain: 0.3, rabBurn: 0.55 / DAY, rabHop: 2.4, rabRun: 6.6, rabRange: 8.5,
    rabLife: 9 * DAY, rabAdult: 1.2 * DAY, rabCool: 1.5 * DAY, rabBreed: 1.6 / DAY, warrenCap: 10, rabCap: 140,

    foxTrot: 2.8, foxStalk: 1.5, foxSprint: 8.3, foxHungerT: 0.9 * DAY, foxMeal: 0.42, foxStarve: 1.9,
    foxLife: 18 * DAY, foxAdult: 2 * DAY, foxCool: 4 * DAY, foxCap: 9,

    fishK: 92, fishR: 0.55 / DAY, fishLife: 13 * DAY,
    widen: 0.95, widenT: 0.9 * DAY, narrowT: 1.6 * DAY,
  };

  WS.makeSim = function (W, opts) {
    opts = opts || {};
    const rnd = WS.rng((W.seed ^ 0x51ed270b) >>> 0);
    const NC = W.NC, cs = W.cs, cd = W.cd, gcap = W.gcap, ripar = W.ripar, walk = W.walk, riv = W.riv;
    const sim = { W, t: 0, events: [], wolvesAllowed: true, droughtUntil: -1, dread: 1 };
    const count = sim.count = { born: 0, starved: 0, old: 0, killed: 0, hunts: 0, fawnsKilled: 0, rabEaten: 0,
      failed: 0, immDeer: 0, immWolf: 0, immFox: 0, immRab: 0, litters: 0, wolfDied: 0, foxDied: 0, bankTime: 0 };
    let nextId = 1;

    /* ---------- plants ---------- */
    const grass = sim.grass = new Float32Array(NC), willow = sim.willow = new Float32Array(NC);
    for (let i = 0; i < NC; i++) {
      grass[i] = gcap[i] * (0.55 + 0.3 * rnd());
      willow[i] = ripar[i] * (0.72 + 0.22 * rnd());
    }

    /* ---------- coarse maps: remembered danger, and how crowded with deer ---------- */
    const FG = 4, FXN = WX / FG, FZN = WZ / FG;
    const fear = sim.fear = new Float32Array(FXN * FZN), dens = new Uint8Array(FXN * FZN);
    const fi = (x, z) => clamp(Math.floor(z / FG), 0, FZN - 1) * FXN + clamp(Math.floor(x / FG), 0, FXN - 1);
    function addFear(x, z, amount) {
      const cx = clamp(Math.floor(x / FG), 0, FXN - 1), cz = clamp(Math.floor(z / FG), 0, FZN - 1);
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const ax = cx + dx, az = cz + dz;
          if (ax < 0 || az < 0 || ax >= FXN || az >= FZN) continue;
          const i = az * FXN + ax;
          fear[i] = Math.min(3, fear[i] + amount * (dx || dz ? 0.3 : 1));
        }
      }
    }

    /* ---------- finding neighbours quickly ---------- */
    const BS = 8, BXN = WX / BS, BZN = WZ / BS;
    const deerHead = new Int16Array(BXN * BZN), rabHead = new Int16Array(BXN * BZN);
    let deerNext = new Int16Array(512), rabNext = new Int16Array(512);
    const bi = (x, z) => clamp(Math.floor(z / BS), 0, BZN - 1) * BXN + clamp(Math.floor(x / BS), 0, BXN - 1);

    const deer = sim.deer = [], wolves = sim.wolves = [], rabbits = sim.rabbits = [], foxes = sim.foxes = [];
    const fish = sim.fish = [], birds = sim.birds = [], carcasses = sim.carcasses = [];

    function emit(kind, a, extra) {
      sim.events.push(Object.assign({ kind, t: sim.t, x: a ? a.x : 0, z: a ? a.z : 0 }, extra || {}));
      if (sim.events.length > 60) sim.events.shift();
    }

    function agent(kind, x, z, stride) {
      return { kind, id: nextId++, x, z, px: x, pz: z, hd: rnd() * TAU, phd: 0, v: 0, ph: rnd() * TAU, stride,
        st: 'idle', tt: rnd() * 0.4, alive: true, age: 0, life: 0, tx: x, tz: z, head: 0, lie: 0, wet: 0, timer: 0 };
    }
    function depthCell(i) {
      const r = W.rivAt(cs[i]), t = Math.abs(cd[i]);
      if (t >= r.hw) return 0;
      const q = t / r.hw;
      return r.dep * (1 - q * q);
    }
    // walk, trot or run towards a point; water and steep ground slow everything down
    function move(a, tx, tz, speed, h, turn, swim) {
      const dx = tx - a.x, dz = tz - a.z, dist = hyp(dx, dz);
      if (dist < 0.05 || speed <= 0) { a.v = 0; return dist; }
      const dh = wrap(Math.atan2(dx, dz) - a.hd), mt = turn * h;
      a.hd += dh > mt ? mt : dh < -mt ? -mt : dh;
      const ci = W.cellAt(a.x, a.z), depth = depthCell(ci);
      a.wet = depth;
      let k = Math.max(0.2, Math.cos(dh)) * (0.5 + 0.5 * walk[ci]);
      if (depth > 0.2) k *= lerp(0.7, swim || 0.34, smooth(0.2, 1.3, depth));
      const stepLen = Math.min(speed * k * h, dist);
      a.x = clamp(a.x + Math.sin(a.hd) * stepLen, 1.2, WX - 1.2);
      a.z = clamp(a.z + Math.cos(a.hd) * stepLen, 1.2, WZ - 1.2);
      a.v = stepLen / h;
      a.ph += stepLen * a.stride;
      return dist;
    }
    const hyp = (x, z) => Math.sqrt(x * x + z * z);
    const ease = (a, key, to, rate, h) => { a[key] += (to - a[key]) * Math.min(1, rate * h); };
    const tmp = {}, tan = {};

    /* =====================================================================================
     *  DEER
     * ===================================================================================== */
    function newDeer(x, z, age, mom) {
      const d = agent('deer', x, z, 1.5);
      d.age = age; d.life = P.deerLife * (0.78 + 0.44 * rnd());
      d.female = rnd() < 0.55;
      d.e = 0.6 + 0.3 * rnd(); d.w = 0.4 + 0.6 * rnd();
      d.preg = -1; d.cool = rnd() * P.deerCool; d.mom = mom || null; d.fit = 0.9 + 0.14 * rnd();
      d.panic = 0; d.fx = 0; d.fz = 1; d.hungry = true; d.goal = ''; d.patchT = 0; d.loaf = 0; d.threat = null;
      deer.push(d);
      return d;
    }
    function deerRun(d) {
      const cond = 0.8 + 0.2 * clamp(d.e * 1.4, 0, 1);
      const body = d.age < P.deerAdult ? lerp(0.7, 1, d.age / P.deerAdult) : d.age > 0.88 * d.life ? 0.86 : 1;
      return P.deerRun * cond * body * d.fit;
    }
    function killDeer(d, cause) {
      if (!d.alive) return null;
      d.alive = false;
      const size = d.age < P.deerAdult ? lerp(0.35, 1, d.age / P.deerAdult) : 1;
      const c = { x: d.x, z: d.z, meat: (cause === 'wolf' ? P.meals : 2) * size, t: sim.t, size, hd: d.hd, alive: true };
      carcasses.push(c);
      if (cause === 'wolf') { count.killed++; if (d.age < P.deerAdult) count.fawnsKilled++; }
      else if (cause === 'starved') count.starved++;
      else count.old++;
      emit(cause === 'wolf' ? 'kill' : cause === 'starved' ? 'starve' : 'oldage', d, { young: d.age < P.deerAdult, old: d.age > 0.85 * d.life });
      return c;
    }
    // away from the wolf, but not off the edge of the block and not straight into deep water
    function aimFlee(d, w) {
      let fx = d.x - w.x, fz = d.z - w.z;
      const l = hyp(fx, fz) || 1;
      fx /= l; fz /= l;
      const m = 10;
      if (d.x < m) fx += (m - d.x) / m * 1.6;
      if (d.x > WX - m) fx -= (d.x - (WX - m)) / m * 1.6;
      if (d.z < m) fz += (m - d.z) / m * 1.6;
      if (d.z > WZ - m) fz -= (d.z - (WZ - m)) / m * 1.6;
      if (d.wet < 0.2 && W.depthAt(d.x + fx * 4, d.z + fz * 4) > 0.6) {
        W.pointAt(cs[W.cellAt(d.x, d.z)], tan);
        const sgn = tan.tx * fx + tan.tz * fz >= 0 ? 1 : -1;
        fx = fx * 0.2 + tan.tx * sgn; fz = fz * 0.2 + tan.tz * sgn;
      }
      const n = hyp(fx, fz) || 1;
      d.fx = fx / n; d.fz = fz / n;
    }
    function startFlee(d, w, panic) {
      d.st = 'flee'; d.panic = panic; d.threat = w; d.goal = '';
      aimFlee(d, w);
    }
    const herd = { x: 0, z: 0, n: 0 };
    function herdCentre(d) {
      let sx = 0, sz = 0, n = 0;
      const bx0 = Math.max(0, Math.floor((d.x - 16) / BS)), bx1 = Math.min(BXN - 1, Math.floor((d.x + 16) / BS));
      const bz0 = Math.max(0, Math.floor((d.z - 16) / BS)), bz1 = Math.min(BZN - 1, Math.floor((d.z + 16) / BS));
      for (let bz = bz0; bz <= bz1; bz++) {
        for (let bx = bx0; bx <= bx1; bx++) {
          for (let k = deerHead[bz * BXN + bx]; k >= 0; k = deerNext[k]) {
            const o = deer[k];
            if (o === d) continue;
            const ex = o.x - d.x, ez = o.z - d.z;
            if (ex * ex + ez * ez < 256) { sx += o.x; sz += o.z; n++; }
          }
        }
      }
      herd.n = n;
      if (n) { herd.x = sx / n; herd.z = sz / n; }
      return herd;
    }
    function foodAt(i) {
      return Math.max(0, grass[i] - 0.05) + P.willowTaste * Math.max(0, willow[i] - 0.03);
    }
    let pfood = 0;
    function patchScore(d, x, z, side) {
      pfood = 0;
      if (x < 2 || z < 2 || x > WX - 2 || z > WZ - 2) return -9;
      const i = W.cellAt(x, z);
      if (walk[i] < 0.35 || depthCell(i) > 0.15) return -9;
      const f = fi(x, z);
      pfood = foodAt(i);
      let sc = pfood - P.fearW * (Math.min(1.2, fear[f]) + P.bankRisk * ripar[i] * sim.dread) - 0.03 * hyp(x - d.x, z - d.z) - 0.05 * dens[f];
      if (herd.n) sc -= 0.011 * Math.max(0, hyp(x - herd.x, z - herd.z) - 6);
      if ((cd[i] >= 0 ? 1 : -1) !== side) sc -= 0.3;
      const edge = Math.min(x, z, WX - x, WZ - z);
      if (edge < 5) sc -= 0.4 * (1 - edge / 5);
      return sc;
    }
    function choosePatch(d) {
      herdCentre(d);
      const here = W.cellAt(d.x, d.z), side = cd[here] >= 0 ? 1 : -1;
      let best = patchScore(d, d.x, d.z, side) + 0.06, food = pfood, bx = d.x, bz = d.z;
      for (let k = 0; k < 8; k++) {
        const a = d.hd + (rnd() - 0.5) * 3.8, r = 2 + rnd() * 8;
        const x = d.x + Math.sin(a) * r, z = d.z + Math.cos(a) * r, sc = patchScore(d, x, z, side);
        if (sc > best) { best = sc; food = pfood; bx = x; bz = z; }
      }
      if (food < (d.e < 0.5 ? 0.3 : 0.14)) {           // nothing worth eating close by: look further afield
        for (let k = 0; k < 8; k++) {
          const a = rnd() * TAU, r = 12 + rnd() * 24;
          const x = d.x + Math.sin(a) * r, z = d.z + Math.cos(a) * r, sc = patchScore(d, x, z, side) + 0.25;
          if (sc > best) { best = sc; food = pfood; bx = x; bz = z; }
        }
        if (food < 0.12) {                             // lost on bare ground: head back down towards the river meadows
          W.bankPoint(cs[here] + rnd.range(-10, 10), side, 8 + rnd() * 10, tmp);
          bx = tmp.x; bz = tmp.z;
        }
        d.st = 'walk'; d.goal = 'patch';
      } else d.st = 'graze';
      d.tx = bx; d.tz = bz; d.patchT = 2 + rnd() * 2;
    }
    function chooseDrink(d) {
      const i = W.cellAt(d.x, d.z), side = cd[i] >= 0 ? 1 : -1;
      let best = 1e9, bx = d.x, bz = d.z;
      for (let k = -3; k <= 3; k++) {
        const s = clamp(cs[i] + k * 8 + rnd.range(-2, 2), W.sMin + 2, W.sMax - 2);
        W.bankPoint(s, side, 0.4, tmp);
        const cost = hyp(tmp.x - d.x, tmp.z - d.z) + 45 * fear[fi(tmp.x, tmp.z)] + rnd() * 3;
        if (cost < best) { best = cost; bx = tmp.x; bz = tmp.z; }
      }
      d.st = 'walk'; d.goal = 'drink'; d.tx = bx; d.tz = bz;
    }
    function leaveBank(d, far) {
      const i = W.cellAt(d.x, d.z), side = cd[i] >= 0 ? 1 : -1;
      W.bankPoint(cs[i] + rnd.range(-6, 6), side, far + rnd() * 8, tmp);
      d.st = 'walk'; d.goal = 'away'; d.tx = tmp.x; d.tz = tmp.z;
    }
    function thinkDeer(d, dt) {
      if (d.e <= 0) { killDeer(d, 'starved'); return; }
      if (d.age > d.life) { killDeer(d, 'old'); return; }
      if (d.female && d.preg < 0 && d.cool <= 0 && d.age > P.deerAdult && d.e > P.deerFertE && deer.length < P.deerCap &&
          rnd() < P.deerConceive * dt) d.preg = P.deerGest;                 // a doe in good condition conceives

      // wolves about? a hunting wolf is seen from further off than one that is creeping
      let threat = null, td = 1e9;
      const dull = (sim.dark ? 0.78 : 1) * (d.lie > 0.5 ? 0.85 : 1);
      for (let k = 0; k < wolves.length; k++) {
        const w = wolves[k];
        if (w.pup || w.st === 'rest' || w.st === 'eat') continue;
        const dist = hyp(w.x - d.x, w.z - d.z);
        const see = (w.st === 'chase' ? P.deerSee : w.st === 'stalk' ? P.deerSeeStalk : 8) * dull;
        if (dist < see && dist < td) { threat = w; td = dist; }
      }
      if (threat) {
        const fresh = d.st !== 'flee';
        startFlee(d, threat, 2.4 + rnd());
        if (fresh) {
          addFear(d.x, d.z, 0.25);
          for (let k = deerHead[bi(d.x, d.z)]; k >= 0; k = deerNext[k]) {
            const o = deer[k];
            if (o !== d && o.alive && o.st !== 'flee' && hyp(o.x - d.x, o.z - d.z) < 9) startFlee(o, threat, 1.2 + rnd());
          }
        }
        return;
      }
      if (d.st === 'flee') {
        d.panic -= dt;
        if (d.panic > 0) {
          if (d.threat && d.threat.alive && hyp(d.threat.x - d.x, d.threat.z - d.z) < 30) aimFlee(d, d.threat);
          return;
        }
        d.st = 'idle';
      }
      // a fawn stays at its mother's side
      if (d.mom) {
        if (!d.mom.alive || d.age > P.deerWean) d.mom = null;
        else {
          if (d.mom.st === 'flee') { d.st = 'flee'; d.panic = 1; d.fx = d.mom.fx; d.fz = d.mom.fz; d.threat = d.mom.threat; }
          else d.st = 'follow';
          return;
        }
      }
      if (d.st === 'drink') return;
      if (d.st === 'walk' && (d.goal === 'drink' || d.goal === 'away')) return;
      if (d.w < 0.3) { chooseDrink(d); return; }

      const here = W.cellAt(d.x, d.z);
      if (sim.dark && d.e > 0.3) {                    // night: bed down, but not on the bank or where it smells of wolf
        if (d.st !== 'rest') {
          if (d.st === 'walk' && d.goal === 'bed') return;
          if (ripar[here] > 0.05 || fear[fi(d.x, d.z)] > 0.6) { leaveBank(d, 9); d.goal = 'bed'; }
          else d.st = 'rest';
        }
        return;
      }
      if (d.e < 0.78) d.hungry = true; else if (d.e > 0.95) d.hungry = false;
      if (d.hungry) {
        if (d.st === 'walk' && d.goal === 'patch') return;
        if (d.st === 'graze') {
          d.patchT -= dt;
          if (d.patchT > 0 && hyp(d.tx - d.x, d.tz - d.z) > 0.5 && fear[fi(d.x, d.z)] < 0.5) return;
        }
        choosePatch(d);
        return;
      }
      // fed and watered: stand about, lie down to chew, or amble back towards the others
      d.loaf -= dt;
      if (d.loaf <= 0) {
        d.loaf = 5 + rnd() * 9;
        const r = rnd();
        if (r < 0.45) d.st = 'rest';
        else if (r < 0.75) d.st = 'idle';
        else {
          herdCentre(d);
          const a = rnd() * TAU, rr = 2 + rnd() * 4;
          d.tx = clamp((herd.n ? lerp(d.x, herd.x, 0.5) : d.x) + Math.sin(a) * rr, 3, WX - 3);
          d.tz = clamp((herd.n ? lerp(d.z, herd.z, 0.5) : d.z) + Math.cos(a) * rr, 3, WZ - 3);
          if (depthCell(W.cellAt(d.tx, d.tz)) > 0) d.st = 'idle'; else { d.st = 'walk'; d.goal = 'stroll'; }
        }
      } else if (d.st === 'graze') d.st = 'idle';
    }
    function stepDeer(d, h) {
      d.age += h;
      const young = d.age < P.deerAdult;
      d.e -= P.deerBurn * h * (d.st === 'flee' ? 2.2 : d.lie > 0.5 ? 0.75 : 1) * (d.preg >= 0 ? 1.15 : 1) * (young ? 0.62 : 1);
      d.w -= h / P.deerThirst;
      if (d.cool > 0) d.cool -= h;
      if (d.preg >= 0) {
        d.preg -= h;
        if (d.preg < 0) {
          const f = newDeer(clamp(d.x + rnd.range(-1, 1), 2, WX - 2), clamp(d.z + rnd.range(-1, 1), 2, WZ - 2), 0, d);
          f.e = 0.6; f.w = 1; d.e -= 0.1; d.cool = P.deerCool;
          count.born++;
          emit('fawn', d);
        }
      }
      d.tt -= h;
      if (d.tt <= 0) { d.tt = 0.3 + rnd() * 0.12; thinkDeer(d, 0.36); if (!d.alive) return; }
      let head = 0, lie = 0;
      switch (d.st) {
        case 'flee':
          move(d, d.x + d.fx * 8, d.z + d.fz * 8, deerRun(d), h, 7, 0.45);
          break;
        case 'graze': {
          const i = W.cellAt(d.x, d.z);
          const gA = Math.max(0, grass[i] - 0.05), wA = Math.max(0, willow[i] - 0.03), avail = gA + wA;
          move(d, d.tx, d.tz, lerp(0.85, 0.3, smooth(0.08, 0.4, avail)), h, 2.5);
          const bite = Math.min(P.deerBite * (young ? 0.7 : 1) * Math.min(1, avail / 0.25) * h, avail);
          if (bite > 0) {
            const bw = Math.min(wA, bite * 0.6);
            willow[i] -= bw; grass[i] -= Math.min(gA, bite - bw);
            d.e = Math.min(1, d.e + bite * P.deerGain * (young ? 1.4 : 1));
            if (wA > 0.02) count.bankTime += h;
          }
          head = d.v < 0.5 ? 1 : 0.6;
          break;
        }
        case 'walk':
          if (move(d, d.tx, d.tz, P.deerWalk, h, 3) < 0.9) {
            if (d.goal === 'drink') { d.st = 'drink'; d.timer = 2; }
            else if (d.goal === 'bed') d.st = 'rest';
            else if (d.goal === 'patch') { d.st = 'graze'; d.patchT = 0; }
            else d.st = 'idle';
            d.goal = '';
          }
          break;
        case 'drink':
          d.v = 0; head = 1; d.timer -= h;
          if (d.timer <= 0) {
            d.w = 1;
            if (fear[fi(d.x, d.z)] > 0.25 || rnd() < 0.4) leaveBank(d, 8); else d.st = 'idle';
          }
          break;
        case 'follow': {
          const m = d.mom;
          if (!m) { d.st = 'idle'; break; }
          const dist = hyp(m.x - d.x, m.z - d.z);
          if (dist > 2.2) move(d, m.x - Math.sin(m.hd) * 1.3, m.z - Math.cos(m.hd) * 1.3, Math.max(P.deerWalk, m.v * 1.15), h, 4.5, 0.45);
          else d.v = 0;
          if (dist < 4 && m.e > 0.4) { const milk = 0.0038 * h; d.e = Math.min(1, d.e + milk); m.e -= milk * 0.6; }
          d.w = Math.max(d.w, 0.6);
          lie = m.lie > 0.5 && dist < 3 ? 1 : 0;
          break;
        }
        case 'rest': d.v = 0; lie = 1; break;
        default: d.v = 0;
      }
      // deer do not stand on top of one another
      if (d.st !== 'flee' && d.st !== 'follow') {
        for (let k = deerHead[bi(d.x, d.z)]; k >= 0; k = deerNext[k]) {
          const o = deer[k];
          if (o === d || o.mom === d) continue;
          const ex = d.x - o.x, ez = d.z - o.z, d2 = ex * ex + ez * ez;
          if (d2 < 1.96 && d2 > 1e-4) {
            const l = Math.sqrt(d2), push = Math.min(0.7 * h, (1.4 - l) * 0.5) / l;
            d.x = clamp(d.x + ex * push, 1.2, WX - 1.2); d.z = clamp(d.z + ez * push, 1.2, WZ - 1.2);
          }
        }
      }
      ease(d, 'head', head, 4, h); ease(d, 'lie', lie, 2.2, h);
    }

    /* =====================================================================================
     *  WOLVES — one pack
     * ===================================================================================== */
    const pack = sim.pack = { den: W.den, st: 'rest', timer: 0, minRest: 14, route: [], ri: 0, target: null, carcass: null,
      phase: '', huntT: 0, chaseT: 0, fails: 0, scan: 0, fed: 0.6, hunger: 0, leader: null, camp: W.den, lastLitter: -2 * DAY, empty: 0, lonely: 0, trail: [], n: 0, ate: false, lastGone: 0 };
    function newWolf(x, z, age) {
      const w = agent('wolf', x, z, 1.9);
      w.age = age; w.life = P.wolfLife * (0.8 + 0.4 * rnd());
      w.h = 0.25 + 0.3 * rnd(); w.stam = P.wolfStam; w.tough = 0.85 + 0.45 * rnd(); w.slot = 0; w.pup = age < P.wolfAdult; w.sp = P.wolfTrot; w.bite = 0;
      w.st = 'rest';
      wolves.push(w);
      return w;
    }
    function stepWolf(w, h) {
      w.age += h;
      w.pup = w.age < P.wolfAdult;
      w.h += h / P.wolfHungerT * (w.pup ? 0.8 : 1);
      if (w.bite > 0) w.bite -= h;
      let head = 0, lie = 0;
      switch (w.st) {
        case 'rest':
          if (hyp(w.tx - w.x, w.tz - w.z) > 1) move(w, w.tx, w.tz, P.wolfTrot * 0.7, h, 4, 0.5);
          else { w.v = 0; lie = w.pup && !sim.dark ? 0 : 1; }
          break;
        case 'trot': move(w, w.tx, w.tz, w.sp, h, 4, 0.5); break;
        case 'stalk': move(w, w.tx, w.tz, P.wolfStalk, h, 3.5, 0.5); head = 0.55; break;
        case 'chase':
          move(w, w.tx, w.tz, w.stam > 0 ? P.wolfSprint : P.wolfTired, h, 5, 0.55);
          w.stam -= h;
          break;
        case 'eat':
          if (hyp(w.tx - w.x, w.tz - w.z) > 0.45) move(w, w.tx, w.tz, P.wolfTrot, h, 4, 0.5);
          else { w.v = 0; head = 1; }
          break;
        case 'leave':
          move(w, w.tx, w.tz, P.wolfTrot * 1.4, h, 4, 0.5);
          if (hyp(w.tx - w.x, w.tz - w.z) < 1.2) w.alive = false;
          break;
        default: w.v = 0;
      }
      if (w.st !== 'chase') w.stam = Math.min(P.wolfStam * (1 + 0.5 * clamp(w.h - 0.6, 0, 1)), w.stam + h * 0.6);
      if (!w.pup && w.st !== 'rest' && w.st !== 'leave') addFear(w.x, w.z, P.fearDep / Math.max(1, pack.n) * h * (w.st === 'chase' ? 2.5 : 1));
      ease(w, 'head', head, 4, h); ease(w, 'lie', lie, 2.2, h);
    }
    // a round of the valley: often a stretch of river bank first, then through wherever the deer are
    function startPatrol(from) {
      const den = pack.den, i = W.cellAt(from.x, from.z), di = W.cellAt(den.x, den.z), denSide = cd[di] >= 0 ? 1 : -1;
      const route = [];
      if (rnd() < 0.65) {
        const dir = rnd.sign(), len = 30 + rnd() * 40, side = rnd() < 0.6 ? denSide : -denSide;
        const s0 = clamp(cs[i] + rnd.range(-25, 25), W.sMin + 4, W.sMax - 4);
        for (let k = 0; k * 7 <= len; k++) {
          const s = s0 + dir * k * 7;
          if (s < W.sMin + 3 || s > W.sMax - 3) break;
          route.push(W.bankPoint(s, side, 2 + rnd() * 3.6, {}));
        }
      }
      for (let k = 0; k < 2 && deer.length; k++) {
        const d = deer[rnd.int(deer.length)];
        route.push({ x: clamp(d.x + rnd.range(-7, 7), 4, WX - 4), z: clamp(d.z + rnd.range(-7, 7), 4, WZ - 4) });
      }
      if (!route.length) route.push({ x: den.x, z: den.z });
      pack.route = route; pack.ri = 0; pack.st = 'patrol'; pack.fails = 0; pack.scan = 1.5; pack.trail.length = 0;
    }
    function pickPrey(leader, hunger) {
      let best = 1.0 - 0.75 * Math.min(1, hunger), pick = null;
      for (let k = 0; k < deer.length; k++) {
        const d = deer[k], dist = hyp(d.x - leader.x, d.z - leader.z);
        if (dist > 30 || !d.alive) continue;
        const i = W.cellAt(d.x, d.z);
        let sc = 0.9 - dist / 30 + (1 - d.e) + (d.age < P.deerAdult ? 0.25 : 0) + (d.age > 0.85 * d.life ? 0.45 : 0) + rnd() * 0.6 * (1 - 0.8 * Math.min(1, hunger)) + (1 - d.fit) * 3;
        sc += d.wet > 0.2 ? 0.7 : ripar[i] > 0.05 ? 0.3 : 0;
        sc -= 0.03 * dens[fi(d.x, d.z)];
        if (sc > best) { best = sc; pick = d; }
      }
      return pick;
    }
    function huntFailed() {
      pack.fails++; pack.target = null; count.failed++;
      if (pack.fails >= 3 && pack.hunger < 0.9) { pack.st = 'return'; return; }
      if (pack.fails >= 3 && pack.leader) startPatrol(pack.leader); else pack.st = 'patrol';   // too hungry to go home: try elsewhere
      pack.scan = 6;
    }
    const ring = (k, n, r, c, out) => { const a = k / Math.max(1, n) * TAU + 0.7; out.x = c.x + Math.sin(a) * r; out.z = c.z + Math.cos(a) * r; return out; };
    function follow(adults, leader, speed) {
      const tr = pack.trail;
      if (!tr.length || hyp(tr[0].x - leader.x, tr[0].z - leader.z) > 1) { tr.unshift({ x: leader.x, z: leader.z }); if (tr.length > 40) tr.pop(); }
      for (let k = 1; k < adults.length; k++) {
        const w = adults[k], p = tr[Math.min(tr.length - 1, k * 2)] || leader;
        const off = (k % 2 ? 1 : -1) * 0.9;
        w.st = 'trot'; w.tx = p.x + Math.cos(leader.hd) * off; w.tz = p.z - Math.sin(leader.hd) * off;
        w.sp = hyp(w.tx - w.x, w.tz - w.z) > 5 ? speed * 1.4 : speed;
      }
    }
    function packThink(dt) {
      const adults = [];
      for (let k = 0; k < wolves.length; k++) if (!wolves[k].pup && wolves[k].st !== 'leave' && wolves[k].alive) adults.push(wolves[k]);
      const n = pack.n = adults.length;
      sim.dread += (clamp(n / 4, 0, 1) - sim.dread) * Math.min(1, dt / (0.8 * DAY));
      if (!n) { pack.st = 'rest'; pack.target = null; return; }
      let hunger = 0;
      for (let k = 0; k < n; k++) hunger += adults[k].h;
      hunger /= n;
      pack.hunger = hunger;
      pack.fed += ((1 - Math.min(1, hunger)) - pack.fed) * dt / (2 * DAY);
      const leader = pack.leader = adults[0], den = pack.den;
      // pups potter about near the den
      for (let k = 0; k < wolves.length; k++) {
        const w = wolves[k];
        if (!w.pup || w.st === 'leave') continue;
        w.st = 'rest';
        if (rnd() < dt * 0.25) { w.tx = den.x + rnd.range(-3, 3); w.tz = den.z + rnd.range(-3, 3); }
      }
      switch (pack.st) {
        case 'rest': {
          pack.timer += dt;
          const camp = pack.camp;
          for (let k = 0; k < n; k++) { const w = adults[k]; w.st = 'rest'; ring(k, n, 2.4, camp, tmp); w.tx = tmp.x; w.tz = tmp.z; }
          addFear(camp.x, camp.z, 0.3 * dt);
          const want = hunger > 0.3 || (sim.twilight && hunger > 0.2);
          if (pack.timer > pack.minRest && want && !(sim.deepNight && hunger < 0.85)) {
            const c = pack.carcass;                      // go back to the last kill while there is meat on it
            if (c && c.alive && c.meat > 0.3) pack.st = 'eat'; else startPatrol(leader);
          }
          else if (camp !== den && (sim.dark || hunger < 0.12) && pack.timer > 5) { pack.st = 'return'; pack.trail.length = 0; }
          break;
        }
        case 'patrol': {
          const p = pack.route[pack.ri];
          leader.st = 'trot'; leader.tx = p.x; leader.tz = p.z; leader.sp = P.wolfTrot;
          if (hyp(leader.x - p.x, leader.z - p.z) < 2.4 && ++pack.ri >= pack.route.length) {
            if (hunger > 0.9) startPatrol(leader); else pack.st = 'return';
            break;
          }
          follow(adults, leader, P.wolfTrot);
          pack.scan -= dt;
          if (pack.scan <= 0) {
            pack.scan = 0.5;
            const t = pickPrey(leader, hunger);
            if (t) { pack.st = 'hunt'; pack.target = t; pack.phase = 'stalk'; pack.huntT = 0; count.hunts++; }
          }
          break;
        }
        case 'hunt': {
          const t = pack.target;
          if (!t || !t.alive) { huntFailed(); break; }
          pack.huntT += dt;
          const lx = t.x - leader.x, lz = t.z - leader.z, dl = hyp(lx, lz) || 1;
          if (pack.phase === 'stalk') {
            if (t.st === 'flee' || dl < 7.5) { pack.phase = 'chase'; pack.chaseT = 0; }
            else if (pack.huntT > 24) { huntFailed(); break; }
            else {
              for (let k = 0; k < n; k++) {             // fan out to either side of the line to the deer
                const w = adults[k], a = (k - (n - 1) / 2) * 0.5, ca = Math.cos(a), sa = Math.sin(a);
                const ux = (lx * ca - lz * sa) / dl, uz = (lx * sa + lz * ca) / dl, back = k ? 3 : 0;
                w.st = 'stalk'; w.tx = t.x - ux * back + (ux * dl - lx) * 0.6; w.tz = t.z - uz * back + (uz * dl - lz) * 0.6;
              }
            }
          }
          if (pack.phase === 'chase') {
            pack.chaseT += dt;
            let spent = 0, closest = 1e9;
            for (let k = 0; k < n; k++) {
              const w = adults[k], dist = hyp(t.x - w.x, t.z - w.z), lead = clamp(dist / 9, 0, 1.3);
              const side = k ? (k % 2 ? 1 : -1) * Math.min(4, dist * 0.3) : 0;
              w.st = 'chase';
              w.tx = t.x + Math.sin(t.hd) * t.v * lead + Math.cos(t.hd) * side;
              w.tz = t.z + Math.cos(t.hd) * t.v * lead - Math.sin(t.hd) * side;
              if (w.stam <= 0) spent++;
              if (dist < closest) closest = dist;
              if (dist < 1.2 && w.bite <= 0) {
                w.bite = 0.8;
                let near = 0;
                for (let j = 0; j < n; j++) if (j !== k && hyp(adults[j].x - w.x, adults[j].z - w.z) < 5) near++;
                const p = P.wolfKill + 0.1 * near + (t.wet > 0.3 ? 0.25 : 0) + 0.2 * (1 - t.e);
                if (rnd() < p) {
                  pack.carcass = killDeer(t, 'wolf');
                  addFear(t.x, t.z, 2.2);
                  pack.st = 'eat'; pack.target = null; pack.ate = true;
                  break;
                }
                w.stam -= 1.2;
              }
            }
            if (pack.st === 'hunt' && (pack.chaseT > 15 || closest > 36 || (spent === n && closest > 6))) huntFailed();
          }
          break;
        }
        case 'eat': {
          const c = pack.carcass;
          if (!c.alive) c.meat = 0;                    // nothing left but bones
          let hungry = 0;
          for (let k = 0; k < n; k++) {
            const w = adults[k];
            w.st = 'eat'; ring(k, n, 1.3, c, tmp); w.tx = tmp.x; w.tz = tmp.z;
            if (hyp(w.x - c.x, w.z - c.z) < 2.7 && c.meat > 0 && w.h > 0.04) {
              const bite = Math.min(0.3 * dt * (0.4 + w.h), w.h, c.meat);
              w.h -= bite; c.meat -= bite;
            }
            if (w.h > 0.07) hungry++;
          }
          if (c.meat <= 0.01 || !hungry) {
            pack.st = 'rest'; pack.camp = { x: c.x, z: c.z }; pack.timer = 0; pack.minRest = 6 + rnd() * 6;
          }
          break;
        }
        case 'return': {
          leader.st = 'trot'; leader.tx = den.x; leader.tz = den.z; leader.sp = P.wolfTrot;
          follow(adults, leader, P.wolfTrot);
          if (hyp(leader.x - den.x, leader.z - den.z) < 4) {
            if (pack.ate) for (let k = 0; k < wolves.length; k++) if (wolves[k].pup) wolves[k].h = Math.min(wolves[k].h, 0.2);
            pack.ate = false; pack.st = 'rest'; pack.camp = den; pack.timer = 0; pack.minRest = hunger > 0.8 ? 4 : 10 + rnd() * 10;
          }
          break;
        }
      }
    }
    function arriveWolves(n) {
      const den = pack.den, left = den.x < WX / 2;
      for (let k = 0; k < n; k++) {
        const w = newWolf(left ? 2 : WX - 2, clamp(den.z + rnd.range(-6, 6), 3, WZ - 3), P.wolfAdult * (1.2 + rnd() * 3));
        w.h = 0.5;
      }
      pack.st = 'return'; pack.trail.length = 0; pack.empty = 0; pack.lonely = 0; pack.lastLitter = sim.t - P.litterEvery * 0.5;
      emit('wolvesArrive', den, { n });
    }
    // births, deaths and comings and goings of the pack, checked once a second
    function packSlow(dt) {
      let adults = 0, pups = 0, youngest = null;
      for (let k = 0; k < wolves.length; k++) {
        const w = wolves[k];
        if (w.st === 'leave') continue;
        if (w.h > P.wolfStarve * w.tough || w.age > w.life) { w.alive = false; count.wolfDied++; emit('wolfDied', w, { starved: w.h > P.wolfStarve * w.tough }); continue; }
        if (w.pup) pups++; else { adults++; if (!youngest || w.age < youngest.age) youngest = w; }
      }
      if (!sim.wolvesAllowed) return;
      if (adults + pups === 0) { pack.empty += dt; if (pack.empty > 1.2 * DAY) { arriveWolves(2); count.immWolf++; } return; }
      if (adults <= 1 && pups === 0) { pack.lonely += dt; if (pack.lonely > 2 * DAY) { arriveWolves(1); count.immWolf++; } } else pack.lonely = 0;
      const room = clamp(Math.round((deer.length - 10) / P.deerPerWolf), 2, P.wolfCap);
      if (adults >= 2 && adults + pups < room && sim.t - pack.lastLitter > P.litterEvery && pack.fed > 0.4 && pack.st === 'rest') {
        const litter = 2 + (rnd() < 0.4 ? 1 : 0);
        for (let k = 0; k < litter && adults + pups + k < room; k++) newWolf(pack.den.x + rnd.range(-1, 1), pack.den.z + rnd.range(-1, 1), 0).h = 0.2;
        pack.lastLitter = sim.t; count.litters++;
        emit('litter', pack.den, { n: litter });
      }
      if (adults > room && sim.t - pack.lastGone > 0.4 * DAY && youngest && pack.st === 'rest') {       // too many mouths: a young wolf sets off on its own
        pack.lastGone = sim.t;
        youngest.st = 'leave'; youngest.tx = youngest.x < WX / 2 ? 0.5 : WX - 0.5; youngest.tz = youngest.z;
        emit('disperse', youngest);
      }
    }
    sim.setWolves = function (on) {
      if (on === sim.wolvesAllowed) return;
      sim.wolvesAllowed = on;
      if (!on) {
        for (const w of wolves) { w.st = 'leave'; w.tx = w.x < WX / 2 ? 1.21 : WX - 1.21; w.tz = clamp(w.z + rnd.range(-8, 8), 3, WZ - 3); }
        pack.st = 'rest'; pack.target = null;
        emit('wolvesLeave', pack.den);
      } else arriveWolves(5);
    };

    /* =====================================================================================
     *  RABBITS AND FOXES
     * ===================================================================================== */
    for (const w of W.warrens) w.n = 0;
    function newRabbit(home, age) {
      const r = agent('rabbit', clamp(home.x + rnd.range(-2, 2), 2, WX - 2), clamp(home.z + rnd.range(-2, 2), 2, WZ - 2), 5);
      r.home = home; home.n++;
      r.age = age; r.life = P.rabLife * (0.75 + 0.5 * rnd()); r.e = 0.55 + 0.35 * rnd(); r.cool = rnd() * P.rabCool;
      r.st = 'graze'; r.hidden = false;
      rabbits.push(r);
      return r;
    }
    function killRabbit(r) { if (r.alive) { r.alive = false; r.home.n--; } }
    function thinkRabbit(r, dt) {
      if (r.e <= 0 || r.age > r.life) { killRabbit(r); return; }
      let scared = false;
      for (let k = 0; k < foxes.length && !scared; k++) {
        const f = foxes[k], dist = hyp(f.x - r.x, f.z - r.z);
        scared = dist < (f.st === 'stalk' ? 4.3 : f.st === 'pounce' ? 9 : f.st === 'rest' ? 0 : 6.5);
      }
      for (let k = 0; k < wolves.length && !scared; k++) scared = hyp(wolves[k].x - r.x, wolves[k].z - r.z) < 4.5;
      if (r.st === 'hide') {
        if (scared || sim.deepNight) r.timer = Math.max(r.timer, 1.5);
        return;
      }
      if (scared || sim.deepNight) { r.st = 'flee'; return; }
      if (r.st === 'flee' || r.st === 'hop') return;
      const here = W.cellAt(r.x, r.z);
      if (grass[here] < 0.16 || rnd() < 0.12) {
        let best = -9, bx = r.x, bz = r.z;
        for (let k = 0; k < 5; k++) {
          const a = rnd() * TAU, rr = rnd() * P.rabRange;
          const x = clamp(r.home.x + Math.sin(a) * rr, 2, WX - 2), z = clamp(r.home.z + Math.cos(a) * rr, 2, WZ - 2), i = W.cellAt(x, z);
          const sc = grass[i] - 0.04 * hyp(x - r.x, z - r.z) - (depthCell(i) > 0 ? 9 : 0);
          if (sc > best) { best = sc; bx = x; bz = z; }
        }
        r.st = 'hop'; r.tx = bx; r.tz = bz;
      }
      if (r.e > 0.62 && r.cool <= 0 && r.age > P.rabAdult && r.home.n < P.warrenCap && rabbits.length < P.rabCap && rnd() < P.rabBreed * dt) {
        const litter = 2 + (rnd() < 0.5 ? 1 : 0);
        for (let k = 0; k < litter; k++) newRabbit(r.home, 0).e = 0.5;
        r.e -= 0.18; r.cool = P.rabCool;
      }
      if (r.home.n >= P.warrenCap && rnd() < 0.03) {            // full house: try the next warren along
        const o = rnd.pick(W.warrens);
        if (o !== r.home && o.n < P.warrenCap - 2 && hyp(o.x - r.x, o.z - r.z) < 50) { r.home.n--; r.home = o; o.n++; r.st = 'flee'; }
      }
    }
    function stepRabbit(r, h) {
      r.age += h; r.e -= P.rabBurn * h * (r.st === 'hide' ? 0.6 : 1);
      if (r.cool > 0) r.cool -= h;
      r.tt -= h;
      if (r.tt <= 0) { r.tt = 0.35 + rnd() * 0.2; thinkRabbit(r, 0.45); if (!r.alive) return; }
      switch (r.st) {
        case 'flee':
          if (move(r, r.home.x, r.home.z, P.rabRun, h, 8) < 0.7) { r.st = 'hide'; r.timer = 4 + rnd() * 5; r.hidden = true; }
          break;
        case 'hide':
          r.v = 0; r.timer -= h;
          if (r.timer <= 0) { r.st = 'graze'; r.hidden = false; }
          break;
        case 'hop':
          if (move(r, r.tx, r.tz, P.rabHop, h, 7) < 0.4) r.st = 'graze';
          break;
        default: {
          r.v = 0;
          const i = W.cellAt(r.x, r.z), bite = Math.min(P.rabBite * h, Math.max(0, grass[i] - 0.06));
          grass[i] -= bite; r.e = Math.min(1, r.e + bite * P.rabGain);
        }
      }
    }

    for (const d of W.foxDens) d.n = 0;
    function newFox(den, age) {
      const f = agent('fox', den.x + rnd.range(-1, 1), den.z + rnd.range(-1, 1), 2.6);
      f.den = den; den.n++;
      f.age = age; f.life = P.foxLife * (0.8 + 0.4 * rnd()); f.h = 0.2 + 0.3 * rnd(); f.fed = 0.5; f.cool = rnd() * P.foxCool;
      f.st = 'rest'; f.target = null; f.wait = 0;
      foxes.push(f);
      return f;
    }
    function thinkFox(f, dt) {
      if (f.h > P.foxStarve || f.age > f.life) { f.alive = false; f.den.n--; count.foxDied++; return; }
      f.fed += ((1 - Math.min(1, f.h)) - f.fed) * dt / (1.5 * DAY);
      if (f.wait > 0) f.wait -= dt;
      if (f.st === 'pounce' || f.st === 'eat') return;
      for (let k = 0; k < wolves.length; k++) {                  // foxes give wolves a wide berth
        const w = wolves[k];
        if (!w.pup && w.st !== 'rest' && hyp(w.x - f.x, w.z - f.z) < 8) { f.st = 'return'; f.target = null; return; }
      }
      if (f.st === 'rest') {
        if ((f.h > 0.3 && !sim.deepNight) || f.h > 0.9) f.st = 'prowl', f.tx = f.x, f.tz = f.z;
        else if (f.fed > 0.6 && f.cool <= 0 && f.age > P.foxAdult && foxes.length < P.foxCap && rnd() < dt / (0.5 * DAY)) {
          let den = f.den;
          if (den.n >= 3) for (const o of W.foxDens) if (o.n < den.n) den = o;
          newFox(den, P.foxAdult * 0.4).h = 0.3;
          f.cool = P.foxCool;
          emit('kits', f);
        }
        return;
      }
      if (f.st === 'return') return;
      if (f.h < 0.1) { f.st = 'return'; return; }
      if (f.st === 'stalk') {
        const t = f.target;
        if (!t || !t.alive || t.st === 'hide' || t.st === 'flee') { f.st = 'prowl'; f.target = null; f.wait = 2; }
        else if (hyp(t.x - f.x, t.z - f.z) < 4.6) { f.st = 'pounce'; f.timer = 2.4; }
        return;
      }
      // prowling: a rabbit that is out in the open, near me and far from its hole
      if (f.wait <= 0) {
        let best = 1.2, pick = null;
        const bx0 = Math.max(0, Math.floor((f.x - 16) / BS)), bx1 = Math.min(BXN - 1, Math.floor((f.x + 16) / BS));
        const bz0 = Math.max(0, Math.floor((f.z - 16) / BS)), bz1 = Math.min(BZN - 1, Math.floor((f.z + 16) / BS));
        for (let bz = bz0; bz <= bz1; bz++) {
          for (let bx = bx0; bx <= bx1; bx++) {
            for (let k = rabHead[bz * BXN + bx]; k >= 0; k = rabNext[k]) {
              const r = rabbits[k], dist = hyp(r.x - f.x, r.z - f.z);
              if (dist > 16 || r.st === 'flee' || !r.alive) continue;
              const sc = hyp(r.x - r.home.x, r.z - r.home.z) - 0.25 * dist + rnd() * 0.8;
              if (sc > best) { best = sc; pick = r; }
            }
          }
        }
        if (pick) { f.st = 'stalk'; f.target = pick; return; }
      }
      if (hyp(f.tx - f.x, f.tz - f.z) < 1.5) {              // nothing here: try another warren
        let best = -9, home = null;
        for (const w of W.warrens) {
          const sc = w.n * 0.5 - 0.05 * hyp(w.x - f.x, w.z - f.z) + rnd() * 3;
          if (sc > best) { best = sc; home = w; }
        }
        if (home) { const a = rnd() * TAU; f.tx = clamp(home.x + Math.sin(a) * 8, 2, WX - 2); f.tz = clamp(home.z + Math.cos(a) * 8, 2, WZ - 2); }
      }
    }
    function stepFox(f, h) {
      f.age += h; f.h += h / P.foxHungerT;
      if (f.cool > 0) f.cool -= h;
      f.tt -= h;
      if (f.tt <= 0) { f.tt = 0.3 + rnd() * 0.15; thinkFox(f, 0.375); if (!f.alive) return; }
      let head = 0, lie = 0;
      switch (f.st) {
        case 'rest':
          if (hyp(f.den.x - f.x, f.den.z - f.z) > 1.4) move(f, f.den.x, f.den.z, P.foxTrot, h, 4, 0.5);
          else { f.v = 0; lie = 1; }
          break;
        case 'return':
          if (move(f, f.den.x, f.den.z, P.foxTrot * 1.15, h, 4, 0.5) < 1.4) f.st = 'rest';
          break;
        case 'prowl': move(f, f.tx, f.tz, P.foxTrot, h, 4, 0.5); break;
        case 'stalk': if (f.target) move(f, f.target.x, f.target.z, P.foxStalk, h, 3, 0.5); head = 0.5; break;
        case 'pounce': {
          const t = f.target;
          f.timer -= h;
          if (!t || !t.alive || t.hidden || f.timer <= 0) { f.st = 'prowl'; f.target = null; f.wait = 3; f.tx = f.x; f.tz = f.z; break; }
          const dist = move(f, t.x + Math.sin(t.hd) * t.v * 0.25, t.z + Math.cos(t.hd) * t.v * 0.25, P.foxSprint, h, 6, 0.5);
          if (dist < 0.75 || hyp(t.x - f.x, t.z - f.z) < 0.7) {
            killRabbit(t); count.rabEaten++;
            emit('foxCatch', f);
            f.st = 'eat'; f.timer = 3.2; f.target = null;
          }
          break;
        }
        case 'eat':
          f.v = 0; head = 1; f.timer -= h;
          if (f.timer <= 0) { f.h = Math.max(0, f.h - P.foxMeal); f.st = f.h > 0.3 ? 'prowl' : 'return'; f.tx = f.x; f.tz = f.z; }
          break;
        default: f.v = 0;
      }
      ease(f, 'head', head, 4, h); ease(f, 'lie', lie, 2.2, h);
    }

    /* =====================================================================================
     *  FISH AND BIRDS
     * ===================================================================================== */
    const fp = {};
    function newFish(s) {
      const f = { kind: 'fish', id: nextId++, s, u: rnd.range(-0.6, 0.6), ts: s, tu: 0, tt: rnd() * 2, ph: rnd() * TAU, x: 0, z: 0, px: 0, pz: 0,
        hd: 0, phd: 0, v: 0, jump: 0, alive: true, age: rnd() * P.fishLife * 0.7, life: P.fishLife * (0.7 + 0.6 * rnd()), size: 0.7 + rnd() * 0.6 };
      placeFish(f);
      f.px = f.x; f.pz = f.z;
      fish.push(f);
      return f;
    }
    function placeFish(f) {
      W.pointAt(f.s, fp);
      const r = W.rivAt(f.s);
      f.x = fp.x + fp.tz * f.u * r.hw; f.z = fp.z - fp.tx * f.u * r.hw;
      f.flow = Math.atan2(fp.tx, fp.tz);
      f.depth = r.dep * (1 - f.u * f.u);
    }
    function stepFish(f, h) {
      f.age += h; f.tt -= h;
      if (f.tt <= 0) {
        f.tt = 1.5 + rnd() * 3.5;
        const j = W.segOf(f.s), up = riv.q[Math.max(0, j - 8)], down = riv.q[Math.min(RIV - 1, j + 8)];
        f.ts = clamp(f.s + rnd.range(-9, 9) + (down - up) * 14, W.sMin + 2, W.sMax - 5);
        f.tu = rnd.range(-0.72, 0.72);
        if (!sim.dark && rnd() < 0.02) f.jump = 0.001;
      }
      const ds = f.ts - f.s, sp = clamp(ds, -1, 1) * 1.7;
      f.s += sp * h; f.u += (f.tu - f.u) * Math.min(1, h * 0.8);
      f.v = Math.abs(sp);
      placeFish(f);
      const want = f.flow + (sp < -0.05 || Math.abs(sp) <= 0.05 ? Math.PI : 0);   // holding still, a fish faces upstream
      f.hd += wrap(want - f.hd) * Math.min(1, h * 3);
      f.ph += h * (4 + f.v * 6);
      if (f.jump > 0) { f.jump += h * 1.5; if (f.jump > 1) f.jump = 0; }
    }
    function fishSlow(dt) {
      let q = 0;
      for (let j = 0; j < RIV; j++) q += riv.q[j];
      const K = Math.max(4, P.fishK * q / RIV), n = fish.length;
      sim.fishK = K;
      for (let k = 0; k < n; k++) {
        const f = fish[k];
        if (f.age > f.life || (n > K && rnd() < 0.6 * (n / K - 1) * dt / DAY * 4)) { f.alive = false; continue; }
        if (n < K && rnd() < P.fishR * (1 - n / K) * dt) newFish(clamp(f.s + rnd.range(-3, 3), W.sMin + 2, W.sMax - 5)).age = 0;
      }
      if (n < 6 && rnd() < dt / (0.3 * DAY)) newFish(rnd.range(W.sMin + 4, W.sMax - 8)).age = 0;   // a few always find their way up
    }

    const flock = sim.flock = { x: WX / 2, z: WZ / 2, t: 0 };
    function newBird(edge) {
      const b = { kind: 'bird', id: nextId++, x: flock.x + rnd.range(-6, 6), y: 16 + rnd() * 4, z: flock.z + rnd.range(-6, 6),
        vx: rnd.range(-3, 3), vy: 0, vz: rnd.range(-3, 3), ph: rnd() * TAU, alive: true, leaving: false, px: 0, py: 0, pz: 0, hd: 0, phd: 0 };
      if (edge) { b.x = rnd() < 0.5 ? -10 : WX + 10; b.z = rnd.range(10, WZ - 10); }
      b.px = b.x; b.py = b.y; b.pz = b.z;
      birds.push(b);
      return b;
    }
    function stepBirds(h) {
      flock.t -= h;
      if (flock.t <= 0) {                                    // the flock's fancy: mostly somewhere along the river
        flock.t = 7 + rnd() * 9;
        W.bankPoint(rnd.range(W.sMin + 8, W.sMax - 8), rnd.sign(), rnd() * 26, tmp);
        flock.x = tmp.x; flock.z = tmp.z;
      }
      for (let k = 0; k < birds.length; k++) {
        const b = birds[k];
        let ax, az;
        if (b.leaving) { ax = b.x < WX / 2 ? -3 : 3; az = 0; if (b.x < -14 || b.x > WX + 14) b.alive = false; }
        else {
          const dx = flock.x - b.x, dz = flock.z - b.z, l = hyp(dx, dz) || 1;
          ax = dx / l * 2.6; az = dz / l * 2.6;
          for (let j = 0; j < birds.length; j++) {
            if (j === k) continue;
            const o = birds[j], ex = b.x - o.x, ez = b.z - o.z, d2 = ex * ex + ez * ez + (b.y - o.y) * (b.y - o.y);
            if (d2 < 5) { ax += ex / (d2 + 0.2) * 1.6; az += ez / (d2 + 0.2) * 1.6; }
            else if (d2 < 60) { ax += (o.vx - b.vx) * 0.03; az += (o.vz - b.vz) * 0.03; }
          }
        }
        b.vx += ax * h; b.vz += az * h;
        const sp = hyp(b.vx, b.vz) || 1, lim = clamp(sp, 4.5, 8);
        b.vx *= lim / sp; b.vz *= lim / sp;
        const gx = clamp(b.x, 0.5, WX - 0.5), gz = clamp(b.z, 0.5, WZ - 0.5);
        const want = W.ch[W.cellAt(gx, gz)] + 9 + 2.2 * Math.sin(b.ph * 0.13 + b.id);
        b.vy += ((want - b.y) * 0.9 - b.vy * 1.2) * h;
        b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h;
        b.hd = Math.atan2(b.vx, b.vz);
        b.ph += h * 15;
      }
    }

    /* =====================================================================================
     *  THE BEAR — comes down from its cave to fish while the river is worth fishing
     * ===================================================================================== */
    sim.bear = null;
    let bearWait = 0.4 * DAY, lean = 0;
    const spot = {};
    function fishingSpot() {
      const i = W.cellAt(W.cave.x, W.cave.z), side = cd[i] >= 0 ? 1 : -1;
      return W.bankPoint(clamp(W.sCascade + 9 + rnd.range(-3, 5), W.sMin + 4, W.sMax - 6), side, -0.5, spot);
    }
    function stepBear(h) {
      const b = sim.bear;
      if (!b) {
        bearWait -= h;
        if (bearWait <= 0 && fish.length >= 38 && !sim.dark) {
          const n = sim.bear = agent('bear', W.cave.x, W.cave.z, 1.3);
          n.st = 'come'; n.h = 0.5; n.age = 8 * DAY; n.caught = 0;
          fishingSpot(); n.tx = spot.x; n.tz = spot.z;
          emit('bearComes', n);
        }
        return;
      }
      b.px = b.x; b.pz = b.z; b.phd = b.hd; b.age += h;
      let head = 0, lie = 0;
      switch (b.st) {
        case 'come':
          if (move(b, b.tx, b.tz, 2.2, h, 2.5, 0.8) < 1) { b.st = 'fish'; b.timer = 5 + rnd() * 6; b.stay = 45 + rnd() * 40; }
          break;
        case 'fish': {
          b.v = 0; b.timer -= h; b.stay -= h;
          W.pointAt(cs[W.cellAt(b.x, b.z)], tan);
          b.hd += wrap(Math.atan2(-tan.tx, -tan.tz) - b.hd) * Math.min(1, h * 1.5);        // facing upstream, watching the water
          if (b.timer <= 0) {
            let got = null;
            for (let k = 0; k < fish.length && !got; k++) if (hyp(fish[k].x - b.x, fish[k].z - b.z) < 9 && fish[k].alive) got = fish[k];
            b.timer = 6 + rnd() * 8;
            if (got && rnd() < 0.75) { got.alive = false; b.caught++; b.st = 'eat'; b.timer = 3.5; lean = 0; }
          }
          if (b.stay <= 0 || sim.dark) { b.st = 'home'; b.tx = W.cave.x; b.tz = W.cave.z; }
          break;
        }
        case 'eat':
          b.v = 0; head = 1; b.timer -= h;
          if (b.timer <= 0) { b.st = 'fish'; b.timer = 5 + rnd() * 7; }
          break;
        case 'home':
          if (move(b, b.tx, b.tz, 2.2, h, 2.5, 0.8) < 1.5) { b.st = 'sleep'; b.timer = (sim.dark ? 0.3 : 0.12) * DAY; }
          break;
        case 'sleep':
          b.v = 0; lie = 1; b.timer -= h;
          if (b.timer <= 0 && !sim.dark) {
            if (fish.length < 20) { b.st = 'leave'; b.tx = b.x < WX / 2 ? 1.25 : WX - 1.25; b.tz = b.z; emit('bearLeaves', b); }
            else { b.st = 'come'; fishingSpot(); b.tx = spot.x; b.tz = spot.z; }
          }
          break;
        case 'leave':
          if (move(b, b.tx, b.tz, 2.4, h, 2.5, 0.8) < 1.3) { b.alive = false; sim.bear = null; bearWait = (1.5 + rnd() * 2) * DAY; }
          break;
      }
      ease(b, 'head', head, 3, h); ease(b, 'lie', lie, 1.5, h);
    }

    /* =====================================================================================
     *  THE RIVER
     * ===================================================================================== */
    const cov = new Float32Array(RIV);
    function riverStep(dt) {
      for (let j = 0; j < RIV; j++) {
        const cells = W.segCells[j];
        let sum = 0, cap = 0;
        for (let k = 0; k < cells.length; k++) { const i = cells[k]; sum += willow[i]; cap += ripar[i]; }
        cov[j] = cap > 0 ? sum / cap : riv.cover[j];
      }
      let muddy = 0, wide = 0, cover = 0;
      for (let j = 0; j < RIV; j++) {
        const a = cov[Math.max(0, j - 2)], b = cov[Math.max(0, j - 1)], c = cov[j], d = cov[Math.min(RIV - 1, j + 1)], e = cov[Math.min(RIV - 1, j + 2)];
        const cv = clamp((a + 2 * b + 3 * c + 2 * d + e) / 9, 0, 1);
        riv.cover[j] = cv;
        // bare banks slump: the channel spreads wide and shallow, and the water carries the soil
        const target = riv.hw0[j] * (1 + P.widen * Math.pow(1 - cv, 1.5));
        const tau = target > riv.hw[j] ? P.widenT : P.narrowT;
        riv.hw[j] += (target - riv.hw[j]) * (1 - Math.exp(-dt / tau));
        riv.dep[j] = riv.dep0[j] * Math.pow(riv.hw0[j] / riv.hw[j], 1.25);
        let mud = 0.06 + 0.9 * Math.pow(1 - cv, 1.3);
        if (j) mud = Math.max(mud, riv.turb[j - 1] * 0.985);              // and carries it downstream
        riv.turb[j] += (mud - riv.turb[j]) * (1 - Math.exp(-dt / (0.3 * DAY)));
        riv.q[j] = clamp((riv.dep[j] - 0.45) / (riv.dep0[j] - 0.45), 0, 1) * Math.pow(1 - riv.turb[j], 1.2) * (0.6 + 0.4 * cv);
        muddy += riv.turb[j]; wide += riv.hw[j] / riv.hw0[j]; cover += cv;
      }
      sim.mud = muddy / RIV; sim.width = wide / RIV; sim.cover = cover / RIV;
      riv.version++;
    }

    /* =====================================================================================
     *  TIME
     * ===================================================================================== */
    function clock() {
      const f = (sim.t / DAY + 0.05) % 1;                    // 0 at sunrise
      sim.dayf = f;
      sim.dark = f > DAYLIGHT + 0.012 && f < 0.985;
      sim.deepNight = f > DAYLIGHT + 0.045 && f < 0.965;
      sim.twilight = f < 0.09 || f > 0.965 || (f > DAYLIGHT - 0.1 && f < DAYLIGHT + 0.04);
    }
    function sweep(list) {
      let n = 0;
      for (let k = 0; k < list.length; k++) if (list[k].alive) list[n++] = list[k];
      list.length = n;
    }
    let vegAt = 0, slowT = 0, packT = 0, rivT = 0, histT = 0, stepN = 0;
    const VEG = 64;
    const hist = sim.hist = { n: 0, cap: 720, deer: [], wolves: [], rabbits: [], foxes: [], fish: [], grass: [], willow: [], width: [], mud: [], t: [] };
    function record() {
      let g = 0, gc = 0;
      for (let i = 0; i < NC; i += 3) { if (gcap[i] > 0.25) { g += grass[i] / gcap[i]; gc++; } }
      sim.grassMean = gc ? g / gc : 0;
      const row = { deer: deer.length, wolves: wolves.length, rabbits: rabbits.length, foxes: foxes.length, fish: fish.length,
        grass: sim.grassMean, willow: sim.cover, width: sim.width, mud: sim.mud, t: sim.t };
      for (const k in row) { hist[k].push(row[k]); if (hist[k].length > hist.cap) hist[k].shift(); }
      hist.n = hist.t.length;
    }

    sim.step = function (h) {
      sim.t += h; stepN++;
      clock();
      // who is where
      deerHead.fill(-1); rabHead.fill(-1); dens.fill(0);
      if (deer.length > deerNext.length) deerNext = new Int16Array(deer.length * 2);
      if (rabbits.length > rabNext.length) rabNext = new Int16Array(rabbits.length * 2);
      for (let k = 0; k < deer.length; k++) {
        const d = deer[k], b = bi(d.x, d.z), f = fi(d.x, d.z);
        d.px = d.x; d.pz = d.z; d.phd = d.hd;
        deerNext[k] = deerHead[b]; deerHead[b] = k;
        if (dens[f] < 250) dens[f]++;
      }
      for (let k = 0; k < rabbits.length; k++) {
        const r = rabbits[k];
        r.px = r.x; r.pz = r.z; r.phd = r.hd;
        if (!r.hidden) { const b = bi(r.x, r.z); rabNext[k] = rabHead[b]; rabHead[b] = k; }
      }
      for (let k = 0; k < wolves.length; k++) { const w = wolves[k]; w.px = w.x; w.pz = w.z; w.phd = w.hd; }
      for (let k = 0; k < foxes.length; k++) { const f = foxes[k]; f.px = f.x; f.pz = f.z; f.phd = f.hd; }
      for (let k = 0; k < fish.length; k++) { const f = fish[k]; f.px = f.x; f.pz = f.z; f.phd = f.hd; }
      for (let k = 0; k < birds.length; k++) { const b = birds[k]; b.px = b.x; b.py = b.y; b.pz = b.z; b.phd = b.hd; }

      // plants: a different slice of the land each step
      const dtc = h * VEG, dry = sim.t < sim.droughtUntil, light = sim.dark ? 0.25 : 1;
      const gr = P.grassR * dtc * light * (dry ? 0.5 : 1), wr = P.willowR * dtc * light * (dry ? 0.7 : 1);
      for (let i = vegAt; i < NC; i += VEG) {
        const cap = gcap[i] * (dry ? 0.62 : 1);
        if (cap > 0.02) {
          const g = grass[i];
          grass[i] = Math.max(0, g + gr * (g + 0.02) * (1 - g / cap));
        } else grass[i] = 0;
        const wc = ripar[i];
        if (wc > 0.02) {
          const w = willow[i];
          willow[i] = depthCell(i) > 0.1 ? Math.max(0, w - dtc / (0.4 * DAY)) : Math.max(0, w + wr * (w + 0.012) * (1 - w / wc));
        }
      }
      vegAt = (vegAt + 1) % VEG;
      if (stepN % 8 === 0) { const k = Math.exp(-h * 8 / P.fearT); for (let i = 0; i < fear.length; i++) fear[i] *= k; }

      rivT += h;
      if (rivT >= 0.5) { riverStep(rivT); rivT = 0; }
      packT += h;
      if (packT >= 0.25) { packThink(packT); packT = 0; }

      for (let k = 0, n = wolves.length; k < n; k++) if (wolves[k].alive) stepWolf(wolves[k], h);
      for (let k = 0, n = deer.length; k < n; k++) if (deer[k].alive) stepDeer(deer[k], h);
      for (let k = 0, n = rabbits.length; k < n; k++) if (rabbits[k].alive) stepRabbit(rabbits[k], h);
      for (let k = 0, n = foxes.length; k < n; k++) if (foxes[k].alive) stepFox(foxes[k], h);
      for (let k = 0; k < fish.length; k++) stepFish(fish[k], h);
      stepBirds(h);
      stepBear(h);

      slowT += h;
      if (slowT >= 1) {
        packSlow(slowT);
        fishSlow(slowT);
        for (let k = 0; k < carcasses.length; k++) { const c = carcasses[k]; c.alive = sim.t - c.t < 0.7 * DAY; }
        // the valley is not sealed: when a kind is nearly gone, a few wander in from outside
        if (deer.length < 8 && rnd() < slowT / (0.4 * DAY)) { sim.addDeer(5); count.immDeer++; }
        if (rabbits.length < 10 && rnd() < slowT / (0.4 * DAY)) { const w = rnd.pick(W.warrens); for (let k = 0; k < 4; k++) newRabbit(w, P.rabAdult * 1.5); count.immRab++; }
        if (foxes.length < 2 && rnd() < slowT / (1.2 * DAY)) { newFox(rnd.pick(W.foxDens), P.foxAdult * 1.5); count.immFox++; }
        const want = sim.dark ? 0 : Math.round(8 + 34 * (sim.cover || 0));
        let here = 0;
        for (const b of birds) if (!b.leaving) here++;
        if (here < want && rnd() < 0.5) newBird(true);
        else if (here > want) { for (const b of birds) if (!b.leaving) { b.leaving = true; if (!sim.dark) break; } }
        slowT = 0;
      }
      sweep(deer); sweep(wolves); sweep(rabbits); sweep(foxes); sweep(fish); sweep(birds); sweep(carcasses);

      histT += h;
      if (histT >= DAY / 12) { histT = 0; record(); }
    };

    sim.addDeer = function (n) {
      const edge = rnd() < 0.5 ? 3 : WX - 3;
      let z = WZ / 2;
      for (let k = 0; k < 40; k++) { const zz = rnd.range(10, WZ - 6); if (walk[W.cellAt(edge, zz)] > 0.6 && gcap[W.cellAt(edge, zz)] > 0.2) { z = zz; break; } }
      for (let k = 0; k < n; k++) {
        const d = newDeer(edge + rnd.range(-1.5, 1.5), clamp(z + rnd.range(-5, 5), 3, WZ - 3), P.deerAdult * (1.1 + rnd() * 2.5));
        d.e = 0.7;
      }
      emit('deerArrive', { x: edge, z }, { n });
    };
    sim.drought = function (days) { sim.droughtUntil = sim.t + days * DAY; emit('drought', null); };

    /* ---------- the first morning ---------- */
    (function populate() {
      const spots = [];
      for (let n = 0; n < 4000 && spots.length < 5; n++) {
        const x = rnd.range(8, WX - 8), z = rnd.range(8, WZ - 8), i = W.cellAt(x, z);
        if (gcap[i] < 0.5 || W.forest[i] > 0.2 || ripar[i] > 0 || depthCell(i) > 0) continue;
        if (spots.some((s) => hyp(s.x - x, s.z - z) < 24)) continue;
        spots.push({ x, z });
      }
      for (const s of spots) {
        for (let k = 0; k < 9; k++) {
          const d = newDeer(clamp(s.x + rnd.range(-6, 6), 3, WX - 3), clamp(s.z + rnd.range(-6, 6), 3, WZ - 3), 0);
          d.age = Math.max(P.deerAdult, rnd() * 0.9 * d.life);
          if (k < 2 && d.female) { const f = newDeer(d.x + 0.8, d.z + 0.5, rnd() * DAY, d); f.e = 0.7; }
        }
      }
      for (let k = 0; k < 6; k++) newWolf(W.den.x + rnd.range(-2, 2), W.den.z + rnd.range(-2, 2), P.wolfAdult + rnd() * 14 * DAY);
      newWolf(W.den.x, W.den.z, DAY).h = 0.2;
      for (const w of W.warrens) for (let k = 0; k < 6; k++) newRabbit(w, rnd() * 6 * DAY);
      for (let k = 0; k < 5; k++) newFox(W.foxDens[k % Math.max(1, W.foxDens.length)], P.foxAdult + rnd() * 9 * DAY);
      for (let k = 0; k < 62; k++) newFish(rnd.range(W.sMin + 3, W.sMax - 6));
      for (let k = 0; k < 30; k++) newBird(false);
      clock(); riverStep(0.01); record();
    })();

    return sim;
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
