import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadScripts } from './gsHarness';
import { buildDelay, delayFormState, delayLabel, delayMinutes } from '../utils/delay';
import { activityTimesFromTask, cleanActivityTimes } from '../utils/activityTimes';

const SOURCE = readFileSync(resolve(__dirname, '../../tools/mail-relay/Code-with-email.gs'), 'utf8');
const ID = '0f8c2a6e-1b2c-4d3e-8f90-123456789abc';
const card = (over = {}) => ({
  recordId: ID, timestamp: '2026-11-14T08:00:00.000Z', busModel: '12m KDC', project: '45 Bus Project', vin: 'VIN123',
  line: 'Paint Shop', station: 'Primer', stationCode: 'P01-01', clockIn: '2026-11-14T08:00', clockOut: '2026-11-14T09:00',
  actualTime: 60, designedTime: 55, activityStatuses: { Sanding: 'complete', Masking: 'complete' },
  activityTimes: { Sanding: 25, Masking: '' }, resourcesUsed: {}, operators: ['A. Op'], approvalStatus: 'pending_review', submittedBy: 'A. Op',
  ...over,
});
const col = (rows, name) => rows[0].indexOf(name);
const ADMIN = { token: 'kmcisgood' };
// The card's filer (card().submittedBy), another operator, and a supervisor - each signed in.
async function people(env) {
  const make = async (username, role, fullName) => {
    await env.call({ action: 'createDynamicUser', ...ADMIN, payload: JSON.stringify({ username, role, fullName, password: 'Passw0rd-123' }) });
    return (await env.call({ action: 'login', username, password: 'Passw0rd-123' })).session;
  };
  return { op: await make('a.op', 'user', 'A. Op'), other: await make('b.op', 'user', 'B. Op'), sup: await make('sup', 'supervisor', 'Sup') };
}
const edit = (env, session, fields) => env.call({ session, payload: JSON.stringify({ action: 'updateSubmission', ...fields }) });

describe('Travel Card record id and activity minutes (Apps Script)', () => {
  it('keeps the id the site made, records minutes per activity, and never files a resend twice', async () => {
    const env = loadScripts([SOURCE]);
    expect((await env.call({ payload: JSON.stringify(card()) })).id).toBe(ID);
    const again = await env.call({ payload: JSON.stringify(card()) });
    expect(again).toMatchObject({ status: 'ok', id: ID, duplicate: true });
    const subs = env.rows('submissions');
    expect(subs.length).toBe(2);
    expect(subs[1][col(subs, 'record_id')]).toBe(ID);
    const acts = env.rows('activities');
    const byName = Object.fromEntries(acts.slice(1).map(r => [r[col(acts, 'activity')], r[col(acts, 'time_min')]]));
    expect(byName).toEqual({ Sanding: 25, Masking: '' });
  });

  it('makes its own id when the site sends none or a bad one', async () => {
    const env = loadScripts([SOURCE]);
    const r = await env.call({ payload: JSON.stringify(card({ recordId: 'not-a-uuid' })) });
    expect(r.status).toBe('ok');
    expect(r.id).not.toBe('not-a-uuid');
  });

  it('a resubmission after rejection goes back to pending review with the corrected VIN everywhere', async () => {
    const env = loadScripts([SOURCE]);
    const { op, sup } = await people(env);
    await env.call({ payload: JSON.stringify(card()) });
    await edit(env, sup, { recordId: ID, reviewOnly: true, approvalStatus: 'rejected', reviewer: 'Sup', reviewComments: 'wrong VIN' });
    const r = await edit(env, op, { requireStillPending: true, _fullEdit: true, ...card({ vin: 'VIN999', activityTimes: { Sanding: 30 } }), approvalStatus: 'pending_review' });
    expect(r.status).toBe('ok');
    const subs = env.rows('submissions');
    expect(subs[1][col(subs, 'vin')]).toBe('VIN999');
    expect(subs[1][col(subs, 'approval_status')]).toBe('pending_review');
    const acts = env.rows('activities');
    expect(acts.slice(1).every(row => row[col(acts, 'vin')] === 'VIN999')).toBe(true);
    expect(acts.find(row => row[col(acts, 'activity')] === 'Sanding')[col(acts, 'time_min')]).toBe(30);
  });
});

// Card edits used to need no sign-in at all (anyone with a card id could
// change it). Nov 2026: a session is required and checked.
describe('who may change a card', () => {
  it('refuses an edit with no sign-in or a forged one', async () => {
    const env = loadScripts([SOURCE]);
    await env.call({ payload: JSON.stringify(card()) });
    expect((await edit(env, '', { recordId: ID, line: 'Machine Shop' })).message).toBe('unauthorized');
    expect((await edit(env, 'forged.x', { recordId: ID, line: 'Machine Shop' })).message).toBe('unauthorized');
    expect(env.rows('submissions')[1][col(env.rows('submissions'), 'production_line')]).toBe('Paint Shop');
  });

  it("refuses someone else's card, and an owner deciding their own review", async () => {
    const env = loadScripts([SOURCE]);
    const { op, other } = await people(env);
    await env.call({ payload: JSON.stringify(card()) });
    expect((await edit(env, other, { recordId: ID, vin: 'HACK' })).message).toBe('not-your-card');
    // The owner may correct the card, but an "approve" they send is ignored.
    expect((await edit(env, op, { recordId: ID, vin: 'VIN555', approvalStatus: 'approved', reviewer: 'Me', reviewComments: 'fine' })).status).toBe('ok');
    const subs = env.rows('submissions');
    expect(subs[1][col(subs, 'vin')]).toBe('VIN555');
    expect(subs[1][col(subs, 'approval_status')]).toBe('pending_review');
    expect(subs[1][col(subs, 'reviewer')]).toBe('');
  });

  it('lets Production Management complete any card before approval, never decide it', async () => {
    const env = loadScripts([SOURCE]);
    const { sup } = await people(env);
    const pm = async (username, payload) => {
      await env.call({ action: 'createDynamicUser', ...ADMIN, payload: JSON.stringify({ username, password: 'Passw0rd-123', ...payload }) });
      return (await env.call({ action: 'login', username, password: 'Passw0rd-123' })).session;
    };
    const main = await pm('pm.main', { role: 'prodmgmt', fullName: 'P. Main' });
    const extra = await pm('pm.extra', { role: 'user', roles: ['prodmgmt'], fullName: 'P. Extra' });
    await env.call({ payload: JSON.stringify(card()) });
    const r = await edit(env, main, { recordId: ID, _fullEdit: true, requireStillPending: true, ...card({ vin: 'VIN777', operators: ['A. Op', 'C. Op'] }), approvalStatus: 'approved', reviewer: 'PM' });
    expect(r.status).toBe('ok');
    let subs = env.rows('submissions');
    expect(subs[1][col(subs, 'vin')]).toBe('VIN777');
    expect(subs[1][col(subs, 'approval_status')]).toBe('pending_review');
    expect(subs[1][col(subs, 'reviewer')]).toBe('');
    expect((await edit(env, extra, { recordId: ID, generalComments: 'clock-out added' })).status).toBe('ok');
    // The signature PIN and the approval stay with reviewers.
    expect((await edit(env, main, { recordId: ID, reviewOnly: true, approvalStatus: 'approved', signPin: '1234' })).message).toBe('sign-needs-approval');
    expect((await edit(env, sup, { recordId: ID, reviewOnly: true, approvalStatus: 'approved', reviewer: 'Sup' })).status).toBe('ok');
    expect((await edit(env, main, { recordId: ID, vin: 'LATE' })).message).toBe('already-approved');
    subs = env.rows('submissions');
    expect(subs[1][col(subs, 'vin')]).toBe('VIN777');
  });

  it('locks an approved card for its owner but not for a supervisor', async () => {
    const env = loadScripts([SOURCE]);
    const { op, sup } = await people(env);
    await env.call({ payload: JSON.stringify(card()) });
    expect((await edit(env, sup, { recordId: ID, reviewOnly: true, approvalStatus: 'approved', reviewer: 'Sup' })).status).toBe('ok');
    expect((await edit(env, op, { recordId: ID, vin: 'LATE' })).message).toBe('already-approved');
    expect((await edit(env, sup, { recordId: ID, line: 'Trim Line & Final Assembly — KDC' })).status).toBe('ok');
    const subs = env.rows('submissions');
    expect(subs[1][col(subs, 'production_line')]).toBe('Trim Line & Final Assembly — KDC');
  });
});

describe('unexpected delay minutes', () => {
  it('keeps exact minutes and typed "other" reasons', () => {
    const d = buildDelay(['Machine', 'Waiting for crane'], { Machine: '20', 'Waiting for crane': '45' });
    expect(d).toEqual({ types: ['Machine', 'Waiting for crane'], minutes: { Machine: 20, 'Waiting for crane': 45 } });
    expect(delayLabel(d, 'Waiting for crane')).toBe('45 min');
    expect(buildDelay([], {})).toBeNull();
  });
  it('still reads cards filed with time ranges', () => {
    const old = { types: ['Man', 'Method'], ranges: { Man: '15-30' } };
    expect(delayMinutes(old, 'Man')).toBe(22.5);
    expect(delayLabel(old, 'Man')).toBe('15–30 min');
    expect(delayLabel(old, 'Method')).toBe('flagged');
    expect(delayFormState(old)).toEqual({ types: ['Man', 'Method'], minutes: { Man: '22.5' } });
  });
});

describe('activity minutes', () => {
  it('drops blanks, zeros and removed activities', () => {
    expect(cleanActivityTimes({ A: '12', B: '', C: '0', D: '5' }, ['A', 'B', 'C'])).toEqual({ A: 12 });
  });
  it('prefills from a Start/End task’s tick times', () => {
    const t = activityTimesFromTask('2026-11-14T08:00:00Z', [
      { name: 'B', doneAt: '2026-11-14T08:50:00Z' }, { name: 'A', doneAt: '2026-11-14T08:20:00Z' }, { name: 'C', doneAt: '' },
    ]);
    expect(t).toEqual({ A: 20, B: 30 });
  });
});

import { syncTaskActivities } from '../utils/taskActivities';
describe('open Start/End tasks follow catalog edits', () => {
  const task = { status: 'open', activities: [
    { name: 'Old A', doneAt: '2026-11-16T08:10:00Z' }, { name: 'Old B', doneAt: '' }, { name: 'Mine', doneAt: '', added: true }, { name: 'C', doneAt: '' },
  ] };
  it('takes the catalog list and order, keeping ticks, ticked work and hand-added rows', () => {
    const next = syncTaskActivities(task, ['C', 'New D', 'Old A']);
    expect(next).toEqual([
      { name: 'C', doneAt: '' }, { name: 'New D', doneAt: '' }, { name: 'Old A', doneAt: '2026-11-16T08:10:00Z' },
      { name: 'Mine', doneAt: '', added: true },
    ]);
  });
  it('changes nothing when the list already matches, or for job orders and closed tasks', () => {
    expect(syncTaskActivities(task, ['Old A', 'Old B', 'C'])).toEqual([
      { name: 'Old A', doneAt: '2026-11-16T08:10:00Z' }, { name: 'Old B', doneAt: '' }, { name: 'C', doneAt: '' }, { name: 'Mine', doneAt: '', added: true },
    ]);
    const same = { status: 'open', activities: [{ name: 'A', doneAt: '' }] };
    expect(syncTaskActivities(same, ['A'])).toBeNull();
    expect(syncTaskActivities({ ...task, jobOrderId: 'JO-1' }, ['X'])).toBeNull();
    expect(syncTaskActivities({ ...task, status: 'closed' }, ['X'])).toBeNull();
  });
});

// A screen that failed to load a card's rows shows none of them; saving that
// screen used to delete them from the sheet for good.
describe('a full edit never wipes rows it did not receive', () => {
  const rowsFor = (env, tab) => env.rows(tab).slice(1).filter(r => r[0] === ID).length;
  const filed = async () => {
    const env = loadScripts([SOURCE]);
    const { sup } = await people(env);
    await env.call({ payload: JSON.stringify(card()) });
    return { env, sup };
  };

  it('refuses an edit that would erase the activities, and changes nothing', async () => {
    const { env, sup } = await filed();
    const r = await edit(env, sup, { _fullEdit: true, ...card({ vin: 'VIN999', activityStatuses: {}, activityTimes: {} }) });
    expect(r.message).toBe('would-erase-activities');
    expect(rowsFor(env, 'activities')).toBe(2);
    expect(env.rows('submissions')[1][col(env.rows('submissions'), 'vin')]).toBe('VIN123');
  });

  it('refuses an edit that would erase the operators', async () => {
    const { env, sup } = await filed();
    const r = await edit(env, sup, { _fullEdit: true, ...card({ operators: [] }) });
    expect(r.message).toBe('would-erase-operators');
    expect(rowsFor(env, 'operators')).toBe(1);
  });

  it('still allows a card that never had activities to be edited', async () => {
    const env = loadScripts([SOURCE]);
    const { sup } = await people(env);
    await env.call({ payload: JSON.stringify(card({ activityStatuses: {}, activityTimes: {} })) });
    const r = await edit(env, sup, { _fullEdit: true, ...card({ activityStatuses: {}, activityTimes: {}, vin: 'VIN999' }) });
    expect(r.status).toBe('ok');
  });
});
