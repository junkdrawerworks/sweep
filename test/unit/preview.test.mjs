// The live preview: from the last second of turns, the outline Sweep would draw, turned back to the lidar's frame on
// screen; what the worker is sent and sends back copies cleanly; and the worker answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SimLidar, SAMPLE_ROOMS } from '../../js/sim.js';
import { Parser, CMD, TYPE, LENGTH, command } from '../../js/protocol.js';
import { Revolutions } from '../../js/capture.js';
import { previewLook, previewOf } from '../../js/preview.js';
import { rotate } from '../../js/geom.js';

function turns(spec, n = 6, seed = 4) {
  const sim = new SimLidar(spec, { seed });
  const parser = new Parser();
  sim.connect(b => parser.push(b));
  const revs = [];
  let t = 0;
  const R = new Revolutions(r => revs.push(r));
  parser.onNodes = nodes => R.push(nodes, t);
  parser.expect(TYPE.SCAN, LENGTH.SCAN).catch(() => {});
  sim.receive(command(CMD.SCAN));
  while (revs.length < n + 1) { sim.tick(10); t += 10; }
  return revs.slice(-n);
}

test('six turns of the living room: its outline, the right size, turned as the lidar sees it', () => {
  const spec = { ...SAMPLE_ROOMS[0], person: [] };
  const p = previewOf(previewLook(turns(spec)));
  assert.equal(p.rough, false);
  assert.equal(p.runs.length, 4);
  const xs = p.runs.map(r => r.a[0]), ys = p.runs.map(r => r.a[1]);
  assert.ok(Math.abs(Math.max(...xs) - Math.min(...xs) - 4.57) < 0.03, 'width 4.57 m');
  assert.ok(Math.abs(Math.max(...ys) - Math.min(...ys) - 5.79) < 0.03, 'depth 5.79 m');
  assert.ok(p.seenShare > 0.6 && p.seenShare <= 1);
  // turned back by the plan's rotation, the corners sit where the lidar (turned 14 degrees) sees them: the room's
  // far-right corner (4.57, 5.79) from the lidar at (2.3, 2.75)
  const want = rotate([4.57 - 2.3, 5.79 - 2.75], 14); // the room turned into the lidar's frame
  const corners = p.runs.map(r => rotate(r.a, -p.rotation));
  assert.ok(corners.some(c => Math.hypot(c[0] - want[0], c[1] - want[1]) < 0.05), `no corner near ${want}`);
});

test('the person beside the lidar shows as blocked view, and a guessed stretch is measured', () => {
  const p = previewOf(previewLook(turns(SAMPLE_ROOMS[0])));
  assert.ok(p.blocked >= 20, `blocked ${p.blocked}°`);
  assert.ok(p.guessed > 0.3, `longest guess ${p.guessed} m`);
});

test('what goes to the worker and back copies cleanly (structured clone)', () => {
  const look = previewLook(turns(SAMPLE_ROOMS[1]));
  assert.ok(look.q6 instanceof Uint16Array && look.q2 instanceof Uint16Array && Array.isArray(look.starts));
  const p = previewOf(structuredClone(look));
  assert.deepEqual(structuredClone(p), p);
  assert.ok(p.runs.every(r => r.edges.every(e => ['wall', 'inferred', 'opening'].includes(e.kind))));
});

test('the worker answers with a preview, or with what went wrong', async () => {
  const sent = [];
  globalThis.self = { postMessage: m => sent.push(m) };
  try {
    await import('../../js/preview-worker.js');
    const look = previewLook(turns(SAMPLE_ROOMS[2]));
    self.onmessage({ data: { id: 7, look, opts: { correction: 1, straighten: true } } });
    assert.equal(sent[0].id, 7);
    assert.ok(sent[0].preview.runs.length >= 4);
    self.onmessage({ data: { id: 8, look: null, opts: {} } });
    assert.equal(sent[1].id, 8);
    assert.ok(typeof sent[1].error === 'string');
  } finally { delete globalThis.self; }
});
