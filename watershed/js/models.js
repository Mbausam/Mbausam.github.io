/* models.js — everything in the valley that has a shape, built from a few boxes, cones and lumps.
 *
 * No normals are stored: the shaders work out each facet's direction from the surface itself,
 * which is what gives the flat, cut-paper look. The fourth colour byte carries, for plants, how
 * much the wind moves that corner, and for animals which part of the body it belongs to.
 */
(function () {
  'use strict';
  const WS = window.WS;
  const B = 0, LEG = 1, HEAD = 2, TAIL = 3, WING = 4, FISH = 5, ANTLER = 6;

  function Mesh() { this.pos = []; this.col = []; this.piv = []; this.idx = []; }
  Mesh.prototype.vert = function (x, y, z, c, a, piv) {
    this.pos.push(x, y, z);
    this.col.push(Math.round(c[0] * 255), Math.round(c[1] * 255), Math.round(c[2] * 255), a);
    this.piv.push(piv ? piv[0] : 0, piv ? piv[1] : 0, piv ? piv[2] : 0);
    return this.pos.length / 3 - 1;
  };
  const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  // o: { a: 4th byte, piv, top: scale of the upper face, front: scale of the +z face, c2: colour of the upper face, sway: wind per unit height }
  Mesh.prototype.box = function (cx, cy, cz, sx, sy, sz, c, o) {
    o = o || {};
    const top = o.top === undefined ? 1 : o.top, front = o.front === undefined ? 1 : o.front, base = this.pos.length / 3;
    for (let k = 0; k < 8; k++) {
      const ux = k & 1 ? 1 : -1, uy = k & 2 ? 1 : -1, uz = k & 4 ? 1 : -1;
      const t = uy > 0 ? top : 1, f = uz > 0 ? front : 1;
      const x = cx + ux * sx / 2 * t * f, y = cy + uy * sy / 2 * f, z = cz + uz * sz / 2 * t;
      const a = o.a !== undefined ? o.a : o.sway ? Math.round(255 * Math.min(1, Math.max(0, y * o.sway))) : 0;
      this.vert(x, y, z, o.c2 && uy > 0 ? o.c2 : c, a, o.piv);
    }
    for (const f of [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]) {
      this.idx.push(base + f[0], base + f[1], base + f[2], base + f[0], base + f[2], base + f[3]);
    }
    return this;
  };
  Mesh.prototype.cone = function (cx, y0, cz, r, h, n, c, c2, sway, rnd) {
    const apex = this.vert(cx + (rnd() - 0.5) * r * 0.25, y0 + h, cz + (rnd() - 0.5) * r * 0.25, c2, Math.round(255 * Math.min(1, (y0 + h) * sway)));
    const first = this.pos.length / 3, turn = rnd() * 6.28;
    for (let i = 0; i < n; i++) {
      const a = turn + i / n * Math.PI * 2, rr = r * (0.88 + 0.24 * rnd());
      this.vert(cx + Math.cos(a) * rr, y0 + (rnd() - 0.5) * 0.25, cz + Math.sin(a) * rr, c, Math.round(255 * Math.min(1, y0 * sway)));
    }
    for (let i = 0; i < n; i++) this.idx.push(apex, first + i, first + (i + 1) % n);
    return this;
  };
  const ICO = (function () {
    const t = (1 + Math.sqrt(5)) / 2, l = Math.hypot(1, t);
    const v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]]
      .map((p) => [p[0] / l, p[1] / l, p[2] / l]);
    const f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    return { v, f };
  })();
  // a faceted lump: tree crowns, bushes, boulders
  Mesh.prototype.blob = function (cx, cy, cz, rx, ry, rz, c, c2, jitter, sway, rnd) {
    const base = this.pos.length / 3;
    for (const p of ICO.v) {
      const k = 1 + (rnd() - 0.5) * jitter, y = cy + p[1] * ry * k;
      this.vert(cx + p[0] * rx * k, y, cz + p[2] * rz * k, mix3(c, c2, p[1] * 0.5 + 0.5), Math.round(255 * Math.min(1, Math.max(0, y * sway))));
    }
    for (const f of ICO.f) this.idx.push(base + f[0], base + f[1], base + f[2]);
    return this;
  };

  WS.models = function () {
    const rnd = WS.rng(20261130);
    const M = {};

    /* ---- plants and stones ---- */
    const conifer = () => {
      const m = new Mesh(), d = [0.13, 0.30, 0.20], l = [0.24, 0.45, 0.25];
      m.box(0, 0.6, 0, 0.34, 1.3, 0.34, [0.33, 0.23, 0.16], { top: 0.8 });
      m.cone(0, 0.95, 0, 1.75, 2.5, 7, d, mix3(d, l, 0.5), 0.17, rnd);
      m.cone(0, 2.25, 0, 1.35, 2.2, 7, mix3(d, l, 0.3), mix3(d, l, 0.8), 0.17, rnd);
      m.cone(0, 3.45, 0, 0.95, 2.0, 6, mix3(d, l, 0.6), l, 0.17, rnd);
      return m;
    };
    const leafy = () => {
      const m = new Mesh(), d = [0.27, 0.47, 0.19], l = [0.52, 0.68, 0.27];
      m.box(0, 0.95, 0, 0.38, 1.9, 0.38, [0.36, 0.26, 0.18], { top: 0.7 });
      m.blob(0, 3.3, 0, 1.95, 1.65, 1.95, d, l, 0.35, 0.2, rnd);
      m.blob(1.0, 2.6, 0.5, 1.2, 1.0, 1.2, d, l, 0.35, 0.2, rnd);
      m.blob(-0.9, 2.8, -0.6, 1.15, 0.95, 1.15, d, l, 0.35, 0.2, rnd);
      return m;
    };
    const willow = () => {
      const m = new Mesh(), d = [0.30, 0.44, 0.25], l = [0.58, 0.70, 0.40];
      m.blob(0, 0.75, 0, 0.95, 0.8, 0.95, d, l, 0.4, 0.5, rnd);
      m.blob(0.65, 0.5, 0.3, 0.62, 0.55, 0.62, d, l, 0.4, 0.5, rnd);
      m.blob(-0.5, 0.55, -0.45, 0.66, 0.6, 0.66, d, l, 0.4, 0.5, rnd);
      return m;
    };
    const rock = () => {
      const m = new Mesh();
      m.blob(0, 0.28, 0, 0.85, 0.6, 0.72, [0.36, 0.37, 0.39], [0.60, 0.61, 0.62], 0.55, 0, rnd);
      return m;
    };
    const burrow = () => {
      const m = new Mesh();
      m.blob(0, 0.05, 0, 1.25, 0.6, 1.05, [0.37, 0.28, 0.19], [0.50, 0.40, 0.27], 0.4, 0, rnd);
      m.box(0, 0.28, 0.75, 0.6, 0.48, 0.5, [0.07, 0.05, 0.04]);
      return m;
    };
    const carcass = () => {
      const m = new Mesh();
      m.box(0, 0.2, 0, 0.55, 0.36, 1.3, [0.50, 0.24, 0.20], { c2: [0.62, 0.44, 0.30] });
      for (let k = 0; k < 4; k++) m.box(0, 0.44, -0.4 + k * 0.26, 0.5, 0.1, 0.05, [0.88, 0.85, 0.78]);
      return m;
    };
    M.plants = { conifer: conifer(), leafy: leafy(), willow: willow(), rock: rock(), burrow: burrow(), carcass: carcass() };

    /* ---- animals: all built facing +z, feet on y = 0 ---- */
    const deer = () => {
      const m = new Mesh(), tan = [0.63, 0.45, 0.27], dark = [0.40, 0.28, 0.18], white = [0.94, 0.91, 0.83], bone = [0.86, 0.80, 0.66];
      m.box(0, 1.28, 0, 0.56, 0.62, 1.5, tan, { a: B, c2: [0.55, 0.38, 0.22] });
      m.box(0, 1.33, -0.76, 0.42, 0.42, 0.07, white, { a: B });
      m.box(0, 1.52, -0.82, 0.13, 0.24, 0.1, white, { a: TAIL });
      for (const [x, z, ph] of [[-0.19, 0.55, 0], [0.19, 0.55, Math.PI], [-0.19, -0.55, Math.PI], [0.19, -0.55, 0]]) {
        m.box(x, 0.5, z, 0.13, 1.0, 0.14, dark, { a: LEG, piv: [1.0, z, ph], top: 1.3 });
      }
      const piv = [1.45, 0.62, 0];
      m.box(0, 1.8, 0.84, 0.3, 0.76, 0.36, tan, { a: HEAD, piv });
      m.box(0, 2.22, 1.1, 0.31, 0.3, 0.56, tan, { a: HEAD, piv, front: 0.66 });
      m.box(0, 2.17, 1.4, 0.15, 0.13, 0.08, [0.14, 0.11, 0.1], { a: HEAD, piv });
      for (const s of [-1, 1]) {
        m.box(s * 0.2, 2.44, 0.93, 0.07, 0.2, 0.13, dark, { a: HEAD, piv });
        m.box(s * 0.13, 2.62, 0.98, 0.06, 0.52, 0.06, bone, { a: ANTLER, piv });
        m.box(s * 0.25, 2.8, 1.02, 0.22, 0.06, 0.06, bone, { a: ANTLER, piv });
        m.box(s * 0.33, 2.94, 1.08, 0.06, 0.28, 0.06, bone, { a: ANTLER, piv });
      }
      return m;
    };
    // wolves and foxes share a body plan
    const canid = (coat, back, pale, legs, tailTip) => {
      const m = new Mesh();
      m.box(0, 0.8, 0, 0.42, 0.46, 1.2, coat, { a: B, c2: back });
      m.box(0, 0.88, 0.48, 0.47, 0.54, 0.42, coat, { a: B, c2: back });
      for (const [x, z, ph] of [[-0.15, 0.42, 0], [0.15, 0.42, Math.PI], [-0.15, -0.44, Math.PI], [0.15, -0.44, 0]]) {
        m.box(x, 0.31, z, 0.12, 0.62, 0.13, legs, { a: LEG, piv: [0.62, z, ph], top: 1.25 });
      }
      const piv = [0.95, 0.58, 0];
      m.box(0, 1.04, 0.74, 0.3, 0.36, 0.34, coat, { a: HEAD, piv });
      m.box(0, 1.16, 0.98, 0.35, 0.3, 0.36, coat, { a: HEAD, piv, c2: back });
      m.box(0, 1.09, 1.25, 0.17, 0.15, 0.26, pale, { a: HEAD, piv });
      m.box(0, 1.12, 1.39, 0.09, 0.08, 0.04, [0.08, 0.07, 0.07], { a: HEAD, piv });
      for (const s of [-1, 1]) m.box(s * 0.12, 1.38, 0.9, 0.09, 0.17, 0.06, back, { a: HEAD, piv, top: 0.4 });
      m.box(0, 0.74, -0.84, 0.17, 0.17, 0.56, coat, { a: TAIL });
      m.box(0, 0.7, -1.16, 0.15, 0.15, 0.16, tailTip, { a: TAIL });
      return m;
    };
    const rabbit = () => {
      const m = new Mesh(), fur = [0.58, 0.49, 0.39], dark = [0.46, 0.38, 0.30];
      m.box(0, 0.2, 0, 0.25, 0.27, 0.42, fur, { a: B, c2: dark });
      m.box(0, 0.34, 0.25, 0.2, 0.2, 0.2, fur, { a: B });
      for (const s of [-1, 1]) m.box(s * 0.06, 0.54, 0.2, 0.05, 0.25, 0.07, dark, { a: B });
      m.box(0, 0.25, -0.23, 0.11, 0.11, 0.07, [0.96, 0.95, 0.92], { a: B });
      return m;
    };
    const fish = () => {
      const m = new Mesh(), top = [0.13, 0.20, 0.18], belly = [0.42, 0.47, 0.42];
      m.box(0, 0, 0.08, 0.15, 0.24, 0.62, belly, { a: FISH, c2: top, front: 0.45 });
      m.box(0, 0, -0.38, 0.04, 0.28, 0.24, top, { a: FISH, front: 0.4 });
      return m;
    };
    const bird = () => {
      const m = new Mesh(), ink = [0.13, 0.12, 0.14];
      m.box(0, 0, 0, 0.11, 0.1, 0.38, ink, { a: B, front: 0.5 });
      m.box(-0.3, 0.02, 0, 0.56, 0.025, 0.22, ink, { a: WING });
      m.box(0.3, 0.02, 0, 0.56, 0.025, 0.22, ink, { a: WING });
      return m;
    };
    const bear = () => {
      const m = new Mesh(), fur = [0.36, 0.25, 0.17], back = [0.28, 0.19, 0.13], pale = [0.55, 0.42, 0.30];
      m.box(0, 0.98, -0.05, 0.92, 0.82, 1.55, fur, { a: B, c2: back });
      m.box(0, 1.12, 0.55, 0.82, 0.72, 0.6, fur, { a: B, c2: back });
      for (const [x, z, ph] of [[-0.3, 0.52, 0], [0.3, 0.52, Math.PI], [-0.3, -0.58, Math.PI], [0.3, -0.58, 0]]) {
        m.box(x, 0.36, z, 0.27, 0.72, 0.3, back, { a: LEG, piv: [0.72, z, ph], top: 1.15 });
      }
      const piv = [1.1, 0.75, 0];
      m.box(0, 1.2, 1.05, 0.56, 0.5, 0.5, fur, { a: HEAD, piv, c2: back });
      m.box(0, 1.1, 1.38, 0.26, 0.22, 0.26, pale, { a: HEAD, piv });
      m.box(0, 1.14, 1.52, 0.11, 0.09, 0.04, [0.07, 0.06, 0.06], { a: HEAD, piv });
      for (const s of [-1, 1]) m.box(s * 0.22, 1.5, 0.95, 0.13, 0.13, 0.08, back, { a: HEAD, piv });
      return m;
    };
    M.animals = {
      bear: bear(),
      deer: deer(),
      wolf: canid([0.47, 0.48, 0.51], [0.30, 0.31, 0.35], [0.78, 0.77, 0.74], [0.56, 0.56, 0.57], [0.25, 0.25, 0.28]),
      fox: canid([0.82, 0.43, 0.15], [0.70, 0.33, 0.10], [0.95, 0.93, 0.88], [0.17, 0.13, 0.12], [0.96, 0.95, 0.92]),
      rabbit: rabbit(), fish: fish(), bird: bird(),
    };
    return M;
  };
})();
