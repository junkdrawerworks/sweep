// The live view's new parts, on the stand-in page: a tone and a buzz at each look, Start after 10 s, the outline
// preview and Across, the house list with Next room, and connecting when the adapter is plugged in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeCp2102, FakeSerialPort, fakeUsb, fakeSerial, fakeAudio } from './fakes.mjs';
import { loadApp, startSample, until, wait } from './dom.mjs';
import { readHouse } from '../../js/store.js';
import { previewOf } from '../../js/preview.js';

const ANDROID = 'Mozilla/5.0 (Linux; Android 16; Pixel 11 Pro) Chrome/148 Mobile';
const inches = s => { const m = s.match(/(\d+)′ (\d+)″/); return m ? +m[1] * 12 + +m[2] : NaN; };

// ---------- hands-off ----------

test('a tone and a buzz when the look starts, and when it’s done', async () => {
  const log = [];
  const h = await loadApp({ AudioContext: fakeAudio(log), vibrate: p => log.push(`buzz ${p}`), settings: { countdown: 0, seconds: 2, units: 'ft' } });
  try {
    await startSample(h);
    await h.$('capture').click();
    await until(() => h.screen() === 'plan', 8000, 'the look ends on the plan');
    const at = s => log.findIndex(x => x.startsWith(s));
    assert.equal(log[0], 'context', 'the tap on Capture made the audio context');
    assert.ok(at('buzz 180') > 0 && at('tone 880') > 0, `a start tone and buzz: ${log}`);
    assert.ok(at('buzz 90,70,90') > at('tone 880') && at('tone 660') > at('tone 880') && at('tone 990') > at('tone 660'), `then the end: ${log}`);
  } finally { await h.cleanup(); }
});

test('switched off in Settings: no sound and no buzz', async () => {
  const log = [];
  const h = await loadApp({ AudioContext: fakeAudio(log), vibrate: p => log.push(`buzz ${p}`), settings: { countdown: 0, seconds: 2, cues: false } });
  try {
    h.$('open-settings').click();
    assert.equal(h.$('set-cues').checked, false);
    await startSample(h);
    await h.$('capture').click();
    await until(() => h.screen() === 'plan', 8000, 'the look ends on the plan');
    assert.deepEqual(log, []);
    // switched on again: a sample of the tone, from that tap
    h.$('set-cues').checked = true;
    await h.$('set-cues').emit('change');
    assert.equal(h.app.settings.cues, true);
    assert.ok(log.includes('context') && log.some(x => x.startsWith('tone 660')), `${log}`);
  } finally { await h.cleanup(); }
});

test('a look that fails out of sight sounds the low tone and the long buzz', async () => {
  const log = [];
  const h = await loadApp({ AudioContext: fakeAudio(log), vibrate: p => log.push(`buzz ${p}`), settings: { countdown: 0, seconds: 2 } });
  try {
    const sim = await startSample(h);
    await h.$('capture').click();
    await until(() => h.app.state.capture?.phase === 'look' && h.app.state.capture.revs.length >= 2, 3000, 'two turns into the look');
    sim.scanning = false;
    await until(() => !h.app.state.capture, 6000, 'the capture gives up');
    assert.ok(log.includes('buzz 400') && log.some(x => x.startsWith('tone 330')), `${log}`);
    assert.match(h.toast(), /stopped sending its scan/);
  } finally { await h.cleanup(); }
});

test('Start after 10 s: ten seconds to leave the room, whatever the countdown is set to', async () => {
  const h = await loadApp({ settings: { countdown: 3, seconds: 2 } });
  try {
    await startSample(h);
    assert.equal(h.$('capture-late').hidden, false, 'offered beside Capture');
    await h.$('capture-late').click();
    assert.equal(h.$('countdown').hidden, false);
    assert.equal(h.$('count-num').textContent, '10');
    assert.equal(h.$('count-text').textContent, 'Step out of the room. A tone sounds when the look starts, and again when it’s done.');
    assert.equal(h.$('capture-late').hidden, true, 'not offered during a countdown');
    assert.equal(h.$('capture').textContent, 'Cancel');
    await wait(1150);
    assert.equal(h.$('count-num').textContent, '9');
    await h.$('capture').click();
    assert.equal(h.toast(), 'Capture cancelled.');
    assert.equal(h.$('capture-late').hidden, false);
    // with the countdown already 10 seconds, the button would only repeat Capture
    h.$('set-countdown').value = '10';
    await h.$('set-countdown').emit('change', { target: { value: '10' } });
    assert.equal(h.$('capture-late').hidden, true);
  } finally { await h.cleanup(); }
});

// ---------- the preview and Across ----------

test('the preview: worked out on the page where there’s no worker, and paused during a capture', async () => {
  const h = await loadApp({ settings: { countdown: 3, seconds: 2, units: 'ft', across: true } });
  try {
    await startSample(h);
    await until(() => h.app.state.recent.length >= 6, 4000, 'six turns');
    h.app.askPreview();
    await until(() => h.app.state.preview, 3000, 'a preview');
    const p = h.app.state.preview;
    assert.ok(p.runs.length >= 4 && !p.rough);
    assert.equal(h.$('preview-note').hidden, false);
    assert.match(h.$('preview-note').textContent, /^Outline preview: \d+% of the walls seen\. Something close blocks \d+° of the view\.$/);
    // Across reads the same plan: the living room is 15′ 0″ × 19′ 0″
    h.app.renderAcross();
    assert.equal(h.$('across').hidden, false);
    const sums = [h.$('ac-fb').textContent, h.$('ac-lr').textContent];
    assert.ok(sums.some(s => s !== '–'), 'at least one width shown');
    if (sums[0] !== '–') assert.ok(Math.abs(inches(sums[0]) - 228) <= 1, `front + back ${sums[0]}`);
    if (sums[1] !== '–') assert.ok(Math.abs(inches(sums[1]) - 180) <= 1, `left + right ${sums[1]}`);
    assert.match(h.$('ac-note').textContent, /^To each wall square on/);
    // Hold keeps the figures; Back to live lets them go
    await h.$('ac-hold').click();
    assert.ok(h.app.state.held);
    assert.equal(h.$('ac-hold').textContent, 'Back to live');
    assert.equal(h.$('ac-note').textContent, 'Held.');
    await h.$('ac-hold').click();
    assert.equal(h.app.state.held, null);
    // a capture: no preview during it, and none asked for
    await h.$('capture').click();
    assert.equal(h.app.state.preview, null);
    assert.equal(h.$('preview-note').hidden, true);
    h.app.askPreview();
    await wait(200);
    assert.equal(h.app.state.preview, null, 'no preview while capturing');
  } finally { await h.cleanup(); }
});

// Review: the worker's answers went to the first question's handler, so the preview and Across froze at their first
// figures (and never came back after another lidar was connected).
test('the preview keeps up: every answer from the worker is used, and again after another lidar connects', async () => {
  const made = [];
  globalThis.Worker = class {
    constructor(url) { made.push(url); }
    postMessage(m) { setTimeout(() => this.onmessage({ data: { id: m.id, preview: previewOf(m.look, m.opts) } }), 5); }
  };
  const h = await loadApp({ settings: { countdown: 0, seconds: 2, units: 'm', across: true } });
  try {
    await startSample(h);
    await until(() => h.app.state.recent.length >= 6, 4000, 'six turns');
    h.app.askPreview();
    await until(() => h.app.state.preview, 3000, 'a first preview');
    const first = h.app.state.preview;
    await wait(30);
    h.app.askPreview();
    await until(() => h.app.state.preview !== first, 3000, 'the next answer replaces the first');
    // the kitchen, on a new (simulated) lidar: its own outline, an L of six walls
    h.app.startDemo();
    await until(() => h.app.state.sampleName === 'Kitchen' && h.app.state.lidar?.scanning && h.app.state.recent.length >= 6, 5000, 'the kitchen');
    await wait(30);
    h.app.askPreview();
    await until(() => h.app.state.preview && h.app.state.preview.runs.length >= 6, 3000, 'the kitchen’s preview');
    assert.equal(made.length, 1, 'one worker throughout');
  } finally { delete globalThis.Worker; await h.cleanup(); }
});

test('the preview and Across can each be switched off', async () => {
  const h = await loadApp({ settings: { countdown: 0, seconds: 2, preview: false, across: false } });
  try {
    await startSample(h);
    assert.equal(h.$('set-preview').checked, false);
    await until(() => h.app.state.recent.length >= 6, 4000, 'six turns');
    h.app.askPreview();
    await wait(300);
    assert.equal(h.app.state.preview, null, 'nothing worked out when neither is on');
    h.$('set-across').checked = true;
    await h.$('set-across').emit('change', { target: h.$('set-across') });
    assert.equal(h.app.settings.across, true);
    assert.equal(h.$('across').hidden, false);
    h.app.askPreview();
    await until(() => h.app.state.preview, 3000, 'worked out for Across');
    assert.equal(h.$('preview-note').hidden, true, 'the outline stays off');
  } finally { await h.cleanup(); }
});

// ---------- the house list ----------

test('the house list from what was typed', () => {
  assert.deepEqual(readHouse('Kitchen\n\n  living   room \nkitchen\r\nBath\n'), ['Kitchen', 'living room', 'Bath']);
  assert.deepEqual(readHouse(''), []);
  assert.equal(readHouse('x'.repeat(80))[0].length, 40);
  assert.equal(readHouse(Array.from({ length: 100 }, (_, i) => `Room ${i}`).join('\n')).length, 60);
});

test('the house list names each capture and ticks it off; Next room goes straight back to the lidar', async () => {
  const dev = new FakeCp2102();
  const h = await loadApp({ usb: fakeUsb(dev), ua: ANDROID, settings: { countdown: 0, seconds: 2, units: 'ft' } });
  try {
    assert.equal(h.$('house-edit').textContent, 'Make a list');
    await h.$('house-edit').click();
    assert.equal(h.$('house-dlg').open, true);
    h.$('house-text').value = 'Kitchen\nBedroom';
    await h.$('house-dlg').close('save');
    assert.deepEqual(h.app.settings.house, ['Kitchen', 'Bedroom']);
    assert.deepEqual(JSON.parse(localStorage.getItem('sweep.v1.settings')).house, ['Kitchen', 'Bedroom'], 'kept with the settings');
    assert.equal(h.$('house-sum').textContent, '0 of 2 measured. Next: Kitchen.');
    assert.equal(h.$('house-edit').textContent, 'Edit the list');
    await h.$('connect').click();
    await until(() => h.app.state.lidar?.scanning, 3000, 'connected');
    assert.equal(h.$('capture').textContent, 'Capture Kitchen');
    await h.$('capture').click();
    await until(() => h.screen() === 'plan', 8000, 'the plan');
    assert.equal(h.app.state.room.name, 'Kitchen');
    assert.equal(h.$('next-room').hidden, true, 'not before it’s saved');
    await h.$('save').click();
    assert.equal(h.toast(), 'Saved Kitchen. Next on the list: Bedroom.');
    assert.equal(h.$('next-room').hidden, false);
    await h.$('next-room').click();
    assert.equal(h.screen(), 'scan');
    assert.equal(h.$('capture').textContent, 'Capture Bedroom');
    await h.$('capture').click();
    await until(() => h.screen() === 'plan' && h.app.state.room.name === 'Bedroom', 8000, 'the next room');
    assert.equal(h.app.state.room.looks.length, 1, 'a new room, not a second look at the kitchen');
    await h.$('save').click();
    assert.equal(h.toast(), 'Saved Bedroom. That’s every room on the list.');
    await h.planBack.click(); // to the lidar
    await h.scanBack.click(); // to Rooms
    assert.equal(h.screen(), 'home');
    assert.equal(h.$('house-sum').textContent, 'All 2 measured.');
    assert.deepEqual(h.$('house-list').children.map(li => li.className), ['done', 'done']);
  } finally { await h.cleanup(dev); }
});

test('a sample room keeps its own name and ticks nothing off', async () => {
  const h = await loadApp({ settings: { countdown: 0, seconds: 2, house: ['Living room'] } });
  try {
    await startSample(h);
    assert.equal(h.$('capture').textContent, 'Capture');
    await h.$('capture').click();
    await until(() => h.screen() === 'plan', 8000, 'the plan');
    assert.equal(h.app.state.room.name, 'Living room (sample)');
    await h.$('save').click();
    assert.equal(h.toast(), 'Saved Living room (sample).');
    // Next room in a sample: the next sample room
    await h.$('next-room').click();
    await until(() => h.app.state.sampleName === 'Kitchen' && h.app.state.lidar?.scanning, 3000, 'the kitchen sample');
  } finally { await h.cleanup(); }
});

// ---------- plug and go ----------

test('plugging the adapter in connects with no tap (WebUSB)', async () => {
  const dev = new FakeCp2102();
  const usb = fakeUsb(dev);
  const h = await loadApp({ usb, ua: ANDROID, settings: { countdown: 0, seconds: 2 } });
  try {
    usb.plug({ vendorId: 0x1234, productId: 0x5678 }); // something else: left alone
    await wait(50);
    assert.equal(h.app.state.lidar, null);
    h.document.visibilityState = 'hidden'; // a Sweep in a hidden tab leaves it alone
    usb.plug();
    await wait(50);
    assert.equal(h.app.state.lidar, null);
    h.document.visibilityState = 'visible';
    usb.plug();
    await until(() => h.app.state.lidar?.scanning, 3000, 'connected on its own');
    assert.equal(h.screen(), 'scan');
    assert.equal(h.toast(), 'Connected to the lidar you plugged in.');
    assert.equal(usb.requested.length, 0, 'no picker');
  } finally { await h.cleanup(dev); }
});

test('plugging in on a plan that isn’t saved says so and leaves the plan where it is', async () => {
  const dev = new FakeCp2102();
  const usb = fakeUsb(dev);
  const h = await loadApp({ usb, ua: ANDROID, settings: { countdown: 0, seconds: 2 } });
  try {
    await startSample(h);
    await h.$('capture').click();
    await until(() => h.screen() === 'plan', 8000, 'the plan');
    usb.plug();
    await wait(50);
    assert.equal(h.screen(), 'plan');
    assert.ok(h.app.state.demo, 'still the sample');
    assert.equal(h.toast(), 'The lidar is plugged in. Go back to Rooms to connect it.');
  } finally { await h.cleanup(dev); }
});

test('plugging the adapter in connects with no tap (Web Serial), and replaces a sample room running', async () => {
  const port = new FakeSerialPort();
  const serial = fakeSerial(port);
  const h = await loadApp({ serial, settings: { countdown: 0, seconds: 2 } });
  try {
    await startSample(h);
    serial.plug();
    await until(() => h.app.state.lidar && !h.app.state.demo && h.app.state.lidar.scanning, 3000, 'the real lidar connected');
    assert.equal(h.app.state.lidar.t.label, 'USB serial, CP2102');
  } finally { await h.cleanup(port); }
});
