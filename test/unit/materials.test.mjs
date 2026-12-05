// Materials from a plan: flooring with waste, baseboard less the openings, wall area at the ceiling height.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { materials, materialsRows, materialsText, CEILING } from '../../js/materials.js';
import { planFromShape } from '../../js/shape.js';
import { SQFT } from '../../js/units.js';

// A 4 m x 5 m room with a 0.9 m doorway in one wall and a 1.2 m window (an opening too) in another.
const plan = planFromShape({ pts: [[0, 0], [1, 0], [1.9, 0], [4, 0], [4, 5], [2.4, 5], [1.2, 5], [0, 5]], kinds: 'wowwwoww', objects: [] });

test('the figures for a plain room', () => {
  assert.ok(Math.abs(plan.area - 20) < 1e-9 && Math.abs(plan.perimeter - 18) < 1e-9);
  const m = materials(plan, { ceiling: 2.4, waste: 0.1 });
  assert.ok(Math.abs(m.floor - 20) < 1e-9);
  assert.ok(Math.abs(m.flooring - 22) < 1e-9, 'flooring with 10% for waste');
  assert.equal(m.openings, 2);
  assert.ok(Math.abs(m.openWidth - 2.1) < 1e-9);
  assert.ok(Math.abs(m.baseboard - 15.9) < 1e-9, 'perimeter less both openings');
  assert.ok(Math.abs(m.walls - 15.9 * 2.4) < 1e-9, 'walls less the openings, full height');
  assert.ok(Math.abs(materials(plan, { waste: 0 }).flooring - 20) < 1e-9);
  assert.equal(materials(plan).ceiling, CEILING.ft, '8 ft unless told');
});

test('as the plan screen shows them, in feet and in metres', () => {
  const m = materials(plan, { ceiling: CEILING.ft, waste: 0.1 });
  const ft = materialsRows(m, 'ft');
  assert.deepEqual(ft.map(r => r[0]), ['Flooring', 'Baseboard', 'Walls']);
  assert.equal(ft[0][1], `${Math.round(22 / SQFT)} sq ft`);
  assert.equal(ft[0][2], `${Math.round(20 / SQFT)} sq ft plus 10% for waste`);
  assert.equal(ft[1][1], '52′ 2″');
  assert.equal(ft[1][2], '2 openings left out');
  assert.equal(ft[2][2], '8′ 0″ high, openings left out');
  const m2 = materialsRows(materials(plan, { ceiling: 2.4, waste: 0 }), 'm');
  assert.deepEqual(m2.map(r => r[1]), ['20.0 m²', '15.90 m', '38.2 m²']);
  assert.equal(m2[0][2], 'no allowance for waste');
  const one = planFromShape({ pts: [[0, 0], [1, 0], [1.9, 0], [4, 0], [4, 5], [0, 5]], kinds: 'wowwww', objects: [] });
  assert.equal(materialsRows(materials(one), 'ft')[1][2], 'the opening left out');
  const none = planFromShape({ pts: [[0, 0], [4, 0], [4, 5], [0, 5]], kinds: 'wwww', objects: [] });
  assert.equal(materialsRows(materials(none), 'ft')[1][2], 'all the way round');
});

test('as text to copy', () => {
  const t = materialsText('Office', materials(plan, { ceiling: 2.4, waste: 0.1 }), 'm').split('\n');
  assert.deepEqual(t, ['Office', 'Flooring: 22.0 m² (20.0 m² plus 10% for waste)', 'Baseboard: 15.90 m (2 openings left out)', 'Walls: 38.2 m² (2.40 m high, openings left out)']);
});
