// Express scan: the RPLIDAR's capsule formats, which carry about twice the points per turn of the standard scan over
// the same 115200-baud link. Sweep uses it only when Settings says so (off by default: it hasn't been tried on a real
// lidar), and goes back to the standard scan when it doesn't work.
//
// Sources: Slamtec, "RPLIDAR Interface Protocol and Application Notes" (LR001 rev 2.2): EXPRESS_SCAN, GET_SAMPLERATE
// and GET_LIDAR_CONF; and Slamtec's rplidar_sdk (github.com/Slamtec/rplidar_sdk, commit 99478e5): the layouts in
// sdk/include/sl_lidar_cmd.h, the request framing in sdk/src/sl_lidarprotocol_codec.cpp, and the decoding in
// sdk/src/dataunpacker/unpacker/handler_capsules.cpp, which placeSamples() below follows integer for integer.
//
// A request with a payload: 0xA5, the command, the payload's length, the payload, then a checksum, the XOR of every
// byte before it. EXPRESS_SCAN (0x82) takes 5 bytes: working_mode, then working_flags and param (16 bits each), all 0
// for the legacy express scan. The lidar answers A5 5A 54 00 00 40 82 (84-byte answers, repeated, type 0x82) and then
// streams capsules until STOP.
//
// A capsule, 84 bytes:
//   byte 0      0xA in the high nibble (sync), bits 0-3 of the checksum in the low nibble
//   byte 1      0x5 in the high nibble (sync), bits 4-7 of the checksum in the low nibble
//   bytes 2-3   little-endian: the start angle in 1/64 degree (bits 0-14), and S (bit 15), which marks the first
//               capsule of a new scan. The SDK takes S on a capsule mid-stream as the encoder starting again, and drops
//               the capsule before it, which can't be placed.
//   bytes 4-83  legacy capsule (answer type 0x82): 16 cabins of 5 bytes, two samples each. Per sample a little-endian
//               16-bit word, the distance in mm in bits 2-15 and bits 4-5 of the sample's angle correction dθ in bits
//               0-1; then one byte with bits 0-3 of the first sample's dθ in its low nibble and the second's in its
//               high nibble. dθ is in 1/8 degree; the SDK reads its 6 bits as 0 to 63 and subtracts. Slamtec's
//               protocol document says the top bit is a sign bit instead. The two readings differ only for a sample
//               with that bit set; Sweep reads it as the SDK does until it has checked which reading puts such samples
//               where the standard scan sees the same things (chooseSign below, and Lidar.checkSign).
//               dense capsule (answer type 0x85): 40 little-endian 16-bit distances in mm, no dθ.
//   The checksum is the XOR of bytes 2 to 83.
// A capsule's samples are spread evenly from its start angle to the next capsule's, so they can be placed only once
// the next capsule has arrived. Sample k (counting from 0) of capsule i lies at
//   ω_i + k · AngleDiff(ω_i, ω_i+1) / 32 − dθ_k      (legacy; dense: / 40 and no dθ)
// where AngleDiff adds 360 degrees when the angle wraps. Distance 0 means no return. Neither format marks where a turn
// starts, so Sweep starts one at the sample whose angle (before dθ) passes 0 degrees.

export const CAPSULE = 0x82; // answer type: legacy express capsule
export const ULTRA = 0x84; // answer type: ultra capsule (the A1's 8k "Boost" style modes); Sweep doesn't read these
export const DENSE = 0x85; // answer type: dense capsule
export const CAPSULE_BYTES = 84;
export const READABLE = new Set([CAPSULE, DENSE]);
// The express scan samples twice as often as the standard one (250 µs a sample against 500 on the A1). A floor plan
// keeps a surface seen in 30% of turns (js/plan.js); with twice the samples a degree, a surface that returns only now and
// then (glass) would pass that twice as easily, so each express turn counts as this many passes, its samples dealt out
// in turn, each pass as dense as a standard turn.
export const PASSES = 2;
export const perCapsule = type => (type === DENSE ? 40 : 32);

// GET_LIDAR_CONF (0x84, firmware 1.24 on): ask with a 32-bit key, and for a scan mode's own figures its 16-bit id
// after it. The answer (type 0x20, any length) repeats the key, then the value.
export const CONF = {
  MODE_COUNT: 0x70, // u16: how many scan modes
  US_PER_SAMPLE: 0x71, // u32, mode: microseconds a sample, in 1/256
  MAX_DISTANCE: 0x74, // u32, mode: metres, in 1/256
  ANS_TYPE: 0x75, // u8, mode: the answer type its scan streams (0x81 standard, 0x82 capsule, 0x84 ultra, 0x85 dense)
  TYPICAL: 0x7c, // u16: the id of the mode the lidar suggests
  NAME: 0x7f, // text, mode: its name
};

// The serial link: 115200 baud, 8N1, so 11,520 bytes a second at most.
export const LINK_BYTES = 115200 / 10;

const u32 = v => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];

export function request(cmd, payload = []) {
  const out = [0xa5, cmd, payload.length, ...payload];
  out.push(out.reduce((x, b) => x ^ b, 0));
  return Uint8Array.from(out);
}

// EXPRESS_SCAN for a scan mode (its id from GET_LIDAR_CONF), or 0, the legacy express scan.
export const expressRequest = (mode = 0) => request(0x82, [mode & 0xff, 0, 0, 0, 0]);

export const confRequest = (key, mode) => request(0x84, mode === undefined ? u32(key) : [...u32(key), mode & 0xff, (mode >> 8) & 0xff]);

// The value in a GET_LIDAR_CONF answer, checking it answers the question asked.
export function parseConf(d, key) {
  if (!d || d.length < 4) throw new Error('a short configuration answer');
  if (((d[0] | (d[1] << 8) | (d[2] << 16) | (d[3] << 24)) >>> 0) !== key) throw new Error('a configuration answer to another question');
  return d.slice(4);
}
export const confU16 = p => { if (p.length < 2) throw new Error('a short configuration answer'); return p[0] | (p[1] << 8); };
export const confU32 = p => { if (p.length < 4) throw new Error('a short configuration answer'); return (p[0] | (p[1] << 8) | (p[2] << 16) | (p[3] << 24)) >>> 0; };
export function confText(p) {
  let s = '';
  for (const b of p) { if (!b) break; s += String.fromCharCode(b); }
  return s;
}

// Bytes a second a capsule format needs at a sample time, against the link's 11,520.
export const linkLoad = (type, us) => (CAPSULE_BYTES * 1e6) / (perCapsule(type) * us);

// Which express mode to use, of those GET_LIDAR_CONF listed ({ id, type, us, name, typical }): one whose capsules
// Sweep reads and the link can carry; the lidar's typical mode if it's one of those, otherwise the one with the most
// samples a second. null if there's none.
export function pickMode(modes) {
  const ok = modes.filter(m => READABLE.has(m.type) && m.us > 0 && linkLoad(m.type, m.us) <= LINK_BYTES);
  return ok.find(m => m.typical) || ok.sort((a, b) => a.us - b.us)[0] || null;
}

// dθ in 1/8 degree from its 6 bits, read as Slamtec's SDK does ('sdk': 0 to 63) or as its protocol document says
// ('doc': bit 5 the sign, bits 0-4 the size, so -31 to 31).
export const DTHETA_SIGN = 0x20;
export const dtheta = (dq3, sign = 'sdk') => (sign === 'doc' && dq3 & DTHETA_SIGN ? -(dq3 & 0x1f) : dq3);
// A sample's angle in 1/64 degree, wrapped into [0, 360), from its angle before dθ (1/65536 degree) and its dθ bits.
export function angleOf(base, dq3, sign = 'sdk') {
  let q6 = (base - (dtheta(dq3, sign) << 13)) >> 10;
  if (q6 < 0) q6 += 360 << 6;
  if (q6 >= 360 << 6) q6 -= 360 << 6;
  return q6;
}

const syncs = (b, i) => (b[i] >> 4) === 0xa && (b[i + 1] >> 4) === 0x5;
const sent = (b, i) => (b[i] & 0xf) | ((b[i + 1] & 0xf) << 4);
export function capsuleChecksum(b, i = 0) {
  let x = 0;
  for (let k = i + 2; k < i + CAPSULE_BYTES; k++) x ^= b[k];
  return x;
}

// One capsule from b[i], or null if its sync nibbles or its checksum are wrong: { start, w, q2: [], dq3: [] }, with
// the start angle w in 1/64 degree, distances q2 in 1/4 mm as the standard scan gives them, and dθ in 1/8 degree.
export function decodeCapsule(b, i, type) {
  if (!syncs(b, i) || capsuleChecksum(b, i) !== sent(b, i)) return null;
  const word = b[i + 2] | (b[i + 3] << 8);
  const cap = { start: (word & 0x8000) !== 0, w: word & 0x7fff, q2: [], dq3: [] };
  if (type === DENSE) {
    for (let k = 0; k < 40; k++) {
      cap.q2.push((b[i + 4 + 2 * k] | (b[i + 5 + 2 * k] << 8)) << 2); // SDK: dist_q2 = dist << 2
      cap.dq3.push(0);
    }
  } else {
    for (let c = 0; c < 16; c++) {
      const j = i + 4 + 5 * c;
      const d1 = b[j] | (b[j + 1] << 8), d2 = b[j + 2] | (b[j + 3] << 8), o = b[j + 4];
      cap.q2.push(d1 & 0xfffc, d2 & 0xfffc); // SDK: dist_q2 = distance_angle & 0xFFFC
      cap.dq3.push((o & 0xf) | ((d1 & 0x3) << 4), (o >> 4) | ((d2 & 0x3) << 4));
    }
  }
  return cap;
}

// A capsule's bytes: the start angle (1/64 degree), S, and its samples, { mm, dq3 } for legacy or { mm } for dense.
export function encodeCapsule(type, w, start, samples) {
  const b = new Uint8Array(CAPSULE_BYTES);
  const word = (w & 0x7fff) | (start ? 0x8000 : 0);
  b[2] = word & 0xff;
  b[3] = word >> 8;
  const mm = (s, max) => Math.max(0, Math.min(max, Math.round(s.mm || 0)));
  if (type === DENSE) {
    for (let k = 0; k < 40; k++) { const d = mm(samples[k], 0xffff); b[4 + 2 * k] = d & 0xff; b[5 + 2 * k] = d >> 8; }
  } else {
    for (let c = 0; c < 16; c++) {
      const s1 = samples[2 * c], s2 = samples[2 * c + 1], j = 4 + 5 * c;
      const o1 = (s1.dq3 || 0) & 0x3f, o2 = (s2.dq3 || 0) & 0x3f;
      const d1 = (mm(s1, 0x3fff) << 2) | (o1 >> 4), d2 = (mm(s2, 0x3fff) << 2) | (o2 >> 4);
      b[j] = d1 & 0xff; b[j + 1] = d1 >> 8; b[j + 2] = d2 & 0xff; b[j + 3] = d2 >> 8;
      b[j + 4] = (o1 & 0xf) | ((o2 & 0xf) << 4);
    }
  }
  const x = capsuleChecksum(b);
  b[0] = 0xa0 | (x & 0xf);
  b[1] = 0x50 | (x >> 4);
  return b;
}

// AngleDiff between two capsules' start angles, in 1/256 degree.
export function angleDiff8(w1, w2) {
  const a = w1 << 2, b = w2 << 2;
  return b - a + (a > b ? 360 << 8 : 0);
}

// The samples of capsule `prev`, placed by the start angle of `next`, exactly as the SDK does it
// (_onScanNodeCapsuleData, _onScanNodeDenseCapsuleData): angles in 1/64 degree (q6) and distances in 1/4 mm (q2),
// each with `base`, its angle before dθ in 1/65536 degree (it can pass 360), which says where a turn starts.
// `sign` says how to read dθ's top bit (dtheta above): as the SDK does unless Sweep has found otherwise.
export function placeSamples(prev, next, type, sign = 'sdk') {
  const diff8 = angleDiff8(prev.w, next.w);
  const n = perCapsule(type);
  const inc = type === DENSE ? Math.trunc((diff8 << 8) / 40) : diff8 << 3; // q16 a sample
  let raw = (prev.w << 2) << 8; // q16
  const out = [];
  for (let k = 0; k < n; k++) {
    out.push({ q6: angleOf(raw, prev.dq3[k], sign), q2: prev.q2[k], base: raw, dq3: prev.dq3[k] });
    raw += inc;
  }
  return out;
}

// Which reading of dθ's top bit is right, from samples that had it set ({ q2, sdk, doc }: the distance, and the angle
// each reading gives) and a standard scan of the same scene taken with the lidar standing still ([q6, q2] pairs: the
// lidar works out those angles itself). For each sample, the standard scan's distance nearest each candidate angle
// (within 0.6 degree); the reading whose distances agree is the right one. The two readings put a sample at least 4
// degrees apart, so on walls seen at a slant, and at corners and door jambs, the wrong one lands on a different
// distance. Needs `min` samples with a reference on both sides, a median disagreement under 3%, and half the other's.
export function chooseSign(reference, probe, { min = 40 } = {}) {
  const ref = (reference || []).filter(r => r[1] > 0).sort((a, b) => a[0] - b[0]);
  const FULL = 360 << 6, TOL = 38; // 0.6 degree in 1/64
  const near = q6 => {
    if (!ref.length) return null;
    let lo = 0, hi = ref.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (ref[m][0] < q6) lo = m + 1; else hi = m; }
    let best = null, bd = TOL + 1;
    for (const j of [lo - 1, lo, 0, ref.length - 1]) {
      if (j < 0 || j >= ref.length) continue;
      let d = Math.abs(ref[j][0] - q6);
      d = Math.min(d, FULL - d);
      if (d < bd) { bd = d; best = ref[j][1]; }
    }
    return bd <= TOL ? best : null;
  };
  const errs = { sdk: [], doc: [] };
  for (const p of probe || []) {
    const a = near(p.sdk), b = near(p.doc);
    if (a === null || b === null) continue;
    const scale = Math.max(p.q2, 1200); // q2 is in 1/4 mm: nothing counts as closer than 30 cm
    errs.sdk.push(Math.abs(a - p.q2) / scale);
    errs.doc.push(Math.abs(b - p.q2) / scale);
  }
  const n = errs.sdk.length;
  if (n < min) return { sign: null, n };
  const med = a => a.sort((x, y) => x - y)[a.length >> 1];
  const sdk = med(errs.sdk), doc = med(errs.doc);
  const sign = sdk < 0.03 && sdk < doc * 0.5 ? 'sdk' : doc < 0.03 && doc < sdk * 0.5 ? 'doc' : null;
  return { sign, n, sdk, doc };
}

// The fastest the A1 turns is 10 a second (datasheet); a capsule whose start angle runs further ahead of the last
// one's than 15 turns a second would take didn't follow on from it.
const MAX_HZ = 15;
const WINDOW = 48; // capsules
const QUIET = 2048; // bytes with no capsule passing its checks
export const PROBE = 400; // samples with dθ's top bit set, kept to check how to read it

// The capsule stream: finds capsules, checks them, places their samples, and keeps count of what failed. scan() takes
// what's buffered and hands back measurements in the standard scan's shape, { start, quality, q6, q2 }, plus passes
// (PASSES); the capsules carry no quality, so (as the SDK does) a sample with a distance gets 47 and one without 0.
export class CapsuleDecoder {
  // opts: sign (how to read dθ's top bit), probe (true: keep the samples with that bit set, for chooseSign)
  constructor(type, usPerSample = 0, { sign = 'sdk', probe = false } = {}) {
    this.type = type;
    this.sign = sign;
    this.probe = probe && type !== DENSE ? [] : null; // dense capsules carry no dθ
    this.n = perCapsule(type);
    this.maxDiff8 = Math.ceil(this.n * (usPerSample || 500) * 1e-6 * 360 * MAX_HZ * 256);
    this.prev = null; // the last capsule, waiting for the next one to place its samples
    this.last = -1; // the base angle of the last sample passed on, within the turn (q16)
    this.good = 0; // capsules that passed their checks
    this.bad = 0; // sync nibbles right, checksum wrong
    this.broken = 0; // passed, but didn't follow on from the one before
    this.skipped = 0; // bytes stepped over to find a capsule
    this.quiet = 0; // bytes stepped over since the last capsule that passed
    this.win = { good: 0, bad: 0, broken: 0 };
  }

  count(k, n = 1) { this[k] += n; this.win[k] += n; }

  // Decodes whole capsules from b[i] up to b[end], adding measurements to out; returns where it stopped. A capsule
  // that fails its checks is stepped over a byte at a time (not 84, as the SDK does), so after a lost byte the next
  // capsule is found where it starts.
  scan(b, i, end, out) {
    while (i + CAPSULE_BYTES <= end) {
      const cap = decodeCapsule(b, i, this.type);
      if (!cap) {
        if (syncs(b, i)) this.count('bad');
        this.skipped++;
        this.quiet++;
        this.prev = null; // whatever came before can't be placed
        i++;
        continue;
      }
      i += CAPSULE_BYTES;
      this.count('good');
      this.quiet = 0;
      if (cap.start) this.prev = null;
      if (this.prev) {
        if (angleDiff8(this.prev.w, cap.w) > this.maxDiff8) this.count('broken');
        else this.emit(placeSamples(this.prev, cap, this.type, this.sign), out);
      }
      this.prev = cap;
    }
    return i;
  }

  emit(samples, out) {
    for (const s of samples) {
      const base = s.base % (360 << 16);
      const start = this.last >= 0 && base < this.last;
      this.last = base;
      const ok = s.q2 > 0 && s.q2 <= 0xffff; // a 16-bit distance in mm (dense) can pass what a q2 holds
      out.push({ start, quality: ok ? 47 : 0, q6: s.q6, q2: ok ? s.q2 : 0, passes: PASSES });
      if (this.probe && ok && s.dq3 & DTHETA_SIGN && this.probe.length < PROBE) {
        this.probe.push({ q2: s.q2, sdk: angleOf(s.base, s.dq3, 'sdk'), doc: angleOf(s.base, s.dq3, 'doc') });
      }
    }
  }

  // Whether the capsules are failing: over a quarter of the last 48 that arrived failed their checks or didn't follow
  // on, or 2,048 bytes have gone by without one that passed. Sweep then goes back to the standard scan.
  failing() {
    if (this.quiet >= QUIET) return true;
    const w = this.win;
    const n = w.good + w.bad;
    if (n < WINDOW) return false;
    this.win = { good: 0, bad: 0, broken: 0 };
    return (w.bad + w.broken) * 4 > n;
  }
}
