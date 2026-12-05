// Renders the README screenshots (docs/*.png: the live view with Across and the outline preview, a plan, the rooms
// with the house list, the sheet, and a floor plan) and the link preview (og.png):  node tools/screenshots.mjs
// Math.random is seeded, so the sample rooms come out nearly the same every time (the simulated lidar runs in real
// time, so a look can catch a turn more or less).
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require(join(execSync('npm root -g').toString().trim(), 'playwright')); }
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let body;
  try { body = await readFile(join(root, path === '/' ? 'index.html' : path)); } catch { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'text/html' });
  res.end(body);
}).listen(0);
const base = `http://localhost:${server.address().port}/`;
const SEED = 4; // change it until the pictures look good
const browser = await pw.chromium.launch();
await mkdir(join(root, 'docs'), { recursive: true });

async function open(viewport, deviceScaleFactor) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor, hasTouch: true, serviceWorkers: 'block', colorScheme: 'light' });
  const page = await ctx.newPage();
  await page.addInitScript(seed => {
    let a = seed; // mulberry32
    Math.random = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    if (!localStorage.getItem('sweep.v1.settings')) {
      localStorage.setItem('sweep.v1.settings', JSON.stringify({ units: 'ft', countdown: 0, seconds: 2, across: true, house: ['Kitchen', 'Living room', 'Bedroom', 'Office', 'Laundry'] }));
    }
  }, SEED);
  await page.goto(base);
  await page.evaluate(() => document.fonts.ready);
  return page;
}

const until = async (page, fn, ms = 10000) => page.waitForFunction(fn, null, { timeout: ms });
const screen = id => `document.body.dataset.screen === '${id}'`;

// Starts the sample room `i` (0 living room, 1 kitchen, 2 bedroom) from the home screen and waits for it to spin.
// A sample room still running is disconnected first: with one running, Try a sample room goes back to it.
async function sample(page, i) {
  if (await page.evaluate(() => !!window.sweep.state.lidar)) await disconnect(page);
  await page.evaluate(n => { window.sweep.state.sample = n; }, i);
  await page.click('#demo');
  await until(page, () => { const s = window.sweep.state; return s.lidar && s.lidar.scanning && s.revs && s.revs.hz > 5; });
}

// Two looks, as you would take them, then a name. Leaves the plan screen up.
async function measure(page, name) {
  await page.click('#capture');
  await until(page, screen('plan'));
  await page.click('#second');
  await until(page, () => document.body.dataset.screen === 'plan' && document.getElementById('looks').textContent.startsWith('2 looks'));
  await page.fill('#room-name', name);
  await page.locator('#room-name').dispatchEvent('change');
}

// From the home screen: back to the running sample room, then Disconnect.
async function disconnect(page) {
  await page.click('#demo');
  await page.click('#disconnect');
  await until(page, screen('home'));
}

async function home(page) {
  await page.click('#plan-back');
  if (await page.evaluate(() => document.body.dataset.screen === 'plan')) await page.click('#plan-back');
  if (await page.evaluate(() => document.body.dataset.screen === 'scan')) await page.click('#scan .back');
  await until(page, screen('home'));
}

// Phone screenshots for the README: the live view, a plan, the list of rooms, and the sheet.
let planSvgForCard, sizeText, areaText;
{
  const page = await open({ width: 390, height: 844 }, 2);
  await sample(page, 1);
  await page.waitForTimeout(1600); // a few turns on the live view
  await until(page, () => window.sweep.state.preview && document.getElementById('ac-fb').textContent !== '–');
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(root, 'docs/phone-live.png') });
  await measure(page, 'Kitchen');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(root, 'docs/phone-plan.png') });
  // The card's drawing: the same plan, drawn by the app's own renderer in the card's colours.
  ({ planSvgForCard, sizeText, areaText } = await page.evaluate(async () => {
    const { planSvg } = await import('./js/render.js');
    const colors = { paper: '#f3f6f4', room: '#e9eeeb', wall: '#1e2638', soft: '#5b6577', mark: '#c8261b', object: '#dfe5e2', points: '#8a93a3', tape: '#f5c400', tapeInk: '#15130a' };
    return {
      planSvgForCard: planSvg(window.sweep.state.plan, { width: 560, height: 500, units: 'ft', colors, fontSize: 19 }),
      sizeText: document.getElementById('size').textContent,
      areaText: document.getElementById('area').textContent,
    };
  }));
  await page.click('#save');
  await home(page);
  await sample(page, 0);
  await measure(page, 'Living room');
  await page.click('#save');
  await home(page);
  await sample(page, 2);
  await measure(page, 'Bedroom');
  await page.click('#save');
  await home(page);
  await disconnect(page);
  await page.waitForFunction(() => !document.getElementById('toast').classList.contains('show'), null, { timeout: 8000 });
  await page.evaluate(() => document.querySelector('.rooms').scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(root, 'docs/phone-rooms.png') });
  // the sheet: the page with its buttons above it
  await page.click('#open-sheet');
  await page.evaluate(() => document.getElementById('sheet-print').scrollIntoView({ block: 'start' }));
  await page.evaluate(() => window.scrollBy(0, -60));
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(root, 'docs/phone-sheet.png') });
  await page.context().close();
}

// A floor plan: an L-shaped bedroom measured as two captures (one from each leg, test/unit/helpers.mjs) and joined as
// one room, the living room beside it, the kitchen joined to the living room at their doorway, and some furniture.
{
  const page = await open({ width: 390, height: 844 }, 2);
  await page.evaluate(async () => {
    const { simulateLooks, SAMPLE_ROOMS } = await import('./js/sim.js');
    const { makePlan } = await import('./js/plan.js');
    const { encodeLook } = await import('./js/capture.js');
    const { placedPlan, joinAtDoor, WALLS } = await import('./js/floor.js');
    const { L_ROOM, from, truePlacement } = await import('./test/unit/helpers.mjs');
    const index = [], plans = {};
    const add = (id, name, spec, seed, furniture = []) => {
      const looks = simulateLooks(spec, { seconds: 2.5, seed });
      const plan = makePlan(looks);
      plans[id] = plan;
      localStorage.setItem(`sweep.v1.room.${id}`, JSON.stringify({ id, name, created: Date.now(), updated: Date.now(), straighten: true, looks: looks.map(encodeLook), furniture }));
      index.push({ id, name, updated: Date.now(), w: plan.box.w, h: plan.box.h, area: plan.area, outline: plan.outline });
    };
    add('legA', 'Bedroom', from(L_ROOM, L_ROOM.spots[0]), 9);
    add('legB', 'Bedroom, far end', from(L_ROOM, L_ROOM.spots[1]), 9);
    add('liv', 'Living room', { ...SAMPLE_ROOMS[0], person: [] }, 4);
    add('kit', 'Kitchen', { ...SAMPLE_ROOMS[1], person: [] }, 4);
    localStorage.setItem('sweep.v1.rooms', JSON.stringify(index));
    const a = truePlacement(plans.legA, L_ROOM.spots[0]), b = truePlacement(plans.legB, L_ROOM.spots[1]);
    const lt = truePlacement(plans.liv, SAMPLE_ROOMS[0].scanner);
    const liv = { ...lt, x: lt.x + 6.4 + WALLS.inner };
    const L = placedPlan(plans.liv, liv);
    const door = L.openings.filter(o => Math.abs((o.a[1] + o.b[1]) / 2) < 0.05).sort((p, q) => p.width - q.width)[0];
    const kTrue = truePlacement(plans.kit, SAMPLE_ROOMS[1].scanner);
    const { place } = await import('./js/floor.js');
    const kdoor = plans.kit.runs.flatMap(r => r.openings).find(o => { const c = place([(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2], kTrue); return Math.hypot(c[0] - 1.45, c[1] - 4.9) < 0.1; });
    const k = joinAtDoor(door, kdoor);
    // furniture, each in its room's own frame: a queen bed in the bedroom, a sofa and a rug in the living room
    const own = (pl, x, y, rot) => { const q = [x - pl.x, y - pl.y]; const t = ((-pl.rot % 360) + 360) % 360; const r = t === 90 ? [-q[1], q[0]] : t === 180 ? [-q[0], -q[1]] : t === 270 ? [q[1], -q[0]] : q; return { x: r[0], y: r[1], rot: ((rot - pl.rot) % 360 + 360) % 360 }; };
    const put = (id, pieces) => { const rec = JSON.parse(localStorage.getItem(`sweep.v1.room.${id}`)); rec.furniture = pieces; localStorage.setItem(`sweep.v1.room.${id}`, JSON.stringify(rec)); };
    put('legB', [{ name: 'Queen bed', w: 1.524, d: 2.032, ...own(b, 1.45, 6.2 - 1.016, 0) }]);
    put('liv', [{ name: 'Rug', w: 2.44, d: 3.05, flat: true, ...own(liv, 6.4 + WALLS.inner + 2.3, 3.0, 0) }, { name: 'Sofa', w: 2.134, d: 0.914, ...own(liv, 6.4 + WALLS.inner + 2.3, 5.79 - 0.457, 0) }]);
    localStorage.setItem('sweep.v1.floors', JSON.stringify([{ id: 'f1', name: 'Ground floor', created: Date.now(), updated: Date.now(), inner: WALLS.inner, outer: WALLS.outer, separate: [],
      rooms: [{ id: 'legA', ...a }, { id: 'legB', ...b }, { id: 'liv', ...liv }, { id: 'kit', rot: k.rot, x: k.x, y: k.y }] }]));
  });
  await page.reload();
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.sweep.openFloor('f1'));
  await page.locator('#floor-rooms li button', { hasText: 'Kitchen' }).first().click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(root, 'docs/phone-floor.png') });
  await page.context().close();
}

// Link preview, 1200 x 630: a card with the name and one line on the left, the app's real plan on the right.
{
  const page = await open({ width: 1200, height: 630 }, 1);
  const font = async (file, family, weight) => `@font-face{font-family:'${family}';font-weight:${weight};src:url(data:font/woff2;base64,${(await readFile(join(root, 'fonts', file))).toString('base64')}) format('woff2')}`;
  const fonts = (await font('barlow-500.woff2', 'Barlow', 500)) + (await font('barlow-semi-condensed-600.woff2', 'Barlow Semi Condensed', 600)) + (await font('barlow-semi-condensed-700.woff2', 'Barlow Semi Condensed', 700));
  await page.setContent(`<!doctype html><html><head><style>${fonts}
    * { box-sizing: border-box; margin: 0; }
    body { width: 1200px; height: 630px; overflow: hidden; color: #1e2638; font-family: 'Barlow', sans-serif;
      background: #f3f6f4 linear-gradient(#dde5e1 1px, transparent 1px) -1px -1px / 30px 30px, #f3f6f4 linear-gradient(90deg, #dde5e1 1px, transparent 1px) -1px -1px / 30px 30px; }
    .tape { height: 34px; background-color: #f5c400; box-shadow: inset 0 -1px 0 rgba(0,0,0,.18);
      background-image: repeating-linear-gradient(90deg, transparent 0 95px, rgba(200,38,27,.9) 95px 98px, transparent 98px 192px),
        repeating-linear-gradient(90deg, #15130a 0 2px, transparent 2px 96px), repeating-linear-gradient(90deg, #15130a 0 1.5px, transparent 1.5px 24px),
        repeating-linear-gradient(90deg, #15130a 0 1px, transparent 1px 12px);
      background-size: 100% 100%, 100% 22px, 100% 14px, 100% 9px; background-repeat: repeat-x; }
    .wrap { display: grid; grid-template-columns: 540px 1fr; gap: 20px; padding: 56px 60px 0 72px; align-items: center; height: 596px; }
    h1 { font: 700 150px/0.9 'Barlow Semi Condensed'; letter-spacing: -.01em; }
    p { font: 500 40px/1.2 'Barlow'; margin-top: 26px; max-width: 13em; }
    .size { display: flex; align-items: center; gap: 18px; margin-top: 40px; }
    .chip { background: #f5c400; border: 3px solid #15130a; border-radius: 10px; padding: 8px 18px 9px; font: 700 40px/1 'Barlow Semi Condensed'; font-variant-numeric: tabular-nums; }
    .area { font: 600 34px/1 'Barlow Semi Condensed'; }
    .plan { background: #fbfcfb; border: 2px solid #c9d2cf; border-radius: 12px; padding: 6px; justify-self: end; margin-bottom: 30px; }
    .plan svg { display: block; }
  </style></head><body><div class="tape"></div><div class="wrap">
    <div><h1>Sweep</h1><p>A measured floor plan from one spin of a lidar.</p>
      <div class="size"><span class="chip">${sizeText}</span><span class="area">${areaText}</span></div></div>
    <div class="plan">${planSvgForCard}</div>
  </div></body></html>`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(root, 'og.png') });
  await page.context().close();
}

await browser.close();
server.close();
console.log('screenshots written');
