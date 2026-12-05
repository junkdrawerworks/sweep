// Abuse: Sweep goes to the background (screen off, app switch, tab switch) with the lidar connected and nothing
// being captured. The motor and laser carry on, powered from the phone, with nobody watching; when Sweep comes back
// it should pick up again by itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeCp2102, fakeUsb } from './fakes.mjs';
import { loadApp, until, wait } from './dom.mjs';

test('hiding the page stops the scan and the motor; showing it starts them again', async () => {
  const dev = new FakeCp2102();
  const h = await loadApp({ usb: fakeUsb(dev), ua: 'Mozilla/5.0 (Linux; Android 16; Pixel 11 Pro) Chrome/148 Mobile', settings: { countdown: 0, seconds: 2 } });
  try {
    await h.$('connect').click();
    await until(() => h.app.state.lidar?.scanning && dev.sim.scanning, 3000, 'connected and scanning');
    assert.equal(dev.dtr, false, 'motor on while connected');
    h.document.visibilityState = 'hidden'; h.document.hidden = true;
    await h.document.emit('visibilitychange');
    await wait(300);
    assert.equal(dev.sim.scanning, false, 'the lidar is still scanning (no STOP) with the page hidden');
    assert.equal(dev.dtr, true, 'the motor is still on (DTR off) with the page hidden');
    h.document.visibilityState = 'visible'; h.document.hidden = false;
    await h.document.emit('visibilitychange');
    await until(() => dev.dtr === false && dev.sim.scanning, 3000, 'motor and scan back on when the page is shown');
  } finally { await h.cleanup(dev); }
});
