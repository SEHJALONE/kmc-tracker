// The mail job proves to the site that it may fetch the report.
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadScripts } from './gsHarness';

const read = name => readFileSync(resolve(__dirname, '../../tools/mail-relay', name), 'utf8');

describe('the report key', () => {
  let env, sent;
  beforeEach(() => {
    env = loadScripts([read('Code-with-email.gs'), read('Mail.gs')]);
    sent = [];
    env.sandbox.UrlFetchApp = { fetch: (url, options) => {
      sent.push(options);
      return { getResponseCode: () => 200, getHeaders: () => ({}), getBlob: () => ({ setName() { return this; }, getName: () => 'x' }) };
    } };
    env.sandbox.setScheduledReportRecipients('a@kmc.example');
    env.sandbox.installDailyReportTrigger();
  });

  it('goes with every report request once it is set', () => {
    env.sandbox.setReportKey();
    const key = env.props.get('report_key');
    expect(key.length).toBeGreaterThanOrEqual(32);
    env.sandbox.runScheduledReport();
    env.sandbox.reportAttachments_('2026-12-01', '2026-12-02', {});
    expect(sent.length).toBe(6);
    expect(sent.every(o => o.muteHttpExceptions && o.headers['x-report-key'] === key)).toBe(true);
  });

  it('is not made again when asked twice', () => {
    env.sandbox.setReportKey();
    const key = env.props.get('report_key');
    env.sandbox.setReportKey();
    expect(env.props.get('report_key')).toBe(key);
  });

  it('is left out until it is set', () => {
    env.sandbox.runScheduledReport();
    expect({ ...sent[0], headers: { ...sent[0].headers } }).toEqual({ muteHttpExceptions: true, headers: {} });
  });
});

describe('trying the report key without sending email', () => {
  let env, answer, sent, logged;
  beforeEach(() => {
    env = loadScripts([read('Code-with-email.gs'), read('Mail.gs')]);
    sent = []; logged = [];
    env.sandbox.Logger = { log: m => logged.push(String(m)) };
    env.sandbox.UrlFetchApp = { fetch: (url, options) => { sent.push(options); const code = answer(!!options.headers['x-report-key']); return { getResponseCode: () => code }; } };
  });
  const check = () => { const ok = env.sandbox.checkReportKey(); return [ok, logged.at(-1)]; };

  it('passes when the site wants the key and accepts this one', () => {
    env.sandbox.setReportKey();
    answer = keyed => (keyed ? 200 : 401);
    expect(check()).toEqual([true, expect.stringMatching(/accepted/)]);
    expect(env.mail).toEqual([]);
  });

  it('says when the two keys differ', () => {
    env.sandbox.setReportKey();
    answer = () => 401;
    expect(check()).toEqual([false, expect.stringMatching(/does not match/)]);
  });

  it('says when the site is not asking for a key', () => {
    env.sandbox.setReportKey();
    answer = () => 200;
    expect(check()).toEqual([false, expect.stringMatching(/not asking for a key/)]);
  });

  it('says when no key has been made', () => {
    expect(check()).toEqual([false, expect.stringMatching(/setReportKey/)]);
    expect(sent).toEqual([]);
  });
});

describe('scheduled reports do not hold up saves', () => {
  const at = time => Date.parse(`2026-12-04T${time}:00+03:00`);
  let env, held, during, fail;
  beforeEach(() => {
    env = loadScripts([read('Code-with-email.gs'), read('Mail.gs')]);
    held = 0; during = null; fail = false;
    env.sandbox.LockService = { getScriptLock: () => ({ waitLock() { held += 1; }, releaseLock() { held -= 1; } }) };
    env.sandbox.UrlFetchApp = { fetch: () => {
      expect(held).toBe(0);
      const act = during; during = null; act?.();
      return { getResponseCode: () => (fail ? 500 : 200), getHeaders: () => ({}), getBlob: () => ({ setName() { return this; }, getName: () => 'x' }) };
    } };
    env.sandbox.saveReportSchedules_([{ id: 's1', kind: 'dashboard', to: ['a@kmc.example'], subject: 'R', schedule: 'daily', time: '07:00', from: '', to_date: '', createdBy: 'sup', lastSent: '' }]);
  });
  const run = time => env.sandbox.runReportSchedules(at(time));
  const stored = () => JSON.parse(env.props.get('report_schedules'));

  it('fetches and sends outside the lock, and marks the schedule sent', () => {
    expect(run('07:00')).toBe(1);
    expect(stored()[0]).toMatchObject({ lastSent: '2026-12-04', lastError: '' });
    expect(stored()[0].sendingSince).toBeUndefined();
  });

  it('is not sent twice by a second run that starts meanwhile', () => {
    let second;
    during = () => { second = run('07:05'); };
    expect(run('07:00')).toBe(1);
    expect(second).toBe(0);
  });

  it('stays cancelled if cancelled while it was being built', () => {
    during = () => env.sandbox.saveReportSchedules_([]);
    run('07:00');
    expect(stored()).toEqual([]);
  });

  it('is tried again after a failure', () => {
    fail = true;
    expect(run('07:00')).toBe(0);
    expect(stored()[0]).toMatchObject({ lastSent: '', lastError: expect.stringContaining('500') });
    fail = false;
    expect(run('07:15')).toBe(1);
  });

  it('is tried again if the run that took it never finished', () => {
    const [s] = stored();
    env.sandbox.saveReportSchedules_([{ ...s, sendingSince: at('07:00') }]);
    expect(run('07:05')).toBe(0);
    expect(run('07:15')).toBe(1);
  });
});
