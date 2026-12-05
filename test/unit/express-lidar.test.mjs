// The express scan end to end: the Lidar checks the firmware, asks for the scan modes where the firmware can say,
// starts the express scan, and goes back to the standard scan (saying why) when there's no express mode it reads, when
// the lidar doesn't start it, or when its capsules keep failing their checks. With the setting off, Sweep sends the
// lidar exactly what it always did. All against the simulated lidar, which speaks capsules from the same geometry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Lidar, EXPRESS_WHY, expressMessage } from '../../js/lidar.js';
import { SimTransport } from '../../js/transports.js';
import { SimLidar, SAMPLE_ROOMS, buildRoom } from '../../js/sim.js';
import { expressRequest, decodeCapsule, CAPSULE, PASSES } from '../../js/express.js';
import { TYPE, LENGTH, Parser } from '../../js/protocol.js';
import { makePlan } from '../../js/plan.js';
import { decodeLook, encodeLook } from '../../js/capture.js';
import { loadSettings } from '../../js/store.js';
import { captureLooks, truth } from './helpers.mjs';
import { FakeCp2102, fakeUsb } from './fakes.mjs';
import { loadApp, until, wait, startSample } from './dom.mjs';
import { rng } from '../../js/geom.js';

const PIXEL = 'Mozilla/5.0 (Linux; Android 16; Pixel 11 Pro) Chrome/148 Mobile';

async function connect(sim, opts) {
  const t = new SimTransport(sim);
  const sent = [];
  const write = t.write.bind(t);
  t.write = async b => { sent.push([...b]); return write(b); };
  const lidar = opts === undefined ? new Lidar(t) : new Lidar(t, opts);
  const why = [];
  lidar.onExpress = w => why.push(w);
  let count = 0;
  lidar.onNodes = ns => { count += ns.length; };
  await lidar.open();
  await lidar.startScan();
  const rate = async (ms = 1000) => { const c0 = count; await wait(ms); return ((count - c0) * 1000) / ms; };
  return { sim, t, lidar, sent, why, rate };
}
const cmds = sent => sent.map(b => b[1]);
const sim = (opts = {}) => new SimLidar(SAMPLE_ROOMS[0], { seed: 5, chunk: 48, ...opts });

test('with the setting off, Sweep sends the lidar exactly what it always did', async () => {
  for (const opts of [undefined, {}, { express: false }]) {
    const c = await connect(sim(), opts);
    try {
      // STOP, GET_INFO, GET_HEALTH, GET_SAMPLERATE, then STOP and SCAN: nothing else, and no payload commands.
      assert.deepEqual(c.sent.flat(), [0xa5, 0x25, 0xa5, 0x50, 0xa5, 0x52, 0xa5, 0x59, 0xa5, 0x25, 0xa5, 0x20]);
      assert.equal(c.lidar.parser.mode, 'scan');
      const r = await c.rate();
      assert.ok(r > 1700 && r < 2300, `${r} a second`);
      assert.deepEqual(c.why, []);
      assert.equal(loadSettings().express, false, 'off by default');
    } finally { await c.lidar.close(); }
  }
});

test('firmware 1.29: the lidar lists its modes, Sweep asks for Express by its id, and about 4,000 points a second come back', async () => {
  const c = await connect(sim(), { express: true });
  try {
    assert.equal(c.lidar.parser.mode, 'capsule');
    assert.deepEqual(c.lidar.expressMode, { id: 1, type: CAPSULE, typical: false, us: 250, name: 'Express' });
    assert.equal(c.lidar.typicalMode.name, 'Boost', 'the typical mode is an ultra-capsule one, which Sweep leaves alone');
    assert.deepEqual(c.why, [null]);
    const conf = c.sent.filter(b => b[1] === 0x84).map(b => b[3]);
    // count, typical, then each mode's answer type, with the sample time and name of Express (readable) and Boost (typical)
    assert.deepEqual(conf, [0x70, 0x7c, 0x75, 0x75, 0x71, 0x7f, 0x75, 0x71, 0x7f]);
    assert.deepEqual(c.sent.at(-1), [...expressRequest(1)]);
    const r = await c.rate();
    assert.ok(r > 3600 && r < 4400, `${r} a second`);
  } finally { await c.lidar.close(); }
});

test('firmware 1.20 (express, but no mode list): the legacy request, working mode 0, timed by GET_SAMPLERATE', async () => {
  const c = await connect(sim({ firmware: [1, 20] }), { express: true });
  try {
    assert.ok(!cmds(c.sent).includes(0x84), 'no GET_LIDAR_CONF before 1.24');
    assert.deepEqual(c.sent.at(-1), [...expressRequest(0)]);
    assert.equal(c.lidar.expressMode.us, 250);
    assert.equal(c.lidar.parser.mode, 'capsule');
    const r = await c.rate();
    assert.ok(r > 3600 && r < 4400, `${r} a second`);
  } finally { await c.lidar.close(); }
});

test('firmware 1.15 (before express scan): the standard scan, and Sweep says why', async () => {
  const c = await connect(sim({ firmware: [1, 15] }), { express: true });
  try {
    assert.ok(!cmds(c.sent).includes(0x82) && !cmds(c.sent).includes(0x84));
    assert.deepEqual(c.why, [EXPRESS_WHY.firmware('1.15')]);
    assert.equal(expressMessage(c.why[0]), 'Express scan: not offered by this lidar (firmware 1.15). Sweep is using the standard scan.');
    assert.equal(c.lidar.parser.mode, 'scan');
    assert.ok(c.lidar.scanning);
  } finally { await c.lidar.close(); }
});

test('no express mode Sweep reads in the list: the standard scan, without asking for one', async () => {
  const c = await connect(sim({ express: 'none' }), { express: true });
  try {
    assert.deepEqual(c.lidar.modes.map(m => m.type), [TYPE.SCAN, TYPE.ULTRA]);
    assert.ok(!cmds(c.sent).includes(0x82));
    assert.deepEqual(c.why, [EXPRESS_WHY.format]);
    assert.equal(c.lidar.parser.mode, 'scan');
  } finally { await c.lidar.close(); }
});

test('a lidar that answers EXPRESS_SCAN with a standard scan, and one that ignores it: back to the standard scan', async () => {
  const t0 = Date.now();
  const a = await connect(sim({ firmware: [1, 20], express: 'standard' }), { express: true });
  try {
    assert.ok(Date.now() - t0 < 1500, 'no waiting for capsules that will never come');
    assert.deepEqual(a.why, [EXPRESS_WHY.start]);
    assert.equal(a.lidar.parser.mode, 'scan');
    assert.ok((await a.rate(500)) > 1500);
  } finally { await a.lidar.close(); }
  const b = await connect(sim({ firmware: [1, 20], express: 'none' }), { express: true });
  try {
    assert.deepEqual(b.why, [EXPRESS_WHY.start]);
    assert.equal(b.lidar.parser.mode, 'scan');
    assert.ok((await b.rate(500)) > 1500);
  } finally { await b.lidar.close(); }
});

test('capsules that keep failing their checks mid-scan: Sweep goes back to the standard scan and says so', async () => {
  const c = await connect(sim(), { express: true });
  try {
    assert.equal(c.lidar.parser.mode, 'capsule');
    const R = rng(4);
    const deliver = c.t.onData;
    let spoil = true;
    c.t.onData = bytes => deliver(spoil ? bytes.map(b => (R() < 0.01 ? b ^ (1 << Math.floor(R() * 8)) : b)) : bytes);
    await until(() => c.why.length === 2, 4000, 'it should give up on the express scan');
    spoil = false;
    assert.deepEqual(c.why, [null, EXPRESS_WHY.checks]);
    await until(() => c.lidar.parser.mode === 'scan' && c.lidar.scanning, 2000, 'the standard scan should be running');
    assert.deepEqual(c.sent.at(-1), [0xa5, 0x20]);
    const r = await c.rate();
    assert.ok(r > 1700 && r < 2300, `${r} a second`);
    // A restart (the motor, a health check) stays on the standard scan for this connection.
    await c.lidar.refreshHealth();
    assert.equal(c.lidar.parser.mode, 'scan');
    // Switching the setting off and on again gives it a fresh try.
    c.lidar.setExpress(false);
    c.lidar.setExpress(true);
    await c.lidar.startScan();
    assert.equal(c.lidar.parser.mode, 'capsule');
  } finally { await c.lidar.close(); }
});

test(`the simulated lidar's capsules land on its walls: every angle, with its dθ, decoded as it was cast`, () => {
  // Close to a wall, so dθ runs high (bit 5 set at 4 degrees and over); no range noise, so what's left is the motor's
  // wobble between capsule start angles.
  const spec = { ...SAMPLE_ROOMS[0], scanner: { x: 0.19, y: 1.2, heading: 30 }, person: [] };
  const s = new SimLidar(spec, { seed: 9, chunk: 30, noise: () => 0 });
  const raw = [];
  const p = new Parser();
  s.connect(b => { raw.push(...b); p.push(b); });
  const got = [];
  p.onNodes = ns => got.push(...ns);
  p.expectExpress(CAPSULE, 250);
  s.receive(expressRequest(1));
  for (let i = 0; i < 150; i++) s.tick(10);
  // The dθ the simulator sent: all 6 bits in use.
  const dq3 = [];
  for (let i = 7; i + 84 <= raw.length; i += 84) dq3.push(...decodeCapsule(raw, i, CAPSULE).dq3);
  assert.ok(Math.max(...dq3) >= 32, `largest dθ ${Math.max(...dq3)}/8 degree`);
  const room = buildRoom(spec);
  const seg = (q, a, b) => {
    const e = [b[0] - a[0], b[1] - a[1]], L2 = e[0] ** 2 + e[1] ** 2;
    const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * e[0] + (q[1] - a[1]) * e[1]) / L2));
    return Math.hypot(q[0] - a[0] - e[0] * t, q[1] - a[1] - e[1] * t);
  };
  const err = [];
  for (const n of got) {
    if (!n.quality) continue;
    const r = n.q2 / 4000, a = ((spec.scanner.heading + n.q6 / 64) * Math.PI) / 180;
    const q = [spec.scanner.x + r * Math.sin(a), spec.scanner.y + r * Math.cos(a)];
    let m = Infinity;
    for (const sg of room.segs) m = Math.min(m, seg(q, sg.a, sg.b));
    for (const c of room.circles) m = Math.min(m, Math.abs(Math.hypot(q[0] - c.c[0], q[1] - c.c[1]) - c.r));
    err.push(m);
  }
  err.sort((x, y) => x - y);
  assert.ok(err.length > 4000, `${err.length} points`);
  assert.ok(err[err.length >> 1] < 0.001, `median ${err[err.length >> 1]} m from a surface`);
  assert.ok(err[Math.floor(err.length * 0.95)] < 0.005, `95th percentile ${err[Math.floor(err.length * 0.95)]} m`);
});

test('express looks: twice the points a turn, two passes a turn for the plan, and plans as close as the standard scan’s', async () => {
  for (const spec of SAMPLE_ROOMS) {
    const std = await captureLooks(spec, { looks: 2, seconds: 3, seed: 3 });
    const exp = await captureLooks(spec, { looks: 2, seconds: 3, seed: 3, express: 'legacy' });
    const ratio = exp[0].q6.length / exp[0].revs / (std[0].q6.length / std[0].revs);
    assert.ok(ratio > 1.8 && ratio < 2.2, `${spec.id}: ${ratio.toFixed(2)} times the points a turn`);
    assert.equal(exp[0].passes, PASSES);
    assert.equal(std[0].passes, undefined, 'a standard look is as it was');
    // Kept through storage, and only for express looks.
    assert.equal(decodeLook(encodeLook(exp[0])).passes, PASSES);
    assert.equal('p' in JSON.parse(JSON.stringify(encodeLook(std[0]))), false);
    const T = truth(spec), plan = makePlan(exp);
    assert.ok(Math.abs(plan.box.w - T.w) < 0.01 && Math.abs(plan.box.h - T.h) < 0.01, `${spec.id}: ${plan.box.w} x ${plan.box.h}`);
    assert.equal(plan.openings.length, T.openings.length, `${spec.id}: openings`);
    const ops = plan.openings.map(o => o.width).sort((a, b) => a - b), want = [...T.openings].sort((a, b) => a - b);
    ops.forEach((w, i) => assert.ok(Math.abs(w - want[i]) < 0.1, `${spec.id}: an opening of ${w} against ${want[i]}`));
  }
});

// ---------- in the app ----------

const rows = h => { const c = h.$('device-list').children; const o = {}; for (let i = 0; i + 1 < c.length; i += 2) o[c[i].textContent] = c[i + 1].textContent; return o; };

test('the app: the setting is off by default, and then a real lidar gets no express requests and the details no express row', async () => {
  const dev = new FakeCp2102();
  const frames = [];
  const bulk = dev.transferOut.bind(dev);
  dev.transferOut = (ep, b) => { frames.push([...b]); return bulk(ep, b); };
  const h = await loadApp({ usb: fakeUsb(dev), ua: PIXEL, settings: { countdown: 0, seconds: 2 } });
  try {
    await h.$('open-settings').click();
    assert.equal(h.$('set-express').checked, false);
    await h.$('connect').click();
    await until(() => h.app.state.lidar?.scanning, 3000, 'connected and scanning');
    assert.ok(frames.every(b => b[1] < 0x80), 'no command with a payload');
    assert.equal('Express scan' in rows(h), false);
  } finally { await h.cleanup(dev); }
});

test('the app: with the setting on, the sample room runs on the express scan, a capture keeps its passes, and switching it off goes back', async () => {
  const h = await loadApp({ settings: { countdown: 0, seconds: 2, express: true } });
  try {
    await startSample(h);
    await until(() => h.app.state.lidar.expressMode, 3000, 'express should start');
    assert.equal(rows(h)['Express scan'], 'In use, 4,000 samples a second');
    await wait(1200);
    assert.ok(h.app.state.revs.sps > 3500, `${h.app.state.revs.sps} a second`);
    await h.$('capture').click();
    await until(() => h.screen() === 'plan', 8000, 'the plan should come up');
    assert.equal(h.app.state.room.looks[0].passes, PASSES);
    // Switched off while connected: the scan starts again, standard.
    const box = h.$('set-express');
    box.checked = false;
    await box.emit('change');
    await until(() => h.app.state.lidar?.parser.mode === 'scan', 3000, 'the standard scan should start again');
    assert.equal(JSON.parse(localStorage.getItem('sweep.v1.settings')).express, false);
    assert.equal('Express scan' in rows(h), false);
  } finally { await h.cleanup(); }
});

test('the app: a lidar without express scan says so once, and the details say why', async () => {
  const dev = new FakeCp2102(SAMPLE_ROOMS[0], { sim: { firmware: [1, 15] } });
  const h = await loadApp({ usb: fakeUsb(dev), ua: PIXEL, settings: { countdown: 0, seconds: 2, express: true } });
  try {
    await h.$('connect').click();
    await until(() => h.app.state.lidar?.scanning, 3000, 'connected and scanning');
    assert.equal(h.toast(), 'Express scan: not offered by this lidar (firmware 1.15). Sweep is using the standard scan.');
    assert.equal(rows(h)['Express scan'], 'Not in use: not offered by this lidar (firmware 1.15)');
    assert.equal(h.app.state.lidar.parser.mode, 'scan');
  } finally { await h.cleanup(dev); }
});
