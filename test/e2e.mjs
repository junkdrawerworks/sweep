// Uses Sweep in Chromium through the real page:  node test/e2e.mjs  (needs Playwright)
// The sample room, then a lidar on WebUSB and one on Web Serial (stand-ins for the hardware from test/unit/fakes.mjs,
// with the simulated lidar behind them), then the house kit's checks: no errors, nothing leaves the site, nothing
// scrolls sideways, offline, a stalled connection, a new release, and the service worker's FILES.
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require(join(execSync('npm root -g').toString().trim(), 'playwright')); }
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
// The server answers the way GitHub Pages does: a browser may keep each file for ten minutes, and asks again by its
// ETag. `net` is the connection: 'up', 'down' (the server drops every connection) or 'stalled' (a train, a captive
// wifi: it takes each request and holds on to it). With `release` set it serves the next release (see the end).
let net = 'up', release = false;
const held = [];
const server = createServer((req, res) => {
  if (net === 'down') { req.socket.destroy(); return; }
  if (net === 'stalled') { held.push([req, res]); return; }
  serve(req, res);
}).listen(0);
async function serve(req, res) {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.endsWith('/')) path += 'index.html';
  let body;
  try { body = await readFile(join(root, path)); } catch { res.writeHead(404); res.end(); return; }
  if (release && path === '/sw.js') body = Buffer.from(String(body).replace(/const FILES = '[0-9a-f]*'/, "const FILES = 'next'"));
  if (release && path === '/index.html') body = Buffer.concat([body, Buffer.from('<!-- the next release -->\n')]);
  const etag = `"${createHash('sha1').update(body).digest('hex').slice(0, 16)}"`;
  const head = { etag, 'cache-control': 'max-age=600', 'content-type': TYPES[extname(path)] || 'text/html' };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, head); res.end(); return; }
  res.writeHead(200, head);
  res.end(body);
}
const base = `http://localhost:${server.address().port}/`;
// Waits for ok() to come true, for up to ms, or fails saying what didn't happen.
const until = async (ok, ms, what) => {
  for (const end = Date.now() + ms; !(await ok());) { assert.ok(Date.now() < end, what); await new Promise(r => setTimeout(r, 100)); }
};
let checks = 0;
const check = (ok, what) => { assert.ok(ok, what); checks++; };

// "15′ 0″ × 19′ 0″" -> [180, 228] inches; "4.57 m × 5.79 m" -> [4.57, 5.79]
const inches = s => s.split('×').map(p => { const m = p.match(/(\d+)′\s*(\d+)″/); return m ? +m[1] * 12 + +m[2] : NaN; });
const metres = s => s.split('×').map(p => parseFloat(p));

const browser = await pw.chromium.launch();
const seedRandom = seed => {
  let a = seed; // mulberry32, so the sample room comes out the same every run
  Math.random = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
};

function watch(page, problems) {
  page.on('pageerror', e => problems.push(e.message));
  page.on('console', m => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('requestfailed', r => problems.push('failed: ' + r.url()));
  page.on('request', r => { if (!r.url().startsWith(base) && !/^(blob|data):/.test(r.url())) problems.push('left the site: ' + r.url()); });
}

const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
await ctx.addInitScript(seedRandom, 7);
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base.slice(0, -1) });
// The tone and the buzz, written down as they happen: the oscillators the page starts, and navigator.vibrate.
await ctx.addInitScript(() => {
  window.cueLog = [];
  navigator.vibrate = p => { window.cueLog.push(`buzz ${p}`); return true; };
  const Real = window.AudioContext;
  window.AudioContext = class extends Real {
    createOscillator() {
      const o = super.createOscillator();
      const start = o.start.bind(o);
      o.start = t => { window.cueLog.push(`tone ${o.frequency.value}`); start(t); };
      return o;
    }
  };
});
const page = await ctx.newPage();
const problems = [];
watch(page, problems);
let workerAsked = 0;
page.on('request', r => { if (r.url().endsWith('/js/preview-worker.js')) workerAsked++; });
const text = sel => page.locator(sel).innerText();
const screen = () => page.evaluate(() => document.body.dataset.screen);
const toast = () => page.locator('#toast').textContent();
// The toast keeps its last words after it fades, so wait for the new ones.
const toastSays = (want, what) => until(async () => { const t = await toast(); return typeof want === 'string' ? t === want : want.test(t); }, 3000, what).then(() => checks++);

await page.goto(base);
await page.evaluate(() => document.fonts.ready);

// ---------- home ----------
check(await page.title() === 'Sweep', 'title');
await until(() => page.locator('#hero-plan svg').count().then(n => n === 1), 3000, 'the home screen should draw a sample plan');
check((await text('#support')).length > 20, 'the home screen says how to connect');
check(await page.locator('#rooms-empty').isVisible(), 'no rooms yet');
check(!(await page.locator('#rooms-tools').isVisible()), 'no Sheet or link without rooms');
check((await text('#house-sum')).startsWith('List the rooms you’re going to measure.'), 'the house list says what it is for');

// Installable: Chrome finds a manifest with no errors, and nothing that stops it installing.
const cdp = await ctx.newCDPSession(page);
const manifest = await cdp.send('Page.getAppManifest');
check(manifest.errors.length === 0 && JSON.parse(manifest.data).name === 'Sweep', `manifest: ${JSON.stringify(manifest.errors)}`);
await until(async () => (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.length === 0, 8000,
  'Chrome would not install it: ' + JSON.stringify((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors));
checks++;

// Settings: no countdown, two-second looks, feet.
await page.click('#open-settings');
await page.selectOption('#set-countdown', '0');
await page.selectOption('#set-seconds', '2');
await page.check('input[name="units"][value="ft"]');
check(await page.isChecked('#set-cues'), 'the tone and buzz are on unless switched off');
await page.click('#settings button[value="close"]');
check(!(await page.locator('#settings').evaluate(d => d.open)), 'settings close');

// ---------- the sample room: live view ----------
await page.click('#demo');
check(await screen() === 'scan', 'Try a sample room opens the live view');
check(await page.locator('#demo-badge').isVisible(), 'the live view says it is simulated');
await until(async () => (await text('#device-name')) === 'RPLIDAR A1M8', 3000, 'the lidar should report its model');
await until(async () => { const v = parseFloat(await text('#spin')); return v > 5 && v < 7.5; }, 4000, 'turns a second should settle between 5 and 7.5');
await until(async () => { const v = parseFloat((await text('#sps')).replace(',', '')); return v > 1700 && v < 2300; }, 4000, 'about 2,000 points a second');
check((await text('#health')) === 'Good', 'health reads Good');
await page.click('#device summary');
const details = await page.locator('#device-list').evaluate(dl => Object.fromEntries([...dl.querySelectorAll('dt')].map(dt => [dt.textContent, dt.nextElementSibling.textContent])));
check(details.Model === 'RPLIDAR A1M8' && details.Firmware === '1.29' && details.Hardware === '7' && details.Health === 'Good', `lidar details: ${JSON.stringify(details)}`);
check(details['Standard scan'] === '2,000 samples a second' && details.Connection === 'Simulated lidar', 'scan rate and connection');
check(await page.evaluate(() => { const c = document.getElementById('radar'); return c.width > 300 && c.height > 300; }), 'the live view is drawn');
check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the live view fits a phone');

// The outline Sweep would draw, worked out in a worker about once a second.
await until(() => page.locator('#preview-note').isVisible(), 6000, 'the outline preview should appear');
check(/^Outline preview: \d+% of the walls seen\./.test(await text('#preview-note')), `preview note: ${await text('#preview-note')}`);
check(await page.evaluate(() => window.sweep.state.preview.runs.length >= 4 && !window.sweep.state.preview.rough), 'the preview has the room’s walls');
check(workerAsked > 0, 'the preview runs in a worker');
// and keeps up: a fresh answer about once a second, not the first one held for good
await page.evaluate(() => { window.firstPreview = window.sweep.state.preview; });
await until(() => page.evaluate(() => window.sweep.state.preview && window.sweep.state.preview !== window.firstPreview), 4000, 'the preview should be worked out again');
checks++;
check(await page.isChecked('#set-preview') && !(await page.isChecked('#set-across')), 'the preview on, Across off, to start with');
// Across: the living room is 15′ 0″ × 19′ 0″; whichever widths it shows (the simulated person may hide a wall) match.
await page.check('#set-across');
check(await page.locator('#across').isVisible(), 'Across shows');
await until(async () => (await text('#ac-fb')) !== '–' || (await text('#ac-lr')) !== '–', 6000, 'Across should show a width');
{
  const fb = await text('#ac-fb'), lr = await text('#ac-lr');
  check((fb === '–' || Math.abs(inches(fb)[0] - 228) <= 1) && (lr === '–' || Math.abs(inches(lr)[0] - 180) <= 1), `Across: front + back ${fb}, left + right ${lr}`);
}
await page.click('#ac-hold');
check((await text('#ac-hold')) === 'Back to live' && (await text('#ac-note')) === 'Held.', 'Hold keeps the figures');
await page.click('#ac-hold');
check((await text('#ac-hold')) === 'Hold', 'and lets them go');
check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the live view with Across fits a phone');
await page.uncheck('#set-across');
check(!(await page.locator('#across').isVisible()), 'Across off');

// Start after 10 s: ten seconds to leave the room, then cancelled.
check(await page.locator('#capture-late').isVisible(), 'Start after 10 s is offered');
await page.click('#capture-late');
check(await page.locator('#countdown').isVisible() && (await text('#count-num')) === '10', 'a ten-second countdown');
check((await text('#count-text')) === 'Step out of the room. A tone sounds when the look starts, and again when it’s done.', `countdown text: ${await text('#count-text')}`);
check(!(await page.locator('#preview-note').isVisible()), 'the preview pauses during a capture');
check(!(await page.locator('#capture-late').isVisible()) && (await text('#capture')) === 'Cancel', 'only Cancel during the countdown');
await page.click('#capture');
await toastSays('Capture cancelled.', 'cancelled');
check(!(await page.locator('#countdown').isVisible()), 'the countdown is gone');

// The motor stops and starts. (The scan stops first, so the button flips once that's done.)
await page.click('#motor');
await until(async () => (await text('#motor')) === 'Start the motor', 3000, 'motor button flips');
checks++;
await until(async () => (await text('#spin')) === 'Stopped', 4000, 'turns a second should read Stopped');
await until(() => page.locator('#motor-note').isVisible(), 4000, 'a note after stopping the motor');
check((await text('#motor-note')) === 'Scan stopped and motor switched off; Capture starts them again. This adapter may hold the motor on: if the top keeps spinning, that’s fine, and it stops when you unplug the cable.', `motor note: ${await text('#motor-note')}`);
await page.click('#motor');
await until(async () => parseFloat(await text('#spin')) > 5, 4000, 'the motor should spin up again');

// ---------- capture ----------
await page.evaluate(() => { window.cueLog.length = 0; });
await page.click('#capture');
await until(async () => (await screen()) === 'plan', 8000, 'a capture should end on the plan');
{
  const log = await page.evaluate(() => window.cueLog);
  const at = s => log.indexOf(s);
  check(at('buzz 180') >= 0 && at('tone 880') >= 0 && at('buzz 90,70,90') > at('tone 880') && at('tone 660') > at('tone 880') && at('tone 990') > at('tone 660'),
    `a tone and a buzz at the look’s start, and two tones and a double buzz at its end: ${log}`);
}
let size = inches(await text('#size'));
check(Math.abs(size[0] - 180) <= 1 && Math.abs(size[1] - 228) <= 1, `the living room is 15′ 0″ × 19′ 0″, got ${await text('#size')}`);
check(Math.abs(parseInt(await text('#area')) - 285) <= 2, `about 285 sq ft, got ${await text('#area')}`);
check((await text('#looks')).startsWith('1 look, '), 'one look');
check(await page.locator('#notice').isVisible() && /blocked \d+° of its view, probably you/.test(await text('#notice')), 'the simulated person blocks part of the view');
check(await page.locator('#walls li').count() === 4, 'four walls');
check(await page.locator('#plan-svg svg text[data-run]').count() === 4, 'four wall labels on the drawing');
check(await page.locator('#second').isVisible(), 'Second look is offered');
check((await text('#plan-back')) === 'Lidar', 'the back button goes to the lidar');
check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the plan fits a phone');

// A second look from the other side adds to the same room.
await page.click('#second');
await until(async () => (await screen()) === 'plan' && (await text('#looks')).startsWith('2 looks, '), 9000, 'a second look should add to the plan');
size = inches(await text('#size'));
check(Math.abs(size[0] - 180) <= 1 && Math.abs(size[1] - 228) <= 1, `still 15′ 0″ × 19′ 0″, got ${await text('#size')}`);

// Leaving an unsaved room asks first.
await page.click('#plan-back');
await toastSays('This room isn’t saved. Tap Lidar again to leave it.', 'unsaved room warning');
check(await screen() === 'plan', 'still on the plan after the warning');

// A backup before the room is saved says so, over Settings rather than behind it (Mark, Dec 17: the toast was hidden
// under the dialog, and the backup was empty because the room wasn't saved).
await page.click('#open-settings');
await page.click('#backup');
await toastSays('The room on the plan isn’t saved, so it isn’t in the backup: close Settings and tap Save room first.', 'backup of an unsaved room says so');
await page.waitForTimeout(350); // the toast slides up 20 px as it fades in
const tb = await page.locator('#toast').evaluate(t => {
  const r = t.getBoundingClientRect();
  return { top: t.matches(':popover-open'), shown: getComputedStyle(t).display !== 'none', w: r.width, bottom: innerHeight - r.bottom, left: r.left, right: innerWidth - r.right };
});
check(tb.top && tb.shown && tb.w > 100 && tb.bottom >= 10 && tb.bottom <= 40 && tb.left >= 0 && tb.right >= 0, `the toast shows in the top layer, over the open dialog, at the foot of the screen: ${JSON.stringify(tb)}`);
await page.click('#settings button[value="close"]');

// Save and rename.
await page.click('#save');
check((await text('#save')) === 'Saved' && await page.locator('#save').isDisabled(), 'Save room becomes Saved');
await toastSays('Saved Living room (sample).', 'saved toast');
check(await page.locator('#delete').isVisible(), 'a saved room can be deleted');
await page.fill('#room-name', 'Front room');
await page.locator('#room-name').press('Enter');
await page.locator('#room-name').blur();

// Back to the lidar, then home: the room is listed.
await page.click('#plan-back');
check(await screen() === 'scan', 'back to the live view');
await page.click('#scan .back');
check(await screen() === 'home', 'home');
check((await text('#demo')) === 'Back to the sample room' && (await text('#connect')) === 'Connect lidar', 'the sample room is still running, and a real lidar can still connect');
check(await page.locator('#room-list li').count() === 1, 'one saved room');
check((await text('#room-list .room-name')) === 'Front room', 'renamed');
check(/^15′ 0″ × 19′ 0″, 28\d sq ft$/.test(await text('#room-list .room-meta')), `room summary: ${await text('#room-list .room-meta')}`);

// ---------- a saved room ----------
await page.click('#room-list a');
check(await screen() === 'plan' && (await text('#plan-back')) === 'Rooms', 'a saved room opens with Rooms as its back button');
check(!(await page.locator('#second').isVisible()), 'no second look for a room from the list');

// Exports.
const saveAs = async which => {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click(`[data-export="${which}"]`)]);
  return { name: dl.suggestedFilename(), body: await readFile(await dl.path()) };
};
const png = await saveAs('png');
check(png.name === 'front-room.png', `png name ${png.name}`);
check(png.body.subarray(1, 4).toString() === 'PNG' && png.body.readUInt32BE(16) === 1600 && png.body.readUInt32BE(20) === 1200, 'a 1600 x 1200 PNG');
const svg = await saveAs('svg');
const svgText = svg.body.toString();
check(svg.name === 'front-room.svg' && svgText.startsWith('<svg') && svgText.includes('Front room') && svgText.includes('Measured with Sweep') && svgText.includes('@font-face'), 'the drawing has its title, date line and font');
const cad = await saveAs('dxf');
check(cad.name === 'front-room.dxf' && cad.body.toString().startsWith('0\r\nSECTION\r\n2\r\nHEADER') && cad.body.toString().includes('OUTLINE'), 'a DXF');

// Materials: flooring, baseboard and walls; a ceiling height typed in; copied.
check(await page.locator('#materials dt').count() === 3 && (await page.locator('#materials dt').allInnerTexts()).join() === 'Flooring,Baseboard,Walls', 'three materials');
check((await page.inputValue('#mat-ceiling')) === '8′ 0″', 'an 8 ft ceiling to start with');
{
  const walls = async () => parseInt((await page.locator('#materials dd').nth(2).innerText()).replace(',', ''));
  const floor = parseInt((await page.locator('#materials dd').nth(0).innerText()).replace(',', ''));
  check(Math.abs(floor - Math.round(parseInt(await text('#area')) * 1.1)) <= 1, `flooring is the area plus 10%: ${floor}`);
  const at8 = await walls();
  await page.fill('#mat-ceiling', "10'");
  await page.locator('#mat-ceiling').blur();
  await until(async () => (await page.inputValue('#mat-ceiling')) === '10′ 0″', 2000, 'the ceiling should read 10′ 0″');
  check(Math.abs((await walls()) - at8 * 10 / 8) <= 2, `walls at 10 ft: ${await walls()} against ${at8} at 8 ft`);
}
await page.click('#mat-copy');
await toastSays('Materials copied.', 'materials copied');
check((await page.evaluate(() => navigator.clipboard.readText())).startsWith('Front room\nFlooring: '), 'the figures on the clipboard');
check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the plan with its materials fits a phone');

// A plan link: the drawing inside the address, copied.
await page.click('#share-link');
await until(() => page.locator('#link-dlg').evaluate(d => d.open), 2000, 'the link dialog should open');
const planLink = await page.inputValue('#link-url');
check(planLink.startsWith(`${base}#plan=`) && planLink.length < 600, `a plan link: ${planLink.length} characters`);
check((await text('#link-what')) === 'This link carries the drawing of Front room: its outline, doors, windows and openings, the furniture Sweep saw, its name and units. Furniture you placed stays here.', 'the dialog says what the link carries');
await page.click('#link-copy');
await toastSays('Link copied.', 'link copied');
check((await page.evaluate(() => navigator.clipboard.readText())) === planLink, 'the link on the clipboard');
await page.click('#link-dlg button[value="close"]');

// Metres.
await page.click('#open-settings');
await page.check('input[name="units"][value="m"]');
await page.click('#settings button[value="close"]');
const m = metres(await text('#size'));
check(Math.abs(m[0] - 4.57) <= 0.011 && Math.abs(m[1] - 5.79) <= 0.011, `4.57 m × 5.79 m, got ${await text('#size')}`);
check(/^\d+\.\d m²$/.test(await text('#area')), 'area in square metres');
await page.click('#open-settings');
await page.check('input[name="units"][value="ft"]');
await page.click('#settings button[value="close"]');

// Check a wall against a tape measure: 4 inches longer than Sweep's figure.
await page.click('#walls li:first-child button');
check(await page.locator('#calibrate').evaluate(d => d.open), 'tapping a wall opens Check a wall');
const measured = inches(await text('#cal-measured'))[0];
const tape = measured + 4;
await page.fill('#cal-tape', `${Math.floor(tape / 12)}' ${tape % 12}"`);
// Sweep works from the wall's unrounded length, so its figure can differ from this one (worked from whole inches) by a little.
const pct = (tape / measured - 1) * 100;
const said = (await text('#cal-result')).match(/^Sweep reads (\d+\.\d)% short\. Use it, and every room gets that correction\.$/);
check(said && Math.abs(+said[1] - pct) < 0.35, `calibration says about ${pct.toFixed(1)}% short: ${await text('#cal-result')}`);
check((await text('#cal-h')) === 'Check wall 1', 'the box names the wall');
await page.click('#cal-apply');
await toastSays(/^Distance correction set: \+\d\.\d%\.$/, 'correction toast');
const corrected = inches(await text('#size'));
check(Math.abs(corrected[0] - tape) <= 1, `wall 1 now reads the tape's length: ${await text('#size')}`);
await page.click('#open-settings');
check(/^\+\d\.\d%$/.test(await text('#set-correction')), 'settings show the correction');
await page.click('#reset-correction');
check((await text('#set-correction')) === 'None', 'correction removed');
await page.click('#settings button[value="close"]');
check(Math.abs(inches(await text('#size'))[0] - 180) <= 1, 'back to 15′ 0″');

// Back up, delete, restore.
await page.click('#open-settings');
const [bdl] = await Promise.all([page.waitForEvent('download'), page.click('#backup')]);
const backupFile = await bdl.path();
const backupDoc = JSON.parse(await readFile(backupFile, 'utf8'));
check(/^sweep-backup-\d{4}-\d{2}-\d{2}\.json$/.test(bdl.suggestedFilename()) && backupDoc.rooms.length === 1 && backupDoc.rooms[0].name === 'Front room', 'backup holds the room');
await page.click('#settings button[value="close"]');
await page.click('#delete');
check((await text('#delete')) === 'Tap again to delete', 'delete asks twice');
await page.click('#delete');
check(await screen() === 'home' && await page.locator('#rooms-empty').isVisible(), 'deleted');
await page.click('#open-settings');
await page.setInputFiles('#restore', backupFile);
await toastSays('Restored 1 room.', 'restore toast');
check(await page.locator('#room-list li').count() === 1 && (await text('#room-list .room-name')) === 'Front room', 'restored');
// a backup that came by way of a phone's share sheet is a .txt file: Restore reads it too
await page.setInputFiles('#restore', { name: 'sweep-backup.txt', mimeType: 'text/plain', buffer: await readFile(backupFile) });
await toastSays('Restored 1 room.', 'restore from a .txt');
await page.click('#settings button[value="close"]');
check(await page.locator('#room-list li').count() === 1, 'the same room, not a copy');

// ---------- plan links ----------
// The link made earlier, opened: the room is already here, so there's nothing to save twice.
await page.goto(planLink);
await until(async () => (await screen()) === 'shared', 4000, 'a plan link should open the From a plan link screen');
check((await text('#shared-sum')).startsWith('Front room: 15′ 0″ × 19′ 0″'), `shared summary: ${await text('#shared-sum')}`);
check(await page.locator('#shared-list svg').count() === 1, 'its plan drawn');
check(await page.locator('#shared-save').isDisabled() && (await text('#shared-save')) === 'Already in your rooms', 'already saved');
await page.click('#shared .back');
check(await screen() === 'home' && await page.evaluate(() => location.hash === ''), 'back to Rooms, the link taken off the address');
// A link with two other rooms, made the way the app makes one.
const twoRooms = await page.evaluate(async () => {
  const { shapeOf } = await import('./js/shape.js');
  const { SAMPLE_ROOMS, simulateLooks } = await import('./js/sim.js');
  const rooms = [1, 2].map(i => ({ name: SAMPLE_ROOMS[i].name, shape: shapeOf(window.sweep.makePlan(simulateLooks(SAMPLE_ROOMS[i], { looks: 2, seconds: 2.5, seed: 3 }))) }));
  return window.sweep.linkFor(rooms);
});
await page.goto(twoRooms);
await until(async () => (await screen()) === 'shared', 4000, 'the second link should open');
check(/^2 rooms, \d+ sq ft of floor inside the walls\.$/.test(await text('#shared-sum')) && await page.locator('#shared-list .shared-card').count() === 2, 'two rooms from the link');
check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the link’s rooms fit a phone');
await page.click('#shared-save');
await toastSays('Saved 2 rooms to Rooms.', 'saved from the link');
check(await screen() === 'home' && await page.locator('#room-list li').count() === 3, 'three rooms now');
// A room from a link: the drawing only.
await page.locator('#room-list a', { hasText: 'Kitchen' }).click();
check((await text('#looks')).startsWith('From a plan link: the drawing only'), 'a linked room says what it is');
check(!(await page.locator('#second').isVisible()) && !(await page.locator('#straighten-toggle').isVisible()), 'no second look or straightening for a drawing');
check(/^20′ 0″ × 16′ 1″$/.test(await text('#size')), `the kitchen’s size from the link: ${await text('#size')}`);
await page.click('#plan-back');

// ---------- the sheet ----------
check(await page.locator('#rooms-tools').isVisible(), 'Sheet and link with rooms saved');
await page.click('#open-sheet');
check(await screen() === 'sheet' && await page.locator('#sheet-page svg').count() === 1, 'the sheet');
const sheetText = () => page.locator('#sheet-page svg text').allTextContents();
for (const name of ['Front room', 'Kitchen', 'Bedroom']) check((await sheetText()).filter(t => t === name).length === 2, `${name} on the sheet and in its table`);
check(/^3 rooms at \d+\/\d+″ = 1′ \(1:\d+\) on Letter\.$/.test(await text('#sheet-scale')), `scale: ${await text('#sheet-scale')}`);
await page.locator('#sheet-rooms label', { hasText: 'Bedroom' }).click();
check((await text('#sheet-scale')).startsWith('2 rooms at') && !(await sheetText()).includes('Bedroom'), 'a room left off');
await page.locator('#sheet-rooms label', { hasText: 'Bedroom' }).click();
await page.check('#sheet-materials');
check((await sheetText()).includes('Baseboard'), 'materials in the table');
await page.uncheck('#sheet-materials');
check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the sheet screen fits a phone');
// the PDF: one page of Helvetica, every room named
const sheetPdf = await (async () => {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#sheet-pdf')]);
  return { name: dl.suggestedFilename(), body: await readFile(await dl.path()) };
})();
{
  const pdf = sheetPdf.body.toString('latin1');
  check(sheetPdf.name === 'floor-plan.pdf' && pdf.startsWith('%PDF-1.4') && pdf.endsWith('%%EOF\n'), 'a PDF file');
  check(/\/Count 1 /.test(pdf) && /\/MediaBox \[0 0 612 792\]/.test(pdf), 'one Letter page');
  check(['Front room', 'Kitchen', 'Bedroom'].every(n => pdf.includes(`(${n}) Tj`)), 'every room in the PDF');
  const xref = +pdf.match(/startxref\n(\d+)/)[1];
  check(pdf.slice(xref, xref + 4) === 'xref', 'its cross-reference table where it says');
}
// Print: the sheet alone, on one page of the paper chosen
await page.evaluate(() => { window.printed = 0; window.print = () => { window.printed++; }; });
await page.click('#sheet-print');
check(await page.evaluate(() => window.printed) === 1, 'Print opens the print dialog');
await page.emulateMedia({ media: 'print' });
check(!(await page.locator('header.top').isVisible()) && !(await page.locator('.sheet-side').isVisible()) && await page.locator('#sheet-page svg').isVisible(), 'printing shows the sheet alone');
{
  const printed = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
  check((printed.match(/\/Type\s*\/Page\b(?!s)/g) || []).length === 1 && /\/MediaBox \[0 0 612 792\]/.test(printed), 'printed on one Letter page');
}
await page.emulateMedia({ media: 'screen' });
await page.check('input[name="paper"][value="a4"]');
check((await text('#sheet-scale')).endsWith('on A4.'), 'A4');
await page.emulateMedia({ media: 'print' });
{
  const printed = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
  check((printed.match(/\/Type\s*\/Page\b(?!s)/g) || []).length === 1 && /\/MediaBox \[0 0 59[45]\.\d+ 84[12]\.\d+\]/.test(printed), 'printed on one A4 page');
}
await page.emulateMedia({ media: 'screen' });
await page.check('input[name="paper"][value="letter"]');
await page.click('#sheet .back');
check(await screen() === 'home', 'back from the sheet');

// Back to the running sample room, then disconnect.
await page.click('#demo');
check(await screen() === 'scan', 'Back to the sample room');
await page.click('#disconnect');
await until(async () => (await screen()) === 'home' && (await text('#connect')) === 'Connect lidar', 3000, 'disconnected');

// Settings survive a reload.
await page.reload();
await page.click('#open-settings');
check(await page.inputValue('#set-countdown') === '0' && await page.inputValue('#set-seconds') === '2', 'settings kept');
await page.click('#settings button[value="close"]');

// The express scan: in Settings, off unless switched on. On, the sample room streams capsules: twice the points.
await page.click('#open-settings');
check(!(await page.isChecked('#set-express')), 'the express scan is off unless switched on');
check((await page.locator('label:has(#set-express)').innerText()).trim() === 'Express scan (more points, untested on a real lidar)', 'the express scan says it is untested');
await page.check('#set-express');
await page.click('#settings button[value="close"]');
await page.click('#demo');
await until(async () => { const v = parseFloat((await text('#sps')).replace(',', '')); return v > 3500 && v < 4500; }, 6000, 'about 4,000 points a second on the express scan');
await page.click('#device summary');
const expressRow = await page.locator('#device-list').evaluate(dl => [...dl.querySelectorAll('dt')].find(dt => dt.textContent === 'Express scan')?.nextElementSibling.textContent);
check(expressRow === 'In use, 4,000 samples a second', `express scan details: ${expressRow}`);
await page.click('#disconnect');
await until(async () => (await screen()) === 'home', 3000, 'disconnected');
await page.click('#open-settings');
await page.uncheck('#set-express');
await page.click('#settings button[value="close"]');

// ---------- a lidar on WebUSB and on Web Serial ----------
// The app talks to these exactly as it would to the hardware; only navigator.usb and navigator.serial are stand-ins.
for (const method of ['usb', 'serial']) {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await c.addInitScript(m => {
    localStorage.setItem('sweep.v1.settings', JSON.stringify({ method: m, countdown: 0, seconds: 2, units: 'ft', house: ['Hall', 'Office'] }));
    const ready = import('/test/unit/fakes.mjs').then(f => {
      if (m === 'usb') { const dev = new f.FakeCp2102(); window.fakeDevice = dev; return (window.fakeNav = f.fakeUsb(dev)); }
      const port = new f.FakeSerialPort();
      window.fakeDevice = port;
      return (window.fakeNav = f.fakeSerial(port));
    });
    window.fakesReady = import('/test/unit/fakes.mjs');
    const proxy = new Proxy({}, { get: (t, k) => (...a) => ready.then(x => x[k](...a)) });
    Object.defineProperty(navigator, m, { configurable: true, value: proxy });
  }, method);
  const p = await c.newPage();
  const probs = [];
  watch(p, probs);
  await p.goto(base);
  await p.click('#connect');
  await until(async () => (await p.locator('#device-name').innerText()) === 'RPLIDAR A1M8', 5000, `${method}: the lidar should connect`);
  await until(async () => parseFloat(await p.locator('#spin').innerText()) > 5, 5000, `${method}: the lidar should spin`);
  await p.click('#device summary');
  const conn = await p.locator('#device-list').evaluate(dl => [...dl.querySelectorAll('dt')].find(dt => dt.textContent === 'Connection').nextElementSibling.textContent);
  check(conn === (method === 'usb' ? 'USB, CP2102 driven by Sweep' : 'USB serial, CP2102'), `${method}: connection reads ${conn}`);
  if (method === 'usb') {
    const reqs = await p.evaluate(() => window.fakeDevice.requests.map(r => r.request));
    check(JSON.stringify(reqs.slice(0, 6)) === JSON.stringify([0x00, 0x1e, 0x03, 0x12, 0x07, 0x13]), `usb: CP2102 setup ${reqs}`);
  }
  await p.click('#motor'); // STOP to the lidar, then DTR
  if (method === 'usb') await until(() => p.evaluate(() => window.fakeDevice.dtr === true), 3000, 'usb: Stop the motor sets DTR');
  else await until(() => p.evaluate(() => window.fakeDevice.signals.at(-1)?.dataTerminalReady === true), 3000, 'serial: Stop the motor sets DTR');
  checks++;
  check((await p.locator('#capture').innerText()) === 'Capture Hall', `${method}: Capture names the first room on the house list`);
  await p.click('#capture'); // starts the motor again, then looks
  await until(async () => (await p.evaluate(() => document.body.dataset.screen)) === 'plan', 9000, `${method}: capture should end on the plan`);
  const s = inches(await p.locator('#size').innerText());
  check(Math.abs(s[0] - 180) <= 1 && Math.abs(s[1] - 228) <= 1, `${method}: 15′ 0″ × 19′ 0″, got ${await p.locator('#size').innerText()}`);
  check((await p.inputValue('#room-name')) === 'Hall', `${method}: the room takes its name from the list`);
  await p.click('#save');
  await until(async () => (await p.locator('#toast').textContent()) === 'Saved Hall. Next on the list: Office.', 3000, `${method}: the save names the next room`);
  checks++;
  await p.click('#next-room');
  check((await p.evaluate(() => document.body.dataset.screen)) === 'scan' && (await p.locator('#capture').innerText()) === 'Capture Office', `${method}: Next room goes back to the lidar for the next one`);
  await p.click('#disconnect');
  await until(async () => (await p.evaluate(() => document.body.dataset.screen)) === 'home', 3000, `${method}: disconnected`);
  check((await p.locator('#house-sum').innerText()) === '1 of 2 measured. Next: Office.', `${method}: the list on Rooms`);
  if (method === 'usb') { await until(() => p.evaluate(() => window.fakeDevice.requests.at(-1).request === 0x00 && window.fakeDevice.requests.at(-1).value === 0), 3000, 'usb: Disconnect turns the CP2102 interface off'); checks++; }
  // Plug and go: the adapter plugged in again connects with no tap and no picker.
  await p.evaluate(async m => {
    const f = await window.fakesReady;
    if (m === 'usb') { window.fakeDevice = new f.FakeCp2102(); window.fakeNav.plug(window.fakeDevice); } else window.fakeNav.plug();
  }, method);
  await until(async () => (await p.locator('#device-name').innerText()) === 'RPLIDAR A1M8' && (await p.evaluate(() => document.body.dataset.screen)) === 'scan', 5000, `${method}: plugging in should connect`);
  await until(async () => (await p.locator('#toast').textContent()) === 'Connected to the lidar you plugged in.', 3000, `${method}: and say so`);
  checks++;
  await until(async () => parseFloat(await p.locator('#spin').innerText()) > 5, 5000, `${method}: the plugged-in lidar should spin`);
  await p.click('#disconnect');
  check(probs.length === 0, `${method}: problems ${probs}`);
  await c.close();
}

// ---------- batch C: fixing a plan by hand, furniture, the whole floor ----------
// Its own page at phone size with touch, with saved rooms put straight into storage: the two captures of an L-shaped
// bedroom (one from a spot in each leg, test/unit/helpers.mjs), the sample living room and kitchen.
{
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, serviceWorkers: 'block' });
  await c.addInitScript(() => { if (!localStorage.getItem('sweep.v1.settings')) localStorage.setItem('sweep.v1.settings', JSON.stringify({ units: 'ft', countdown: 0, seconds: 2 })); });
  const p = await c.newPage();
  const probs = [];
  watch(p, probs);
  const cdp = await c.newCDPSession(p);
  await p.goto(base);
  await p.evaluate(async () => {
    const { simulateLooks, SAMPLE_ROOMS } = await import('./js/sim.js');
    const { makePlan } = await import('./js/plan.js');
    const { encodeLook } = await import('./js/capture.js');
    const { L_ROOM, from } = await import('./test/unit/helpers.mjs');
    const index = [];
    const add = (id, name, spec, seed) => {
      const looks = simulateLooks(spec, { seconds: 2.5, seed });
      const plan = makePlan(looks);
      localStorage.setItem(`sweep.v1.room.${id}`, JSON.stringify({ id, name, created: Date.now(), updated: Date.now(), straighten: true, looks: looks.map(encodeLook) }));
      index.push({ id, name, updated: Date.now(), w: plan.box.w, h: plan.box.h, area: plan.area, outline: plan.outline });
    };
    add('legA', 'Bedroom', from(L_ROOM, L_ROOM.spots[0]), 9);
    add('legB', 'Bedroom, far end', from(L_ROOM, L_ROOM.spots[1]), 9);
    add('liv', 'Living room', { ...SAMPLE_ROOMS[0], person: [] }, 4);
    add('kit', 'Kitchen', { ...SAMPLE_ROOMS[1], person: [] }, 4);
    localStorage.setItem('sweep.v1.rooms', JSON.stringify(index));
  });
  await p.reload();
  const scr = () => p.evaluate(() => document.body.dataset.screen);
  const txt = sel => p.locator(sel).innerText();
  // a point in a drawing's metres, on the screen (the drawing scrolled into view first)
  const at = async (sel, q) => {
    await p.locator(sel).scrollIntoViewIfNeeded();
    return p.evaluate(([sel, q]) => {
      const svg = document.querySelector(`${sel} svg`);
      const [ox, oy, s] = svg.getAttribute('data-frame').split(',').map(Number);
      const r = svg.getBoundingClientRect(), k = r.width / svg.viewBox.baseVal.width;
      return [r.left + (ox + q[0] * s) * k, r.top + (oy - q[1] * s) * k];
    }, [sel, q]);
  };
  const touchDrag = async (a, b, steps = 10) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a[0], y: a[1] }] });
    for (let i = 1; i <= steps; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a[0] + ((b[0] - a[0]) * i) / steps, y: a[1] + ((b[1] - a[1]) * i) / steps }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const mouseDrag = async (a, b) => { await p.mouse.move(a[0], a[1]); await p.mouse.down(); for (let i = 1; i <= 10; i++) await p.mouse.move(a[0] + ((b[0] - a[0]) * i) / 10, a[1] + ((b[1] - a[1]) * i) / 10); await p.mouse.up(); };
  const plan = () => p.evaluate(() => { const pl = window.sweep.state.plan; return { edges: pl.edges.map(e => ({ a: e.a, b: e.b, kind: e.kind, len: e.len })), runs: pl.runs.map(r => ({ len: r.len, locked: r.locked || 0, a: r.a, b: r.b })), openings: pl.openings.map(o => ({ kind: o.kind, width: o.width, a: o.a, b: o.b })) }; });

  // ----- fixing the plan by hand -----
  await p.locator('#room-list a', { hasText: 'Living room' }).click();
  check(await scr() === 'plan', 'C: the living room’s plan');
  let pl = await plan();
  const doorK = pl.edges.reduce((best, e, k) => (e.kind === 'opening' && (best < 0 || e.len < pl.edges[best].len) ? k : best), -1);
  const de = pl.edges[doorK];
  const tapAt = await at('#plan-svg', [(de.a[0] + de.b[0]) / 2, (de.a[1] + de.b[1]) / 2]);
  await p.touchscreen.tap(tapAt[0], tapAt[1]);
  check(await p.locator('#fix-dlg').evaluate(d => d.open) && await p.inputValue('#fix-edge') === String(doorK), 'C: tapping a doorway on the drawing opens Fix the plan on that edge');
  check(await p.locator('#fix-mirror').isVisible() && !(await p.locator('#fix-width-f').isVisible()), 'C: an opening can be set as a door, window, wall, mirror or opening');
  await p.click('#fix-door');
  pl = await plan();
  check(pl.openings.filter(o => o.kind === 'door').length === 1 && await p.locator('#fixes li').count() === 1, 'C: the doorway is a door now, listed under Fixes');
  check((await p.locator('#plan-svg text').allTextContents()).some(t => / door$/.test(t)) && await p.locator('#plan-svg path[d*="A"]').count() >= 1, 'C: drawn as a door, with its swing');
  // a window put into a wall where it was tapped
  const wallK = pl.edges.reduce((best, e, k) => (e.kind === 'wall' && (best < 0 || e.len > pl.edges[best].len) ? k : best), -1);
  const we = pl.edges[wallK];
  const spot = [we.a[0] + (we.b[0] - we.a[0]) * 0.4, we.a[1] + (we.b[1] - we.a[1]) * 0.4];
  const wAt = await at('#plan-svg', spot);
  await p.touchscreen.tap(wAt[0], wAt[1]);
  check(await p.locator('#fix-width-f').isVisible() && !(await p.locator('#fix-mirror').isVisible()), 'C: on a wall, a door, window or opening goes in where it was tapped');
  await p.fill('#fix-width', "3'");
  await p.click('#fix-window');
  pl = await plan();
  const win = pl.openings.find(o => o.kind === 'window');
  check(win && Math.abs(win.width - 0.9144) < 0.002 && Math.hypot((win.a[0] + win.b[0]) / 2 - spot[0], (win.a[1] + win.b[1]) / 2 - spot[1]) < 0.06, `C: a 3′ window where it was tapped: ${JSON.stringify(win)}`);
  check(/Windows keep the baseboard under them/.test(await txt('#mat-note')), 'C: the materials say how windows count');
  // wall 1 locked to the tape: the plan stretches round it
  const sizeBefore = inches(await txt('#size'));
  await p.locator('#fix-open').click();
  const w1 = await p.evaluate(() => { const pl = window.sweep.state.plan; return pl.edges.indexOf(pl.runs[0].edges[0]); });
  await p.selectOption('#fix-edge', String(w1));
  check((await txt('#fix-lock-h')) === 'Lock wall 1 to the tape', 'C: Lock wall 1 to the tape');
  await p.fill('#fix-len', `${sizeBefore[0] + 3}"`);
  await p.click('#fix-lock');
  const sizeAfter = inches(await txt('#size'));
  check(sizeAfter[0] === sizeBefore[0] + 3 && sizeAfter[1] === sizeBefore[1], `C: wall 1 locked 3″ longer, the room with it: ${sizeBefore} to ${sizeAfter}`);
  check((await txt('#walls li:first-child')).includes('locked to your tape'), 'C: the walls list says it’s locked');
  await p.click('#walls li:first-child button');
  check(/locked to your tape/.test(await txt('#cal-result')) && await p.isDisabled('#cal-apply'), 'C: a locked wall can’t check the lidar');
  await p.click('#calibrate button[value="cancel"]');
  await p.click('#fix-undo');
  check(inches(await txt('#size'))[0] === sizeBefore[0] && await p.locator('#fixes li').count() === 2, 'C: Undo takes the lock off');
  await p.reload();
  await p.locator('#room-list a', { hasText: 'Living room' }).click();
  check(await p.locator('#fixes li').count() === 2 && (await plan()).openings.some(o => o.kind === 'window'), 'C: the fixes are kept with the room');

  // ----- furniture on the plan -----
  check(await p.evaluate(() => getComputedStyle(document.getElementById('plan-svg')).touchAction) === 'pan-y pinch-zoom', 'C: a finger on the drawing still scrolls the page');
  await p.click('#plan-piece-add');
  await p.locator('#piece-presets button', { hasText: 'Queen bed' }).click();
  check(await p.locator('#plan-pieces li').count() === 1 && await p.locator('#plan-piece-clear dt').count() === 4, 'C: a queen bed, with the space on its four sides');
  check(await p.evaluate(() => getComputedStyle(document.getElementById('plan-svg')).touchAction) === 'none', 'C: picked up, a finger drags it');
  const piece = () => p.evaluate(() => ({ ...window.sweep.state.room.furniture[0] }));
  const bed0 = await piece();
  // dragged by touch toward the top wall: it settles against it
  const top = await p.evaluate(() => Math.max(...window.sweep.state.plan.outline.map(q => q[1])));
  const from = await at('#plan-svg', [bed0.x, bed0.y]);
  const to = await at('#plan-svg', [bed0.x + 0.3, top - bed0.d / 2 - 0.02]);
  await touchDrag(from, to);
  const bed1 = await piece();
  check(Math.abs(bed1.y + bed1.d / 2 - top) < 0.01 && Math.abs(bed1.x - bed0.x - 0.3) < 0.08, `C: dragged by touch and settled against the top wall: ${JSON.stringify(bed1)}`);
  check(/^against the wall$/.test(await p.locator('#plan-piece-clear dd').nth(2).innerText()), 'C: its back is against the wall');
  check((await p.locator('#plan-svg text').allTextContents()).filter(t => /^\d+′ \d+″$/.test(t)).length >= 6, 'C: the clear space drawn as figures');
  // keys: an inch left, then a quarter turn
  await p.focus('#plan-svg');
  await p.keyboard.press('ArrowLeft');
  await p.keyboard.press('r');
  const bed2 = await piece();
  check(Math.abs(bed2.x - (bed1.x - 0.0254)) < 0.001 && bed2.rot === 90, 'C: arrow keys move it, R turns it');
  // let go, then a mouse drags it straight away
  await p.keyboard.press('Escape');
  check(await p.evaluate(() => getComputedStyle(document.getElementById('plan-svg')).touchAction) === 'pan-y pinch-zoom', 'C: put down, the page scrolls again');
  const m0 = await at('#plan-svg', [bed2.x, bed2.y]);
  await mouseDrag(m0, [m0[0] - 20, m0[1] + 30]);
  const bed3 = await piece();
  check(Math.abs(bed3.x - bed2.x) > 0.1 && Math.abs(bed3.y - bed2.y) > 0.1, 'C: a mouse drags a piece without picking it up first');
  check(await p.evaluate(() => JSON.parse(localStorage.getItem('sweep.v1.room.liv')).furniture[0].name) === 'Queen bed', 'C: furniture saved with the room');
  // the side of the screen: clear of Android's back gesture, and a Back mid-drag is a slip
  const box = await p.locator('#plan-svg').boundingBox();
  check(box.x >= 24 && box.x + box.width <= 390 - 24, `C: the drawing stands 24 px clear of the screen’s sides: ${box.x.toFixed(1)}`);
  check(await p.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorX) === 'none', 'C: no sideways overscroll');
  await p.evaluate(() => { const el = document.getElementById('plan-svg'); el.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, bubbles: true })); el.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 9, bubbles: true })); });
  await p.goBack().catch(() => {});
  check(await scr() === 'plan', 'C: a Back just after a touch was taken away keeps the plan');
  await p.waitForTimeout(1300);
  check(await p.evaluate(() => !history.state?.__edgeGuard), 'C: and afterwards no extra history entry is left');
  check(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'C: the plan with fixes and furniture fits a phone');
  await p.click('#plan-back');

  // ----- the whole floor -----
  check(await p.locator('#floors-sec').isVisible(), 'C: Floor plans on Rooms');
  await p.click('#floor-new');
  check(await scr() === 'floor' && await p.inputValue('#floor-name') === 'Floor plan', 'C: a new floor plan');
  await p.locator('#floor-add button', { hasText: 'Bedroom, far end' }).click();
  await p.locator('#floor-add button', { hasText: /^\+ Bedroom$/ }).click();
  check(await p.locator('#floor-rooms li').count() === 2, 'C: two rooms on it');
  // the far end, where the L says it goes, is off to the left of where it was put: drag it there
  const want = await p.evaluate(async () => {
    const { truePlacement, L_ROOM } = await import('./test/unit/helpers.mjs');
    const f = JSON.parse(localStorage.getItem('sweep.v1.floors'))[0];
    const a = f.rooms.find(r => r.id === 'legA'), b = f.rooms.find(r => r.id === 'legB');
    const pa = window.sweep.planFor('legA').plan, pb = window.sweep.planFor('legB').plan;
    const ta = truePlacement(pa, L_ROOM.spots[0]), tb = truePlacement(pb, L_ROOM.spots[1]);
    // where B belongs, given where A is: the same offset as in the room's frame
    return { a, b, target: { x: a.x + tb.x - ta.x, y: a.y + tb.y - ta.y, rot: tb.rot }, rotOk: a.rot === ta.rot && b.rot === tb.rot };
  });
  check(want.rotOk, 'C: both captures were added the way they face');
  const bMid = await p.evaluate(() => { const { plan } = window.sweep.planFor('legB'); return [(plan.box.minx + plan.box.maxx) / 2, (plan.box.miny + plan.box.maxy) / 2]; });
  const fromB = await at('#floor-svg', [bMid[0] + want.b.x, bMid[1] + want.b.y]);
  const toB = await at('#floor-svg', [bMid[0] + want.target.x + 0.12, bMid[1] + want.target.y - 0.09]); // a little off: the snap finishes it
  await p.touchscreen.tap(fromB[0], fromB[1]); // pick it up
  check((await txt('#floor-picked')) === 'Bedroom, far end', 'C: tapping a room picks it up');
  await touchDrag(fromB, toB, 14);
  await until(async () => /overlap, so they’re drawn as one room/.test(await p.locator('#toast').textContent()), 3000, 'C: the two captures said to be one room');
  checks++;
  const floorNow = () => p.evaluate(async () => {
    const { floorModel } = await import('./js/floor-ui.js');
    const f = JSON.parse(localStorage.getItem('sweep.v1.floors'))[0];
    const m = floorModel(f, window.sweep.planFor);
    return { f, merged: m.merged.map(g => ({ area: g.plan.area, w: g.plan.box.w, h: g.plan.box.h, runs: g.plan.runs.length, parts: g.parts.length })), fig: m.figures };
  });
  let fl = await floorNow();
  const lb = fl.f.rooms.find(r => r.id === 'legB');
  check(Math.abs(lb.x - want.target.x) < 0.03 && Math.abs(lb.y - want.target.y) < 0.03, `C: snapped into line with the other capture’s walls: ${lb.x.toFixed(3)}, ${lb.y.toFixed(3)} against ${want.target.x.toFixed(3)}, ${want.target.y.toFixed(3)}`);
  check(fl.merged.length === 1 && fl.merged[0].runs === 6 && Math.abs(fl.merged[0].area - 27.43) < 0.28, `C: one L-shaped room of the true area, 27.43 m²: ${JSON.stringify(fl.merged)}`);
  check(/drawn as one room with Bedroom/.test(await txt('#floor-rooms')), 'C: the list says the two are one room');
  // the living room, joined at its door to the bedroom's: two doorways of different widths, said so
  await p.locator('#floor-add button', { hasText: 'Living room' }).click();
  const narrowest = async sel => {
    const opts = await p.locator(`${sel} option`).evaluateAll(os => os.map(o => [o.value, o.textContent]));
    const len = t => { const m = t.match(/(\d+)′ (\d+)″$/); return +m[1] * 12 + +m[2]; };
    await p.selectOption(sel, opts.reduce((a, b) => (len(b[1]) < len(a[1]) ? b : a))[0]);
  };
  await narrowest('#join-a');
  await narrowest('#join-b');
  await p.click('#join');
  check(/^Joined at the doorway\. The two doorways differ by \d″: check it’s the same one\.$/.test(await p.locator('#toast').textContent()), `C: joined, and the widths differ: ${await p.locator('#toast').textContent()}`);
  fl = await floorNow();
  const lv = fl.f.rooms.find(r => r.id === 'liv');
  check(lv.rot === 180 && fl.merged.length === 2, `C: turned to face the bedroom’s door: ${lv.rot}`);
  check(await p.locator('#floor-svg circle').count() >= 4, 'C: the doorways that can be joined, as dots');
  const dds = await p.locator('#floor-figures dd').allInnerTexts();
  check(/across the rooms$/.test(dds[0]) && /^\d+ sq ft$/.test(dds[1]) && /^\d+ sq ft$/.test(dds[2]) && parseInt(dds[2]) > parseInt(dds[1]), `C: the floor’s figures: ${dds}`);
  check(Math.abs(parseInt(dds[1]) - Math.round((fl.merged[0].area + fl.merged[1].area) / 0.09290304)) <= 1, 'C: inside the walls is the rooms’ areas added up');
  check(/public record/.test(await txt('#floor-estimate')), 'C: the estimate says a listing uses the public record');
  // keys move the room picked
  const lx = lv.x;
  await p.focus('#floor-svg');
  await p.keyboard.press('ArrowLeft');
  check(Math.abs((await floorNow()).f.rooms.find(r => r.id === 'liv').x - (lx - 0.0254)) < 0.001, 'C: an arrow key moves the room picked by an inch');
  await p.keyboard.press('ArrowRight');
  // furniture on the floor goes with the room it's in
  await p.locator('#floor-rooms li button', { hasText: /^Bedroom\b/ }).first().click();
  await p.click('#floor-piece-add');
  await p.locator('#piece-presets button', { hasText: 'Dresser' }).click();
  check(await p.evaluate(() => (JSON.parse(localStorage.getItem('sweep.v1.room.legA')).furniture || []).concat(JSON.parse(localStorage.getItem('sweep.v1.room.legB')).furniture || []).some(f => f.name === 'Dresser')), 'C: a dresser added on the floor is kept with the bedroom');
  check(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'C: the floor fits a phone');
  // exports
  const dlC = async sel => { const [d] = await Promise.all([p.waitForEvent('download'), p.click(sel)]); return { name: d.suggestedFilename(), body: await readFile(await d.path()) }; };
  const fpng = await dlC('#floor-png');
  check(fpng.name === 'floor-plan.png' && fpng.body.subarray(1, 4).toString() === 'PNG' && fpng.body.readUInt32BE(16) === 1600, 'C: the floor as an image');
  const fsvg = (await dlC('#floor-svgx')).body.toString();
  check(fsvg.includes('Living room') && fsvg.includes('Bedroom') && fsvg.includes('to the outside walls (estimate)') && fsvg.includes('@font-face'), 'C: the floor as a drawing, with the estimate labelled');
  const fdxf = (await dlC('#floor-dxf')).body.toString();
  check((fdxf.match(/\r\nOUTLINE\r\n66\r\n/g) || []).length === 2 && fdxf.includes('DOORS') && fdxf.includes('FURNITURE'), 'C: the floor as a DXF, one outline a room');
  await p.click('#floor-sheet');
  check(await scr() === 'sheet' && (await txt('#sheet-back')) === 'Floor' && /^2 rooms at /.test(await txt('#sheet-scale')), 'C: the floor on the sheet');
  const st = await p.locator('#sheet-page svg text').allTextContents();
  check(st.includes('Living room') && st.includes('Bedroom') && st.some(t => /public record/.test(t)), 'C: the sheet names the rooms and labels the estimate');
  const spdf = (await dlC('#sheet-pdf')).body.toString('latin1');
  check(spdf.startsWith('%PDF-1.4') && /\/Count 1 /.test(spdf) && spdf.includes('(Living room) Tj'), 'C: the floor’s sheet as a one-page PDF');
  await p.click('#sheet-back');
  check(await scr() === 'floor', 'C: back from the sheet to the floor');
  // kept: on Rooms after a reload, with its drawing
  await p.reload();
  check(await p.locator('#floor-list li').count() === 1 && await p.locator('#floor-list svg polygon').count() === 3, 'C: the floor is kept, listed with a drawing of its rooms');
  await p.locator('#floor-list a').click();
  check(await scr() === 'floor' && await p.locator('#floor-rooms li').count() === 3, 'C: and opens again');
  // review: a 40-character name with no spaces (the most a link keeps) pushed the floor's list and the toast off a phone
  await p.evaluate(() => {
    const rec = JSON.parse(localStorage.getItem('sweep.v1.room.liv'));
    rec.name = 'Livingroomwithfireplaceandbaywindowseats';
    localStorage.setItem('sweep.v1.room.liv', JSON.stringify(rec));
    localStorage.setItem('sweep.v1.rooms', JSON.stringify(JSON.parse(localStorage.getItem('sweep.v1.rooms')).map(r => (r.id === 'liv' ? { ...r, name: rec.name } : r))));
  });
  await p.reload();
  check(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'C: a long unbroken name on Rooms fits a phone');
  await p.locator('#floor-list a').click();
  await p.locator('#floor-rooms button', { hasText: 'Livingroomwith' }).click();
  await p.click('#floor-remove');
  check(/Livingroomwith/.test(await txt('#toast')) && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'C: and on the floor, toast included');
  check(probs.length === 0, `C: problems ${probs}`);
  await c.close();
}

// ---------- the house kit's checks ----------
// Fits a phone: nothing scrolls sideways.
assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'the page scrolls sideways on a phone');

// Works offline once it has been opened. The server goes down as well as the browser: in some Chromium builds the
// browser's offline switch alone doesn't stop the service worker's own requests, and this passed with no copy at all.
await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 10000 });
const title = await page.title();
net = 'down';
await ctx.setOffline(true);
await page.reload();
assert.equal(await page.title(), title, 'the page did not open offline');
// And the sample room works offline.
await page.click('#demo');
await until(async () => (await page.locator('#device-name').innerText()) === 'RPLIDAR A1M8', 3000, 'the sample room should run offline');
await page.click('#disconnect');
await ctx.setOffline(false);

// On a connection that's up but not answering, it opens from the copy too, after the worker's few seconds' wait for
// the network: the page and every file it loads (were any of them left waiting on the network, it wouldn't open).
net = 'stalled';
const t0 = Date.now();
await page.reload({ timeout: 10000 }).catch(() => {});
const took = Date.now() - t0;
assert.ok(took < 8000, `the page took ${took} ms to open on a stalled connection`);
assert.equal(await page.title(), title, 'the page did not open on a stalled connection');
net = 'up';
for (const [req, res] of held.splice(0)) serve(req, res);

// A new release: every file in the new copy comes from the server, though the browser still has its own copies of
// the old ones for ten minutes. (The next release changes index.html, and so FILES in sw.js, as a real one does.)
release = true;
await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
await until(() => page.evaluate(async () => !!(await (await caches.match('index.html'))?.text())?.includes('<!-- the next release -->')),
  10000, "the new release's offline copy kept the old index.html");
release = false;

assert.deepEqual(problems.filter(p => !p.startsWith('failed:')), [], 'problems while using it');
await browser.close();
server.close();

// sw.js changes whenever a file it keeps does, so a release replaces the whole offline copy at once: FILES in sw.js is
// a fingerprint of every file in SHELL (sha1 of each, in the list's order, an address like './' read as its
// index.html; the first 8 hex of the sha1 of those).
const sw = await readFile(join(root, 'sw.js'), 'utf8');
const shell = [...sw.match(/SHELL = \[([^\]]*)\]/)[1].replace(/\/\/.*/g, '').matchAll(/'([^']*)'/g)].map(m => m[1]);
const all = createHash('sha1');
for (const f of shell) all.update(createHash('sha1').update(await readFile(join(root, f.endsWith('/') ? f + 'index.html' : f))).digest());
const files = all.digest('hex').slice(0, 8);
assert.equal(sw.match(/const FILES = '([0-9a-f]*)'/)?.[1], files, `a file sw.js keeps for offline has changed: set FILES in sw.js to '${files}'`);
console.log(`all good: ${checks} checks in the browser, then offline, a stalled connection, a new release and FILES`);
