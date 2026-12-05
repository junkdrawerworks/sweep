// Abuse: the lidar reports health Error (status 2): it is in Slamtec's "Protection Stop" state. Per the RPLIDAR
// protocol (LR001 v2.2): SCAN "will be ignored when RPLIDAR is in the Protection Stop state" (p.16), and the host
// "can send a RESET request to let RPLIDAR core system reboot to escape the Protection Stop state" (p.37).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Lidar } from '../../js/lidar.js';
import { SimTransport } from '../../js/transports.js';
import { SimLidar, SAMPLE_ROOMS } from '../../js/sim.js';
import { CMD, TYPE, LENGTH, descriptor } from '../../js/protocol.js';
import { FakeCp2102, fakeUsb } from './fakes.mjs';
import { loadApp, wait } from './dom.mjs';

// A lidar in protection stop: health says Error (code 0x8002), SCAN is ignored, RESET reboots it (and clears the
// fault unless `stuck`).
function protectionStop(sim, { stuck = false } = {}) {
  sim.resets = 0;
  sim.fault = true;
  const command = sim.command.bind(sim);
  sim.command = cmd => {
    if (cmd === CMD.RESET) { sim.resets++; if (!stuck) sim.fault = false; return command(cmd); }
    if (sim.fault && cmd === CMD.GET_HEALTH) { sim.send([...descriptor(TYPE.HEALTH, LENGTH.HEALTH), 2, 0x02, 0x80]); return; }
    if (sim.fault && (cmd === CMD.SCAN || cmd === CMD.FORCE_SCAN)) return;
    return command(cmd);
  };
  return sim;
}

test('connecting to a lidar in protection stop resets it, so it scans', async () => {
  const sim = protectionStop(new SimLidar(SAMPLE_ROOMS[0], { seed: 2, chunk: 48 }));
  const lidar = new Lidar(new SimTransport(sim));
  try {
    await lidar.open();
    assert.ok(sim.resets >= 1, `open() saw health ${lidar.health.text} (code 0x${lidar.health.error.toString(16)}) and sent no RESET`);
    assert.equal(lidar.health.status, 0);
    await lidar.startScan();
  } finally { await lidar.close(); }
});

test('a lidar that stays in protection stop after a reset is reported as a lidar fault', async () => {
  const sim = protectionStop(new SimLidar(SAMPLE_ROOMS[0], { seed: 2, chunk: 48 }), { stuck: true });
  const lidar = new Lidar(new SimTransport(sim));
  let err = null;
  try { await lidar.open(); } catch (e) { err = e; } finally { await lidar.close(); }
  assert.ok(err, `open() succeeded with health ${lidar.health?.text}; the scan that follows is ignored by the lidar`);
  assert.match(err.message, /health|error|fault|protection/i);
});

test('the app does not tell Mark to check his cable when the lidar itself reports Error', async () => {
  const dev = new FakeCp2102();
  protectionStop(dev.sim, { stuck: true });
  const usb = fakeUsb(dev);
  const h = await loadApp({ usb, settings: { method: 'usb', countdown: 0, seconds: 2 } });
  try {
    await h.$('connect').click();
    await wait(200);
    const said = h.toast();
    assert.doesNotMatch(said, /Check the cable/, `the lidar answered GET_INFO and GET_HEALTH (Error, code 0x8002), yet the toast says: ${said}`);
    assert.match(said, /error|fault|health/i, `toast: ${said}`);
  } finally { await h.cleanup(dev); }
});
