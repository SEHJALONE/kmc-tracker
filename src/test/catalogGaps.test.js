import { describe, it, expect } from 'vitest';
import { travelCardGaps, fixGap, syncStationToTravelCard } from '../utils/catalogGaps';
import { resolveTcCatalog, codeOf } from '../utils/tcCatalog';
import { TC_LINES, ACTS, RES, LINE_MODELS, STATION_MODELS } from '../data/travelCardSeed';
import { SEED_LINES, SEED_STATIONS } from '../data/stations';

const EVS_TRIM = 'Trim Line & Final Assembly — EVS';
const draft = () => structuredClone({
  tcLines: TC_LINES, acts: ACTS, res: RES, lineModels: LINE_MODELS, stationModels: STATION_MODELS,
  lines: SEED_LINES, stations: SEED_STATIONS,
});
// The catalog as it was on 16 Nov 2026, before EVS had T01-01 EE.
const withoutEvsRearEE = d => {
  d.tcLines[EVS_TRIM] = d.tcLines[EVS_TRIM].filter(l => codeOf(l) !== 'T01-01 EE');
  delete d.acts['EVS:T01-01 EE'];
  d.stations['T01-01-EE'] = { ...d.stations['T01-01-EE'], models: ['KDC', 'KEC'] };
  return d;
};
const startList = (d, line, model) => resolveTcCatalog({}, d).stationsFor(line, model).map(codeOf);

describe('Bus Tracker stations vs Travel Card lines', () => {
  it('the built-in data has no gaps', () => {
    expect(travelCardGaps(draft())).toEqual([]);
  });

  // 16 Nov 2026: T01-01-EE ticked for all models on the tracker, but the EVS
  // Trim line on the Travel Card never got it.
  it('finds and fixes a station missing from one model\'s line', () => {
    const d = withoutEvsRearEE(draft());
    d.stations['T01-01-EE'].models = ['KDC', 'EVS', 'KEC'];
    const gaps = travelCardGaps(d);
    expect(gaps).toEqual([expect.objectContaining({ code: 'T01-01-EE', fam: 'EVS', target: EVS_TRIM, reason: 'missing' })]);
    expect(fixGap(d, gaps[0])).toBe(true);
    expect(travelCardGaps(d)).toEqual([]);
    const evs = startList(d, EVS_TRIM, '12m EVS');
    expect(evs.slice(0, 3)).toEqual(['T01-01', 'T01-01 EE', 'T01-01-01']);
    // Same code spelling and name as the KDC line, KDC's activities to start from, no copied consumables.
    expect(d.tcLines[EVS_TRIM][1]).toBe(d.tcLines['Trim Line & Final Assembly — KDC'].find(s => s.startsWith('T01-01 EE')));
    expect(resolveTcCatalog({}, d).actsFor('T01-01 EE', '12m EVS')).toEqual(ACTS['KDC:T01-01 EE']);
    expect(resolveTcCatalog({}, d).resFor(EVS_TRIM, 'T01-01 EE')).toEqual([]);
    // KDC is untouched.
    expect(startList(d, 'Trim Line & Final Assembly — KDC', '12m KDC')).toEqual(startList(draft(), 'Trim Line & Final Assembly — KDC', '12m KDC'));
  });

  it('shows a whole line again when it was hidden from its own model', () => {
    const d = draft();
    d.lineModels[EVS_TRIM] = ['KDC'];
    const gaps = travelCardGaps(d);
    expect(gaps.length).toBeGreaterThan(20);
    expect(new Set(gaps.map(g => g.reason))).toEqual(new Set(['line-hidden']));
    fixGap(d, gaps[0]);
    expect(d.lineModels[EVS_TRIM]).toEqual(['EVS', 'KDC']);
    expect(resolveTcCatalog({}, d).visibleLines('12m EVS')).toContain(EVS_TRIM);
  });

  it('lifts a Travel Card filter that leaves a model out', () => {
    const d = draft();
    d.stations['B04-01'].models = ['KDC', 'EVS', 'KEC'];
    const gaps = travelCardGaps(d);
    expect(gaps.map(g => [g.fam, g.reason])).toEqual([['KDC', 'filtered'], ['KEC', 'filtered']]);
    gaps.forEach(g => fixGap(d, g));
    expect(startList(d, 'Frame Parts Making', '12m KDC')).toContain('B04-01');
  });

  it('syncs one station after its models change, and ignores archived stations', () => {
    const d = withoutEvsRearEE(draft());
    d.stations['T01-01-EE'].models = ['KDC', 'EVS', 'KEC'];
    d.stations['Q01-05'].active = false;
    expect(syncStationToTravelCard(d, 'T01-01-EE')).toBe(1);
    expect(syncStationToTravelCard(d, 'T01-01-EE')).toBe(0);
    expect(travelCardGaps(d)).toEqual([]);
  });

  it('reports a tracker station with no matching Travel Card line', () => {
    const d = draft();
    d.lines = [...d.lines, { id: 'NEWLINE', label: 'New Line', models: ['EVS'] }];
    d.stations['N01-01'] = { name: 'New station', line: 'NEWLINE', order: 1, models: ['EVS'] };
    const [g] = travelCardGaps(d);
    expect(g).toMatchObject({ code: 'N01-01', reason: 'no-line', target: null });
    expect(fixGap(d, g)).toBe(false);
  });
});

// 8 Dec 2026: a new Trim station went on the Travel Card as "T01-15: T01-15",
// the Name typed afterwards never reached the card or the Bus Tracker, and the
// station could not be given to people.
describe('a new station and its name', () => {
  it('goes on the card as its code alone until named, then takes the name typed', async () => {
    const { renameOnTravelCard } = await import('../utils/catalogGaps');
    const d = draft();
    d.stations['T01-15'] = { name: '', line: 'TRIM', order: 99, models: ['EVS', 'KDC', 'KEC'], active: true };
    syncStationToTravelCard(d, 'T01-15');
    const labels = () => Object.values(d.tcLines).flat().filter(x => codeOf(x) === 'T01-15');
    expect(labels().length).toBeGreaterThan(0);
    expect(labels().every(x => x === 'T01-15')).toBe(true);
    renameOnTravelCard(d, 'T01-15', '', 'Door fitting');
    d.stations['T01-15'].name = 'Door fitting';
    expect(labels().every(x => x === 'T01-15: Door fitting')).toBe(true);
    // An old label that repeats the code is mended the same way.
    d.tcLines[EVS_TRIM] = d.tcLines[EVS_TRIM].map(x => (codeOf(x) === 'T01-15' ? 'T01-15: T01-15' : x));
    renameOnTravelCard(d, 'T01-15', 'Door fitting', 'Door and hatch fitting');
    expect(labels().every(x => x === 'T01-15: Door and hatch fitting')).toBe(true);
    // A name set on the card itself is kept.
    d.tcLines[EVS_TRIM] = d.tcLines[EVS_TRIM].map(x => (codeOf(x) === 'T01-15' ? 'T01-15: Hatches (EVS)' : x));
    renameOnTravelCard(d, 'T01-15', 'Door and hatch fitting', 'Doors');
    expect(d.tcLines[EVS_TRIM].find(x => codeOf(x) === 'T01-15')).toBe('T01-15: Hatches (EVS)');
  });

  it('can be given to people as soon as the catalog has it', async () => {
    const { applyCatalog, stationsByLine } = await import('../data/stations');
    expect(stationsByLine().TRIM.some(s => s.code === 'T01-15')).toBe(false);
    applyCatalog({ stations: { 'T01-15': { name: 'Door fitting', line: 'TRIM', order: 99, active: true }, 'T01-01': { active: false } } });
    const trim = stationsByLine().TRIM;
    expect(trim.find(s => s.code === 'T01-15')).toMatchObject({ name: 'Door fitting' });
    expect(trim.some(s => s.code === 'T01-01')).toBe(false);
    expect(stationsByLine(['T01-01']).TRIM.some(s => s.code === 'T01-01')).toBe(true);
    applyCatalog(null);
  });

  it('added on the Travel Card, is on the Bus Tracker list too, under its name', async () => {
    const { ensureTrackerStation } = await import('../utils/catalogGaps');
    const { renameForModels } = await import('../utils/modelOverrides');
    const d = draft();
    d.tcLines[EVS_TRIM] = [...d.tcLines[EVS_TRIM], 'T01-15: Door fitting'];
    expect(ensureTrackerStation(d, EVS_TRIM, 'T01-15', 'Door fitting')).toBe('T01-15');
    expect(d.stations['T01-15']).toMatchObject({ name: 'Door fitting', line: 'TRIM', models: ['EVS'], active: true });
    expect(d.stations['T01-15'].order).toBeGreaterThan(d.stations['T01-12'].order);
    // A tracker name that only repeats the code takes the card's new name.
    d.stations['T01-15'].name = 'T01-15';
    renameForModels(d, { code: 'T01-15', kind: 'EVS', line: EVS_TRIM, name: 'Door and hatch fitting' });
    expect(d.stations['T01-15'].name).toBe('Door and hatch fitting');
    // An existing station keeps its own name.
    ensureTrackerStation(d, EVS_TRIM, 'T01-09', 'Something else');
    expect(d.stations['T01-09'].name).toBe(SEED_STATIONS['T01-09'].name);
  });
});
