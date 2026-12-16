import { describe, it, expect } from 'vitest';
import { cleanProjectProcess, projectProcessErrors, registerRow, needsRegister } from '../data/projectProcess';
import { unitTrack, projectUnitsSummary, unitJobId, isUnitRun, parseUnitList, nextStationFor, flatStations } from '../data/projectUnits';
import { isOtherTask } from '../data/jobOrders';
import { PROJECT_TEMPLATES } from '../data/projectTemplates';

// Made-up project and IDs: real unit IDs never go in this public repo.
const proc = cleanProjectProcess({
  id: 'cab-01', name: 'Test cabinet', independent: true, unitLabel: 'Serial',
  lines: [
    { line: 'Cabinet Assembly', stations: [{ code: 'CA-01', name: 'Frame', minutes: 30, crew: 'Team 1', activities: ['Cut', 'Weld'] }, { code: 'CA-02', name: 'Doors', minutes: 10 }] },
    { line: 'Cabinet Test', stations: [{ code: 'CT-01', name: 'Test', minutes: 20 }] },
  ],
  units: [{ id: 'u-1', variant: 'Small' }, 'U-2', { id: 'U-1' }, { id: 'bad!id' }, { id: 'U-3', variant: 'Large', serial: 'S9' }],
});
const job = unitJobId('CAB-01');
// Monday 2026-12-14, working hours
const t = (h, m = 0) => new Date(2026, 11, 14, h, m).toISOString();
const run = (vin, code, start, end, extra = {}) => ({ id: `${vin}${code}${start}`, jobOrderId: job, vin, stationCode: code, line: '', startedAt: start, closedAt: end || '', status: end ? 'closed' : 'open', ownerName: 'Test Person', ...extra });

describe('project tracked unit by unit: the process', () => {
  it('keeps its own lines, standard minutes, crew, activities and a clean unit list', () => {
    expect(proc.lines.map(l => l.line)).toEqual(['Cabinet Assembly', 'Cabinet Test']);
    expect(proc.lines[0].stations[0]).toEqual({ code: 'CA-01', name: 'Frame', minutes: 30, crew: 'Team 1', activities: ['Cut', 'Weld'] });
    expect(proc.units).toEqual([{ id: 'U-1', variant: 'Small' }, { id: 'U-2' }, { id: 'U-3', variant: 'Large', serial: 'S9' }]);
    expect(proc.unitLabel).toBe('Serial');
  });

  it('still drops unknown lines and keeps the old station shape for job-order projects', () => {
    const p = cleanProjectProcess({ id: 'A', name: 'x', lines: [{ line: 'Cabinet Assembly', stations: [{ code: 'x' }] }, { line: 'Paint Shop', stations: [{ code: 'p1', name: 'P' }] }] });
    expect(p.lines).toEqual([{ line: 'Paint Shop', stations: [{ code: 'P1', name: 'P' }] }]);
    expect(p.units).toBeUndefined();
  });

  it('flags bad and repeated unit IDs, and is registered with no job-order lines', () => {
    const errs = projectProcessErrors({ ...proc, units: [{ id: 'A 1' }, { id: 'B' }, { id: 'b' }] });
    expect(errs.join(' ')).toMatch(/Listed twice: B/);
    expect(needsRegister(proc)).toBe(true);
    expect(registerRow(proc).lines).toEqual([]);
    expect(needsRegister(cleanProjectProcess({ ...proc, lines: [...proc.lines, { line: 'Paint Shop', stations: [{ code: 'P1' }] }] }))).toBe(true);
  });

  it('ships a charger template that starts at parts integration, with editable times', () => {
    const c = cleanProjectProcess({ ...PROJECT_TEMPLATES[0].process, id: 'CHG' });
    const codes = flatStations(c).map(s => s.code);
    expect(codes[0]).toBe('DCQ01-01');
    expect(codes).toContain('E01-02');
    expect(codes.some(x => /^(W0|WQ|CW)/.test(x))).toBe(false);   // no warehousing
    expect(flatStations(c).reduce((n, s) => n + s.minutes, 0)).toBe(270);
  });
});

describe('project tracked unit by unit: progress', () => {
  it('marks unit runs as needing no bus card', () => {
    expect(isUnitRun({ jobOrderId: job })).toBe(true);
    expect(isOtherTask({ jobOrderId: job })).toBe(true);
    expect(isOtherTask({ jobOrderId: 'J-1' })).toBe(false);
  });

  it('follows one unit through its stations, weighted by standard time', () => {
    const runs = [run('U-1', 'CA-01', t(8), t(8, 40)), run('U-1', 'CA-02', t(9))];
    const u = unitTrack(proc, { id: 'U-1' }, runs, new Date(2026, 11, 14, 9, 5).getTime());
    expect(u.state).toBe('running');
    expect(u.pct).toBe(50);                // 30 of 60 standard minutes
    expect(u.at).toMatchObject({ code: 'CA-02', running: true });
    expect(u.stations[0]).toMatchObject({ state: 'done', actual: 40 });
    expect(u.stations[1].running).toBe(5);
  });

  it('adds up the project: finished, waiting, efficiency, queue and reworked units', () => {
    const runs = [
      run('U-1', 'CA-01', t(7), t(7, 30)), run('U-1', 'CA-02', t(7, 30), t(7, 40)), run('U-1', 'CT-01', t(7, 40), t(8)),
      run('U-2', 'CA-01', t(8), t(8, 50)), run('U-2', 'CA-01', t(9), t(9, 10)),
      run('X-9', 'CA-01', t(9)),                             // not on the list
      { ...run('U-3', 'CA-01', t(8), t(9)), status: 'discarded' },
      { ...run('U-3', 'CA-01', t(8), t(9)), jobOrderId: 'PU:OTHER' },
    ];
    const s = projectUnitsSummary(proc, runs, new Date(2026, 11, 14, 10).getTime());
    expect(s.total).toBe(4);
    expect(s.done).toBe(1);
    expect(s.between).toBe(1);
    expect(s.running).toBe(1);
    expect(s.waiting).toBe(1);
    expect(s.units.find(u => u.id === 'X-9').unlisted).toBe(true);
    expect(s.units.find(u => u.id === 'U-1').leadMin).toBe(60);
    expect(s.reworked).toBe(1);
    expect(s.stations[1]).toMatchObject({ code: 'CA-02', queued: 1, done: 1 });
    expect(s.efficiency).toBe(Math.round(((30 + 10 + 20 + 60) / (30 + 10 + 20 + 60)) * 100));
    expect(s.openRuns).toHaveLength(1);
    expect(s.finishedWeek).toBe(1);
    expect(nextStationFor(proc, 'U-2', runs)).toMatchObject({ code: 'CA-02', running: false });
  });

  it('reads a pasted or uploaded unit list, skipping a heading row', () => {
    expect(parseUnitList('CIN,Variant,Serial\nA-1, Dual, S1\n\nA-2')).toEqual([
      { id: 'A-1', variant: 'Dual', serial: 'S1' }, { id: 'A-2', variant: '', serial: '' },
    ]);
  });
});
