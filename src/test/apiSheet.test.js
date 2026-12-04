// @vitest-environment node
// The website server reads the tracker sheet for signed-in people only. Google
// and the Apps Script are stood in for at the network edge.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import handler, { resetCopiesForTests } from '../../api/sheet.js';
import { resetForTests } from '../../api/_lib/google.js';
import { resetSessionsForTests } from '../../api/_lib/session.js';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const USERS = {
  op: { username: 'a.op', role: 'user', roles: [], landing: null },
  board: { username: 'board', role: 'user', roles: [], landing: 'scoreboard' },
  cee: { username: 'c', role: 'user', roles: ['cee'], landing: null },
};
const CATALOG = { departments: [{ name: 'Production', units: ['Paint Shop'] }], projects: [{ name: 'Secret project' }] };

let tabs, asked, google429, script;
const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

beforeEach(() => {
  resetForTests();
  resetSessionsForTests();
  resetCopiesForTests();
  const text = JSON.stringify(CATALOG);
  tabs = {
    submissions: [['record_id', 'vin'], ['r1', 'VIN1']],
    activities: [['record_id'], ['r1']],
    Catalog: [['key', 'value'], ['catalog.1', text.slice(20)], ['catalog', text.slice(0, 20)]],
    machine_rates: [['record_id', 'rate'], ['m1', '500']],
    ncrs: [['record_id', 'note', 'closed'], ['n1', 'a,"b"\nc']],
    travel_tasks: [['secret']], Catalog_Backups: [['secret']], signatures: [['secret']],
  };
  asked = []; google429 = false; script = null;
  vi.stubEnv('GOOGLE_SERVICE_ACCOUNT_JSON', JSON.stringify({ client_email: 'reader@test', private_key: privateKey }));
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    url = String(url);
    asked.push(url);
    if (url.startsWith('https://script.google.com/')) {
      if (script) return script();
      const user = USERS[new URLSearchParams(String(options.body)).get('session')];
      return reply(user ? { status: 'ok', user } : { status: 'error', message: 'unauthorized' });
    }
    if (url.includes('oauth2.googleapis.com')) return reply({ access_token: 't', expires_in: 3600 });
    if (google429) return reply({ error: { status: 'RESOURCE_EXHAUSTED' } }, 429);
    if (url.includes('values:batchGet')) {
      const ranges = new URL(url).searchParams.getAll('ranges').map(r => r.slice(1, -1).replace(/''/g, "'"));
      return reply({ valueRanges: ranges.map(r => ({ values: tabs[r] })) });
    }
    return reply({ sheets: Object.keys(tabs).map(title => ({ properties: { title } })) });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

async function get(query, session) {
  const res = { headers: {}, statusCode: 200, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b = '') { this.body = b; } };
  await handler({ method: 'GET', url: `/api/sheet?${query}`, headers: session ? { 'x-kmc-session': session } : {} }, res);
  return res;
}
const google = () => asked.filter(u => u.includes('sheets.googleapis.com'));
const batches = () => asked.filter(u => u.includes('values:batchGet'));
const scriptAsks = () => asked.filter(u => u.startsWith('https://script.google.com/'));

describe('/api/sheet', () => {
  it('refuses without a session', async () => {
    for (const session of [undefined, 'forged']) {
      const res = await get('tab=submissions', session);
      expect(res.statusCode).toBe(401);
      expect(res.headers['cache-control']).toBe('no-store');
    }
    expect(google()).toEqual([]);
  });

  it('refuses rates to a general user, serves them to the scoreboard account', async () => {
    expect((await get('tab=machine_rates', 'op')).statusCode).toBe(403);
    expect(google()).toEqual([]);
    for (const who of ['board', 'cee']) {
      const res = await get('tab=machine_rates', who);
      expect(res.statusCode).toBe(200);
      expect(res.body).toBe('"record_id","rate"\n"m1","500"');
    }
  });

  it('never serves an unlisted tab', async () => {
    for (const tab of ['travel_tasks', 'Catalog_Backups', 'signatures', '']) {
      expect((await get(`tab=${tab}`, 'board')).statusCode).toBe(400);
    }
    expect(google()).toEqual([]);
  });

  it('answers departments without sign-in and nothing else from the catalog', async () => {
    const res = await get('tab=departments');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    expect(JSON.parse(res.body)).toEqual({ departments: CATALOG.departments });
  });

  it('serves CSV that keeps commas, quotes and line breaks', async () => {
    const res = await get('tab=ncrs', 'op');
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.body).toBe('"record_id","note","closed"\n"n1","a,""b""\nc",""');
  });

  it('a missing tab is empty', async () => {
    const res = await get('tab=handovers', 'op');
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('');
  });

  it('fetches the card tabs in one batch and reuses them for 30 seconds', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await Promise.all([get('tab=submissions', 'op'), get('tab=activities', 'op')]);
    expect(batches().length).toBe(1);
    expect((await get('tab=activities', 'op')).body).toBe('"record_id"\n"r1"');
    await get('tab=submissions&fresh=1', 'op');
    expect(batches().length).toBe(1);   // a copy under 2 seconds old is fresh enough
    vi.advanceTimersByTime(3000);
    await get('tab=submissions&fresh=1', 'op');
    expect(batches().length).toBe(2);
    vi.advanceTimersByTime(31000);
    await get('tab=submissions', 'op');
    expect(batches().length).toBe(3);
  });

  it('serves the last good copy when Google answers 429', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await get('tab=submissions', 'op');
    google429 = true;
    vi.advanceTimersByTime(31000);
    const res = await get('tab=submissions', 'op');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('VIN1');
    expect((await get('tab=ncrs', 'op')).statusCode).toBe(502);
  });

  it('an old script without checkSession means 503, not 401', async () => {
    script = () => reply({ status: 'error', message: 'SyntaxError: Unexpected token' });
    expect((await get('tab=submissions', 'op')).statusCode).toBe(503);
    script = () => { throw new TypeError('network'); };
    expect((await get('tab=submissions', 'op')).statusCode).toBe(503);
  });

  it('says it is not set up when there is no service account', async () => {
    vi.stubEnv('GOOGLE_SERVICE_ACCOUNT_JSON', '');
    expect((await get('tab=submissions', 'op')).statusCode).toBe(503);
  });

  it('remembers a session for 5 minutes only', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await get('tab=submissions', 'op');
    await get('tab=activities', 'op');
    expect(scriptAsks().length).toBe(1);
    vi.advanceTimersByTime(5 * 60 * 1000 + 1);
    await get('tab=activities', 'op');
    expect(scriptAsks().length).toBe(2);
  });
});
