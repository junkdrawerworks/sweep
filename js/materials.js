// What a room needs in materials, from its plan: flooring with an allowance for waste, baseboard, and wall area for
// paint. Sweep can't tell a door from a window, so every opening is left out of the baseboard and out of the walls
// full height, unless it has been marked as a window by hand (js/edits.js): a window keeps the baseboard under it and
// comes out of the walls at a window's height (4 ft, or 1.2 m). The screen says so.

import { fmtLength, fmtArea } from './units.js';

export const CEILING = { ft: 2.4384, m: 2.4 }; // 8 ft, or 2.4 m
export const WASTE = [0, 0.05, 0.1, 0.15, 0.2];
export const WINDOW = { ft: 1.2192, m: 1.2 }; // how much wall a window takes out, top to bottom: 4 ft, or 1.2 m

// plan: from makePlan (or planFromShape). ceiling in metres, waste as a share (0.1 for 10%).
export function materials(plan, { ceiling = CEILING.ft, waste = 0.1, windowHeight = WINDOW.ft } = {}) {
  const all = plan.openings || [];
  const openings = all.filter(o => o.kind !== 'window'), windows = all.filter(o => o.kind === 'window');
  const openWidth = openings.reduce((s, o) => s + o.width, 0);
  const windowWidth = windows.reduce((s, o) => s + o.width, 0);
  const wall = Math.max(0, (plan.perimeter || 0) - openWidth);
  return {
    floor: plan.area,
    flooring: plan.area * (1 + waste),
    waste,
    baseboard: wall,
    openings: openings.length,
    openWidth,
    windows: windows.length,
    walls: Math.max(0, wall * ceiling - windowWidth * Math.min(windowHeight, ceiling)),
    ceiling,
    windowHeight,
  };
}

const pct = w => `${Math.round(w * 100)}%`;

// The lines the plan screen shows, as [label, value, note].
export function materialsRows(m, units) {
  return [
    ['Flooring', fmtArea(m.flooring, units), m.waste ? `${fmtArea(m.floor, units)} plus ${pct(m.waste)} for waste` : 'no allowance for waste'],
    ['Baseboard', fmtLength(m.baseboard, units), m.openings ? `${m.openings === 1 ? 'the opening' : `${m.openings} openings`} left out` : 'all the way round'],
    ['Walls', fmtArea(m.walls, units), `${fmtLength(m.ceiling, units)} high, openings left out${m.windows ? `, ${m.windows === 1 ? 'the window' : 'windows'} ${fmtLength(m.windowHeight, units)} high` : ''}`],
  ];
}

// The same as text, for copying into a shopping list or a message.
export function materialsText(name, m, units) {
  return [name, ...materialsRows(m, units).map(([k, v, note]) => `${k}: ${v} (${note})`)].join('\n');
}
