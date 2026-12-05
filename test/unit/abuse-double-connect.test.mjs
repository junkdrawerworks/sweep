// Abuse: Connect, the lidar is slow to answer ("Connecting…"), Mark taps back to Rooms and taps Connect again.
// The first request after opening a port is sometimes lost (lidar.js says so and asks twice), so a slow first
// connect is normal. A second Connect must not start a second connection to the same adapter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeCp2102, fakeUsb } from './fakes.mjs';
import { loadApp, until, wait } from './dom.mjs';

test('Connect tapped again while the first connect is still opening leaves one working connection', async () => {
  const dev = new FakeCp2102();
  let lost = 0;
  const receive = dev.sim.receive.bind(dev.sim);
  dev.sim.receive = b => { if (b[1] === 0x50 && lost++ === 0) return; receive(b); }; // the first GET_INFO goes missing
  const usb = fakeUsb(dev);
  usb.getDevices = async () => [dev]; // Chrome already has permission for the adapter: no chooser
  const h = await loadApp({ usb, settings: { method: 'usb', countdown: 0, seconds: 2 } });
  try {
    const first = h.$('connect').click();
    await wait(150);
    assert.equal(h.$('device-name').textContent, 'Connecting…');
    await h.scanBack.click(); // back to Rooms
    assert.equal(h.screen(), 'home');
    const second = h.$('connect').click(); // the button still says Connect lidar and is enabled
    await Promise.all([first, second]);
    await wait(1000);
    const setups = dev.requests.filter(r => r.request === 0x00 && r.value === 1).length;
    const disables = dev.requests.filter(r => r.request === 0x00 && r.value === 0).length;
    assert.ok(h.app.state.lidar, `no lidar connected at the end; ${setups} CP2102 setups, ${disables} IFC_ENABLE off, device claimed=${dev.claimed}, toast: ${h.toast()}`);
    assert.equal(setups, 1, `the adapter was set up ${setups} times by two transports at once`);
    assert.ok(dev.enabled && dev.claimed === 0, 'the working connection was disabled or released by the other attempt');
  } finally { await h.cleanup(dev); }
});
