import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadScripts } from './gsHarness';

// Maintenance requests, work orders and machines. Runs the real Apps Script.
const read = f => readFileSync(resolve(__dirname, `../../tools/mail-relay/${f}`), 'utf8');
const SOURCES = ['Code-with-email.gs', 'Mail.gs', 'Maintenance.gs'].map(read);
const ADMIN = { token: 'kmcisgood' };
const PW = 'Passw0rd-123';

describe('maintenance on the server', () => {
  let env, op, other, sue, boss, tech, chief;
  const login = async username => (await env.call({ action: 'login', username, password: PW })).session;
  const list = session => env.call({ action: 'maintList', session });
  const create = (session, data = {}) => env.call({
    action: 'maintCreate', session,
    data: JSON.stringify({ workshop: 'Trim Shop', machineId: 'KMC-TS-001', machineName: 'Test press', stationCode: 'T01-01', lineId: 'trim', urgency: 'medium', problem: 'Makes a noise', ...data }),
  });
  const act = (session, id, name, data = {}) => env.call({ action: 'maintAct', session, id, act: name, data: JSON.stringify(data) });
  const order = (id, extra = {}) => act(chief, id, 'order', { technician: 'tom', typeOfIssue: 'Mechanical', workType: 'breakdown', dateNeeded: '2026-12-10', ...extra });

  beforeEach(async () => {
    env = loadScripts(SOURCES);
    for (const u of [
      { username: 'op', role: 'user', fullName: 'Op One', email: 'op@kmc.example', department: 'Trim', position: 'Fitter', assignedStations: ['T01-01'] },
      { username: 'other', role: 'user', fullName: 'Other Person', email: 'other@kmc.example' },
      { username: 'sue', role: 'supervisor', fullName: 'Sue Super', email: 'sue@kmc.example', assignedStations: ['T01-01'] },
      { username: 'boss', role: 'supervisor', fullName: 'Paint Boss', email: 'paint@kmc.example', assignedStations: ['P01-01'] },
      { username: 'tom', role: 'user', fullName: 'Tom Tech', email: 'tom@kmc.example', roles: ['mainttech'] },
      { username: 'mary', role: 'user', fullName: 'Mary Maint', email: 'mary@kmc.example', roles: ['maintsup'] },
    ]) await env.call({ action: 'createDynamicUser', ...ADMIN, payload: JSON.stringify({ password: PW, ...u }) });
    [op, other, sue, boss, tech, chief] = await Promise.all(['op', 'other', 'sue', 'boss', 'tom', 'mary'].map(login));
    env.mail.length = 0;
  });

  it('refuses anyone who is not signed in', async () => {
    expect((await list('nope')).message).toBe('unauthorized');
    expect((await create('nope')).message).toBe('unauthorized');
  });

  it('fills the requester in from their account and waits for their supervisor', async () => {
    const { job } = await create(op, { name: 'Somebody Else' });
    expect(job).toMatchObject({ status: 'sent', name: 'Op One', email: 'op@kmc.example', department: 'Trim', designation: 'Fitter' });
    expect((await list(sue)).jobs.find(j => j.id === job.id).canApprove).toBe(true);
    expect((await list(boss)).jobs).toHaveLength(0);
    expect((await list(other)).jobs).toHaveLength(0);
    expect((await act(boss, job.id, 'approve')).message).toBe('not-allowed');
    expect((await act(op, job.id, 'approve')).message).toBe('not-allowed');
    expect((await act(sue, job.id, 'approve')).job).toMatchObject({ status: 'received', approvedBy: 'Sue Super' });
  });

  it('sends a halted line straight to maintenance and collects the approval after', async () => {
    const { job } = await create(op, { urgency: 'critical' });
    expect(job).toMatchObject({ status: 'received', machineStopped: true, approvedAt: 0 });
    expect(env.mail.some(m => String(m.to).concat(m.bcc).includes('mary@kmc.example'))).toBe(true);
    expect((await act(sue, job.id, 'approve')).job.approvedAt).toBeGreaterThan(0);
  });

  it('approves a supervisor\'s own request on sending', async () => {
    expect((await create(sue)).job).toMatchObject({ status: 'received', approvedBy: 'Sue Super' });
  });

  it('approves the maintenance engineer\'s own request on sending', async () => {
    expect((await create(chief)).job).toMatchObject({ status: 'received', approvedBy: 'Mary Maint' });
  });

  it('lets only maintenance supervisors issue work orders, numbered by month', async () => {
    const a = (await create(sue)).job, b = (await create(sue)).job;
    expect((await act(tech, a.id, 'order', {})).message).toBe('not-allowed');
    expect((await order(a.id, { technician: 'other' })).message).toBe('That person is not in the maintenance team.');
    const first = (await order(a.id)).job, second = (await order(b.id)).job;
    expect(first.woId).toMatch(/^\d{4}001$/);
    expect(second.woId).toMatch(/^\d{4}002$/);
    expect(first).toMatchObject({ status: 'ordered', technician: 'tom', technicianName: 'Tom Tech' });
    expect(env.mail.some(m => String(m.to).includes('tom@kmc.example'))).toBe(true);
    expect((await order(a.id)).job.woId).toBe(first.woId);   // reassigning keeps the number
  });

  it('runs a repair from start to sign-off, by the assigned technician', async () => {
    const { job } = await create(sue);
    await order(job.id);
    expect((await act(op, job.id, 'start')).message).toBe('not-allowed');
    expect((await act(tech, job.id, 'start')).job.status).toBe('repairing');
    expect((await act(tech, job.id, 'complete', {})).message).toBe('Describe the work done.');
    const done = (await act(tech, job.id, 'complete', { workDone: 'New bearing', safetyIncident: true, spares: [{ description: 'Bearing', qty: '2', price: '1500' }] })).job;
    expect(done).toMatchObject({ status: 'completed', safetyIncident: true, spares: [{ description: 'Bearing', qty: 2, price: 1500 }] });
    expect((await act(tech, job.id, 'close')).message).toBe('not-allowed');
    env.mail.length = 0;
    expect((await act(chief, job.id, 'close')).job).toMatchObject({ status: 'closed', closedBy: 'Mary Maint' });
    expect(String(env.mail[0].to)).toContain('sue@kmc.example');
    expect((await act(chief, job.id, 'cancel', { comment: 'x' })).message).toBe('That is not possible at this stage.');
  });

  it('shows technicians their own jobs and the maintenance supervisor everything', async () => {
    const { job } = await create(sue);
    await create(boss);
    await order(job.id);
    expect((await list(tech)).jobs.map(j => j.id)).toEqual([job.id]);
    const all = await list(chief);
    expect(all.jobs).toHaveLength(2);
    expect(all.technicians.map(t => t.username).sort()).toEqual(['mary', 'tom']);
    expect((await list(op)).technicians).toEqual([]);
  });

  it('needs a comment to return or cancel', async () => {
    const { job } = await create(op);
    expect((await act(sue, job.id, 'return')).message).toBe('Add a comment saying why.');
    expect((await act(sue, job.id, 'return', { comment: 'Which press?' })).job.status).toBe('returned');
    expect((await act(op, job.id, 'resubmit', { problem: 'The test press' })).job).toMatchObject({ status: 'sent', problem: 'The test press' });
    expect((await act(op, job.id, 'cancel', { comment: 'Fixed itself' })).job.status).toBe('cancelled');
  });

  it('keeps the machine list, changed only by the maintenance supervisor', async () => {
    const save = (session, machines) => env.call({ action: 'maintMachines', session, op: 'save', machines: JSON.stringify(machines) });
    const press = { workshop: 'Trim Shop', name: '=SUM(1)', make: 'A', serial: '007' };
    expect((await save(op, [press])).message).toBe('not-allowed');
    expect((await save(chief, [press])).status).toBe('ok');
    await save(chief, [{ ...press, make: 'B', was: '007' }]);
    expect((await list(op)).machines).toEqual([{ ...press, make: 'B', id: '007' }]);
    expect((await save(chief, [{ ...press, name: 'Other' }])).message).toMatch(/Serial number 007 is already used/);
    await env.call({ action: 'maintMachines', session: chief, op: 'remove', id: '007' });
    expect((await list(op)).machines).toEqual([]);
  });

  it('knows a machine by name until its serial is added, keeping its requests', async () => {
    const save = machines => env.call({ action: 'maintMachines', session: chief, op: 'save', machines: JSON.stringify(machines) });
    const dryer = { workshop: 'Trim Shop', name: 'Trim Air Dryer 1', make: '', serial: '' };
    expect((await save([dryer])).status).toBe('ok');
    expect((await save([{ ...dryer, make: 'X' }])).message).toMatch(/name Trim Air Dryer 1 is already used/);
    const { job } = await create(op, { machineId: 'Trim Air Dryer 1', machineName: 'Trim Air Dryer 1' });
    expect((await save([{ ...dryer, serial: 'L-1', was: 'Trim Air Dryer 1' }])).status).toBe('ok');
    const after = await list(chief);
    expect(after.machines).toEqual([{ ...dryer, serial: 'L-1', id: 'L-1' }]);
    expect(after.jobs.find(j => j.id === job.id).machineId).toBe('L-1');
  });

  it('keeps targets and budget, changed only by the maintenance supervisor', async () => {
    const save = session => env.call({ action: 'maintSettings', session, settings: JSON.stringify({ budgetMonthly: 500000, targets: { mttr: 4 } }) });
    expect((await save(tech)).message).toBe('not-allowed');
    await save(chief);
    expect((await list(chief)).settings).toMatchObject({ budgetMonthly: 500000, targets: { mttr: 4 }, hoursPerDay: 8 });
  });
});
