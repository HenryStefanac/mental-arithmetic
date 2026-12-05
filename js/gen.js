// Problem generation, answers and the wrong-entry rule.
//
// Problems follow Zetamac's model:
//   +  left (add range L) + right (add range R)
//   -  addition in reverse: (x + y) - x, answer y
//   *  left (mul range L) x right (mul range R)
//   /  multiplication in reverse: (x * y) / x, answer y
//
// A problem is stored as { o, a, b }: the operator and the two numbers shown.
// Numbers are plain JS numbers while they are safe integers, otherwise
// decimal strings (only reachable with very large custom ranges).

export const OPS = ['+', '-', '*', '/'];
export const OP_SYMBOL = { '+': '+', '-': '−', '*': '×', '/': '÷' };
export const OP_NAME = { '+': 'Addition', '-': 'Subtraction', '*': 'Multiplication', '/': 'Division' };

export const ZETAMAC = Object.freeze({
  ops: ['+', '-', '*', '/'],
  add: [2, 100, 2, 100],
  mul: [2, 12, 2, 100],
  mode: 'timed',
  duration: 120,
});

export function defaultSettings() {
  return {
    ops: [...ZETAMAC.ops],
    add: [...ZETAMAC.add],
    mul: [...ZETAMAC.mul],
    mode: 'timed',
    duration: 120,
    count: 20,
    focus: { kind: 'off', max: 2 },
  };
}

// True when a game's settings are exactly Zetamac's defaults (scores comparable).
export function isZetamacDefault(s) {
  if (!s) return false;
  const sameOps = Array.isArray(s.ops) && s.ops.length === 4 && OPS.every(o => s.ops.includes(o));
  const focusOff = !s.focus || s.focus.kind === 'off';
  return sameOps && focusOff && s.mode === 'timed' && Number(s.duration) === 120 &&
    arrEq(s.add, ZETAMAC.add) && arrEq(s.mul, ZETAMAC.mul);
}

function arrEq(a, b) { return Array.isArray(a) && a.length === b.length && a.every((v, i) => Number(v) === b[i]); }

const B = v => BigInt(v);
const SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const num = big => (big <= SAFE && big >= -SAFE ? Number(big) : big.toString());

function rnd(min, max) {
  min = Math.ceil(min); max = Math.floor(max);
  if (max < min) [min, max] = [max, min];
  return min + Math.floor(Math.random() * (max - min + 1));
}

// One random problem for operator `op` within settings `s` (null = retry).
export function genRaw(op, s) {
  if (op === '+' || op === '-') {
    const x = rnd(s.add[0], s.add[1]), y = rnd(s.add[2], s.add[3]);
    if (op === '+') return { o: '+', a: x, b: y };
    return { o: '-', a: num(B(x) + B(y)), b: x };
  }
  const x = rnd(s.mul[0], s.mul[1]), y = rnd(s.mul[2], s.mul[3]);
  if (op === '*') return { o: '*', a: x, b: y };
  if (x === 0) return null;
  return { o: '/', a: num(B(x) * B(y)), b: x };
}

// The generating pair [x, y] of a problem: the two numbers drawn from the ranges.
// For + and * that is (left, right); for - it is (subtrahend, answer);
// for / it is (divisor, quotient). Heatmap rows/columns use this pair.
export function pairOf(p) {
  switch (p.o) {
    case '+': case '*': return [p.a, p.b];
    case '-': return [p.b, num(B(p.a) - B(p.b))];
    case '/': return [p.b, num(B(p.a) / B(p.b))];
  }
  return [p.a, p.b];
}

// Rebuild a problem from its operator and generating pair.
export function fromPair(o, x, y) {
  switch (o) {
    case '+': case '*': return { o, a: x, b: y };
    case '-': return { o, a: num(B(x) + B(y)), b: x };
    case '/': return { o, a: num(B(x) * B(y)), b: x };
  }
}

export function answerOf(p) {
  const a = B(p.a), b = B(p.b);
  switch (p.o) {
    case '+': return (a + b).toString();
    case '-': return (a - b).toString();
    case '*': return (a * b).toString();
    case '/': return (a / b).toString();
  }
}

export function problemText(p) { return `${p.a} ${OP_SYMBOL[p.o]} ${p.b}`; }

// Pick a problem. `pool` (optional) is the list of problems Focus practice
// allows; an empty pool means nothing qualified (fallback to the full range).
export function nextProblem(s, pool, prev) {
  const ops = s.ops.length ? s.ops : OPS;
  const draw = () => {
    for (let i = 0; i < 50; i++) {
      const p = genRaw(ops[Math.floor(Math.random() * ops.length)], s);
      if (p) return p;
    }
    return { o: '+', a: 2, b: 2 };
  };
  if (!pool) return { p: draw(), fallback: false };
  if (!pool.length) return { p: draw(), fallback: true };
  const same = (p, q) => q && p.o === q.o && String(p.a) === String(q.a) && String(p.b) === String(q.b);
  let p = pool[Math.floor(Math.random() * pool.length)];
  // Avoid showing the exact same problem twice in a row when there's a choice.
  for (let i = 0; i < 10 && pool.length > 1 && same(p, prev); i++) p = pool[Math.floor(Math.random() * pool.length)];
  return { p: { ...p }, fallback: false };
}

// ---------------------------------------------------------------------------
// Wrong-entry rule (the userscript carries an identical copy).
// Any deletion records what was in the box as a wrong entry. Holding
// backspace counts once: the run of deletions ends when a character is added.
export function newTracker() { return { last: '', deleting: false, wrongs: [] }; }

export function track(t, value) {
  const prev = t.last;
  if (value.startsWith(prev)) {
    if (value.length > prev.length) t.deleting = false;
  } else if (!t.deleting) {
    if (prev.trim() !== '') t.wrongs.push(prev.trim());
    t.deleting = true;
  }
  t.last = value;
}

// When time runs out, whatever is in the box counts as wrong (unless it is the
// remnant of a deletion that was already recorded).
export function finishTracker(t) {
  if (!t.deleting && t.last.trim() !== '') t.wrongs.push(t.last.trim());
}

// Digit pills: "up to n digits" sets the range maximum to 10^n - 1.
export function maxForDigits(n) { return 10 ** n - 1; }
export function digitsOf(n) { return String(n).replace('-', '').length; }
