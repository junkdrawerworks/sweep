// The one-page sheet: every chosen room drawn at one scale on Letter or A4, so a small bedroom looks small beside a
// big kitchen, each with its name, size and area and its walls dimensioned where there's room for the figures; a table
// of the rooms with the total, a scale, and the date. It's laid out once as a list of drawing items in points
// (see js/pdf.js), then drawn as SVG for the screen and the printer, or written as a PDF.

import { fmtLength, fmtArea, fmtSize, INCH } from './units.js';
import { textWidth, pdfBytes } from './pdf.js';
import { bbox, norm, sub } from './geom.js';
import { materials } from './materials.js';

export const PAPER = {
  letter: { w: 612, h: 792, name: 'Letter', css: '8.5in 11in' },
  a4: { w: 595.28, h: 841.89, name: 'A4', css: '210mm 297mm' },
};
const C = { ink: '#1e2638', soft: '#5b6577', mark: '#c8261b', room: '#eef2f0', object: '#dfe5e2', tape: '#f5c400', tapeInk: '#15130a', rule: '#c9d2cf', paper: '#ffffff' };
const MARGIN = 36;
const PT_PER_M = 72 / INCH; // points per metre at full size

// Scales a drawing is usually made at, largest first: an architect's scale in feet and inches, or a metric ratio.
const SCALES = {
  ft: [['1/2', 24], ['3/8', 32], ['1/4', 48], ['3/16', 64], ['1/8', 96], ['3/32', 128], ['1/16', 192], ['1/32', 384]],
  m: [20, 25, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500, 750, 1000].map(n => [null, n]),
};

// The largest usual scale (points per metre) no bigger than s, and how to say it.
export function niceScale(s, units) {
  for (const [frac, n] of SCALES[units === 'm' ? 'm' : 'ft']) {
    if (PT_PER_M / n <= s + 1e-9) return { s: PT_PER_M / n, ratio: n, text: frac ? `${frac}″ = 1′ (1:${n})` : `1:${n}` };
  }
  const n = Math.ceil(PT_PER_M / s);
  return { s: PT_PER_M / n, ratio: n, text: `1:${n}` };
}

// Rows of boxes, left to right, wrapping at the width. Each box: { w, h } in points. Returns where each goes.
function shelves(boxes, width, gap) {
  const rows = [];
  let row = null;
  for (const b of boxes) {
    if (!row || (row.w + gap + b.w > width && row.items.length)) { row = { items: [], w: -gap, h: 0 }; rows.push(row); }
    row.items.push(b);
    row.w += gap + b.w;
    row.h = Math.max(row.h, b.h);
  }
  return { rows, h: rows.reduce((s, r) => s + r.h, 0) + gap * Math.max(0, rows.length - 1), w: Math.max(0, ...rows.map(r => r.w)) };
}

const LABEL_H = 25; // a room's name and size above its drawing
// At a scale s (points per metre): how thick walls are drawn, how big the figures on them are, and the room left round
// a drawing for those figures.
const wallW = s => Math.max(1, Math.min(3.5, 0.1 * s));
const figSize = s => Math.max(6.5, Math.min(10, s * 0.13));
const dimPad = s => 2 * wallW(s) + 1.45 * figSize(s) + 1;

// rooms: [{ name, plan, ceiling? }]. o: { paper, units, title, date, withMaterials, waste }
export function layoutSheet(rooms, o = {}) {
  const paper = PAPER[o.paper] || PAPER.letter;
  const units = o.units === 'm' ? 'm' : 'ft';
  const W = paper.w, H = paper.h;
  const items = [];
  const text = (x, y, s, size, extra = {}) => items.push({ t: 'text', x, y, s, size, fill: C.ink, ...extra });
  items.push({ t: 'rect', x: 0, y: 0, w: W, h: H, fill: C.paper });

  // ---- the tape along the top: real inches (or centimetres) when printed at full size ----
  const tapeY = 20, tapeH = 9;
  items.push({ t: 'rect', x: MARGIN, y: tapeY, w: W - 2 * MARGIN, h: tapeH, fill: C.tape });
  const major = units === 'm' ? 72 / 2.54 : 72, minor = major / (units === 'm' ? 2 : 4);
  for (let k = 0, x = MARGIN; x <= W - MARGIN + 0.01; k++, x = MARGIN + k * minor) {
    const big = Math.abs(((x - MARGIN) / major) - Math.round((x - MARGIN) / major)) < 1e-6;
    items.push({ t: 'line', a: [x, tapeY], b: [x, tapeY + (big ? tapeH * 0.75 : tapeH * 0.42)], stroke: C.tapeInk, width: big ? 0.8 : 0.5 });
  }

  // ---- title ----
  const title = (o.title || 'Floor plan').slice(0, 60);
  text(MARGIN, 56, title, 18, { bold: true });
  const total = rooms.reduce((s, r) => s + r.plan.area, 0);
  const n = rooms.length;
  text(MARGIN, 71, [o.date, `${n} ${n === 1 ? 'room' : 'rooms'}`, `${fmtArea(total, units)} of floor inside the walls`].filter(Boolean).join('  ·  '), 9, { fill: C.soft });

  // ---- the table and notes at the foot, measured first so the drawings get the rest ----
  const mats = rooms.map(r => materials(r.plan, { ceiling: r.ceiling, waste: o.waste ?? 0.1 }));
  const head = ['Room', 'Size', 'Area'];
  const waste = Math.round((o.waste ?? 0.1) * 100);
  if (o.withMaterials) head.push(waste ? `Flooring +${waste}%` : 'Flooring', 'Baseboard', 'Walls');
  const rows = rooms.map((r, i) => {
    const row = [r.name, fmtSize(r.plan.box.w, r.plan.box.h, units), fmtArea(r.plan.area, units)];
    if (o.withMaterials) row.push(fmtArea(mats[i].flooring, units), fmtLength(mats[i].baseboard, units), fmtArea(mats[i].walls, units));
    return row;
  });
  const sumRow = ['Total', '', fmtArea(total, units)];
  if (o.withMaterials) sumRow.push(fmtArea(mats.reduce((s, m) => s + m.flooring, 0), units), fmtLength(mats.reduce((s, m) => s + m.baseboard, 0), units), fmtArea(mats.reduce((s, m) => s + m.walls, 0), units));
  let fs = 8.5;
  const colW = () => head.map((h, c) => Math.max(textWidth(h, fs, true), ...rows.map(r => textWidth(r[c], fs)), textWidth(sumRow[c], fs, true)));
  let widths = colW();
  const avail = W - 2 * MARGIN;
  while (widths.reduce((s, w) => s + w, 0) + 14 * (head.length - 1) > avail && fs > 6) { fs -= 0.5; widths = colW(); }
  const rowH = fs * 1.55;
  const notes = [
    'Areas are each room’s floor inside its walls, not the house’s square footage, which is measured to the outside walls.',
  ];
  if (o.withMaterials) notes.push(`Flooring${waste ? ` includes ${waste}% for waste` : ' has no allowance for waste'}. Baseboard and walls leave out every opening; walls are at each room’s ceiling height.`);
  notes.push(`Printed at full size (100%, Actual size), the tape along the top is marked in ${units === 'm' ? 'centimetres' : 'inches'}.`);
  const tableH = rowH * (rows.length + 2) + 4;
  const notesH = notes.length * 10;
  const scaleH = 22;
  const footTop = H - MARGIN - scaleH - notesH - 6 - tableH;

  // ---- the drawings: one scale for all, as large as fits ----
  const top = 86, areaH = footTop - 12 - top, areaW = avail;
  const plans = rooms.map((r, i) => {
    const pts = r.plan.outline.concat(r.plan.objects.flat());
    return { i, r, b: bbox(pts), label: Math.max(textWidth(r.name, 10, true), textWidth(meta(r.plan, units), 8)) };
  });
  const box = (p, s) => ({ p, w: Math.max(p.b.w * s + 2 * dimPad(s), p.label), h: LABEL_H + p.b.h * s + 2 * dimPad(s) });
  const order = plans.slice().sort((a, b) => b.b.h - a.b.h || b.b.w - a.b.w);
  const gap = 14;
  const fits = s => {
    const L = shelves(order.map(p => box(p, s)), areaW, gap);
    return L.h <= areaH && L.w <= areaW + 1e-6;
  };
  let lo = 0, hi = PT_PER_M / 10; // nothing bigger than 1:10
  for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; }
  const scale = niceScale(Math.max(lo, 1e-6), units);
  const s = scale.s;
  const L = shelves(order.map(p => box(p, s)), areaW, gap);
  let y = top + Math.max(0, (areaH - L.h) / 2);
  for (const row of L.rows) {
    let x = MARGIN + (areaW - row.w) / 2;
    for (const bx of row.items) {
      drawRoom(items, bx.p, s, x, y + (row.h - bx.h) / 2, bx.w, units);
      x += bx.w + gap;
    }
    y += row.h + gap;
  }

  // ---- the table ----
  let ty = footTop + fs;
  const xs = [];
  let cx = MARGIN;
  for (const w of widths) { xs.push(cx); cx += w + 14; }
  const cell = (row, yy, bold) => row.forEach((v, c) => {
    if (!v) return;
    if (c === 0) text(xs[c], yy, v, fs, { bold });
    else text(xs[c] + widths[c], yy, v, fs, { bold, anchor: 'end' });
  });
  cell(head, ty, true);
  ty += 4;
  items.push({ t: 'line', a: [MARGIN, ty], b: [W - MARGIN, ty], stroke: C.ink, width: 0.8 });
  for (const row of rows) {
    ty += rowH;
    cell(row, ty);
    items.push({ t: 'line', a: [MARGIN, ty + rowH * 0.35], b: [W - MARGIN, ty + rowH * 0.35], stroke: C.rule, width: 0.4 });
  }
  ty += rowH;
  cell(sumRow, ty, true);
  let ny = ty + 6;
  for (const line of notes) { ny += 10; text(MARGIN, ny, line, 7, { fill: C.soft }); }

  // ---- the scale ----
  const unitM = units === 'm' ? (0.5 * s >= 8 ? 0.5 : 1) : (0.3048 * s >= 6 ? 0.3048 : 1.524);
  const most = Math.floor((W * 0.28) / (unitM * s));
  const divs = [20, 10, 5, 4, 2].find(k => k <= most) || 2;
  const bw = divs * unitM * s, bx = MARGIN, by = H - MARGIN - 8;
  items.push({ t: 'rect', x: bx, y: by - 5, w: bw, h: 10, fill: C.tape });
  for (let k = 0; k <= divs; k++) {
    const xx = bx + k * unitM * s;
    items.push({ t: 'line', a: [xx, by - 5], b: [xx, by - 5 + (k % 2 ? 4 : 7)], stroke: C.tapeInk, width: 0.7 });
  }
  const span = units === 'm' ? `${+(divs * unitM).toFixed(2)} m` : `${Math.round(divs * unitM / 0.3048)} ft`;
  text(bx + bw + 6, by + 3, `${span}   Scale ${scale.text} on ${paper.name}`, 8, { fill: C.soft });
  text(W - MARGIN, by + 3, 'sweep.junkdrawer.works', 8, { fill: C.soft, anchor: 'end' });
  return { width: W, height: H, paper, items, scale, rooms: n, total };
}

function meta(plan, units) { return `${fmtSize(plan.box.w, plan.box.h, units)}  ·  ${fmtArea(plan.area, units)}`; }

// One room in its box: name and size above, the drawing below, figures on the walls with room for them.
function drawRoom(items, p, s, x0, y0, bw, units) {
  const { r, b } = p;
  const plan = r.plan;
  items.push({ t: 'text', x: x0 + bw / 2, y: y0 + 10, s: r.name, size: 10, bold: true, fill: C.ink, anchor: 'middle' });
  items.push({ t: 'text', x: x0 + bw / 2, y: y0 + 20, s: meta(plan, units), size: 8, fill: C.soft, anchor: 'middle' });
  const px = x0 + (bw - b.w * s) / 2, py = y0 + LABEL_H + dimPad(s);
  const X = x => px + (x - b.minx) * s, Y = y => py + (b.maxy - y) * s;
  const P = q => [X(q[0]), Y(q[1])];
  const wall = wallW(s); // drawn wall thickness, outside the measured line
  // walls: a stroke twice the thickness on the measured line, the room drawn over its inner half
  const groups = [];
  for (const e of plan.edges) {
    const g = groups.at(-1);
    if (g && g.kind === e.kind && g.edges.at(-1).b === e.a) g.edges.push(e); else groups.push({ kind: e.kind, edges: [e] });
  }
  if (groups.length > 1 && groups[0].kind === groups.at(-1).kind && groups.at(-1).edges.at(-1).b === groups[0].edges[0].a) {
    groups[0].edges = groups.pop().edges.concat(groups[0].edges);
  }
  const line = g => [g.edges[0].a, ...g.edges.map(e => e.b)].map(P);
  for (const g of groups) if (g.kind === 'wall') items.push({ t: 'poly', pts: line(g), close: false, stroke: C.ink, width: wall * 2, join: 'miter', cap: 'square' });
  items.push({ t: 'poly', pts: plan.outline.map(P), fill: C.room });
  for (const g of groups) if (g.kind === 'inferred') items.push({ t: 'poly', pts: line(g), close: false, stroke: C.soft, width: 0.8, dash: [3, 2.5] });
  for (const op of plan.openings) {
    const u = norm(sub(op.b, op.a));
    const nS = [u[1], u[0]]; // outward, on the page (y down)
    for (const q of [op.a, op.b]) {
      const a = P(q);
      items.push({ t: 'line', a, b: [a[0] + nS[0] * wall * 2.2, a[1] + nS[1] * wall * 2.2], stroke: C.ink, width: 0.8 });
    }
    items.push({ t: 'line', a: P(op.a), b: P(op.b), stroke: C.mark, width: 0.6, dash: [1, 1.5] });
  }
  for (const obj of plan.objects) items.push({ t: 'poly', pts: obj.map(P), fill: C.object, stroke: C.soft, width: 0.5 });
  // the figures: each wall's length outside it, where the wall is long enough on paper to carry them
  const size = figSize(s); // larger figures on a larger drawing
  const placed = [];
  for (const run of plan.runs) {
    const label = fmtLength(run.len, units);
    if (run.len * s < textWidth(label, size) + 8) continue;
    const u = norm(sub(run.b, run.a));
    const nS = [u[1], u[0]], uS = [u[0], -u[1]];
    const A = P(run.a), B = P(run.b);
    const off = wall * 2 + size * 0.85;
    const M = [(A[0] + B[0]) / 2 + nS[0] * off, (A[1] + B[1]) / 2 + nS[1] * off];
    let ang = Math.atan2(uS[1], uS[0]) * 180 / Math.PI;
    if (ang > 90) ang -= 180;
    if (ang <= -90) ang += 180;
    const a = ang * Math.PI / 180;
    // two figures that would overlap (at an L's inside corner, at a small scale): the second is left off
    const hw = textWidth(label, size) / 2 + 1, hh = size * 0.6;
    const ext = [Math.abs(Math.cos(a)) * hw + Math.abs(Math.sin(a)) * hh, Math.abs(Math.sin(a)) * hw + Math.abs(Math.cos(a)) * hh];
    if (placed.some(q => Math.abs(q.M[0] - M[0]) < q.ext[0] + ext[0] && Math.abs(q.M[1] - M[1]) < q.ext[1] + ext[1])) continue;
    placed.push({ M, ext });
    // centred on M: the baseline sits a third of the size below the middle, along the text's own down
    const base = [M[0] - Math.sin(a) * size * 0.35, M[1] + Math.cos(a) * size * 0.35];
    items.push({ t: 'text', x: base[0], y: base[1], s: label, size, fill: C.ink, anchor: 'middle', angle: ang });
  }
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const f = v => String(Math.round(v * 100) / 100);

// The sheet as SVG, for the screen and the printer: the page's size in real units, so it prints at scale.
export function sheetSvg(layout, { font = "'Barlow Semi Condensed', 'Barlow', Helvetica, Arial, sans-serif" } = {}) {
  const { width: W, height: H } = layout;
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(W)} ${f(H)}" font-family="${esc(font)}" role="img" aria-label="The sheet: ${esc(String(layout.rooms))} rooms at ${esc(layout.scale.text)}">`];
  const pen = it => `stroke="${it.stroke}" stroke-width="${f(it.width ?? 1)}"${it.dash ? ` stroke-dasharray="${it.dash.map(f).join(' ')}"` : ''}${it.cap ? ` stroke-linecap="${it.cap}"` : ''}${it.join ? ` stroke-linejoin="${it.join}"` : ''}`;
  for (const it of layout.items) {
    if (it.t === 'rect') out.push(`<rect x="${f(it.x)}" y="${f(it.y)}" width="${f(it.w)}" height="${f(it.h)}" fill="${it.fill || 'none'}"${it.stroke ? ` ${pen(it)}` : ''}/>`);
    else if (it.t === 'line') out.push(`<line x1="${f(it.a[0])}" y1="${f(it.a[1])}" x2="${f(it.b[0])}" y2="${f(it.b[1])}" ${pen(it)}/>`);
    else if (it.t === 'poly') {
      const pts = it.pts.map(p => `${f(p[0])},${f(p[1])}`).join(' ');
      out.push(`<${it.close === false ? 'polyline' : 'polygon'} points="${pts}" fill="${it.fill || 'none'}"${it.stroke ? ` ${pen(it)}` : ''}/>`);
    } else if (it.t === 'text') {
      const anchor = it.anchor && it.anchor !== 'start' ? ` text-anchor="${it.anchor}"` : '';
      const turn = it.angle ? ` transform="rotate(${f(it.angle)} ${f(it.x)} ${f(it.y)})"` : '';
      out.push(`<text x="${f(it.x)}" y="${f(it.y)}" font-size="${f(it.size)}"${it.bold ? ' font-weight="700"' : ''} fill="${it.fill}"${anchor}${turn}>${esc(it.s)}</text>`);
    }
  }
  out.push('</svg>');
  return out.join('');
}

// The sheet as a PDF file's bytes.
export function sheetPdf(layout, title = 'Floor plan') {
  return pdfBytes([{ width: layout.width, height: layout.height, items: layout.items }], { title });
}
