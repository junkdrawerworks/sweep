// A drawing you can touch, click and type at: taps, drags and keys on a plan drawn by planSvg or floorSvg, worked out
// in the drawing's own metres from the frame the drawing carries (data-frame: where its origin is and how many of its
// units make a metre).
//
// On a phone, a finger that lands on the drawing scrolls the page as usual, unless it lands on the thing already picked
// (a piece of furniture, a room on a floor): then it drags it. So you tap to pick something up, then drag it. A mouse
// drags straight away.

export function makeBoard(el, h) {
  // h: { pick(p, e) -> target or null, canDrag(target, e), tap(target, p, e), start(target, p), move(target, p, from),
  //      drop(target, p), key(e) -> true if handled }
  let down = null;
  const frame = () => {
    const svg = el.querySelector && el.querySelector('svg');
    const f = svg && svg.getAttribute && svg.getAttribute('data-frame');
    if (!f) return null;
    const [ox, oy, s] = f.split(',').map(Number);
    const r = svg.getBoundingClientRect();
    const vw = svg.viewBox?.baseVal?.width || r.width;
    const k = r.width ? vw / r.width : 1; // drawing units per screen pixel
    return { ox, oy, s, r, k };
  };
  // A point on the screen, in the drawing's metres.
  const toPlan = e => {
    const f = frame();
    if (!f) return null;
    const vx = (e.clientX - f.r.left) * f.k, vy = (e.clientY - f.r.top) * f.k;
    return [(vx - f.ox) / f.s, (f.oy - vy) / f.s];
  };
  // How many screen pixels a metre is, for tolerances a finger can hit.
  const pxPerM = () => { const f = frame(); return f ? f.s / f.k : 50; };

  el.addEventListener('pointerdown', e => {
    if (e.button > 0 || down) return;
    const p = toPlan(e);
    if (!p) return;
    const t = h.pick(p, e);
    down = { id: e.pointerId, x: e.clientX, y: e.clientY, p, t, drag: false, ok: !!t && h.canDrag(t, e) };
    if (down.ok) { try { el.setPointerCapture?.(e.pointerId); } catch { /* fine */ } e.preventDefault?.(); }
  });
  el.addEventListener('pointermove', e => {
    if (!down || e.pointerId !== down.id || !down.ok) return;
    if (!down.drag) {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) return;
      down.drag = true;
      h.start(down.t, down.p);
    }
    const p = toPlan(e);
    if (p) h.move(down.t, p, down.p);
    e.preventDefault?.();
  });
  const end = (e, cancelled) => {
    if (!down || e.pointerId !== down.id) return;
    const d = down;
    down = null;
    if (d.drag) h.drop(d.t, cancelled ? null : toPlan(e));
    else if (!cancelled && Math.hypot(e.clientX - d.x, e.clientY - d.y) <= 10) h.tap(d.t, d.p, e);
  };
  el.addEventListener('pointerup', e => end(e, false));
  el.addEventListener('pointercancel', e => end(e, true));
  el.addEventListener('keydown', e => { if (h.key && h.key(e)) e.preventDefault?.(); });
  return { toPlan, pxPerM, busy: () => !!(down && down.drag) };
}

// Distance from p to segment ab.
export function toSegment(p, a, b) {
  const ex = b[0] - a[0], ey = b[1] - a[1], L2 = ex * ex + ey * ey;
  const t = L2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / L2)) : 0;
  return Math.hypot(p[0] - a[0] - ex * t, p[1] - a[1] - ey * t);
}
