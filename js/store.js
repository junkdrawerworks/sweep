// Rooms and settings, kept in this browser. Every key starts with "sweep.".

import { defaultUnits } from './units.js';

const INDEX = 'sweep.v1.rooms';
const ROOM = id => `sweep.v1.room.${id}`;
const SETTINGS = 'sweep.v1.settings';

export const DEFAULTS = {
  units: defaultUnits(),
  seconds: 3, // how long a look lasts
  countdown: 3, // seconds to get out of the way before a look
  straighten: true,
  correction: 1, // distance correction from a tape measure
  method: 'auto', // auto, serial or usb
  points: false, // show the raw points under the plan
  cues: true, // a tone and a buzz when each look starts and ends
  preview: true, // the outline Sweep would draw, over the live view
  across: false, // the wall-to-wall readout on the live view
  house: [], // the rooms to measure, in order: each capture takes the next name
  waste: 0.1, // flooring allowance for waste
  ceiling: null, // metres; null for 8 ft or 2.4 m by the units
  paper: null, // the sheet's paper: 'letter' or 'a4'; null for Letter with feet, A4 with metres
  express: false, // the express scan (js/express.js): about twice the points, not yet tried on a real lidar
};

function read(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : JSON.parse(v);
  } catch { return fallback; }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (err) {
    if (err && (err.name === 'QuotaExceededError' || err.code === 22)) throw new Error('full');
    return false;
  }
}

export function loadSettings() { return { ...DEFAULTS, ...read(SETTINGS, {}) }; }
export function saveSettings(s) { write(SETTINGS, s); }

export function listRooms() {
  const list = read(INDEX, []);
  return Array.isArray(list) ? list : [];
}

export function loadRoom(id) { return read(ROOM(id), null); }

// The full room goes under its own key; the list keeps a summary for the home screen. If the list can't be written,
// the room goes back to what it was, so no room is left in storage that Rooms can't show, back up or delete.
export function saveRoom(room, summary) {
  let before = null;
  try { before = localStorage.getItem(ROOM(room.id)); } catch { /* fine */ }
  write(ROOM(room.id), room);
  const list = listRooms().filter(r => r.id !== room.id);
  list.unshift({ id: room.id, name: room.name, updated: room.updated, ...summary });
  try { write(INDEX, list); } catch (err) {
    try { if (before === null) localStorage.removeItem(ROOM(room.id)); else localStorage.setItem(ROOM(room.id), before); } catch { /* fine */ }
    throw err;
  }
}

// The list of rooms as given, in its order (saveRoom moves a room to the top).
export function saveIndex(list) { write(INDEX, list); }

export function deleteRoom(id) {
  try { localStorage.removeItem(ROOM(id)); } catch { /* fine */ }
  write(INDEX, listRooms().filter(r => r.id !== id));
}

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// The house list from what was typed, one room per line: spaces tidied, blank lines and repeats (in any case) dropped.
export function readHouse(text) {
  const out = [], seen = new Set();
  for (const line of String(text).split(/\r?\n/)) {
    const name = line.replace(/\s+/g, ' ').trim().slice(0, 40);
    const k = name.toLowerCase();
    if (name && !seen.has(k)) { seen.add(k); out.push(name); }
    if (out.length >= 60) break;
  }
  return out;
}

// Floors: rooms placed together. One list under one key: { id, name, created, updated, inner, outer, rooms: [{ id, x,
// y, rot }], separate: [[id, id]] } (separate: rooms that overlap but aren't one room).
const FLOORS = 'sweep.v1.floors';
export function listFloors() {
  const list = read(FLOORS, []);
  return Array.isArray(list) ? list.filter(f => f && typeof f.id === 'string' && Array.isArray(f.rooms)) : [];
}
// Throws Error('full') if the browser's storage is full.
export function saveFloors(list) { write(FLOORS, list); }

// A room's record written again where it is, leaving the list's order and summaries alone: for changes that don't move
// its walls (furniture moved on a floor). Throws Error('full') if storage is full.
export function putRoom(room) { write(ROOM(room.id), room); }
