// @vitest-environment node
// The report address answers only to the key, and reads the sheet privately
// once the server has its service account.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import handler from '../../server/build-report.js';
import { resetForTests } from '../../api/_lib/google.js';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const ACCOUNT = JSON.stringify({ client_email: 'reader@test', private_key: privateKey });
const ROWS = [['Timestamp', 'VIN', 'Bus Model', 'Station Code'], ['2026-12-01T08:00:00Z', 'VIN1', '12m EVS', 'W01-01']];
const CSV = ROWS.map(r => r.join(',')).join('\n');

let asked, privateFails;
beforeEach(() => {
  resetForTests();
  asked = []; privateFails = false;
  vi.stubGlobal('fetch', vi.fn(async url => {
    url = String(url);
    asked.push(url);
    const text = body => ({ ok: true, status: 200, text: async () => body });
    const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => '' });
    if (url.includes('oauth2.googleapis.com')) return json({ access_token: 't', expires_in: 3600 });
    if (url.includes('sheets.googleapis.com')) {
      if (privateFails) return json({}, 403);
      return url.includes('values:batchGet') ? json({ valueRanges: [{ values: ROWS }] }) : json({ sheets: [{ properties: { title: 'Travel Card Data' } }] });
    }
    if (url.includes('/d/e/')) return text('');           // station times
    return text(CSV);                                     // public read of the sheet
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

async function get(headers = {}) {
  const res = {
    code: 200, headers: {}, body: null,
    status(c) { this.code = c; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.body = b; return this; },
    setHeader(k, v) { this.headers[k] = v; },
  };
  await handler({ method: 'GET', query: { part: 'workbook' }, headers }, res);
  return res;
}
const publicReads = () => asked.filter(u => u.includes('docs.google.com') && u.includes('gviz'));

describe('/api/build-report', () => {
  it('refuses without the key or with the wrong one, before reading anything', async () => {
    vi.stubEnv('REPORT_KEY', 'k');
    for (const headers of [{}, { 'x-report-key': 'wrong' }, { 'x-report-key': 'kk' }]) {
      expect((await get(headers)).code).toBe(401);
    }
    expect(asked).toEqual([]);
  });

  it('builds with the right key', async () => {
    vi.stubEnv('REPORT_KEY', 'k');
    const res = await get({ 'x-report-key': 'k' });
    expect(res.code).toBe(200);
    expect(res.headers['X-Bus-Count']).toBe('1');
  });

  it('still answers while no key has been set', async () => {
    vi.stubEnv('REPORT_KEY', '');
    expect((await get()).code).toBe(200);
    expect(publicReads().length).toBe(1);
  });

  it('reads the sheet with the service account when it has one', async () => {
    vi.stubEnv('GOOGLE_SERVICE_ACCOUNT_JSON', ACCOUNT);
    const res = await get();
    expect(res.headers['X-Bus-Count']).toBe('1');
    expect(publicReads()).toEqual([]);
  });

  it('keeps the daily report going if the private read fails while the sheet is still shared', async () => {
    vi.stubEnv('GOOGLE_SERVICE_ACCOUNT_JSON', ACCOUNT);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    privateFails = true;
    expect((await get()).headers['X-Bus-Count']).toBe('1');
    expect(publicReads().length).toBe(1);
  });

  it('fails rather than sending an empty report when the sheet cannot be read at all', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, text: async () => '<!DOCTYPE html>sign in' })));
    expect((await get()).code).toBe(500);
  });
});
