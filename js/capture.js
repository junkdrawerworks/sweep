// From a stream of measurements to revolutions, and from revolutions to a "look": everything the lidar saw from
// one spot in a few seconds. A room is one or more looks from the same spot.

export class Revolutions {
  constructor(onRevolution) {
    this.onRevolution = onRevolution;
    this.cur = null;
    this.starts = []; // timestamps of recent revolution starts
    this.counts = []; // [time, samples] for the samples-per-second figure
    this.last = null; // the last completed revolution
    this.angle = 0; // the newest measurement's angle, for the beam on the live view
  }

  push(nodes, now = Date.now()) {
    this.counts.push([now, nodes.length]);
    while (this.counts.length && now - this.counts[0][0] > 2000) this.counts.shift();
    for (const n of nodes) {
      // How far the head has turned through this revolution: steps of up to 45 degrees count (a few measurements lost
      // still turn it), a jump further than that is a misread and doesn't.
      const step = this.prev === undefined ? 0 : ((n.q6 - this.prev + 23040) % 23040) / 64;
      if (this.cur && step <= 45) this.cur.swept += step;
      this.prev = n.q6;
      // A start flag begins a revolution only once this one has gone most of the way round, where the angle carries on
      // from the measurement before, and near where the last turn began. A misread one would split a turn in two (a
      // byte read late through a stretch with nothing in range, which js/protocol.js stops, or a lost flags byte,
      // which leaves a real angle with made-up flags), and a look of part-turns needs each surface in more of its
      // "turns" before it counts as steady. A turn that has gone well past a full one takes the next flag regardless.
      const a = n.q6 / 64;
      const nearZero = this.zero === undefined || Math.abs(((a - this.zero + 540) % 360) - 180) <= 20;
      if (n.start && (!this.cur || (this.cur.swept >= 270 && step <= 20 && nearZero) || this.cur.swept >= 400)) {
        if (this.cur && this.cur.q6.length >= 30) this.finish(this.cur);
        this.cur = { t: now, q6: [], q2: [], q: [], swept: 0 };
        this.zero = a;
        this.starts.push(now);
        while (this.starts.length > 12) this.starts.shift();
      }
      if (!this.cur) continue; // wait for the first full revolution
      if (n.passes) this.cur.passes = n.passes; // express scan (js/express.js, PASSES)
      this.cur.q6.push(n.q6);
      this.cur.q2.push(n.q2);
      this.cur.q.push(n.quality);
      this.angle = n.q6 / 64;
    }
  }

  finish(rev) {
    this.last = rev;
    if (this.onRevolution) this.onRevolution(rev);
  }

  get hz() {
    const s = this.starts;
    if (s.length < 3) return 0;
    return (s.length - 1) / ((s[s.length - 1] - s[0]) / 1000);
  }

  get sps() {
    const c = this.counts;
    if (c.length < 2) return 0;
    const span = (c[c.length - 1][0] - c[0][0]) / 1000;
    if (span <= 0) return 0;
    return c.slice(1).reduce((s, x) => s + x[1], 0) / span;
  }
}

// A look from completed revolutions: valid measurements only (quality above 0, a distance), angles in 1/64 degree
// and distances in 1/4 mm as the lidar sent them, and where each revolution starts. From the express scan it also
// says how many passes each turn counts as (js/express.js, PASSES).
export function makeLook(revs, extra = {}) {
  const passes = revs.reduce((m, r) => Math.max(m, r.passes || 1), 1);
  if (passes > 1) extra = { passes, ...extra };
  let n = 0;
  for (const r of revs) for (let i = 0; i < r.q6.length; i++) if (r.q[i] > 0 && r.q2[i] > 0) n++;
  const q6 = new Uint16Array(n), q2 = new Uint16Array(n), starts = [];
  let k = 0;
  for (const r of revs) {
    starts.push(k);
    for (let i = 0; i < r.q6.length; i++) {
      if (r.q[i] > 0 && r.q2[i] > 0) { q6[k] = r.q6[i]; q2[k] = r.q2[i]; k++; }
    }
  }
  return { at: Date.now(), revs: revs.length, q6, q2, starts, ...extra };
}

function toB64(u16) {
  const bytes = new Uint8Array(u16.length * 2);
  for (let i = 0; i < u16.length; i++) { bytes[2 * i] = u16[i] & 0xff; bytes[2 * i + 1] = u16[i] >> 8; }
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromB64(b64) {
  const s = atob(b64);
  const u16 = new Uint16Array(s.length >> 1);
  for (let i = 0; i < u16.length; i++) u16[i] = s.charCodeAt(2 * i) | (s.charCodeAt(2 * i + 1) << 8);
  return u16;
}

export function encodeLook(look) {
  return { at: look.at, revs: look.revs, hz: look.hz ? Math.round(look.hz * 100) / 100 : undefined, a: toB64(look.q6), d: toB64(look.q2), s: look.starts, p: look.passes > 1 ? look.passes : undefined };
}

export function decodeLook(o) {
  const look = { at: o.at, revs: o.revs, hz: o.hz, q6: fromB64(o.a), q2: fromB64(o.d), starts: o.s };
  if (o.p > 1) look.passes = Math.round(o.p);
  if (look.q6.length !== look.q2.length) throw new Error('a look whose angles and distances do not match');
  return mendTurns(look);
}

// A look saved before misread start flags were caught (js/protocol.js, Revolutions above) can have its turns split
// in two at a misread measurement: the turn before it stops short, and the "turn" after it starts with one stray
// measurement near 0 degrees and then carries on where the last one stopped. Mended, the stray measurements go and
// a turn begins only where the head passed the angle its real turns begin at. A look whose turns all begin where the
// last one ended comes back as it was.
export function mendTurns(look) {
  const s = look.starts, n = look.q6.length;
  if (look.passes > 1 || !s || s.length < 3) return look;
  const A = i => look.q6[i] / 64;
  const fwd = (x, y) => { const d = (y - x + 360) % 360; return d > 355 ? 0 : d; }; // a little back is jitter
  const ends = s.map((b, k) => (k + 1 < s.length ? s[k + 1] : n) - 1);
  const split = s.some((b, k) => k > 0 && b <= ends[k] && fwd(A(b - 1), A(b)) > 20);
  if (!split) return look;
  // where real turns begin: just before the earliest start of the fuller turns
  const size = s.map((b, k) => ends[k] - b + 1);
  const big = Math.max(...size);
  const firsts = s.filter((b, k) => size[k] >= 0.7 * big).map(A);
  const ref = firsts[0];
  const begin = (ref + Math.min(...firsts.map(a => ((a - ref + 540) % 360) - 180)) - 1 + 360) % 360;
  // a stray measurement: turning from the last one to it and on to the next goes further round than a whole turn
  const keep = [];
  for (let i = 0; i < n; i++) {
    if (keep.length && i + 1 < n) {
      const p = A(keep.at(-1));
      if (fwd(p, A(i)) + fwd(A(i), A(i + 1)) > 360) continue;
    }
    keep.push(i);
  }
  const starts = [0];
  for (let k = 1; k < keep.length; k++) {
    const p = A(keep[k - 1]), d = fwd(p, begin);
    if (d > 0 && d <= fwd(p, A(keep[k]))) starts.push(k);
  }
  return {
    ...look,
    q6: Uint16Array.from(keep, i => look.q6[i]),
    q2: Uint16Array.from(keep, i => look.q2[i]),
    starts,
    revs: starts.length,
    hz: look.hz && look.revs ? look.hz * (starts.length / look.revs) : look.hz,
  };
}

// Every measurement of a look as angle in degrees, distance in metres, and which revolution it came from. An express
// look's turns are each dealt into `passes` passes, numbered rev × passes + the pass.
export function lookPoints(look, correction = 1) {
  const out = [];
  const s = look.starts;
  const k = look.passes > 1 ? look.passes : 1;
  let rev = 0;
  for (let i = 0; i < look.q6.length; i++) {
    while (rev + 1 < s.length && i >= s[rev + 1]) rev++;
    out.push({ a: look.q6[i] / 64, r: (look.q2[i] / 4000) * correction, rev: k > 1 ? rev * k + ((i - s[rev]) % k) : rev });
  }
  return out;
}
