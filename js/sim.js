// A simulated RPLIDAR A1 in a simulated room. It speaks the same byte protocol as the real one, so Sweep's
// demo, and its tests, run through exactly the code a real lidar does: driver, parser, capture and plan.
//
// Rooms are drawn in metres, y up. The lidar stands at `scanner` and its 0 degree mark points `heading` degrees
// clockwise from +y. Things lower than the beam (sofas, beds, counters) don't exist for it; glass mostly lets the
// beam through; surfaces seen nearly edge-on often return nothing, as on the real thing.

import { CMD, TYPE, LENGTH, SYNC1, descriptor, encodeNode, Parser, command } from './protocol.js';
import { CONF, perCapsule, encodeCapsule } from './express.js';
import { Revolutions, makeLook } from './capture.js';
import { DEG, sub, add, mul, dot, cross, len, norm, dist, rng } from './geom.js';

const WALL = 0.12; // wall thickness, for door jambs and what lies beyond an opening

export const SAMPLE_ROOMS = [
  {
    id: 'living',
    name: 'Living room',
    // 15 ft x 19 ft, a door, a picture window and an archway; a tall bookcase against the left wall
    outline: [[0, 0], [4.57, 0], [4.57, 5.79], [0, 5.79]],
    openings: [
      { edge: 0, from: 0.55, width: 0.91, kind: 'door', depth: 1.1 },
      { edge: 1, from: 1.9, width: 1.83, kind: 'glass' },
      { edge: 2, from: 1.25, width: 1.52, kind: 'arch', depth: 3.2 },
    ],
    objects: [
      { type: 'box', x: 0, y: 2.05, w: 0.35, d: 1.2, height: 1.95 }, // bookcase
      { type: 'box', x: 1.3, y: 0.3, w: 2.0, d: 0.9, height: 0.85 }, // sofa: under the beam
      { type: 'circle', x: 4.22, y: 5.42, r: 0.2, height: 1.5 }, // plant
      { type: 'circle', x: 0.42, y: 0.4, r: 0.015, height: 1.6 }, // floor lamp
    ],
    scanner: { x: 2.3, y: 2.75, heading: 14 },
    person: [{ d: 0.7, a: 200 }, { d: 0.7, a: 30 }],
  },
  {
    id: 'kitchen',
    name: 'Kitchen',
    // an L: 20 ft x 16 ft with a 7 ft x 7.5 ft corner taken out; a patio door, a doorway, a fridge in the corner
    outline: [[0, 0], [6.1, 0], [6.1, 2.6], [3.9, 2.6], [3.9, 4.9], [0, 4.9]],
    openings: [
      { edge: 5, from: 1.9, width: 1.8, kind: 'glass' },
      { edge: 4, from: 2.0, width: 0.9, kind: 'door', depth: 1.2 },
    ],
    objects: [
      { type: 'box', x: 5.0, y: 0, w: 0.9, d: 0.75, height: 1.8 }, // fridge
      { type: 'box', x: 1.6, y: 2.1, w: 1.8, d: 0.9, height: 0.92 }, // island: under the beam
    ],
    scanner: { x: 2.2, y: 1.5, heading: -8 },
    person: [{ d: 0.75, a: 120 }, { d: 0.75, a: 300 }],
  },
  {
    id: 'bedroom',
    name: 'Bedroom',
    // 12 ft x 14 ft with a 2 ft deep closet, a door, a window; a wardrobe on the left wall
    outline: [[0, 0], [3.66, 0], [3.66, 1.2], [4.27, 1.2], [4.27, 3.03], [3.66, 3.03], [3.66, 4.27], [0, 4.27]],
    openings: [
      { edge: 0, from: 0.3, width: 0.81, kind: 'door', depth: 1.0 },
      { edge: 6, from: 1.25, width: 1.22, kind: 'glass' },
    ],
    objects: [
      { type: 'box', x: 0, y: 1.5, w: 0.6, d: 1.2, height: 2.0 }, // wardrobe
      { type: 'box', x: 0.9, y: 2.2, w: 1.6, d: 2.0, height: 0.6 }, // bed: under the beam
    ],
    scanner: { x: 1.95, y: 2.05, heading: 31 },
    person: [{ d: 0.7, a: 160 }, { d: 0.7, a: 340 }],
  },
];

// A quick capture straight off the simulator, no transport or timers: for the home page's example plan.
export function simulateLooks(spec, { seconds = 2.5, looks = 1, seed = 5 } = {}) {
  const sim = new SimLidar(spec, { seed });
  const parser = new Parser();
  sim.connect(b => parser.push(b));
  const out = [];
  for (let k = 0; k < looks; k++) {
    const revs = [];
    let t = 0;
    const R = new Revolutions(rev => revs.push(rev));
    parser.onNodes = nodes => R.push(nodes, t);
    parser.expect(TYPE.SCAN, LENGTH.SCAN).catch(() => {});
    sim.receive(command(CMD.SCAN));
    while (t < seconds * 1000 + 20) { sim.tick(10); t += 10; }
    out.push(makeLook(revs, { hz: R.hz }));
    sim.receive(command(CMD.STOP));
    sim.tick(10);
    parser.reset();
    sim.hint('captured');
  }
  return out;
}

// Turns a room spec into segments and circles the beam can hit.
export function buildRoom(spec, scanHeight = 1.25) {
  const segs = [];
  const circles = [];
  const V = spec.outline;
  const n = V.length;
  for (let i = 0; i < n; i++) {
    const a = V[i], b = V[(i + 1) % n];
    const L = dist(a, b);
    const u = norm(sub(b, a));
    const out = [u[1], -u[0]]; // the outline runs anticlockwise, so outside is on the right
    const at = (t, off = 0) => add(add(a, mul(u, t)), mul(out, off));
    const ops = (spec.openings || []).filter(o => o.edge === i).sort((p, q) => p.from - q.from);
    let cursor = 0;
    for (const o of ops) {
      if (o.from > cursor) segs.push({ a: at(cursor), b: at(o.from), kind: 'wall', refl: 0.8 });
      const t0 = o.from, t1 = o.from + o.width;
      segs.push({ a: at(t0), b: at(t0, WALL), kind: 'wall', refl: 0.8 }); // jambs
      segs.push({ a: at(t1), b: at(t1, WALL), kind: 'wall', refl: 0.8 });
      if (o.kind === 'glass') {
        segs.push({ a: at(t0, WALL / 2), b: at(t1, WALL / 2), kind: 'glass', refl: 0.3 });
        // a couple of trees outside, beyond the lidar's reach for most rays
        circles.push({ c: at((t0 + t1) / 2 - 0.6, 7.5), r: 0.35, refl: 0.6 });
        circles.push({ c: at((t0 + t1) / 2 + 1.4, 10.5), r: 0.4, refl: 0.6 });
      } else {
        const d = o.depth || 1.2, m = 1.6;
        segs.push({ a: at(t0 - m, WALL + d), b: at(t1 + m, WALL + d), kind: 'beyond', refl: 0.8 });
        segs.push({ a: at(t0 - m, WALL), b: at(t0 - m, WALL + d), kind: 'beyond', refl: 0.8 });
        segs.push({ a: at(t1 + m, WALL), b: at(t1 + m, WALL + d), kind: 'beyond', refl: 0.8 });
      }
      cursor = t1;
    }
    if (cursor < L) segs.push({ a: at(cursor), b: at(L), kind: 'wall', refl: 0.8 });
  }
  for (const o of spec.objects || []) {
    if ((o.height ?? 2) <= scanHeight) continue;
    if (o.type === 'box') {
      const p = [[o.x, o.y], [o.x + o.w, o.y], [o.x + o.w, o.y + o.d], [o.x, o.y + o.d]];
      for (let k = 0; k < 4; k++) segs.push({ a: p[k], b: p[(k + 1) % 4], kind: 'object', refl: 0.6 });
    } else if (o.type === 'circle') {
      circles.push({ c: [o.x, o.y], r: o.r, refl: 0.5 });
    }
  }
  return { segs, circles };
}

// The nearest thing a ray from o along u (unit) hits, skipping `skip`.
export function cast(room, o, u, skip = null) {
  let best = { t: Infinity };
  for (const s of room.segs) {
    if (s === skip) continue;
    const e = sub(s.b, s.a);
    const den = cross(u, e);
    if (Math.abs(den) < 1e-12) continue;
    const w = sub(s.a, o);
    const t = cross(w, e) / den;
    const k = cross(w, u) / den;
    if (t > 1e-6 && k >= 0 && k <= 1 && t < best.t) {
      let nn = norm([-e[1], e[0]]);
      if (dot(nn, u) > 0) nn = [-nn[0], -nn[1]];
      best = { t, kind: s.kind, refl: s.refl, n: nn, seg: s };
    }
  }
  for (const c of room.circles) {
    const w = sub(c.c, o);
    const tc = dot(w, u);
    const d2 = dot(w, w) - tc * tc;
    if (d2 > c.r * c.r) continue;
    const t = tc - Math.sqrt(c.r * c.r - d2);
    if (t > 1e-6 && t < best.t) {
      const p = add(o, mul(u, t));
      best = { t, kind: c.kind || 'object', refl: c.refl, n: norm(sub(p, c.c)), seg: c };
    }
  }
  return best;
}

// The scan modes the simulated lidar lists from firmware 1.24 on (GET_LIDAR_CONF), with the answer type each one
// streams and its sample time. What a real A1M8 lists is known only once one answers; Slamtec's datasheet gives the
// A1M8 8,000 samples a second, which at 115200 baud only the ultra capsule (0x84) can carry, so that's the typical mode
// here, and Sweep, which doesn't read ultra capsules, has to pick Express.
export function simModes(express = 'legacy') {
  const modes = [{ name: 'Standard', type: TYPE.SCAN, us: 500 }];
  if (express === 'legacy') modes.push({ name: 'Express', type: TYPE.CAPSULE, us: 250 });
  if (express === 'dense') modes.push({ name: 'Express', type: TYPE.DENSE, us: 250 });
  modes.push({ name: 'Boost', type: TYPE.ULTRA, us: 125 });
  return modes;
}

const le = (v, n) => Array.from({ length: n }, (_, k) => (v >>> (8 * k)) & 0xff);

// The simulated lidar: commands in, answers and a measurement stream out.
// Express scan options: firmware ([major, minor], 1.29 by default: express from 1.17, the mode list from 1.24),
// express ('legacy' capsules, 'dense' ones, 'none' for no express mode in the list, or 'standard' for a lidar that
// answers EXPRESS_SCAN with a standard scan), offset (metres: how far off the turret's axis the A1 sees, which
// sets the angle correction dθ each legacy sample carries), and dtheta ({ sign, bias }: how this lidar writes dθ's top
// bit, 'sdk' as part of the number or 'doc' as a sign as Slamtec's protocol document says, and degrees added to every
// dθ, so a test can make the bit matter: Slamtec's two documents disagree, and a real A1 is needed to say which is right).
export class SimLidar {
  constructor(spec, opts = {}) {
    this.spec = spec;
    this.room = buildRoom(spec, opts.scanHeight);
    this.rand = rng(opts.seed ?? 1);
    this.rate = opts.rate ?? 6.2; // revolutions per second
    this.sps = opts.sps ?? 2000; // samples per second, standard scan
    // range noise (metres, one standard deviation) at a distance: about 2 mm plus 0.4% by default; the datasheet's
    // worst is 1% of the distance
    this.noise = opts.noise ?? (d => 0.002 + 0.004 * d);
    this.motor = true;
    this.spunUpAt = 0;
    this.scanning = false;
    this.now = 0;
    this.head = this.rand() * 360; // the spinning head's angle
    this.carry = 0; // fractional samples owed
    this.queue = []; // [at, bytes] answers waiting to go out
    this.emit = null;
    this.personIndex = 0;
    this.chunk = opts.chunk ?? 0; // >0: split output into random chunks up to this size, as USB does
    this.rx = [];
    this.firmware = opts.firmware ?? [1, 29];
    this.expressKind = opts.express ?? 'legacy';
    this.modes = simModes(this.expressKind);
    this.typical = this.modes.length - 1;
    this.offset = opts.offset ?? 0.015;
    this.dtheta = { sign: 'sdk', bias: 0, ...opts.dtheta };
    this.xs = null; // while it streams capsules: { type, n, sps, first, w, samples }
  }

  get fw() { return (this.firmware[0] << 8) | this.firmware[1]; }

  connect(emit) { this.emit = emit; }
  disconnect() { this.emit = null; this.scanning = false; }

  setMotor(on) {
    if (on && !this.motor) this.spunUpAt = this.now + 400;
    this.motor = on;
  }

  // The app tells the demo a look is done, so the simulated person moves out of the way.
  hint(ev) { if (ev === 'captured') this.personIndex++; }

  send(bytes, delay = 2) { this.queue.push([this.now + delay, Uint8Array.from(bytes)]); }

  receive(bytes) {
    for (const b of bytes) this.rx.push(b);
    while (this.rx.length >= 2) {
      if (this.rx[0] !== SYNC1) { this.rx.shift(); continue; }
      const cmd = this.rx[1];
      if (cmd >= 0x80) { // commands with a payload: size byte, payload, checksum
        if (this.rx.length < 3 || this.rx.length < 4 + this.rx[2]) break;
        const pkt = this.rx.splice(0, 4 + this.rx[2]);
        // the checksum is the XOR of every byte before it, so the whole packet XORs to 0
        if (pkt.reduce((x, b) => x ^ b, 0) === 0) this.payloadCommand(cmd, pkt.slice(3, -1));
        continue;
      }
      this.rx.splice(0, 2);
      this.command(cmd);
    }
  }

  command(cmd) {
    if (cmd === CMD.STOP || cmd === CMD.RESET || cmd === CMD.SCAN || cmd === CMD.FORCE_SCAN) this.xs = null; // ends an express scan
    if (cmd === CMD.STOP) { this.scanning = false; return; }
    if (cmd === CMD.RESET) {
      this.scanning = false;
      this.send(new TextEncoder().encode('RP LIDAR System.\r\nFirmware Ver 1.29 - rtm, HW Ver 7\r\nModel: 18\r\n'), 120);
      return;
    }
    if (cmd === CMD.GET_INFO) {
      const serial = [];
      for (let i = 0; i < 16; i++) serial.push(Math.floor(this.rand() * 256));
      this.send([...descriptor(TYPE.INFO, LENGTH.INFO), 0x18, this.firmware[1], this.firmware[0], 7, ...serial]);
      return;
    }
    if (cmd === CMD.GET_HEALTH) { this.send([...descriptor(TYPE.HEALTH, LENGTH.HEALTH), 0, 0, 0]); return; }
    if (cmd === CMD.GET_SAMPLERATE) { if (this.fw >= 0x111) this.send([...descriptor(TYPE.SAMPLERATE, LENGTH.SAMPLERATE), 0xf4, 0x01, 0xfa, 0x00]); return; }
    if (cmd === CMD.SCAN || cmd === CMD.FORCE_SCAN) {
      this.send(descriptor(TYPE.SCAN, LENGTH.SCAN, true));
      this.scanning = true;
      this.scanFrom = this.now + 3;
    }
  }

  // EXPRESS_SCAN (firmware 1.17 on) and GET_LIDAR_CONF (1.24 on). Before 1.24, working mode 0 is the legacy express
  // scan; from 1.24 the working mode is a scan mode's id.
  payloadCommand(cmd, p) {
    if (cmd === CMD.EXPRESS_SCAN && this.fw >= 0x111 && p.length === 5) {
      const mode = this.fw >= 0x118 ? this.modes[p[0]] : p[0] === 0 && this.expressKind !== 'none' ? this.modes[1] : null;
      if (!mode) return;
      if (mode.type === TYPE.SCAN || this.expressKind === 'standard') { this.command(CMD.SCAN); return; }
      if (mode.type !== TYPE.CAPSULE && mode.type !== TYPE.DENSE) return; // ultra capsules aren't simulated
      this.send(descriptor(mode.type, LENGTH.CAPSULE, true));
      this.scanning = true;
      this.scanFrom = this.now + 3;
      this.xs = { type: mode.type, n: perCapsule(mode.type), sps: 1e6 / mode.us, first: true, w: 0, samples: [] };
      return;
    }
    if (cmd === CMD.GET_LIDAR_CONF && this.fw >= 0x118 && p.length >= 4) {
      const key = (p[0] | (p[1] << 8) | (p[2] << 16) | (p[3] << 24)) >>> 0;
      const m = this.modes[p.length >= 6 ? p[4] | (p[5] << 8) : 0];
      let v = [];
      if (key === CONF.MODE_COUNT) v = le(this.modes.length, 2);
      else if (key === CONF.TYPICAL) v = le(this.typical, 2);
      else if (m && key === CONF.US_PER_SAMPLE) v = le(m.us * 256, 4);
      else if (m && key === CONF.MAX_DISTANCE) v = le(12 * 256, 4);
      else if (m && key === CONF.ANS_TYPE) v = [m.type];
      else if (m && key === CONF.NAME) v = [...new TextEncoder().encode(m.name), 0];
      this.send([...descriptor(TYPE.CONF, 4 + v.length), ...le(key, 4), ...v]);
    }
  }

  // One measurement at the head's current angle.
  measure(theta) {
    const sc = this.spec.scanner;
    const phi = (sc.heading + theta) * DEG;
    const u = [Math.sin(phi), Math.cos(phi)];
    const o = [sc.x, sc.y];
    const R = this.rand;
    let hit = this.castWithPerson(o, u);
    if (hit.kind === 'glass') {
      const x = R();
      if (x < 0.7) {
        const p = add(o, mul(u, hit.t));
        const beyond = cast(this.room, p, u, hit.seg);
        hit = beyond.t < Infinity ? { ...beyond, t: beyond.t + hit.t } : { t: Infinity };
      } else if (x > 0.85) hit = { t: Infinity };
    }
    if (!(hit.t < 12)) return [0, 0];
    const inc = Math.acos(Math.min(1, Math.abs(dot(hit.n, u)))) / DEG;
    let drop = 0.01;
    if (inc > 62) drop += 0.85 * ((inc - 62) / 28) ** 2;
    if (hit.t > 7) drop += 0.25;
    if (R() < drop) return [0, 0];
    const r = hit.t + R.normal() * this.noise(hit.t);
    const q = Math.max(1, Math.min(63, Math.round(47 * hit.refl * (1 - hit.t / 14) * Math.cos(inc * DEG) ** 0.3)));
    return [q, Math.max(0, r)];
  }

  castWithPerson(o, u) {
    const hit = cast(this.room, o, u);
    const spot = (this.spec.person || [])[this.personIndex];
    if (!spot) return hit;
    const sc = this.spec.scanner;
    const a = (sc.heading + spot.a) * DEG;
    const c = add(o, [Math.sin(a) * spot.d, Math.cos(a) * spot.d]);
    const w = sub(c, o);
    const tc = dot(w, u);
    const d2 = dot(w, w) - tc * tc;
    const r = 0.2;
    if (d2 > r * r) return hit;
    const t = tc - Math.sqrt(r * r - d2);
    if (t > 0 && t < hit.t) return { t, kind: 'person', refl: 0.5, n: norm(sub(add(o, mul(u, t)), c)) };
    return hit;
  }

  // Express scan: the same head turning through the same room, sampled twice as often and sent in capsules. Each
  // capsule's start angle is where the encoder is at its first sample. The A1 sees by triangulation, and in express mode
  // leaves the last step of working out a sample's bearing to the host: each legacy sample carries dθ, how far its
  // true bearing lies behind the encoder's angle, in 1/8 degree. Here the turret looks past an offset of 15 mm, so dθ
  // is largest close up (6 degrees at 15 cm, 0.2 at 4 m), and the beam is cast at that true bearing.
  tickExpress(end, out) {
    if (!(this.scanning && this.motor && end > this.spunUpAt && end > this.scanFrom)) return;
    const x = this.xs;
    const dtSec = (end - Math.max(this.now, this.spunUpAt, this.scanFrom)) / 1000;
    this.carry += x.sps * dtSec;
    const rate = this.rate * (1 + 0.01 * this.rand.normal());
    const step = (360 * rate) / x.sps;
    while (this.carry >= 1) {
      this.carry -= 1;
      if (!x.samples.length) x.w = Math.round(this.head * 64) % (360 * 64);
      x.samples.push(this.expressSample(this.head, x.type));
      this.head = (this.head + step * (1 + 0.02 * this.rand.normal())) % 360;
      if (x.samples.length === x.n) {
        for (const b of encodeCapsule(x.type, x.w, x.first, x.samples)) out.push(b);
        x.first = false;
        x.samples = [];
      }
    }
  }

  expressSample(e, type) {
    let dq3 = 0, d8 = 0; // dθ's bits, and what they mean in 1/8 degree as this lidar writes them
    if (type === TYPE.CAPSULE) {
      const sc = this.spec.scanner, phi = (sc.heading + e) * DEG;
      const near = cast(this.room, [sc.x, sc.y], [Math.sin(phi), Math.cos(phi)]).t;
      if (near < Infinity) {
        const { sign, bias } = this.dtheta;
        const want = Math.round(8 * (Math.atan2(this.offset, near) / DEG + bias));
        if (sign === 'doc') { d8 = Math.max(-31, Math.min(31, want)); dq3 = d8 < 0 ? 0x20 | -d8 : d8; } else { d8 = dq3 = Math.max(0, Math.min(63, want)); }
      }
    }
    const [q, r] = this.measure(e - d8 / 8);
    return { mm: q ? r * 1000 : 0, dq3 };
  }

  // Run the clock forward by ms, sending whatever is due.
  tick(ms) {
    const end = this.now + ms;
    const out = [];
    while (this.queue.length && this.queue[0][0] <= end) {
      const [, bytes] = this.queue.shift();
      for (const b of bytes) out.push(b);
    }
    if (this.xs) this.tickExpress(end, out);
    else if (this.scanning && this.motor && end > this.spunUpAt && end > this.scanFrom) {
      const dtSec = (end - Math.max(this.now, this.spunUpAt, this.scanFrom)) / 1000;
      this.carry += this.sps * dtSec;
      const rate = this.rate * (1 + 0.01 * this.rand.normal());
      const step = (360 * rate) / this.sps;
      while (this.carry >= 1) {
        this.carry -= 1;
        const before = this.head;
        this.head += step * (1 + 0.02 * this.rand.normal());
        const start = Math.floor(this.head / 360) > Math.floor(before / 360);
        this.head %= 360;
        const reported = this.head + 0.08 * this.rand.normal();
        const theta = ((reported % 360) + 360) % 360;
        const [q, r] = this.measure(theta);
        const q6 = Math.round(theta * 64) % (360 * 64);
        const q2 = Math.min(65535, Math.round(r * 1000 * 4));
        for (const b of encodeNode(start, q, q6, q2)) out.push(b);
      }
    }
    this.now = end;
    if (out.length && this.emit) {
      if (this.chunk > 0) {
        let i = 0;
        while (i < out.length) {
          const n = 1 + Math.floor(this.rand() * this.chunk);
          this.emit(Uint8Array.from(out.slice(i, i + n)));
          i += n;
        }
      } else this.emit(Uint8Array.from(out));
    }
  }
}
