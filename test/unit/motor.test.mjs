// The motor. Stop the motor stops the scan before it sets DTR, as Slamtec's SDK does (an A1 whose scanner slows down
// mid-scan counts it as a fault and goes into protection stop). And since Slamtec says some versions of the A1's
// adapter hold the motor on whatever DTR says, Sweep says it may keep spinning, and that unplugging stops it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeCp2102, fakeUsb } from './fakes.mjs';
import { loadApp, until, wait } from './dom.mjs';

test('Stop the motor sends STOP before DTR, and Sweep says the adapter may hold the motor on', async () => {
  const dev = new FakeCp2102();
  const order = [];
  const bulk = dev.transferOut.bind(dev), control = dev.controlTransferOut.bind(dev);
  dev.transferOut = (ep, b) => { if (b[0] === 0xa5 && b[1] === 0x25) order.push('STOP'); return bulk(ep, b); };
  dev.controlTransferOut = (setup, data) => {
    if (setup.request === 0x07) order.push(setup.value === 0x0101 ? 'DTR on' : 'DTR off');
    return control(setup, data);
  };
  const h = await loadApp({ usb: fakeUsb(dev), ua: 'Mozilla/5.0 (Linux; Android 16; Pixel 11 Pro) Chrome/148 Mobile', settings: { countdown: 0, seconds: 2 } });
  try {
    await h.$('connect').click();
    await until(() => h.app.state.lidar?.scanning && dev.sim.scanning, 3000, 'connected and scanning');
    await wait(200);
    order.length = 0;
    await h.$('motor').click();
    assert.deepEqual(order, ['STOP', 'DTR on'], 'the scan stops first, then the motor');
    assert.equal(dev.sim.scanning, false);
    const note = h.$('motor-note').textContent;
    assert.match(note, /may hold the motor on/, note);
    assert.match(note, /unplug the cable/, note);
    assert.doesNotMatch(note, /DTR|ignores/, note);
    await h.$('disconnect').click();
    assert.match(h.toast(), /may keep the motor spinning; it stops when you unplug the cable/, h.toast());
  } finally { await h.cleanup(dev); }
});
