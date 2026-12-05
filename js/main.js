import {
  OPS, OP_SYMBOL, OP_NAME, ZETAMAC, defaultSettings, isZetamacDefault, nextProblem, answerOf,
  problemText, newTracker, track, finishTracker, maxForDigits, fromPair,
} from './gen.js';
import {
  flatten, weigher, buildModel, rater, focusFilter, focusShare, summaries, streaks,
  gameSummary, population, dateKey,
} from './stats.js';
import * as store from './store.js';
import { calendar, problemGrid, summaryGrid, lineChart, legend, esc } from './charts.js';

const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];

// ---------------------------------------------------------------------------
// Preferences
function defaultPrefs() {
  return {
    v: 1, updatedAt: 0,
    settings: defaultSettings(),
    view: { op: '*', metric: 'speed', mistakes: 'rate', grid: 'exact', source: 'all', estimates: true, scoreCfg: '', scoreSrc: 'all', speedOp: 'all' },
    weighting: { windowOn: false, days: 30, ewa: false, half: 7 },
  };
}
function mergePrefs(base, p) {
  if (!p || typeof p !== 'object') return base;
  const m = mergeRaw(base, p);
  const s = m.settings;
  const okRange = a => Array.isArray(a) && a.length === 4 && a.every(n => Number.isInteger(n) && n >= 0 && n <= 9999999999);
  if (!okRange(s.add)) s.add = [...ZETAMAC.add];
  if (!okRange(s.mul)) s.mul = [...ZETAMAC.mul];
  if (!Array.isArray(s.ops)) s.ops = [...ZETAMAC.ops];
  s.ops = OPS.filter(o => s.ops.includes(o));
  if (s.mode !== 'count') s.mode = 'timed';
  if (!(s.duration >= 5 && s.duration <= 3600)) s.duration = 120;
  if (!(s.count >= 1 && s.count <= 999)) s.count = 20;
  if (!['off', 'speed', 'mistakes', 'any'].includes(s.focus.kind)) s.focus.kind = 'off';
  if (![1, 2, 3, 4, 5].includes(Number(s.focus.max))) s.focus.max = 2;
  return m;
}
function mergeRaw(base, p) {
  return {
    ...base, ...p,
    settings: { ...base.settings, ...(p.settings || {}), focus: { ...base.settings.focus, ...((p.settings || {}).focus || {}) } },
    view: { ...base.view, ...(p.view || {}) },
    weighting: { ...base.weighting, ...(p.weighting || {}) },
  };
}
let prefs = mergePrefs(defaultPrefs(), store.loadPrefs());
function savePrefs() {
  prefs.updatedAt = Date.now();
  store.savePrefsLocal(prefs);
  store.savePrefsCloud(prefs);
}
function weighting() {
  const w = prefs.weighting;
  return { window: w.windowOn ? Math.max(1, Number(w.days) || 30) : 'all', ewa: !!w.ewa, half: Math.max(0.25, Number(w.half) || 7) };
}

// ---------------------------------------------------------------------------
// Data in memory for the current owner
let games = [];
let attempts = [];
let ready = false;
async function reload() {
  games = await store.allGames(store.owner());
  attempts = flatten(games);
  if (!$('#v-progress').hidden) renderProgress();
  updateFocusHint();
  renderDataStatus();
}

// ---------------------------------------------------------------------------
// Views
function show(view) {
  for (const id of ['setup', 'game', 'results', 'progress']) $('#v-' + id).hidden = id !== view;
  $$('nav button').forEach(b => b.classList.toggle('on', (b.dataset.nav === 'practice' && view !== 'progress') || (b.dataset.nav === 'progress' && view === 'progress')));
  if (view === 'progress') renderProgress();
  window.scrollTo(0, 0);
}
$$('nav button').forEach(b => b.addEventListener('click', () => {
  const to = b.dataset.nav === 'progress' ? 'progress' : 'setup';
  if (G && !G.over) endGame(true, to); else show(to);
}));

let toastTimer = null;
function toast(msg, ms = 3500) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

// ---------------------------------------------------------------------------
// Setup form
const MAX_VAL = 9999999999;
function buildRanges() {
  for (const host of $$('.ranges')) {
    const key = host.dataset.range;
    const sym = key === 'add' ? '+' : '×';
    const operand = (idx, name) => `
      <div class="operand">
        <div class="lim"><input type="number" min="0" max="${MAX_VAL}" data-k="${key}" data-i="${idx}" aria-label="${name} minimum"> <span class="unit">to</span>
        <input type="number" min="0" max="${MAX_VAL}" data-k="${key}" data-i="${idx + 1}" aria-label="${name} maximum"></div>
        <div class="digits" data-k="${key}" data-i="${idx + 1}"><span>up to</span>${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => `<button type="button" data-n="${n}" title="up to ${n} digit${n > 1 ? 's' : ''} (max ${maxForDigits(n).toLocaleString()})">${n}</button>`).join('')}<span>&nbsp;digits</span></div>
      </div>`;
    host.innerHTML = operand(0, 'First number') + `<span class="opsym">${sym}</span>` + operand(2, 'Second number');
  }
  $$('.ranges input').forEach(inp => inp.addEventListener('input', () => {
    const v = inp.value === '' ? NaN : Math.floor(Number(inp.value));
    if (Number.isFinite(v) && v >= 0 && v <= MAX_VAL) {
      prefs.settings[inp.dataset.k][Number(inp.dataset.i)] = v;
      settingsChanged(false);
    } else validate();
  }));
  $$('.digits button').forEach(b => b.addEventListener('click', () => {
    const host = b.closest('.digits');
    prefs.settings[host.dataset.k][Number(host.dataset.i)] = maxForDigits(Number(b.dataset.n));
    settingsChanged(true);
  }));
}

function renderSetup() {
  const s = prefs.settings;
  $$('#ops input').forEach(c => { c.checked = s.ops.includes(c.value); });
  $$('.ranges input').forEach(inp => {
    if (document.activeElement !== inp) inp.value = s[inp.dataset.k][Number(inp.dataset.i)];
  });
  $$('.digits').forEach(host => {
    const v = s[host.dataset.k][Number(host.dataset.i)];
    host.querySelectorAll('button').forEach(b => b.classList.toggle('on', maxForDigits(Number(b.dataset.n)) === v));
  });
  $$('#mode button').forEach(b => b.classList.toggle('on', b.dataset.mode === s.mode));
  $('#len-timed').hidden = s.mode !== 'timed';
  $('#len-count').hidden = s.mode !== 'count';
  if (document.activeElement !== $('#duration')) $('#duration').value = s.duration;
  if (document.activeElement !== $('#count')) $('#count').value = s.count;
  $$('#focus-kind button').forEach(b => b.classList.toggle('on', b.dataset.kind === s.focus.kind));
  $$('#focus-max button').forEach(b => b.classList.toggle('on', Number(b.dataset.max) === Number(s.focus.max)));
  const off = s.focus.kind === 'off';
  $('#focus-max').classList.toggle('disabled', off);
  $('#focus-max-label').style.opacity = $('#focus-max-tail').style.opacity = off ? .45 : 1;
  $('#preset').classList.toggle('on', isZetamacDefault(s));
  validate();
}

function validate() {
  const s = prefs.settings;
  let msg = '';
  if (!s.ops.length) msg = 'Pick at least one operation.';
  $$('.ranges input').forEach(inp => {
    const v = inp.value === '' ? NaN : Number(inp.value);
    const bad = !(Number.isFinite(v) && v >= 0 && v <= MAX_VAL);
    inp.classList.toggle('bad', bad);
    if (bad && !msg) msg = 'Ranges must be whole numbers from 0 to 9,999,999,999.';
  });
  if (!msg && s.ops.includes('/') && Math.max(s.mul[0], s.mul[1]) === 0) msg = 'Division needs a first multiplication number above 0.';
  if (!msg && s.mode === 'timed' && !(s.duration >= 5)) msg = 'Time must be at least 5 seconds.';
  if (!msg && s.mode === 'count' && !(s.count >= 1)) msg = 'Pick at least 1 problem.';
  $('#setup-warn').textContent = msg;
  $('#start').disabled = !!msg;
  return !msg;
}

let hintTimer = null;
function settingsChanged(rerender = true) {
  savePrefs();
  if (rerender) renderSetup(); else { $('#preset').classList.toggle('on', isZetamacDefault(prefs.settings)); validate(); renderSetupDigits(); }
  clearTimeout(hintTimer); hintTimer = setTimeout(updateFocusHint, 150);
}
function renderSetupDigits() {
  $$('.digits').forEach(host => {
    const v = prefs.settings[host.dataset.k][Number(host.dataset.i)];
    host.querySelectorAll('button').forEach(b => b.classList.toggle('on', maxForDigits(Number(b.dataset.n)) === v));
  });
}

function updateFocusHint() {
  const s = prefs.settings, el = $('#focus-hint');
  if (s.focus.kind === 'off') { el.textContent = ''; return; }
  const noData = s.ops.filter(o => !attempts.some(a => a.o === o));
  const pred = focusFilter(attempts, s, weighting(), prefs.view.mistakes);
  const share = focusShare(pred, s);
  let t = share == null ? '' : `About ${Math.round(share * 100)}% of the problems in your range qualify.`;
  if (noData.length) t += ` No history yet for ${noData.map(o => OP_SYMBOL[o]).join(' ')}, so all of ${noData.length > 1 ? 'their' : 'its'} problems are included.`;
  el.textContent = t.trim();
}

function wireSetup() {
  buildRanges();
  $$('#ops input').forEach(c => c.addEventListener('change', () => {
    prefs.settings.ops = OPS.filter(o => $(`#ops input[value="${CSS.escape(o)}"]`).checked);
    settingsChanged();
  }));
  $$('#mode button').forEach(b => b.addEventListener('click', () => { prefs.settings.mode = b.dataset.mode; settingsChanged(); }));
  const num = (id, key, min, max) => $(id).addEventListener('input', () => {
    const v = Math.floor(Number($(id).value));
    if ($(id).value !== '' && v >= min && v <= max) { prefs.settings[key] = v; settingsChanged(false); }
    else { prefs.settings[key] = NaN; validate(); }
  });
  num('#duration', 'duration', 5, 3600);
  num('#count', 'count', 1, 999);
  $$('.quick').forEach(q => q.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
    prefs.settings[q.dataset.for] = Number(b.textContent); settingsChanged();
  })));
  $$('#focus-kind button').forEach(b => b.addEventListener('click', () => { prefs.settings.focus.kind = b.dataset.kind; settingsChanged(); }));
  $$('#focus-max button').forEach(b => b.addEventListener('click', () => { prefs.settings.focus.max = Number(b.dataset.max); settingsChanged(); }));
  $('#preset').addEventListener('click', () => {
    const s = prefs.settings;
    s.ops = [...ZETAMAC.ops]; s.add = [...ZETAMAC.add]; s.mul = [...ZETAMAC.mul];
    s.mode = 'timed'; s.duration = ZETAMAC.duration; s.focus.kind = 'off';
    settingsChanged();
  });
  $('#start').addEventListener('click', startGame);
  renderSetup();
}

// ---------------------------------------------------------------------------
// Game
let G = null;
let clockTimer = null;

function startGame() {
  if (!validate()) return;
  const s = JSON.parse(JSON.stringify(prefs.settings));
  if (s.mode === 'timed') delete s.count; else delete s.duration;
  const accept = focusFilter(attempts, s, weighting(), prefs.view.mistakes);
  G = {
    id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    settings: s, accept, p: [], score: 0, over: false, fallback: false,
    start: Date.now(), t0: performance.now(),
    deadline: s.mode === 'timed' ? performance.now() + s.duration * 1000 : null,
    cur: null, ans: '', tr: null, qStart: 0,
  };
  $('#g-note').textContent = '';
  show('game');
  nextQ();
  clearInterval(clockTimer);
  clockTimer = setInterval(tick, 100);
  tick();
}

function nextQ() {
  if (G.settings.mode === 'count' && G.p.length >= G.settings.count) return endGame(false);
  const { p, fallback } = nextProblem(G.settings, G.accept, G.cur);
  if (fallback && !G.fallback) {
    G.fallback = true; G.accept = null;
    $('#g-note').textContent = 'No problems matched the focus filter, so the full range is being used.';
  }
  G.cur = p; G.ans = answerOf(p); G.tr = newTracker(); G.qStart = performance.now();
  $('#g-problem').textContent = problemText(p).replace(/[-*/]/g, m => OP_SYMBOL[m]);
  const inp = $('#g-answer'); inp.value = ''; inp.disabled = false; inp.focus();
  $('#g-score').textContent = G.settings.mode === 'count' ? `Problem ${G.p.length + 1} / ${G.settings.count}` : `Score ${G.score}`;
}

function onAnswerInput() {
  if (!G || G.over || !G.cur) return;
  const v = $('#g-answer').value;
  track(G.tr, v);
  if (v.trim() === G.ans) {
    const now = performance.now();
    G.p.push({ o: G.cur.o, a: G.cur.a, b: G.cur.b, t: Math.round(now - G.qStart), s: 1, w: G.tr.wrongs });
    G.score++;
    nextQ();
  }
}

function tick() {
  if (!G || G.over) return;
  const now = performance.now();
  if (G.deadline != null) {
    const left = Math.max(0, G.deadline - now);
    $('#g-clock').textContent = clock(Math.ceil(left / 1000));
    if (left <= 0) {
      // Time's up: the current problem counts as unsolved, and anything typed is wrong.
      finishTracker(G.tr);
      G.p.push({ o: G.cur.o, a: G.cur.a, b: G.cur.b, t: Math.round(G.deadline - G.qStart), s: 0, w: G.tr.wrongs });
      endGame(false);
    }
  } else {
    $('#g-clock').textContent = clock(Math.floor((now - G.t0) / 1000));
  }
}
const clock = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');

// goTo: a view to open instead of the results (when leaving via the nav bar).
async function endGame(aborted, goTo = null) {
  if (!G || G.over) return;
  G.over = true;
  clearInterval(clockTimer);
  $('#g-answer').disabled = true;
  if (!G.p.length) { show(goTo || 'setup'); return; }
  const game = {
    id: G.id, v: 1, source: 'app', mode: G.settings.mode,
    start: G.start, end: Date.now(), settings: G.settings,
    score: G.score, aborted: !!aborted, p: G.p,
  };
  try { await store.saveGame(game); } catch (e) { console.error(e); toast('Could not save this game: ' + e.message); }
  await reload();
  renderResults(game);
  show(goTo || 'results');
}

function renderResults(g) {
  const sm = gameSummary(g);
  const s = g.settings;
  $('#r-title').textContent = s.mode === 'timed' ? `Score ${sm.score}` : `${sm.score} / ${s.count} solved`;
  const parts = [s.ops.map(o => OP_SYMBOL[o]).join(' '), s.mode === 'timed' ? `${s.duration} s` : `${s.count} problems`];
  if (isZetamacDefault(s)) parts.unshift('Zetamac defaults');
  if (s.focus && s.focus.kind !== 'off') parts.push(`focus: ${s.focus.kind} ≤ ${s.focus.max}`);
  if (g.aborted) parts.push('ended early, not counted in score charts');
  $('#r-sub').textContent = parts.join(' · ');
  $('#r-stats').innerHTML = statTiles([
    ['Solved', `${sm.score} of ${sm.n}`],
    ['Avg per solved', sm.avg != null ? fmtSec(sm.avg) : '—'],
    ['First-try accuracy', sm.firstTry != null ? Math.round(sm.firstTry * 100) + '%' : '—'],
    ['Wrong entries', String(sm.wrong)],
    ['Total time', fmtSec(sm.totalMs / 1000)],
  ]);
  const wrong = g.p.filter(q => (q.w || []).length || !q.s);
  $('#r-mistakes').innerHTML = wrong.length ? table(['Problem', 'Answer', 'You typed', 'Result'], wrong.map(q => [
    esc(problemText(q).replace(/[-*/]/g, m => OP_SYMBOL[m])), esc(answerOf(q)), esc((q.w || []).join(', ') || '—'), q.s ? 'solved' : 'unsolved',
  ]), [0, 1, 2]) : '<p class="empty">No wrong entries.</p>';
  const slow = [...g.p].filter(q => q.s).sort((a, b) => b.t - a.t).slice(0, 5);
  $('#r-slow').innerHTML = slow.length ? table(['Problem', 'Time'], slow.map(q => [esc(problemText(q).replace(/[-*/]/g, m => OP_SYMBOL[m])), fmtSec(q.t / 1000)]), [0, 1]) : '<p class="empty">Nothing solved.</p>';
}

function wireGame() {
  const inp = $('#g-answer');
  inp.addEventListener('input', onAnswerInput);
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && G && !G.over && !$('#v-game').hidden) endGame(true); });
  $('#g-end').addEventListener('click', () => endGame(true));
  $('#r-again').addEventListener('click', startGame);
  $('#r-setup').addEventListener('click', () => show('setup'));
  $('#r-progress').addEventListener('click', () => show('progress'));
}

// ---------------------------------------------------------------------------
// Progress
function statTiles(items) { return items.map(([k, v]) => `<div class="stat"><div class="v">${esc(v)}</div><div class="k">${esc(k)}</div></div>`).join(''); }
function table(head, rows, numCols = []) {
  return `<div class="scrollx"><table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td class="${numCols.includes(i) ? 'num' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function fmtSec(s) {
  if (s == null || !isFinite(s)) return '—';
  if (s >= 60) { const m = Math.floor(s / 60); return m + ':' + String(Math.round(s % 60)).padStart(2, '0'); }
  return (s < 10 ? s.toFixed(2) : s.toFixed(1)) + ' s';
}
function fmtDur(ms) {
  const s = ms / 1000; if (s < 60) return Math.round(s) + ' s';
  const m = s / 60; if (m < 60) return m.toFixed(m < 10 ? 1 : 0) + ' min';
  const h = m / 60; return h.toFixed(h < 10 ? 1 : 0) + ' h';
}
const sym = t => t.replace(/[-*/]/g, m => OP_SYMBOL[m]);

function renderProgress() {
  renderSummary();
  calendar($('#p-cal'), attempts.reduce((m, a) => { m[a.date] = (m[a.date] || 0) + 1; return m; }, {}));
  renderScores();
  renderHeatmaps();
  renderSpeed();
  renderTable();
  renderDataStatus();
}

function renderSummary() {
  const days = [...new Set(attempts.map(a => a.date))].sort();
  const { current, longest } = streaks(days);
  const totalMs = attempts.reduce((s, a) => s + a.t, 0);
  $('#p-stats').innerHTML = statTiles([
    ['Problems', attempts.length.toLocaleString()],
    ['Games', games.length.toLocaleString()],
    ['Time practiced', fmtDur(totalMs)],
    ['Current streak', current + (current === 1 ? ' day' : ' days')],
    ['Longest streak', longest + (longest === 1 ? ' day' : ' days')],
    ['Active days', days.length.toLocaleString()],
  ]);
}

// --- scores ---------------------------------------------------------------
function cfgKey(s) {
  return JSON.stringify([[...s.ops].sort(), s.add, s.mul, s.duration]);
}
function cfgLabel(s) {
  if (isZetamacDefault(s)) return 'Zetamac defaults · 120 s';
  const parts = [s.ops.map(o => OP_SYMBOL[o]).join(' ')];
  if (s.ops.includes('+') || s.ops.includes('-')) parts.push(`+ ${s.add[0]}–${s.add[1]} / ${s.add[2]}–${s.add[3]}`);
  if (s.ops.includes('*') || s.ops.includes('/')) parts.push(`× ${s.mul[0]}–${s.mul[1]} / ${s.mul[2]}–${s.mul[3]}`);
  parts.push(`${s.duration} s`);
  return parts.join(' · ');
}
function renderScores() {
  const timed = games.filter(g => g.mode === 'timed' && !g.aborted && g.settings && (!g.settings.focus || g.settings.focus.kind === 'off'));
  const groups = new Map();
  for (const g of timed) {
    const k = cfgKey(g.settings);
    if (!groups.has(k)) groups.set(k, { label: cfgLabel(g.settings), zd: isZetamacDefault(g.settings), games: [] });
    groups.get(k).games.push(g);
  }
  const zdKey = cfgKey({ ...ZETAMAC });
  if (!groups.has(zdKey)) groups.set(zdKey, { label: 'Zetamac defaults · 120 s', zd: true, games: [] });
  const keys = [...groups.keys()].sort((a, b) => (groups.get(b).zd - groups.get(a).zd) || groups.get(b).games.length - groups.get(a).games.length);
  const sel = $('#sc-cfg');
  if (!groups.has(prefs.view.scoreCfg)) prefs.view.scoreCfg = zdKey;
  sel.innerHTML = keys.map(k => `<option value="${esc(k)}">${esc(groups.get(k).label)} (${groups.get(k).games.length})</option>`).join('');
  sel.value = prefs.view.scoreCfg;
  $('#sc-src').value = prefs.view.scoreSrc;
  const src = prefs.view.scoreSrc;
  const list = groups.get(prefs.view.scoreCfg).games.filter(g => src === 'all' || (g.source || 'app') === src).sort((a, b) => a.start - b.start);
  const pt = (g, i) => ({
    x: i, y: g.score,
    html: `<b>Score ${g.score}</b><br>${esc(new Date(g.start).toLocaleString())}<br>${g.source === 'zetamac' ? 'Zetamac site' : 'This trainer'}`,
  });
  const pts = list.map(pt);
  const roll = pts.map((p, i) => {
    const w = pts.slice(Math.max(0, i - 9), i + 1);
    return { x: p.x, y: w.reduce((s, q) => s + q.y, 0) / w.length };
  });
  const series = [
    { cls: 'ink', points: roll, line: pts.length > 2, dots: false },
    { cls: 'app', points: pts.filter((p, i) => (list[i].source || 'app') === 'app'), dots: true },
    { cls: 'zm', points: pts.filter((p, i) => list[i].source === 'zetamac'), dots: true },
  ];
  lineChart($('#sc-chart'), { series, xCount: pts.length, yFmt: v => String(Math.round(v)), empty: 'No finished timed games with these settings yet.' });
  $('#sc-legend').innerHTML = pts.length ? legend([['app', 'This trainer'], ['zm', 'Zetamac site'], ['ink', 'Average of last 10 games']]) : '';
}

// --- heatmaps -------------------------------------------------------------
const AXES = {
  '+': ['first number', 'second number'],
  '-': ['number subtracted', 'answer'],
  '*': ['first number', 'second number'],
  '/': ['divisor', 'answer'],
};
function filteredAttempts() {
  const src = prefs.view.source;
  return src === 'all' ? attempts : attempts.filter(a => a.src === src);
}
function cellHtml(o, x, y, c, est, rating, metric) {
  const p = fromPair(o, x, y);
  let h = `<b>${esc(sym(problemText(p)))} = ${esc(answerOf(p))}</b><br>`;
  if (c) {
    const tt = Math.exp(c.tS / c.tW);
    h += `${c.n} attempt${c.n > 1 ? 's' : ''}, ${c.solved} solved<br>Typical time ${fmtSec(tt)}<br>`;
    const total = [...c.wrongs.values()].reduce((s, v) => s + v, 0);
    h += `Wrong entries: ${(c.wC / c.tW).toFixed(2)} per attempt (${total} total)`;
    if (total) {
      const top = [...c.wrongs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
      h += `<br>Typed: ${top.map(([v, n]) => esc(v) + (n > 1 ? ` ×${n}` : '')).join(', ')}`;
    }
  } else {
    h += `No attempts yet.<br>Estimated from similar problems: ${metric === 'speed' ? fmtSec(Math.exp(est)) : est.toFixed(2) + ' wrong per attempt'}`;
  }
  if (rating != null) h += `<br>Rating ${rating} of 5`;
  return h;
}

function renderHeatmaps() {
  const v = prefs.view;
  for (const [id, key] of [['#hm-op', 'op'], ['#hm-metric', 'metric'], ['#hm-mist', 'mistakes'], ['#hm-view', 'grid'], ['#hm-src', 'source']]) {
    $$(id + ' button').forEach(b => b.classList.toggle('on', b.dataset.v === v[key]));
  }
  const w = prefs.weighting;
  $$('#w-window button').forEach(b => b.classList.toggle('on', b.dataset.v === (w.windowOn ? 'days' : 'all')));
  $$('#w-ewa button').forEach(b => b.classList.toggle('on', b.dataset.v === (w.ewa ? 'on' : 'off')));
  if (document.activeElement !== $('#w-days')) $('#w-days').value = w.days;
  if (document.activeElement !== $('#w-half')) $('#w-half').value = w.half;
  $('#w-days').disabled = !w.windowOn;
  $('#w-half').disabled = !w.ewa;
  $('#hm-mist-wrap').style.visibility = v.metric === 'mistakes' ? 'visible' : 'hidden';
  $('#hm-est').checked = v.estimates;
  const metric = v.metric === 'speed' ? 'speed' : v.mistakes;
  $('#hm-est').disabled = metric === 'count';

  const o = v.op;
  const atts = filteredAttempts();
  const wf = weigher(weighting());
  const s = prefs.settings;
  const { model, rate } = rater(atts, o, metric, wf, s);
  const showEst = v.estimates && metric !== 'count';
  const gridHost = $('#hm-grid'), sumHost = $('#hm-sum');
  const measure = metric === 'speed' ? 'speed' : metric === 'rate' ? 'wrong entries per attempt' : 'total wrong entries';
  gridHost.hidden = v.grid !== 'exact';
  sumHost.hidden = v.grid !== 'digits';
  $('#hm-legend .estkey').hidden = !showEst;

  if (!model.hasData) {
    $('#hm-caption').textContent = `No ${OP_NAME[o].toLowerCase()} attempts in this window yet.`;
    gridHost.innerHTML = ''; sumHost.innerHTML = ''; $('#hm-weak').innerHTML = '';
    return;
  }

  if (v.grid === 'exact') {
    const pop = population(o, s);
    const nx = pop.x1 - pop.x0 + 1, ny = pop.y1 - pop.y0 + 1;
    if (nx > 160 || ny > 160) {
      $('#hm-caption').textContent = `Your current ${o === '+' || o === '-' ? 'addition' : 'multiplication'} range is too large to draw every problem (${nx.toLocaleString()} × ${ny.toLocaleString()}). Use the digit-steps view, or narrow the range in Settings.`;
      gridHost.innerHTML = '';
    } else {
      $('#hm-caption').textContent = `${OP_NAME[o]}, ${measure}. Rows are the ${AXES[o][0]}, columns the ${AXES[o][1]}, covering your current settings range. Colors compare each problem with the rest of ${OP_NAME[o].toLowerCase()}.`;
      const rows = [], cols = [];
      for (let x = pop.x0; x <= pop.x1; x++) rows.push(x);
      for (let y = pop.y0; y <= pop.y1; y++) cols.push(y);
      problemGrid(gridHost, {
        rows, cols, rowLabel: AXES[o][0], colLabel: AXES[o][1],
        getCell: (x, y) => {
          const c = model.own.get(x + '|' + y);
          if (!c && !showEst) return null;
          const est = model.estimate(x, y);
          const r = rate(x, y);
          return { rating: r, estimated: !c, html: cellHtml(o, x, y, c, est, r, metric) };
        },
      });
    }
  } else {
    $('#hm-caption').textContent = `${OP_NAME[o]}, ${measure}, grouped by the digits involved. These fill in quickly and show patterns such as a slow carry or a weak times-table row. Colors compare cells within each grid.`;
    const sums = summaries(atts, o, metric, wf);
    sumHost.innerHTML = sums.map((_, i) => `<div><h4></h4><div class="sg" data-i="${i}"></div></div>`).join('');
    sums.forEach((sg, i) => {
      sumHost.querySelectorAll('h4')[i].textContent = sg.title;
      summaryGrid(sumHost.querySelector(`.sg[data-i="${i}"]`), sg, (r, c, e) =>
        `<b>${esc(sg.rowsLabel)} ${esc(r)}, ${esc(sg.colsLabel)} ${esc(c)}</b><br>${e.n} attempt${e.n > 1 ? 's' : ''}<br>Typical time ${fmtSec(Math.exp(e.tS / e.tW))}<br>Wrong entries ${(e.wC / e.tW).toFixed(2)} per attempt<br>Rating ${sg.rating(e)} of 5`);
    });
  }

  // Weakest problems you have actually attempted.
  const weak = [...model.own.values()]
    .map(c => ({ c, est: model.estimate(c.x, c.y), r: rate(c.x, c.y) }))
    .sort((a, b) => b.est - a.est).slice(0, 12);
  $('#hm-weak').innerHTML = weak.length ? table(['Problem', 'Attempts', 'Typical time', 'Wrong / attempt', 'Typed', 'Rating'], weak.map(({ c, r }) => {
    const p = fromPair(o, c.x, c.y);
    const typed = [...c.wrongs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([val, n]) => esc(val) + (n > 1 ? ` ×${n}` : '')).join(', ');
    return [esc(sym(problemText(p))) + ' = ' + esc(answerOf(p)), String(c.n), fmtSec(Math.exp(c.tS / c.tW)), (c.wC / c.tW).toFixed(2), typed || '—', r != null ? `${r} of 5` : '—'];
  }), [0, 1, 2, 3, 4]) : '';
}

function wireHeatmaps() {
  const seg = (id, key) => $$(id + ' button').forEach(b => b.addEventListener('click', () => { prefs.view[key] = b.dataset.v; savePrefs(); renderHeatmaps(); }));
  seg('#hm-op', 'op'); seg('#hm-metric', 'metric'); seg('#hm-view', 'grid'); seg('#hm-src', 'source');
  $$('#hm-mist button').forEach(b => b.addEventListener('click', () => { prefs.view.mistakes = b.dataset.v; savePrefs(); renderHeatmaps(); updateFocusHint(); }));
  $('#hm-est').addEventListener('change', () => { prefs.view.estimates = $('#hm-est').checked; savePrefs(); renderHeatmaps(); });
  const wchange = () => { savePrefs(); renderHeatmaps(); updateFocusHint(); };
  $$('#w-window button').forEach(b => b.addEventListener('click', () => { prefs.weighting.windowOn = b.dataset.v === 'days'; wchange(); }));
  $$('#w-ewa button').forEach(b => b.addEventListener('click', () => { prefs.weighting.ewa = b.dataset.v === 'on'; wchange(); }));
  $('#w-days').addEventListener('change', () => { const n = Number($('#w-days').value); if (n >= 1) { prefs.weighting.days = Math.round(n); wchange(); } });
  $('#w-half').addEventListener('change', () => { const n = Number($('#w-half').value); if (n >= 0.25) { prefs.weighting.half = n; wchange(); } });
  $('#sc-cfg').addEventListener('change', () => { prefs.view.scoreCfg = $('#sc-cfg').value; savePrefs(); renderScores(); });
  $('#sc-src').addEventListener('change', () => { prefs.view.scoreSrc = $('#sc-src').value; savePrefs(); renderScores(); });
  $('#sp-op').addEventListener('change', () => { prefs.view.speedOp = $('#sp-op').value; savePrefs(); renderSpeed(); });
  let rt = null;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (!$('#v-progress').hidden) renderProgress(); }, 200); });
}

// --- speed over time --------------------------------------------------------
function renderSpeed() {
  const op = prefs.view.speedOp;
  $('#sp-op').value = op;
  const pts = [];
  for (const g of games) {
    const qs = (g.p || []).filter(q => q.s && (op === 'all' || q.o === op));
    if (!qs.length) continue;
    const avg = qs.reduce((s, q) => s + q.t, 0) / qs.length / 1000;
    pts.push({ y: avg, html: `<b>${fmtSec(avg)}</b> per problem<br>${qs.length} solved<br>${esc(new Date(g.start).toLocaleString())}<br>${g.source === 'zetamac' ? 'Zetamac site' : 'This trainer'}` });
  }
  pts.forEach((p, i) => { p.x = i; });
  lineChart($('#sp-chart'), { series: [{ cls: 'app', points: pts, line: true, dots: true }], xCount: pts.length, yFmt: v => v.toFixed(1) + 's', empty: 'No solved problems yet.' });
}

// --- by difficulty table ------------------------------------------------------
function renderTable() {
  const groups = new Map();
  for (const a of attempts) {
    const k = `${a.o}|${String(a.x).length}|${String(a.y).length}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(a);
  }
  const rows = [...groups.entries()].map(([k, list]) => {
    const [o, dx, dy] = k.split('|');
    const solved = list.filter(a => a.s);
    const avg = l => l.length ? l.reduce((s, a) => s + a.t, 0) / l.length / 1000 : null;
    const half = Math.floor(solved.length / 2);
    const early = avg(solved.slice(0, half)), late = avg(solved.slice(half));
    const delta = early && late != null && half ? (late - early) / early * 100 : null;
    const recent = solved.length ? avg(solved.slice(-Math.max(1, Math.ceil(solved.length * 0.3)))) : null;
    const best = solved.length ? Math.min(...solved.map(a => a.t)) / 1000 : null;
    const first = list.filter(a => a.s && a.w === 0).length / list.length;
    const label = `${OP_SYMBOL[o]}  ${dx}-digit ${o === '-' ? 'subtracted' : o === '/' ? 'divisor' : 'and'} ${dy}-digit${o === '-' || o === '/' ? ' answer' : ''}`;
    return { o, label, n: list.length, best, recent, first, delta, sort: OPS.indexOf(o) * 100 + Number(dx) * 10 + Number(dy) };
  }).sort((a, b) => a.sort - b.sort);
  if (!rows.length) { $('#p-table').innerHTML = '<p class="empty">No problems recorded yet.</p>'; return; }
  $('#p-table').innerHTML = table(['Problems', 'Done', 'Best', 'Recent avg', 'First try', 'Trend'], rows.map(r => {
    const cls = r.delta == null ? '' : r.delta < -3 ? 'good' : r.delta > 3 ? 'badc' : '';
    const dTxt = r.delta == null ? '—' : (r.delta > 0 ? '+' : '') + r.delta.toFixed(0) + '%';
    return [esc(r.label), r.n.toLocaleString(), fmtSec(r.best), fmtSec(r.recent), Math.round(r.first * 100) + '%', `<span class="${cls}">${dTxt}</span>`];
  }), [1, 2, 3, 4, 5]) + '<p class="note" style="margin-top:10px">Trend compares the later half of your solved problems with the earlier half. Negative means faster.</p>';
}

// ---------------------------------------------------------------------------
// Account and data
function renderAccount() {
  const el = $('#account');
  if (!store.cloudConfigured) { el.innerHTML = '<span title="Cloud sync is not set up yet (see README)">Saved in this browser</span>'; return; }
  const u = store.currentUser();
  if (u) {
    el.innerHTML = `<span>${esc(u.email || u.name)}</span><button type="button" id="signout">Sign out</button>`;
    $('#signout').onclick = () => store.signOutUser();
  } else {
    el.innerHTML = '<span>Not signed in</span><button type="button" id="signin">Sign in with Google</button>';
    $('#signin').onclick = () => store.signIn().catch(e => toast('Sign-in failed: ' + (e.code || e.message)));
  }
}
async function renderDataStatus() {
  const el = $('#d-status');
  const pend = await store.pendingCount();
  const u = store.currentUser();
  if (!store.cloudConfigured) el.textContent = `${games.length} games saved in this browser only. Cloud sync is not set up.`;
  else if (!u) el.textContent = `${games.length} games saved in this browser only. Sign in to keep them in your account and see them on other devices.`;
  else el.textContent = `${games.length} games in your account.` + (pend ? ` ${pend} waiting to upload.` : ' Everything is uploaded.');
}

function validGame(g) {
  const isNum = v => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) || (typeof v === 'string' && /^\d{1,40}$/.test(v));
  if (!g || typeof g.id !== 'string' || !/^[\w-]{1,64}$/.test(g.id) || !Array.isArray(g.p) || g.p.length > 20000) return null;
  const p = [];
  for (const q of g.p) {
    if (!q || !OPS.includes(q.o) || !isNum(q.a) || !isNum(q.b) || !Number.isFinite(q.t)) return null;
    if (q.o === '/' && Number(q.b) === 0) return null;
    const w = Array.isArray(q.w) ? q.w.slice(0, 50).map(x => String(x).slice(0, 30)) : [];
    p.push({ o: q.o, a: q.a, b: q.b, t: Math.max(0, Math.round(q.t)), s: q.s ? 1 : 0, w });
  }
  const s = g.settings || {};
  const arr4 = a => Array.isArray(a) && a.length === 4 && a.every(n => Number.isFinite(Number(n))) ? a.map(Number) : null;
  const settings = {
    ops: Array.isArray(s.ops) ? s.ops.filter(o => OPS.includes(o)) : [],
    add: arr4(s.add) || [...ZETAMAC.add], mul: arr4(s.mul) || [...ZETAMAC.mul],
    mode: s.mode === 'count' ? 'count' : 'timed',
    focus: s.focus && typeof s.focus === 'object' ? { kind: String(s.focus.kind || 'off'), max: Number(s.focus.max) || 5 } : { kind: 'off', max: 5 },
  };
  if (settings.mode === 'timed') settings.duration = Number(s.duration) || 120; else settings.count = Number(s.count) || p.length;
  const solved = p.filter(q => q.s).length;
  return {
    id: g.id, v: 1, source: g.source === 'zetamac' ? 'zetamac' : 'app', mode: settings.mode,
    start: Number(g.start) || Date.now(), end: Number(g.end) || Number(g.start) || Date.now(),
    settings, score: solved, aborted: !!g.aborted, p,
  };
}

async function importGames(list) {
  const o = store.owner();
  const fresh = [];
  for (const raw of list) {
    const g = validGame(raw);
    if (g && !(await store.hasGame(o, g.id)) && !fresh.some(f => f.id === g.id)) fresh.push(g);
  }
  if (fresh.length) {
    await store.putGames(o, fresh, false);
    if (store.currentUser()) store.sync(applyRemotePrefs).then(reload).catch(e => console.warn(e));
    await reload();
  }
  return fresh.length;
}

function wireData() {
  $('#d-export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify({ app: 'mental-arithmetic', version: 1, exportedAt: new Date().toISOString(), games, prefs }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `mental-arithmetic-${dateKey(new Date())}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  $('#d-import').addEventListener('click', () => $('#d-file').click());
  $('#d-file').addEventListener('change', async () => {
    const f = $('#d-file').files[0]; $('#d-file').value = '';
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!data || !Array.isArray(data.games)) throw new Error('not a backup');
      const n = await importGames(data.games);
      toast(n ? `Imported ${n} game${n > 1 ? 's' : ''}.` : 'Nothing new in that backup.');
    } catch { toast('That file is not a Mental Arithmetic backup.'); }
  });
  $('#d-erase').addEventListener('click', async () => {
    const where = store.currentUser() ? 'from your account on every device' : 'from this browser';
    if (!confirm(`Erase all ${games.length} games ${where}? This cannot be undone. Export a backup first if you might want it.`)) return;
    if (!confirm('Really erase everything?')) return;
    try { await store.eraseAll(); toast('All data erased.'); } catch (e) { toast('Erase failed: ' + e.message); }
    await reload();
  });
}

function applyRemotePrefs(remote) {
  if (remote && Number(remote.updatedAt) > Number(prefs.updatedAt)) {
    prefs = mergePrefs(defaultPrefs(), remote);
    store.savePrefsLocal(prefs);
    renderSetup();
  }
}

// ---------------------------------------------------------------------------
// Zetamac logger userscript bridge
let loggerVersion = null;
let bridgeQueue = Promise.resolve();
function renderLogger() {
  $('#logger-status').innerHTML = loggerVersion
    ? `Logger installed (v${esc(loggerVersion)}).`
    : 'Logger not detected. <a href="userscript/zetamac-logger.user.js">Install the userscript</a> (needs Tampermonkey; see the README).';
}
window.addEventListener('message', e => {
  if (e.origin !== location.origin || !e.data || e.data.source !== 'ma-userscript') return;
  if (e.data.version) { loggerVersion = String(e.data.version).slice(0, 20); renderLogger(); }
  if (e.data.type !== 'games' || !ready || !Array.isArray(e.data.games) || !e.data.games.length) return;
  const incoming = e.data.games;
  bridgeQueue = bridgeQueue.then(async () => {
    const n = await importGames(incoming);
    window.postMessage({ source: 'ma-app', type: 'ack', ids: incoming.map(g => g && g.id).filter(Boolean) }, location.origin);
    if (n) toast(`Recorded ${n} Zetamac game${n > 1 ? 's' : ''}.`);
  }).catch(err => console.error('zetamac import failed', err));
});
function requestZetamacGames() { if (ready) window.postMessage({ source: 'ma-app', type: 'request' }, location.origin); }
document.addEventListener('visibilitychange', () => { if (!document.hidden) { requestZetamacGames(); if (store.currentUser()) store.sync(applyRemotePrefs).then(reload).catch(() => {}); } });
window.addEventListener('focus', requestZetamacGames);
window.addEventListener('online', () => { if (store.currentUser()) store.sync(applyRemotePrefs).then(reload).catch(() => {}); });

// ---------------------------------------------------------------------------
// Boot
async function onUserChange() {
  ready = false;
  renderAccount();
  await reload();
  const u = store.currentUser();
  if (u) {
    const n = await store.localGameCount();
    if (n && confirm(`${n} game${n > 1 ? 's were' : ' was'} saved in this browser before you signed in. Add ${n > 1 ? 'them' : 'it'} to your account?`)) {
      await store.adoptLocalGames();
    }
    try { await store.sync(applyRemotePrefs); } catch (e) { console.warn('sync failed', e); toast('Could not reach the cloud. Games are saved here and will upload later.'); }
    await reload();
  }
  ready = true;
  requestZetamacGames();
}

async function boot() {
  wireSetup();
  wireGame();
  wireHeatmaps();
  wireData();
  renderLogger();
  renderAccount();
  store.onUser(() => { onUserChange(); });
  if (location.hash === '#progress') show('progress');
  try {
    await store.initCloud();
  } catch (e) {
    console.error(e);
    toast('Cloud sync could not start; saving in this browser for now.');
    await onUserChange();
  }
}
boot();
