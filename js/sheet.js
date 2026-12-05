// The one-page sheet: every chosen room drawn at one scale on Letter or A4, so a small bedroom looks small beside a
// big kitchen, each with its name, size and area and its walls dimensioned where there's room for the figures; a table
// of the rooms with the total, a scale, and the date. It's laid out once as a list of drawing items in points
// (see js/pdf.js), then drawn as SVG for the screen and the printer, or written as a PDF. A whole floor goes on a sheet
// the same way, as one drawing with its rooms in place, with the floor's overall size and the outside-wall estimate.

import { fmtLength, fmtArea, fmtSize, INCH } from './units.js';
import { textWidth, pdfBytes } from './pdf.js';
import { bbox, norm, sub } from './geom.js';
import { labelSpot } from './render.js';
import { corners } from './furniture.js';
import { materials, WINDOW } from './materials.js';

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
  const F = o.floor; // a whole floor: { name, box, outside, inner, outer }
  text(MARGIN, 71, [o.date, `${n} ${n === 1 ? 'room' : 'rooms'}`, `${fmtArea(total, units)} of floor inside the walls`,
    F ? `about ${fmtArea(F.outside, units)} to the outside walls` : ''].filter(Boolean).join('  ·  '), 9, { fill: C.soft });

  // ---- the table and notes at the foot, measured first so the drawings get the rest ----
  const mats = rooms.map(r => materials(r.plan, { ceiling: r.ceiling, waste: o.waste ?? 0.1, windowHeight: WINDOW[units] })); // as the plan screen has them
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
  if (F) notes.push(...estimateNote(F, units));
  const windows = mats.some(m => m.windows);
  if (o.withMaterials) notes.push(`Flooring${waste ? ` includes ${waste}% for waste` : ' has no allowance for waste'}. Baseboard and walls leave out every ${windows ? 'door and opening; windows marked by hand keep the baseboard and come out of the walls at window height' : 'opening'}; walls are at each room’s ceiling height.`);
  notes.push(`Printed at full size (100%, Actual size), the tape along the top is marked in ${units === 'm' ? 'centimetres' : 'inches'}.`);
  // long notes wrap to the page's width
  for (let k = 0; k < notes.length; k++) {
    if (textWidth(notes[k], 7) <= avail) continue;
    const words = notes[k].split(' ');
    let line = '';
    while (words.length && textWidth(`${line} ${words[0]}`.trim(), 7) <= avail) line = `${line} ${words.shift()}`.trim();
    notes.splice(k, 1, line, words.join(' '));
  }
  const tableH = rowH * (rows.length + 2) + 4;
  const notesH = notes.length * 10;
  const scaleH = 22;
  const footTop = H - MARGIN - scaleH - notesH - 6 - tableH;

  // ---- the drawings: one scale for all, as large as fits ----
  const top = 86, areaH = footTop - 12 - top, areaW = avail;
  // what's drawn: each room on its own, or the floor as one drawing of all its rooms in place
  const blocks = F
    ? [{ name: o.title && o.title !== F.name ? F.name : 'Whole floor', meta: `${fmtSize(F.box.w, F.box.h, units)} overall  ·  ${fmtArea(total, units)} inside the walls`, parts: rooms.map(r => r.plan), names: rooms.map(r => r.name), floor: true }]
    : rooms.map(r => ({ name: r.name, meta: meta(r.plan, units), parts: [r.plan] }));
  const plans = blocks.map((r, i) => {
    const pts = r.parts.flatMap(p => p.outline.concat(p.objects.flat(), (p.furniture || []).flatMap(corners)));
    return { i, r, b: bbox(pts), label: Math.max(textWidth(r.name, 10, true), textWidth(r.meta, 8)) };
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
  return { width: W, height: H, paper, items, scale, rooms: n, total, floor: !!F };
}

function meta(plan, units) { return `${fmtSize(plan.box.w, plan.box.h, units)}  ·  ${fmtArea(plan.area, units)}`; }

// One drawing in its box (a room, or a floor's rooms in place): name and size above, the drawing below, figures on the
// walls with room for them (outside a room's walls, or inside each room on a floor, where neighbours would cover them).
function drawRoom(items, p, s, x0, y0, bw, units) {
  const { r, b } = p;
  items.push({ t: 'text', x: x0 + bw / 2, y: y0 + 10, s: r.name, size: 10, bold: true, fill: C.ink, anchor: 'middle' });
  items.push({ t: 'text', x: x0 + bw / 2, y: y0 + 20, s: r.meta, size: 8, fill: C.soft, anchor: 'middle' });
  const px = x0 + (bw - b.w * s) / 2, py = y0 + LABEL_H + dimPad(s);
  const X = x => px + (x - b.minx) * s, Y = y => py + (b.maxy - y) * s;
  const P = q => [X(q[0]), Y(q[1])];
  const wall = wallW(s); // drawn wall thickness, outside the measured line
  // walls: a stroke twice the thickness on the measured line, the rooms drawn over its inner half
  const groupsOf = plan => {
    const groups = [];
    for (const e of plan.edges) {
      const g = groups.at(-1);
      if (g && g.kind === e.kind && g.edges.at(-1).b === e.a) g.edges.push(e); else groups.push({ kind: e.kind, edges: [e] });
    }
    if (groups.length > 1 && groups[0].kind === groups.at(-1).kind && groups.at(-1).edges.at(-1).b === groups[0].edges[0].a) {
      groups[0].edges = groups.pop().edges.concat(groups[0].edges);
    }
    return groups;
  };
  const all = r.parts.map(groupsOf);
  const line = g => [g.edges[0].a, ...g.edges.map(e => e.b)].map(P);
  for (const groups of all) for (const g of groups) if (g.kind === 'wall') items.push({ t: 'poly', pts: line(g), close: false, stroke: C.ink, width: wall * 2, join: 'miter', cap: 'square' });
  for (const plan of r.parts) items.push({ t: 'poly', pts: plan.outline.map(P), fill: C.room });
  for (const groups of all) for (const g of groups) if (g.kind === 'inferred') items.push({ t: 'poly', pts: line(g), close: false, stroke: C.soft, width: 0.8, dash: [3, 2.5] });
  for (const plan of r.parts) for (const op of plan.openings) {
    const u = norm(sub(op.b, op.a));
    const nS = [u[1], u[0]]; // outward, on the page (y down)
    const A = P(op.a), B = P(op.b);
    for (const a of [A, B]) items.push({ t: 'line', a, b: [a[0] + nS[0] * wall * 2.2, a[1] + nS[1] * wall * 2.2], stroke: C.ink, width: 0.8 });
    if (op.kind === 'door') {
      // the leaf open square into the room, and its swing, as short straight steps (a PDF here draws lines only)
      const w = op.width * s, leaf = [A[0] - nS[0] * w, A[1] - nS[1] * w];
      items.push({ t: 'line', a: A, b: leaf, stroke: C.ink, width: 0.7 });
      const a0 = Math.atan2(leaf[1] - A[1], leaf[0] - A[0]);
      let a1 = Math.atan2(B[1] - A[1], B[0] - A[0]);
      while (a1 - a0 > Math.PI) a1 -= 2 * Math.PI;
      while (a0 - a1 > Math.PI) a1 += 2 * Math.PI;
      const arc = [];
      for (let k = 0; k <= 12; k++) { const t = a0 + ((a1 - a0) * k) / 12; arc.push([A[0] + Math.cos(t) * w, A[1] + Math.sin(t) * w]); }
      items.push({ t: 'poly', pts: arc, close: false, stroke: C.soft, width: 0.5, dash: [1.5, 1.5] });
    } else if (op.kind === 'window') {
      for (const k of [0, 0.5, 1]) items.push({ t: 'line', a: [A[0] + nS[0] * wall * 2 * k, A[1] + nS[1] * wall * 2 * k], b: [B[0] + nS[0] * wall * 2 * k, B[1] + nS[1] * wall * 2 * k], stroke: C.ink, width: k === 0.5 ? 0.4 : 0.6 });
    } else items.push({ t: 'line', a: A, b: B, stroke: C.mark, width: 0.6, dash: [1, 1.5] });
  }
  for (const plan of r.parts) for (const obj of plan.objects) items.push({ t: 'poly', pts: obj.map(P), fill: C.object, stroke: C.soft, width: 0.5 });
  const pieces = r.parts.flatMap(plan => plan.furniture || []).sort((a, q) => (q.flat ? 1 : 0) - (a.flat ? 1 : 0));
  for (const f of pieces) {
    const c = corners(f).map(P);
    items.push(f.flat ? { t: 'poly', pts: c, stroke: C.soft, width: 0.5, dash: [2, 1.5] } : { t: 'poly', pts: c, fill: C.paper, stroke: C.ink, width: 0.6 });
    const size = Math.max(5, Math.min(7, (Math.max(f.w, f.d) * s) / Math.max(3, f.name.length * 0.6)));
    if (Math.min(f.w, f.d) * s >= size + 2) {
      const m = [(c[0][0] + c[2][0]) / 2, (c[0][1] + c[2][1]) / 2];
      let ang = -(f.rot || 0) + (f.d > f.w * 1.15 ? -90 : 0);
      ang = ((ang + 540) % 360) - 180;
      if (ang > 90) ang -= 180;
      if (ang <= -90) ang += 180;
      const a = ang * Math.PI / 180;
      items.push({ t: 'text', x: m[0] - Math.sin(a) * size * 0.35, y: m[1] + Math.cos(a) * size * 0.35, s: f.name, size, fill: f.flat ? C.soft : C.ink, anchor: 'middle', angle: ang });
    }
  }
  // a floor's rooms, each named in its middle
  if (r.floor) r.parts.forEach((plan, k) => {
    const c = P(labelSpot(plan.outline));
    const bx = bbox(plan.outline);
    const size = Math.max(5.5, Math.min(9, (Math.min(bx.w, bx.h) * s) / 5));
    items.push({ t: 'text', x: c[0], y: c[1], s: r.names[k], size, bold: true, fill: C.ink, anchor: 'middle' });
  });
  // the figures: each wall's length beside it, where the wall is long enough on paper to carry them
  const size = figSize(s); // larger figures on a larger drawing
  const placed = [];
  for (const plan of r.parts) for (const run of plan.runs) {
    const label = fmtLength(run.len, units);
    if (run.len * s < textWidth(label, size) + 8) continue;
    const u = norm(sub(run.b, run.a));
    const nS = [u[1], u[0]], uS = [u[0], -u[1]];
    const A = P(run.a), B = P(run.b);
    const off = r.floor ? -(wall + size * 0.85) : wall * 2 + size * 0.85;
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
    items.push({ t: 'text', x: base[0], y: base[1], s: label, size, fill: r.floor ? C.soft : C.ink, anchor: 'middle', angle: ang });
  }
}

// What the outside-wall figure is, in two lines: how it's estimated, and what a listing goes by instead.
export function estimateNote(F, units) {
  return [
    `Outside walls (estimate): each room grown by half a ${fmtThin(F.inner, units)} inside wall and joined, plus a ${fmtThin(F.outer, units)} outside wall round the edge. Space no room was measured in isn’t counted.`,
    'A listing’s square footage comes from the public record (the county’s assessment), not from this.',
  ];
}

// A wall's thickness, to the half inch or the centimetre.
export function fmtThin(m, units) {
  if (units === 'm') return `${Math.round(m * 100)} cm`;
  const half = Math.round(m / INCH * 2) / 2;
  const whole = Math.floor(half);
  return `${whole || ''}${half - whole ? '½' : ''}″`;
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
