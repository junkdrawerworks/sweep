// Drawing a plan as SVG (on screen, and for the image and drawing exports) and the live radar view on a canvas.

import { bbox, norm, sub, rotate } from './geom.js';
import { fmtLength, fmtArea, fmtSize } from './units.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const f1 = v => (Math.round(v * 10) / 10).toString();

// On screen the colours come from the page's own tokens; exports pass plain colours.
export const SCREEN = {
  paper: 'var(--paper)', room: 'var(--room)', wall: 'var(--ink)', soft: 'var(--ink-2)', mark: 'var(--mark)',
  object: 'var(--object)', points: 'var(--ink-2)', tape: 'var(--tape)', tapeInk: 'var(--tape-ink)', piece: 'var(--panel)',
};
export const PRINT = {
  paper: '#ffffff', room: '#f2f5f3', wall: '#1e2638', soft: '#5b6577', mark: '#c8261b',
  object: '#dfe5e2', points: '#8a93a3', tape: '#f5c400', tapeInk: '#15130a', piece: '#ffffff',
};

const OPENING_WORD = { opening: 'opening', door: 'door', window: 'window' };

// Each drawing's hatch pattern gets its own id: a page can hold several drawings, and a url(#id) that found one inside
// a hidden screen would draw nothing.
let drawings = 0;

// plan: from makePlan. o: { width, height, units, colors, points, highlight, title, date, fontCss, font, frame, edge,
// piece, clear } (frame: { ox, oy, s } to keep the drawing still; edge: the edge being fixed; piece and clear: the piece
// of furniture being moved and its clear space)
export function planSvg(plan, o) {
  const hatch = `hatch${++drawings}`;
  const W = o.width, H = o.height;
  const C = o.colors || SCREEN;
  const font = o.font || "'Barlow Semi Condensed', 'Barlow', system-ui, sans-serif";
  const units = o.units || 'ft';
  const P = plan.outline;
  if (!P || P.length < 3) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"></svg>`;
  const fs = o.fontSize || Math.max(11, Math.min(17, Math.min(W, H) / 34));
  const titleH = o.title ? fs * 5 : 0;
  const footH = o.title ? fs * 3 : 0;
  const margin = fs * 3.4;
  const b = bbox(P.concat(plan.objects.flat(), [plan.lidar]));
  let s = Math.min((W - 2 * margin) / Math.max(b.w, 0.5), (H - 2 * margin - titleH - footH) / Math.max(b.h, 0.5));
  let ox = (W - b.w * s) / 2 - b.minx * s;
  let oy = titleH + (H - titleH - footH - b.h * s) / 2 + b.maxy * s;
  if (o.frame) ({ ox, oy, s } = o.frame); // kept still while something is dragged
  const X = x => ox + x * s, Y = y => oy - y * s;
  const wall = Math.max(3, Math.min(9, s * 0.11)); // drawn wall thickness, outside the measured surface
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${esc(font)}" role="img" data-frame="${f1(ox)},${f1(oy)},${s.toFixed(4)}">`);
  if (o.fontCss) out.push(`<style>${o.fontCss}</style>`);
  out.push(`<defs><pattern id="${hatch}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" style="stroke:${C.soft};stroke-width:1;stroke-opacity:.45"/></pattern></defs>`);
  if (o.background) out.push(`<rect width="${W}" height="${H}" style="fill:${C.paper}"/>`);

  body(out, [plan], { X, Y, s, C, hatch, wall, fs, units, o });
  if (o.points && plan.points.length) {
    let d = '';
    for (const p of plan.points) d += `M${f1(X(p[0]))} ${f1(Y(p[1]))}h0`;
    out.push(`<path d="${d}" style="stroke:${C.points};stroke-width:2;stroke-linecap:round;stroke-opacity:.55;fill:none"/>`);
  }
  // where the lidar stood
  const lx = X(plan.lidar[0]), ly = Y(plan.lidar[1]);
  out.push(`<g style="stroke:${C.mark};stroke-width:1.4;fill:none"><circle cx="${f1(lx)}" cy="${f1(ly)}" r="5"/><line x1="${f1(lx - 9)}" y1="${f1(ly)}" x2="${f1(lx + 9)}" y2="${f1(ly)}"/><line x1="${f1(lx)}" y1="${f1(ly - 9)}" x2="${f1(lx)}" y2="${f1(ly + 9)}"/></g>`);

  // dimensions: each straight run of the outline, outside it, architects' ticks at the ends
  plan.runs.forEach((r, i) => {
    if (r.len < 0.4) return;
    const u = norm(sub(r.b, r.a));
    const nS = [u[1], u[0]]; // outward normal, in screen coordinates (y flipped)
    const uS = [u[0], -u[1]];
    const D = wall * 2 + fs * 1.15;
    const A = [X(r.a[0]), Y(r.a[1])], B = [X(r.b[0]), Y(r.b[1])];
    const A2 = [A[0] + nS[0] * D, A[1] + nS[1] * D], B2 = [B[0] + nS[0] * D, B[1] + nS[1] * D];
    const hot = i === o.highlight;
    const col = hot ? C.mark : C.soft;
    const ext = (p, q) => `<line x1="${f1(p[0] + nS[0] * (wall * 2 + 3))}" y1="${f1(p[1] + nS[1] * (wall * 2 + 3))}" x2="${f1(q[0] + nS[0] * 4)}" y2="${f1(q[1] + nS[1] * 4)}"/>`;
    const k = fs * 0.42;
    const tick = p => `<line x1="${f1(p[0] - (uS[0] + nS[0]) * k)}" y1="${f1(p[1] - (uS[1] + nS[1]) * k)}" x2="${f1(p[0] + (uS[0] + nS[0]) * k)}" y2="${f1(p[1] + (uS[1] + nS[1]) * k)}" style="stroke-width:1.6"/>`;
    out.push(`<g style="stroke:${col};stroke-width:1" data-run="${i}">${ext(A, A2)}${ext(B, B2)}<line x1="${f1(A2[0])}" y1="${f1(A2[1])}" x2="${f1(B2[0])}" y2="${f1(B2[1])}"/>${tick(A2)}${tick(B2)}</g>`);
    let ang = Math.atan2(uS[1], uS[0]) * 180 / Math.PI;
    if (ang > 90) ang -= 180;
    if (ang <= -90) ang += 180;
    const M = [(A2[0] + B2[0]) / 2, (A2[1] + B2[1]) / 2];
    out.push(`<text x="${f1(M[0])}" y="${f1(M[1])}" transform="rotate(${f1(ang)} ${f1(M[0])} ${f1(M[1])})" text-anchor="middle" dominant-baseline="central" style="font-size:${f1(fs)}px;font-weight:600;fill:${hot ? C.mark : C.wall};stroke:${C.paper};stroke-width:5;paint-order:stroke;font-variant-numeric:tabular-nums" data-run="${i}">${esc(fmtLength(r.len, units))}</text>`);
    // the openings in this run, labelled inside the room (a door's label clears its swing)
    for (const op of r.openings) {
      if (op.width < 0.25) continue;
      const k = op.kind === 'door' ? Math.max(1, (op.width * s) / fs + 0.6) : 1;
      const m = [(X(op.a[0]) + X(op.b[0])) / 2 - nS[0] * fs * k, (Y(op.a[1]) + Y(op.b[1])) / 2 - nS[1] * fs * k];
      out.push(`<text x="${f1(m[0])}" y="${f1(m[1])}" transform="rotate(${f1(ang)} ${f1(m[0])} ${f1(m[1])})" text-anchor="middle" dominant-baseline="central" style="font-size:${f1(fs * 0.82)}px;font-weight:600;fill:${C.mark};stroke:${C.room};stroke-width:4;paint-order:stroke">${esc(fmtLength(op.width, units))} ${OPENING_WORD[op.kind] || 'opening'}</text>`);
    }
  });

  if (o.title) {
    out.push(`<text x="${f1(margin * 0.6)}" y="${f1(fs * 2.2)}" style="font-size:${f1(fs * 1.9)}px;font-weight:700;fill:${C.wall}">${esc(o.title)}</text>`);
    out.push(`<text x="${f1(margin * 0.6)}" y="${f1(fs * 3.9)}" style="font-size:${f1(fs * 1.1)}px;font-weight:600;fill:${C.soft}">${esc(fmtSize(plan.box.w, plan.box.h, units))}   ${esc(fmtArea(plan.area, units))}</text>`);
    // a tape for scale: one foot (or 25 cm) per division
    const unitM = units === 'm' ? 0.25 : 0.3048;
    const divs = Math.max(2, Math.min(10, Math.floor((W * 0.32) / (unitM * s))));
    const tw = divs * unitM * s, tx = margin * 0.6, ty = H - fs * 2.2;
    out.push(`<rect x="${f1(tx)}" y="${f1(ty - fs * 0.6)}" width="${f1(tw)}" height="${f1(fs * 1.2)}" rx="2" style="fill:${C.tape}"/>`);
    for (let k = 0; k <= divs; k++) {
      const x = tx + k * unitM * s;
      out.push(`<line x1="${f1(x)}" y1="${f1(ty - fs * 0.6)}" x2="${f1(x)}" y2="${f1(ty - fs * 0.6 + (k % 4 === 0 ? fs * 0.75 : fs * 0.45))}" style="stroke:${C.tapeInk};stroke-width:1.2"/>`);
    }
    const label = units === 'm' ? `${(divs * unitM).toFixed(2).replace(/\.?0+$/, '')} m` : `${divs} ft`;
    out.push(`<text x="${f1(tx + tw + fs * 0.6)}" y="${f1(ty)}" dominant-baseline="central" style="font-size:${f1(fs * 0.9)}px;font-weight:600;fill:${C.soft}">${esc(label)}</text>`);
    if (o.date) out.push(`<text x="${f1(W - margin * 0.6)}" y="${f1(ty)}" text-anchor="end" dominant-baseline="central" style="font-size:${f1(fs * 0.85)}px;fill:${C.soft}">${esc(o.date)}</text>`);
  }
  out.push('</svg>');
  return out.join('');
}

// What every drawing of rooms has, for one room (the plan screen) or several (a floor): the walls of all of them first,
// then their floors over the walls' inner halves, so a room never covers a neighbour's wall; then the guessed walls,
// the openings (a door with its swing, a window as glazing lines), the furniture Sweep saw (hatched) and the furniture
// placed by hand, the edge being fixed, and the clear space round the piece being moved.
function body(out, plans, { X, Y, s, C, hatch, wall, fs, units, o }) {
  const pt = p => `${f1(X(p[0]))},${f1(Y(p[1]))}`;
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
  const all = plans.map(groupsOf);
  const line = g => [g.edges[0].a, ...g.edges.map(e => e.b)].map(pt).join(' ');
  for (const groups of all) for (const g of groups) {
    if (g.kind !== 'wall') continue;
    out.push(`<polyline points="${line(g)}" style="fill:none;stroke:${C.wall};stroke-width:${f1(wall * 2)};stroke-linejoin:miter;stroke-miterlimit:4;stroke-linecap:square"/>`);
  }
  for (const plan of plans) out.push(`<polygon points="${plan.outline.map(pt).join(' ')}" style="fill:${C.room}"/>`);
  for (const groups of all) for (const g of groups) {
    if (g.kind !== 'inferred') continue;
    out.push(`<polyline points="${line(g)}" style="fill:none;stroke:${C.soft};stroke-width:2;stroke-dasharray:6 5"/>`);
  }
  const L = (p, q, style) => `<line x1="${f1(p[0])}" y1="${f1(p[1])}" x2="${f1(q[0])}" y2="${f1(q[1])}" style="${style}"/>`;
  for (const plan of plans) for (const op of plan.openings) {
    const u = norm(sub(op.b, op.a));
    const n = [u[1], -u[0]]; // outward
    const A = [X(op.a[0]), Y(op.a[1])], B = [X(op.b[0]), Y(op.b[1])];
    const nS = [n[0], -n[1]]; // outward, on screen
    for (const q of [A, B]) out.push(L(q, [q[0] + nS[0] * wall * 2.2, q[1] + nS[1] * wall * 2.2], `stroke:${C.wall};stroke-width:2`));
    if (op.kind === 'door') {
      // hinged at its first end, the leaf open square into the room, and its swing
      const w = op.width * s, leaf = [A[0] - nS[0] * w, A[1] - nS[1] * w];
      const sweep = (leaf[0] - A[0]) * (B[1] - A[1]) - (leaf[1] - A[1]) * (B[0] - A[0]) > 0 ? 1 : 0;
      out.push(L(A, leaf, `stroke:${C.wall};stroke-width:1.6`));
      out.push(`<path d="M${f1(leaf[0])} ${f1(leaf[1])}A${f1(w)} ${f1(w)} 0 0 ${sweep} ${f1(B[0])} ${f1(B[1])}" style="fill:none;stroke:${C.soft};stroke-width:1;stroke-dasharray:3 3"/>`);
    } else if (op.kind === 'window') {
      for (const k of [0, 0.5, 1]) out.push(L([A[0] + nS[0] * wall * 2 * k, A[1] + nS[1] * wall * 2 * k], [B[0] + nS[0] * wall * 2 * k, B[1] + nS[1] * wall * 2 * k], `stroke:${C.wall};stroke-width:${k === 0.5 ? 1 : 1.4}`));
    } else {
      out.push(L(A, B, `stroke:${C.mark};stroke-width:1.2;stroke-dasharray:2 3`));
    }
  }
  for (const plan of plans) for (const obj of plan.objects) {
    out.push(`<polygon points="${obj.map(pt).join(' ')}" style="fill:url(#${hatch});stroke:${C.soft};stroke-width:1.2"/>`);
  }
  // furniture placed by hand: rugs first, under the rest
  const pieces = o.pieces || plans.flatMap(plan => plan.furniture || []);
  const order = pieces.map((f, i) => i).sort((a, b) => (pieces[b].flat ? 1 : 0) - (pieces[a].flat ? 1 : 0));
  for (const i of order) {
    const f = pieces[i];
    const c = cornersOf(f).map(p => [X(p[0]), Y(p[1])]);
    const hot = o.piece === i;
    out.push(`<polygon points="${c.map(p => `${f1(p[0])},${f1(p[1])}`).join(' ')}" data-piece="${i}" style="fill:${f.flat ? 'none' : C.piece};fill-opacity:${f.flat ? 0 : 0.92};stroke:${hot ? C.mark : C.wall};stroke-width:${hot ? 2.4 : 1.3}${f.flat ? ';stroke-dasharray:5 4' : ''}"/>`);
    // a line along the front, a little in, so it's clear which way it faces
    const fr = [c[0], c[1]].map(p => [p[0] + (c[3][0] - c[0][0]) * 0.12, p[1] + (c[3][1] - c[0][1]) * 0.12]);
    if (!f.flat) out.push(L(fr[0], fr[1], `stroke:${C.soft};stroke-width:1`));
    const cx = (c[0][0] + c[2][0]) / 2, cy = (c[0][1] + c[2][1]) / 2;
    const across = Math.max(f.w, f.d) * s;
    const size = Math.max(8, Math.min(fs * 0.85, across / Math.max(3, f.name.length * 0.62)));
    let ang = -(f.rot || 0) + (f.d > f.w * 1.15 ? -90 : 0);
    ang = ((ang + 540) % 360) - 180;
    if (ang > 90) ang -= 180;
    if (ang <= -90) ang += 180;
    out.push(`<text x="${f1(cx)}" y="${f1(cy)}" transform="rotate(${f1(ang)} ${f1(cx)} ${f1(cy)})" text-anchor="middle" dominant-baseline="central" style="font-size:${f1(size)}px;font-weight:600;fill:${f.flat ? C.soft : C.wall};pointer-events:none">${esc(f.name)}</text>`);
  }
  // the edge being fixed
  if (o.edge >= 0 && plans[0].edges[o.edge]) {
    const e = plans[0].edges[o.edge];
    out.push(`<line x1="${f1(X(e.a[0]))}" y1="${f1(Y(e.a[1]))}" x2="${f1(X(e.b[0]))}" y2="${f1(Y(e.b[1]))}" style="stroke:${C.mark};stroke-width:${f1(Math.max(5, wall * 1.6))};stroke-linecap:round;stroke-opacity:.75"/>`);
  }
  // the clear space round the piece being moved, straight out from each side
  for (const c of o.clear || []) {
    if (!c.hit || !(c.d >= 0.02)) continue;
    const p = [X(c.from[0]), Y(c.from[1])], q = [X(c.hit[0]), Y(c.hit[1])];
    out.push(L(p, q, `stroke:${C.mark};stroke-width:1.4;stroke-dasharray:4 3`));
    const m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    let ang = Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI;
    if (ang > 90) ang -= 180;
    if (ang <= -90) ang += 180;
    out.push(`<text x="${f1(m[0])}" y="${f1(m[1])}" transform="rotate(${f1(ang)} ${f1(m[0])} ${f1(m[1])})" text-anchor="middle" dominant-baseline="central" style="font-size:${f1(fs * 0.8)}px;font-weight:700;fill:${C.mark};stroke:${C.room};stroke-width:4;paint-order:stroke;font-variant-numeric:tabular-nums">${esc(fmtLength(c.d, units))}</text>`);
  }
}

// A piece of furniture's corners (js/furniture.js keeps the same rule: w across, d deep, turned rot degrees).
function cornersOf(f) {
  const hw = f.w / 2, hd = f.d / 2;
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(p => { const q = rotate(p, f.rot || 0); return [q[0] + f.x, q[1] + f.y]; });
}

// A whole floor: rooms placed together, each named with its area in the middle, its walls' lengths inside it, and the
// floor's overall size outside. rooms: [{ plan, name }] in the floor's frame. o: as planSvg, plus { hot (the outline
// of the room picked), markers: [{ p, on }] (doorways that can be joined), pieces (the furniture, if not the plans'),
// frame, subtitle }.
export function floorSvg(rooms, o) {
  const hatch = `hatch${++drawings}`;
  const W = o.width, H = o.height;
  const C = o.colors || SCREEN;
  const font = o.font || "'Barlow Semi Condensed', 'Barlow', system-ui, sans-serif";
  const units = o.units || 'ft';
  const plans = rooms.map(r => r.plan).filter(p => p.outline && p.outline.length >= 3);
  if (!plans.length) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"></svg>`;
  const fs = o.fontSize || Math.max(11, Math.min(17, Math.min(W, H) / 34));
  const titleH = o.title ? fs * 5 : 0, footH = o.title ? fs * 3 : 0;
  const margin = fs * 3.2;
  const b = bbox(plans.flatMap(p => p.outline));
  let s = Math.min((W - 2 * margin) / Math.max(b.w, 0.5), (H - 2 * margin - titleH - footH) / Math.max(b.h, 0.5));
  let ox = (W - b.w * s) / 2 - b.minx * s;
  let oy = titleH + (H - titleH - footH - b.h * s) / 2 + b.maxy * s;
  if (o.frame) ({ ox, oy, s } = o.frame);
  const X = x => ox + x * s, Y = y => oy - y * s;
  const wall = Math.max(2, Math.min(9, s * 0.11));
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${esc(font)}" role="img" data-frame="${f1(ox)},${f1(oy)},${s.toFixed(4)}">`);
  if (o.fontCss) out.push(`<style>${o.fontCss}</style>`);
  out.push(`<defs><pattern id="${hatch}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" style="stroke:${C.soft};stroke-width:1;stroke-opacity:.45"/></pattern></defs>`);
  if (o.background) out.push(`<rect width="${W}" height="${H}" style="fill:${C.paper}"/>`);
  body(out, plans, { X, Y, s, C, hatch, wall, fs, units, o });
  // the room picked, outlined
  if (o.hot && o.hot.length >= 3) {
    out.push(`<polygon points="${o.hot.map(p => `${f1(X(p[0]))},${f1(Y(p[1]))}`).join(' ')}" style="fill:${C.mark};fill-opacity:.07;stroke:${C.mark};stroke-width:2.5;stroke-dasharray:7 4"/>`);
  }
  const taken = []; // boxes of what's written already, so wall figures don't cover a room's name or a piece of furniture
  for (const f of o.pieces || plans.flatMap(pl => pl.furniture || [])) {
    if (f.flat) continue;
    const c = cornersOf(f).map(q => [X(q[0]), Y(q[1])]), xs = c.map(q => q[0]), ys = c.map(q => q[1]);
    taken.push({ x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2, hw: (Math.max(...xs) - Math.min(...xs)) / 2, hh: (Math.max(...ys) - Math.min(...ys)) / 2 });
  }
  // names and areas
  rooms.forEach(r => {
    const P = r.plan.outline;
    if (!P || P.length < 3) return;
    const c = labelSpot(P);
    const box = bbox(P);
    const size = Math.max(9, Math.min(fs * 1.05, (Math.min(box.w, box.h) * s) / 6));
    taken.push({ x: X(c[0]), y: Y(c[1]) + size * 0.35, hw: Math.max(r.name.length, 7) * size * 0.32 + 4, hh: size * 1.2 });
    out.push(`<text x="${f1(X(c[0]))}" y="${f1(Y(c[1]) - size * 0.2)}" text-anchor="middle" style="font-size:${f1(size)}px;font-weight:700;fill:${C.wall};stroke:${C.room};stroke-width:4;paint-order:stroke">${esc(r.name)}</text>`);
    out.push(`<text x="${f1(X(c[0]))}" y="${f1(Y(c[1]) + size * 0.95)}" text-anchor="middle" style="font-size:${f1(size * 0.82)}px;font-weight:600;fill:${C.soft};stroke:${C.room};stroke-width:4;paint-order:stroke;font-variant-numeric:tabular-nums">${esc(fmtArea(r.plan.area, units))}</text>`);
  });
  // each wall's length, inside its room, where the wall is long enough on the page to carry it
  const small = fs * 0.78;
  for (const plan of plans) for (const r of plan.runs) {
    const label = fmtLength(r.len, units);
    if (r.len * s < label.length * small * 0.62 + 14) continue;
    const u = norm(sub(r.b, r.a));
    const nS = [u[1], u[0]], uS = [u[0], -u[1]];
    const M = [(X(r.a[0]) + X(r.b[0])) / 2 - nS[0] * (wall + small * 0.9), (Y(r.a[1]) + Y(r.b[1])) / 2 - nS[1] * (wall + small * 0.9)];
    let ang = Math.atan2(uS[1], uS[0]) * 180 / Math.PI;
    if (ang > 90) ang -= 180;
    if (ang <= -90) ang += 180;
    const a = ang * Math.PI / 180, hw = label.length * small * 0.3 + 2, hh = small * 0.6;
    const box = { x: M[0], y: M[1], hw: Math.abs(Math.cos(a)) * hw + Math.abs(Math.sin(a)) * hh, hh: Math.abs(Math.sin(a)) * hw + Math.abs(Math.cos(a)) * hh };
    if (taken.some(q => Math.abs(q.x - box.x) < q.hw + box.hw && Math.abs(q.y - box.y) < q.hh + box.hh)) continue;
    taken.push(box);
    out.push(`<text x="${f1(M[0])}" y="${f1(M[1])}" transform="rotate(${f1(ang)} ${f1(M[0])} ${f1(M[1])})" text-anchor="middle" dominant-baseline="central" style="font-size:${f1(small)}px;font-weight:600;fill:${C.soft};font-variant-numeric:tabular-nums">${esc(label)}</text>`);
  }
  // doorways that can be joined
  for (const m of o.markers || []) {
    out.push(`<circle cx="${f1(X(m.p[0]))}" cy="${f1(Y(m.p[1]))}" r="${m.on ? 8 : 6}" style="fill:${m.on ? C.mark : C.paper};stroke:${C.mark};stroke-width:2"/>`);
  }
  // overall size: across the top and down the left
  const dim = (A, B, label, vertical) => {
    const col = C.soft;
    const k = fs * 0.42;
    out.push(`<g style="stroke:${col};stroke-width:1">${L2(A, B)}${vertical ? L2([A[0] - k, A[1]], [A[0] + k, A[1]]) + L2([B[0] - k, B[1]], [B[0] + k, B[1]]) : L2([A[0], A[1] - k], [A[0], A[1] + k]) + L2([B[0], B[1] - k], [B[0], B[1] + k])}</g>`);
    const M = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
    out.push(`<text x="${f1(M[0])}" y="${f1(M[1])}"${vertical ? ` transform="rotate(-90 ${f1(M[0])} ${f1(M[1])})"` : ''} text-anchor="middle" dominant-baseline="central" style="font-size:${f1(fs)}px;font-weight:600;fill:${C.wall};stroke:${C.paper};stroke-width:5;paint-order:stroke;font-variant-numeric:tabular-nums">${esc(label)}</text>`);
  };
  const off = wall * 2 + fs * 1.3;
  dim([X(b.minx), Y(b.maxy) - off], [X(b.maxx), Y(b.maxy) - off], fmtLength(b.w, units), false);
  dim([X(b.minx) - off, Y(b.maxy)], [X(b.minx) - off, Y(b.miny)], fmtLength(b.h, units), true);
  if (o.title) {
    out.push(`<text x="${f1(margin * 0.6)}" y="${f1(fs * 2.2)}" style="font-size:${f1(fs * 1.9)}px;font-weight:700;fill:${C.wall}">${esc(o.title)}</text>`);
    if (o.subtitle) out.push(`<text x="${f1(margin * 0.6)}" y="${f1(fs * 3.9)}" style="font-size:${f1(fs * 1.1)}px;font-weight:600;fill:${C.soft}">${esc(o.subtitle)}</text>`);
    tapeAndDate(out, { W, H, s, fs, margin, units, C, date: o.date });
  }
  out.push('</svg>');
  return out.join('');
}
const L2 = (p, q) => `<line x1="${f1(p[0])}" y1="${f1(p[1])}" x2="${f1(q[0])}" y2="${f1(q[1])}"/>`;

// Where a room's name goes: the middle of its box, or for an L whose middle is outside it, the middle of its biggest
// piece along a line through the box's middle.
export function labelSpot(P) {
  const b = bbox(P);
  const c = [(b.minx + b.maxx) / 2, (b.miny + b.maxy) / 2];
  if (insidePoly(c, P)) return c;
  let best = c, bl = -1;
  for (const horizontal of [true, false]) {
    const xs = [];
    for (let i = 0; i < P.length; i++) {
      const a = P[i], q = P[(i + 1) % P.length];
      if (horizontal ? (a[1] > c[1]) !== (q[1] > c[1]) : (a[0] > c[0]) !== (q[0] > c[0])) {
        xs.push(horizontal ? a[0] + ((c[1] - a[1]) * (q[0] - a[0])) / (q[1] - a[1]) : a[1] + ((c[0] - a[0]) * (q[1] - a[1])) / (q[0] - a[0]));
      }
    }
    xs.sort((x, y) => x - y);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      if (xs[k + 1] - xs[k] > bl) { bl = xs[k + 1] - xs[k]; best = horizontal ? [(xs[k] + xs[k + 1]) / 2, c[1]] : [c[0], (xs[k] + xs[k + 1]) / 2]; }
    }
  }
  return best;
}
function insidePoly(p, P) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const a = P[i], b = P[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

// The tape for scale along the foot of an exported drawing, and the date beside it.
function tapeAndDate(out, { W, H, s, fs, margin, units, C, date }) {
  const unitM = units === 'm' ? 0.25 : 0.3048; // a division: a quarter metre, or a foot
  let step = 1;
  while ((W * 0.32) / (unitM * step * s) > 10) step *= 2; // big floors: fewer, longer divisions
  const divs = Math.max(2, Math.min(10, Math.floor((W * 0.32) / (unitM * step * s))));
  const tw = divs * unitM * step * s, tx = margin * 0.6, ty = H - fs * 2.2;
  out.push(`<rect x="${f1(tx)}" y="${f1(ty - fs * 0.6)}" width="${f1(tw)}" height="${f1(fs * 1.2)}" rx="2" style="fill:${C.tape}"/>`);
  for (let k = 0; k <= divs; k++) {
    const x = tx + k * unitM * step * s;
    out.push(`<line x1="${f1(x)}" y1="${f1(ty - fs * 0.6)}" x2="${f1(x)}" y2="${f1(ty - fs * 0.6 + (k % 4 === 0 ? fs * 0.75 : fs * 0.45))}" style="stroke:${C.tapeInk};stroke-width:1.2"/>`);
  }
  const len = divs * unitM * step;
  const label = units === 'm' ? `${(len).toFixed(2).replace(/\.?0+$/, '')} m` : `${Math.round(len / 0.3048)} ft`;
  out.push(`<text x="${f1(tx + tw + fs * 0.6)}" y="${f1(ty)}" dominant-baseline="central" style="font-size:${f1(fs * 0.9)}px;font-weight:600;fill:${C.soft}">${esc(label)}</text>`);
  if (date) out.push(`<text x="${f1(W - margin * 0.6)}" y="${f1(ty)}" text-anchor="end" dominant-baseline="central" style="font-size:${f1(fs * 0.85)}px;fill:${C.soft}">${esc(date)}</text>`);
}

// The live view: the lidar in the middle, front up, what it sees around it.
export function drawRadar(ctx, w, h, view) {
  const { revs, angle, range, units, colors } = view;
  const C = colors;
  const cx = w / 2, cy = h / 2;
  const R = Math.min(w, h) / 2 - 6;
  const s = R / range;
  ctx.clearRect(0, 0, w, h);
  // rings every metre, or every 3 ft
  const step = units === 'm' ? 1 : 0.9144;
  ctx.lineWidth = 1;
  ctx.font = `600 ${Math.max(10, Math.round(R / 22))}px 'Barlow Semi Condensed', system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (let k = 1; k * step <= range + 1e-6; k++) {
    const r = k * step * s;
    ctx.strokeStyle = C.grid;
    ctx.setLineDash(k % 2 ? [3, 5] : []);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = C.soft;
    ctx.fillText(units === 'm' ? `${k} m` : `${k * 3} ft`, cx + r * 0.7071 + 3, cy - r * 0.7071 - 6);
  }
  ctx.setLineDash([]);
  // the beam and the fading wedge behind it
  if (Number.isFinite(angle)) {
    const a = (angle - 90) * Math.PI / 180;
    const grad = ctx.createConicGradient ? ctx.createConicGradient(a - 0.6, cx, cy) : null;
    if (grad) {
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(0.095, C.beamFade);
      grad.addColorStop(0.0955, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R, a - 0.6, a);
      ctx.closePath();
      ctx.fill();
    }
    ctx.strokeStyle = C.mark;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
    ctx.stroke();
  }
  // what it sees: the newest turn strongest
  revs.forEach((rev, k) => {
    const newest = k === revs.length - 1;
    ctx.fillStyle = newest ? C.mark : C.ink;
    ctx.globalAlpha = newest ? 1 : 0.18 + 0.5 * (k / revs.length);
    const dot = newest ? 2.4 : 1.8;
    for (let i = 0; i < rev.q6.length; i++) {
      if (!rev.q[i] || !rev.q2[i]) continue;
      const r = rev.q2[i] / 4000;
      if (r > range) continue;
      const th = (rev.q6[i] / 64) * Math.PI / 180;
      ctx.fillRect(cx + Math.sin(th) * r * s - dot / 2, cy - Math.cos(th) * r * s - dot / 2, dot, dot);
    }
  });
  ctx.globalAlpha = 1;
  // the outline Sweep would draw from here: solid where seen, dashed where guessed, dotted across openings
  const P = q => [cx + q[0] * s, cy - q[1] * s];
  if (view.preview && !view.preview.rough) {
    const back = q => P(rotate(q, -(view.preview.rotation || 0)));
    ctx.lineJoin = 'round';
    for (const run of view.preview.runs) {
      for (const e of run.edges) {
        const a = back(e.a), b = back(e.b);
        ctx.strokeStyle = e.kind === 'opening' ? C.mark : e.kind === 'inferred' ? C.soft : C.ink;
        ctx.lineWidth = e.kind === 'wall' ? 3 : 2;
        ctx.globalAlpha = e.kind === 'wall' ? 0.7 : 0.85;
        ctx.setLineDash(e.kind === 'inferred' ? [7, 6] : e.kind === 'opening' ? [2, 5] : []);
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }
  // Across: a line from the lidar square to each wall it measured
  if (view.across) {
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    for (const k of ['front', 'right', 'back', 'left']) {
      const w = view.across[k];
      if (!w || !w.d) continue;
      const foot = P([w.n[0] * w.d, w.n[1] * w.d]);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(foot[0], foot[1]);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
  // the lidar, front up
  ctx.fillStyle = C.ink;
  ctx.strokeStyle = C.paper;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx, cy - 18);
  ctx.lineTo(cx - 5, cy - 10);
  ctx.lineTo(cx + 5, cy - 10);
  ctx.closePath();
  ctx.fill();
}
