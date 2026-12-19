/* world.js — the land: a block of valley with a river running through it.
 *
 * WS.makeWorld(seed) grows everything that does not move by itself: the river's course, the
 * heights, where forest and meadow can be, where willows may root along the banks, and the
 * places animals call home. The river's width, depth and muddiness are kept here too (world.riv),
 * because the ground is carved from them: when the banks give way the land itself changes shape.
 */
(function (root) {
  'use strict';
  const WS = root.WS;
  const { clamp, lerp, smooth, TAU } = WS;

  const WX = 160, WZ = 104;      // the block, in world units; one terrain cell is one unit square
  const RN = 360;                // points along the river's centre line
  const RIV = 128;               // stretches of river, each with its own width, depth and mud
  const BOTTOM = -15;            // underside of the block
  const VX = WX + 1;             // vertices per row

  WS.WX = WX; WS.WZ = WZ; WS.RIV = RIV; WS.BOTTOM = BOTTOM;
  WS.bankWidth = (hw) => 1.4 + 0.45 * hw;      // how far the bank slopes back from the water's edge

  WS.makeWorld = function (seed) {
    const rnd = WS.rng(seed);
    const nz = (seed & 0xffff) + 11;
    const W = { seed, WX, WZ, RIV, BOTTOM };

    /* ---- the river's course: one big S across the block, leaving square over the front edge ---- */
    const sg1 = rnd.sign(), sg2 = rnd.sign();
    const A1 = 21 + rnd() * 4.5, L1 = 100 + rnd() * 10, A2 = 2 + rnd() * 1.2, L2 = 48 + rnd() * 8;
    const k1 = TAU / L1, k2 = TAU / L2;
    const mouth = WX * (0.5 + 0.115 * sg1) + rnd.range(-5, 5);
    const cx = mouth - sg1 * A1 - sg2 * A2;
    const riverX = (z) => cx + sg1 * A1 * Math.cos(k1 * (z - WZ)) + sg2 * A2 * Math.cos(k2 * (z - WZ));
    const zA = -8, zB = WZ + 8;
    const rx = new Float32Array(RN + 1), rz = new Float32Array(RN + 1), rs = new Float32Array(RN + 1);
    const rtx = new Float32Array(RN + 1), rtz = new Float32Array(RN + 1);
    for (let i = 0; i <= RN; i++) {
      const z = lerp(zA, zB, i / RN);
      rx[i] = riverX(z); rz[i] = z;
      if (i) rs[i] = rs[i - 1] + Math.hypot(rx[i] - rx[i - 1], rz[i] - rz[i - 1]);
    }
    for (let i = 0; i <= RN; i++) {
      const a = Math.max(0, i - 1), b = Math.min(RN, i + 1);
      const dx = rx[b] - rx[a], dz = rz[b] - rz[a], l = Math.hypot(dx, dz);
      rtx[i] = dx / l; rtz[i] = dz / l;
    }
    const L = rs[RN];
    W.river = { n: RN + 1, x: rx, z: rz, s: rs, tx: rtx, tz: rtz, L };

    // where the river is, a distance s along it: {x, z, tx, tz}
    W.pointAt = function (s, out) {
      out = out || {};
      s = clamp(s, 0, L);
      let lo = 0, hi = RN;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (rs[m] <= s) lo = m; else hi = m; }
      const t = (s - rs[lo]) / Math.max(1e-6, rs[hi] - rs[lo]);
      out.x = lerp(rx[lo], rx[hi], t); out.z = lerp(rz[lo], rz[hi], t);
      out.tx = lerp(rtx[lo], rtx[hi], t); out.tz = lerp(rtz[lo], rtz[hi], t);
      return out;
    };
    // nearest place on the river to a point: how far along (s), and how far off to which side (d)
    const near = { s: 0, d: 0 };
    function nearest(x, z) {
      let best = 1e18, bs = 0, bsign = 1;
      for (let i = 0; i < RN; i++) {
        const ax = rx[i], az = rz[i], ex = rx[i + 1] - ax, ez = rz[i + 1] - az;
        const px = x - ax, pz = z - az;
        let t = (px * ex + pz * ez) / (ex * ex + ez * ez);
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = px - ex * t, qz = pz - ez * t, d2 = qx * qx + qz * qz;
        if (d2 < best) { best = d2; bs = rs[i] + (rs[i + 1] - rs[i]) * t; bsign = (ez * px - ex * pz) >= 0 ? 1 : -1; }
      }
      near.s = bs; near.d = Math.sqrt(best) * bsign;
      return near;
    }
    W.nearest = nearest;

    /* ---- how high the water stands along the way, and the river's healthy shape ---- */
    const Y0 = 7.4, Y1 = 1.4, FALL = 2.3;
    const sCascade = L * (0.40 + rnd() * 0.1);
    const G = (Y0 - Y1 - FALL) / L;
    const levelAt = (s) => Y0 - G * s - FALL * smooth(sCascade - 3.5, sCascade + 3.5, s);
    W.sCascade = sCascade;
    const riv = W.riv = {
      wy: new Float32Array(RIV), hw0: new Float32Array(RIV), dep0: new Float32Array(RIV),
      hw: new Float32Array(RIV), dep: new Float32Array(RIV), turb: new Float32Array(RIV),
      cover: new Float32Array(RIV), q: new Float32Array(RIV), version: 0,
    };
    for (let j = 0; j < RIV; j++) {
      const s = (j + 0.5) / RIV * L;
      const rapid = 1 - smooth(2, 9, Math.abs(s - sCascade));             // 1 at the cascade
      const pool = smooth(4, 9, s - sCascade) * (1 - smooth(14, 24, s - sCascade));
      const wig = WS.vnoise(s * 0.07, 3.3, nz + 40) - 0.5;
      riv.wy[j] = levelAt(s);
      riv.hw0[j] = 2.95 + 0.45 * (s / L) + 0.7 * wig - 0.45 * rapid + 0.55 * pool;
      riv.dep0[j] = 1.75 + 0.5 * (0.5 - wig) - 0.85 * rapid + 0.6 * pool;
      riv.hw[j] = riv.hw0[j]; riv.dep[j] = riv.dep0[j]; riv.turb[j] = 0.1; riv.cover[j] = 0.8; riv.q[j] = 1;
    }
    // the river's state a distance s along it, blended between stretches
    const rv = { hw: 0, dep: 0, wy: 0, turb: 0 };
    function rivAt(s) {
      let u = s / L * RIV - 0.5;
      u = u < 0 ? 0 : u > RIV - 1 ? RIV - 1 : u;
      const j = Math.min(RIV - 2, Math.floor(u)), t = u - j;
      rv.hw = riv.hw[j] + (riv.hw[j + 1] - riv.hw[j]) * t;
      rv.dep = riv.dep[j] + (riv.dep[j + 1] - riv.dep[j]) * t;
      rv.wy = riv.wy[j] + (riv.wy[j + 1] - riv.wy[j]) * t;
      rv.turb = riv.turb[j] + (riv.turb[j + 1] - riv.turb[j]) * t;
      return rv;
    }
    W.rivAt = rivAt;
    W.segOf = (s) => clamp(Math.floor(s / L * RIV), 0, RIV - 1);
    const hw0At = (s) => {
      let u = s / L * RIV - 0.5;
      u = u < 0 ? 0 : u > RIV - 1 ? RIV - 1 : u;
      const j = Math.min(RIV - 2, Math.floor(u)), t = u - j;
      return riv.hw0[j] + (riv.hw0[j + 1] - riv.hw0[j]) * t;
    };

    /* ---- the uncut land: every corner of the grid knows its height and where the river is ---- */
    const NV = VX * (WZ + 1);
    const h0 = new Float32Array(NV), vs = new Float32Array(NV), vd = new Float32Array(NV), ve = new Float32Array(NV);
    const farLevel = (z) => Y0 - (Y0 - Y1) * clamp(z / WZ, 0, 1);
    for (let iz = 0; iz <= WZ; iz++) {
      for (let ix = 0; ix <= WX; ix++) {
        const v = iz * VX + ix, p = nearest(ix, iz), s = p.s, f = Math.abs(p.d);
        vs[v] = s; vd[v] = p.d;
        const base = lerp(levelAt(s), farLevel(iz), smooth(4, 22, f));
        const n1 = WS.vnoise(ix / 46, iz / 46, nz + 1), n2 = WS.vnoise(ix / 31, iz / 31, nz + 2);
        const e = Math.max(0, f - (15 + 13 * n1));                       // how far into the hills
        const hill = 20 * (1 - Math.exp(-Math.pow(e / 26, 1.5))) * (0.45 + 0.75 * n2);
        const back = 11 * smooth(46, 2, iz) * smooth(7, 28, f);          // the valley closes in at the back
        const detail = (WS.fbm(ix / 9, iz / 9, 3, nz + 3) - 0.5) * (0.5 + 2.6 * smooth(0, 16, e) + back * 0.12);
        const flood = 0.9 + 0.028 * Math.min(f, 30) + (WS.vnoise(ix / 14, iz / 14, nz + 4) - 0.5) * 0.5 * smooth(4, 12, f);
        h0[v] = Math.max(base + flood + hill + back + detail, levelAt(s) + 0.7);
        ve[v] = e + back * 0.6;
      }
    }
    W.h0 = h0; W.vs = vs; W.vd = vd;

    // the land with the river cut into it; the same sum is done on the graphics card for every corner
    function carve(h, s, d) {
      const r = rivAt(s), t = Math.abs(d), bank = WS.bankWidth(r.hw);
      if (t >= r.hw + bank) return h;
      if (t < r.hw) { const q = t / r.hw; return r.wy - r.dep * (1 - q * q); }
      let k = (t - r.hw) / bank;
      k = k * k * (3 - 2 * k);
      return r.wy + (h - r.wy) * k;
    }
    W.carve = carve;
    const NC = WX * WZ;
    const diag = new Uint8Array(NC);                 // which way each cell is split into two triangles
    for (let i = 0; i < NC; i++) diag[i] = rnd() < 0.5 ? 1 : 0;
    W.diag = diag;
    const vy = (ix, iz) => { const v = iz * VX + ix; return carve(h0[v], vs[v], vd[v]); };
    // height of the ground under a point, on exactly the triangles that get drawn
    W.groundY = function (x, z) {
      const ix = clamp(Math.floor(x), 0, WX - 1), iz = clamp(Math.floor(z), 0, WZ - 1);
      const fx = clamp(x - ix, 0, 1), fz = clamp(z - iz, 0, 1);
      const y00 = vy(ix, iz), y10 = vy(ix + 1, iz), y01 = vy(ix, iz + 1), y11 = vy(ix + 1, iz + 1);
      if (diag[iz * WX + ix] === 0) {
        return fx >= fz ? y00 + fx * (y10 - y00) + fz * (y11 - y10) : y00 + fx * (y11 - y01) + fz * (y01 - y00);
      }
      return fx + fz <= 1 ? y00 + fx * (y10 - y00) + fz * (y01 - y00) : y11 + (1 - fx) * (y01 - y11) + (1 - fz) * (y10 - y11);
    };

    /* ---- what each cell is good for ---- */
    const cs = new Float32Array(NC), cd = new Float32Array(NC), ch = new Float32Array(NC), cseg = new Uint8Array(NC);
    const slope = new Float32Array(NC), rock = new Float32Array(NC), snow = new Float32Array(NC);
    const forest = new Float32Array(NC), walk = new Float32Array(NC), gcap = new Float32Array(NC);
    const ripar = new Float32Array(NC), hilly = new Float32Array(NC), moist = new Float32Array(NC);
    const segCells = [];
    for (let j = 0; j < RIV; j++) segCells.push([]);
    let meadow = 0;
    for (let iz = 0; iz < WZ; iz++) {
      for (let ix = 0; ix < WX; ix++) {
        const i = iz * WX + ix, v = iz * VX + ix;
        const p = nearest(ix + 0.5, iz + 0.5);
        cs[i] = p.s; cd[i] = p.d;
        const f = Math.abs(p.d), hw = hw0At(p.s);
        const a = h0[v], b = h0[v + 1], c = h0[v + VX], d = h0[v + VX + 1];
        ch[i] = (a + b + c + d) / 4;
        slope[i] = Math.hypot((b + d - a - c) / 2, (c + d - a - b) / 2);
        const e = (ve[v] + ve[v + 1] + ve[v + VX] + ve[v + VX + 1]) / 4;
        hilly[i] = smooth(0, 14, e);
        const x = ix + 0.5, z = iz + 0.5;
        rock[i] = clamp(smooth(0.82, 1.2, slope[i]) * smooth(0.05, 0.3, hilly[i]) + smooth(17.5, 21.5, ch[i] + 3 * (WS.vnoise(x / 7, z / 7, nz + 5) - 0.5)), 0, 1);
        snow[i] = smooth(23.5, 26.5, ch[i] + 2 * (WS.vnoise(x / 5, z / 5, nz + 9) - 0.5));
        const conifer = smooth(1.5, 6, e) * (1 - rock[i]) * clamp(0.35 + 0.85 * WS.vnoise(x / 17, z / 17, nz + 6), 0, 1) * (1 - smooth(19, 22.5, ch[i]));
        const grove = e > 0 ? 0 : smooth(0.6, 0.72, WS.vnoise(x / 21, z / 21, nz + 7)) * smooth(7, 11, f - hw) * 0.7;
        forest[i] = clamp(Math.max(conifer, grove), 0, 1);
        walk[i] = 1 - smooth(0.7, 1.15, slope[i]);
        moist[i] = (0.28 + 0.72 * (1 - smooth(3, 44, f))) * (1 - 0.35 * smooth(0, 18, e));
        gcap[i] = f < hw - 0.5 ? 0 : moist[i] * (1 - 0.65 * forest[i]) * (1 - rock[i]) * (0.25 + 0.75 * walk[i]) * (1 - snow[i]);
        const inside = ix > 0 && iz > 0 && ix < WX - 1 && iz < WZ - 1;
        ripar[i] = inside && f > hw + 0.3 ? smooth(hw + 6.0, hw + 3.2, f) * (1 - rock[i]) : 0;
        cseg[i] = W.segOf(p.s);
        if (ripar[i] > 0.05) segCells[cseg[i]].push(i);
        if (gcap[i] > 0.25 && forest[i] < 0.3) meadow++;
      }
    }
    Object.assign(W, { cs, cd, ch, cseg, slope, rock, snow, forest, walk, gcap, ripar, hilly, moist, segCells, meadow, NC });
    W.cellAt = (x, z) => clamp(Math.floor(z), 0, WZ - 1) * WX + clamp(Math.floor(x), 0, WX - 1);
    // the stretch of river that lies inside the block
    let sMin = 0, sMax = L;
    for (let i = 0; i <= RN; i++) { if (rz[i] <= 1.5) sMin = rs[i]; if (rz[i] <= WZ - 1.5) sMax = rs[i]; }
    W.sMin = sMin; W.sMax = sMax;
    // how deep the water is over a point (0 on dry land), from the cell it is in
    W.depthAt = function (x, z) {
      const i = W.cellAt(x, z), r = rivAt(cs[i]), t = Math.abs(cd[i]);
      if (t >= r.hw) return 0;
      const q = t / r.hw;
      return r.dep * (1 - q * q);
    };
    // a point on the bank: s along the river, on one side (+1 / -1), `off` units back from the water's edge
    const pt = {};
    W.bankPoint = function (s, side, off, out) {
      out = out || {};
      W.pointAt(s, pt);
      const r = rivAt(s), k = side * (r.hw + off);
      out.x = clamp(pt.x + pt.tz * k, 1.5, WX - 1.5);
      out.z = clamp(pt.z - pt.tx * k, 1.5, WZ - 1.5);
      return out;
    };

    /* ---- trees, bank shrubs, boulders ---- */
    const trees = [], shrubs = [], rocks = [];
    const STEP = 2.3;
    for (let gz = 0; gz * STEP < WZ - 1; gz++) {
      for (let gx = 0; gx * STEP < WX - 1; gx++) {
        const x = (gx + 0.15 + 0.7 * rnd()) * STEP + 0.4, z = (gz + 0.15 + 0.7 * rnd()) * STEP + 0.4;
        if (x > WX - 1 || z > WZ - 1) continue;
        const i = W.cellAt(x, z), f = Math.abs(cd[i]);
        if (f < hw0At(cs[i]) + 7.2 || rock[i] > 0.45 || snow[i] > 0.3) continue;
        const r = rnd();
        if (r < forest[i] * 0.92) {
          const leafy = hilly[i] < 0.02 || (hilly[i] < 0.35 && rnd() < 0.3);
          trees.push({ x, z, kind: leafy ? 1 : 0, scale: (leafy ? 0.85 : 0.8) + rnd() * 0.65 - 0.25 * smooth(14, 21, ch[i]), rot: rnd() * TAU, tint: rnd() });
        } else if (r > 0.993 && gcap[i] > 0.4) {
          trees.push({ x, z, kind: 1, scale: 1.0 + rnd() * 0.6, rot: rnd() * TAU, tint: rnd() });
        }
      }
    }
    for (let s = sMin + 1; s < sMax - 0.5; s += 1.05) {
      for (const side of [-1, 1]) {
        const count = rnd() < 0.55 ? 2 : 1;
        for (let k = 0; k < count; k++) {
          const p = W.bankPoint(s + rnd.range(-0.5, 0.5), side, 0.9 + rnd() * 3.9, {});
          const i = W.cellAt(p.x, p.z);
          if (ripar[i] < 0.15) continue;
          shrubs.push({ x: p.x, z: p.z, cell: i, scale: 0.6 + rnd() * 0.75, rot: rnd() * TAU, tint: rnd(), grown: 0.8 });
        }
      }
    }
    for (let n = 0; n < 900; n++) {
      const x = rnd.range(2, WX - 2), z = rnd.range(2, WZ - 2), i = W.cellAt(x, z);
      if (rnd() < rock[i] * 0.22 + 0.005) rocks.push({ x, z, scale: 0.45 + rnd() * 0.9 + rock[i] * 0.5, rot: rnd() * TAU, tint: rnd() });
    }
    for (let n = 0; n < 9; n++) {                                         // boulders in the rapids
      const p = W.pointAt(sCascade + rnd.range(-5, 6), {}), o = rnd.range(-2.2, 2.2);
      rocks.push({ x: p.x + p.tz * o, z: p.z - p.tx * o, scale: 0.7 + rnd() * 0.7, rot: rnd() * TAU, tint: rnd(), wet: true });
    }
    W.trees = trees; W.shrubs = shrubs; W.rocks = rocks;

    /* ---- homes ---- */
    function findSites(count, test, apart, tries) {
      const out = [];
      for (let n = 0; n < tries && out.length < count; n++) {
        const x = rnd.range(8, WX - 8), z = rnd.range(8, WZ - 8), i = W.cellAt(x, z);
        if (!test(i, x, z)) continue;
        if (out.some((o) => Math.hypot(o.x - x, o.z - z) < apart)) continue;
        out.push({ x, z });
      }
      return out;
    }
    const offBank = (i) => Math.abs(cd[i]) - hw0At(cs[i]);
    W.den = findSites(1, (i, x, z) => hilly[i] > 0.12 && hilly[i] < 0.55 && slope[i] < 0.45 && z > 26 && z < 76 && offBank(i) > 22, 0, 6000)[0]
      || findSites(1, (i) => hilly[i] > 0.05 && slope[i] < 0.7 && offBank(i) > 16, 0, 6000)[0] || { x: 20, z: 50 };
    W.warrens = findSites(13, (i) => gcap[i] > 0.42 && forest[i] < 0.12 && slope[i] < 0.4 && offBank(i) > 8 && offBank(i) < 32, 11, 9000);
    W.foxDens = findSites(4, (i) => forest[i] > 0.1 && forest[i] < 0.6 && slope[i] < 0.5 && offBank(i) > 14 && hilly[i] < 0.5, 30, 9000);
    W.cave = findSites(1, (i, x, z) => z < 34 && hilly[i] > 0.3 && slope[i] < 0.6 && rock[i] < 0.4, 0, 6000)[0] || { x: 30, z: 14 };
    let top = 0;
    for (let i = 0; i < NC; i++) if (ch[i] > ch[top]) top = i;
    W.peak = { x: (top % WX) + 0.5, z: Math.floor(top / WX) + 0.5 };
    const homes = [[W.den, 7]].concat(W.foxDens.map((d) => [d, 3.5]), W.warrens.map((d) => [d, 2.5]));
    W.trees = trees.filter((t) => !homes.some((h) => Math.hypot(h[0].x - t.x, h[0].z - t.z) < h[1]));
    W.hw0At = hw0At;
    W.levelAt = levelAt;
    return W;
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
