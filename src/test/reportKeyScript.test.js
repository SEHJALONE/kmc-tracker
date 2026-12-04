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
