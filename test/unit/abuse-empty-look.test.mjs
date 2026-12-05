// Abuse: a capture in which nothing usable comes back. Here everything is 5 cm away (the lidar boxed up, under a
// cloth, or a hand round the turret); the same happens with nothing inside 12 m (outdoors) or a dead laser.
// plan.js drops everything under 15 cm (SETTINGS.minRange), so the look has no points left.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, startSample, until, wait } from './dom.mjs';

test('a look with nothing in range says so, and offers no empty room to save', async () => {
  const h = await loadApp({ settings: { countdown: 0, seconds: 2, units: 'ft' } });
  try {
    const sim = await startSample(h);
    sim.measure = () => [40, 0.05]; // every return 5 cm away
    await wait(300);
    await h.$('capture').click();
    await until(() => !h.app.state.capture, 8000, 'the capture should end');
    await wait(100);
    const onPlan = h.screen() === 'plan';
    const offered = onPlan && !h.$('save').disabled && !h.$('save').hidden;
    const said = `${h.toast()} ${h.$('notice').innerHTML}`;
    assert.ok(!offered,
      `the plan screen offers "Save room" for a room of ${h.$('size').textContent}, ${h.$('area').textContent}; notice: ${h.$('notice').innerHTML}`);
    assert.match(said, /nothing|covered|no (usable )?(points|returns)|too close/i, `what Mark is told: ${said}`);
  } finally { await h.cleanup(); }
});
