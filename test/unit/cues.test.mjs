// The tone and the buzz: which tones and buzzes each cue makes, sound only after a tap has primed it, and nothing
// breaks where a device has no sound or no buzz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCues, CUES } from '../../js/cues.js';
import { fakeAudio } from './fakes.mjs';

test('each cue: its tones, in order, and its buzz', () => {
  const log = [];
  const env = { AudioContext: fakeAudio(log), navigator: { vibrate: p => log.push(`buzz ${p}`) } };
  const cues = makeCues(env);
  cues.prime();
  cues.play('start');
  cues.play('end');
  cues.play('fail');
  assert.deepEqual(log, [
    'context',
    'buzz 180', 'tone 880 at 1.02',
    'buzz 90,70,90', 'tone 660 at 1.02', 'tone 990 at 1.20',
    'buzz 400', 'tone 440 at 1.02', 'tone 330 at 1.26',
  ]);
  assert.deepEqual(Object.keys(CUES), ['start', 'end', 'fail']);
});

test('no sound until a tap has primed it; the buzz doesn’t need one', () => {
  const log = [];
  const cues = makeCues({ AudioContext: fakeAudio(log), navigator: { vibrate: p => log.push(`buzz ${p}`) } });
  cues.play('start');
  assert.deepEqual(log, ['buzz 180']);
});

test('a context the browser started suspended is woken by the tap', () => {
  const log = [];
  const cues = makeCues({ AudioContext: fakeAudio(log, { state: 'suspended' }), navigator: {} });
  cues.prime();
  assert.deepEqual(log, ['context', 'resume']);
});

test('no audio, no buzz, or audio that throws: nothing breaks', () => {
  makeCues({ navigator: {} }).play('start');
  const silent = makeCues({});
  silent.prime();
  silent.play('end');
  const throws = makeCues({ AudioContext: class { constructor() { throw new Error('not allowed'); } }, navigator: { vibrate() { throw new Error('no'); } } });
  throws.prime();
  throws.play('fail');
  assert.equal(throws.audio, null);
  makeCues({}).play('nonsense');
});
