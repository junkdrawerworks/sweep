// The Floor screen: saved rooms placed together into one floor plan. Add a room and it goes beside the others; tap it
// to pick it up, then drag it, and it snaps to the nearest parallel wall of a room already placed; or join it to
// another at the doorway they share. Captures that overlap are parts of one room and are drawn as one. Below the
// drawing: the floor's size, the floor inside the walls, the outside-wall estimate, furniture, and the exports.

import { placedPlan, place, unplace, joinAtDoor, snapToWalls, groupRooms, mergeParts, floorFigures, besideFloor, WALLS } from './floor.js';
import { floorSvg, SCREEN } from './render.js';
import { fmtLength, fmtArea, fmtSize, parseLength } from './units.js';
import { estimateNote, fmtThin } from './sheet.js';
import { floorDrawingSvg, svgToPng, dxf, fileName, download } from './export.js';
import { makeBoard } from './board.js';
import { furniturePanel } from './furniture-ui.js';
import { checkPieces, middleOf } from './furniture.js';
import { inside } from './clip.js';

// The floor worked out from its record: each room placed, the captures that are parts of one room joined, the figures.
// planFor(id) gives a saved room's { rec, plan } (the plan with its fixes and furniture), or null if it's gone.
export function floorModel(floor, planFor) {
  const placed = [];
  for (const pl of floor.rooms) {
    const got = planFor(pl.id);
    if (!got) continue;
    placed.push({ ...placedPlan(got.plan, pl), id: pl.id, name: got.rec.name, pl, own: got.plan });
  }
  const { groups, clashes } = groupRooms(placed, floor.separate || []);
  // a room measured in parts takes the shortest of their names ("Bedroom", not "Bedroom, far end")
  const nameOf = g => g.map(k => placed[k].name).reduce((a, b) => (b.length < a.length ? b : a));
  const merged = groups.map(g => ({ plan: mergeParts(g.map(k => placed[k])), name: nameOf(g), parts: g }));
  const figures = floorFigures(merged.map(m => m.plan), { inner: floor.inner ?? WALLS.inner, outer: floor.outer ?? WALLS.outer });
  return { placed, merged, figures, clashes, groups };
}

export function setupFloor(ctx) {
  const { $, toast, units } = ctx;
  let cur = null; // the floor on screen (its record)
  let model = null;
  let sel = -1; // the placed room picked
  let frame = null; // the drawing held still while a room is dragged
  let held = null;
  let joinA = '', joinB = '';
  let furn = new Map(); // room id -> its furniture, in its own frame (saved as it changes)

  const inner = () => cur.inner ?? WALLS.inner, outer = () => cur.outer ?? WALLS.outer;
  const save = () => {
    cur.updated = Date.now();
    const list = ctx.listFloors().filter(f => f.id !== cur.id);
    list.unshift(cur);
    try { ctx.saveFloors(list); return true; } catch (err) {
      toast(err.message === 'full' ? 'This browser’s storage is full. Back up your rooms in Settings, then delete some.' : 'Couldn’t save the floor.', 7000);
      return false;
    }
  };
  const recompute = () => {
    model = floorModel(cur, ctx.planFor);
    if (sel >= model.placed.length) sel = -1;
  };

  // ----- furniture: every room's pieces, shown in the floor's frame; a piece belongs to the room it stands in -----
  const pieces = () => (model ? model.placed : []).flatMap(pp => (furn.get(pp.id) || []).map((f, j) => {
    const c = place([f.x, f.y], pp.pl);
    return { ...f, x: c[0], y: c[1], rot: ((f.rot || 0) + (pp.pl.rot || 0)) % 360, room: pp.id, j };
  }));
  const roomAt = (p, prefer) => {
    const hit = model.placed.filter(pp => inside(p, pp.outline));
    return (hit.find(pp => pp.id === prefer) || hit[0] || model.placed.find(pp => pp.id === prefer) || model.placed[0])?.id;
  };
  const toRoom = (f, id) => {
    const pp = model.placed.find(x => x.id === id);
    const c = unplace([f.x, f.y], pp.pl);
    const { room, j, ...rest } = f;
    return { ...rest, x: c[0], y: c[1], rot: (((f.rot || 0) - (pp.pl.rot || 0)) % 360 + 360) % 360 };
  };
  const keep = ids => { for (const id of new Set(ids)) ctx.saveFurniture(id, furn.get(id) || []); };
  const panel = furniturePanel({
    $, prefix: 'floor', units, toast, redraw: () => draw(),
    host: {
      pieces,
      walls: () => (model ? model.merged.flatMap(m => m.plan.edges) : []),
      outlines: () => (model ? model.merged.map(m => m.plan.outline) : []),
      commit(i, f, saveIt) {
        const old = pieces()[i];
        if (!old) return;
        const to = roomAt([f.x, f.y], old.room);
        const from = furn.get(old.room);
        from.splice(old.j, 1);
        const list = furn.get(to) || [];
        // keep its place in the list when it stays in the same room
        if (to === old.room) list.splice(old.j, 0, toRoom(f, to)); else list.push(toRoom(f, to));
        furn.set(to, list);
        if (saveIt) keep([old.room, to]);
      },
      remove(i) {
        const old = pieces()[i];
        if (!old) return;
        furn.get(old.room).splice(old.j, 1);
        keep([old.room]);
      },
      add(f) {
        const to = roomAt([f.x, f.y], model.placed[sel]?.id);
        if (!to) return;
        furn.set(to, [...(furn.get(to) || []), toRoom(f, to)]);
        keep([to]);
      },
      where() {
        const pp = model.placed[sel] || model.placed[0];
        return pp ? middleOf(pp.outline) : [0, 0];
      },
    },
  });

  // ----- doorways -----
  const doorsOf = k => {
    const pp = model.placed[k];
    return pp.own.runs.flatMap((r, ri) => r.openings.map(o => ({ o, wall: ri + 1, on: { a: place(o.a, pp.pl), b: place(o.b, pp.pl), width: o.width, kind: o.kind } })));
  };
  const opLabel = (d, units) => `wall ${d.wall}: ${d.o.kind === 'door' || d.o.kind === 'window' ? d.o.kind : 'opening'}, ${fmtLength(d.o.width, units)}`;
  const markers = () => {
    if (sel < 0) return [];
    const out = [];
    model.placed.forEach((pp, k) => doorsOf(k).forEach((d, j) => {
      const key = `${k}:${j}`;
      out.push({ p: [(d.on.a[0] + d.on.b[0]) / 2, (d.on.a[1] + d.on.b[1]) / 2], on: key === (k === sel ? joinA : joinB), k, j });
    }));
    return out;
  };

  // ----- drawing -----
  function draw() {
    if (!cur || !model) return;
    const box = $('floor-svg');
    const w = Math.max(280, Math.round(box.clientWidth || 360));
    const hot = sel >= 0 ? model.placed[sel] : null;
    box.innerHTML = model.placed.length ? floorSvg(model.merged.map(m => ({ plan: m.plan, name: m.name })), {
      width: w, height: w, units: units(), colors: SCREEN, frame, markers: markers(), hot: hot?.outline,
      pieces: pieces(), piece: panel.selected(), clear: panel.clearances(),
    }) : '';
    box.classList.toggle('grab', sel >= 0 || panel.selected() >= 0);
  }

  function render() {
    if (!cur) return;
    // a new distance correction since the places were saved: the floor scales with its rooms (js/floor.js, floorAt)
    const now = ctx.floorAt ? ctx.floorAt(cur) : cur;
    if (now !== cur) { cur = now; save(); }
    recompute();
    furn = new Map(model.placed.map(pp => [pp.id, checkPieces(ctx.planFor(pp.id)?.rec.furniture)]));
    if (document.activeElement !== $('floor-name')) $('floor-name').value = cur.name;
    const f = model.figures, u = units();
    $('floor-empty').hidden = model.placed.length > 0;
    $('floor-size').textContent = model.placed.length ? fmtSize(f.box.w, f.box.h, u) : '–';
    $('floor-area').textContent = model.placed.length ? `${fmtArea(f.inside, u)} inside the walls` : '';
    // overlaps that aren't one room
    const notes = model.clashes.map(c => `${model.placed[c.i].name} and ${model.placed[c.j].name} overlap by ${fmtArea(c.area, u)}. Drag one off the other, or join them as one room below.`);
    $('floor-notice').hidden = !notes.length;
    $('floor-notice').innerHTML = '';
    for (const t of notes) { const p = document.createElement('p'); p.textContent = t; $('floor-notice').append(p); }
    // the rooms on it
    const list = $('floor-rooms');
    list.innerHTML = '';
    model.placed.forEach((pp, k) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(k === sel));
      b.innerHTML = '<span><span class="pname"></span> <span class="sub"></span></span><span class="len"></span>';
      b.querySelector('.pname').textContent = pp.name;
      const g = model.merged.find(m => m.parts.includes(k));
      const mates = g.parts.filter(x => x !== k).map(x => model.placed[x].name);
      const clash = model.clashes.find(c => c.i === k || c.j === k);
      b.querySelector('.sub').textContent = mates.length ? `drawn as one room with ${mates.join(' and ')}` : clash ? `overlaps ${model.placed[clash.i === k ? clash.j : clash.i].name}` : '';
      b.querySelector('.len').textContent = fmtSize(pp.box.w, pp.box.h, u);
      b.addEventListener('click', () => { pick(k === sel ? -1 : k); });
      li.append(b);
      if (mates.length && g.parts[0] !== k) li.append(small('Separate', `Separate ${pp.name}`, () => separate(k)));
      if (clash && (cur.separate || []).some(s => s.includes(pp.id))) li.append(small('Join as one room', `Join ${pp.name} as one room`, () => unseparate(k)));
      list.append(li);
    });
    // rooms not on it yet
    const on = new Set(cur.rooms.map(r => r.id));
    const add = $('floor-add');
    add.innerHTML = '';
    const left = ctx.listRooms().filter(r => !on.has(r.id));
    for (const r of left) {
      const c = document.createElement('button');
      c.type = 'button';
      c.className = 'chip';
      c.textContent = `+ ${r.name}`;
      c.setAttribute('aria-label', `Add ${r.name} to the floor`);
      c.addEventListener('click', () => addRoom(r.id));
      add.append(c);
    }
    $('floor-add-sec').hidden = !left.length;
    // the room picked: its tools, and joining it at a doorway
    $('floor-tools').hidden = sel < 0;
    $('floor-picked').textContent = sel >= 0 ? model.placed[sel].name : '';
    renderJoin();
    // figures
    const dl = $('floor-figures');
    dl.innerHTML = '';
    for (const [k, v] of [['Overall', model.placed.length ? `${fmtSize(f.box.w, f.box.h, u)} across the rooms` : '–'],
      ['Floor inside the walls', fmtArea(f.inside, u)], ['Outside walls, estimated', model.placed.length ? fmtArea(f.outside, u) : '–']]) {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v;
      dl.append(dt, dd);
    }
    $('floor-estimate').textContent = estimateNote({ inner: inner(), outer: outer() }, u).join(' ');
    if (document.activeElement !== $('floor-inner')) $('floor-inner').value = fmtThin(inner(), u);
    if (document.activeElement !== $('floor-outer')) $('floor-outer').value = fmtThin(outer(), u);
    $('floor-export').hidden = ctx.single || !model.placed.length;
    $('floor-sheet').disabled = !model.placed.length;
    panel.render();
    draw();
  }
  const small = (text, label, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'quiet';
    b.textContent = text;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', fn);
    return b;
  };

  function renderJoin() {
    const sec = $('floor-join');
    const others = model.placed.map((pp, k) => k).filter(k => k !== sel);
    const mine = sel >= 0 ? doorsOf(sel) : [];
    const theirs = others.flatMap(k => doorsOf(k).map((d, j) => ({ d, k, j })));
    sec.hidden = sel < 0 || !others.length;
    if (sec.hidden) return;
    $('join-a-label').textContent = `Doorway in ${model.placed[sel].name}`;
    const fill = (el, opts, value) => {
      el.innerHTML = '';
      for (const [v, t] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = t; el.append(o); }
      el.value = opts.some(([v]) => v === value) ? value : (opts[0]?.[0] ?? '');
      return el.value;
    };
    joinA = fill($('join-a'), mine.map((d, j) => [`${sel}:${j}`, opLabel(d, units())]), joinA);
    joinB = fill($('join-b'), theirs.map(t => [`${t.k}:${t.j}`, `${model.placed[t.k].name}, ${opLabel(t.d, units())}`]), joinB);
    $('join').disabled = !mine.length || !theirs.length;
    $('join-none').hidden = mine.length > 0 && theirs.length > 0;
    $('join-none').textContent = !mine.length ? `Sweep found no doorway in ${model.placed[sel].name}. Drag it into place instead, or mark the doorway on its plan.` : 'No other room here has a doorway. Drag it into place instead.';
  }

  // ----- actions -----
  function pick(k) {
    sel = k;
    if (k >= 0) panel.select(-1);
    render();
  }
  function addRoom(id) {
    const got = ctx.planFor(id);
    if (!got) return;
    recompute();
    cur.rooms.push({ id, ...besideFloor(got.plan, model.placed) });
    save();
    sel = cur.rooms.length - 1;
    recompute();
    sel = model.placed.findIndex(pp => pp.id === id);
    render();
    toast(model.placed.length > 1 ? `Added ${got.rec.name}. Drag it into place, or join it at a doorway.` : `Added ${got.rec.name}.`, 4500);
  }
  function turnRoom() {
    if (sel < 0) return;
    const pp = model.placed[sel], pl = pp.pl;
    const c = [(pp.box.minx + pp.box.maxx) / 2, (pp.box.miny + pp.box.maxy) / 2];
    const rot = ((pl.rot || 0) + 90) % 360;
    const at0 = placedPlan(pp.own, { rot, x: 0, y: 0 }).box;
    const c0 = [(at0.minx + at0.maxx) / 2, (at0.miny + at0.maxy) / 2];
    setPlacement(sel, { id: pl.id, rot, x: c[0] - c0[0], y: c[1] - c0[1] });
    save();
    render();
  }
  function setPlacement(k, pl) {
    const i = cur.rooms.findIndex(r => r.id === model.placed[k].id);
    cur.rooms[i] = { id: pl.id, rot: pl.rot, x: Math.round(pl.x * 10000) / 10000, y: Math.round(pl.y * 10000) / 10000 };
  }
  function removeRoom() {
    if (sel < 0) return;
    const pp = model.placed[sel];
    cur.rooms = cur.rooms.filter(r => r.id !== pp.id);
    cur.separate = (cur.separate || []).filter(s => !s.includes(pp.id));
    sel = -1;
    save();
    render();
    toast(`Took ${pp.name} off the floor. It’s still in your rooms.`);
  }
  function separate(k) {
    const pp = model.placed[k];
    const g = model.merged.find(m => m.parts.includes(k));
    cur.separate = cur.separate || [];
    for (const x of g.parts) if (x !== k) cur.separate.push([pp.id, model.placed[x].id]);
    save();
    render();
    toast(`${pp.name} is drawn as a room of its own now. Drag it off the other.`);
  }
  function unseparate(k) {
    const id = model.placed[k].id;
    cur.separate = (cur.separate || []).filter(s => !s.includes(id));
    save();
    render();
  }
  // joins before and after a move, to say when two captures became one room
  const together = () => new Set(model.merged.filter(m => m.parts.length > 1).flatMap(m => m.parts.map(k => model.placed[k].id)));
  function sayJoined(before) {
    const now = model.merged.find(m => m.parts.length > 1 && m.parts.some(k => k === sel) && !before.has(model.placed[sel]?.id));
    if (now) toast(`${now.parts.map(k => model.placed[k].name).join(' and ')} overlap, so they’re drawn as one room.`, 5000);
  }
  $('floor-turn').addEventListener('click', turnRoom);
  $('floor-remove').addEventListener('click', removeRoom);
  $('join-a').addEventListener('change', e => { joinA = e.target.value; draw(); });
  $('join-b').addEventListener('change', e => { joinB = e.target.value; draw(); });
  $('join').addEventListener('click', () => {
    if (sel < 0 || !joinA || !joinB) return;
    const [, ja] = joinA.split(':').map(Number);
    const [kb, jb] = joinB.split(':').map(Number);
    const mine = doorsOf(sel)[ja], theirs = doorsOf(kb)[jb];
    if (!mine || !theirs) return;
    const before = together();
    const a = model.placed[sel].name, b = model.placed[kb].name;
    const pl = joinAtDoor(theirs.on, mine.o, inner());
    setPlacement(sel, { id: model.placed[sel].id, ...pl });
    save();
    render();
    toast(pl.gap >= 0.05
      ? `Joined at the doorway. The two doorways differ by ${fmtLength(pl.gap, units())}: check it’s the same one.`
      : `Joined ${a} to ${b} at the doorway.`, 5000);
    sayJoined(before);
  });
  for (const [id, key] of [['floor-inner', 'inner'], ['floor-outer', 'outer']]) {
    $(id).addEventListener('change', () => {
      const v = parseLength($(id).value.replace('½', '.5'), units());
      if (!v || v < 0.03 || v > 0.6) { toast(`Type a wall thickness like ${units() === 'm' ? '12 cm' : '4½"'}.`); $(id).value = fmtThin(key === 'inner' ? inner() : outer(), units()); return; }
      cur[key] = Math.round(v * 10000) / 10000;
      save();
      render();
    });
  }
  $('floor-name').addEventListener('change', () => {
    const v = $('floor-name').value.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (v) cur.name = v;
    $('floor-name').value = cur.name;
    save();
  });
  $('floor-delete').addEventListener('click', e => {
    const b = e.currentTarget || $('floor-delete');
    if (b.dataset.armed !== '1') {
      b.dataset.armed = '1';
      b.textContent = 'Tap again to delete';
      setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Delete floor'; }, 4000);
      return;
    }
    b.dataset.armed = '';
    b.textContent = 'Delete floor';
    ctx.saveFloors(ctx.listFloors().filter(f => f.id !== cur.id));
    toast(`Deleted ${cur.name}. Its rooms are still in your rooms.`);
    cur = null;
    ctx.show('home');
  });
  // exports
  const subtitle = () => `${fmtSize(model.figures.box.w, model.figures.box.h, units())} overall   ${fmtArea(model.figures.inside, units())} inside the walls   about ${fmtArea(model.figures.outside, units())} to the outside walls (estimate)`;
  const drawRooms = () => model.merged.map(m => ({ plan: m.plan, name: m.name }));
  for (const [id, kind] of [['floor-png', 'png'], ['floor-svgx', 'svg'], ['floor-dxf', 'dxf']]) {
    $(id).addEventListener('click', async () => {
      if (!cur || !model?.placed.length) return;
      try {
        if (kind === 'dxf') download(new Blob([dxf(model.merged.map(m => m.plan))], { type: 'application/dxf' }), fileName(cur, 'dxf'));
        else {
          const svg = await floorDrawingSvg(cur, drawRooms(), units(), subtitle());
          if (kind === 'svg') download(new Blob([svg], { type: 'image/svg+xml' }), fileName(cur, 'svg'));
          else download(await svgToPng(svg, { width: 1600, height: 1200 }), fileName(cur, 'png'));
        }
      } catch { toast('Couldn’t export that here. Open Sweep at sweep.junkdrawer.works to export.', 6000); }
    });
  }
  $('floor-sheet').addEventListener('click', () => { if (cur) ctx.openSheet(cur.id); });

  // ----- the drawing: tap, drag, keys -----
  const board = makeBoard($('floor-svg'), {
    pick(p) {
      const i = panel.pick(p);
      if (i >= 0) return { kind: 'piece', i };
      const tol = 22 / board.pxPerM();
      const m = markers().find(x => Math.hypot(x.p[0] - p[0], x.p[1] - p[1]) <= tol);
      if (m) return { kind: 'door', m };
      const hits = model.placed.map((pp, k) => k).filter(k => inside(p, model.placed[k].outline));
      if (hits.length) return { kind: 'room', k: hits.includes(sel) ? sel : hits.at(-1) };
      return null;
    },
    canDrag: (t, e) => (t.kind === 'piece' ? panel.canDrag(t.i, e) : t.kind === 'room' && (t.k === sel || e.pointerType === 'mouse')),
    tap(t) {
      if (!t) { if (panel.selected() >= 0) panel.select(-1); else if (sel >= 0) pick(-1); return; }
      if (t.kind === 'piece') { sel = -1; panel.select(panel.selected() === t.i ? -1 : t.i); render(); return; }
      if (t.kind === 'door') {
        const key = `${t.m.k}:${t.m.j}`;
        if (t.m.k === sel) joinA = key; else if (sel >= 0) joinB = key; else { sel = t.m.k; joinA = key; }
        render();
        return;
      }
      if (panel.selected() >= 0) { panel.select(-1); return; }
      pick(t.k === sel ? -1 : t.k);
    },
    start(t, p) {
      const svg = $('floor-svg').querySelector('svg');
      const f = svg?.getAttribute('data-frame')?.split(',').map(Number);
      if (f) frame = { ox: f[0], oy: f[1], s: f[2] };
      if (t.kind === 'piece') { panel.start(t.i, p); return; }
      sel = t.k;
      panel.select(-1);
      held = { before: together(), pl: { ...model.placed[t.k].pl, id: model.placed[t.k].id } };
    },
    move(t, p, from) {
      if (t.kind === 'piece') { panel.move(t.i, p, from, board.pxPerM()); return; }
      if (!held) return;
      const trial = { ...held.pl, x: held.pl.x + p[0] - from[0], y: held.pl.y + p[1] - from[1] };
      const others = model.placed.filter((_, k) => k !== sel);
      const { shift } = snapToWalls(placedPlan(model.placed[sel].own, trial), others, { inner: inner(), reach: Math.max(0.1, 18 / board.pxPerM()) });
      setPlacement(sel, { ...trial, x: trial.x + shift[0], y: trial.y + shift[1] });
      recompute();
      draw();
    },
    drop(t, p) {
      if (t.kind === 'piece') { panel.drop(t.i, p); frame = null; draw(); return; }
      if (!held) return;
      if (!p) setPlacement(sel, held.pl); // the drag was taken away: back where it was
      const before = held.before;
      held = null;
      frame = null;
      save();
      render();
      sayJoined(before);
    },
    key(e) {
      if (panel.selected() >= 0) return panel.key(e);
      if (sel < 0) return false;
      const step = (units() === 'm' ? 0.01 : 0.0254) * (e.shiftKey ? (units() === 'm' ? 10 : 12) : 1);
      const mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
      const pl = model.placed[sel].pl;
      if (mv) { setPlacement(sel, { ...pl, id: pl.id, x: pl.x + mv[0], y: pl.y + mv[1] }); save(); render(); return true; }
      if (e.key === 'r' || e.key === 'R') { turnRoom(); return true; }
      if (e.key === 'Escape') { pick(-1); return true; }
      return false;
    },
  });

  return {
    open(id) {
      const found = ctx.listFloors().find(f => f.id === id) || null;
      cur = found && ctx.floorAt ? ctx.floorAt(found) : found;
      if (cur && cur !== found) save(); // its places brought to the correction in use
      sel = -1;
      joinA = joinB = '';
      frame = null;
      model = null;
      if (cur) recompute();
      panel.select(-1);
      return !!cur;
    },
    render,
    current: () => cur,
    // a new floor, with every saved room on it if there are only a few, placed side by side for now
    create(name) {
      cur = { id: ctx.newId(), name, created: Date.now(), updated: Date.now(), inner: WALLS.inner, outer: WALLS.outer, rooms: [], separate: [] };
      if (ctx.floorAt) cur = ctx.floorAt(cur);
      sel = -1;
      return save() ? cur : null; // storage full: save() has said so
    },
    board,
  };
}

