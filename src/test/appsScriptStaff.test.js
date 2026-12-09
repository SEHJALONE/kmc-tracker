import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadScripts } from './gsHarness';

// The staff list (Staff.gs). Runs the real Apps Script against fake sheets.
const read = f => readFileSync(resolve(__dirname, `../../tools/mail-relay/${f}`), 'utf8');
const SOURCES = ['Code-with-email.gs', 'Mail.gs', 'Staff.gs'].map(read);
const ADMIN = { token: 'kmcisgood' };
const PW = 'Passw0rd-123';

describe('staff list on the server', () => {
  let env, admin, op;
  const login = async username => (await env.call({ action: 'login', username, password: PW })).session;
  const list = session => env.call({ action: 'staffList', session });
  const save = (session, staff, extra = {}) => env.call({ action: 'staffSave', session, staff: JSON.stringify(staff), ...extra });
  const fix = (session, extra = {}) => env.call({ action: 'staffFixNames', session, ...extra });

  beforeEach(async () => {
    env = loadScripts(SOURCES);
    for (const u of [
      { username: 'boss', role: 'systemadmin', fullName: 'Sys Admin' },
      { username: 'amani', role: 'user', fullName: 'Amani Kigozzi', designation: 'Fitter' },
      { username: 'op', role: 'user', fullName: 'Op One' },
    ]) await env.call({ action: 'createDynamicUser', ...ADMIN, payload: JSON.stringify({ password: PW, ...u }) });
    [admin, op] = await Promise.all(['boss', 'op'].map(login));
    const ops = env.sheets.tracker.insertSheet('operators');
    ops.appendRow(['record_id', 'timestamp', 'station_code', 'vin', 'project', 'operator_name']);
    ops.appendRow(['r1', '', 'C01-01', 'V1', 'P', 'Amani Kigozi']);
    ops.appendRow(['r2', '', 'C01-01', 'V2', 'P', 'KIGOZZI AMANI']);
    ops.appendRow(['r3', '', 'C01-01', 'V3', 'P', 'Someone Else']);
  });

  it('needs a sign-in, and only an administrator may change it', async () => {
    expect((await list('nope')).message).toBe('unauthorized');
    expect((await save(op, [{ name: 'X Y' }])).message).toBe('not-allowed');
    expect((await fix(op, { dryRun: '1' })).message).toBe('not-allowed');
  });

  it('keeps names in the private spreadsheet, tidied, and links accounts by name', async () => {
    const r = await save(admin, [{ name: 'AMANI  KIGOZZI', department: 'PRODUCTION', designation: 'Technician', aliases: ['Amani Kigozi'] }, { name: 'namatovu-acheng ruth' }], { mode: 'replace' });
    expect(r.staff.map(s => s.name)).toEqual(['Amani Kigozzi', 'Namatovu-Acheng Ruth']);
    expect(env.sheets.priv.getSheetByName('staff_directory')).toBeTruthy();
    expect(env.sheets.tracker.getSheetByName('staff_directory')).toBeNull();
    const seen = await list(op);
    expect(seen.staff[0]).toEqual({ name: 'Amani Kigozzi', department: 'PRODUCTION', aliases: ['Amani Kigozi'], username: 'amani' });
    expect(seen.accounts).toEqual([]);                       // account list and designations: admins only
    expect((await list(admin)).staff[0].designation).toBe('Technician');
  });

  it('a new upload keeps spellings and links; a change to one person sets them', async () => {
    await save(admin, [{ name: 'Amani Kigozzi', aliases: ['Amani Kigozi'], username: 'op' }], { mode: 'replace' });
    let r = await save(admin, [{ name: 'Amani Kigozzi', department: 'PRODUCTION' }, { name: 'New Person' }], { mode: 'replace' });
    expect(r.staff.find(s => s.name === 'Amani Kigozzi')).toMatchObject({ aliases: ['Amani Kigozi'], username: 'op', linked: 'manual' });
    r = await save(admin, [{ name: 'Amani Kigozzi', aliases: [] }]);
    expect(r.staff.find(s => s.name === 'Amani Kigozzi').aliases).toEqual([]);
    r = await save(admin, [], { remove: JSON.stringify(['New Person']) });
    expect(r.staff.map(s => s.name)).toEqual(['Amani Kigozzi']);
  });

  it('puts names on filed cards right, logs it, and can undo it', async () => {
    await save(admin, [{ name: 'Amani Kigozzi', aliases: ['Amani Kigozi'] }], { mode: 'replace' });
    const dry = await fix(admin, { dryRun: '1' });
    expect(dry.changed).toBe(2);
    expect(env.rows('operators')[1][5]).toBe('Amani Kigozi');   // a dry run changes nothing
    expect((await fix(admin)).changed).toBe(2);
    expect(env.rows('operators').slice(1).map(r => r[5])).toEqual(['Amani Kigozzi', 'Amani Kigozzi', 'Someone Else']);
    expect(env.rows('operator_name_fixes')).toHaveLength(3);
    expect((await fix(admin, { dryRun: '1' })).changed).toBe(0);
    expect((await fix(admin, { undo: '1' })).changed).toBe(2);
    expect(env.rows('operators').slice(1).map(r => r[5])).toEqual(['Amani Kigozi', 'KIGOZZI AMANI', 'Someone Else']);
  });
});
