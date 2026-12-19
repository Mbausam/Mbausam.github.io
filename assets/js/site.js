/* site.js: the little this page needs to do.
 *   1. run Lightwake behind the first screen, and hand it the pointer
 *   2. give each film a play button, and keep two from playing at once
 *   3. put together the email address and phone number, and show the time in Nairobi
 * Everything still reads without it: the first screen keeps its still picture, the films keep the browser's
 * own controls, and the address is spelled out in a <noscript>.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);

  /* ---------- 1. the first screen ---------- */
  (function () {
    const hero = $('hero'), stage = $('stage'), state = $('stage-state'), note = $('stage-note'), toggle = $('stage-toggle');
    if (!hero || !stage || !state || !note || !toggle) return;

    let webgl2 = false;
    try { webgl2 = !!document.createElement('canvas').getContext('webgl2'); } catch (e) { /* stays false */ }
    if (!webgl2) {
      note.textContent = 'A frame. The live piece needs WebGL2, which this browser did not offer.';
      return;
    }

    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    let frame = null;            // the piece itself, in its own page
    let ready = false;           // it has drawn a frame
    let wanted = !calm.matches;  // the visitor wants it running
    let inView = true;

    const post = (m) => { if (frame && frame.contentWindow) frame.contentWindow.postMessage(m, '*'); };

    function label() {
      const running = ready && wanted;
      state.textContent = running ? 'Live' : ready ? 'Paused' : 'Still';
      state.className = 'tag ' + (running ? 'tag--true' : 'tag--open');
      note.textContent = running ? 'Running in your browser. This is not a video.'
        : ready ? 'Press Play to carry on.'
        : wanted ? 'A frame, while the live piece starts.'
        : 'A frame. Your device asks for less motion, so the piece waits for you to press Play.';
      toggle.textContent = wanted ? 'Pause' : 'Play';
      toggle.hidden = false;
    }
    // it only runs while it is wanted, on screen, and in a tab somebody is looking at
    function sync() {
      post({ kit: wanted && inView && !document.hidden ? 'play' : 'pause' });
      label();
    }
    function mount() {
      if (frame) return;
      frame = document.createElement('iframe');
      frame.title = 'Lightwake, running';
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.src = stage.dataset.piece;
      stage.insertBefore(frame, stage.firstChild);
    }

    addEventListener('message', (e) => {
      if (!frame || e.source !== frame.contentWindow || !e.data || e.data.kit !== 'ready') return;
      ready = true;
      stage.classList.add('is-live');     // the still picture fades and the piece is underneath
      sync();
    });

    toggle.addEventListener('click', () => {
      wanted = !wanted;
      if (wanted) mount();
      sync();
    });

    // The piece cannot be given the pointer directly: it would swallow touches and the page could not be scrolled.
    // So the page keeps the pointer and tells the piece where it is, as fractions of the stage.
    function tell(x, y, down) {
      if (!ready || !wanted) return;
      const r = stage.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const fx = (x - r.left) / r.width, fy = (y - r.top) / r.height;
      if (fx < -0.03 || fx > 1.03 || fy < -0.03 || fy > 1.03) return;
      post({ kit: 'pointer', x: fx, y: fy, down: !!down });
    }
    hero.addEventListener('pointermove', (e) => tell(e.clientX, e.clientY, false), { passive: true });
    hero.addEventListener('pointerdown', (e) => {
      if (e.target.closest && e.target.closest('a, button, .placard, .hero__caption')) return;
      tell(e.clientX, e.clientY, true);
    }, { passive: true });
    hero.addEventListener('touchmove', (e) => {
      const t = e.touches && e.touches[0];
      if (t) tell(t.clientX, t.clientY, false);
    }, { passive: true });

    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        inView = entries[entries.length - 1].isIntersecting;
        if (frame) sync();
      }, { threshold: 0.04 }).observe(stage);
    }
    document.addEventListener('visibilitychange', () => { if (frame) sync(); });

    label();
    if (wanted) {
      // after the page itself has loaded, so the piece never competes with the words for the network
      const start = () => (window.requestIdleCallback ? requestIdleCallback(mount, { timeout: 1500 }) : setTimeout(mount, 250));
      if (document.readyState === 'complete') start(); else addEventListener('load', start, { once: true });
    }
  })();

  /* ---------- 2. the films ---------- */
  (function () {
    const films = Array.prototype.slice.call(document.querySelectorAll('.player video'));
    films.forEach((film) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'player__play';
      button.setAttribute('aria-label', film.dataset.label || 'Play');
      const word = document.createElement('span');
      word.textContent = 'Play';
      button.appendChild(word);
      film.controls = false;
      film.parentElement.appendChild(button);

      button.addEventListener('click', () => {
        button.hidden = true;
        film.controls = true;
        const started = film.play();
        if (started && started.catch) started.catch(() => { button.hidden = false; film.controls = false; });
        film.focus({ preventScroll: true });
      });
      film.addEventListener('play', () => {
        films.forEach((other) => { if (other !== film && !other.paused) other.pause(); });
      });
      film.addEventListener('ended', () => {     // back to its poster, ready to be played again
        film.controls = false;
        film.load();
        button.hidden = false;
      });
    });
  })();

  /* ---------- 3. reaching me ---------- */
  (function () {
    const mail = $('mail'), copy = $('mail-copy'), phone = $('phone');
    if (mail && mail.dataset.u) {
      // kept in two halves in the page so that address harvesters reading the HTML do not find it
      const address = mail.dataset.u + '@' + mail.dataset.d;
      mail.href = 'mailto:' + address;
      mail.textContent = address;
      if (copy && navigator.clipboard && navigator.clipboard.writeText) {
        let timer = 0;
        copy.hidden = false;
        copy.setAttribute('aria-live', 'polite');
        copy.addEventListener('click', () => {
          navigator.clipboard.writeText(address).then(
            () => { copy.textContent = 'Copied'; },
            () => { copy.textContent = "Couldn't copy. Select the address instead."; }
          ).then(() => {
            clearTimeout(timer);
            timer = setTimeout(() => { copy.textContent = 'Copy address'; }, 2600);
          });
        });
      }
    }
    if (phone && phone.dataset.n) {
      const n = phone.dataset.n, country = phone.dataset.c;
      phone.href = 'tel:+' + country + n;
      phone.textContent = '+' + country + ' ' + n.slice(0, 3) + ' ' + n.slice(3, 6) + ' ' + n.slice(6);
    }

    const clock = $('clock'), time = $('clock-time');
    if (clock && time && window.Intl && Intl.DateTimeFormat) {
      try {
        const nairobi = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Nairobi' });
        const tick = () => {
          const now = new Date();
          time.textContent = nairobi.format(now);
          time.dateTime = now.toISOString();
        };
        tick();
        clock.hidden = false;
        setInterval(tick, 20000);
      } catch (e) { /* no time zone data: the sentence reads fine without the clock */ }
    }
  })();
})();
