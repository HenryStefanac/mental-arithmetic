// ==UserScript==
// @name         Mental Arithmetic: Zetamac logger
// @namespace    https://henrystefanac.github.io/mental-arithmetic/
// @version      1.0.0
// @description  Records your Zetamac games (every problem, its time, and any wrong entries) and hands them to your Mental Arithmetic trainer. It only watches; it never changes the game.
// @match        https://arithmetic.zetamac.com/game*
// @match        https://henrystefanac.github.io/mental-arithmetic/*
// @include      http://localhost:*/*
// @include      http://127.0.0.1:*/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @run-at       document-end
// @noframes
// @downloadURL  https://henrystefanac.github.io/mental-arithmetic/userscript/zetamac-logger.user.js
// @updateURL    https://henrystefanac.github.io/mental-arithmetic/userscript/zetamac-logger.user.js
// ==/UserScript==

(function () {
  'use strict';
  const VERSION = '1.0.0';
  const KEY = 'pendingGames';

  const getPending = () => { const v = GM_getValue(KEY, []); return Array.isArray(v) ? v : []; };
  const setPending = list => GM_setValue(KEY, list);

  if (location.hostname === 'arithmetic.zetamac.com') recordZetamac();
  else bridgeToTrainer();

  // -------------------------------------------------------------------------
  // On the trainer: deliver recorded games; remove them once acknowledged.
  function bridgeToTrainer() {
    const send = () => {
      window.postMessage({ source: 'ma-userscript', type: 'games', version: VERSION, games: getPending() }, location.origin);
    };
    window.addEventListener('message', e => {
      if (e.origin !== location.origin || !e.data || e.data.source !== 'ma-app') return;
      if (e.data.type === 'request') send();
      if (e.data.type === 'ack' && Array.isArray(e.data.ids)) {
        const done = new Set(e.data.ids);
        setPending(getPending().filter(g => !done.has(g.id)));
      }
    });
    // A game finished in another tab while this one is open.
    GM_addValueChangeListener(KEY, (name, oldV, newV, remote) => { if (remote) send(); });
    window.postMessage({ source: 'ma-userscript', type: 'hello', version: VERSION }, location.origin);
  }

  // -------------------------------------------------------------------------
  // On Zetamac: watch the game.
  function recordZetamac() {
    const answerEl = document.querySelector('#game .answer');
    const problemEl = document.querySelector('#game .problem');
    if (!answerEl || !problemEl) return;

    // The game's settings are in the inline call init({...}).
    let opts = {};
    for (const s of document.querySelectorAll('script')) {
      const m = /init\((\{[\s\S]*?\})\)/.exec(s.textContent || '');
      if (m) { try { opts = JSON.parse(m[1]); } catch (e) { /* keep defaults */ } break; }
    }
    const n = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
    const settings = {
      // Each operation is on when its flag is set; with no settings found, assume all four.
      ops: Object.keys(opts).length
        ? ['+', '-', '*', '/'].filter((o, i) => !!opts[['add', 'sub', 'mul', 'div'][i]])
        : ['+', '-', '*', '/'],
      add: [n(opts.add_left_min, 2), n(opts.add_left_max, 100), n(opts.add_right_min, 2), n(opts.add_right_max, 100)],
      mul: [n(opts.mul_left_min, 2), n(opts.mul_left_max, 12), n(opts.mul_right_min, 2), n(opts.mul_right_max, 100)],
      mode: 'timed',
      duration: n(opts.duration, 120),
      focus: { kind: 'off', max: 5 },
    };

    const game = {
      id: 'z' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      v: 1, source: 'zetamac', mode: 'timed', start: Date.now(), settings, p: [],
    };

    // Problem text looks like "12 + 34", "46 – 12", "7 × 8", "56 ÷ 7".
    const parse = text => {
      const m = /^\s*(\d+)\s*([+–\-×÷])\s*(\d+)\s*$/.exec(text || '');
      if (!m) return null;
      const o = { '+': '+', '–': '-', '-': '-', '×': '*', '÷': '/' }[m[2]];
      const a = Number(m[1]), b = Number(m[3]);
      const ans = o === '+' ? a + b : o === '-' ? a - b : o === '*' ? a * b : a / b;
      return { o, a, b, ans: String(ans) };
    };

    // Same wrong-entry rule as the trainer: any deletion records what was in
    // the box; holding backspace counts once.
    const newTracker = () => ({ last: '', deleting: false, wrongs: [] });
    const track = (t, value) => {
      const prev = t.last;
      if (value.startsWith(prev)) { if (value.length > prev.length) t.deleting = false; }
      else if (!t.deleting) { if (prev.trim() !== '') t.wrongs.push(prev.trim()); t.deleting = true; }
      t.last = value;
    };

    let cur = parse(problemEl.textContent);
    let tr = newTracker();
    let qStart = performance.now();
    let ended = false, touched = false;

    // A new problem replaces the text after each correct answer.
    new MutationObserver(() => {
      const p = parse(problemEl.textContent);
      if (p) { cur = p; tr = newTracker(); }
    }).observe(problemEl, { childList: true, characterData: true, subtree: true });

    // Capture phase on the document runs before the game's own handler, so we
    // see the value and the problem it was typed for.
    document.addEventListener('input', e => {
      if (e.target !== answerEl || ended || !cur) return;
      touched = true;
      const v = answerEl.value;
      track(tr, v);
      if (v.trim() === cur.ans) {
        const now = performance.now();
        game.p.push({ o: cur.o, a: cur.a, b: cur.b, t: Math.round(now - qStart), s: 1, w: tr.wrongs });
        qStart = now;
        cur = null; // the observer fills in the next one
      }
    }, true);

    // The game disables the box when time is up.
    const poll = setInterval(() => {
      if (!answerEl.disabled || ended) return;
      ended = true;
      clearInterval(poll);
      if (cur) {
        if (!tr.deleting && tr.last.trim() !== '') tr.wrongs.push(tr.last.trim());
        game.p.push({ o: cur.o, a: cur.a, b: cur.b, t: Math.round(performance.now() - qStart), s: 0, w: tr.wrongs });
      }
      game.end = Date.now();
      game.score = game.p.filter(q => q.s).length;
      if (!touched) return; // never played (tab left open): don't record
      const list = getPending();
      list.push(game);
      setPending(list.slice(-500));
    }, 100);
  }
})();
