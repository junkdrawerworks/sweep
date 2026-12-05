// Sweep: connect a lidar, look at a room, get a measured floor plan.

import { Lidar, healthCode } from './lidar.js';
import { SerialTransport, Cp210xTransport, SimTransport, pickMethod, isAndroid, supports } from './transports.js';
import { Revolutions, makeLook, encodeLook, decodeLook } from './capture.js';
import { makePlan, SETTINGS as PLAN } from './plan.js';
import { SimLidar, SAMPLE_ROOMS, simulateLooks } from './sim.js';
import { planSvg, drawRadar, SCREEN } from './render.js';
import { fmtLength, fmtArea, fmtSize, parseLength } from './units.js';
import { loadSettings, saveSettings, listRooms, loadRoom, saveRoom, saveIndex, deleteRoom, newId } from './store.js';
import { imageBlob, drawingSvg, dxf, backup, readBackup, fileName, download } from './export.js';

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
};

// ---------- small helpers ----------

let toastTimer;
function toast(text, ms = 3200) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

function show(id) {
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
  document.body.dataset.screen = id;
  window.scrollTo(0, 0);
  if (id === 'home') renderHome();
  if (id === 'scan') sizeRadar();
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
  const lidar = new Lidar(transport);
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
  $('device-name').textContent = lidar.info.name;
  renderDevice();
  holdWake();
  try {
    await lidar.startScan();
  } catch (err) {
    toast(explain(err), 7000);
  }
  $('capture').disabled = false;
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

let raf = 0;
function loop() {
  cancelAnimationFrame(raf);
  let lastText = 0;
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
      drawRadar(c.getContext('2d'), c.width, c.height, {
        revs: state.live, angle: spinRate() > 0 ? state.revs.angle : NaN, range: state.range, units: units(), colors: radarColors(),
      });
      if (now - lastText > 400) {
        lastText = now;
        const hz = spinRate();
        $('spin').textContent = hz ? hz.toFixed(1) : 'Stopped';
        $('sps').textContent = hz ? Math.round(state.revs.sps).toLocaleString('en-US') : '–';
        $('health').textContent = state.lidar.health ? state.lidar.health.text : '–';
      }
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
    ['Connection', l.t.label],
  ];
  dl.innerHTML = '';
  for (const [k, v] of rows) {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    dl.append(dt, dd);
  }
}

// ---------- capturing ----------

function setCaptureButton(text) { $('capture').textContent = text; }

function cancelCapture() {
  const c = state.capture;
  if (!c) return;
  clearInterval(c.timer);
  clearTimeout(c.stall);
  state.capture = null;
  $('countdown').hidden = true;
  setCaptureButton('Capture');
}

async function capture(second = false) {
  if (state.capture) { cancelCapture(); toast('Capture cancelled.'); return; }
  if (!state.lidar) return;
  if (!state.lidar.motorOn) await setMotor(true);
  if (!state.lidar.scanning) { try { await state.lidar.startScan(); } catch (err) { toast(explain(err), 6000); return; } }
  const c = { phase: 'countdown', revs: [], second };
  state.capture = c;
  setCaptureButton('Cancel');
  const overlay = $('countdown');
  let n = settings.countdown;
  const look = () => {
    c.phase = 'look';
    c.revs = [];
    c.started = Date.now();
    $('count-text').textContent = 'Looking. Stay below the beam.';
    clearTimeout(c.stall);
    c.stall = setTimeout(() => {
      if (state.capture === c && !c.revs.length) { cancelCapture(); toast('The lidar isn’t sending a scan. Is it spinning? Try Restart the lidar.', 7000); }
    }, 3000);
    c.timer = setInterval(() => {
      const t = (Date.now() - c.started) / 1000;
      $('count-num').textContent = `${Math.min(t, settings.seconds).toFixed(1)}`;
      // turns came, then stopped: the motor stalled, the lidar went into protection stop, or a plug came loose
      if (c.revs.length && Date.now() - c.lastRev > 1500) {
        cancelCapture();
        toast('The lidar stopped sending its scan part-way through the look. Is it still spinning? Try Restart the lidar.', 7000);
        return;
      }
      if (t >= settings.seconds && c.revs.length >= 5) finishLook(c);
    }, 100);
  };
  overlay.hidden = false;
  if (n > 0) {
    $('count-num').textContent = String(n);
    $('count-text').textContent = second ? 'Move to the other side of the lidar, below the beam' : 'Get below the beam, or step out of the room';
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
  setCaptureButton('Capture');
  const look = makeLook(c.revs, { hz: spinRate() });
  // Nothing between 15 cm and 12 m (the lidar covered or boxed, a hand round it, nothing in reach): no room to draw.
  let inRange = 0;
  for (const d of look.q2) if (d / 4000 >= PLAN.minRange && d / 4000 <= PLAN.maxRange) inRange++;
  if (inRange < 50) { toast('The lidar got nothing back between 15 cm and 12 m. Is something covering it?', 7000); return; }
  state.lidar?.t.hint?.('captured');
  if (c.second && canSecondLook()) {
    state.room.looks.push(look);
    computePlan();
    if (state.saved) persist();
  } else {
    const n = listRooms().length + 1;
    state.room = {
      id: null, name: state.sampleName ? `${state.sampleName} (sample)` : `Room ${n}`, created: Date.now(),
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
  state.plan = makePlan(r.looks, { correction: settings.correction, straighten: r.straighten !== false });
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
  $('looks').textContent = `${plural(r.looks.length, 'look', 'looks')}, ${plural(turns, 'turn', 'turns')} of the lidar. Perimeter ${fmtLength(p.perimeter, units())}; ${Math.round(p.seenShare * 100)}% of it seen, the rest inferred.`;
  const notes = noticeText(p, r.looks.length);
  $('notice').hidden = !notes.length;
  $('notice').innerHTML = notes.map(t => `<p>${t}</p>`).join('');
  const box = $('plan-svg');
  const w = Math.max(280, Math.round(box.clientWidth || 360));
  box.innerHTML = planSvg(p, { width: w, height: w, units: units(), points: settings.points, highlight: state.highlight });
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
    if (mostlyHidden(run)) bits.push('mostly hidden from the lidar');
    b.innerHTML = `<span><span>Wall ${i + 1}</span> <span class="sub"></span></span><span class="len"></span>`;
    b.querySelector('.sub').textContent = bits.join(', ');
    b.querySelector('.len').textContent = fmtLength(run.len, units());
    b.addEventListener('click', () => {
      state.highlight = state.highlight === i ? -1 : i;
      renderPlan();
      if (state.highlight === i) openCalibrate(i);
    });
    li.append(b);
    walls.append(li);
  });
  const ops = $('openings');
  ops.innerHTML = '';
  p.runs.forEach((run, i) => run.openings.forEach(o => {
    const li = document.createElement('li');
    li.className = 'static';
    li.innerHTML = `<span>In wall ${i + 1}</span><span class="len"></span>`;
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
  $('delete').hidden = !state.saved;
  $('show-points').checked = !!settings.points;
  $('straighten').checked = r.straighten !== false;
  $('share').hidden = single || !(navigator.canShare && navigator.share);
  $('export-sec').hidden = single;
}

function summaryOf(plan) {
  const r3 = v => Math.round(v * 1000) / 1000;
  return { w: r3(plan.box.w), h: r3(plan.box.h), area: r3(plan.area), outline: plan.outline.map(p => [r3(p[0]), r3(p[1])]) };
}

function persist() {
  const r = state.room;
  if (!r.id) r.id = newId();
  r.updated = Date.now();
  const record = { id: r.id, name: r.name, created: r.created, updated: r.updated, straighten: r.straighten !== false, device: r.device, looks: r.looks.map(encodeLook) };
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
    state.room = { ...rec, looks: rec.looks.map(decodeLook) };
  } catch {
    toast('That room’s data is damaged.');
    return;
  }
  state.saved = true;
  state.planFrom = 'home';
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

let calRun = -1;
function openCalibrate(i) {
  calRun = i;
  const run = state.plan.runs[i];
  $('cal-h').textContent = `Check wall ${i + 1}`;
  $('cal-measured').textContent = fmtLength(run.len, units());
  $('cal-tape').value = '';
  $('cal-result').textContent = mostlyHidden(run) ? GUESSED : '';
  $('cal-apply').disabled = true;
  $('calibrate').showModal();
  $('cal-tape').focus();
}

function calFactor() {
  const run = state.plan.runs[calRun];
  const tape = parseLength($('cal-tape').value, units());
  if (!run || !tape) return null;
  return tape / run.len;
}

$('cal-tape').addEventListener('input', () => {
  const say = (text, usable = false) => { $('cal-result').textContent = text; $('cal-apply').disabled = !usable; };
  if (mostlyHidden(state.plan.runs[calRun])) { say(GUESSED); return; }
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
    if (!rec) continue;
    try { Object.assign(row, summaryOf(makePlan(rec.looks.map(decodeLook), { correction: settings.correction, straighten: rec.straighten !== false }))); } catch { /* damaged: its old figures stay */ }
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
    const to = onPlan ? planBack() : b.dataset.go;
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
  if (persist()) { renderPlan(); toast(`Saved ${state.room.name}.`); }
});
$('room-name').addEventListener('change', () => {
  const v = $('room-name').value.trim();
  if (!state.room) return;
  state.room.name = v || state.room.name;
  $('room-name').value = state.room.name;
  if (state.saved) persist();
});
$('show-points').addEventListener('change', e => { settings.points = e.target.checked; store(); renderPlan(); });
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

// settings
function fillSettings() {
  for (const r of document.querySelectorAll('input[name="units"]')) r.checked = r.value === settings.units;
  $('set-seconds').value = String(settings.seconds);
  $('set-countdown').value = String(settings.countdown);
  $('set-method').value = settings.method;
  $('set-correction').textContent = correctionText();
  $('reset-correction').hidden = Math.abs(settings.correction - 1) < 0.0005;
}
$('open-settings').addEventListener('click', () => { fillSettings(); $('settings').showModal(); });
for (const r of document.querySelectorAll('input[name="units"]')) {
  r.addEventListener('change', () => { settings.units = r.value; store(); refresh(); });
}
$('set-seconds').addEventListener('change', e => { settings.seconds = +e.target.value; store(); });
$('set-countdown').addEventListener('change', e => { settings.countdown = +e.target.value; store(); });
$('set-method').addEventListener('change', e => { settings.method = e.target.value; store(); refresh(); });
$('reset-correction').addEventListener('click', () => {
  settings.correction = 1;
  correctionChanged();
  fillSettings();
  refresh();
});
$('backup').addEventListener('click', () => {
  const rooms = listRooms().map(r => loadRoom(r.id)).filter(Boolean);
  if (!rooms.length) { toast('No saved rooms to back up yet.'); return; }
  download(new Blob([backup(rooms)], { type: 'application/json' }), `sweep-backup-${new Date().toISOString().slice(0, 10)}.json`);
});
$('restore').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let rooms;
  try { rooms = readBackup(await file.text()); } catch (err) { toast(err.message || 'Couldn’t read that backup.', 6000); return; }
  // Each room on its own: a damaged one is left out, and a full browser stops the restore where it is.
  let n = 0, bad = 0, full = false;
  for (const rec of rooms) {
    let summary;
    try { summary = summaryOf(makePlan(rec.looks.map(decodeLook), { correction: settings.correction, straighten: rec.straighten !== false })); } catch { bad++; continue; }
    try { saveRoom(rec, summary); n++; } catch (err) { if (err.message === 'full') { full = true; break; } bad++; }
  }
  const damaged = bad ? ` ${plural(bad, 'room was', 'rooms were')} damaged and left out.` : '';
  toast(full
    ? `This browser’s storage filled up after ${n} of ${rooms.length} rooms. Delete some rooms, then restore again.${damaged}`
    : `Restored ${plural(n, 'room', 'rooms')}.${damaged}`, full || bad ? 8000 : 3200);
  refresh();
});

function refresh() {
  const s = document.body.dataset.screen;
  if (s === 'home') { renderHome(); renderHero(); }
  if (s === 'plan') renderPlan();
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

$('backup-field').hidden = single;
show('home');
setTimeout(renderHero, 30);
if (!single && 'serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});

// for the tests and screenshots
window.sweep = { state, settings, startDemo, makePlan, capture, renderPlan };
