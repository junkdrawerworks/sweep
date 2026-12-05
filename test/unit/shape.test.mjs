// Plan links and rooms kept as a drawing: a plan's drawing comes back as the same plan (walls, openings, area, to the
// millimetre), links are small, and a damaged or hostile link is refused rather than drawn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePlan } from '../../js/plan.js';
import { SAMPLE_ROOMS } from '../../js/sim.js';
import { shapeOf, planFromShape, checkShape, encodeLink, decodeLink, LIMITS } from '../../js/shape.js';
import { planSvg } from '../../js/render.js';
import { captureLooks } from './helpers.mjs';

const plans = [];
for (const spec of SAMPLE_ROOMS) plans.push({ spec, plan: makePlan(await captureLooks(spec, { looks: 2, seconds: 2.5, seed: 3 })) });

test('a plan rebuilt from its drawing has the same walls, openings, size and area', () => {
  for (const { spec, plan } of plans) {
    const back = planFromShape(shapeOf(plan));
    assert.equal(back.runs.length, plan.runs.length, `${spec.name}: walls`);
    back.runs.forEach((r, i) => assert.ok(Math.abs(r.len - plan.runs[i].len) < 0.002, `${spec.name} wall ${i + 1}: ${r.len} vs ${plan.runs[i].len}`));
    assert.equal(back.openings.length, plan.openings.length, `${spec.name}: openings`);
    back.openings.forEach((o, i) => assert.ok(Math.abs(o.width - plan.openings[i].width) < 0.002, `${spec.name} opening ${i + 1}`));
    assert.ok(Math.abs(back.area - plan.area) < 0.01, `${spec.name}: area ${back.area} vs ${plan.area}`);
    assert.ok(Math.abs(back.box.w - plan.box.w) < 0.002 && Math.abs(back.box.h - plan.box.h) < 0.002, `${spec.name}: size`);
    assert.ok(Math.abs(back.seenShare - plan.seenShare) < 0.005, `${spec.name}: share seen`);
    assert.equal(back.objects.length, plan.objects.length, `${spec.name}: furniture`);
    assert.ok(planSvg(back, { width: 400, height: 400, units: 'ft' }).includes('data-run'), 'it draws, with its dimensions');
  }
});

test('a drawing given clockwise is turned anticlockwise, with each edge keeping its kind', () => {
  const ccw = { pts: [[0, 0], [4, 0], [4, 3], [0, 3]], kinds: 'wowi', objects: [] };
  const cw = { pts: [[0, 0], [0, 3], [4, 3], [4, 0]], kinds: 'iwow', objects: [] };
  const a = planFromShape(ccw), b = planFromShape(cw);
  assert.ok(Math.abs(a.area - 12) < 1e-9 && Math.abs(b.area - 12) < 1e-9);
  const kinds = p => p.edges.map(e => `${e.kind[0]}${Math.round(e.len)}`).sort().join(' ');
  assert.equal(kinds(b), kinds(a));
  assert.equal(b.openings.length, 1);
  assert.ok(Math.abs(b.openings[0].width - 3) < 1e-9);
});

test('links are small: a few hundred characters for a whole house', async () => {
  const rooms = plans.map(({ spec, plan }) => ({ name: spec.name, shape: shapeOf(plan) }));
  for (const r of rooms) {
    const one = await encodeLink([r], 'ft');
    assert.ok(one.length < 260, `${r.name}: ${one.length} characters`);
    assert.match(one, /^[A-Za-z0-9_-]+$/, 'base64url: safe in an address');
  }
  const all = await encodeLink(rooms, 'm');
  assert.ok(all.length < 600, `three rooms: ${all.length} characters`);
  const doc = await decodeLink(all);
  assert.equal(doc.units, 'm');
  assert.deepEqual(doc.rooms.map(r => r.name), ['Living room', 'Kitchen', 'Bedroom']);
  doc.rooms.forEach((r, i) => {
    assert.equal(r.shape.kinds, rooms[i].shape.kinds);
    r.shape.pts.forEach((p, k) => assert.ok(Math.abs(p[0] - rooms[i].shape.pts[k][0]) < 0.0006 && Math.abs(p[1] - rooms[i].shape.pts[k][1]) < 0.0006));
    assert.equal(r.shape.objects.length, rooms[i].shape.objects.length);
  });
});

test('a name is tidied and kept short; the units default to feet', async () => {
  const shape = { pts: [[0, 0], [3, 0], [3, 3], [0, 3]], kinds: 'wwww', objects: [] };
  const doc = await decodeLink(await encodeLink([{ name: 'Kid’s room\u0007 #2  ' + 'x'.repeat(60), shape }], 'yards'));
  assert.equal(doc.units, 'ft');
  assert.ok(doc.rooms[0].name.startsWith('Kid’s room #2'));
  assert.ok(doc.rooms[0].name.length <= LIMITS.name);
  // review: a right-to-left override in a name turned round the size written after it on the From a plan link screen
  const bidi = await decodeLink(await encodeLink([{ name: '\u202eDen\u202c \u2067x\u2069\u200f', shape }], 'ft'));
  assert.equal(bidi.rooms[0].name, 'Den x');
});

test('a link cut short, changed or made up is refused', async () => {
  const good = await encodeLink([{ name: 'Kitchen', shape: shapeOf(plans[1].plan) }], 'ft');
  const refuses = async (text, what) => assert.rejects(decodeLink(text), /damaged/, what);
  await refuses(good.slice(0, Math.floor(good.length / 2)), 'cut in half, as a messenger might');
  await refuses(good.slice(0, -3), 'a few characters short');
  await refuses(good.replace(/[A-Za-z]/, c => (c === 'A' ? 'B' : 'A')), 'one character changed');
  await refuses('not a link!', 'not base64url');
  await refuses('', 'empty');
  // made-up contents, properly packed
  const pack = async doc => {
    const s = new Blob([JSON.stringify(doc)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    const b = new Uint8Array(await new Response(s).arrayBuffer());
    return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  await refuses(await pack({ v: 2, u: 'ft', r: [] }), 'another version');
  await refuses(await pack({ v: 1, u: 'ft', r: [{ n: 'x', p: [0, 0, 1000, 0], k: 'ww', o: [] }] }), 'two points');
  await refuses(await pack({ v: 1, u: 'ft', r: [{ n: 'x', p: [0, 0, 3000, 0, 0, 3000], k: 'wx w', o: [] }] }), 'kinds that aren’t edges');
  await refuses(await pack({ v: 1, u: 'ft', r: [{ n: 'x', p: [0, 0, 3000, 0, 0, 3000], k: 'ww', o: [] }] }), 'kinds not one per point');
  await refuses(await pack({ v: 1, u: 'ft', r: [{ n: 'x', p: [0, 0, 1e9, 0, 0, 3000], k: 'www', o: [] }] }), 'a kilometre-wide room');
  await refuses(await pack({ v: 1, u: 'ft', r: [{ n: 'x', p: [0, 0, 1.5, 0, 0, 3000], k: 'www', o: [] }] }), 'fractions of a millimetre');
  await refuses(await pack({ v: 1, u: 'ft', r: Array.from({ length: LIMITS.rooms + 1 }, () => ({ n: 'x', p: [0, 0, 3000, 0, 0, 3000], k: 'www', o: [] })) }), 'too many rooms');
  // and a link that would unpack to more than a megabyte stops unpacking there
  await refuses(await pack({ v: 1, u: 'ft', r: [{ n: 'x'.repeat(2_000_000), p: [0, 0, 3000, 0, 0, 3000], k: 'www', o: [] }] }), 'a zip bomb');
});

test('a kept drawing is checked before it’s drawn', () => {
  const ok = { pts: [[0, 0], [3, 0], [3, 3], [0, 3]], kinds: 'wwoi', objects: [[[0, 0], [1, 0], [1, 1]]] };
  assert.deepEqual(checkShape(ok), ok);
  for (const bad of [
    null, {}, { ...ok, kinds: 'www' }, { ...ok, pts: [[0, 0], [3, 0], [3, NaN], [0, 3]] }, { ...ok, pts: [[0, 0], [1e6, 0], [3, 3], [0, 3]] },
    { ...ok, objects: [[[0, 0]]] }, { ...ok, objects: 'x' }, { pts: [[0, 0], [1, 0], [2, 0]], kinds: 'www', objects: [] },
  ]) assert.throws(() => checkShape(bad), /damaged/, JSON.stringify(bad));
});
