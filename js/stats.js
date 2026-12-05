// Statistics: flattening games into attempts, time weighting, the per-problem
// model (own results blended with similar problems), 1-5 ratings and the
// digit-step summaries.
import { pairOf, fromPair, OPS } from './gen.js';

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
// Features: the "digit steps" inside a problem, used to estimate problems you
// have little data on from similar ones.
function digitsLSB(n) { return String(n).split('').reverse().map(Number); }

export function features(o, x, y) {
  const f = [];
  if (o === '+' || o === '-') {
    // Column facts with carry (addition) or borrow (subtraction) coming in.
    let top, bot;
    if (o === '+') { top = digitsLSB(x); bot = digitsLSB(y); }
    else { top = digitsLSB(Number(x) + Number(y)); bot = digitsLSB(x); }
    const n = Math.max(top.length, bot.length);
    let c = 0;
    for (let k = 0; k < n; k++) {
      const dt = top[k] || 0, db = bot[k] || 0;
      f.push(`${o}c${k}:${dt}${db}${c}`);
      if (o === '+') c = dt + db + c >= 10 ? 1 : 0;
      else c = dt - db - c < 0 ? 1 : 0;
    }
    f.push(`${o}x:${x}`, `${o}y:${y}`);
  } else {
    // Multiplier (or divisor) against each digit of the other number.
    const ydig = digitsLSB(y);
    if (Number(x) <= 20) {
      ydig.forEach((d, k) => f.push(`${o}f:${x}x${d}@${k}`));
    } else {
      digitsLSB(x).forEach((dx, i) => ydig.forEach((dy, j) => f.push(`${o}f:${dx}x${dy}@${i + j}`)));
    }
    f.push(`${o}x:${x}`, `${o}y:${y}`);
  }
  return f;
}

// ---------------------------------------------------------------------------
// Model for one operator.
//   metric: 'speed'  -> value = log(seconds), lower is better
//           'rate'   -> value = wrong entries per attempt, lower is better
//           'count'  -> total wrong entries (no estimation), lower is better
const K_FEATURE = 3;  // pseudo-attempts pulling a feature group toward the overall mean
const K_OWN = 2;      // pseudo-attempts pulling a problem toward its estimate from similar problems

export function valueOf(metric, a) {
  if (metric === 'speed') return Math.log(Math.max(a.t, 100) / 1000);
  return a.w;
}

export function buildModel(attempts, o, metric, weightFn) {
  let W = 0, S = 0;
  const own = new Map();
  const feat = new Map();
  for (const a of attempts) {
    if (a.o !== o) continue;
    const wt = weightFn(a.ts);
    if (wt <= 0) continue;
    const v = valueOf(metric, a);
    W += wt; S += wt * v;
    const key = a.x + '|' + a.y;
    let c = own.get(key);
    if (!c) { c = { W: 0, S: 0, n: 0, tW: 0, tS: 0, wW: 0, wC: 0, wrongs: new Map(), solved: 0, x: a.x, y: a.y }; own.set(key, c); }
    c.W += wt; c.S += wt * v; c.n++;
    c.tW += wt; c.tS += wt * Math.log(Math.max(a.t, 100) / 1000);
    c.wC += wt * a.w;
    if (a.s) c.solved++;
    for (const v2 of a.wv) c.wrongs.set(v2, (c.wrongs.get(v2) || 0) + 1);
    if (metric !== 'count') {
      for (const k of features(o, a.x, a.y)) {
        let g = feat.get(k);
        if (!g) { g = { W: 0, S: 0 }; feat.set(k, g); }
        g.W += wt; g.S += wt * v;
      }
    }
  }
  const g = W > 0 ? S / W : 0;
  const prior = (x, y) => {
    const fs = features(o, x, y);
    let sum = 0;
    for (const k of fs) {
      const c = feat.get(k);
      sum += c ? (c.S + K_FEATURE * g) / (c.W + K_FEATURE) : g;
    }
    return fs.length ? sum / fs.length : g;
  };
  const estimate = (x, y) => {
    const c = own.get(x + '|' + y);
    if (metric === 'count') return c ? c.wC : 0;
    const pr = prior(x, y);
    return c ? (c.S + K_OWN * pr) / (c.W + K_OWN) : pr;
  };
  return { o, metric, hasData: W > 0, global: g, own, estimate, attemptsWeight: W };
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
    // Mid-rank: a large group of tied values (e.g. many problems with no data
    // yet) lands in the middle of the scale instead of at the best end.
    const eps = 1e-9 * Math.max(1, Math.abs(v));
    const below = countBelow(v - eps), upto = countBelow(v + eps);
    const frac = (below + (upto - below) / 2) / n;
    return 5 - Math.min(4, Math.floor(frac * 5));
  };
}

// The population of problems an operator's ratings are relative to: every
// generating pair in the settings range, or a random sample when it is huge.
const ENUM_LIMIT = 40000;
export function population(o, settings) {
  const r = (o === '+' || o === '-') ? settings.add : settings.mul;
  let [x0, x1, y0, y1] = r.map(Number);
  if (x1 < x0) [x0, x1] = [x1, x0];
  if (y1 < y0) [y0, y1] = [y1, y0];
  if (o === '/' && x0 === 0) x0 = 1;
  const nx = x1 - x0 + 1, ny = y1 - y0 + 1;
  const pairs = [];
  if (nx * ny <= ENUM_LIMIT) {
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) pairs.push([x, y]);
  } else {
    const ri = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
    for (let i = 0; i < 6000; i++) pairs.push([ri(x0, x1), ri(y0, y1)]);
  }
  return { pairs, x0, x1, y0, y1, exact: nx * ny <= ENUM_LIMIT };
}

// Ratings for an operator: returns rate(x, y) -> 1..5 (or null without data).
export function rater(attempts, o, metric, weightFn, settings) {
  const model = buildModel(attempts, o, metric, weightFn);
  if (!model.hasData) return { model, rate: () => null };
  const pop = population(o, settings);
  const scale = ratingScale(pop.pairs.map(([x, y]) => model.estimate(x, y)));
  return { model, pop, scale, rate: (x, y) => scale(model.estimate(x, y)) };
}

// Focus predicate for practice: accepts problems rated <= max on the chosen heatmap.
export function focusFilter(attempts, settings, weighting, mistakesMetric) {
  const f = settings.focus || { kind: 'off' };
  if (f.kind === 'off') return null;
  const wf = weigher(weighting);
  const raters = {};
  for (const o of settings.ops) {
    raters[o] = {
      speed: (f.kind === 'speed' || f.kind === 'any') ? rater(attempts, o, 'speed', wf, settings) : null,
      mist: (f.kind === 'mistakes' || f.kind === 'any') ? rater(attempts, o, mistakesMetric, wf, settings) : null,
    };
  }
  const max = Number(f.max) || 5;
  const pred = p => {
    const r = raters[p.o];
    if (!r) return true;
    const [x, y] = pairOf(p);
    const rs = r.speed ? r.speed.rate(x, y) : null;
    const rm = r.mist ? r.mist.rate(x, y) : null;
    // An operator with no history yet can't be targeted, so all its problems pass.
    if (rs == null && rm == null) return true;
    return (rs != null && rs <= max) || (rm != null && rm <= max);
  };
  return pred;
}

// Share of each operator's range that passes a focus filter (for the setup hint).
export function focusShare(pred, settings) {
  if (!pred) return null;
  let pass = 0, tot = 0;
  for (const o of settings.ops) {
    const pop = population(o, settings);
    const step = Math.max(1, Math.floor(pop.pairs.length / 1500));
    for (let i = 0; i < pop.pairs.length; i += step) {
      tot++;
      if (pred(fromPair(o, pop.pairs[i][0], pop.pairs[i][1]))) pass++;
    }
  }
  return tot ? pass / tot : null;
}

// ---------------------------------------------------------------------------
// Digit-step summaries: small grids that fill quickly.
export function summaries(attempts, o, metric, weightFn) {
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
