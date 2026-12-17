// Staff-name suggestions, job-order review states, and project dashboards
// leaving out removed stations. Names and IDs here are made up.
import { describe, it, expect } from 'vitest';
import { staffMatches } from '../components/ui/NameInput';
import { reviewState, jobsToReview } from '../data/jobOrders';
import { projectUnitsSummary } from '../data/projectUnits';

const staff = [
  { name: 'Amani Kigozzi', aliases: ['Amani Kigozi'] },
  { name: 'Juma Okello', aliases: [] },
  { name: 'Juma Wasswa', aliases: [] },
  { name: 'Ruth Namatovu', aliases: [] },
];

describe('staffMatches', () => {
  it('offers names that start with what is typed, then word starts', () => {
    expect(staffMatches('jum', staff)).toEqual(['Juma Okello', 'Juma Wasswa']);
    expect(staffMatches('okel', staff)).toEqual(['Juma Okello']);
    expect(staffMatches('ruth nam', staff)).toEqual(['Ruth Namatovu']);
  });
  it('finds a person through another spelling or a close one', () => {
    expect(staffMatches('Amani Kigozi', staff)).toEqual(['Amani Kigozzi']);
    expect(staffMatches('Amany Kigozzi', staff)).toEqual(['Amani Kigozzi']);
  });
  it('offers nothing for an empty box', () => {
    expect(staffMatches('', staff)).toEqual([]);
  });
});

describe('reviewState', () => {
  const activity = { id: 'OP-1', line: 'Paint Shop', kind: 'other', status: 'open', activities: [{ name: 'Primer coat' }], items: [] };
  const run = (doneAt, status = 'closed', extra = {}) => ({ jobOrderId: 'OP-1', status, startedAt: '2026-12-10T08:00:00Z', closedAt: doneAt, activities: [{ name: 'Primer coat', doneAt }], ...extra });

  it('is blank while work is still going on', () => {
    expect(reviewState(activity, [])).toBe('');
    expect(reviewState(activity, [run('', 'open')])).toBe('');
  });
  it('awaits review once every activity is done and nothing runs', () => {
    expect(reviewState(activity, [run('2026-12-10T10:00:00Z')])).toBe('awaiting');
  });
  it('awaits review when the job order was closed (legacy)', () => {
    expect(reviewState({ ...activity, status: 'closed', legacy: true }, [])).toBe('awaiting');
  });
  it('stays approved, and a sent-back order waits for new work', () => {
    const runs = [run('2026-12-10T10:00:00Z')];
    expect(reviewState({ ...activity, reviewStatus: 'approved', status: 'closed' }, runs)).toBe('approved');
    const back = { ...activity, reviewStatus: 'returned', reviewedAt: '2026-12-11T09:00:00Z' };
    expect(reviewState(back, runs)).toBe('returned');
    const redone = [...runs, run('2026-12-12T10:00:00Z', 'closed', { startedAt: '2026-12-12T08:00:00Z' })];
    expect(reviewState(back, redone)).toBe('awaiting');
  });
  it('lists only the lines a supervisor manages', () => {
    const runs = [run('2026-12-10T10:00:00Z')];
    expect(jobsToReview([activity], runs, ['Paint Shop']).map(j => j.id)).toEqual(['OP-1']);
    expect(jobsToReview([activity], runs, ['Machine Shop'])).toEqual([]);
  });
});

describe('project dashboard after a station is removed', () => {
  const proc = { id: 'TST-1', independent: true, units: [{ id: 'U1' }], lines: [{ line: 'Assembly', stations: [{ code: 'A01', name: 'Frame', minutes: 30 }] }] };
  const runs = [
    { jobOrderId: 'PU:TST-1', vin: 'U1', line: 'Assembly', stationCode: 'A02', status: 'open', startedAt: '2026-12-16T08:00:00Z' },
    { jobOrderId: 'PU:TST-1', vin: 'U1', line: 'Assembly', stationCode: 'A01', status: 'closed', startedAt: '2026-12-15T08:00:00Z', closedAt: '2026-12-15T08:30:00Z' },
  ];
  it('shows no clock or work at the removed station', () => {
    const sum = projectUnitsSummary(proc, runs, Date.parse('2026-12-16T09:00:00Z'));
    expect(sum.openRuns).toEqual([]);
    expect(sum.stations.map(s => s.code)).toEqual(['A01']);
    expect(sum.units[0].state).toBe('done');
  });
});
