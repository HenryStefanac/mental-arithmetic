// Charts: activity calendar, problem grids, line charts, tooltip.
import { dateKey, dayDiff } from './stats.js';

const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------------------------------------------------------------------
// Tooltip (one element, follows the pointer)
let tipEl = null;
function tip() {
  if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'tip'; tipEl.hidden = true; document.body.appendChild(tipEl); }
  return tipEl;
}
export function showTip(html, ev) {
  const t = tip();
  t.innerHTML = html; t.hidden = false;
  const pad = 14, w = t.offsetWidth, h = t.offsetHeight;
  let x = ev.clientX + pad, y = ev.clientY + pad;
  if (x + w > innerWidth - 8) x = ev.clientX - w - pad;
  if (y + h > innerHeight - 8) y = ev.clientY - h - pad;
  t.style.left = Math.max(8, x) + 'px'; t.style.top = Math.max(8, y) + 'px';
}
export function hideTip() { tip().hidden = true; }

function bindTips(root, lookup) {
  // Assigned (not added) so re-rendering into the same host doesn't stack handlers.
  root.onpointermove = e => {
    const el = e.target.closest('[data-tip]');
    if (el && root.contains(el)) showTip(lookup ? lookup(el.dataset.tip) : el.dataset.tip, e); else hideTip();
  };
  root.onpointerleave = hideTip;
}

// ---------------------------------------------------------------------------
// Activity calendar: problems per day for the last year.
export function calendar(host, countsByDay) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const start = new Date(today); start.setDate(start.getDate() - 364);
  start.setDate(start.getDate() - start.getDay());
  const cell = 11, gap = 3, step = cell + gap, left = 28, top = 16;
  const weeks = Math.ceil((dayDiff(dateKey(start), dateKey(today)) + 1) / 7);
  const max = Math.max(1, ...Object.values(countsByDay));
  const level = n => !n ? 0 : Math.min(4, 1 + Math.floor((n / max) * 3.999));
  let rects = '', lastMonth = -1;
  const marks = [];
  const d = new Date(start);
  for (let w = 0; w < weeks; w++) {
    for (let dow = 0; dow < 7; dow++) {
      if (d > today) break;
      const k = dateKey(d), n = countsByDay[k] || 0;
      const label = `${d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}: ${n ? n + ' problem' + (n === 1 ? '' : 's') : 'no practice'}`;
      rects += `<rect x="${left + w * step}" y="${top + dow * step}" width="${cell}" height="${cell}" rx="2" class="a${level(n)}" data-tip="${esc(label)}"/>`;
      if (dow === 0 && d.getMonth() !== lastMonth) {
        lastMonth = d.getMonth();
        marks.push([w, d.toLocaleString(undefined, { month: 'short' })]);
      }
      d.setDate(d.getDate() + 1);
    }
  }
  // Label a month only when there is room before the next label.
  const months = marks.filter(([w], i) => (i + 1 < marks.length ? marks[i + 1][0] - w >= 3 : weeks - w >= 3))
    .map(([w, name]) => `<text x="${left + w * step}" y="10" class="ax">${name}</text>`).join('');
  const days = ['', 'Mon', '', 'Wed', '', 'Fri', ''].map((t, i) => t ? `<text x="0" y="${top + i * step + 9}" class="ax">${t}</text>` : '').join('');
  const W = left + weeks * step, H = top + 7 * step;
  host.innerHTML = `<svg class="cal" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Problems per day over the last year">${months}${days}${rects}</svg>`;
  bindTips(host, s => esc(s));
}

// ---------------------------------------------------------------------------
// Rating colors (1 = worst ... 5 = best)
export function ratingColors() {
  return { 1: css('--r1'), 2: css('--r2'), 3: css('--r3'), 4: css('--r4'), 5: css('--r5'), empty: css('--cell-empty') };
}

// Exact problem grid on a canvas. getCell(x, y) -> null | { rating, estimated, html }
export function problemGrid(host, { rows, cols, rowLabel, colLabel, getCell }) {
  const colors = ratingColors();
  const avail = Math.max(300, host.clientWidth - 60);
  const stepX = Math.max(5, Math.min(18, Math.floor(avail / cols.length)));
  // With few rows (e.g. multipliers 2-12) make rows taller so they're easy to read.
  const stepY = rows.length <= 30 ? Math.max(stepX, Math.min(18, Math.floor(240 / rows.length))) : stepX;
  const cellW = stepX > 7 ? stepX - 1 : stepX, cellH = stepY > 7 ? stepY - 1 : stepY;
  const left = 36, top = 22, right = 18;
  const W = left + cols.length * stepX + right, H = top + rows.length * stepY;
  const dpr = window.devicePixelRatio || 1;
  host.innerHTML = `<div class="gridlabel">${esc(colLabel)} &rarr;</div><canvas></canvas><div class="gridlabel">&uarr; ${esc(rowLabel)}</div>`;
  const cv = host.querySelector('canvas');
  cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.font = `10px ${css('--font-num') || 'monospace'}`;
  ctx.fillStyle = css('--ink-2');
  ctx.textBaseline = 'middle';
  const every = n => n > 40 ? 10 : n > 15 ? 5 : 1;
  const ce = every(cols.length), re = every(rows.length);
  ctx.textAlign = 'center';
  cols.forEach((v, j) => { if (j === 0 || Number(v) % ce === 0) ctx.fillText(String(v), left + j * stepX + cellW / 2, 10); });
  ctx.textAlign = 'right';
  rows.forEach((v, i) => { if (i === 0 || Number(v) % re === 0) ctx.fillText(String(v), left - 6, top + i * stepY + cellH / 2); });
  const cells = rows.map(x => cols.map(y => getCell(x, y)));
  for (let i = 0; i < rows.length; i++) {
    for (let j = 0; j < cols.length; j++) {
      const c = cells[i][j];
      ctx.globalAlpha = 1;
      if (!c) { ctx.fillStyle = colors.empty; }
      else { ctx.fillStyle = colors[c.rating]; if (c.estimated) ctx.globalAlpha = 0.38; }
      ctx.fillRect(left + j * stepX, top + i * stepY, cellW, cellH);
    }
  }
  ctx.globalAlpha = 1;
  cv.addEventListener('pointermove', e => {
    const r = cv.getBoundingClientRect();
    const j = Math.floor((e.clientX - r.left - left) / stepX), i = Math.floor((e.clientY - r.top - top) / stepY);
    if (i < 0 || j < 0 || i >= rows.length || j >= cols.length) return hideTip();
    const c = cells[i][j];
    showTip(c ? c.html : `<b>${esc(String(rows[i]))}, ${esc(String(cols[j]))}</b><br>No data`, e);
  });
  cv.addEventListener('pointerleave', hideTip);
}

// Small summary grid (10x10 or rows x 10) as SVG.
export function summaryGrid(host, s, html) {
  const step = 24, cell = 22, left = 30, top = 18;
  const W = left + s.cols.length * step, H = top + s.rows.length * step;
  let g = '';
  s.cols.forEach((c, j) => { g += `<text x="${left + j * step + cell / 2}" y="11" class="ax" text-anchor="middle">${c}</text>`; });
  s.rows.forEach((r, i) => {
    g += `<text x="${left - 6}" y="${top + i * step + cell / 2 + 3.5}" class="ax" text-anchor="end">${r}</text>`;
    s.cols.forEach((c, j) => {
      const e = s.cells.get(r + '|' + c);
      const cls = e ? 'r' + s.rating(e) : 'empty';
      g += `<rect x="${left + j * step}" y="${top + i * step}" width="${cell}" height="${cell}" rx="2" class="${cls}" data-tip="${r}|${c}"/>`;
    });
  });
  host.innerHTML = `<div class="gridlabel">${esc(s.colsLabel)} &rarr;</div><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${g}</svg><div class="gridlabel">&uarr; ${esc(s.rowsLabel)}</div>`;
  bindTips(host, key => {
    const [r, c] = key.split('|');
    const e = s.cells.get(key);
    return e ? html(r, c, e) : `<b>${esc(r)}, ${esc(c)}</b><br>No data`;
  });
}

// ---------------------------------------------------------------------------
// Line / dot chart. series: [{ name, cls, points: [{x (index), y, html}] , line: bool, dots: bool }]
export function lineChart(host, { series, yFmt, xCount, height = 220, empty }) {
  const all = series.flatMap(s => s.points);
  if (!all.length) { host.innerHTML = `<p class="empty">${esc(empty)}</p>`; return; }
  const W = Math.max(320, host.clientWidth), H = height;
  const padL = 46, padR = 12, padT = 12, padB = 24;
  const maxY = Math.max(...all.map(p => p.y)) * 1.08 || 1;
  const n = Math.max(1, xCount - 1);
  const X = i => xCount <= 1 ? padL + (W - padL - padR) / 2 : padL + (i / n) * (W - padL - padR);
  const Y = v => padT + (1 - v / maxY) * (H - padT - padB);
  let g = '';
  for (let t = 0; t <= 4; t++) {
    const v = (maxY * t) / 4, y = Y(v);
    g += `<line class="grid" x1="${padL}" x2="${W - padR}" y1="${y}" y2="${y}"/>`;
    g += `<text class="ax" x="${padL - 6}" y="${y + 3.5}" text-anchor="end">${esc(yFmt(v))}</text>`;
  }
  g += `<line class="base" x1="${padL}" x2="${W - padR}" y1="${Y(0)}" y2="${Y(0)}"/>`;
  g += `<text class="ax" x="${padL}" y="${H - 6}">oldest</text><text class="ax" x="${W - padR}" y="${H - 6}" text-anchor="end">newest</text>`;
  let tips = [];
  for (const s of series) {
    if (s.line && s.points.length > 1) {
      g += `<path class="line ${s.cls}" d="${s.points.map((p, i) => (i ? 'L' : 'M') + X(p.x).toFixed(1) + ',' + Y(p.y).toFixed(1)).join(' ')}"/>`;
    }
    if (s.dots) for (const p of s.points) {
      tips.push(p.html);
      g += `<circle class="dot ${s.cls}" cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="4"/>`;
      g += `<circle class="hit" cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="9" data-tip="${tips.length - 1}"/>`;
    }
  }
  host.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${g}</svg>`;
  bindTips(host, i => tips[Number(i)]);
}

export function legend(items) {
  return `<div class="legend">${items.map(([cls, label]) => `<span><i class="sw ${cls}"></i>${esc(label)}</span>`).join('')}</div>`;
}
