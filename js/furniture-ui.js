// The furniture list beside a drawing (the plan screen's and the floor's): pick a piece, turn it, take it away, see the
// clear space round it, and add one from the usual sizes or a size typed in. The drawing itself does the dragging,
// through the same panel (pick, canDrag, start, move, drop, key).

import { PIECES, clearances, snapPiece, corners, pieceSize, middleOf } from './furniture.js';
import { inside } from './clip.js';
import { fmtLength, parseLength } from './units.js';

let target = null; // the panel the Add furniture dialog is adding to

// host: { pieces() (in the drawing's frame), walls(), outlines(), commit(i, piece, save), remove(i), add(piece), where() }
export function furniturePanel({ $, prefix, host, units, toast, redraw }) {
  const id = k => `${prefix}-${k}`;
  let sel = -1, held = null;
  const panel = {};

  const all = () => host.pieces();
  const clear = () => {
    const ps = all();
    if (sel < 0 || !ps[sel]) return null;
    return clearances(ps[sel], host.walls(), host.outlines(), ps);
  };
  const say = c => {
    const out = [];
    for (const s of c.sides) {
      const d = Number.isFinite(s.d) ? s.d : null;
      out.push([s.side[0].toUpperCase() + s.side.slice(1), d === null ? '–' : d < 0.02 ? `against ${s.to === 'wall' ? 'the wall' : s.to}` : `${fmtLength(d, units())} to ${s.to === 'wall' ? 'the wall' : s.to}`]);
    }
    return out;
  };

  panel.render = () => {
    const ps = all();
    if (sel >= ps.length) sel = -1;
    const list = $(id('pieces'));
    list.innerHTML = '';
    ps.forEach((f, i) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(i === sel));
      b.innerHTML = '<span><span class="pname"></span> <span class="sub"></span></span><span class="len"></span>';
      b.querySelector('.pname').textContent = f.name;
      b.querySelector('.sub').textContent = f.flat ? 'lies under the rest' : '';
      b.querySelector('.len').textContent = pieceSize(f, units());
      b.addEventListener('click', () => { sel = sel === i ? -1 : i; panel.render(); redraw(); });
      li.append(b);
      list.append(li);
    });
    $(id('pieces-empty')).hidden = ps.length > 0;
    $(id('piece-tools')).hidden = sel < 0;
    const dl = $(id('piece-clear'));
    dl.innerHTML = '';
    const warn = $(id('piece-warn'));
    warn.hidden = true;
    const c = clear();
    if (c) {
      for (const [k, v] of say(c)) {
        const dt = document.createElement('dt'); dt.textContent = k;
        const dd = document.createElement('dd'); dd.textContent = v;
        dl.append(dt, dd);
      }
      const bits = [];
      if (c.overlaps.length) bits.push(`It overlaps ${c.overlaps.join(' and ')}.`);
      if (c.crosses) bits.push('It goes through a wall.');
      warn.hidden = !bits.length;
      warn.textContent = bits.join(' ');
    }
    $(id('pieces-hint')).hidden = !ps.length;
  };

  panel.selected = () => sel;
  panel.select = i => { sel = i; panel.render(); redraw(); };
  panel.clearances = () => clear()?.sides || [];

  // the drawing's side of it
  panel.pick = p => {
    const ps = all();
    const order = ps.map((f, i) => i).sort((a, b) => (ps[a].flat ? 1 : 0) - (ps[b].flat ? 1 : 0)); // solid pieces above rugs
    if (sel >= 0) order.unshift(sel); // the one picked up first, so it can be dragged off another
    for (const i of order) if (inside(p, corners(ps[i]))) return i;
    return -1;
  };
  panel.canDrag = (i, e) => i === sel || e.pointerType === 'mouse';
  panel.start = i => { sel = i; held = { ...all()[i] }; };
  panel.move = (i, p, from, pxPerM) => {
    if (!held) return;
    const moved = { ...held, x: held.x + p[0] - from[0], y: held.y + p[1] - from[1] };
    host.commit(i, snapPiece(moved, host.walls(), Math.max(0.04, 12 / pxPerM)), false);
    redraw();
  };
  panel.drop = (i, p) => {
    if (!held) return;
    if (!p) host.commit(i, held, false); // the drag was taken away: back where it was
    host.commit(i, all()[i], true);
    held = null;
    panel.render();
    redraw();
  };
  panel.key = e => {
    if (sel < 0) return false;
    const f = all()[sel];
    if (!f) return false;
    const step = (units() === 'm' ? 0.01 : 0.0254) * (e.shiftKey ? (units() === 'm' ? 10 : 12) : 1);
    const mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (mv) { host.commit(sel, { ...f, x: f.x + mv[0], y: f.y + mv[1] }, true); panel.render(); redraw(); return true; }
    if (e.key === 'r' || e.key === 'R') { turn(); return true; }
    if (e.key === 'Escape') { sel = -1; panel.render(); redraw(); return true; }
    if (e.key === 'Delete' || e.key === 'Backspace') { removeIt(); return true; }
    return false;
  };

  const turn = () => {
    const f = all()[sel];
    if (!f) return;
    host.commit(sel, { ...f, rot: ((f.rot || 0) + 90) % 360 }, true);
    panel.render();
    redraw();
  };
  const removeIt = () => {
    const f = all()[sel];
    if (!f) return;
    host.remove(sel);
    sel = -1;
    toast(`Removed ${f.name}.`);
    panel.render();
    redraw();
  };
  $(id('piece-turn')).addEventListener('click', turn);
  $(id('piece-remove')).addEventListener('click', removeIt);
  $(id('piece-add')).addEventListener('click', () => openAdd(panel));

  panel.add = f => {
    const at = host.where();
    host.add({ ...f, x: at[0], y: at[1], rot: 0 });
    sel = all().length - 1;
    panel.render();
    redraw();
    toast(`Added ${f.name}. Drag it into place.`);
  };
  panel.units = units;
  panel.$ = $;
  wire($);
  return panel;
}

// A piece's middle for a new one: the middle of the room's floor.
export { middleOf };

function openAdd(panel) {
  target = panel;
  const $ = panel.$ || (k => document.getElementById(k));
  const u = panel.units();
  const box = $('piece-presets');
  box.innerHTML = '';
  for (const p of PIECES[u === 'm' ? 'm' : 'ft']) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.innerHTML = '<span></span> <span class="sub"></span>';
    b.querySelector('span').textContent = p.name;
    b.querySelector('.sub').textContent = pieceSize(p, u);
    b.addEventListener('click', () => { $('piece-dlg').close('cancel'); panel.add({ ...p }); });
    box.append(b);
  }
  $('piece-name').value = '';
  $('piece-w').value = '';
  $('piece-d').value = '';
  $('piece-w').placeholder = u === 'm' ? '1.2 m' : '4\' 0"';
  $('piece-d').placeholder = u === 'm' ? '60 cm' : '2\' 0"';
  $('piece-msg').textContent = '';
  $('piece-dlg').showModal();
}

function wire($) {
  const dlg = $('piece-dlg');
  if (dlg.dataset.wired) return; // one set of handlers a page, however many panels use the dialog
  dlg.dataset.wired = '1';
  // Add checks the size first, and keeps the dialog open if it can't read one
  $('piece-ok').addEventListener('click', e => {
    const u = target?.units() || 'ft';
    const w = parseLength($('piece-w').value, u), d = parseLength($('piece-d').value, u);
    if (!w || !d || w < 0.1 || d < 0.1 || w > 20 || d > 20) {
      e.preventDefault?.();
      $('piece-msg').textContent = `Type its width and depth, like ${u === 'm' ? '1.2 m and 60 cm' : '4\' and 2\' 6"'}.`;
      return;
    }
    const name = $('piece-name').value.replace(/\s+/g, ' ').trim().slice(0, 30) || 'Piece';
    dlg.close('cancel');
    target?.add({ name, w, d });
  });
}
