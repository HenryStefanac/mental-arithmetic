// Statistics: flattening games into attempts, time weighting, per-problem
// results, 1-5 ratings, focus pools and the digit-step summaries.
import { pairOf, fromPair, OPS } from './gen.js?v=6b14acf8';

const DAY = 86400000;

// ---------------------------------------------------------------------------
// Attempts
// One attempt per problem shown: { o, a, b, x, y, t, s, w, wv, ts, date, src, gid }
export function flatten(games) {
  const out = [];
  for (const g of games) {
    let clock = g.start || 0;
    for (const q of g.p || []) {
      clock += q.t || 0;
      const [x, y] = pairOf(q);
      out.push({
        o: q.o, a: q.a, b: q.b, x, y,
        t: q.t || 0, s: !!q.s,
        w: (q.w || []).length, wv: q.w || [],
        ts: clock, date: dateKey(new Date(clock)),
        src: g.source || 'app', gid: g.id,
      });
    }
  }
  out.sort((p, q) => p.ts - q.ts);
  return out;
}

export function dateKey(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// ---------------------------------------------------------------------------
// Time weighting: { window: 'all' | days, ewa: bool, half: days }
export function weigher(w, now = Date.now()) {
  const windowDays = w && w.window !== 'all' ? Number(w.window) : Infinity;
  const half = w && w.ewa ? Math.max(0.25, Number(w.half) || 7) : null;
  return ts => {
    const age = (now - ts) / DAY;
    if (age > windowDays) return 0;
    return half ? Math.pow(0.5, Math.max(0, age) / half) : 1;
  };
}

// ---------------------------------------------------------------------------
// Model for one operator, built only from your own attempts.
//   metric: 'speed' -> value = log(seconds), lower is better
//           'rate'  -> wrong entries per attempt, lower is better
//           'count' -> total wrong entries, lower is better
export function valueOf(metric, a) {
  if (metric === 'speed') return Math.log(Math.max(a.t, 100) / 1000);
  return a.w;
}

export function buildModel(attempts, o, metric, weightFn) {
  let W = 0;
  const own = new Map();
  for (const a of attempts) {
    if (a.o !== o) continue;
    const wt = weightFn(a.ts);
    if (wt <= 0) continue;
    const v = valueOf(metric, a);
    W += wt;
    const key = a.x + '|' + a.y;
    let c = own.get(key);
    if (!c) { c = { W: 0, S: 0, n: 0, tW: 0, tS: 0, wC: 0, wrongs: new Map(), solved: 0, x: a.x, y: a.y }; own.set(key, c); }
    c.W += wt; c.S += wt * v; c.n++;
    c.tW += wt; c.tS += wt * Math.log(Math.max(a.t, 100) / 1000);
    c.wC += wt * a.w;
    if (a.s) c.solved++;
    for (const v2 of a.wv) c.wrongs.set(v2, (c.wrongs.get(v2) || 0) + 1);
  }
  // A problem's value, or null if you haven't done it (in this window).
  const value = (x, y) => {
    const c = own.get(x + '|' + y);
    if (!c) return null;
    return metric === 'count' ? c.wC : c.S / c.W;
  };
  return { o, metric, hasData: W > 0, own, value };
}

// ---------------------------------------------------------------------------
// Ratings: 5 = best 20% of the population, 1 = worst 20%. Lower values are better.
export function ratingScale(values) {
  const sorted = Float64Array.from(values).sort();
  const n = sorted.length;
  const countBelow = x => {                   // number of values < x
    let lo = 0, hi = n;
    while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < x) lo = m + 1; else hi = m; }
    return lo;
  };
  return v => {
    if (!n) return 3;
    // Mid-rank: a large group of tied values (e.g. many problems never
    // answered wrong) lands in the middle of the scale, not at the best end.
    const eps = 1e-9 * Math.max(1, Math.abs(v));
    const below = countBelow(v - eps), upto = countBelow(v + eps);
    const frac = (below + (upto - below) / 2) / n;
    return 5 - Math.min(4, Math.floor(frac * 5));
  };
}

// The generating-pair range of an operator in the current settings.
export function rangeOf(o, settings) {
  const r = (o === '+' || o === '-') ? settings.add : settings.mul;
  let [x0, x1, y0, y1] = r.map(Number);
  if (x1 < x0) [x0, x1] = [x1, x0];
  if (y1 < y0) [y0, y1] = [y1, y0];
  if (o === '/' && x0 === 0) x0 = 1;
  return { x0, x1, y0, y1 };
}
export function inRange(r, x, y) {
  return Number(x) >= r.x0 && Number(x) <= r.x1 && Number(y) >= r.y0 && Number(y) <= r.y1;
}

// Ratings compare the problems you've done in one operation. A problem you
// haven't done has no rating.
export function rater(attempts, o, metric, weightFn) {
  const model = buildModel(attempts, o, metric, weightFn);
  const scale = ratingScale([...model.own.values()].map(c => model.value(c.x, c.y)));
  return { model, rate: (x, y) => { const v = model.value(x, y); return v == null ? null : scale(v); } };
}

// Focus practice: a problem qualifies if you haven't done it (in this
// window) or if it's rated <= max on the chosen heatmap(s).
export function focusFilter(attempts, settings, weighting, mistakesMetric) {
  const f = settings.focus || { kind: 'off' };
  if (f.kind === 'off') return null;
  const wf = weigher(weighting);
  const max = Number(f.max) || 5;
  const raters = {};
  let total = 0, qualify = 0;
  const passes = (R, x, y) => {
    const rs = R.sp ? R.sp.rate(x, y) : null, rm = R.mi ? R.mi.rate(x, y) : null;
    if (rs == null && rm == null) return true;            // not done yet
    return (rs != null && rs <= max) || (rm != null && rm <= max);
  };
  for (const o of settings.ops) {
    const R = raters[o] = {
      sp: (f.kind === 'speed' || f.kind === 'any') ? rater(attempts, o, 'speed', wf) : null,
      mi: (f.kind === 'mistakes' || f.kind === 'any') ? rater(attempts, o, mistakesMetric, wf) : null,
    };
    const r = rangeOf(o, settings);
    const size = (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);
    let done = 0, ok = 0;
    for (const c of (R.sp || R.mi).model.own.values()) {
      if (!inRange(r, c.x, c.y)) continue;
      done++;
      if (passes(R, c.x, c.y)) ok++;
    }
    total += size;
    qualify += size - done + ok;
  }
  const accept = p => {
    const R = raters[p.o];
    if (!R) return true;
    const [x, y] = pairOf(p);
    return passes(R, x, y);
  };
  return { accept, share: total ? qualify / total : 1 };
}

// ---------------------------------------------------------------------------
// Digit-step summaries: small grids that fill quickly.
export function summaries(attempts, o, metric, weightFn, settings) {
  const defs = [];
  if (o === '+') defs.push(
    { title: 'Ones digits (left vs right)', rows: 'left ones digit', cols: 'right ones digit', key: a => [d(a.x, 0), d(a.y, 0)] },
    { title: 'Tens digits (left vs right)', rows: 'left tens digit', cols: 'right tens digit', key: a => [d(a.x, 1), d(a.y, 1)] });
  if (o === '-') defs.push(
    { title: 'Ones digits (top vs bottom)', rows: 'top ones digit', cols: 'bottom ones digit', key: a => [d(a.a, 0), d(a.b, 0)] },
    { title: 'Tens digits (top vs bottom)', rows: 'top tens digit', cols: 'bottom tens digit', key: a => [d(a.a, 1), d(a.b, 1)] });
  if (o === '*') defs.push(
    { title: 'Multiplier vs ones digit of the other number', rows: 'multiplier', cols: 'ones digit', key: a => [mrow(a.x), d(a.y, 0)] },
    { title: 'Multiplier vs tens digit of the other number', rows: 'multiplier', cols: 'tens digit', key: a => [mrow(a.x), d(a.y, 1)] });
  if (o === '/') defs.push(
    { title: 'Divisor vs ones digit of the answer', rows: 'divisor', cols: 'answer ones digit', key: a => [mrow(a.x), d(a.y, 0)] },
    { title: 'Divisor vs tens digit of the answer', rows: 'divisor', cols: 'answer tens digit', key: a => [mrow(a.x), d(a.y, 1)] });

  return defs.map(def => {
    const cells = new Map();
    for (const a of attempts) {
      if (a.o !== o) continue;
      const wt = weightFn(a.ts);
      if (wt <= 0) continue;
      const [r, c] = def.key(a);
      const k = r + '|' + c;
      let e = cells.get(k);
      if (!e) { e = { r, c, W: 0, S: 0, n: 0, tW: 0, tS: 0, wC: 0 }; cells.set(k, e); }
      e.W += wt; e.S += wt * valueOf(metric === 'count' ? 'count' : metric, a); e.n++;
      e.tW += wt; e.tS += wt * Math.log(Math.max(a.t, 100) / 1000); e.wC += wt * a.w;
    }
    const val = e => metric === 'count' ? e.wC : e.S / e.W;
    const scale = ratingScale([...cells.values()].map(val));
    const rowsSet = [...new Set([...cells.values()].map(e => e.r))].sort((p, q) => p - q);
    let rows = rowsSet;
    if (o === '*' || o === '/') {
      if (rowsSet.length && rowsSet.every(v => v <= 20)) {
        const lo = Math.min(...rowsSet), hi = Math.max(...rowsSet);
        rows = []; for (let v = lo; v <= hi; v++) rows.push(v);
      }
      if (!rows.length) {
        const r = settings ? rangeOf(o, settings) : null;
        rows = [];
        if (r && r.x1 - r.x0 <= 18) for (let v = r.x0; v <= r.x1; v++) rows.push(v);
        else for (let v = 0; v <= 9; v++) rows.push(v);
      }
    } else rows = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    return { ...def, cells, rows, cols: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], colsLabel: def.cols, rowsLabel: def.rows, rating: e => scale(val(e)), value: val };
  });
}
function d(n, k) { const s = String(n); return Number(s[s.length - 1 - k] || 0); }
function mrow(x) { return Number(x) <= 20 ? Number(x) : d(x, 0); }

// ---------------------------------------------------------------------------
// Activity, streaks and per-game summaries.
export function streaks(daysSorted) {
  if (!daysSorted.length) return { current: 0, longest: 0 };
  const set = new Set(daysSorted);
  let longest = 0, run = 0, prev = null;
  for (const day of daysSorted) {
    run = prev && dayDiff(prev, day) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run); prev = day;
  }
  let cur = 0; const cursor = new Date();
  if (!set.has(dateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  while (set.has(dateKey(cursor))) { cur++; cursor.setDate(cursor.getDate() - 1); }
  return { current: cur, longest };
}
export function dayDiff(a, b) { return Math.round((new Date(b + 'T00:00') - new Date(a + 'T00:00')) / DAY); }

export function gameSummary(g) {
  const p = g.p || [];
  const solved = p.filter(q => q.s);
  const tSolved = solved.reduce((s, q) => s + q.t, 0);
  return {
    score: solved.length,
    n: p.length,
    avg: solved.length ? tSolved / solved.length / 1000 : null,
    firstTry: p.length ? p.filter(q => q.s && !(q.w || []).length).length / p.length : null,
    wrong: p.reduce((s, q) => s + (q.w || []).length, 0),
    totalMs: p.reduce((s, q) => s + q.t, 0),
  };
}

export function sizeLabel(o, x, y) {
  const dx = String(x).length, dy = String(y).length;
  return { o, label: `${dx}d · ${dy}d` };
}

export { OPS };
