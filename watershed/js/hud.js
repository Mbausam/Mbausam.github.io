/* hud.js — the words beside the valley: the date, a census with thirty days of history,
 * what the river is doing, field notes as things happen, and the two levers.
 *
 * Each row of the census is one small chart on its own fixed scale (never two scales on one
 * plot). The lines are drawn in the ink of the text, so nothing depends on telling colours apart;
 * running the pointer over them reads every row at that same moment in the past.
 */
(function () {
  'use strict';
  const WS = window.WS;
  const { clamp } = WS;
  const $ = (id) => document.getElementById(id);
  const SVG = 'http://www.w3.org/2000/svg';

  // key in the history, label, top of its scale, how to print it
  const ROWS = [
    { k: 'deer', name: 'Deer', max: 150 }, { k: 'wolves', name: 'Wolves', max: 10 },
    { k: 'rabbits', name: 'Rabbits', max: 150 }, { k: 'foxes', name: 'Foxes', max: 10 }, { k: 'fish', name: 'Fish', max: 100 },
    { k: 'grass', name: 'Grass', max: 1, pct: true, gap: true }, { k: 'willow', name: 'Willows', max: 1, pct: true },
  ];
  const SPAN = 360;                 // most samples shown: thirty days, twelve a day
  let span = SPAN;                  // fewer while the valley is young, so the lines are not a stub in the corner
  const BW = 140, BH = 26;          // drawing box of one small chart

  WS.makeHud = function (state) {
    const sim = state.sim, hist = sim.hist, DAY = WS.DAY;
    const plate = $('plate'), census = $('census'), speed = $('speed'), hint = $('hint'), tools = $('tools');
    const hud = {};

    /* ---------- the census ---------- */
    const rows = ROWS.map((r) => {
      const el = document.createElement('div');
      el.className = 'row' + (r.gap ? ' gap' : '');
      el.innerHTML = `<span class="name">${r.name}</span><span class="val"></span>` +
        `<svg viewBox="0 0 ${BW} ${BH}" preserveAspectRatio="none" role="img" aria-label="${r.name} over the last thirty days">` +
        `<path class="wash"/><path class="line"/><line class="hair" y1="0" y2="${BH}"/><circle class="dot" r="4"/></svg>`;
      $('rows').appendChild(el);
      return Object.assign({ el, val: el.querySelector('.val'), line: el.querySelector('.line'), wash: el.querySelector('.wash'),
        hair: el.querySelector('.hair'), dot: el.querySelector('.dot'), svg: el.querySelector('svg') }, r);
    });
    const show = (r, v) => (r.pct ? Math.round(v * 100) + '%' : String(Math.round(v)));
    const xOf = (i, n) => BW - 5 - (n - 1 - i) * (BW - 5) / (span - 1);
    const yOf = (r, v) => BH - 3 - clamp(v / r.max, 0, 1) * (BH - 6);
    let drawnAt = -1, probe = -1;
    function drawCharts() {
      span = clamp(hist.n, 72, SPAN);
      const n = Math.min(hist.n, SPAN), from = hist.n - n;
      for (const r of rows) {
        const a = hist[r.k];
        let d = '';
        for (let i = 0; i < n; i++) d += (i ? 'L' : 'M') + xOf(i, n).toFixed(1) + ' ' + yOf(r, a[from + i]).toFixed(1);
        r.line.setAttribute('d', d);
        r.wash.setAttribute('d', n > 1 ? d + `L${xOf(n - 1, n).toFixed(1)} ${BH}L${xOf(0, n).toFixed(1)} ${BH}Z` : '');
        const at = probe >= 0 ? clamp(probe, 0, n - 1) : n - 1;
        r.dot.setAttribute('cx', xOf(at, n).toFixed(1)); r.dot.setAttribute('cy', yOf(r, a[from + at]).toFixed(1));
        r.hair.setAttribute('x1', xOf(at, n).toFixed(1)); r.hair.setAttribute('x2', xOf(at, n).toFixed(1));
        r.val.textContent = show(r, probe >= 0 ? a[from + at] : now(r.k));
      }
      if (probe >= 0) {
        const back = (n - 1 - clamp(probe, 0, n - 1)) / 12;
        $('when').textContent = back < 0.2 ? 'now' : back < 1.5 ? 'a day ago' : Math.round(back) + ' days ago';
      }
    }
    const now = (k) => (k === 'grass' ? sim.grassMean : k === 'willow' ? sim.cover : sim[k].length);
    // run the pointer along any row to read all of them at that moment
    function probeAt(e) {
      const box = rows[0].svg.getBoundingClientRect(), n = Math.min(hist.n, SPAN);
      const x = (e.clientX - box.left) / box.width * BW;
      probe = Math.round(n - 1 - (BW - 5 - x) * (span - 1) / (BW - 5));
      if (probe < 0 || x > BW + 6) { endProbe(); return; }
      census.classList.add('probing');
      drawCharts();
    }
    function endProbe() { probe = -1; census.classList.remove('probing'); drawCharts(); }
    $('rows').addEventListener('pointermove', probeAt);
    $('rows').addEventListener('pointerleave', endProbe);

    /* ---------- the levers ---------- */
    const wolvesBtn = $('wolves'), droughtBtn = $('drought');
    let tip = '', tipAt = 0;
    wolvesBtn.addEventListener('click', () => {
      sim.setWolves(!sim.wolvesAllowed); hud.sync();
      // at normal speed the river takes a long while to answer: say so, once the news itself has been read
      if (state.speed < 16) { tip = 'The river will answer over the next twelve days or so: twenty minutes at this speed, about one at 16×.'; tipAt = state.time + 8.5; }
    });
    droughtBtn.addEventListener('click', () => { sim.drought(6); hud.sync(); });
    speed.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const s = parseFloat(b.dataset.speed);
      if (s === 0) WS.togglePause(); else WS.setSpeed(s);
    });
    $('letgo').addEventListener('click', () => { if (WS.tour.on) WS.toggleTour(); else WS.goHome(); });
    const tourBtn = $('tour'), soundBtn = $('sound');
    tourBtn.addEventListener('click', () => WS.toggleTour());
    soundBtn.addEventListener('click', () => { if (WS.audio) WS.audio.toggle(); hud.sync(); });
    hud.sync = function () {
      wolvesBtn.textContent = sim.wolvesAllowed ? 'Send the wolves away' : 'Bring the wolves back';
      const dry = (sim.droughtUntil - sim.t) / DAY;
      droughtBtn.disabled = dry > 0;
      droughtBtn.textContent = dry > 0 ? `No rain for ${Math.max(1, Math.ceil(dry))} more day${dry > 1 ? 's' : ''}` : 'Stop the rain for six days';
      tourBtn.textContent = WS.tour.on ? 'Stop the tour' : 'Show me around';
      tourBtn.setAttribute('aria-pressed', String(WS.tour.on));
      const loud = !!(WS.audio && WS.audio.on);
      soundBtn.textContent = loud ? 'Sound off' : 'Sound on';
      soundBtn.setAttribute('aria-pressed', String(loud));
      for (const b of speed.querySelectorAll('button')) {
        const s = parseFloat(b.dataset.speed);
        b.setAttribute('aria-pressed', String(s === 0 ? state.paused : !state.paused && s === state.speed));
      }
    };

    /* ---------- the clock and the river ---------- */
    function clockText() {
      const f = sim.dayf, day = Math.floor(sim.t / DAY + 0.05) + 1, DL = WS.DAYLIGHT;
      const part = f < 0.05 ? 'sunrise' : f < 0.27 ? 'morning' : f < 0.47 ? 'midday' : f < DL - 0.1 ? 'afternoon' : f < DL + 0.02 ? 'sunset'
        : f < 0.965 ? 'night' : 'first light';
      return `Day ${day}, ${part}`;
    }
    function riverText() {
      const w = sim.width, m = sim.mud, n = hist.n, was = n > 14 ? hist.width[n - 13] : w;
      if (w < 1.13 && m < 0.32) return 'The river runs narrow and clear.';
      if (w > 1.55) return 'The river lies wide, shallow and brown.';
      if (w > was + 0.006) return w < 1.3 ? 'The banks are giving way and the river is spreading.' : 'The river is spreading wide and turning muddy.';
      if (w < was - 0.004) return w < 1.3 ? 'The river is drawing back between its banks.' : 'The river is slowly pulling itself together.';
      return w < 1.3 ? 'The river is a little wide, a little cloudy.' : 'The river is wide and muddy.';
    }

    /* ---------- field notes: what just happened, one thing at a time ---------- */
    const noteEl = $('note'), premise = $('premise');
    let noteUntil = 0, noteGap = 0, seen = sim.events.length ? sim.events[sim.events.length - 1] : null, premiseGone = false;
    let bare = sim.cover < 0.5, wide = sim.width > 1.3;
    function say(text, time) {
      if (!premiseGone) { premiseGone = true; premise.classList.add('gone'); }
      noteEl.textContent = text; noteEl.classList.add('on');
      noteUntil = time + 7.5; noteGap = time + 10;
    }
    const WEIGHT = { wolvesLeave: 9, wolvesArrive: 9, drought: 8, bearComes: 7, bearLeaves: 7, litter: 6, kill: 5, disperse: 4, wolfDied: 4, deerArrive: 4, kits: 2 };
    function words(e) {
      switch (e.kind) {
        case 'kill': return `The pack has taken ${e.young ? 'a fawn' : e.old ? 'an old deer' : 'a deer'}.`;
        case 'litter': return 'There are new pups at the wolf den.';
        case 'disperse': return 'A young wolf has left to find ground of its own.';
        case 'wolfDied': return e.starved ? 'A wolf has starved.' : 'An old wolf has died.';
        case 'wolvesLeave': return 'The wolves are leaving the valley.';
        case 'wolvesArrive': return 'Wolves are coming into the valley.';
        case 'deerArrive': return 'A few deer have wandered in from outside.';
        case 'drought': return 'The rain has stopped.';
        case 'bearComes': return 'A bear has come down to the river to fish.';
        case 'bearLeaves': return 'The bear is leaving. There is too little left to fish for.';
        case 'kits': return 'A fox has raised a kit.';
        case 'foxCatch': return 'A fox has caught a rabbit.';
        default: return '';
      }
    }
    function notes(time) {
      if (noteUntil && time > noteUntil) { noteEl.classList.remove('on'); noteUntil = 0; }
      if (tip && time > tipAt) { if (state.speed < 16) say(tip, time); tip = ''; return; }
      // slow changes that nobody announces
      let slow = '';
      if (!bare && sim.cover < 0.45) { bare = true; slow = 'The deer are browsing the willows down. The banks are going bare.'; }
      else if (bare && sim.cover > 0.62) { bare = false; slow = 'Willows are coming back along the banks.'; }
      if (!wide && sim.width > 1.33) { wide = true; slow = slow || 'With nothing rooting its banks, the river is spreading.'; }
      else if (wide && sim.width < 1.18) { wide = false; slow = slow || 'The river is running narrow again.'; }
      const ev = sim.events;
      let i = ev.length - 1;
      while (i >= 0 && ev[i] !== seen) i--;
      let pick = null;
      for (let k = i + 1; k < ev.length; k++) if (WEIGHT[ev[k].kind] && (!pick || WEIGHT[ev[k].kind] >= WEIGHT[pick.kind])) pick = ev[k];
      if (slow) { say(slow, time); seen = ev[ev.length - 1] || seen; return; }
      if (!pick) return;
      // the opening explanation gets its half minute; only news the visitor caused may cut it short
      if (!premiseGone && WEIGHT[pick.kind] < 8) { seen = ev[ev.length - 1]; return; }
      if (time < noteGap && WEIGHT[pick.kind] < 8) { if (ev.length > 40) seen = ev[ev.length - 1]; return; }
      seen = ev[ev.length - 1];
      say(words(pick), time);
    }

    /* ---------- the animal being followed ---------- */
    const followEl = $('following'), followText = followEl.querySelector('span');
    const DOING = {
      deer: { graze: 'grazing', walk: 'walking', drink: 'drinking', rest: 'lying down', flee: 'running from the wolves', idle: 'standing still', follow: 'keeping close to its mother' },
      wolf: { rest: 'resting', trot: 'travelling with the pack', stalk: 'stalking a deer', chase: 'chasing a deer', eat: 'eating', leave: 'leaving the valley' },
      fox: { rest: 'at its den', prowl: 'prowling', stalk: 'stalking a rabbit', pounce: 'pouncing', eat: 'eating', return: 'heading home' },
      rabbit: { graze: 'nibbling grass', hop: 'on the move', flee: 'bolting for its burrow', hide: 'underground' },
      bear: { come: 'heading for the river', fish: 'watching the water for fish', eat: 'eating a fish', home: 'going back to its cave', sleep: 'asleep', leave: 'leaving the valley' },
    };
    function describe(a) {
      const P = WS.P, days = Math.max(1, Math.round(a.age / DAY));
      let who, fed = '';
      if (a.kind === 'deer') {
        who = a.age < P.deerAdult ? 'a fawn' : a.female ? 'a doe' : 'a stag';
        fed = a.e > 0.7 ? 'well fed' : a.e > 0.35 ? 'hungry' : 'starving';
        if (a.st === 'walk' && a.goal === 'drink') return `Following ${who}, ${days} days old and ${fed}, on the way to drink.`;
      } else if (a.kind === 'wolf') { who = a.pup ? 'a wolf pup' : 'a wolf'; fed = a.h < 0.4 ? 'well fed' : a.h < 1 ? 'hungry' : 'starving'; }
      else if (a.kind === 'bear') return `Following the bear, ${(DOING.bear[a.st] || 'about')}. It has caught ${a.caught} fish.`;
      else if (a.kind === 'fox') { who = 'a fox'; fed = a.h < 0.4 ? 'well fed' : a.h < 1.1 ? 'hungry' : 'starving'; }
      else { who = 'a rabbit'; fed = a.e > 0.5 ? 'well fed' : 'hungry'; }
      const doing = (DOING[a.kind] || {})[a.st] || 'about';
      return `Following ${who}, ${days} day${days > 1 ? 's' : ''} old and ${fed}, ${doing}.`;
    }
    hud.followed = function (a) {
      followEl.hidden = !a;
      if (a) { followText.textContent = describe(a); if (!premiseGone) { premiseGone = true; premise.classList.add('gone'); } }
    };

    /* ---------- ink: dark words on a light sky, light words on a dark one ---------- */
    const lum = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
    const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    function ink(env) {
      const top = lum(mixc(env.bot, env.top, 0.85)) * 0.9, bot = lum(mixc(env.bot, env.top, 0.2)) * 0.9;
      const T = 0.47;                              // below this the sky is dark enough that pale ink reads better than dark
      plate.classList.toggle('night', top < T); speed.classList.toggle('night', top < T); tools.classList.toggle('night', top < T); $('rec').classList.toggle('night', top < T);
      census.classList.toggle('night', bot < T); hint.classList.toggle('night', bot < T);
      const by = $('by'); if (by) by.classList.toggle('night', bot < T);     // the credit sits on the same sky as the hint
    }

    /* ---------- kept up to date a few times a second ---------- */
    let tick = 0, hintGone = false, started = -1;
    hud.update = function (real) {
      const time = state.time;
      if (started < 0) started = time;
      if (!premiseGone && time - started > 34) { premiseGone = true; premise.classList.add('gone'); }
      if (!hintGone && time - started > 40) { hintGone = true; hint.classList.add('gone'); }
      tick += real;
      if (tick < 0.25) return;
      tick = 0;
      if (state.env) ink(state.env);
      $('clock').textContent = clockText();
      $('river').textContent = riverText();
      if (hist.n !== drawnAt || probe < 0) { drawnAt = hist.n; drawCharts(); }
      notes(time);
      if (state.follow) followText.textContent = describe(state.follow);
      if (sim.droughtUntil > 0) hud.sync();
    };
    hud.followed = ((inner) => function (a) { hud.touched(); inner(a); })(hud.followed);
    hud.touched = function () { if (!hintGone) { hintGone = true; hint.classList.add('gone'); } };
    hud.key = function (k) { if (k === 'd' && sim.t >= sim.droughtUntil) { sim.drought(6); hud.sync(); } };

    hud.sync();
    drawCharts();
    return hud;
  };
})();
