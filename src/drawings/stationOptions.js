// What a drawing can be assigned to: bus projects and other (non-bus) projects,
// and the stations each of them actually runs on, as live tracking names them.

import { BUS_MODELS, codeOf, resolveTcCatalog } from '../utils/tcCatalog';
import { normalizeProjectProcesses } from '../data/projectProcess';

const stored = key => {
  try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
};

/** {bus: [names], other: [names]} */
export function projectChoices(catalog = {}, local = stored('kmc_projects')) {
  const other = Object.values(normalizeProjectProcesses(catalog.projectProcesses)).map(p => p.name).filter(Boolean);
  const bus = [...Object.keys(local), ...(catalog.projects || []).filter(p => p?.name && p.active !== false).map(p => p.name)];
  return {
    bus: [...new Set(bus)].filter(n => !other.includes(n)).sort(),
    other: [...new Set(other)].sort(),
  };
}

/**
 * Station groups [{line, stations: [{code, label}]}] for the chosen projects and
 * bus models (no models = all). Non-bus jobs add their own stations.
 */
export function stationGroups(catalog = {}, { projects = [], models = [] } = {}) {
  const tc = resolveTcCatalog(catalog);
  const choices = projectChoices(catalog);
  const others = Object.values(normalizeProjectProcesses(catalog.projectProcesses)).filter(p => projects.includes(p.name));
  const groups = new Map();
  const add = (line, code, label) => {
    if (!code) return;
    if (!groups.has(line)) groups.set(line, new Map());
    groups.get(line).set(code, label || code);
  };

  if (!projects.length || projects.some(p => !choices.other.includes(p))) {
    for (const model of models.length ? models : BUS_MODELS) {
      for (const line of tc.visibleLines(model)) {
        for (const station of tc.stationsFor(line, model)) add(line, codeOf(station), station);
      }
    }
  }
  for (const project of others) {
    for (const line of project.lines) {
      for (const s of line.stations) add(`${project.name}: ${line.line}`, s.code || s.name, s.name ? `${s.code}: ${s.name}` : s.code);
      // Jobs on a line with no listed stations run under these codes.
      if (!line.stations.length && line.line !== 'Machine Shop') {
        add(`${project.name}: ${line.line}`, line.line === 'Paint Shop' ? 'PAINT' : 'PARTS', line.line);
      }
    }
  }
  return [...groups].map(([line, stations]) => ({ line, stations: [...stations].map(([code, label]) => ({ code, label })) }));
}
