// Who is asking, and who may save. The website server asks the script who a
// session belongs to before it hands out any data.
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadScripts } from './gsHarness';

const SOURCE = readFileSync(resolve(__dirname, '../../tools/mail-relay/Code-with-email.gs'), 'utf8');
const ADMIN = { token: 'kmcisgood' };

async function signedIn(env, username, role, extra = {}) {
  await env.call({ action: 'createDynamicUser', ...ADMIN, payload: JSON.stringify({ username, role, fullName: username, password: 'Passw0rd-123', ...extra }) });
  return (await env.call({ action: 'login', username, password: 'Passw0rd-123' })).session;
}

const ID = '0f8c2a6e-1b2c-4d3e-8f90-123456789abc';
const CARD = {
  recordId: ID, timestamp: '2026-12-04T08:00:00.000Z', busModel: '12m KDC', project: 'P', vin: 'VIN123',
  line: 'Paint Shop', station: 'Primer', stationCode: 'P01-01', actualTime: 60, designedTime: 55,
  activityStatuses: { Sanding: 'complete' }, operators: ['A. Op'], approvalStatus: 'pending_review', submittedBy: 'a.op',
};
// One request per kind of save, shaped the way the site sends it.
const viaAction = (action, fields) => ({ action, payload: JSON.stringify(fields) });
const viaPayload = (action, fields) => ({ payload: JSON.stringify({ action, ...fields }) });
const SAVES = {
  card: { payload: JSON.stringify(CARD) },
  saveNCR: viaAction('saveNCR', { description: 'x' }),
  updateNCR: viaAction('updateNCR', { ncrId: 'NCR-1', status: 'Closed' }),
  addStationConsumable: { action: 'addStationConsumable', code: 'P01-01', name: 'Tape' },
  deleteStationConsumable: { action: 'deleteStationConsumable', code: 'P01-01', name: 'Tape' },
  saveHandover: viaPayload('saveHandover', {}),
  updateHandover: viaPayload('updateHandover', { id: 'h1' }),
  saveMOC: viaPayload('saveMOC', {}),
  updateMOC: viaPayload('updateMOC', { id: 'm1' }),
  saveBusSighting: viaPayload('saveBusSighting', { vin: 'VIN123' }),
  deleteBusSighting: viaPayload('deleteBusSighting', { id: 's1' }),
  saveMachine: viaPayload('saveMachine', {}),
  updateMachine: viaPayload('updateMachine', { id: 'm1' }),
  saveMachineRate: viaPayload('saveMachineRate', {}),
  saveStaffRate: viaPayload('saveStaffRate', { rate: 1000 }),
  saveEnergyRate: viaPayload('saveEnergyRate', {}),
};
const trackerRows = env => JSON.stringify([...env.sheets.tracker.sheets].map(([name, sh]) => [name, sh.rows]));
const log = env => env.rows('save_log').slice(1).map(([, username, kind, id]) => ({ username, kind, id }));
const turnOn = env => env.sandbox.requireSignInForSaves();

describe('who may save', () => {
  let env, op, sup, cee;
  beforeEach(async () => {
    env = loadScripts([SOURCE]);
    op = await signedIn(env, 'a.op', 'user');
    sup = await signedIn(env, 'sup', 'supervisor');
    cee = await signedIn(env, 'c.cee', 'user', { roles: ['cee'] });
  });

  it('accepts unsigned saves while the switch is off and notes them', async () => {
    expect((await env.call({ ...SAVES.card })).status).toBe('ok');
    expect(env.rows('save_log')[0]).toEqual(['timestamp', 'username', 'kind', 'record_id', 'client']);
    expect(log(env)).toEqual([{ username: '', kind: 'card', id: ID }]);
  });

  it('records who saved', async () => {
    await env.call({ ...SAVES.card, session: op });
    expect(log(env)).toEqual([{ username: 'a.op', kind: 'card', id: ID }]);
  });

  it('takes the session from inside the payload too, and never files it', async () => {
    turnOn(env);
    expect((await env.call({ payload: JSON.stringify({ ...CARD, session: op }) })).status).toBe('ok');
    expect(log(env)[0].username).toBe('a.op');
    expect(trackerRows(env)).not.toContain(op);
  });

  it('refuses every kind of save unsigned once the switch is on', async () => {
    turnOn(env);
    const before = trackerRows(env);
    for (const [kind, params] of Object.entries(SAVES)) {
      expect([kind, (await env.call({ ...params })).message]).toEqual([kind, 'unauthorized']);
    }
    expect(trackerRows(env)).toBe(before);
    expect(log(env)).toEqual([]);
  });

  it('lets any signed-in account file the everyday saves', async () => {
    turnOn(env);
    for (const kind of ['card', 'saveNCR', 'addStationConsumable', 'saveHandover', 'saveMOC']) {
      expect([kind, (await env.call({ ...SAVES[kind], session: op })).status]).toEqual([kind, 'ok']);
    }
  });

  it('holds sightings and rates to their roles', async () => {
    turnOn(env);
    for (const kind of ['saveStaffRate', 'saveBusSighting', 'saveMachine', 'deleteBusSighting']) {
      expect([kind, (await env.call({ ...SAVES[kind], session: op })).message]).toEqual([kind, 'not-allowed']);
    }
    expect((await env.call({ ...SAVES.saveBusSighting, session: sup })).status).toBe('ok');
    expect((await env.call({ ...SAVES.saveStaffRate, session: sup })).message).toBe('not-allowed');
    expect((await env.call({ ...SAVES.saveStaffRate, session: cee })).status).toBe('ok');
  });

  it('can be switched back off', async () => {
    turnOn(env);
    env.sandbox.allowUnsignedSaves();
    expect((await env.call({ ...SAVES.card })).status).toBe('ok');
  });

  it('a resent card is filed once', async () => {
    turnOn(env);
    await env.call({ ...SAVES.card, session: op });
    expect(await env.call({ ...SAVES.card, session: op })).toMatchObject({ status: 'ok', duplicate: true });
    expect(env.rows('submissions').length).toBe(2);
  });

  it('checks for a resent card and writes it under one lock, so two sends cannot both file it', async () => {
    let held = 0, wroteHeld = null;
    env.sandbox.LockService = { getScriptLock: () => ({ waitLock() { held += 1; }, releaseLock() { held -= 1; } }) };
    await env.call({ ...SAVES.card });
    const sheet = env.sheets.tracker.getSheetByName('submissions');
    const write = sheet.getRange.bind(sheet);
    sheet.getRange = (...a) => { wroteHeld = held; return write(...a); };
    await env.call({ payload: JSON.stringify({ ...CARD, recordId: ID.replace('0f', '1f') }) });
    expect(wroteHeld).toBeGreaterThan(0);
    expect(held).toBe(0);
  });

  it('does not note requests it does not recognise', async () => {
    expect((await env.call(viaPayload('somethingNew', {}))).message).toBe('unknown-action');
    expect(log(env)).toEqual([]);
  });

  it('keeps only the newest 5000 notes', async () => {
    await env.call({ ...SAVES.card });
    const sheet = env.sheets.priv.getSheetByName('save_log');
    for (let i = 0; i < 4999; i++) sheet.appendRow(['t', 'old', 'card', String(i)]);
    await env.call({ ...SAVES.saveNCR, session: op });
    const notes = log(env);
    expect(notes.length).toBe(5000);
    expect(notes[0].id).toBe('0');
    expect(notes.at(-1).kind).toBe('saveNCR');
  });

  it('saves even when the note cannot be written', async () => {
    const read = env.sheets.priv.getSheetByName.bind(env.sheets.priv);
    env.sheets.priv.getSheetByName = name => { if (name === 'save_log') throw new Error('full'); return read(name); };
    expect((await env.call({ ...SAVES.card })).status).toBe('ok');
    expect(env.rows('submissions').length).toBe(2);
  });

  it('never lets a record id become a formula in the private sheet', async () => {
    await env.call(viaPayload('updateHandover', { id: '=IMPORTXML("http://x","//a")' }));
    expect(log(env)[0].id.startsWith('=')).toBe(false);
  });
});

describe('what the save log and the lock record', () => {
  let env;
  beforeEach(() => { env = loadScripts([SOURCE]); });

  it('notes which site version sent each kind of save', async () => {
    for (const kind of ['card', 'saveNCR', 'addStationConsumable', 'saveHandover']) await env.call({ ...SAVES[kind], client: '2' });
    await env.call({ ...SAVES.saveMOC });
    await env.call({ ...SAVES.saveMOC, client: '=1+1' });
    expect(env.rows('save_log').slice(1).map(r => r[4])).toEqual(['2', '2', '2', '2', '', '11']);
  });

  it('writes a card through to the sheet before letting the next one look', async () => {
    const order = [];
    env.sandbox.LockService = { getScriptLock: () => ({ waitLock() {}, releaseLock() { order.push('release'); } }) };
    env.sandbox.SpreadsheetApp.flush = () => order.push('flush');
    await env.call({ ...SAVES.card });
    expect(order.slice(-2)).toEqual(['flush', 'release']);
  });
});

describe('asking who a session belongs to', () => {
  let env, op;
  beforeEach(async () => {
    env = loadScripts([SOURCE]);
    op = await signedIn(env, 'a.op', 'user');
  });

  it('says who a session belongs to', async () => {
    expect(await env.call({ action: 'checkSession', session: op }))
      .toEqual({ status: 'ok', user: { username: 'a.op', role: 'user', roles: [], landing: null } });
  });

  it('refuses a missing, forged or deleted-account session', async () => {
    for (const session of ['', 'forged.x']) {
      expect((await env.call({ action: 'checkSession', session })).message).toBe('unauthorized');
    }
    await env.call({ action: 'deleteDynamicUser', ...ADMIN, username: 'a.op' });
    expect((await env.call({ action: 'checkSession', session: op })).message).toBe('unauthorized');
  });
});
