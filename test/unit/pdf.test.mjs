// The PDF writer: a file any reader opens (header, objects, a cross-reference table whose offsets are right, the
// trailer), text in Helvetica's own encoding, and widths from its metrics.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pdfFile, pdfBytes, winAnsi, textWidth, contentOf } from '../../js/pdf.js';

const page = items => ({ width: 612, height: 792, items });

// Every object the cross-reference table points at starts where it says; startxref points at the table.
function checkStructure(text) {
  assert.ok(text.startsWith('%PDF-1.4\n'), 'header');
  assert.ok(text.endsWith('%%EOF\n'), 'ends with %%EOF');
  const start = +text.match(/startxref\n(\d+)\n%%EOF\n$/)[1];
  assert.equal(text.slice(start, start + 5), 'xref\n', 'startxref points at the table');
  const [, first, count] = text.slice(start).match(/^xref\n(\d+) (\d+)\n/);
  assert.equal(+first, 0);
  const rows = text.slice(start).split('\n').slice(2, 2 + +count);
  assert.equal(rows[0], '0000000000 65535 f ');
  rows.slice(1).forEach((row, i) => {
    const at = +row.slice(0, 10);
    assert.equal(text.slice(at, at + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`, `object ${i + 1} is at ${at}`);
  });
  const size = +text.match(/\/Size (\d+)/)[1];
  assert.equal(size, +count, 'the trailer counts every object');
  // each stream's /Length is its real length
  for (const m of text.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) {
    const from = m.index + m[0].length;
    assert.equal(text.slice(from + +m[1], from + +m[1] + 10), '\nendstream', 'stream length');
  }
  assert.ok(/^[\x0a\x20-\x7e]*$/.test(text), 'the file is plain ASCII, so offsets are byte offsets');
}

test('a page of lines, shapes and text makes a well-formed PDF', () => {
  const text = pdfFile([page([
    { t: 'rect', x: 0, y: 0, w: 612, h: 792, fill: '#ffffff' },
    { t: 'line', a: [36, 36], b: [576, 36], stroke: '#1e2638', width: 0.8, dash: [3, 2] },
    { t: 'poly', pts: [[100, 100], [200, 100], [200, 180], [100, 180]], fill: '#eef2f0', stroke: '#1e2638', width: 2 },
    { t: 'poly', pts: [[10, 10], [20, 20]], close: false, stroke: '#c8261b' },
    { t: 'text', x: 36, y: 60, s: 'Kitchen (sample)', size: 18, bold: true, fill: '#1e2638' },
    { t: 'text', x: 300, y: 400, s: '12′ 4″', size: 7, fill: '#1e2638', anchor: 'middle', angle: 90 },
  ])], { title: 'Floor plan', date: new Date(Date.UTC(2026, 11, 5, 10, 0, 0)) });
  checkStructure(text);
  assert.match(text, /\/MediaBox \[0 0 612 792\]/);
  assert.match(text, /\/BaseFont \/Helvetica \/Encoding \/WinAnsiEncoding/);
  assert.match(text, /\/BaseFont \/Helvetica-Bold/);
  assert.match(text, /\(Kitchen \\\(sample\\\)\) Tj/, 'parentheses are escaped');
  assert.match(text, /\(12' 4"\) Tj/, 'primes become the plain marks the font has');
  assert.match(text, /\/Title \(Floor plan\)/);
  assert.match(text, /\/CreationDate \(D:20261205100000Z\)/);
  assert.match(text, /\[3 2\] 0 d/, 'dashes');
  assert.ok(/\/Type \/Pages \/Kids \[\d+ 0 R\] \/Count 1/.test(text), 'one page');
});

test('several pages, and the bytes match the text', () => {
  const text = pdfFile([page([]), page([{ t: 'text', x: 1, y: 1, s: 'two' }])]);
  checkStructure(text);
  assert.match(text, /\/Count 2/);
  const bytes = pdfBytes([page([])]);
  assert.ok(bytes instanceof Uint8Array && String.fromCharCode(...bytes.slice(0, 8)) === '%PDF-1.4');
});

test('text goes into Helvetica’s encoding; what it can’t show becomes ?', () => {
  assert.deepEqual(winAnsi('A×²'), [0x41, 0xd7, 0xb2]);
  assert.deepEqual(winAnsi('’–—…'), [0x92, 0x96, 0x97, 0x85]);
  assert.deepEqual(winAnsi('12′ 4″'), [0x31, 0x32, 0x27, 0x20, 0x34, 0x22]);
  assert.deepEqual(winAnsi('é'), [0xe9]);
  assert.deepEqual(winAnsi('🏠'), [0x3f], 'an emoji in a room name');
  assert.deepEqual(winAnsi('a\tb'), [0x61, 0x20, 0x62]);
  // and in a page: anything past 0x7E as an octal escape
  assert.match(contentOf([{ t: 'text', x: 0, y: 0, s: '26.5 m²' }], 100), /\(26\.5 m\\262\) Tj/);
  assert.match(contentOf([{ t: 'text', x: 0, y: 0, s: 'a\\b' }], 100), /\(a\\\\b\) Tj/, 'a backslash is escaped');
});

test('widths come from Helvetica’s metrics', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
  near(textWidth('i', 10), 2.22);
  near(textWidth('W', 10), 9.44);
  near(textWidth('W', 10, true), 9.44);
  near(textWidth('i', 10, true), 2.78);
  assert.ok(Math.abs(textWidth('Kitchen', 12) - 12 * (667 + 222 + 278 + 500 + 556 + 556 + 556) / 1000) < 1e-9);
});

test('a centred, turned label is placed by its width', () => {
  const ops = contentOf([{ t: 'text', x: 100, y: 100, s: 'ii', size: 10, anchor: 'middle', angle: 0 }], 200);
  // 'ii' is 4.44 pt wide at 10 pt, so it starts 2.22 pt left of x; y counts up from the bottom (200 - 100)
  assert.match(ops, /1 0 0 1 97\.78 100 Tm/);
  const up = contentOf([{ t: 'text', x: 100, y: 100, s: 'ii', size: 10, anchor: 'end', angle: 90 }], 200);
  // turned a quarter clockwise on the page (as SVG turns), it runs down the page: the end anchor moves it up
  assert.match(up, /0 -1 1 0 100 104\.44 Tm/);
});
