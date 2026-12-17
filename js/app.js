// Sweep: connect a lidar, look at a room, get a measured floor plan.

import { Lidar, healthCode, expressMessage } from './lidar.js';
import { SerialTransport, Cp210xTransport, SimTransport, pickMethod, isAndroid, isAdapter, supports } from './transports.js';
import { Revolutions, makeLook, encodeLook, decodeLook } from './capture.js';
import { makePlan, SETTINGS as PLAN } from './plan.js';
import { SimLidar, SAMPLE_ROOMS, simulateLooks } from './sim.js';
import { planSvg, drawRadar, SCREEN } from './render.js';
import { fmtLength, fmtArea, fmtSize, parseLength } from './units.js';
import { loadSettings, saveSettings, listRooms, loadRoom, saveRoom, saveIndex, deleteRoom, newId, readHouse, listFloors, saveFloors, putRoom } from './store.js';
import { imageBlob, drawingSvg, dxf, backup, backupFile, readBackup, readBackupFloors, fileName, download } from './export.js';
import { makeCues } from './cues.js';
import { across as acrossOf } from './across.js';
import { previewLook, previewOf } from './preview.js';
import { materials, materialsRows, materialsText, CEILING, WASTE } from './materials.js';
import { shapeOf, planFromShape, checkShape, encodeLink, decodeLink, canLink } from './shape.js';
import { layoutSheet, sheetSvg, sheetPdf, PAPER } from './sheet.js';
import { applyEdits, checkEdits, kindEdit, addEdit, lockEdit, editText, fitOnEdge, wallNumber, WHY, atCorrection } from './edits.js';
import { checkPieces, middleOf } from './furniture.js';
import { furniturePanel } from './furniture-ui.js';
import { setupFloor, floorModel } from './floor-ui.js';
import { makeBoard, toSegment } from './board.js';
import { guardEdges } from './edge-guard.js';
import { WINDOW } from './materials.js';
import { WALLS, floorAt } from './floor.js';
import { CAPSULE } from './express.js';

const $ = id => document.getElementById(id);
const settings = loadSettings();
// The one-file copy made for the Artifact viewer (npm run build): it runs the sample rooms, but a framed page can't
// reach USB devices or start downloads, so those point at the site instead.
const single = 'single' in document.documentElement.dataset;

const state = {
  lidar: null,
  demo: false,
  revs: null,
  live: [], // the last few revolutions, for the live view
  range: 4,
  capture: null, // { phase, revs, timer }
  room: null, // the room on the plan screen: { id?, name, created, looks: [decoded], straighten, device }
  saved: false,
  session: null, // the room this connection is looking at, so a second look adds to it
  planFrom: 'home', // where the plan screen's back button goes: 'scan' after a capture, 'home' for a saved room
  plan: null,
  highlight: -1,
  sample: 0,
  discardArmed: 0,
  recent: [], // the last few revolutions, for the preview and Across
  preview: null, // the outline Sweep would draw from them (js/preview.js)
  held: null, // Across figures held with Hold
  linked: null, // rooms from a plan link on the From a link screen: { units, rooms: [{ name, shape, plan }] }
  base: null, // the plan as Sweep made it, before the fixes by hand (js/edits.js)
  missed: [], // fixes that couldn't be put back on this plan: [{ i, why }]
  fix: null, // the edge being fixed: { k, at }
  sheetFloor: null, // the floor the sheet is of, or null for the rooms
};

// ---------- small helpers ----------

// The toast is a popover, so it sits in the top layer with the dialogs: a message from a button in Settings shows over
// Settings, not behind it. Shown afresh each time, it goes above any dialog opened since. (A browser without popovers
// shows it as before, over the screens but under a dialog.)
let toastTimer, toastGone;
function toast(text, ms = 3200) {
  const t = $('toast');
  t.textContent = text;
  clearTimeout(toastTimer);
  clearTimeout(toastGone);
  if (t.showPopover) {
    try {
      if (t.matches(':popover-open')) t.hidePopover();
      t.showPopover();
      void t.offsetWidth; // start the fade from hidden
    } catch { /* shows as before */ }
  }
  t.classList.add('show');
  toastTimer = setTimeout(() => {
    t.classList.remove('show');
    toastGone = setTimeout(() => { try { if (t.matches?.(':popover-open')) t.hidePopover(); } catch { /* fine */ } }, 250);
  }, ms);
}

function show(id) {
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
  document.body.dataset.screen = id;
  window.scrollTo(0, 0);
  if (id === 'home') renderHome();
  if (id === 'scan') {
    sizeRadar();
    if (state.lidar) setCaptureButton(state.capture ? 'Cancel' : captureLabel());
    $('set-preview').checked = !!settings.preview;
    $('set-across').checked = !!settings.across;
    renderPreviewNote();
    renderAcross();
  }
  if (id === 'sheet') renderSheet();
  else { const st = document.getElementById('print-page'); if (st) st.textContent = ''; } // other screens print as they are
  if (id === 'shared') renderShared();
  if (id !== 'shared' && state.linked) { state.linked = null; forgetHash(); }
  if (id === 'floor') floorUI.render();
  if (id !== 'sheet' && id !== 'floor') state.sheetFloor = null;
}

const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
let palette = null;
function radarColors() {
  if (!palette) palette = { ink: css('--ink'), soft: css('--ink-2'), mark: css('--mark'), grid: css('--rule'), paper: css('--panel'), beamFade: css('--beam-fade') };
  return palette;
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { palette = null; if (state.plan) renderPlan(); renderHero(); });

const units = () => settings.units;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const store = () => { saveSettings(settings); };
const SITE = 'https://sweep.junkdrawer.works/';
const stamp = d => new Date(d).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });

// A saved room's plan: from what the lidar saw, or, for a room saved from a plan link, from its drawing alone.
function planOf(rec) {
  const base = rec.shape ? planFromShape(checkShape(rec.shape))
    : makePlan(rec.looks.map(decodeLook), { correction: settings.correction, straighten: rec.straighten !== false });
  // fixes made at another distance correction, moved with the walls they're on (js/edits.js, atCorrection)
  const plan = applyEdits(base, rec.shape ? checkEdits(rec.edits) : atCorrection(checkEdits(rec.edits), settings.correction)).plan;
  plan.furniture = checkPieces(rec.furniture);
  return plan;
}

// Can this browser share files of this kind (Android's share sheet, Windows' Share)?
function canShareFile(type, name) {
  try { return !single && !!navigator.share && !!navigator.canShare?.({ files: [new File(['x'], name, { type })] }); } catch { return false; }
}

// Something to copy: the clipboard where the browser allows it.
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

// ---------- hands-off: a tone and a buzz ----------

const cues = makeCues();
const cue = kind => { if (settings.cues) cues.play(kind); };

// ---------- home ----------

function supportText() {
  if (single) return 'This copy runs the sample rooms. To connect a lidar, open Sweep at <a href="https://sweep.junkdrawer.works/" target="_blank" rel="noopener">sweep.junkdrawer.works</a> in Chrome.';
  const m = pickMethod(settings.method);
  if (!m) return '<strong>This browser can’t reach USB devices.</strong> Use Chrome or Edge on a computer, or Chrome on Android. The sample room works anywhere.';
  if (m === 'usb') return 'Plug the lidar’s USB adapter into this phone with a USB-C to micro-USB data cable, then tap Connect lidar.';
  return 'Plug the lidar’s USB adapter into this computer, then tap Connect lidar and pick its port (CP2102).';
}

function thumb(outline) {
  if (!outline || outline.length < 3) return '';
  const xs = outline.map(p => p[0]), ys = outline.map(p => p[1]);
  const minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys);
  const s = Math.min(68 / (maxx - minx || 1), 52 / (maxy - miny || 1));
  const ox = (76 - (maxx - minx) * s) / 2, oy = (60 - (maxy - miny) * s) / 2;
  const pts = outline.map(p => `${(ox + (p[0] - minx) * s).toFixed(1)},${(oy + (maxy - p[1]) * s).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 76 60" aria-hidden="true"><polygon points="${pts}" style="fill:var(--room);stroke:var(--ink);stroke-width:2.5;stroke-linejoin:miter"/></svg>`;
}

function renderHome() {
  // A real lidar still connected keeps its place; a sample room left running doesn't stand in the way of a real one.
  const real = !!state.lidar && !state.demo;
  $('support').innerHTML = connecting ? 'Connecting to the lidar…' : real ? 'The lidar is still connected.' : supportText();
  $('connect').disabled = connecting || (!real && !pickMethod(settings.method));
  $('connect').hidden = single && !real;
  $('connect').textContent = connecting ? 'Connecting…' : real ? 'Back to the lidar' : 'Connect lidar';
  $('demo').disabled = connecting;
  $('demo').textContent = state.lidar && state.demo ? 'Back to the sample room' : 'Try a sample room';
  const rooms = listRooms();
  const list = $('room-list');
  list.innerHTML = '';
  for (const r of rooms) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = `#room=${r.id}`;
    a.innerHTML = `<span class="thumb">${thumb(r.outline)}</span><span><span class="room-name"></span><span class="room-meta"></span></span>`;
    a.querySelector('.room-name').textContent = r.name;
    a.querySelector('.room-meta').textContent = `${fmtSize(r.w, r.h, units())}, ${fmtArea(r.area, units())}`;
    a.addEventListener('click', e => { e.preventDefault(); openRoom(r.id); });
    li.append(a);
    list.append(li);
  }
  $('rooms-empty').hidden = rooms.length > 0;
  const total = rooms.reduce((s, r) => s + (r.area || 0), 0);
  $('rooms-total').hidden = rooms.length < 2;
  // The rooms' own floor areas, measured to the inside faces of their walls: not a house's square footage, which is
  // measured to the outside walls and takes in the halls, stairs and walls themselves.
  $('rooms-total').textContent = `${plural(rooms.length, 'room', 'rooms')}, ${fmtArea(total, units())} of floor inside the walls`;
  $('rooms-tools').hidden = !rooms.length;
  $('link-all').hidden = !canLink();
  renderHouse(rooms);
  renderFloors(rooms);
}

// ---------- floors: rooms placed together ----------

// A floor with its places at the distance correction in use (js/floor.js, floorAt).
const floorNow = f => floorAt(f, settings.correction, id => !!loadRoom(id)?.shape);

// The floors on Rooms, each with a small drawing of its rooms where they're placed.
function renderFloors(rooms) {
  const floors = listFloors().map(floorNow);
  $('floors-sec').hidden = !rooms.length && !floors.length;
  $('floors-empty').hidden = floors.length > 0;
  $('floor-list').hidden = !floors.length;
  $('floor-new').disabled = !rooms.length;
  const list = $('floor-list');
  list.innerHTML = '';
  const byId = new Map(rooms.map(r => [r.id, r]));
  for (const f of floors) {
    const placed = f.rooms.filter(pl => byId.has(pl.id));
    const polys = placed.map(pl => (byId.get(pl.id).outline || []).map(q => { const c = rotateQ(q, pl.rot || 0); return [c[0] + (pl.x || 0), c[1] + (pl.y || 0)]; }));
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = `#floor=${f.id}`;
    a.innerHTML = `<span class="thumb">${thumbMany(polys)}</span><span><span class="room-name"></span><span class="room-meta"></span></span>`;
    a.querySelector('.room-name').textContent = f.name;
    a.querySelector('.room-meta').textContent = placed.length ? plural(placed.length, 'room', 'rooms') : 'No rooms on it yet';
    a.addEventListener('click', e => { e.preventDefault(); openFloor(f.id); });
    li.append(a);
    list.append(li);
  }
}
const rotateQ = (p, deg) => { const q = ((deg % 360) + 360) % 360; return q === 90 ? [-p[1], p[0]] : q === 180 ? [-p[0], -p[1]] : q === 270 ? [p[1], -p[0]] : p; };
function thumbMany(polys) {
  const all = polys.flat();
  if (all.length < 3) return '';
  const xs = all.map(p => p[0]), ys = all.map(p => p[1]);
  const minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys);
  const s = Math.min(68 / (maxx - minx || 1), 52 / (maxy - miny || 1));
  const ox = (76 - (maxx - minx) * s) / 2, oy = (60 - (maxy - miny) * s) / 2;
  return `<svg viewBox="0 0 76 60" aria-hidden="true">${polys.filter(P => P.length >= 3).map(P => `<polygon points="${P.map(p => `${(ox + (p[0] - minx) * s).toFixed(1)},${(oy + (maxy - p[1]) * s).toFixed(1)}`).join(' ')}" style="fill:var(--room);stroke:var(--ink);stroke-width:1.6;stroke-linejoin:miter"/>`).join('')}</svg>`;
}

function openFloor(id) {
  if (!floorUI.open(id)) { toast('That floor plan is missing.'); return; }
  show('floor');
}

$('floor-new').addEventListener('click', () => {
  const names = new Set(listFloors().map(f => f.name.toLowerCase()));
  let name = 'Floor plan';
  for (let n = 2; names.has(name.toLowerCase()); n++) name = `Floor plan ${n}`;
  const f = floorUI.create(name);
  if (f) openFloor(f.id);
});

// ---------- the house list: the rooms to measure, in order ----------

const key = name => String(name).trim().toLowerCase();
const doneNames = (rooms = listRooms()) => new Set(rooms.map(r => key(r.name)));
// The next room on the list that hasn't been saved yet.
function nextName(rooms) {
  const done = doneNames(rooms);
  return (settings.house || []).find(n => !done.has(key(n))) || null;
}

function renderHouse(rooms) {
  const house = settings.house || [];
  const done = doneNames(rooms);
  const list = $('house-list');
  list.innerHTML = '';
  for (const name of house) {
    const li = document.createElement('li');
    const ok = done.has(key(name));
    li.className = ok ? 'done' : '';
    li.textContent = name;
    if (ok) li.setAttribute('aria-label', `${name}, measured`);
    list.append(li);
  }
  const left = house.filter(n => !done.has(key(n)));
  $('house-sum').textContent = !house.length
    ? 'List the rooms you’re going to measure. Each capture takes the next name, and saving it ticks it off.'
    : left.length ? `${house.length - left.length} of ${house.length} measured. Next: ${left[0]}.` : `All ${house.length} measured.`;
  $('house-edit').textContent = house.length ? 'Edit the list' : 'Make a list';
}

function openHouse() {
  $('house-text').value = (settings.house || []).join('\n');
  $('house-dlg').showModal();
}

let heroPlan = null;
function renderHero() {
  const el = $('hero-plan');
  if (!heroPlan) {
    // a real Sweep plan of the sample living room, made by the simulator at load
    const spec = { ...SAMPLE_ROOMS[0], person: [] };
    heroPlan = makePlan(simulateLooks(spec, { seconds: 2.5, seed: 11 }));
  }
  const w = Math.max(280, Math.round(el.clientWidth || 480));
  el.innerHTML = planSvg(heroPlan, { width: w, height: Math.round(w * 0.75), units: units(), colors: { ...SCREEN, paper: 'var(--paper)', room: 'var(--paper)' } });
}

// ---------- connecting ----------

function explain(err) {
  const m = String(err && (err.message || err)) || '';
  const code = m.match(/health error, code (0x[0-9A-F]+)/);
  if (code) return `The lidar reports an internal error (code ${code[1]}), and a restart didn’t clear it. Unplug it for ten seconds and connect again. If it keeps coming back, the USB port may not give it enough power.`;
  if (/Access denied/i.test(m) && isAndroid() && pickMethod(settings.method) === 'usb') return 'Android didn’t let Chrome use the adapter. Unplug it, plug it back in, tap Connect lidar and choose Allow when Android asks.';
  if (/no answer|did not start/.test(m)) return 'The port opened but the lidar didn’t answer. Check the cable between the lidar and its USB adapter is pushed in, then unplug the adapter, plug it back in and try again.';
  if (/Failed to open|already open|busy|Access denied/i.test(m)) return 'Chrome couldn’t open the port. Close anything else using it (the Arduino IDE’s serial monitor, another Sweep tab), then try again.';
  if (/claim/i.test(m)) return 'Android wouldn’t hand the adapter to Chrome. Unplug it, plug it back in, and try again.';
  return `Couldn’t connect: ${m}`;
}

// A connection being opened: a second one to the same adapter would take half its replies, and its failure would
// close the adapter under the first.
let connecting = false;

async function connect() {
  if (connecting) { toast('Still connecting to the lidar…'); return; }
  if (state.lidar && !state.demo) { show('scan'); return; }
  const method = pickMethod(settings.method);
  if (!method) { toast('This browser can’t reach USB devices.'); return; }
  let t;
  try {
    t = method === 'serial' ? await SerialTransport.choose() : await Cp210xTransport.choose();
  } catch (err) {
    if (err && err.name === 'NotFoundError') toast(method === 'usb' ? 'No lidar chosen. Is the adapter plugged into the phone?' : 'No port chosen.');
    else toast(explain(err), 6000);
    return;
  }
  await start(t, false);
}

// Plug and go: Chrome tells the page when an adapter it was allowed to use before is plugged in, and Sweep connects
// to it with no tap and no picker. Only a page on screen does (a Sweep in a hidden tab leaves the adapter alone), and
// only from Rooms or a sample room's live view, so it never takes you away from a plan you haven't saved.
async function plugged(make) {
  if (single || connecting || (state.lidar && !state.demo) || document.visibilityState === 'hidden') return;
  const at = document.body.dataset.screen;
  if (at !== 'home' && !(at === 'scan' && state.demo)) { toast('The lidar is plugged in. Go back to Rooms to connect it.', 5000); return; }
  await start(make(), false);
  if (state.lidar && !state.demo) toast('Connected to the lidar you plugged in.');
}

function watchPlugs() {
  if (single) return;
  navigator.serial?.addEventListener?.('connect', e => {
    const port = e.target, info = port?.getInfo?.() || {};
    if (pickMethod(settings.method) === 'serial' && isAdapter(info.usbVendorId, info.usbProductId)) plugged(() => new SerialTransport(port));
  });
  navigator.usb?.addEventListener?.('connect', e => {
    const d = e.device;
    if (pickMethod(settings.method) === 'usb' && d && isAdapter(d.vendorId, d.productId)) plugged(() => new Cp210xTransport(d));
  });
}

function startDemo() {
  const spec = SAMPLE_ROOMS[state.sample % SAMPLE_ROOMS.length];
  state.sample++;
  const sim = new SimLidar(spec, { seed: Math.floor(Math.random() * 1e6), chunk: 48 });
  start(new SimTransport(sim), true, spec.name);
}

async function start(transport, demo, sampleName) {
  connecting = true;
  try { await openLidar(transport, demo, sampleName); } finally {
    connecting = false;
    if (document.body.dataset.screen === 'home') renderHome();
  }
}

// While a real lidar is connected the screen stays on. The browser lets go of that whenever the page is hidden, so
// it's asked for again when the page is back.
let wake = null, waking = false;
async function holdWake() {
  if (wake || waking || !state.lidar || state.demo || !navigator.wakeLock || document.visibilityState === 'hidden') return;
  waking = true;
  try {
    const w = await navigator.wakeLock.request('screen');
    if (!state.lidar || state.demo) { w.release().catch(() => {}); return; } // disconnected meanwhile
    wake = w;
    w.addEventListener('release', () => { if (wake === w) wake = null; });
  } catch { /* not allowed here: the screen may sleep */ } finally { waking = false; }
}
function dropWake() {
  const w = wake;
  wake = null;
  if (w) w.release().catch(() => {});
}

async function openLidar(transport, demo, sampleName) {
  await stopLidar(true);
  state.demo = demo;
  state.sampleName = sampleName || null;
  $('device-name').textContent = 'Connecting…';
  $('capture').disabled = true;
  $('demo-badge').hidden = !demo;
  $('motor-note').hidden = true;
  show('scan');
  const lidar = new Lidar(transport, { express: !!settings.express });
  try {
    await lidar.open();
  } catch (err) {
    try { await lidar.close(); } catch { /* fine */ }
    show('home');
    toast(explain(err), 7000);
    return;
  }
  state.lidar = lidar;
  state.session = null;
  state.live = [];
  state.recent = [];
  state.preview = null;
  state.held = null;
  state.revs = new Revolutions(onRevolution);
  lidar.onNodes = nodes => state.revs.push(nodes);
  lidar.onClose = () => {
    state.lidar = null;
    dropWake();
    cancelCapture();
    if (!demo) toast('The lidar was disconnected.');
    if (document.body.dataset.screen === 'scan') show('home');
    if (document.body.dataset.screen === 'plan') renderPlan(); // no Second look, and back goes to Rooms
  };
  // The express scan (Settings): its one message, when Sweep goes back to the standard scan.
  lidar.onExpress = why => { renderDevice(); if (why) toast(expressMessage(why), 7000); };
  // How this lidar writes dθ's top bit, once checked (js/lidar.js, checkSign), kept by its serial number. Never during
  // a capture: the check stops the scan for a moment.
  lidar.dsign = (!demo && settings.dsign?.[lidar.info.serial]) || null;
  lidar.canPause = () => !state.capture;
  lidar.onSign = (sign, check) => {
    renderDevice();
    if (check !== 'settled' || demo) return;
    settings.dsign = { ...(settings.dsign || {}), [lidar.info.serial]: sign };
    store();
    if (sign === 'doc') toast('Express scan: this lidar marks negative angle corrections the way Slamtec’s protocol document says, not the way its SDK reads them. Sweep reads them that way now.', 8000);
  };
  $('device-name').textContent = lidar.info.name;
  renderDevice();
  holdWake();
  try {
    await lidar.startScan();
  } catch (err) {
    toast(explain(err), 7000);
  }
  $('capture').disabled = false;
  setCaptureButton(captureLabel());
  loop();
}

async function stopLidar(quiet) {
  cancelCapture();
  const l = state.lidar;
  state.lidar = null;
  dropWake();
  if (l) { l.onClose = null; try { await l.close(); } catch { /* gone */ } }
  if (l && !quiet && !state.demo) toast('Disconnected. This adapter may keep the motor spinning; it stops when you unplug the cable.');
}

function onRevolution(rev) {
  state.live.push(rev);
  if (state.live.length > 5) state.live.shift();
  state.recent.push(rev);
  if (state.recent.length > 6) state.recent.shift();
  const c = state.capture;
  if (c && c.phase === 'look') { c.revs.push(rev); c.lastRev = Date.now(); }
}

const canSecondLook = () => !!state.lidar && !!state.room && state.session === state.room;
const planBack = () => (state.planFrom === 'scan' && state.lidar ? 'scan' : 'home');

function spinRate() {
  const r = state.revs;
  if (!r || !r.starts.length || Date.now() - r.starts.at(-1) > 1500) return 0;
  return r.hz;
}

// ---------- the live preview and Across ----------

// The preview is worked out in a worker where there is one (not in the one-file copy, which has no worker file), or
// on the page itself, about once a second, from the last six turns. It pauses during a capture.
let worker = null, workerFailed = single, asked = 0, waiting = false;
// Each question to the worker, by its id, waiting for the answer: the worker's one onmessage hands each answer to the
// question it answers (a handler that kept the first question's would drop every answer after the first).
const takers = new Map();
function askPreview() {
  if (waiting || state.capture || !state.lidar || (!settings.preview && !settings.across) || state.recent.length < 4) return;
  if (document.body.dataset.screen !== 'scan') return;
  const lidar = state.lidar;
  const look = previewLook(state.recent);
  const opts = { correction: settings.correction, straighten: settings.straighten };
  const id = ++asked;
  const take = p => {
    waiting = false;
    if (id !== asked || state.lidar !== lidar || state.capture) return;
    state.preview = p;
    renderPreviewNote();
  };
  waiting = true;
  if (!workerFailed && typeof Worker === 'function') {
    try {
      if (!worker) {
        worker = new Worker('js/preview-worker.js', { type: 'module' });
        worker.onmessage = e => {
          const t = takers.get(e.data.id);
          takers.delete(e.data.id);
          if (t && e.data.preview) t(e.data.preview); else waiting = false;
        };
        worker.onerror = () => { workerFailed = true; worker = null; waiting = false; takers.clear(); };
      }
      takers.set(id, take);
      worker.postMessage({ id, look, opts });
      return;
    } catch { workerFailed = true; worker = null; }
  }
  setTimeout(() => { try { take(previewOf(look, opts)); } catch { waiting = false; } }, 0);
}

function clearPreview() {
  state.preview = null;
  asked++;
  waiting = false;
  renderPreviewNote();
}

function renderPreviewNote() {
  const el = $('preview-note');
  const p = state.preview;
  el.hidden = !settings.preview || !p || !!state.capture;
  if (el.hidden) return;
  if (p.rough) { el.textContent = 'Outline preview: not enough straight walls in view yet.'; return; }
  const bits = [`Outline preview: ${Math.round(p.seenShare * 100)}% of the walls seen.`];
  if (p.blocked >= 8) bits.push(`Something close blocks ${p.blocked}° of the view.`);
  else if (p.guessed >= 0.6) bits.push('The dashed stretch is a guess: a corner is hidden from here.');
  el.textContent = bits.join(' ');
}

const acrossNow = () => (state.preview ? acrossOf(state.preview) : null);

function renderAcross() {
  const box = $('across');
  box.hidden = !settings.across;
  if (box.hidden) return;
  const a = state.held || acrossNow();
  const put = (id, w) => { $(id).textContent = w && w.d ? fmtLength(w.d, units()) : '–'; };
  put('ac-front', a?.front); put('ac-back', a?.back); put('ac-left', a?.left); put('ac-right', a?.right);
  put('ac-fb', a?.frontBack); put('ac-lr', a?.leftRight);
  $('ac-hold').textContent = state.held ? 'Back to live' : 'Hold';
  $('ac-hold').disabled = !state.held && !a;
  const corr = Math.abs(settings.correction - 1) >= 0.0005 ? ` With the distance correction (${correctionText()}).` : '';
  $('ac-note').textContent = state.held
    ? `Held.${corr}`
    : `To each wall square on, from the lidar’s centre. A dash: that wall is hidden, guessed or not parallel.${corr}`;
}

let raf = 0;
function loop() {
  cancelAnimationFrame(raf);
  let lastText = 0, lastPreview = 0;
  const frame = now => {
    if (!state.lidar) return;
    if (document.body.dataset.screen === 'scan') {
      const c = $('radar');
      const rev = state.live.at(-1);
      if (rev) {
        const d = rev.q2.filter((x, i) => x > 0 && rev.q[i] > 0).map(x => x / 4000).sort((a, b) => a - b);
        const target = Math.max(2, Math.min(12, (d[Math.floor(d.length * 0.92)] || 4) * 1.12));
        state.range += (target - state.range) * 0.08;
      }
      const fig = settings.across && !state.capture ? (state.held || acrossNow()) : null;
      drawRadar(c.getContext('2d'), c.width, c.height, {
        revs: state.live, angle: spinRate() > 0 ? state.revs.angle : NaN, range: state.range, units: units(), colors: radarColors(),
        preview: settings.preview && !state.capture ? state.preview : null, across: fig,
      });
      if (now - lastText > 400) {
        lastText = now;
        const hz = spinRate();
        $('spin').textContent = hz ? hz.toFixed(1) : 'Stopped';
        $('sps').textContent = hz ? Math.round(state.revs.sps).toLocaleString('en-US') : '–';
        $('health').textContent = state.lidar.health ? state.lidar.health.text : '–';
        renderAcross();
      }
      if (now - lastPreview > 1000) { lastPreview = now; askPreview(); }
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
}

function sizeRadar() {
  const c = $('radar');
  const r = c.getBoundingClientRect();
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  c.width = Math.round(r.width * dpr);
  c.height = Math.round(r.height * dpr);
}

function renderDevice() {
  const l = state.lidar;
  const dl = $('device-list');
  if (!l) { dl.innerHTML = ''; return; }
  const rows = [
    ['Model', l.info.name],
    ['Firmware', l.info.firmware],
    ['Hardware', String(l.info.hardware)],
    ['Serial', l.info.serial],
    ['Health', l.health ? `${l.health.text}${l.health.error ? `, code ${healthCode(l.health)}` : ''}` : '–'],
    ['Standard scan', l.rate ? `${l.rate.standard.toLocaleString('en-US')} samples a second` : 'not reported'],
    ...(l.express ? [['Express scan', expressRow(l)]] : []),
    ...(l.express && l.expressMode?.type === CAPSULE ? [['Express angles', anglesRow(l)]] : []),
    ['Connection', l.t.label],
  ];
  dl.innerHTML = '';
  for (const [k, v] of rows) {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    dl.append(dt, dd);
  }
}

// dθ's top bit (js/express.js): read as Slamtec's SDK does until a check against the standard scan says otherwise.
function anglesRow(l) {
  if (l.signCheck === 'checking') return 'Checking against the standard scan…';
  const how = l.dsign === 'doc' ? 'As Slamtec’s protocol document reads them' : 'As Slamtec’s SDK reads them';
  if (l.dsign) return `${how} (checked against the standard scan)`;
  return l.signCheck === 'unsettled' ? `${how} (the check against the standard scan couldn’t tell)` : `${how} (no check needed yet)`;
}

function expressRow(l) {
  const m = l.expressMode;
  if (m) return m.us ? `In use, ${Math.round(1e6 / m.us).toLocaleString('en-US')} samples a second` : 'In use';
  return l.expressWhy ? `Not in use: ${l.expressWhy}` : 'Starting…';
}

// ---------- capturing ----------

// The capture button names the next room on the house list, for a real lidar.
function captureLabel() {
  const next = !state.demo && state.lidar ? nextName() : null;
  return next ? `Capture ${next}` : 'Capture';
}
function setCaptureButton(text) {
  $('capture').textContent = text;
  // a long delay to leave the room, offered beside Capture unless the countdown already is that long
  $('capture-late').hidden = !!state.capture || settings.countdown >= LATE;
}
const LATE = 10; // seconds: Start after 10 s

function cancelCapture() {
  const c = state.capture;
  if (!c) return;
  clearInterval(c.timer);
  clearTimeout(c.stall);
  state.capture = null;
  $('countdown').hidden = true;
  setCaptureButton(captureLabel());
}

// A capture that went wrong: said on screen, and with a low tone and a long buzz for someone out of the room.
function failCapture(text) {
  cancelCapture();
  cue('fail');
  toast(text, 7000);
}

let holding = false; // a capture waiting for the express angle check
async function capture(second = false, delay = settings.countdown) {
  if (state.capture) { cancelCapture(); toast('Capture cancelled.'); return; }
  if (!state.lidar) return;
  if (settings.cues) cues.prime(); // this tap is what lets the page make a sound once the countdown is over
  clearPreview();
  if (state.lidar.settling) { // the express scan's angle check (js/lidar.js, checkSign) has the scan for a moment
    if (holding) return;
    holding = true;
    toast('One moment: Sweep is checking the express scan against the standard scan.');
    try { await state.lidar.settling.catch(() => {}); } finally { holding = false; }
    if (!state.lidar || state.capture) return;
  }
  if (!state.lidar.motorOn) await setMotor(true);
  if (!state.lidar.scanning) { try { await state.lidar.startScan(); } catch (err) { toast(explain(err), 6000); return; } }
  const c = { phase: 'countdown', revs: [], second };
  state.capture = c;
  setCaptureButton('Cancel');
  const overlay = $('countdown');
  let n = delay;
  const look = () => {
    c.phase = 'look';
    c.revs = [];
    c.started = Date.now();
    $('count-text').textContent = 'Looking. Stay below the beam.';
    cue('start');
    clearTimeout(c.stall);
    c.stall = setTimeout(() => {
      if (state.capture === c && !c.revs.length) failCapture('The lidar isn’t sending a scan. Is it spinning? Try Restart the lidar.');
    }, 3000);
    c.timer = setInterval(() => {
      const t = (Date.now() - c.started) / 1000;
      $('count-num').textContent = `${Math.min(t, settings.seconds).toFixed(1)}`;
      // turns came, then stopped: the motor stalled, the lidar went into protection stop, or a plug came loose
      if (c.revs.length && Date.now() - c.lastRev > 1500) {
        failCapture('The lidar stopped sending its scan part-way through the look. Is it still spinning? Try Restart the lidar.');
        return;
      }
      if (t >= settings.seconds && c.revs.length >= 5) finishLook(c);
    }, 100);
  };
  overlay.hidden = false;
  if (n > 0) {
    $('count-num').textContent = String(n);
    $('count-text').textContent = second ? 'Move to the other side of the lidar, below the beam'
      : n >= LATE ? (settings.cues ? 'Step out of the room. A tone sounds when the look starts, and again when it’s done.' : 'Step out of the room until the plan is on screen.')
      : 'Get below the beam, or step out of the room';
    c.timer = setInterval(() => {
      n--;
      if (n > 0) $('count-num').textContent = String(n);
      else { clearInterval(c.timer); look(); }
    }, 1000);
  } else look();
}

function finishLook(c) {
  clearInterval(c.timer);
  clearTimeout(c.stall);
  state.capture = null;
  $('countdown').hidden = true;
  setCaptureButton(captureLabel());
  const look = makeLook(c.revs, { hz: spinRate() });
  // Nothing between 15 cm and 12 m (the lidar covered or boxed, a hand round it, nothing in reach): no room to draw.
  let inRange = 0;
  for (const d of look.q2) if (d / 4000 >= PLAN.minRange && d / 4000 <= PLAN.maxRange) inRange++;
  if (inRange < 50) { cue('fail'); toast('The lidar got nothing back between 15 cm and 12 m. Is something covering it?', 7000); return; }
  cue('end');
  state.lidar?.t.hint?.('captured');
  if (c.second && canSecondLook()) {
    state.room.looks.push(look);
    computePlan();
    if (state.saved) persist();
  } else {
    const n = listRooms().length + 1;
    // a sample room keeps its own name, so it never ticks a real room off the house list
    const name = state.sampleName ? `${state.sampleName} (sample)` : nextName() || `Room ${n}`;
    state.room = {
      id: null, name, created: Date.now(),
      looks: [look], straighten: settings.straighten, device: { ...state.lidar?.info },
    };
    state.saved = false;
    state.session = state.room;
    computePlan();
  }
  state.planFrom = 'scan';
  show('plan');
  renderPlan();
}

// ---------- the plan ----------

function computePlan() {
  const r = state.room;
  state.base = r.shape ? planFromShape(r.shape) : makePlan(r.looks, { correction: settings.correction, straighten: r.straighten !== false });
  // the fixes made by hand, played back on what Sweep drew; and the furniture, which the drawing and exports carry
  r.edits ||= [];
  r.furniture ||= [];
  if (!r.shape) r.edits = atCorrection(r.edits, settings.correction); // pinned where the walls are at this correction
  const { plan, missed } = applyEdits(state.base, r.edits);
  plan.furniture = r.furniture;
  state.plan = plan;
  state.missed = missed;
  state.highlight = -1;
}

function noticeText(plan, looks) {
  const out = [];
  // a later look turned further than plan.js lines up: it's merged as it is, and the walls can come out doubled or off
  if (plan.unaligned?.length) {
    const n = plan.unaligned.map(i => i + 1);
    const which = n.length === 1 ? `Look ${n[0]}` : `Looks ${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
    out.push(looks === 2
      ? 'The two looks didn’t line up; the lidar may have turned between them. Capture this room again.'
      : `${which} didn’t line up with the first; the lidar may have turned between them. Capture this room again.`);
  }
  if (plan.rough) out.push('Sweep couldn’t find enough straight walls, so this outline follows the points themselves. Check the lidar sits above the furniture, at about chest height.');
  if (plan.blocked.length) {
    const deg = plan.blocked.reduce((s, b) => s + b.width, 0);
    out.push(looks < 2
      ? `Something close to the lidar blocked ${deg}° of its view, probably you. Move to the other side of the lidar and tap Second look.`
      : `Something close to the lidar still blocks ${deg}° of its view. If it’s furniture, move the lidar and capture again; if not, carry on.`);
  } else if (!plan.rough && plan.seenShare < 0.6) {
    out.push('Sweep had to guess some of the walls (the dashed lines). Stand the lidar where it can see more of the room, or take a second look.');
  }
  return out;
}

function renderPlan() {
  const r = state.room, p = state.plan;
  if (!r || !p) return;
  if (document.activeElement !== $('room-name')) $('room-name').value = r.name;
  $('size').textContent = fmtSize(p.box.w, p.box.h, units());
  $('area').textContent = fmtArea(p.area, units());
  const turns = r.looks.reduce((s, l) => s + l.revs, 0);
  $('looks').textContent = r.shape
    ? `From a plan link: the drawing only, so it can’t be re-planned or checked against a tape. Perimeter ${fmtLength(p.perimeter, units())}.`
    : `${plural(r.looks.length, 'look', 'looks')}, ${plural(turns, 'turn', 'turns')} of the lidar. Perimeter ${fmtLength(p.perimeter, units())}; ${Math.round(p.seenShare * 100)}% of it seen, the rest inferred.`;
  const notes = r.shape ? [] : noticeText(p, r.looks.length);
  const missed = missedText();
  if (missed) notes.push(missed);
  $('notice').hidden = !notes.length;
  $('notice').innerHTML = notes.map(t => `<p>${t}</p>`).join('');
  drawPlan();
  // walls
  const walls = $('walls');
  walls.innerHTML = '';
  p.runs.forEach((run, i) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-pressed', String(i === state.highlight));
    const bits = [];
    if (run.openings.length) bits.push(run.openings.length === 1 ? 'with an opening' : `with ${run.openings.length} openings`);
    if (run.locked) bits.push('locked to your tape');
    else if (mostlyHidden(run)) bits.push('mostly hidden from the lidar');
    b.innerHTML = `<span><span>Wall ${i + 1}</span> <span class="sub"></span></span><span class="len"></span>`;
    b.querySelector('.sub').textContent = bits.join(', ');
    b.querySelector('.len').textContent = fmtLength(run.len, units());
    b.addEventListener('click', () => {
      state.highlight = state.highlight === i ? -1 : i;
      renderPlan();
      if (state.highlight !== i) return;
      if (state.room.shape) toast('This room came from a plan link: Sweep has its drawing, not what the lidar saw, so it can’t check a wall against a tape.', 6000);
      else openCalibrate(i);
    });
    li.append(b);
    walls.append(li);
  });
  const ops = $('openings');
  ops.innerHTML = '';
  p.runs.forEach((run, i) => run.openings.forEach(o => {
    const li = document.createElement('li');
    li.className = 'static';
    li.innerHTML = `<span>${o.kind === 'door' ? 'Door' : o.kind === 'window' ? 'Window' : 'Opening'} in wall ${i + 1}</span><span class="len"></span>`;
    li.querySelector('.len').textContent = fmtLength(o.width, units());
    ops.append(li);
  }));
  $('openings-sec').hidden = !p.openings.length;
  // actions
  $('plan-back').textContent = planBack() === 'scan' ? 'Lidar' : 'Rooms';
  $('second').hidden = !canSecondLook();
  $('second').textContent = r.looks.length > 1 ? 'Another look' : 'Second look';
  $('save').textContent = state.saved ? 'Saved' : 'Save room';
  $('save').disabled = state.saved;
  // after saving a room just captured, straight on to the next one
  $('next-room').hidden = !(state.saved && state.lidar && state.session === state.room);
  $('delete').hidden = !state.saved;
  $('show-points').checked = !!settings.points;
  $('straighten').checked = r.straighten !== false;
  $('points-toggle').hidden = $('straighten-toggle').hidden = !!r.shape;
  $('share').hidden = single || !(navigator.canShare && navigator.share);
  $('share-link').hidden = !canLink();
  $('export-sec').hidden = single;
  renderMaterials();
  renderFixes();
  planPanel.render();
}

// The plan's drawing, on its own: redrawn as a piece of furniture is dragged, with the drawing held still meanwhile.
let planFrame = null;
function drawPlan() {
  const p = state.plan;
  if (!p) return;
  const box = $('plan-svg');
  const w = Math.max(280, Math.round(box.clientWidth || 360));
  box.innerHTML = planSvg(p, {
    width: w, height: w, units: units(), points: settings.points, highlight: state.highlight, frame: planFrame,
    edge: state.fix ? state.fix.k : -1, piece: planPanel.selected(), clear: planPanel.clearances(),
  });
  box.classList.toggle('grab', planPanel.selected() >= 0);
}

// ---------- fixing the plan by hand ----------

function missedText() {
  const m = state.missed;
  if (!m || !m.length || !state.room?.edits) return null;
  const list = m.map(x => `${editText(state.room.edits[x.i], state.plan, units())} (${WHY[x.why]})`).join('; ');
  return m.length === 1
    ? `One of your fixes doesn’t fit the plan now and is left out: ${list}. It stays under Fixes, in case the plan changes back.`
    : `${m.length} of your fixes don’t fit the plan now and are left out: ${list}. They stay under Fixes, in case the plan changes back.`;
}

function renderFixes() {
  const r = state.room;
  r.edits ||= [];
  const list = $('fixes');
  list.innerHTML = '';
  const missed = new Map((state.missed || []).map(m => [m.i, m.why]));
  r.edits.forEach((ed, i) => {
    const text = editText(ed, state.plan, units());
    const li = document.createElement('li');
    if (missed.has(i)) li.className = 'missed';
    li.innerHTML = '<span></span>';
    li.querySelector('span').textContent = missed.has(i) ? `${text} (left out: ${WHY[missed.get(i)]})` : text;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'quiet';
    b.textContent = 'Remove';
    b.setAttribute('aria-label', `Remove: ${text}`);
    b.addEventListener('click', () => { r.edits.splice(i, 1); editsChanged(`Removed: ${text}.`); });
    li.append(b);
    list.append(li);
  });
  $('fix-undo').hidden = !r.edits.length;
}

// After an edit is added or taken away: the plan again, saved if the room is.
function editsChanged(message) {
  computePlan();
  renderPlan();
  if (state.saved) persist();
  if (message) toast(message, 4500);
}

const OPEN = new Set(['opening', 'door', 'window']);
const runOf = (p, e) => p.runs.find(r => r.edges.includes(e));
const edgeMid = e => [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2];
const KIND_WORD = { wall: 'wall', inferred: 'guessed', opening: 'opening', door: 'door', window: 'window' };
const DOOR_WIDTH = { ft: 0.8128, m: 0.8 }; // 2' 8", or 80 cm

function openFix(k, at) {
  const p = state.plan;
  if (!p || !p.edges[k]) return;
  state.fix = { k, at: at || edgeMid(p.edges[k]) };
  const sel = $('fix-edge');
  sel.innerHTML = '';
  p.edges.forEach((e, j) => {
    const o = document.createElement('option');
    o.value = String(j);
    o.textContent = `Wall ${p.runs.indexOf(runOf(p, e)) + 1}: ${e.mirror ? 'mirror' : KIND_WORD[e.kind]}, ${fmtLength(e.len, units())}`;
    sel.append(o);
  });
  $('fix-width').value = fmtLength(DOOR_WIDTH[units()], units());
  showFix();
  if (!$('fix-dlg').open) $('fix-dlg').showModal();
  drawPlan();
}

function showFix() {
  const p = state.plan, e = p.edges[state.fix.k];
  const run = runOf(p, e), n = p.runs.indexOf(run) + 1;
  const open = OPEN.has(e.kind) || !!e.mirror;
  $('fix-edge').value = String(state.fix.k);
  $('fix-what').textContent = open
    ? `${fmtLength(e.len, units())} that Sweep saw through, or that was marked by hand. Say what it is.`
    : e.kind === 'inferred'
      ? `${fmtLength(e.len, units())} that Sweep guessed: a corner was hidden from the lidar. Say it’s a wall, or put a door, window or opening in it where you tapped.`
      : `${fmtLength(e.len, units())} of wall the lidar saw. Put a door, window or opening in it where you tapped.`;
  const now = e.mirror ? 'mirror' : e.kind;
  for (const kind of ['wall', 'door', 'window', 'mirror', 'opening']) {
    const b = $(`fix-${kind}`);
    b.setAttribute('aria-pressed', String(now === kind));
    b.hidden = kind === 'mirror' && !open;
  }
  $('fix-kinds-legend').textContent = open || e.kind === 'inferred' ? 'It’s a' : 'Put in a';
  $('fix-width-f').hidden = open;
  $('fix-lock-h').textContent = `Lock wall ${n} to the tape`;
  $('fix-run').textContent = run.locked
    ? `Wall ${n} is locked to ${fmtLength(run.locked, units())}. Lock it again to change it, or unlock it.`
    : `Wall ${n} measures ${fmtLength(run.len, units())}. Type what your tape says and the plan stretches round it, for this room only. To correct every room’s distances, use the walls list instead.`;
  $('fix-unlock').hidden = !run.locked;
  $('fix-len').value = '';
  $('fix-msg').textContent = '';
}

function closeFix() { if ($('fix-dlg').open) $('fix-dlg').close('close'); }

// A new edit, played back at once: one that doesn't take (it can't, as a rule) is dropped and said so.
function addFix(ed, says) {
  if (!state.room.shape) ed.c = settings.correction; // the correction it was made at, so a new one can move it with its wall
  state.room.edits.push(ed);
  const i = state.room.edits.length - 1;
  closeFix();
  computePlan();
  const miss = state.missed.find(m => m.i === i);
  if (miss) {
    state.room.edits.pop();
    editsChanged(`Couldn’t do that: ${WHY[miss.why]}.`);
    return;
  }
  editsChanged(says || `${editText(ed, state.plan, units())}.`);
}

function applyKind(kind) {
  const p = state.plan, f = state.fix;
  if (!f) return;
  const e = p.edges[f.k];
  const open = OPEN.has(e.kind) || !!e.mirror;
  const now = e.mirror ? 'mirror' : e.kind;
  if (now === kind) { closeFix(); return; }
  if (open || kind === 'wall') { addFix(kindEdit(e, kind)); return; }
  const w = parseLength($('fix-width').value, units());
  if (!w || w < 0.3 || w > 6) { $('fix-msg').textContent = `Type its width, like ${units() === 'm' ? '80 cm' : '2\' 8"'}.`; return; }
  const c = fitOnEdge(e, f.at, w);
  if (!c) { $('fix-msg').textContent = `That’s wider than this stretch (${fmtLength(e.len, units())}).`; return; }
  addFix(addEdit(e, c, w, kind));
}

// The locks on wall n, by where they point.
const locksOn = (p, n) => state.room.edits.filter(ed => ed.t === 'len' && wallNumber(p, ed.at, ed.dir) === n);

function lockWall() {
  const p = state.plan, e = p.edges[state.fix.k];
  let run = runOf(p, e);
  const n = p.runs.indexOf(run) + 1;
  const tape = parseLength($('fix-len').value, units());
  if (!tape) { $('fix-msg').textContent = 'Type a length like 12\' 4" or 3.76 m.'; return; }
  if (Math.abs(tape - run.len) > 0.5 * run.len) { $('fix-msg').textContent = 'That’s more than half the wall’s length away from Sweep’s figure. Measure the same wall, corner to corner.'; return; }
  if (run.locked) {
    // a new lock replaces the old one: the wall as it is without it
    const mid = edgeMid(run), u = [run.b[0] - run.a[0], run.b[1] - run.a[1]];
    const old = locksOn(p, n);
    state.room.edits = state.room.edits.filter(ed => !old.includes(ed));
    computePlan();
    run = state.plan.runs.reduce((best, r) => {
      const same = (r.b[0] - r.a[0]) * u[0] + (r.b[1] - r.a[1]) * u[1] > 0;
      const d = Math.hypot(edgeMid(r)[0] - mid[0], edgeMid(r)[1] - mid[1]);
      return same && (!best || d < best.d) ? { r, d } : best;
    }, null)?.r || run;
  }
  addFix(lockEdit(run, tape), `Wall ${n} locked to ${fmtLength(tape, units())}.`);
}

$('fix-edge').addEventListener('change', e => { const k = +e.target.value; state.fix = { k, at: edgeMid(state.plan.edges[k]) }; showFix(); drawPlan(); });
for (const kind of ['wall', 'door', 'window', 'mirror', 'opening']) $(`fix-${kind}`).addEventListener('click', () => applyKind(kind));
$('fix-lock').addEventListener('click', lockWall);
$('fix-len').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault?.(); lockWall(); } });
$('fix-unlock').addEventListener('click', () => {
  const p = state.plan, n = p.runs.indexOf(runOf(p, p.edges[state.fix.k])) + 1;
  const old = locksOn(p, n);
  state.room.edits = state.room.edits.filter(ed => !old.includes(ed));
  closeFix();
  editsChanged(`Wall ${n} unlocked.`);
});
$('fix-dlg').addEventListener('close', () => { state.fix = null; drawPlan(); });
$('fix-open').addEventListener('click', () => {
  const p = state.plan;
  if (!p) return;
  const k = p.edges.findIndex(e => OPEN.has(e.kind));
  openFix(k >= 0 ? k : 0);
});
$('fix-undo').addEventListener('click', () => {
  const r = state.room;
  if (!r || !r.edits.length) return;
  const ed = r.edits.pop();
  editsChanged(`Undone: ${editText(ed, state.plan, units())}.`);
});

// ---------- furniture on the plan ----------

const clean = f => ({ name: f.name, w: f.w, d: f.d, x: Math.round(f.x * 10000) / 10000, y: Math.round(f.y * 10000) / 10000, rot: f.rot || 0, ...(f.flat ? { flat: true } : {}) });
const planPanel = furniturePanel({
  $, prefix: 'plan', units, toast, redraw: () => drawPlan(),
  host: {
    pieces: () => state.room?.furniture || [],
    walls: () => state.plan?.edges || [],
    outlines: () => (state.plan ? [state.plan.outline] : []),
    commit(i, f, save) { (state.room.furniture ||= [])[i] = clean(f); if (save && state.saved) persist(); },
    remove(i) { state.room.furniture.splice(i, 1); if (state.saved) persist(); },
    add(f) { (state.room.furniture ||= []).push(clean(f)); if (state.plan) state.plan.furniture = state.room.furniture; if (state.saved) persist(); },
    where: () => middleOf(state.plan.outline),
  },
});

// The drawing: tap an edge to fix it; tap a piece to pick it up, then drag it.
const planBoard = makeBoard($('plan-svg'), {
  pick(p) {
    if (!state.plan) return null;
    const i = planPanel.pick(p);
    if (i >= 0) return { kind: 'piece', i };
    let best = -1, bd = 26 / planBoard.pxPerM();
    state.plan.edges.forEach((e, k) => { const d = toSegment(p, e.a, e.b); if (d < bd) { bd = d; best = k; } });
    return best >= 0 ? { kind: 'edge', k: best, p } : null;
  },
  canDrag: (t, e) => t.kind === 'piece' && planPanel.canDrag(t.i, e),
  tap(t) {
    if (t?.kind === 'piece') { planPanel.select(planPanel.selected() === t.i ? -1 : t.i); return; }
    if (planPanel.selected() >= 0) { planPanel.select(-1); return; }
    if (t?.kind === 'edge') openFix(t.k, t.p);
  },
  start(t, p) {
    const f = $('plan-svg').querySelector('svg')?.getAttribute('data-frame')?.split(',').map(Number);
    if (f) planFrame = { ox: f[0], oy: f[1], s: f[2] };
    planPanel.start(t.i, p);
  },
  move(t, p, from) { planPanel.move(t.i, p, from, planBoard.pxPerM()); },
  drop(t, p) { planPanel.drop(t.i, p); planFrame = null; drawPlan(); },
  key: e => planPanel.key(e),
});

// ---------- materials ----------

const roomCeiling = () => state.room?.ceiling || settings.ceiling || CEILING[units()];

function renderMaterials() {
  const p = state.plan, r = state.room;
  if (!p || !r) return;
  const m = materials(p, { ceiling: roomCeiling(), waste: settings.waste, windowHeight: WINDOW[units()] });
  const dl = $('materials');
  dl.innerHTML = '';
  for (const [k, v, note] of materialsRows(m, units())) {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd');
    dd.innerHTML = '<span class="len"></span> <span class="sub"></span>';
    dd.querySelector('.len').textContent = v;
    dd.querySelector('.sub').textContent = note;
    dl.append(dt, dd);
  }
  $('mat-note').textContent = m.windows
    ? `Doors and openings are left out of the baseboard, and out of the walls full height. Windows keep the baseboard under them and come out of the walls ${fmtLength(m.windowHeight, units())} high.`
    : 'Sweep can’t tell a door from a window, so every opening is left out of the baseboard, and out of the walls full height. Tap one on the drawing to mark it.';
  if (document.activeElement !== $('mat-ceiling')) $('mat-ceiling').value = fmtLength(roomCeiling(), units());
  $('mat-waste').value = String(Math.round(settings.waste * 100));
}

function summaryOf(plan) {
  const r3 = v => Math.round(v * 1000) / 1000;
  return { w: r3(plan.box.w), h: r3(plan.box.h), area: r3(plan.area), outline: plan.outline.map(p => [r3(p[0]), r3(p[1])]) };
}

function persist() {
  const r = state.room;
  if (!r.id) r.id = newId();
  r.updated = Date.now();
  const record = r.shape
    ? { id: r.id, name: r.name, created: r.created, updated: r.updated, shape: r.shape, from: 'link' }
    : { id: r.id, name: r.name, created: r.created, updated: r.updated, straighten: r.straighten !== false, device: r.device, looks: r.looks.map(encodeLook) };
  if (r.ceiling) record.ceiling = r.ceiling;
  if (r.edits?.length) record.edits = r.edits;
  if (r.furniture?.length) record.furniture = r.furniture.map(clean);
  try {
    saveRoom(record, summaryOf(state.plan));
    state.saved = true;
    return true;
  } catch (err) {
    toast(err.message === 'full' ? 'This browser’s storage is full. Back up your rooms in Settings, then delete some.' : 'Couldn’t save the room.', 7000);
    return false;
  }
}

function openRoom(id) {
  const rec = loadRoom(id);
  if (!rec) { toast('That room is missing.'); return; }
  try {
    state.room = rec.shape ? { ...rec, shape: checkShape(rec.shape), looks: [] } : { ...rec, looks: rec.looks.map(decodeLook) };
    state.room.edits = checkEdits(rec.edits);
    state.room.furniture = checkPieces(rec.furniture);
  } catch {
    toast('That room’s data is damaged.');
    return;
  }
  state.saved = true;
  state.planFrom = 'home';
  planPanel.select(-1);
  computePlan();
  show('plan');
  renderPlan();
}

// ---------- calibrating against a tape ----------

// The most a tape check may correct, on its own and with the corrections already set: a working A1 has been found
// reading as much as 6 to 9% long, so this leaves room for that and still catches the wrong wall measured.
const LIMIT = 0.15;
// Less than half of the wall was seen; its length comes partly from the walls either side, so it can't check the lidar.
const mostlyHidden = run => !run.len || run.seen / run.len < 0.5;
const GUESSED = 'Sweep had to guess most of this wall. Check a wall it saw end to end.';

// The wall as the lidar measured it, before any fixes by hand: the base plan's wall running the same way, nearest it.
function lidarRun(run) {
  const base = state.base;
  if (!base || base === state.plan) return run;
  const m = [(run.a[0] + run.b[0]) / 2, (run.a[1] + run.b[1]) / 2], u = [run.b[0] - run.a[0], run.b[1] - run.a[1]];
  let best = run, bd = Infinity;
  for (const r of base.runs) {
    const v = [r.b[0] - r.a[0], r.b[1] - r.a[1]];
    if (u[0] * v[0] + u[1] * v[1] <= 0 || Math.abs(u[0] * v[1] - u[1] * v[0]) > 0.05 * Math.hypot(...u) * Math.hypot(...v)) continue;
    const d = Math.abs((v[0] * (m[1] - r.a[1]) - v[1] * (m[0] - r.a[0])) / Math.hypot(...v));
    if (d < bd) { bd = d; best = r; }
  }
  return best;
}
const LOCKED = 'This wall is locked to your tape, so it can’t check the lidar. Check another wall, or unlock it under Fixes.';

let calRun = -1;
function openCalibrate(i) {
  calRun = i;
  const shown = state.plan.runs[i];
  const run = lidarRun(shown);
  $('cal-h').textContent = `Check wall ${i + 1}`;
  $('cal-measured').textContent = fmtLength(run.len, units());
  $('cal-tape').value = '';
  $('cal-result').textContent = shown.locked ? LOCKED : mostlyHidden(run) ? GUESSED : '';
  $('cal-apply').disabled = true;
  $('calibrate').showModal();
  $('cal-tape').focus();
}

function calFactor() {
  const run = state.plan.runs[calRun] && lidarRun(state.plan.runs[calRun]);
  const tape = parseLength($('cal-tape').value, units());
  if (!run || !tape) return null;
  return tape / run.len;
}

$('cal-tape').addEventListener('input', () => {
  const say = (text, usable = false) => { $('cal-result').textContent = text; $('cal-apply').disabled = !usable; };
  if (state.plan.runs[calRun]?.locked) { say(LOCKED); return; }
  if (mostlyHidden(lidarRun(state.plan.runs[calRun]))) { say(GUESSED); return; }
  const f = calFactor();
  if (!f) { say('Type a length like 12\' 4" or 3.76 m.'); return; }
  const pct = (f - 1) * 100;
  if (Math.abs(pct) > LIMIT * 100) { say('That’s more than 15% off. Measure the same wall, corner to corner.'); return; }
  if (Math.abs(pct) < 0.3) { say('Within 0.3%: nothing to correct.'); return; }
  // each check multiplies the correction already set, so the limit holds for the total too
  if (Math.abs(settings.correction * f - 1) > LIMIT) { say('That would take the correction past 15% in all. Remove it in Settings, then check a long wall again.'); return; }
  say(`Sweep reads ${Math.abs(pct).toFixed(1)}% ${pct > 0 ? 'short' : 'long'}. Use it, and every room gets that correction.`, true);
});

$('calibrate').addEventListener('close', () => {
  if ($('calibrate').returnValue !== 'apply' || $('cal-apply').disabled) return;
  const f = calFactor();
  if (!f) return;
  settings.correction = Math.round(settings.correction * f * 10000) / 10000;
  correctionChanged();
  renderPlan();
  toast(`Distance correction set: ${correctionText()}.`);
});

// A new correction applies to every room: the one on screen, and each saved room's size and area on Rooms.
function correctionChanged() {
  store();
  if (state.room) { computePlan(); if (state.saved) persist(); }
  const rows = listRooms();
  for (const row of rows) {
    const rec = loadRoom(row.id);
    if (!rec || rec.shape) continue; // a room from a plan link keeps the figures it came with
    try { Object.assign(row, summaryOf(planOf(rec))); } catch { /* damaged: its old figures stay */ }
  }
  try { saveIndex(rows); } catch { /* storage full: the old figures stay */ }
}

function correctionText() {
  const pct = (settings.correction - 1) * 100;
  return Math.abs(pct) < 0.05 ? 'None' : `${pct > 0 ? '+' : '−'}${Math.abs(pct).toFixed(1)}%`;
}

// ---------- motor ----------

async function setMotor(on) {
  if (!state.lidar) return;
  const lidar = state.lidar;
  await lidar.setMotor(on);
  $('motor').textContent = on ? 'Stop the motor' : 'Start the motor';
  if (!on) {
    // The scan stops first (see Lidar.setMotor), so no measurements come to tell whether the motor really stopped.
    const note = $('motor-note');
    note.hidden = false;
    note.textContent = 'Scan stopped and motor switched off; Capture starts them again. This adapter may hold the motor on: if the top keeps spinning, that’s fine, and it stops when you unplug the cable.';
    return;
  }
  $('motor-note').hidden = true;
  // An A1 can stop measuring while its motor is stopped, so once the motor has had a moment to spin up, start the
  // scan again (a fresh STOP and SCAN, which does no harm if it never stopped).
  await new Promise(r => setTimeout(r, 600));
  if (state.lidar !== lidar || !lidar.motorOn) return;
  try { await lidar.startScan(); } catch (err) { toast(explain(err), 6000); }
}

// ---------- wiring up ----------

$('connect').addEventListener('click', connect);
$('demo').addEventListener('click', () => { if (connecting) return; if (state.lidar && state.demo) show('scan'); else startDemo(); });
$('capture').addEventListener('click', () => capture(false));
$('disconnect').addEventListener('click', async () => { await stopLidar(false); show('home'); });
$('motor').addEventListener('click', () => setMotor(!state.lidar?.motorOn));
$('health-check').addEventListener('click', async () => {
  if (!state.lidar) return;
  try { await state.lidar.refreshHealth(); renderDevice(); toast(`Health: ${state.lidar.health.text}`); } catch (err) { toast(explain(err), 6000); }
});
$('reset').addEventListener('click', async () => {
  const l = state.lidar;
  if (!l) return;
  toast('Restarting the lidar…');
  try {
    await l.reset();
    await l.setMotor(true);
    await l.refreshHealth();
    renderDevice();
    if (l.health.status === 2) { toast(explain(new Error(`health error, code ${healthCode(l.health)}`)), 8000); return; }
    await l.startScan();
    toast('Restarted.');
  } catch (err) { toast(explain(err), 6000); }
});

for (const b of document.querySelectorAll('[data-go]')) {
  b.addEventListener('click', () => {
    const onPlan = document.body.dataset.screen === 'plan';
    let to = onPlan ? planBack() : b.dataset.go;
    if (document.body.dataset.screen === 'sheet' && state.sheetFloor) to = 'floor';
    if (onPlan && !state.saved && state.room) {
      if (Date.now() - state.discardArmed > 4000) {
        state.discardArmed = Date.now();
        toast(`This room isn’t saved. Tap ${b.textContent} again to leave it.`, 4000);
        return;
      }
      state.discardArmed = 0;
      state.room = null;
    }
    show(to);
  });
}

$('second').addEventListener('click', () => {
  if (!state.lidar) return;
  show('scan');
  capture(true);
});
$('save').addEventListener('click', () => {
  if (!persist()) return;
  renderPlan();
  const house = settings.house || [];
  const next = nextName();
  if (!house.length || state.room.shape || state.demo) toast(`Saved ${state.room.name}.`);
  else toast(next ? `Saved ${state.room.name}. Next on the list: ${next}.` : `Saved ${state.room.name}. That’s every room on the list.`, 4500);
});
// Next room: back to the live view, ready to capture the next one (in a sample, the next sample room).
$('next-room').addEventListener('click', () => {
  if (!state.lidar) return;
  if (state.demo) { startDemo(); return; }
  state.session = null;
  show('scan');
});
$('capture-late').addEventListener('click', () => capture(false, LATE));
$('room-name').addEventListener('change', () => {
  const v = $('room-name').value.trim();
  if (!state.room) return;
  state.room.name = v || state.room.name;
  $('room-name').value = state.room.name;
  if (state.saved) persist();
});
$('show-points').addEventListener('change', e => { settings.points = e.target.checked; store(); renderPlan(); });
$('mat-ceiling').addEventListener('change', () => {
  const v = parseLength($('mat-ceiling').value, units());
  if (!v || v < 1.5 || v > 8) { toast('Type a ceiling height like 8\' or 2.4 m.'); $('mat-ceiling').value = fmtLength(roomCeiling(), units()); return; }
  settings.ceiling = v; // the next room starts from this height too
  store();
  if (state.room) { state.room.ceiling = v; if (state.saved) persist(); }
  renderMaterials();
});
$('mat-waste').addEventListener('change', e => { settings.waste = +e.target.value / 100; store(); renderMaterials(); });
$('mat-copy').addEventListener('click', async () => {
  const p = state.plan, r = state.room;
  if (!p || !r) return;
  const text = materialsText(r.name, materials(p, { ceiling: roomCeiling(), waste: settings.waste, windowHeight: WINDOW[units()] }), units());
  toast(await copyText(text) ? 'Materials copied.' : 'Couldn’t copy here. Select the figures and copy them.');
});
$('straighten').addEventListener('change', e => {
  if (!state.room) return;
  state.room.straighten = e.target.checked;
  computePlan();
  renderPlan();
  if (state.saved) persist();
});
$('delete').addEventListener('click', e => {
  const b = e.currentTarget;
  if (b.dataset.armed !== '1') {
    b.dataset.armed = '1';
    b.textContent = 'Tap again to delete';
    setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Delete room'; }, 4000);
    return;
  }
  b.dataset.armed = '';
  b.textContent = 'Delete room';
  deleteRoom(state.room.id);
  try { saveFloors(listFloors().map(f => ({ ...f, rooms: f.rooms.filter(r => r.id !== state.room.id), separate: (f.separate || []).filter(x => !x.includes(state.room.id)) }))); } catch { /* storage full: it's skipped when drawn */ }
  toast(`Deleted ${state.room.name}.`);
  state.room = null;
  state.saved = false;
  show('home');
});

for (const b of document.querySelectorAll('[data-export]')) {
  b.addEventListener('click', async () => {
    const r = state.room, p = state.plan;
    if (!r || !p) return;
    const kind = b.dataset.export;
    try {
      if (kind === 'png') download(await imageBlob(r, p, units()), fileName(r, 'png'));
      else if (kind === 'svg') download(new Blob([await drawingSvg(r, p, units())], { type: 'image/svg+xml' }), fileName(r, 'svg'));
      else if (kind === 'dxf') download(new Blob([dxf(p)], { type: 'application/dxf' }), fileName(r, 'dxf'));
      else if (kind === 'share') {
        const file = new File([await imageBlob(r, p, units())], fileName(r, 'png'), { type: 'image/png' });
        if (navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: r.name, text: `${r.name}: ${fmtSize(p.box.w, p.box.h, units())}, ${fmtArea(p.area, units())}` });
        else download(file, file.name);
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      toast('Couldn’t export that here. Open Sweep at sweep.junkdrawer.works to export.', 6000);
    }
  });
}

// ---------- plan links ----------

// A link carrying rooms' drawings in its fragment (#plan=…), which never leaves the browser that opens it.
async function linkFor(rooms) {
  const base = single || !/^https?:$/.test(location.protocol) ? SITE : location.origin + location.pathname;
  return `${base}#plan=${await encodeLink(rooms, units())}`;
}

async function showLink(rooms, what) {
  let url;
  try { url = await linkFor(rooms); } catch { toast('Couldn’t make a link here.'); return; }
  $('link-what').textContent = what;
  $('link-url').value = url;
  $('link-share').hidden = !navigator.share || single;
  $('link-dlg').showModal();
}

$('share-link').addEventListener('click', () => {
  const r = state.room, p = state.plan;
  if (!r || !p) return;
  showLink([{ name: r.name, shape: shapeOf(p) }], `This link carries the drawing of ${r.name}: its outline, doors, windows and openings, the furniture Sweep saw, its name and units. Furniture you placed stays here.`);
});
$('link-all').addEventListener('click', () => {
  const rooms = [];
  for (const row of listRooms()) {
    const rec = loadRoom(row.id);
    if (!rec) continue;
    try { rooms.push({ name: rec.name, shape: shapeOf(planOf(rec)) }); } catch { /* damaged: left out */ }
  }
  if (!rooms.length) return;
  showLink(rooms, `This link carries the drawings of ${plural(rooms.length, 'room', 'rooms')}: outlines, doors, windows and openings, the furniture Sweep saw, names and units. Furniture you placed stays here.`);
});
$('link-copy').addEventListener('click', async () => {
  if (await copyText($('link-url').value)) toast('Link copied.');
  else { $('link-url').select(); toast('Couldn’t copy here. The link is selected: copy it from there.'); }
});
$('link-share').addEventListener('click', async () => {
  try { await navigator.share({ title: 'Sweep plan', url: $('link-url').value }); } catch (err) { if (err?.name !== 'AbortError') toast('Couldn’t share from here. Copy the link instead.'); }
});

// Opening a link: the rooms in it, read-only, with Save to my rooms.
async function openLinkFromHash() {
  const m = /^#plan=(.+)$/.exec(location.hash || '');
  if (!m) return false;
  let doc;
  try { doc = await decodeLink(m[1]); } catch (err) {
    forgetHash();
    toast(err.message === 'unsupported' ? 'This browser can’t open plan links. Try Chrome or Edge.' : 'That plan link is damaged or cut short. Ask for it again.', 7000);
    return false;
  }
  state.linked = { units: doc.units, rooms: doc.rooms.map(r => ({ ...r, plan: planFromShape(r.shape) })) };
  show('shared');
  return true;
}

function forgetHash() {
  try { if (/^#plan=/.test(location.hash)) globalThis.history?.replaceState?.(null, '', location.pathname + location.search); } catch { /* fine */ }
}

// Rooms from a link already saved here (same name, same size to the centimetre; a link rounds to the millimetre):
// saving the link twice doesn't make two of each.
function alreadySaved(r, rows) {
  return rows.some(row => key(row.name) === key(r.name) && Math.abs(row.area - r.plan.area) < 0.05 &&
    Math.abs(row.w - r.plan.box.w) < 0.01 && Math.abs(row.h - r.plan.box.h) < 0.01);
}

function renderShared() {
  const L = state.linked;
  if (!L) return;
  const u = L.units;
  const total = L.rooms.reduce((s, r) => s + r.plan.area, 0);
  $('shared-sum').textContent = L.rooms.length === 1
    ? `${L.rooms[0].name}: ${fmtSize(L.rooms[0].plan.box.w, L.rooms[0].plan.box.h, u)}, ${fmtArea(L.rooms[0].plan.area, u)}.`
    : `${plural(L.rooms.length, 'room', 'rooms')}, ${fmtArea(total, u)} of floor inside the walls.`;
  const list = $('shared-list');
  list.innerHTML = '';
  for (const r of L.rooms) {
    const card = document.createElement('article');
    card.className = 'shared-card';
    card.innerHTML = '<h3></h3><p class="room-meta"></p><div class="plan-wrap"><div class="plan-svg"></div></div>';
    card.querySelector('h3').textContent = r.name;
    card.querySelector('.room-meta').textContent = `${fmtSize(r.plan.box.w, r.plan.box.h, u)}, ${fmtArea(r.plan.area, u)}`;
    const w = Math.max(280, Math.min(560, Math.round(list.clientWidth || 360)));
    card.querySelector('.plan-svg').innerHTML = planSvg(r.plan, { width: w, height: w, units: u });
    list.append(card);
  }
  const rows = listRooms();
  const fresh = L.rooms.filter(r => !alreadySaved(r, rows));
  $('shared-save').disabled = !fresh.length;
  $('shared-save').textContent = fresh.length ? 'Save to my rooms' : 'Already in your rooms';
}

$('shared-save').addEventListener('click', () => {
  const L = state.linked;
  if (!L) return;
  const rows = listRooms();
  let n = 0, same = 0;
  for (const r of L.rooms) {
    if (alreadySaved(r, rows)) { same++; continue; }
    const now = Date.now();
    try { saveRoom({ id: newId(), name: r.name, created: now, updated: now, shape: r.shape, from: 'link' }, summaryOf(r.plan)); n++; } catch (err) {
      toast(err.message === 'full' ? 'This browser’s storage is full. Back up your rooms in Settings, then delete some.' : 'Couldn’t save the rooms.', 7000);
      break;
    }
  }
  if (!n && !same) return;
  forgetHash();
  state.linked = null;
  show('home');
  toast([n ? `Saved ${plural(n, 'room', 'rooms')} to Rooms.` : '', same ? (same === 1 ? 'One was already there.' : `${same} were already there.`) : ''].filter(Boolean).join(' '));
});

addEventListener('hashchange', () => { if (/^#plan=/.test(location.hash)) openLinkFromHash(); });

// ---------- the sheet: every room at one scale on one page ----------

const plans = new Map(); // room id -> { at, plan }, so the sheet and floors don't plan every room again on each change
// A saved room's record and plan (with its fixes and furniture), or null if it's gone or damaged.
function planFor(id) {
  const rec = loadRoom(id);
  if (!rec) return null;
  const at = `${rec.updated}:${settings.correction}`;
  let c = plans.get(id);
  if (!c || c.at !== at) {
    try { c = { at, plan: planOf(rec) }; } catch { return null; }
    plans.set(id, c);
  }
  return { rec, plan: c.plan };
}
function sheetRooms() {
  const out = [];
  for (const row of listRooms()) {
    if (state.sheetOff?.has(row.id)) continue;
    const got = planFor(row.id);
    if (got) out.push({ name: got.rec.name, plan: got.plan, ceiling: got.rec.ceiling || settings.ceiling || CEILING[units()] });
  }
  return out;
}
// The floor the sheet is of, if it's of one.
const sheetFloorRec = () => { const f = state.sheetFloor ? listFloors().find(x => x.id === state.sheetFloor) : null; return f ? floorNow(f) : null; };
const sheetTitle = () => sheetFloorRec()?.name || settings.sheetTitle || 'Floor plan';
const paper = () => settings.paper || (units() === 'm' ? 'a4' : 'letter');

let sheetLayout = null;
function renderSheet() {
  const fl = sheetFloorRec();
  if (!fl) state.sheetFloor = null;
  $('sheet-back').textContent = fl ? 'Floor' : 'Rooms';
  $('sheet-rooms-f').hidden = !!fl;
  const rows = fl ? [] : listRooms();
  const pick = $('sheet-rooms');
  pick.innerHTML = '';
  for (const row of rows) {
    const label = document.createElement('label');
    label.className = 'chip';
    label.innerHTML = '<input type="checkbox"> <span></span>';
    const box = label.querySelector('input');
    box.checked = !state.sheetOff?.has(row.id);
    box.addEventListener('change', () => {
      state.sheetOff ||= new Set();
      if (box.checked) state.sheetOff.delete(row.id); else state.sheetOff.add(row.id);
      renderSheet();
    });
    label.querySelector('span').textContent = row.name;
    pick.append(label);
  }
  for (const r of document.querySelectorAll('input[name="paper"]')) r.checked = r.value === paper();
  if (document.activeElement !== $('sheet-title')) $('sheet-title').value = sheetTitle();
  $('sheet-materials').checked = !!settings.sheetMaterials;
  let rooms, floor = null;
  if (fl) {
    // a whole floor: its rooms in place, as one drawing, captures of one room joined
    const m = floorModel(fl, planFor);
    rooms = m.merged.map(g => ({ name: g.name, plan: g.plan, ceiling: planFor(m.placed[g.parts[0]].id)?.rec.ceiling || settings.ceiling || CEILING[units()] }));
    floor = { name: fl.name, box: m.figures.box, outside: m.figures.outside, inner: fl.inner ?? WALLS.inner, outer: fl.outer ?? WALLS.outer };
  } else rooms = sheetRooms();
  const page = $('sheet-page');
  if (!rooms.length) { sheetLayout = null; page.innerHTML = `<p class="empty">${fl ? 'Put a room on the floor first.' : 'Pick at least one room.'}</p>`; }
  else {
    sheetLayout = layoutSheet(rooms, {
      paper: paper(), units: units(), title: sheetTitle(), date: `Made with Sweep, ${stamp(Date.now())}`,
      withMaterials: !!settings.sheetMaterials, waste: settings.waste, floor,
    });
    page.innerHTML = sheetSvg(sheetLayout);
    page.style.aspectRatio = `${sheetLayout.width} / ${sheetLayout.height}`;
  }
  $('sheet-scale').textContent = (sheetLayout ? `${plural(rooms.length, 'room', 'rooms')} at ${sheetLayout.scale.text} on ${sheetLayout.paper.name}.` : '') +
    (single ? ' To print it or save a PDF, open Sweep at sweep.junkdrawer.works.' : '');
  for (const id of ['sheet-print', 'sheet-pdf', 'sheet-share']) $(id).disabled = !sheetLayout;
  $('sheet-print').hidden = $('sheet-pdf').hidden = single; // a framed copy can't print or download
  $('sheet-share').hidden = !canShareFile('application/pdf', 'sheet.pdf');
  // the printer gets the page at its real size, so the scale holds
  let style = document.getElementById('print-page');
  if (!style && document.head) { style = document.createElement('style'); style.id = 'print-page'; document.head.append(style); }
  if (style) style.textContent = `@page { size: ${PAPER[paper()].css}; margin: 0; } @media print { #sheet-page svg { width: ${PAPER[paper()].css.split(' ')[0]}; height: ${PAPER[paper()].css.split(' ')[1]}; } }`;
}

const sheetName = () => fileName({ name: sheetTitle() }, 'pdf');
const sheetFile = () => new File([sheetPdf(sheetLayout, sheetTitle())], sheetName(), { type: 'application/pdf' });

$('open-sheet').addEventListener('click', () => { state.sheetFloor = null; show('sheet'); });
for (const r of document.querySelectorAll('input[name="paper"]')) r.addEventListener('change', () => { settings.paper = r.value; store(); renderSheet(); });
$('sheet-title').addEventListener('change', () => {
  const v = $('sheet-title').value.replace(/\s+/g, ' ').trim();
  const fl = sheetFloorRec();
  if (fl) { // a floor's sheet is titled with the floor's name: changing one changes the other
    if (v) { fl.name = v.slice(0, 40); fl.updated = Date.now(); try { saveFloors([fl, ...listFloors().filter(f => f.id !== fl.id)]); } catch { /* full */ } }
  } else { settings.sheetTitle = v.slice(0, 60) || 'Floor plan'; store(); }
  renderSheet();
});
$('sheet-materials').addEventListener('change', e => { settings.sheetMaterials = e.target.checked; store(); renderSheet(); });
$('sheet-print').addEventListener('click', () => { if (sheetLayout) window.print(); });
$('sheet-pdf').addEventListener('click', () => { if (sheetLayout) download(sheetFile(), sheetName()); });
$('sheet-share').addEventListener('click', async () => {
  if (!sheetLayout) return;
  const file = sheetFile();
  try { await navigator.share({ files: [file], title: sheetTitle() }); } catch (err) { if (err?.name !== 'AbortError') download(file, file.name); }
});

// settings
function fillSettings() {
  for (const r of document.querySelectorAll('input[name="units"]')) r.checked = r.value === settings.units;
  $('set-seconds').value = String(settings.seconds);
  $('set-countdown').value = String(settings.countdown);
  $('set-method').value = settings.method;
  $('set-correction').textContent = correctionText();
  $('reset-correction').hidden = Math.abs(settings.correction - 1) < 0.0005;
  $('set-cues').checked = !!settings.cues;
  $('set-express').checked = !!settings.express;
  $('backup-share').hidden = !canShareFile('text/plain', 'backup.txt');
}
$('open-settings').addEventListener('click', () => { fillSettings(); $('settings').showModal(); });
for (const r of document.querySelectorAll('input[name="units"]')) {
  r.addEventListener('change', () => { settings.units = r.value; store(); refresh(); });
}
$('set-seconds').addEventListener('change', e => { settings.seconds = +e.target.value; store(); });
$('set-countdown').addEventListener('change', e => { settings.countdown = +e.target.value; store(); setCaptureButton(state.capture ? 'Cancel' : captureLabel()); });
$('set-cues').addEventListener('change', e => { settings.cues = e.target.checked; store(); if (settings.cues) { cues.prime(); cue('end'); } });
$('set-method').addEventListener('change', e => { settings.method = e.target.value; store(); refresh(); });
// The express scan, switched while connected: the scan starts again with it (or without it) unless a look is underway.
$('set-express').addEventListener('change', e => {
  settings.express = e.target.checked;
  store();
  const l = state.lidar;
  if (!l) return;
  l.setExpress(settings.express);
  renderDevice();
  if (!state.capture && l.motorOn) l.startScan().then(renderDevice, err => toast(explain(err), 6000));
});
$('reset-correction').addEventListener('click', () => {
  settings.correction = 1;
  correctionChanged();
  fillSettings();
  refresh();
});
const backupJson = rooms => download(new Blob([backup(rooms, listFloors())], { type: 'application/json' }), `sweep-backup-${new Date().toISOString().slice(0, 10)}.json`);
// The saved rooms to back up, or null after saying why there are none. A room on the plan that isn't saved isn't in a
// backup, so the message says so whenever there is one.
const UNSAVED = 'The room on the plan isn’t saved, so it isn’t in the backup: close Settings and tap Save room first.';
function roomsToBackUp() {
  const rooms = listRooms().map(r => loadRoom(r.id)).filter(Boolean);
  const unsaved = !!state.room && !state.saved;
  if (!rooms.length) { toast(unsaved ? UNSAVED : 'No saved rooms to back up yet.', unsaved ? 7000 : 3200); return null; }
  if (unsaved) toast(UNSAVED, 7000);
  return rooms;
}
$('backup').addEventListener('click', () => {
  const rooms = roomsToBackUp();
  if (rooms) backupJson(rooms);
});
// From a phone: the backup straight to the share sheet (Drive, email, Quick Share), as a text file Restore reads.
$('backup-share').addEventListener('click', async () => {
  const rooms = roomsToBackUp();
  if (!rooms) return;
  const file = backupFile(rooms, new Date(), listFloors());
  try {
    if (!navigator.canShare?.({ files: [file] })) throw new Error('no share');
    await navigator.share({ files: [file], title: 'Sweep backup' });
  } catch (err) {
    if (err?.name === 'AbortError') return;
    backupJson(rooms); // no share sheet after all: the download, as before
  }
});
$('house-edit').addEventListener('click', openHouse);
$('house-dlg').addEventListener('close', () => {
  if ($('house-dlg').returnValue !== 'save') return;
  settings.house = readHouse($('house-text').value);
  store();
  renderHome();
  if (state.lidar && !state.capture) setCaptureButton(captureLabel());
});
for (const [id, k] of [['set-preview', 'preview'], ['set-across', 'across']]) {
  $(id).addEventListener('change', e => {
    settings[k] = e.target.checked;
    store();
    if (!settings.preview && !settings.across) clearPreview();
    renderPreviewNote();
    renderAcross();
  });
}
$('ac-hold').addEventListener('click', () => {
  state.held = state.held ? null : acrossNow();
  renderAcross();
});
$('restore').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let rooms, text;
  try { text = await file.text(); rooms = readBackup(text); } catch (err) { toast(err.message || 'Couldn’t read that backup.', 6000); return; }
  restoreFloors(readBackupFloors(text));
  // Each room on its own: a damaged one is left out, and a full browser stops the restore where it is.
  let n = 0, bad = 0, full = false;
  for (const rec of rooms) {
    let summary;
    try { summary = summaryOf(planOf(rec)); } catch { bad++; continue; }
    try { saveRoom(rec, summary); n++; } catch (err) { if (err.message === 'full') { full = true; break; } bad++; }
  }
  const damaged = bad ? ` ${plural(bad, 'room was', 'rooms were')} damaged and left out.` : '';
  toast(full
    ? `This browser’s storage filled up after ${n} of ${rooms.length} rooms. Delete some rooms, then restore again.${damaged}`
    : `Restored ${plural(n, 'room', 'rooms')}.${damaged}`, full || bad ? 8000 : 3200);
  refresh();
});

// A backup's floors: each one replaces a floor with the same id, and the rest are kept.
function restoreFloors(floors) {
  const num = v => typeof v === 'number' && Number.isFinite(v);
  const ok = floors.filter(f => f && typeof f.id === 'string' && typeof f.name === 'string' && Array.isArray(f.rooms) &&
    f.rooms.every(r => r && typeof r.id === 'string' && num(r.x) && num(r.y) && num(r.rot ?? 0)));
  if (!ok.length) return;
  const ids = new Set(ok.map(f => f.id));
  try { saveFloors([...ok, ...listFloors().filter(f => !ids.has(f.id))]); } catch { /* storage full: the rooms come first */ }
}

function refresh() {
  const s = document.body.dataset.screen;
  if (s === 'home') { renderHome(); renderHero(); }
  if (s === 'plan') renderPlan();
  if (s === 'sheet') renderSheet();
  if (s === 'shared') renderShared();
  if (s === 'floor') floorUI.render();
}

let resizeTimer;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (document.body.dataset.screen === 'scan') sizeRadar();
    refresh();
  }, 150);
});

// Out of sight (the screen off, another app or tab), a real lidar stops scanning and its motor is switched off, so
// it doesn't run on from the phone's battery with nobody watching. It starts again when Sweep is back.
let paused = null;
document.addEventListener('visibilitychange', async () => {
  const l = state.lidar;
  if (document.visibilityState === 'hidden') {
    if (!l || state.demo || state.capture || !l.motorOn) return;
    paused = l;
    try { await l.setMotor(false); } catch { /* gone */ }
    return;
  }
  holdWake();
  const was = paused;
  paused = null;
  if (was && state.lidar === was && !was.motorOn) { try { await setMotor(true); } catch { /* gone */ } }
});

// The floor screen (js/floor-ui.js), with what it needs from here.
const floorUI = setupFloor({
  $, toast, units, plural, single, newId, listRooms, listFloors, saveFloors, planFor,
  show, floorAt: floorNow,
  openSheet(id) { state.sheetFloor = id; show('sheet'); },
  // furniture moved on a floor stays with the room it stands in
  saveFurniture(id, list) {
    const rec = loadRoom(id);
    if (!rec) return;
    rec.furniture = list.map(clean);
    rec.updated = Date.now();
    try { putRoom(rec); } catch (err) { toast(err.message === 'full' ? 'This browser’s storage is full. Back up your rooms in Settings, then delete some.' : 'Couldn’t save the room.', 7000); }
    if (state.room?.id === id) state.room.furniture = rec.furniture;
  },
});
// a finger dragging near the side of a phone's screen shouldn't become Android's Back
guardEdges({ surfaces: [$('plan-svg'), $('floor-svg')] });

$('backup-field').hidden = single;
show('home');
setTimeout(renderHero, 30);
openLinkFromHash();
watchPlugs();
if (!single && 'serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});

// for the tests and screenshots
window.sweep = { state, settings, startDemo, makePlan, capture, renderPlan, planOf, openLinkFromHash, linkFor, askPreview, renderAcross, cues, floorUI, planPanel, openFix, openFloor, planFor };
