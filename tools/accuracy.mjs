// Measures Sweep against its simulated rooms:  node tools/accuracy.mjs [path to the sweep repo] [--express[=dense]] [--out file.json]
// A copy of the build package's tools/accuracy.mjs (which writes the package's tools/accuracy.json), with two
// additions: --express takes every look with the express scan (legacy capsules, or dense ones), and the mean wall and
// opening errors beside the worst, since the worst moves in whole centimetres. It writes a file only when --out says.
// - the three sample rooms, two looks each: the worst error in overall size, in any wall and in any opening;
// - random spots for the lidar (14 per room, with and without the simulated person), counting how many come out
//   within 4 cm and 2% of the true size.
// Then the same again with the range noise at the A1M8 datasheet's figure, 1% of the distance (the simulator's own is
// about 2 mm plus 0.4%), under the key "noise-1pct", so a change that only holds up on a quiet lidar shows.
import { writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = name => { const a = args.find(x => x === `--${name}` || x.startsWith(`--${name}=`)); return a === undefined ? null : (a.split('=')[1] ?? true); };
const repo = resolve(args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--out') || join(here, '..'));
const express = flag('express') === true ? 'legacy' : flag('express');
const outFile = flag('out') === true ? args[args.indexOf('--out') + 1] : flag('out');
const { SAMPLE_ROOMS, buildRoom, SimLidar } = await import(join(repo, 'js/sim.js'));
const { makePlan } = await import(join(repo, 'js/plan.js'));
const { rng } = await import(join(repo, 'js/geom.js'));
const { captureLooks, truth } = await import(join(repo, 'test/unit/helpers.mjs'));

const sorted = a => [...a].sort((x, y) => x - y);
function inside(poly, p) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (((a[1] > p[1]) !== (b[1] > p[1])) && (p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0])) c = !c;
  }
  return c;
}
function clearance(spec, p) {
  const room = buildRoom(spec);
  let m = Infinity;
  for (const s of room.segs) {
    const e = [s.b[0] - s.a[0], s.b[1] - s.a[1]];
    const L2 = e[0] ** 2 + e[1] ** 2;
    const t = Math.max(0, Math.min(1, ((p[0] - s.a[0]) * e[0] + (p[1] - s.a[1]) * e[1]) / L2));
    m = Math.min(m, Math.hypot(p[0] - s.a[0] - e[0] * t, p[1] - s.a[1] - e[1] * t));
  }
  for (const c of room.circles) m = Math.min(m, Math.hypot(p[0] - c.c[0], p[1] - c.c[1]) - c.r);
  return m;
}
// The worst errors over the sample rooms and the share of random spots that come out right, at a range noise
// (metres at a distance; the simulator's own when not given).
async function measure(noise) {
  let box = 0, wall = 0, opening = 0;
  const wallErr = [], openingErr = [];
  for (const spec of SAMPLE_ROOMS) {
    const plan = makePlan(await captureLooks(spec, { looks: 2, seconds: 3, seed: 3, noise, express }));
    const T = truth(spec);
    box = Math.max(box, Math.abs(plan.box.w - T.w), Math.abs(plan.box.h - T.h));
    const runs = sorted(plan.runs.map(r => r.len)), walls = sorted(T.walls);
    runs.forEach((v, i) => { wall = Math.max(wall, Math.abs(v - (walls[i] ?? 0))); wallErr.push(Math.abs(v - (walls[i] ?? 0))); });
    const ops = sorted(plan.openings.map(o => o.width)), want = sorted(T.openings);
    ops.forEach((v, i) => { opening = Math.max(opening, Math.abs(v - (want[i] ?? 0))); openingErr.push(Math.abs(v - (want[i] ?? 0))); });
  }
  const mean = a => (a.length ? Math.round((a.reduce((s, x) => s + x, 0) / a.length) * 1e4) / 10 : 0);

  let total = 0, ok = 0;
  const misses = [];
  for (const person of [true, false]) {
    const R = rng(99);
    for (const base of SAMPLE_ROOMS) {
      const T = truth(base);
      for (let k = 0; k < 14; k++) {
        let pos;
        for (let tries = 0; tries < 200; tries++) {
          const p = [R() * T.w, R() * T.h];
          if (inside(base.outline, p) && clearance(base, p) > 0.7) { pos = p; break; }
        }
        const heading = (R() * 2 - 1) * 60;
        const spec = { ...base, scanner: { x: pos[0], y: pos[1], heading }, person: person ? base.person : [] };
        const looks = await captureLooks(spec, { looks: 1 + (k % 2), seconds: 2 + R() * 2, seed: 1000 + k, rate: 5.5 + R() * 2.5, noise, express });
        const plan = makePlan(looks);
        const pd = sorted([plan.box.w, plan.box.h]), td = sorted([T.w, T.h]);
        const good = Math.max(Math.abs(pd[0] - td[0]), Math.abs(pd[1] - td[1])) < 0.04 && Math.abs(plan.area - T.area) / T.area < 0.02 && !plan.rough;
        total++;
        if (good) ok++; else misses.push(`${base.id} ${person ? 'with' : 'without'} the person, ${1 + (k % 2)} look(s), at (${pos.map(v => v.toFixed(2))})`);
      }
    }
  }
  return {
    // worst errors, rounded up (to the 0.1 mm first, so 5.0000001 mm counts as 5)
    'box-mm': Math.ceil(Math.round(box * 1e4) / 10), 'wall-cm': Math.ceil(Math.round(wall * 1e3) / 10), 'opening-cm': Math.ceil(Math.round(opening * 1e3) / 10),
    'wall-mean-mm': mean(wallErr), 'opening-mean-mm': mean(openingErr),
    'stress-total': total, 'stress-ok': ok, misses,
  };
}

const out = { scan: express ? `express (${express})` : 'standard', ...(await measure()) };
console.log(JSON.stringify({ ...out, misses: out.misses.length }));
// A copy of Sweep whose simulator has no noise setting would quietly measure the default noise twice.
const datasheet = d => 0.01 * d;
if (new SimLidar(SAMPLE_ROOMS[0], { noise: datasheet }).noise === datasheet) {
  out['noise-1pct'] = await measure(datasheet);
  console.log(JSON.stringify({ 'noise-1pct': { ...out['noise-1pct'], misses: out['noise-1pct'].misses.length } }));
} else console.log('noise-1pct: skipped (this copy of Sweep\'s simulator has no noise setting)');
if (typeof outFile === 'string') writeFileSync(outFile, JSON.stringify(out, null, 1));
