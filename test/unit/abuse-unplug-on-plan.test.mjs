// Abuse: the USB cable is pulled while the new room is on the plan screen, before it's saved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeCp2102, fakeUsb } from './fakes.mjs';
import { loadApp, until, wait } from './dom.mjs';

test('pulling the cable on the plan screen takes away Second look and the Lidar back button', async () => {
  const dev = new FakeCp2102();
  const usb = fakeUsb(dev);
  const h = await loadApp({ usb, ua: 'Mozilla/5.0 (Linux; Android 16; Pixel 11 Pro) Chrome/148 Mobile', settings: { countdown: 0, seconds: 2 } });
  try {
    await h.$('connect').click();
    await until(() => h.app.state.lidar?.scanning, 3000, 'connected');
    await wait(500);
    await h.$('capture').click();
    await until(() => h.screen() === 'plan', 8000, 'the capture should end on the plan');
    assert.equal(h.$('second').hidden, false);
    usb.unplug();
    await wait(100);
    assert.equal(h.app.state.lidar, null);
    assert.equal(h.screen(), 'plan', 'the unsaved room stays on screen');
    assert.equal(h.$('second').hidden, true, 'Second look is still offered with no lidar (tapping it does nothing: app.js returns when !state.lidar)');
    assert.notEqual(h.$('plan-back').textContent, 'Lidar', 'the back button still says Lidar but goes to Rooms');
  } finally { await h.cleanup(dev); }
});
