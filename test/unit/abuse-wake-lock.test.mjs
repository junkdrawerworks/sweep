// Abuse: the phone's screen times out while the lidar is connected (Mark positioning the tripod, or crouched below
// the beam). Chrome releases a screen wake lock whenever the page is hidden, so Sweep has to take one while a lidar
// is connected and take it again when the page comes back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeCp2102, fakeUsb } from './fakes.mjs';
import { loadApp, until, wait } from './dom.mjs';

function fakeWakeLock() {
  const wl = { requests: [], held: [] };
  wl.request = async type => {
    wl.requests.push(type);
    const s = { type, released: false, listeners: [], addEventListener(t, f) { this.listeners.push(f); }, async release() { s.released = true; for (const f of s.listeners) f(); s.onrelease?.(); } };
    wl.held.push(s);
    return s;
  };
  return wl;
}

test('a connected lidar keeps the screen awake, and gives the lock back on disconnect', async () => {
  const dev = new FakeCp2102();
  const wakeLock = fakeWakeLock();
  const h = await loadApp({ usb: fakeUsb(dev), wakeLock, ua: 'Mozilla/5.0 (Linux; Android 16; Pixel 11 Pro) Chrome/148 Mobile', settings: { countdown: 0, seconds: 2 } });
  try {
    await h.$('connect').click();
    await until(() => h.app.state.lidar?.scanning, 3000, 'connected');
    await wait(100);
    assert.deepEqual(wakeLock.requests, ['screen'], 'no screen wake lock was requested while the lidar is connected');
    // The screen goes off and on again: the browser drops the lock; Sweep must ask again.
    for (const s of wakeLock.held) await s.release();
    h.document.visibilityState = 'hidden'; h.document.hidden = true; await h.document.emit('visibilitychange');
    h.document.visibilityState = 'visible'; h.document.hidden = false; await h.document.emit('visibilitychange');
    await wait(100);
    assert.equal(wakeLock.requests.length, 2, 'the wake lock was not taken again when the page came back');
    await h.$('disconnect').click();
    assert.ok(wakeLock.held.every(s => s.released), 'the wake lock is still held after Disconnect');
  } finally { await h.cleanup(dev); }
});
