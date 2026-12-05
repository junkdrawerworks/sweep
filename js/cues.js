// A tone and a buzz when a look starts and when it's done, so you can step out of the room, or crouch below the beam
// facing away, and still know. The tone is WebAudio; the buzz is navigator.vibrate, on phones that have one (computers
// ignore it, which the tone covers). A browser lets a page make sound only once someone has tapped it, so prime() runs
// on the tap that starts a capture, and the tones after the countdown play from that.

export const CUES = {
  start: { tones: [[880, 0.14]], buzz: [180] },
  end: { tones: [[660, 0.12], [990, 0.2]], buzz: [90, 70, 90] },
  fail: { tones: [[440, 0.18], [330, 0.32]], buzz: [400] },
};

export function makeCues(env = globalThis) {
  const AC = env.AudioContext || env.webkitAudioContext;
  let ctx = null;
  return {
    get audio() { return ctx; },
    // From a tap: make the audio context (or wake it) while the browser allows it.
    prime() {
      if (!AC) return;
      try {
        if (!ctx) ctx = new AC();
        if (ctx.state === 'suspended') ctx.resume?.().catch?.(() => {});
      } catch { ctx = null; }
    },
    play(kind) {
      const cue = CUES[kind];
      if (!cue) return;
      try { env.navigator?.vibrate?.(cue.buzz); } catch { /* no buzz here */ }
      if (!ctx) return;
      try {
        let t = ctx.currentTime + 0.02;
        for (const [freq, dur] of cue.tones) {
          const osc = ctx.createOscillator(), gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.value = freq;
          gain.gain.setValueAtTime(0.0001, t);
          gain.gain.exponentialRampToValueAtTime(0.5, t + 0.012);
          gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(t);
          osc.stop(t + dur + 0.02);
          t += dur + 0.06;
        }
      } catch { /* no sound here */ }
    },
  };
}
