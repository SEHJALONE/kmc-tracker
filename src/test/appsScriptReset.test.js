import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadScripts } from './gsHarness';

// Why people stopped getting password reset codes, and what stops it recurring.
const CODE = readFileSync(resolve(__dirname, '../../tools/mail-relay/Code-with-email.gs'), 'utf8');
const MAIL = readFileSync(resolve(__dirname, '../../tools/mail-relay/Mail.gs'), 'utf8');
const ADMIN = { token: 'kmcisgood' };
const load = opts => loadScripts([CODE, MAIL], opts);

async function addUser(env, u) {
  const r = await env.call({ action: 'createDynamicUser', ...ADMIN, payload: JSON.stringify({ password: 'Passw0rd-123', ...u }) });
  expect(r.status).toBe('ok');
}
const ask = (env, identifier = 'op') => env.call({ action: 'requestPasswordReset', identifier });
const reset = (env, code, identifier = 'op') => env.call({ action: 'resetPassword', identifier, code, password: 'Brand-new-9' });
const codeIn = m => m.html.match(/>(\d{6})<\/p>/)[1];
const changeEmail = (env, email) => env.call({ action: 'updateDynamicUser', ...ADMIN, payload: JSON.stringify({ username: 'op', email }) });

describe('password reset codes', () => {
  it('sends straight away to a corrected email, even after the hourly limit', async () => {
    const env = load();
    await addUser(env, { username: 'op', role: 'user', email: 'wrong@kmc.example' });
    for (let i = 0; i < 4; i++) await ask(env);
    expect(env.mail).toHaveLength(3);
    await changeEmail(env, 'right@kmc.example');
    expect(await ask(env)).toMatchObject({ delivery: 'email', sent: true });
    expect(env.mail).toHaveLength(4);
    expect(String(env.mail[3].to)).toContain('right@kmc.example');
  });

  it('stops codes sent to the old address from working once the email changes', async () => {
    const env = load();
    await addUser(env, { username: 'op', role: 'user', email: 'wrong@kmc.example' });
    await ask(env);
    const old = codeIn(env.mail[0]);
    await changeEmail(env, 'right@kmc.example');
    expect((await reset(env, old)).message).toBe('invalid-code');
  });

  it('keeps an earlier code working when another is asked for', async () => {
    const env = load();
    await addUser(env, { username: 'op', role: 'user', email: 'op@kmc.example' });
    await ask(env);
    await ask(env);
    expect((await reset(env, codeIn(env.mail[0]))).status).toBe('ok');
    // ...and using one ends all of them.
    expect((await reset(env, codeIn(env.mail[1]))).message).toBe('invalid-code');
  });

  it('does not count emails that failed towards the hourly limit', async () => {
    const env = load({ quota: 0 });
    await addUser(env, { username: 'op', role: 'user', email: 'op@kmc.example' });
    for (let i = 0; i < 5; i++) expect(await ask(env)).toMatchObject({ delivery: 'admin', reason: 'mail-failed' });
  });

  it('shows where the code went without giving the address away', async () => {
    const env = load();
    await addUser(env, { username: 'op', role: 'user', email: 'john.okello@gmail.com' });
    expect((await ask(env)).hint).toBe('j***o@gmail.com');
    expect((await ask(env, 'john.okello@gmail.com')).hint).toBe('');
  });

  it('still sends codes when other email is being held back to protect the daily limit', async () => {
    const env = load({ quota: 10 });
    await addUser(env, { username: 'op', role: 'user', email: 'op@kmc.example' });
    expect(await ask(env)).toMatchObject({ delivery: 'email', sent: true });
    expect(() => env.sandbox.mailSend_({ to: ['x@kmc.example'], subject: 's', html: 'h' })).toThrow(/kept for password codes/);
  });

  it('records what happened to every request, never the code', async () => {
    const env = load();
    await addUser(env, { username: 'op', role: 'user', email: 'op@kmc.example' });
    await ask(env);
    const rows = env.rows('mail_log');
    expect(rows[0]).toEqual(['timestamp', 'kind', 'account', 'outcome', 'quota_left']);
    expect(rows[1].slice(1, 4)).toEqual(['password-code', 'op', 'sent']);
    expect(JSON.stringify(rows)).not.toContain(codeIn(env.mail[0]));
  });
});

describe('open task reminders', () => {
  it('stops after a few, so forgotten tasks cannot use up the day\'s email', async () => {
    const env = load();
    const t0 = Date.parse('2026-12-01T06:00:00Z'), HOUR = 3600000;
    const task = { status: 'open', startedAt: new Date(t0).toISOString(), expectedEnd: new Date(t0 + HOUR).toISOString() };
    const due = env.sandbox.taskReminderDue_;
    expect(due({ ...task, reminderCount: 0 })).toBe(t0 + HOUR);
    expect(due({ ...task, reminderCount: 3, lastReminderAt: new Date(t0 + 20 * HOUR).toISOString() })).not.toBeNull();
    expect(due({ ...task, reminderCount: 4, lastReminderAt: new Date(t0 + 20 * HOUR).toISOString() })).toBeNull();
  });
});
