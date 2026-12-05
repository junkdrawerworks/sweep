// Abuse: on the Pixel, Chrome's device chooser is followed by Android's own "Allow Chrome to access CP2102?" dialog.
// Declining it makes USBDevice.open() reject with SecurityError "Access denied." (Chromium device_impl.cc:
// OnPermissionGrantedForOpen returns UsbOpenDeviceError::ACCESS_DENIED when permission isn't granted).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeCp2102, fakeUsb } from './fakes.mjs';
import { loadApp } from './dom.mjs';

test('declining Android’s USB permission dialog gets advice that fits a phone', async () => {
  const dev = new FakeCp2102();
  dev.open = async () => { throw new DOMException('Access denied.', 'SecurityError'); };
  const h = await loadApp({ usb: fakeUsb(dev), ua: 'Mozilla/5.0 (Linux; Android 16; Pixel 11 Pro) Chrome/148 Mobile', settings: { countdown: 0, seconds: 2 } });
  try {
    await h.$('connect').click();
    const said = h.toast();
    assert.doesNotMatch(said, /Arduino|serial monitor/, `on a phone, after declining Android's dialog: ${said}`);
    assert.match(said, /allow|permission/i, `toast: ${said}`);
  } finally { await h.cleanup(dev); }
});
