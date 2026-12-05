// Shared by the unit tests: run a simulated room through the real byte protocol into looks.
import { SimLidar } from '../../js/sim.js';
import { Parser, CMD, TYPE, LENGTH, command } from '../../js/protocol.js';
import { expressRequest } from '../../js/express.js';
import { Revolutions, makeLook } from '../../js/capture.js';
import { polygonArea, bbox, dist } from '../../js/geom.js';

// Captures `looks` looks of `seconds` each, moving the simulated person between them, as the app does.
// `noise` replaces the simulator's range noise (metres at a distance in metres). `express` ('legacy' or 'dense') takes
// the looks with the express scan, the simulator's Express mode (id 1), instead of the standard one.
export async function captureLooks(spec, { seconds = 3, looks = 1, seed = 7, rate = 6.2, chunk = 64, scanHeight, noise, express } = {}) {
  const sim = new SimLidar(spec, { seed, rate, chunk, scanHeight, noise, ...(express ? { express } : {}) });
  const parser = new Parser();
  sim.connect(b => parser.push(b));
  const out = [];
  for (let k = 0; k < looks; k++) {
    let revs = [];
    let t = 0;
    const R = new Revolutions(rev => revs.push(rev));
    parser.onNodes = nodes => R.push(nodes, t);
    const started = express ? parser.expectExpress(express === 'dense' ? TYPE.DENSE : TYPE.CAPSULE, 250) : parser.expect(TYPE.SCAN, LENGTH.SCAN);
    sim.receive(express ? expressRequest(1) : command(CMD.SCAN));
    for (let i = 0; i < 2; i++) { sim.tick(5); t += 5; }
    await started;
    revs = []; // drop anything before the countdown ends, as the app does
    const end = t + seconds * 1000;
    while (t < end) { sim.tick(10); t += 10; }
    out.push(makeLook(revs, { hz: R.hz }));
    sim.receive(command(CMD.STOP));
    sim.tick(10);
    parser.reset();
    sim.hint('captured');
  }
  return out;
}

// The true room: its walls as runs, overall size and area, from the spec.
export function truth(spec) {
  const V = spec.outline;
  const box = bbox(V);
  return {
    w: box.w,
    h: box.h,
    area: Math.abs(polygonArea(V)),
    walls: V.map((a, i) => dist(a, V[(i + 1) % V.length])),
    openings: (spec.openings || []).map(o => o.width),
  };
}

// An L-shaped bedroom made from the sample kitchen, longer in each leg, so one spot in each leg can't see the far end
// of the other: measured as two captures, one from a spot in each leg, and joined on a floor. `spots` are where the
// lidar stood (x, y in the room's frame, heading as in js/sim.js).
export const L_ROOM = {
  id: 'l-bedroom',
  name: 'L bedroom',
  outline: [[0, 0], [6.4, 0], [6.4, 2.7], [2.9, 2.7], [2.9, 6.2], [0, 6.2]],
  openings: [
    { edge: 0, from: 4.6, width: 0.81, kind: 'door', depth: 1.0 },
    { edge: 5, from: 3.6, width: 1.2, kind: 'glass' },
    { edge: 2, from: 1.2, width: 1.5, kind: 'glass' },
  ],
  objects: [{ type: 'box', x: 0, y: 0.4, w: 0.6, d: 1.2, height: 2.0 }],
  person: [],
  spots: [{ x: 5.2, y: 1.35, heading: 12 }, { x: 1.45, y: 5.0, heading: -21 }],
};
// One capture of a spec from a spot.
export const from = (spec, spot) => ({ ...spec, scanner: spot });

// Where a plan made from a capture at `spot` belongs in the room's own frame: its turn (to the nearest quarter) and the
// lidar's spot, as a floor placement.
export function truePlacement(plan, spot) {
  const rot = ((Math.round(-(spot.heading + plan.rotation) / 90) * 90) % 360 + 360) % 360;
  return { rot, x: spot.x, y: spot.y };
}
