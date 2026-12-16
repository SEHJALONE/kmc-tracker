import { describe, it, expect } from 'vitest';
import {
  tabsFor, nextWorkOrderId, plannedMinutes, periodFor, shiftPeriod, computeKpis, kpiStatus, weeklySummary,
  trend, downtimeByWorkshop, spareTotal, progressOf, machineKey, readMachineCsv, compareUpload, DEFAULT_SETTINGS, isOutOfHours, jobsBehind, WORKSHOPS, workshopChoices,
} from '../data/maintenance';

// Kampala is UTC+3: 08:00 local is 05:00Z.
const at = s => Date.parse(`${s}+03:00`);

describe('who sees which maintenance tabs', () => {
  const all = ['request', 'orders', 'execute', 'equipment', 'dashboard'];
  it('gives most people only the request', () => {
    for (const role of ['user', 'supervisor', 'manager', 'useradmin']) expect(tabsFor(role, [])).toEqual(['request']);
  });
  it('gives technicians request and execution', () => expect(tabsFor('user', ['mainttech'])).toEqual(['request', 'execute']));
  it('gives maintenance supervisors, directors and the system admin everything', () => {
    expect(tabsFor('user', ['maintsup'])).toEqual(all);
    expect(tabsFor('director', [])).toEqual(all);
    expect(tabsFor('systemadmin', [])).toEqual(all);
  });
});

describe('work order numbers', () => {
  it('are month, year and a count that restarts each month', () => {
    expect(nextWorkOrderId([], at('2026-12-04T09:00:00'))).toBe('1226001');
    expect(nextWorkOrderId(['1226001', '1226007', '1126040'], at('2026-12-31T23:30:00'))).toBe('1226008');
    expect(nextWorkOrderId(['1226008'], at('2027-01-01T00:30:00'))).toBe('0127001');
  });
});

describe('planned operating time', () => {
  it('counts only planned hours', () => {
    // Friday 15:00 to Monday 10:00: one hour Friday, two on Monday.
    expect(plannedMinutes(at('2026-12-04T15:00:00'), at('2026-12-07T10:00:00'), DEFAULT_SETTINGS)).toBe(180);
    expect(plannedMinutes(at('2026-12-05T09:00:00'), at('2026-12-06T18:00:00'), DEFAULT_SETTINGS)).toBe(0);
  });
});

describe('periods', () => {
  it('follows a July to June year', () => {
    const q = periodFor('quarter', at('2026-12-04T09:00:00'));
    expect(q.label).toBe('Q2 FY2026/27');
    expect([q.start, q.end]).toEqual([at('2026-10-01T00:00:00'), at('2027-01-01T00:00:00')]);
    expect(periodFor('year', at('2026-06-30T12:00:00')).label).toBe('FY2025/26');
    expect(periodFor('month', at('2026-12-04T09:00:00')).label).toBe('December 2026');
    expect(shiftPeriod(q, -1).label).toBe('Q1 FY2026/27');
  });
});

const job = extra => ({
  status: 'closed', workshop: 'Machine Shop', machineId: 'KMC-MS-001', urgency: 'critical', machineStopped: true,
  workType: 'breakdown', requestedAt: at('2026-12-01T08:00:00'), receivedAt: at('2026-12-01T08:00:00'),
  orderedAt: at('2026-12-01T08:30:00'), startedAt: at('2026-12-01T09:00:00'), completedAt: at('2026-12-01T12:00:00'),
  closedAt: at('2026-12-01T13:00:00'), spares: [{ description: 'Belt', qty: 2, price: 50000 }], ...extra,
});

describe('KPIs', () => {
  const machines = [{ id: 'KMC-MS-001', workshop: 'Machine Shop' }, { id: 'KMC-PS-001', workshop: 'Paint Shop' }];
  const jobs = [
    job(),
    job({ machineId: 'KMC-PS-001', workshop: 'Paint Shop', urgency: 'medium', machineStopped: false, workType: 'preventive',
      dateNeeded: '2026-12-02', startedAt: at('2026-12-01T11:00:00'), completedAt: at('2026-12-01T12:00:00'),
      status: 'completed', closedAt: null, spares: [], safetyIncident: true }),
    job({ status: 'cancelled' }),
  ];
  const period = periodFor('month', at('2026-12-02T12:00:00'));
  const now = at('2026-12-04T17:00:00');       // four planned days gone

  it('computes the eleven figures from what happened', () => {
    const k = computeKpis({ jobs, machines, period, settings: { ...DEFAULT_SETTINGS, budgetMonthly: 400000 }, now });
    expect(k.downtime).toBe(4);                // 08:00 to 12:00 on the stopped machine
    expect(k.uptime).toBe(4 * 8 * 2 - 4);
    expect(k.availability).toBeCloseTo(60 / 64 * 100);
    expect(k.mtbf).toBe(60);
    expect(k.mttr).toBe(2);                    // (3 h + 1 h) / 2
    expect(k.response).toBe(2);                // (1 h + 3 h) / 2
    expect(k.pm).toBe(100);
    expect(k.planned).toBe(50);
    expect(k.cost).toBe(100000);
    expect(k.costVsBudget).toBe(25);
    expect(k.closed).toBe(50);
    expect(k.safety).toBe(1);
  });

  it('never invents a figure there is nothing to base it on', () => {
    const k = computeKpis({ jobs: [], machines, period, settings: DEFAULT_SETTINGS, now });
    expect([k.mtbf, k.mttr, k.response, k.pm, k.planned, k.costVsBudget, k.closed]).toEqual([null, null, null, null, null, null, null]);
    expect(k.availability).toBe(100);
    expect(kpiStatus(5, undefined, 'lower')).toBe('unset');
    expect(kpiStatus(5, 6, 'lower')).toBe('met');
    expect(kpiStatus(5, 6, 'higher')).toBe('missed');
    expect(kpiStatus(null, 6, 'higher')).toBe('none');
  });

  it('can be narrowed to a workshop or one machine', () => {
    const k = computeKpis({ jobs, machines, period, settings: DEFAULT_SETTINGS, now, workshop: 'Paint Shop' });
    expect([k.downtime, k.safety]).toEqual([0, 1]);
    expect(computeKpis({ jobs, machines, period, settings: DEFAULT_SETTINGS, now, machineId: 'KMC-MS-001' }).uptime).toBe(28);
  });

  it('adds the weekly summary figures', () => {
    const s = weeklySummary({ jobs: [...jobs, job({ status: 'ordered', completedAt: null, startedAt: null })], period });
    expect(s).toMatchObject({ reported: 3, resolved: 2, pending: 1, repairHours: 4, mttr: 2 });
    expect(Math.round(s.completionRate)).toBe(67);
    expect(Math.round(s.pendingRate)).toBe(33);
  });

  it('lists the jobs behind each dashboard figure', () => {
    const all = [...jobs, job({ id: 'open', status: 'ordered', completedAt: null, startedAt: null })];
    const scope = { jobs: all, period, settings: DEFAULT_SETTINGS, now };
    const s = weeklySummary({ jobs: all, period });
    expect(jobsBehind('reported', scope)).toHaveLength(s.reported);
    expect(jobsBehind('resolved', scope)).toHaveLength(s.resolved);
    expect(jobsBehind('pending', scope).map(j => j.id)).toEqual(['open']);
    expect(jobsBehind('downtime', scope, { shop: 'Machine Shop' }).every(j => j.workshop === 'Machine Shop')).toBe(true);
    const week = trend({ jobs: all, period })[0];
    expect(jobsBehind('reported', scope, { bucket: { start: period.start, end: period.start + 7 * 86400000 } })).toHaveLength(week.reported);
  });

  it('draws the trend and the downtime by workshop', () => {
    const t = trend({ jobs, period });
    expect(t[0]).toMatchObject({ label: '1-7', reported: 2, resolved: 2 });
    expect(downtimeByWorkshop({ jobs, period, settings: DEFAULT_SETTINGS, now })).toEqual([{ workshop: 'Machine Shop', hours: 4 }]);
  });
});

describe('forms', () => {
  it('totals spares and labour', () => expect(spareTotal([{ qty: 2, price: 500 }, { qty: '1.5', price: '1000' }, {}])).toBe(2500));
  it('shows how far a request has got', () => {
    expect(progressOf({ status: 'sent' })).toBe(1);
    expect(progressOf({ status: 'received', approvedAt: 0 })).toBe(2);
    expect(progressOf({ status: 'repairing' })).toBe(4);
    expect(progressOf({ status: 'closed' })).toBe(6);
  });
});

describe('machine list', () => {
  const existing = [
    { id: '1', workshop: 'Machine Shop', name: 'Laser', make: 'A', serial: '1' },
    { id: 'Press', workshop: 'Machine Shop', name: 'Press', make: 'P', serial: '' },
  ];
  it('knows a machine by its serial number, or by its name until it has one', () => {
    expect(machineKey({ name: 'Press', serial: ' 77 ' })).toBe('77');
    expect(machineKey({ name: 'Press', serial: '' })).toBe('Press');
  });
  it('shows what an upload would add and change, and leaves out repeats', () => {
    const rows = readMachineCsv('﻿Workshop,Equipment Name,Make/Model,Serial Number\r\n'
      + 'Machine Shop,Laser,B,1\r\nMachine Shop,Press,P,P-9\r\nPaint Shop,Booth,C,7\r\nPaint Shop,Booth 2,C,7\r\n'
      + 'Paint Shop,Dryer,,\r\nPaint Shop,dryer,,\r\nPaint Shop,,C,8\r\nPaint Shop,Laser,Z,\r\n');
    const r = compareUpload(existing, rows);
    expect(r.changed).toEqual([
      { workshop: 'Machine Shop', name: 'Laser', make: 'B', serial: '1', id: '1', was: '1' },
      { workshop: 'Machine Shop', name: 'Press', make: 'P', serial: 'P-9', id: 'P-9', was: 'Press' },   // serial added
    ]);
    expect(r.added.map(m => m.id)).toEqual(['7', 'Dryer', 'Laser']);
    expect(r.invalid.map(m => m.line)).toEqual([5, 7, 8]);
  });
  it('will not take a name that another machine without a serial uses', () => {
    const rows = readMachineCsv('Workshop,Equipment Name\r\nPaint Shop,Press\r\n');
    expect(compareUpload([...existing, { id: 'x', workshop: 'Paint Shop', name: 'Press', serial: '' }], rows).invalid[0].why).toMatch(/2 machines are called/);
  });
});

describe('isOutOfHours (Kampala time)', () => {
  const at = iso => Date.parse(iso);   // UTC; Kampala is UTC+3
  it('is in hours on a weekday inside the shift', () => {
    expect(isOutOfHours(at('2026-12-09T07:00:00Z'))).toBe(false);   // Wed 10:00
  });
  it('is out of hours before the shift, after it and at the weekend', () => {
    expect(isOutOfHours(at('2026-12-09T04:30:00Z'))).toBe(true);    // Wed 07:30
    expect(isOutOfHours(at('2026-12-09T13:00:00Z'))).toBe(true);    // Wed 16:00
    expect(isOutOfHours(at('2026-12-12T07:00:00Z'))).toBe(true);    // Sat 10:00
  });
  it('follows a night shift past midnight', () => {
    const night = { startHour: 22, hoursPerDay: 8, workDays: [1, 2, 3, 4, 5] };
    expect(isOutOfHours(at('2026-12-09T23:00:00Z'), night)).toBe(false);  // Thu 02:00, Wed shift
    expect(isOutOfHours(at('2026-12-10T06:00:00Z'), night)).toBe(true);   // Thu 09:00
  });
});

describe('split workshops', () => {
  it('lists Parts Making, Welding Line, Chassis Line and Warehouse apart', () => {
    for (const w of ['Parts Making', 'Welding Line', 'Chassis Line', 'Warehouse']) expect(WORKSHOPS).toContain(w);
    expect(WORKSHOPS).not.toContain('Parts Making & Welding Line');
    expect(WORKSHOPS).not.toContain('Chassis Line and Warehouse');
  });
  it('keeps an old name on offer while machines or requests still use it', () => {
    expect(workshopChoices(['Chassis Line and Warehouse', 'Warehouse', ''])).toEqual([...WORKSHOPS, 'Chassis Line and Warehouse']);
  });
  it('asks for one of the two new workshops when a list still has the old name', () => {
    const r = compareUpload([], [{ line: 2, workshop: 'Parts Making & Welding Line', name: 'Test press', make: '', serial: '' },
      { line: 3, workshop: 'warehouse', name: 'Test forklift', make: '', serial: '' }]);
    expect(r.invalid[0].why).toMatch(/now two workshops: put Parts Making or Welding Line/);
    expect(r.added.map(m => m.workshop)).toEqual(['Warehouse']);
  });
});
