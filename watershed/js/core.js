/* core.js — names, numbers and noise shared by everything in Watershed.
 *
 * Classic scripts (no modules) so the page opens straight from disk. Everything hangs off one
 * global, WS. The first three files (core, world, sim) touch no browser API, so the whole
 * living part of the valley can also be run and measured in Node.
 */
(function (root) {
  'use strict';
  const WS = root.WS = root.WS || {};

  WS.TAU = Math.PI * 2;
  WS.clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  WS.lerp = (a, b, t) => a + (b - a) * t;
  WS.smooth = (a, b, x) => {
    let t = (x - a) / (b - a);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return t * t * (3 - 2 * t);
  };
  // shortest way round from one heading to another
  WS.wrap = (a) => {
    a = (a + Math.PI) % WS.TAU;
    if (a < 0) a += WS.TAU;
    return a - Math.PI;
  };

  /* seeded randomness: the same seed always grows the same valley */
  WS.rng = function (seed) {
    let a = seed >>> 0;
    const f = function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    f.range = (lo, hi) => lo + (hi - lo) * f();
    f.int = (n) => Math.floor(f() * n);
    f.pick = (arr) => arr[Math.floor(f() * arr.length)];
    f.sign = () => (f() < 0.5 ? -1 : 1);
    return f;
  };

  /* smooth noise for the shape of the land */
  function hash2(ix, iz, seed) {
    let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  WS.hash2 = hash2;
  WS.vnoise = function (x, z, seed) {
    const ix = Math.floor(x), iz = Math.floor(z);
    let fx = x - ix, fz = z - iz;
    fx = fx * fx * (3 - 2 * fx);
    fz = fz * fz * (3 - 2 * fz);
    const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed);
    const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
    return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
  };
  WS.fbm = function (x, z, octaves, seed) {
    let sum = 0, amp = 0.5, norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * WS.vnoise(x, z, seed + o * 17);
      norm += amp;
      x *= 2.03; z *= 2.03; amp *= 0.5;
    }
    return sum / norm;
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
