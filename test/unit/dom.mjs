// A stand-in for the page, so app.js runs in node: elements by id, events, dialogs, storage, and the navigator
// properties the app reads. loadApp() gives a fresh copy of the app each time (app.js is imported with a new query).
import { SimLidar, SAMPLE_ROOMS } from '../../js/sim.js';

export const wait = ms => new Promise(r => setTimeout(r, ms));
export async function until(ok, ms, what) {
  for (const end = Date.now() + ms; !(await ok());) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await wait(20);
  }
}

// localStorage with Chrome's way of failing when full (a QuotaExceededError).
export class Storage {
  constructor(limit = 5_242_880) { this.m = new Map(); this.limit = limit; }
  used(except) { let s = 0; for (const [k, v] of this.m) if (k !== except) s += k.length + v.length; return s; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) {
    v = String(v);
    if (this.used(k) + k.length + v.length > this.limit) { const e = new Error('quota'); e.name = 'QuotaExceededError'; e.code = 22; throw e; }
    this.m.set(k, v);
  }
  removeItem(k) { this.m.delete(k); }
  key(i) { return [...this.m.keys()][i] ?? null; }
  get length() { return this.m.size; }
}

class El {
  constructor(id = null, tag = 'div') {
    this.id = id; this.tagName = tag.toUpperCase();
    this.listeners = {}; this.dataset = {}; this.attrs = {}; this.children = []; this.style = {};
    this.hidden = false; this.disabled = false; this.checked = false; this.open = false;
    this.textContent = ''; this._html = ''; this.value = ''; this.returnValue = ''; this.files = [];
    this.width = 0; this.height = 0; this.clientWidth = 360;
    this.classList = { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); }, toggle() {} };
  }
  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = String(v); this.children = []; }
  addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }
  removeEventListener(t, fn) { this.listeners[t] = (this.listeners[t] || []).filter(f => f !== fn); }
  emit(t, ev = {}) {
    const e = { type: t, target: this, currentTarget: this, preventDefault() {}, ...ev };
    return Promise.all((this.listeners[t] || []).map(fn => fn(e)));
  }
  click() { return this.disabled ? Promise.resolve() : this.emit('click'); }
  showModal() { this.open = true; }
  close(v) { this.open = false; if (v !== undefined) this.returnValue = v; return this.emit('close'); }
  focus() {} blur() {} remove() {}
  getContext() { return new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {} })), set: (t, k, v) => { t[k] = v; return true; } }); }
  getBoundingClientRect() { return { width: 360, height: 360, top: 0, left: 0 }; }
  querySelector() { const e = new El(); this.children.push(e); return e; }
  querySelectorAll() { return []; }
  append(...c) { this.children.push(...c); }
  appendChild(c) { this.children.push(c); return c; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
}

function setNav(k, v) { Object.defineProperty(globalThis.navigator, k, { value: v, configurable: true, writable: true }); }

let copies = 0;
// opts: { storage, settings, ua, usb, serial, wakeLock, vibrate, clipboard, share, canShare, AudioContext, hash }
export async function loadApp(opts = {}) {
  const els = new Map();
  const $ = id => { if (!els.has(id)) els.set(id, new El(id)); return els.get(id); };
  for (const s of ['scan', 'plan']) $(s).hidden = true;
  const scanBack = new El('scan-back', 'button'); scanBack.dataset.go = 'home'; scanBack.textContent = 'Rooms';
  const planBack = $('plan-back'); planBack.dataset.go = 'home'; planBack.textContent = 'Rooms';
  const units = ['ft', 'm'].map(v => { const e = new El(`units-${v}`, 'input'); e.value = v; return e; });
  const exportsEls = ['png', 'svg', 'dxf', 'share'].map(k => { const e = k === 'share' ? $('share') : new El(`export-${k}`, 'button'); e.dataset.export = k; return e; });
  const docListeners = {};
  const document = {
    getElementById: $,
    querySelectorAll(sel) {
      if (sel === '.screen') return ['home', 'scan', 'plan', 'sheet', 'shared', 'floor'].map($);
      if (sel === '[data-go]') return [scanBack, planBack];
      if (sel.startsWith('input[name="units"]')) return units;
      if (sel === '[data-export]') return exportsEls;
      return [];
    },
    documentElement: { dataset: {} },
    body: { dataset: {}, append() {} },
    createElement: tag => new El(null, tag),
    activeElement: null,
    visibilityState: 'visible',
    hidden: false,
    fonts: { ready: Promise.resolve() },
    addEventListener(t, fn) { (docListeners[t] ||= []).push(fn); },
    removeEventListener(t, fn) { docListeners[t] = (docListeners[t] || []).filter(f => f !== fn); },
    emit(t) { return Promise.all((docListeners[t] || []).map(fn => fn({ type: t, target: document }))); },
  };
  const winListeners = {};
  Object.assign(globalThis, {
    document,
    window: globalThis,
    localStorage: opts.storage || new Storage(),
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    scrollTo() {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
    devicePixelRatio: 1,
    location: { protocol: 'file:', hash: opts.hash || '', pathname: '/', search: '', origin: 'null' },
    history: { calls: [], replaceState(...a) { this.calls.push(a); globalThis.location.hash = ''; } },
    AudioContext: opts.AudioContext,
    addEventListener(t, fn) { (winListeners[t] ||= []).push(fn); },
    removeEventListener(t, fn) { winListeners[t] = (winListeners[t] || []).filter(f => f !== fn); },
  });
  if (opts.settings) localStorage.setItem('sweep.v1.settings', JSON.stringify(opts.settings));
  setNav('userAgent', opts.ua || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/142');
  setNav('language', 'en-US');
  for (const k of ['usb', 'serial', 'wakeLock', 'vibrate', 'clipboard', 'share', 'canShare']) {
    if (opts[k]) setNav(k, opts[k]);
    else delete globalThis.navigator[k];
  }
  await import(`../../js/app.js?copy=${++copies}`);
  const app = globalThis.sweep;
  const screen = () => document.body.dataset.screen;
  const toast = () => $('toast').textContent;
  // Leave nothing running, pass or fail: a capture's timers, the lidar and its clock.
  async function cleanup(...devices) {
    const c = app.state.capture;
    if (c) { clearInterval(c.timer); clearTimeout(c.stall); app.state.capture = null; }
    const l = app.state.lidar;
    app.state.lidar = null;
    if (l) { l.onClose = null; try { await l.close(); } catch { /* gone */ } }
    for (const d of devices) { try { d.stop(); } catch { /* fine */ } }
    await wait(20);
  }
  return { app, $, document, scanBack, planBack, screen, toast, cleanup, winListeners };
}

// The sample room through the demo button, with its simulated lidar handed back so a test can misbehave it.
export async function startSample(h) {
  await h.$('demo').click();
  await until(() => h.app.state.lidar && h.app.state.lidar.scanning, 3000, 'the sample room should connect and scan');
  return h.app.state.lidar.t.sim;
}

export { SimLidar, SAMPLE_ROOMS };
