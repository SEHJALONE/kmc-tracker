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

describe('names typed on cards join the staff list', () => {
  let env, op;
  beforeEach(async () => {
    env = loadScripts(SOURCES);
    for (const u of [{ username: 'boss', role: 'systemadmin', fullName: 'Sys Admin' }, { username: 'op', role: 'user', fullName: 'Op One' }]) {
      await env.call({ action: 'createDynamicUser', ...ADMIN, payload: JSON.stringify({ password: PW, ...u }) });
    }
    const admin = (await env.call({ action: 'login', username: 'boss', password: PW })).session;
    op = (await env.call({ action: 'login', username: 'op', password: PW })).session;
    await env.call({ action: 'staffSave', session: admin, mode: 'replace', staff: JSON.stringify([{ name: 'Amani Kigozzi', aliases: ['Amani Kigozi'] }]) });
  });

  it('adds full names nobody on the list has, from any signed-in person', async () => {
    const r = await env.call({ action: 'staffAddNames', session: op, names: JSON.stringify(['kigozi amani', 'Juma', 'new  PERSON', 'New Person']) });
    expect(r).toMatchObject({ status: 'ok', added: 1 });
    const list = (await env.call({ action: 'staffList', session: op })).staff;
    expect(list.map(s => [s.name, s.department])).toEqual([['Amani Kigozzi', ''], ['New Person', 'Added from a card']]);
    expect((await env.call({ action: 'staffAddNames', session: 'nope', names: '["A B"]' })).message).toBe('unauthorized');
  });

  it('a later upload keeps them, unless they are now someone on the list', async () => {
    await env.call({ action: 'staffAddNames', session: op, names: JSON.stringify(['New Person', 'Other Person']) });
    const admin = (await env.call({ action: 'login', username: 'boss', password: PW })).session;
    const r = await env.call({ action: 'staffSave', session: admin, mode: 'replace', staff: JSON.stringify([{ name: 'Amani Kigozzi' }, { name: 'Other Person', department: 'PRODUCTION' }]) });
    expect(r.staff.map(s => [s.name, s.department])).toEqual([['Amani Kigozzi', ''], ['New Person', 'Added from a card'], ['Other Person', 'PRODUCTION']]);
  });
});

describe('directors and email', () => {
  let env;
  beforeEach(async () => {
    env = loadScripts(SOURCES);
    for (const u of [
      { username: 'dir', role: 'director', email: 'dir@kmc.example', fullName: 'Dee Rector' },
      { username: 'sup', role: 'supervisor', email: 'sup@kmc.example', fullName: 'Sue Pervisor' },
    ]) await env.call({ action: 'createDynamicUser', ...ADMIN, payload: JSON.stringify({ password: PW, ...u }) });
  });
  const send = extra => env.sandbox.mailSend_({ to: ['dir@kmc.example'], bcc: ['sup@kmc.example'], subject: 'x', html: 'x', ...extra });

  it('get no automatic email until they switch it on', async () => {
    send();
    expect([...env.mail[0].to, ...(env.mail[0].bcc || [])]).toEqual(['sup@kmc.example']);
    const session = (await env.call({ action: 'login', username: 'dir', password: PW })).session;
    const r = await env.call({ action: 'updateMyProfile', session, payload: JSON.stringify({ wantsEmail: true }) });
    expect(r.user.wantsEmail).toBe(true);
    send();
    expect([...env.mail[1].to, ...(env.mail[1].bcc || [])].sort()).toEqual(['dir@kmc.example', 'sup@kmc.example']);
  });

  it('still get emails they asked for (reports, password codes)', () => {
    send({ requested: true, bcc: [] });
    send({ urgent: true, bcc: [] });
    expect(env.mail.map(m => m.to[0])).toEqual(['dir@kmc.example', 'dir@kmc.example']);
  });
});
