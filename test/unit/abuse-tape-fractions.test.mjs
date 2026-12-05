// Abuse: typing a tape reading the way a US tape measure is marked, in fractions of an inch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLength, INCH } from '../../js/units.js';

test('fractions of an inch read as a tape shows them', () => {
  const cases = [[`12' 4 1/2"`, 148.5], [`12' 4-1/2"`, 148.5], ['12 4 1/2', 148.5], [`4 3/8"`, 4.375], [`12′ 4½″`, 148.5], [`9' 11 15/16"`, 119.9375]];
  for (const [text, inches] of cases) {
    const got = parseLength(text, 'ft');
    assert.ok(got !== null && Math.abs(got - inches * INCH) < 1e-9, `${text}: read as ${got === null ? 'nothing ("Type a length like 12\' 4" or 3.76 m.")' : `${(got / INCH).toFixed(3)} in`}, wanted ${inches} in`);
  }
});
