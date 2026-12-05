// Talks to an RPLIDAR A1 through a transport (Web Serial, WebUSB, or the simulator).
// A transport has open(), write(bytes), setDTR(on), close(), and calls onData(bytes) and onClose(err).
//
// The motor: on the A1's own USB adapter, DTR switches the motor. DTR off lets it spin; DTR on stops it, which is
// what Slamtec's SDK does for the A1. Slamtec's manual says some versions of that adapter hold the motor on whatever
// DTR says, so Sweep never relies on stopping it.

import { CMD, TYPE, LENGTH, ANY, Parser, command, parseInfo, parseHealth, parseSampleRate } from './protocol.js';
import { CONF, READABLE, expressRequest, confRequest, parseConf, confU16, confU32, confText, pickMode, chooseSign } from './express.js';

const wait = ms => new Promise(r => setTimeout(r, ms));

// A health report's error code as Slamtec writes them, e.g. 0x8002.
export const healthCode = h => `0x${(h?.error || 0).toString(16).toUpperCase().padStart(4, '0')}`;

function timeout(promise, ms, what) {
  let t;
  return Promise.race([
    promise,
    new Promise((_, reject) => { t = setTimeout(() => reject(new Error(what)), ms); }),
  ]).finally(() => clearTimeout(t));
}

// Express scan (Settings, off by default; js/express.js): why Sweep isn't using it, for the device details and the
// one message it shows when it goes back to the standard scan.
export const EXPRESS_WHY = {
  firmware: v => `not offered by this lidar (firmware ${v})`,
  format: 'not offered in a form Sweep reads',
  start: 'didn’t start',
  checks: 'data failed its checks',
};
export const expressMessage = why => `Express scan: ${why}. Sweep is using the standard scan.`;

// dθ's top bit (js/express.js, dtheta): Slamtec's SDK reads it as part of the number, its protocol document as a sign.
// The first time express samples set it, Sweep checks which reading puts them where a short standard scan of the same
// scene sees things, and keeps that one for this lidar.
const MIN_PROBE = 120; // samples with the bit set before it's worth checking
const REFERENCE_MS = 1200; // the standard scan to check against: about seven turns

// Firmware as one number, major in the high byte (1.24 is 0x118), as Slamtec's SDK compares it.
const firmwareCode = info => { const [a, b] = String(info?.firmware || '0.0').split('.').map(Number); return ((a || 0) << 8) | (b || 0); };

export class Lidar {
  constructor(transport, { express = false } = {}) {
    this.t = transport;
    this.parser = new Parser();
    this.info = null;
    this.health = null;
    this.rate = null;
    this.scanning = false;
    this.motorOn = true;
    this.onNodes = null; // (nodes[]) => void while scanning
    this.onClose = null;
    this.t.onData = bytes => this.parser.push(bytes);
    this.t.onClose = err => {
      this.scanning = false;
      this.parser.reset('disconnected');
      if (this.onClose) this.onClose(err);
    };
    // Express scan. Nothing below runs unless `express` is on.
    this.express = express; // the setting: use the express scan where the lidar offers it
    this.expressMode = null; // the express mode in use: { id, type, us, name }
    this.expressWhy = null; // why it isn't in use (EXPRESS_WHY), once Sweep has given up on it for this connection
    this.modes = null; // the scan modes the lidar listed (firmware 1.24 on)
    this.typicalMode = null; // the one it suggests
    this.onExpress = null; // (why) => void: the express scan started (why is null) or Sweep went back to standard
    this.probed = undefined; // the express mode to ask for, once worked out; null for none
    this.parser.onCapsules = c => this.watchCapsules(c);
    this.tap = null; // (nodes) => void: a look at the measurements as they pass (the standard scan checked against)
    this.parser.onNodes = nodes => { if (this.tap) this.tap(nodes); if (this.onNodes) this.onNodes(nodes); };
    // How to read dθ's top bit: 'sdk' or 'doc' once known (the app keeps it for each lidar by its serial number), else
    // null: read as the SDK does, and checked against the standard scan when samples first set it.
    this.dsign = null;
    this.signCheck = null; // null (not needed yet), 'checking', 'settled' or 'unsettled' (the check couldn't tell)
    this.onSign = null; // (dsign, signCheck) => void, as the check starts and ends
    this.canPause = () => true; // whether the scan may stop for the check now (the app says no during a capture)
    this.settling = null; // the check underway, as a promise
  }

  // Switching the setting on or off; on gives the express scan a fresh try. The next startScan() uses it.
  setExpress(on) {
    this.express = on;
    this.expressMode = null;
    if (on) { this.expressWhy = null; this.probed = undefined; if (this.signCheck === 'unsettled') this.signCheck = null; }
  }

  get kind() { return this.t.kind; }

  async ask(cmd, type, length, ms = 800) {
    const answer = this.parser.expect(type, length);
    await this.t.write(command(cmd));
    return timeout(answer, ms, 'no answer');
  }

  // Ask twice before giving up: the first request after opening a port is sometimes lost.
  async askTwice(cmd, type, length) {
    try { return await this.ask(cmd, type, length); } catch {
      await this.stop();
      return this.ask(cmd, type, length, 1500);
    }
  }

  async open() {
    await this.t.open();
    await this.setMotor(true);
    await this.stop();
    await wait(30);
    this.info = parseInfo(await this.askTwice(CMD.GET_INFO, TYPE.INFO, LENGTH.INFO));
    this.health = parseHealth(await this.askTwice(CMD.GET_HEALTH, TYPE.HEALTH, LENGTH.HEALTH));
    if (this.health.status === 2) {
      // Error is Slamtec's protection stop: the lidar ignores SCAN until it's reset (protocol LR001, GET_HEALTH and
      // RESET). A reset reboots the scan core; if the error is still there, the lidar itself has a fault.
      await this.reset();
      await this.setMotor(true);
      this.health = parseHealth(await this.askTwice(CMD.GET_HEALTH, TYPE.HEALTH, LENGTH.HEALTH));
      if (this.health.status === 2) throw new Error(`health error, code ${healthCode(this.health)}`);
    }
    try {
      this.rate = parseSampleRate(await this.ask(CMD.GET_SAMPLERATE, TYPE.SAMPLERATE, LENGTH.SAMPLERATE));
    } catch { this.rate = null; } // older firmware doesn't know this one
    return this.info;
  }

  async refreshHealth() {
    const was = this.scanning;
    if (was) await this.stop();
    this.health = parseHealth(await this.askTwice(CMD.GET_HEALTH, TYPE.HEALTH, LENGTH.HEALTH));
    if (was) await this.startScan();
    return this.health;
  }

  async startScan() {
    if (this.express && !this.expressWhy && await this.startExpress()) return;
    await this.stop();
    await wait(20);
    const started = this.parser.expect(TYPE.SCAN, LENGTH.SCAN);
    await this.t.write(command(CMD.SCAN));
    await timeout(started, 2000, 'the scan did not start');
    this.scanning = true;
  }

  // ---------- express scan ----------

  // Starts an express scan, true if it did. False (with expressWhy set, and onExpress told) if the lidar doesn't offer
  // one Sweep reads, or doesn't start it; startScan() then starts the standard scan.
  async startExpress() {
    await this.stop();
    await wait(20);
    if (this.probed === undefined) this.probed = await this.probeExpress();
    const m = this.probed;
    if (!m) return false;
    // dθ read as found for this lidar; if that isn't known yet, the samples that would tell are kept to check
    const opts = { sign: this.dsign || 'sdk', probe: !this.dsign && !this.signCheck };
    const started = this.parser.expectExpress(m.type, m.us, opts);
    await this.t.write(expressRequest(m.id));
    let type;
    try { type = await timeout(started, 2000, 'no express scan'); } catch (err) {
      if (err.message !== 'no express scan') throw err;
      type = null;
    }
    if (type !== m.type) { this.giveUpExpress(EXPRESS_WHY.start); return false; } // no answer, or a standard scan
    this.scanning = true;
    if (this.expressMode !== m) { this.expressMode = m; if (this.onExpress) this.onExpress(null); }
    return true;
  }

  // Which express mode to ask for: { id, type, us, name }, or null (with expressWhy set). Firmware before 1.17 has no
  // express scan. From 1.24 the lidar lists its scan modes (GET_LIDAR_CONF) with the answer type each one streams,
  // and Sweep asks for one by its id, as Slamtec's SDK does (startScanExpress). Between those, or if the list doesn't
  // come, it's the legacy express scan, working mode 0, whose sample time GET_SAMPLERATE gave.
  async probeExpress() {
    const fw = firmwareCode(this.info);
    if (fw < 0x111) return this.giveUpExpress(EXPRESS_WHY.firmware(this.info?.firmware));
    if (fw >= 0x118) {
      let modes = null;
      try { modes = await this.scanModes(); } catch { /* no list: the legacy request */ }
      if (modes) return pickMode(modes) || this.giveUpExpress(EXPRESS_WHY.format);
    }
    return { id: 0, type: TYPE.CAPSULE, us: this.rate?.expressUs || 0, name: 'Express' };
  }

  async conf(key, mode) {
    const answer = this.parser.expect(TYPE.CONF, ANY);
    await this.t.write(confRequest(key, mode));
    return parseConf(await timeout(answer, 800, 'no answer'), key);
  }

  // The lidar's scan modes, as Slamtec's SDK reads them (getAllSupportedScanModes, getTypicalScanMode): the count,
  // the typical one, each one's answer type, and for the ones Sweep might use, or the typical one, the sample time and
  // name.
  async scanModes() {
    const count = confU16(await this.conf(CONF.MODE_COUNT));
    const typical = confU16(await this.conf(CONF.TYPICAL));
    const modes = [];
    for (let id = 0; id < Math.min(count, 16); id++) {
      const m = { id, type: (await this.conf(CONF.ANS_TYPE, id))[0], typical: id === typical };
      if (READABLE.has(m.type) || m.typical) {
        m.us = confU32(await this.conf(CONF.US_PER_SAMPLE, id)) / 256;
        m.name = confText(await this.conf(CONF.NAME, id));
      }
      modes.push(m);
    }
    this.modes = modes;
    this.typicalMode = modes.find(m => m.typical) || null;
    return modes;
  }

  giveUpExpress(why) {
    this.expressWhy = why;
    this.expressMode = null;
    if (this.onExpress) this.onExpress(why);
    return null;
  }

  // Capsules that keep failing their checks (js/express.js, CapsuleDecoder.failing) mean the link or the format isn't
  // what Sweep expects: back to the standard scan. Not from inside the parser, which is mid-stream.
  watchCapsules(c) {
    if (c.probe && c.probe.length >= MIN_PROBE && this.scanning && this.expressMode && !this.falling && !this.settling && this.canPause()) {
      const probe = c.probe;
      c.probe = null;
      this.settling = Promise.resolve().then(() => this.checkSign(probe)).finally(() => { this.settling = null; });
      return;
    }
    if (!this.scanning || !this.expressMode || this.falling || !c.failing()) return;
    this.falling = true;
    Promise.resolve().then(async () => {
      this.giveUpExpress(EXPRESS_WHY.checks);
      try { await this.startScan(); } catch { /* gone, or not answering: the app sees the scan stop */ } finally { this.falling = false; }
    });
  }

  // The check: a short standard scan of the same scene, then whichever reading of dθ's top bit puts the kept samples
  // where it sees things (js/express.js, chooseSign). Then the express scan again, read that way. The lidar must stand
  // still meanwhile, as it does on its tripod; the app holds a capture back until this is done.
  async checkSign(probe) {
    this.signCheck = 'checking';
    if (this.onSign) this.onSign(this.dsign, this.signCheck);
    let r = { sign: null };
    try {
      const reference = await this.standardScan(REFERENCE_MS);
      r = chooseSign(reference, probe);
    } catch { /* gone, or not answering */ }
    if (r.sign) this.dsign = r.sign;
    this.signCheck = r.sign ? 'settled' : 'unsettled';
    this.signResult = r;
    if (this.onSign) this.onSign(this.dsign, this.signCheck);
    // the express scan again, unless the setting went off or the motor was stopped meanwhile (the page hidden, Stop the motor)
    try { if (this.express && !this.expressWhy && this.motorOn) await this.startScan(); } catch { /* the app sees the scan stop */ }
  }

  // A standard scan for `ms`, its measurements collected as [q6, q2]: what the lidar's own angle correction says.
  async standardScan(ms) {
    await this.stop();
    await wait(20);
    const pts = [];
    const started = this.parser.expect(TYPE.SCAN, LENGTH.SCAN);
    await this.t.write(command(CMD.SCAN));
    await timeout(started, 2000, 'did not start');
    this.scanning = true;
    this.tap = nodes => { for (const n of nodes) if (n.quality > 0 && n.q2 > 0) pts.push([n.q6, n.q2]); };
    try { await wait(ms); } finally { this.tap = null; }
    return pts;
  }

  async stop() {
    this.scanning = false;
    this.parser.reset('stopped');
    await this.t.write(command(CMD.STOP));
    await wait(10);
    this.parser.reset('stopped');
  }

  // A reset reboots the scan core; it prints a banner (ignored) and needs about a second.
  async reset() {
    this.scanning = false;
    this.parser.reset('reset');
    await this.t.write(command(CMD.RESET));
    await wait(1000);
    this.parser.reset('reset');
  }

  // Stopping the motor stops the scan first, as Slamtec's SDK does: the A1 counts a scanner that slows down mid-scan
  // as a fault and goes into protection stop.
  async setMotor(on) {
    if (!on && this.scanning) await this.stop();
    await this.t.setDTR(!on);
    this.motorOn = on;
  }

  async close() {
    try { if (this.scanning) await this.stop(); } catch { /* already gone */ }
    this.parser.reset('closed');
    await this.t.close();
  }
}
