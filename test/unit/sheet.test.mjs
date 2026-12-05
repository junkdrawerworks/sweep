// The one-page sheet: every room at one usual scale, nothing off the page or on top of anything else, a table row per
// room and the total, and the same page as SVG and as a PDF.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePlan } from '../../js/plan.js';
import { SAMPLE_ROOMS } from '../../js/sim.js';
import { layoutSheet, sheetSvg, sheetPdf, niceScale, PAPER } from '../../js/sheet.js';
import { textWidth } from '../../js/pdf.js';
import { INCH } from '../../js/units.js';
import { captureLooks } from './helpers.mjs';

const rooms = [];
for (const spec of SAMPLE_ROOMS) rooms.push({ name: spec.name, plan: makePlan(await captureLooks(spec, { looks: 2, seconds: 2.5, seed: 3 })), ceiling: 2.4384 });
const PT = 72 / INCH; // points per metre at full size

// Each room's filled outline on the page (the polygons filled with the room's colour, in the order drawn).
const outlines = L => L.items.filter(it => it.t === 'poly' && it.fill === '#eef2f0');
const bounds = pts => ({ x0: Math.min(...pts.map(p => p[0])), x1: Math.max(...pts.map(p => p[0])), y0: Math.min(...pts.map(p => p[1])), y1: Math.max(...pts.map(p => p[1])) });

function checkPage(L, n) {
  const { width: W, height: H } = L;
  // nothing off the page: every shape, and every text's extent
  for (const it of L.items) {
    const pts = it.t === 'line' ? [it.a, it.b] : it.t === 'poly' ? it.pts : it.t === 'rect' ? [[it.x, it.y], [it.x + it.w, it.y + it.h]] : null;
    if (pts) for (const p of pts) assert.ok(p[0] >= -0.01 && p[0] <= W + 0.01 && p[1] >= -0.01 && p[1] <= H + 0.01, `${it.t} at ${p} is off the page`);
    if (it.t === 'text' && !it.angle) {
      const w = textWidth(it.s, it.size, it.bold), k = it.anchor === 'middle' ? 0.5 : it.anchor === 'end' ? 1 : 0;
      assert.ok(it.x - w * k >= 30 && it.x + w * (1 - k) <= W - 30, `“${it.s}” runs off the page`);
    }
  }
  // the rooms: one each, none overlapping another
  const o = outlines(L);
  assert.equal(o.length, n, 'a drawing for each room');
  const b = o.map(p => bounds(p.pts));
  for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) {
    const apart = b[i].x1 <= b[j].x0 || b[j].x1 <= b[i].x0 || b[i].y1 <= b[j].y0 || b[j].y1 <= b[i].y0;
    assert.ok(apart, `rooms ${i} and ${j} overlap`);
  }
}

test('three rooms on Letter: one usual scale for all, each drawn to it', () => {
  const L = layoutSheet(rooms, { paper: 'letter', units: 'ft', title: 'Floor plan', date: 'Made with Sweep, 5 Dec 2026' });
  assert.equal(L.width, 612);
  assert.equal(L.height, 792);
  checkPage(L, 3);
  assert.match(L.scale.text, /^\d+\/\d+″ = 1′ \(1:\d+\)$/);
  // every room's drawing is its plan at that one scale
  outlines(L).forEach((p, i) => {
    const b = bounds(p.pts);
    const plan = rooms.find(r => Math.abs((b.x1 - b.x0) - r.plan.box.w * L.scale.s) < 0.05 && Math.abs((b.y1 - b.y0) - r.plan.box.h * L.scale.s) < 0.05);
    assert.ok(plan, `drawing ${i} isn't any room at ${L.scale.text}`);
  });
  // the table: a row per room and the total, the names and the total area
  const texts = L.items.filter(it => it.t === 'text').map(it => it.s);
  for (const r of rooms) assert.equal(texts.filter(s => s === r.name).length, 2, `${r.name}: over its drawing and in the table`);
  assert.ok(texts.includes('Total'));
  assert.ok(texts.some(s => /^\d+ sq ft$/.test(s) && +s.split(' ')[0] === Math.round(rooms.reduce((t, r) => t + r.plan.area, 0) / 0.09290304)), 'the total area');
  assert.ok(texts.some(s => s.startsWith('Areas are each room’s floor inside its walls, not the house’s square footage')), 'says what the total is');
  assert.ok(texts.some(s => s.includes('Scale 1/') && s.endsWith('on Letter')), 'the scale, said');
  assert.ok(!texts.includes('Baseboard'), 'no materials unless asked');
});

test('the largest usual scale that fits, and a smaller one for more rooms', () => {
  const one = layoutSheet([rooms[2]], { paper: 'letter', units: 'ft' });
  const three = layoutSheet(rooms, { paper: 'letter', units: 'ft' });
  const twelve = layoutSheet(Array.from({ length: 12 }, (_, i) => ({ ...rooms[i % 3], name: `Room ${i + 1}` })), { paper: 'letter', units: 'ft' });
  assert.ok(one.scale.s > three.scale.s && three.scale.s > twelve.scale.s, `${one.scale.text}, ${three.scale.text}, ${twelve.scale.text}`);
  checkPage(one, 1);
  checkPage(twelve, 12);
  // and the next scale up wouldn't have fitted: the drawings use the page
  const used = L => { const b = outlines(L).map(p => bounds(p.pts)); return Math.max(...b.map(x => x.y1)) - Math.min(...b.map(x => x.y0)); };
  assert.ok(used(three) > 300, `the three rooms use ${used(three)} pt of the page's height`);
});

test('metric on A4, with materials in the table', () => {
  const L = layoutSheet(rooms, { paper: 'a4', units: 'm', withMaterials: true, waste: 0.1 });
  assert.equal(L.width, PAPER.a4.w);
  checkPage(L, 3);
  assert.match(L.scale.text, /^1:\d+$/);
  const texts = L.items.filter(it => it.t === 'text').map(it => it.s);
  for (const h of ['Flooring +10%', 'Baseboard', 'Walls']) assert.ok(texts.includes(h), h);
  assert.ok(texts.some(s => /^\d+\.\d m²$/.test(s)));
  assert.ok(texts.some(s => s.startsWith('Flooring includes 10% for waste')));
  assert.ok(texts.some(s => s.endsWith('marked in centimetres.')));
});

test('usual scales', () => {
  assert.equal(niceScale(PT / 90, 'ft').text, '1/8″ = 1′ (1:96)');
  assert.equal(niceScale(PT / 96, 'ft').ratio, 96);
  assert.equal(niceScale(PT / 40, 'ft').ratio, 48);
  assert.equal(niceScale(PT / 60, 'm').text, '1:75');
  assert.equal(niceScale(PT / 5000, 'm').ratio, 5000, 'smaller than any usual scale: its own ratio');
});

test('the same page as SVG and as a PDF', () => {
  const L = layoutSheet(rooms, { paper: 'letter', units: 'ft', title: 'Rental: <ground floor>' });
  const svg = sheetSvg(L);
  assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'));
  assert.match(svg, /viewBox="0 0 612 792"/);
  assert.ok(svg.includes('Rental: &lt;ground floor&gt;'), 'the title is escaped');
  assert.equal((svg.match(/<text /g) || []).length, L.items.filter(i => i.t === 'text').length);
  const pdf = new TextDecoder('latin1').decode(sheetPdf(L, 'Rental'));
  assert.ok(pdf.startsWith('%PDF-1.4') && pdf.endsWith('%%EOF\n'));
  assert.match(pdf, /\/Count 1/);
  for (const r of rooms) assert.ok(pdf.includes(`(${r.name}) Tj`), r.name);
  assert.ok(pdf.includes('(Rental: <ground floor>) Tj'));
});
