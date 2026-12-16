import { describe, it, expect } from 'vitest';
import { workAccess, cardInWorkScope } from '../data/projectAccess';
import { runsWithCards, unitCardProject, unitCardProjectId, unitCardLabel, isUnitCardProject, projectUnitsSummary } from '../data/projectUnits';
import { registerRow, cleanProjectProcess } from '../data/projectProcess';
import { unitCardProblem, unitCardTimes } from '../components/jobs/UnitCard';

const proc = cleanProjectProcess({
  id: 'TST-9', name: 'Test Cabinets', kra: '9. Test Area', independent: true, unitLabel: 'Serial',
  units: [{ id: 'CAB1' }, { id: 'CAB2' }],
  lines: [{ line: 'Cabinet Line', stations: [{ code: 'E01-01', name: 'Frame', minutes: 30 }, { code: 'E01-02', name: 'Test', minutes: 20 }] }],
});

describe('who works on what', () => {
  it('keeps everyone on buses unless given other projects', () => {
    expect(workAccess('user', [])).toEqual({ buses: true, projects: false, projectsOnly: false });
    expect(workAccess('supervisor', ['otherprojects'])).toEqual({ buses: true, projects: true, projectsOnly: false });
    expect(workAccess('user', ['projectsonly'])).toEqual({ buses: false, projects: true, projectsOnly: true });
    expect(workAccess('systemadmin', ['projectsonly'])).toEqual({ buses: true, projects: true, projectsOnly: false });
  });
  it('sends project cards only to those on other projects', () => {
    const unit = { project: unitCardProject(proc) }, bus = { project: 'Some bus project' };
    expect(cardInWorkScope(unit, workAccess('supervisor', []))).toBe(false);
    expect(cardInWorkScope(unit, workAccess('supervisor', ['otherprojects']))).toBe(true);
    expect(cardInWorkScope(bus, workAccess('supervisor', ['projectsonly']))).toBe(false);
  });
});

describe('project unit cards', () => {
  it('marks the project and reads it back', () => {
    const p = unitCardProject(proc);
    expect(p).toBe('PU:TST-9 · Test Cabinets');
    expect(isUnitCardProject(p)).toBe(true);
    expect(unitCardProjectId(p)).toBe('TST-9');
    expect(unitCardLabel(p)).toBe('Test Cabinets');
  });
  it('counts filed cards (legacy too) as finished stations, once', () => {
    const cards = [{ recordId: 'r1', project: unitCardProject(proc), vin: 'CAB1', line: 'Cabinet Line', stationCode: 'E01-01',
      clockIn: '2026-12-14T08:00:00', clockOut: '2026-12-14T08:40:00', approvalStatus: 'approved', submittedBy: 'Amani Kigozi' }];
    const runs = [{ id: 't1', jobOrderId: 'PU:TST-9', status: 'closed', vin: 'CAB1', stationCode: 'E01-01', startedAt: '2026-12-14T08:00:00', closedAt: '2026-12-14T08:40:00' }];
    const all = runsWithCards(runs, cards);
    expect(all).toHaveLength(1);
    const sum = projectUnitsSummary(proc, all, new Date('2026-12-15T10:00:00').getTime());
    expect(sum.units.find(u => u.id === 'CAB1').done).toBe(1);
  });
  it('checks each stage before moving on', () => {
    const st = { code: 'E01-01', line: 'Cabinet Line' };
    const base = { proc, unitId: 'CAB1', station: st, operators: ['Amani Kigozi'], clockIn: '2026-12-14T08:00:00.000Z', clockOut: '2026-12-14T08:30:00.000Z',
      times: { actual: 30 }, acts: [{ name: 'Frame', status: 'complete' }], hasDowntime: false, causes: [], corrective: '' };
    expect(unitCardProblem('identity', base)).toBe('');
    expect(unitCardProblem('identity', { ...base, operators: [] })).toMatch(/who did the work/);
    expect(unitCardProblem('activities', { ...base, acts: [{ name: 'Frame', status: '' }] })).toMatch(/status/);
    expect(unitCardProblem('activities', { ...base, clockOut: '' })).toMatch(/clock in/);
    expect(unitCardProblem('downtime', { ...base, hasDowntime: true })).toMatch(/root cause/);
    expect(unitCardProblem('signoff', { ...base, approver: true, reviewer: 'Juma Okello', appStatus: '' })).toMatch(/approval status/);
    expect(unitCardTimes('', '').actual).toBe(0);
  });
});

describe('register', () => {
  it('keeps the KRA and files a unit project with no job-order lines', () => {
    const row = registerRow(proc);
    expect(row.kra).toBe('9. Test Area');
    expect(row.unitTracked).toBe(true);
    expect(row.lines).toEqual([]);
    expect('kra' in registerRow({ ...proc, kra: '' })).toBe(false);
  });
});

describe('deleting a project', () => {
  it('removes it, leaves a marker, and an old copy elsewhere cannot bring it back', async () => {
    const { withProjectProcess, mergeProjectProcesses } = await import('../data/projectProcess');
    const saved = { ...proc, updatedAt: '2026-12-10T08:00:00.000Z' };
    const live = { projectProcesses: { 'TST-9': saved }, other: 1 };
    const after = withProjectProcess(live, 'tst-9', null);
    expect(after.projectProcesses['TST-9']).toBeUndefined();
    expect(after.deletedProjectProcesses['TST-9']).toBeTruthy();
    expect(after.other).toBe(1);
    // Another browser still holds the old copy and saves a different project.
    const next = withProjectProcess(after, 'OTH-1', { id: 'OTH-1', name: 'Other', lines: [] }, { 'TST-9': saved });
    expect(next.projectProcesses['TST-9']).toBeUndefined();
    expect(next.projectProcesses['OTH-1']).toBeTruthy();
    // Setting the ID up again clears the marker.
    const again = withProjectProcess(next, 'TST-9', { ...proc, updatedAt: new Date().toISOString() });
    expect(again.projectProcesses['TST-9']).toBeTruthy();
    expect(again.deletedProjectProcesses['TST-9']).toBeUndefined();
    expect(mergeProjectProcesses({}, { 'TST-9': saved }, {})['TST-9']).toBeTruthy();
  });
});
