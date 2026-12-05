// The express scan's byte formats (js/express.js), checked against capsules built by hand from the layouts in Slamtec's
// SDK (sdk/include/sl_lidar_cmd.h: sl_lidar_response_capsule_measurement_nodes_t and the dense one) and angles worked
// out from the protocol document's formula, θk = ωi + AngleDiff(ωi, ωi+1)/32 · k − dθk, with k counting from 0 as the
// SDK's handler_capsules.cpp does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TYPE, LENGTH, Parser, parseDescriptor, descriptor } from '../../js/protocol.js';
import {
  CAPSULE, DENSE, expressRequest, confRequest, parseConf, confU16, confU32, confText, decodeCapsule, encodeCapsule,
  placeSamples, angleDiff8, CapsuleDecoder, pickMode, linkLoad, LINK_BYTES, PASSES,
} from '../../js/express.js';
import { rng } from '../../js/geom.js';

// ---------- capsules by hand ----------

// A legacy capsule, byte by byte as the SDK's packed struct lays it out: two sync/checksum bytes, the start angle
// word with S in bit 15, then 16 cabins of { u16 distance_angle_1, u16 distance_angle_2, u8 offset_angles_q3 }.
// samples: 32 × [distance in mm, dθ in 1/8 degree (6 bits)].
function legacy(startQ6, s, samples) {
  const b = [0, 0, startQ6 & 0xff, ((startQ6 >> 8) & 0x7f) | (s ? 0x80 : 0)];
  for (let c = 0; c < 16; c++) {
    const [m1, o1] = samples[2 * c], [m2, o2] = samples[2 * c + 1];
    const w1 = (m1 << 2) | (o1 >> 4), w2 = (m2 << 2) | (o2 >> 4);
    b.push(w1 & 0xff, w1 >> 8, w2 & 0xff, w2 >> 8, (o1 & 0xf) | ((o2 & 0xf) << 4));
  }
  let x = 0;
  for (let k = 2; k < 84; k++) x ^= b[k];
  b[0] = 0xa0 | (x & 0xf);
  b[1] = 0x50 | (x >> 4);
  return b;
}

// A dense capsule: the same header, then 40 little-endian 16-bit distances in mm.
function dense(startQ6, s, mms) {
  const b = [0, 0, startQ6 & 0xff, ((startQ6 >> 8) & 0x7f) | (s ? 0x80 : 0)];
  for (const m of mms) b.push(m & 0xff, m >> 8);
  let x = 0;
  for (let k = 2; k < 84; k++) x ^= b[k];
  b[0] = 0xa0 | (x & 0xf);
  b[1] = 0x50 | (x >> 4);
  return b;
}

const deg = d => Math.round(d * 64); // degrees to q6, for angles that are whole 64ths
const wrap = q6 => ((q6 % 23040) + 23040) % 23040;

// A run of capsules starting at `from` degrees, `step` degrees apart, with distances and dθ that vary per capsule.
function run(n, from, step, { s0 = true } = {}) {
  const caps = [];
  for (let i = 0; i < n; i++) {
    const samples = Array.from({ length: 32 }, (_, k) => [500 + 37 * i + 11 * k, (3 * i + 5 * k) % 64]);
    caps.push({ w: wrap(deg(from + step * i)), s: s0 && i === 0, samples, bytes: legacy(wrap(deg(from + step * i)), s0 && i === 0, samples) });
  }
  return caps;
}

// What capsule i's samples should decode to, from the protocol's formula in plain arithmetic: the start angle plus
// k/32 of the way to the next capsule's, less dθ, all in 64ths of a degree (exact for the angles used here).
function expected(caps, i) {
  const diff = wrap(caps[i + 1].w - caps[i].w);
  return caps[i].samples.map(([mm, o], k) => ({ q6: wrap(caps[i].w + (k * diff) / 32 - 8 * o), q2: 4 * mm }));
}

function feed(bytes, type = CAPSULE, us = 250, seed = 1) {
  const p = new Parser();
  const got = [];
  p.onNodes = ns => got.push(...ns);
  const started = p.expectExpress(type, us);
  const all = [...descriptor(type, LENGTH.CAPSULE, true), ...bytes];
  const R = rng(seed);
  for (let i = 0; i < all.length;) { const n = 1 + Math.floor(R() * 90); p.push(Uint8Array.from(all.slice(i, i + n))); i += n; }
  return { p, got, started };
}

const strip = ns => ns.map(n => ({ q6: n.q6, q2: n.q2 }));

// ---------- requests and answers ----------

test('EXPRESS_SCAN and GET_LIDAR_CONF requests: size, payload, and a checksum that XORs everything before it', () => {
  // The protocol document's example of the legacy express scan request.
  assert.deepEqual([...expressRequest(0)], [0xa5, 0x82, 0x05, 0x00, 0x00, 0x00, 0x00, 0x00, 0x22]);
  // Scan mode 1: A5 ^ 82 ^ 05 ^ 01 = 0x23.
  assert.deepEqual([...expressRequest(1)], [0xa5, 0x82, 0x05, 0x01, 0x00, 0x00, 0x00, 0x00, 0x23]);
  // The mode count, key 0x70: A5 ^ 84 ^ 04 ^ 70 = 0x55.
  assert.deepEqual([...confRequest(0x70)], [0xa5, 0x84, 0x04, 0x70, 0x00, 0x00, 0x00, 0x55]);
  // Mode 1's answer type, key 0x75 then the 16-bit id: A5 ^ 84 ^ 06 ^ 75 ^ 01 = 0x53.
  assert.deepEqual([...confRequest(0x75, 1)], [0xa5, 0x84, 0x06, 0x75, 0x00, 0x00, 0x00, 0x01, 0x00, 0x53]);
  // The answers' descriptors, from the protocol document: 84 bytes, repeated, type 0x82 (legacy) or 0x85 (dense).
  assert.deepEqual(parseDescriptor([0xa5, 0x5a, 0x54, 0x00, 0x00, 0x40, 0x82]), { length: 84, multiple: true, type: 0x82 });
  assert.deepEqual(parseDescriptor([0xa5, 0x5a, 0x54, 0x00, 0x00, 0x40, 0x85]), { length: 84, multiple: true, type: 0x85 });
});

test('GET_LIDAR_CONF answers: the key comes back first, then the value', () => {
  const ans = (key, ...v) => Uint8Array.from([key & 0xff, key >> 8, 0, 0, ...v]);
  assert.equal(confU16(parseConf(ans(0x70, 5, 0), 0x70)), 5);
  assert.equal(confU32(parseConf(ans(0x71, 0x00, 0xfa, 0x00, 0x00), 0x71)) / 256, 250); // 250 µs in 1/256
  assert.equal(confText(parseConf(ans(0x7f, ...new TextEncoder().encode('Express'), 0, 0x41), 0x7f)), 'Express');
  assert.throws(() => parseConf(ans(0x71, 1, 2, 3, 4), 0x75), /another question/);
  assert.throws(() => parseConf(Uint8Array.from([0x70, 0]), 0x70), /short/);
});

// ---------- one capsule ----------

test('a legacy capsule decodes field by field: start angle, S, distances and the 6-bit dθ', () => {
  const samples = Array.from({ length: 32 }, () => [0, 0]);
  samples[0] = [1000, 3]; // 1000 mm, dθ 3/8 degree
  samples[1] = [1001, 40]; // 1001 mm, dθ 5 degrees: bits 5-4 (0b10) ride in the distance word, bits 3-0 in the byte
  const b = legacy(5760, true, samples); // 90 degrees, S set
  // By hand: 5760 = 0x1680, with S 0x9680, little-endian 80 96. 1000 mm = 4000 = 0x0FA0; 1001 mm = 4004 = 0x0FA4,
  // with dθ bits 5-4 (2) in bits 0-1: 0x0FA6. The offsets byte: 3 | 8 << 4 = 0x83.
  assert.deepEqual(b.slice(2, 9), [0x80, 0x96, 0xa0, 0x0f, 0xa6, 0x0f, 0x83]);
  const cap = decodeCapsule(b, 0, CAPSULE);
  assert.equal(cap.start, true);
  assert.equal(cap.w, 5760);
  assert.deepEqual(cap.q2.slice(0, 3), [4000, 4004, 0]);
  assert.deepEqual(cap.dq3.slice(0, 3), [3, 40, 0]);
  // Sweep's own encoder (the simulator's) writes the same bytes.
  assert.deepEqual([...encodeCapsule(CAPSULE, 5760, true, samples.map(([mm, dq3]) => ({ mm, dq3 })))], b);
});

test('a capsule with a wrong checksum or sync nibble decodes to nothing', () => {
  const caps = run(1, 10, 16);
  const b = caps[0].bytes;
  assert.ok(decodeCapsule(b, 0, CAPSULE));
  for (const [at, flip] of [[30, 0x04], [83, 0x80], [2, 0x01], [0, 0x01], [1, 0x08], [0, 0x10], [1, 0x40]]) {
    const bad = [...b];
    bad[at] ^= flip;
    assert.equal(decodeCapsule(bad, 0, CAPSULE), null, `byte ${at} ^ 0x${flip.toString(16)}`);
  }
});

// ---------- angles between capsules ----------

test(`samples are spread from one capsule's start angle to the next, less dθ, exactly as the protocol formula gives`, () => {
  // 10 degrees to 26: 0.5 degree a sample. dθ runs over all 64 values (5 k mod 64), so bit 5 is exercised too.
  const caps = run(2, 10, 16);
  const a = decodeCapsule(caps[0].bytes, 0, CAPSULE), b = decodeCapsule(caps[1].bytes, 0, CAPSULE);
  assert.equal(angleDiff8(a.w, b.w), 16 * 256);
  const got = placeSamples(a, b, CAPSULE);
  assert.deepEqual(got.map(s => ({ q6: s.q6, q2: s.q2 })), expected(caps, 0));
  // Sample 0 sits on the start angle (less its dθ): k counts from 0, as in the SDK.
  assert.equal(got[0].q6, deg(10) - 8 * caps[0].samples[0][1]);
});

test(`an angle step that isn't a whole number of 64ths a sample is rounded down, as the SDK's integer arithmetic does`, () => {
  const s32 = Array.from({ length: 32 }, (_, k) => [1500, k % 7]);
  const a = decodeCapsule(legacy(6400, false, s32), 0, CAPSULE); // 100 degrees
  const b = decodeCapsule(legacy(6400 + 961, false, s32), 0, CAPSULE); // 15 + 1/64 degrees on
  const got = placeSamples(a, b, CAPSULE).map(s => s.q6);
  for (let k = 0; k < 32; k++) {
    // handler_capsules.cpp in plain numbers: angle_q6 = (start_q16 + k · diff_q16/32 − dθ · 2^13) >> 10
    const sdk = Math.floor((6400 * 1024 + k * 961 * 32 - (k % 7) * 8192) / 1024);
    assert.equal(got[k], sdk, `sample ${k}`);
    // and within a 64th of a degree of the formula in real numbers
    const real = 100 + (k * (15 + 1 / 64)) / 32 - (k % 7) / 8;
    assert.ok(Math.abs(got[k] / 64 - real) < 1 / 64, `sample ${k}: ${got[k] / 64} against ${real}`);
  }
});

test('across 360 degrees: AngleDiff adds the turn, angles wrap, and a turn starts at the sample that passes 0', () => {
  const caps = run(3, 350, 16, { s0: false }); // 350, 6, 22 degrees
  const { got, p } = feed([...caps[0].bytes, ...caps[1].bytes, ...caps[2].bytes]);
  assert.equal(got.length, 64, 'two capsules placed; the third waits for a fourth');
  assert.deepEqual(strip(got), [...expected(caps, 0), ...expected(caps, 1)]);
  // 350 + 0.5 k passes 360 at k = 20: that sample, and only that one, starts a turn.
  assert.deepEqual(got.map((n, i) => (n.start ? i : -1)).filter(i => i >= 0), [20]);
  assert.ok(got.every(n => n.q6 >= 0 && n.q6 < 23040));
  assert.equal(p.cap.good, 3);
  // dθ that takes a sample back past 0 wraps it to just under 360.
  const s32 = Array.from({ length: 32 }, () => [800, 0]);
  s32[0] = [800, 8]; // 1 degree back from 0
  const a = decodeCapsule(legacy(0, false, s32), 0, CAPSULE), b = decodeCapsule(legacy(deg(16), false, s32), 0, CAPSULE);
  assert.equal(placeSamples(a, b, CAPSULE)[0].q6, deg(359));
});

test('dense capsules: 40 distances spread evenly to the next start angle, no dθ', () => {
  const mms = k => Array.from({ length: 40 }, (_, j) => 300 + 50 * k + j);
  const a = decodeCapsule(dense(6400, false, mms(0)), 0, DENSE), b = decodeCapsule(dense(deg(120), false, mms(1)), 0, DENSE);
  // 100 to 120 degrees over 40 samples: 0.5 degree each, distances in mm become q2.
  assert.deepEqual(placeSamples(a, b, DENSE).map(s => ({ q6: s.q6, q2: s.q2 })), mms(0).map((mm, k) => ({ q6: 6400 + 32 * k, q2: 4 * mm })));
  // An uneven step: SDK angleInc_q16 = (diff_q8 << 8) / 40, truncated; angle_q6 = raw >> 10.
  const c = decodeCapsule(dense(deg(117), false, mms(1)), 0, DENSE);
  const inc = Math.trunc((17 * 256 * 256) / 40);
  assert.deepEqual(placeSamples(a, c, DENSE).map(s => s.q6), Array.from({ length: 40 }, (_, k) => Math.floor((6400 * 1024 + k * inc) / 1024)));
  // Through the parser, with quality 47 where there's a distance.
  const { got } = feed([...dense(6400, true, mms(0)), ...dense(deg(120), false, mms(1)), ...dense(deg(140), false, mms(2))], DENSE);
  assert.equal(got.length, 80);
  assert.ok(got.every(n => n.quality === 47 && n.passes === PASSES));
});

// ---------- the stream ----------

test('the parser streams capsules in any chunking, and a sample with no distance has quality 0', async () => {
  const caps = run(10, 200, 15.5);
  caps[3].samples[7][0] = 0;
  caps[3].bytes = legacy(caps[3].w, false, caps[3].samples);
  const { got, p, started } = feed(caps.flatMap(c => c.bytes), CAPSULE, 250, 7);
  assert.equal(await started, CAPSULE);
  assert.deepEqual(strip(got), caps.slice(0, 9).flatMap((_, i) => expected(caps, i)));
  assert.equal(got[3 * 32 + 7].quality, 0);
  assert.equal(got.filter(n => n.quality === 0).length, 1);
  assert.equal(p.dropped, 0);
  assert.equal(p.cap.bad + p.cap.broken + p.cap.skipped, 0);
});

test('a lost byte mid-stream: the capsule it hit and the one before are dropped, and the next capsule is found where it starts', () => {
  const caps = run(12, 100, 16);
  const bytes = caps.flatMap(c => c.bytes);
  bytes.splice(5 * 84 + 40, 1); // a byte of capsule 5's cabins goes missing
  const { got, p } = feed(bytes);
  // 0-3 are placed by the capsule after each; 4 has no good successor, 5 is broken, 6-10 are placed, 11 waits.
  const want = [0, 1, 2, 3, 6, 7, 8, 9, 10].flatMap(i => expected(caps, i));
  assert.deepEqual(strip(got), want);
  assert.equal(p.cap.good, 11);
  assert.equal(p.cap.skipped, 83, 'stepped a byte at a time to capsule 6, which now starts 83 bytes on');
  assert.ok(p.cap.bad >= 1);
});

test('a wrong checksum: the capsule is dropped with the one before it, and nothing made up gets through', () => {
  const caps = run(12, 300, 16);
  const bytes = caps.flatMap(c => c.bytes);
  bytes[5 * 84 + 30] ^= 0x10; // a distance bit in capsule 5
  bytes[8 * 84 + 0] ^= 0x01; // the checksum's low nibble in capsule 8
  const { got, p } = feed(bytes);
  assert.deepEqual(strip(got), [0, 1, 2, 3, 6, 9, 10].flatMap(i => expected(caps, i)));
  assert.ok(p.cap.bad >= 2);
  assert.equal(p.cap.good, 10);
});

test('S mid-stream (the encoder starting again) drops the capsule before it; a start angle that jumps is not followed', () => {
  const caps = run(10, 20, 16);
  caps[4].bytes = legacy(caps[4].w, true, caps[4].samples); // S on capsule 4
  caps[7].w = wrap(caps[7].w + deg(180));
  caps[7].bytes = legacy(caps[7].w, false, caps[7].samples); // passes its checks but lands half a turn away
  const { got, p } = feed(caps.flatMap(c => c.bytes));
  // 3 is dropped (S on 4); 6 can't follow on to 7, nor 7 to 8.
  assert.deepEqual(strip(got), [0, 1, 2, 4, 5, 8].flatMap(i => expected(caps, i)));
  assert.equal(p.cap.broken, 2);
});

test('an express request answered with a standard scan resolves as one, and the parser reads standard measurements', async () => {
  const p = new Parser();
  const started = p.expectExpress(CAPSULE, 250);
  p.push(descriptor(TYPE.SCAN, LENGTH.SCAN, true));
  assert.equal(await started, TYPE.SCAN);
  assert.equal(p.mode, 'scan');
});

test('failing(): garbage, or over a quarter of capsules failing their checks, says go back to the standard scan', () => {
  const R = rng(3);
  const d = new CapsuleDecoder(CAPSULE, 250);
  const junk = Uint8Array.from({ length: 2200 }, () => Math.floor(R() * 256));
  d.scan(junk, 0, junk.length, []);
  assert.equal(d.failing(), true, 'over 2 kB with no capsule passing');

  const good = new CapsuleDecoder(CAPSULE, 250);
  const caps = run(60, 0, 16).flatMap(c => c.bytes);
  good.scan(Uint8Array.from(caps), 0, caps.length, []);
  assert.equal(good.failing(), false);

  const some = new CapsuleDecoder(CAPSULE, 250);
  const bytes = run(80, 0, 16).flatMap(c => c.bytes);
  for (let i = 0; i < 80; i += 3) bytes[i * 84 + 20] ^= 0x01; // every third capsule broken
  some.scan(Uint8Array.from(bytes), 0, bytes.length, []);
  assert.equal(some.failing(), true);
});

// ---------- choosing a mode ----------

test('which express mode: one Sweep reads that the link can carry, the typical one if it is', () => {
  assert.equal(linkLoad(CAPSULE, 250), 10500); // 84 bytes per 32 samples at 4,000 a second
  assert.equal(linkLoad(DENSE, 125), 16800); // more than 115200 baud carries
  assert.ok(linkLoad(CAPSULE, 250) <= LINK_BYTES && linkLoad(DENSE, 125) > LINK_BYTES);
  const a1 = [{ id: 0, type: 0x81, us: 500 }, { id: 1, type: CAPSULE, us: 250 }, { id: 2, type: 0x84, us: 125, typical: true }];
  assert.equal(pickMode(a1).id, 1);
  assert.equal(pickMode([{ id: 0, type: 0x81, us: 500 }, { id: 3, type: DENSE, us: 125, typical: true }, { id: 4, type: CAPSULE, us: 254 }]).id, 4);
  assert.equal(pickMode([{ id: 1, type: CAPSULE, us: 300 }, { id: 2, type: DENSE, us: 250 }, { id: 5, type: CAPSULE, us: 400, typical: true }]).id, 5);
  assert.equal(pickMode([{ id: 1, type: CAPSULE, us: 300 }, { id: 2, type: DENSE, us: 250 }]).id, 2);
  assert.equal(pickMode([{ id: 0, type: 0x81, us: 500 }, { id: 2, type: 0x84, us: 125 }]), null);
});
