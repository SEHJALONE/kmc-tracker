// Every read of the tracker sheet goes through one helper: the website server
// with the person's sign-in, or (while the sheet is still shared) the old public
// read when the server cannot answer.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fetchTracker, fetchPublic, noteSave, onSheetNotice, resetTrackerSheetForTests } from '../data/trackerSheet';
import { setSession, clearSession, getSession, onSignIn, onExpired } from '../data/session';

const token = (hoursLeft = 1, role = 'user') =>
  `${btoa(JSON.stringify({ u: 'a.op', r: role, e: Date.now() + hoursLeft * 3600_000 }))}.sig`;
const reply = (status, body = '') => ({ ok: status < 400, status, text: async () => body });

let asked, notices, stop, server;
beforeEach(() => {
  resetTrackerSheetForTests();
  setSession(token(), false);
  asked = []; notices = [];
  stop = onSheetNotice(k => notices.push(k));
  server = () => reply(200, '"record_id"\n"r1"');
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    asked.push({ url: String(url), options });
    if (String(url).startsWith('/api/')) return server(url);
    return reply(200, 'record_id\npublic');
  }));
});
afterEach(() => { stop(); clearSession(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const urls = () => asked.map(a => a.url);

describe('reading through the website server', () => {
  it('sends the session in x-kmc-session', async () => {
    const res = await fetchTracker('Travel Card Data');
    expect(await res.text()).toContain('r1');
    expect(urls()).toEqual(['/api/sheet?tab=Travel%20Card%20Data']);
    expect(asked[0].options.headers['x-kmc-session']).toBe(getSession());
    expect(notices).toEqual([]);
  });

  it('asks nothing at all when nobody is signed in', async () => {
    clearSession();
    const res = await fetchTracker('submissions');
    expect([res.ok, res.status]).toEqual([false, 401]);
    expect(asked).toEqual([]);
    expect(notices).toEqual([]);
  });

  it('does not fall back on 401 or 403, and asks for sign-in on 401', async () => {
    server = () => reply(403);
    expect((await fetchTracker('machine_rates')).status).toBe(403);
    expect(notices).toEqual([]);
    server = () => reply(401);
    expect((await fetchTracker('ncrs')).status).toBe(401);
    expect(notices).toEqual(['sign-in']);
    expect(urls().every(u => u.startsWith('/api/'))).toBe(true);
  });

  it('falls back to the public read on 503, 404 or a network error', async () => {
    for (const fail of [() => reply(503), () => reply(404), () => reply(502), () => { throw new TypeError('offline'); }]) {
      asked = []; notices = []; server = fail;
      const res = await fetchTracker('ncrs');
      expect(await res.text()).toContain('public');
      expect(urls()[1]).toContain('/gviz/tq?tqx=out:csv&headers=1&sheet=ncrs');
      expect(notices).toEqual(['fallback']);
    }
  });

  it('falls back for cards through the literal export, then gviz', async () => {
    server = () => reply(503);
    await fetchTracker('submissions');
    expect(urls()[1]).toContain('/export?format=csv&gid=781152338');
  });

  it('asks for a fresh copy for a minute after a save', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    noteSave();
    await fetchTracker('ncrs');
    vi.advanceTimersByTime(61_000);
    setSession(token(), false);
    await fetchTracker('ncrs');
    await fetchTracker('Catalog', { fresh: true });
    expect(urls()).toEqual(['/api/sheet?tab=ncrs&fresh=1', '/api/sheet?tab=ncrs', '/api/sheet?tab=Catalog&fresh=1']);
  });
});

describe('sign-in events', () => {
  it('tells listeners when someone signs in', () => {
    const heard = vi.fn();
    const off = onSignIn(heard);
    setSession(token(), false);
    off();
    setSession(token(), false);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('tells listeners when a session runs out, not when someone signs out', () => {
    const heard = vi.fn();
    const off = onExpired(heard);
    clearSession();
    getSession();
    expect(heard).not.toHaveBeenCalled();
    setSession(token(-1), false);
    expect(getSession()).toBeNull();
    expect(heard).toHaveBeenCalledTimes(1);
    off();
  });
});

describe('the public read of a closed sheet', () => {
  it('is an error, never rows', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, text: async () => '<!DOCTYPE html>\n<p>Sign in</p>' })));
    for (const tab of ['Catalog', 'submissions']) {
      const res = await fetchPublic(tab);
      expect([tab, res.ok]).toEqual([tab, false]);
    }
  });
});
