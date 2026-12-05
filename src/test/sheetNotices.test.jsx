// What a person is told when the server will not, or cannot, read the sheet.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act, cleanup, fireEvent } from '@testing-library/react';
import SheetNotices from '../components/SheetNotices';
import { fetchTracker, resetTrackerSheetForTests } from '../data/trackerSheet';
import { setSession, clearSession, getSession } from '../data/session';

const token = (role, hoursLeft = 1) => `${btoa(JSON.stringify({ u: 'x', r: role, e: Date.now() + hoursLeft * 3600_000 }))}.sig`;
let status, said;
beforeEach(() => {
  resetTrackerSheetForTests();
  vi.stubGlobal('fetch', vi.fn(async url => (String(url).startsWith('/api/')
    ? { ok: false, status, text: async () => said }
    : { ok: true, status: 200, text: async () => 'record_id\n' })));
});
afterEach(() => { cleanup(); clearSession(); vi.unstubAllGlobals(); });
const read = async (code, body = '') => { status = code; said = body; await act(async () => { await fetchTracker('ncrs'); }); };

describe('sheet notices', () => {
  it('says the sign-in has expired and offers to sign in again, without signing anyone out', async () => {
    setSession(token('user'), false);
    render(<SheetNotices />);
    await read(401);
    expect(screen.getByText(/Your sign-in has expired/)).toBeTruthy();
    expect(getSession()).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Sign in again' })).toBeTruthy();
  });

  it('goes away once the person has signed in again', async () => {
    setSession(token('user'), false);
    render(<SheetNotices />);
    await read(401);
    act(() => { setSession(token('user'), false); });
    expect(screen.queryByText(/Your sign-in has expired/)).toBeNull();
  });

  it('says so when a session runs out while the page is open', () => {
    render(<SheetNotices />);
    act(() => { setSession(token('user', -1), false); getSession(); });
    expect(screen.getByText(/Your sign-in has expired/)).toBeTruthy();
  });

  it('tells only system admins that the sheet is being read the old way', async () => {
    setSession(token('user'), false);
    render(<SheetNotices />);
    await read(503);
    expect(screen.queryByText(/Reading the sheet the old way/)).toBeNull();
    cleanup();
    setSession(token('systemadmin'), false);
    render(<SheetNotices />);
    await read(503);
    expect(screen.getByText(/Reading the sheet the old way/)).toBeTruthy();
  });

  it('names what the server is missing', async () => {
    setSession(token('systemadmin'), false);
    render(<SheetNotices />);
    await read(503, '{"error":"not-set-up"}');
    expect(screen.getByText(/add GOOGLE_SERVICE_ACCOUNT_JSON in Vercel/)).toBeTruthy();
  });
});

describe('signing in again from the notice', () => {
  let posted, reply;
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear();
    localStorage.setItem('kmc_username', 'x');
    posted = [];
    vi.stubGlobal('fetch', vi.fn(async (url, options) => { posted.push(Object.fromEntries(options.body)); return reply(); }));
  });
  const json = body => () => ({ ok: true, json: async () => body });
  async function signIn(password) {
    render(<div><input aria-label="half filled card" defaultValue="" /><SheetNotices /></div>);
    fireEvent.change(screen.getByLabelText('half filled card'), { target: { value: '45 minutes' } });
    act(() => { setSession(token('user', -1), false); getSession(); });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
    fireEvent.change(screen.getByLabelText('Password for x'), { target: { value: password } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in' })); });
  }

  it('signs in on the same page, so what was typed stays', async () => {
    const fresh = token('user');
    reply = json({ status: 'ok', session: fresh, user: { username: 'x', role: 'user' } });
    await signIn('pw-for-test');
    expect(posted).toEqual([{ action: 'login', username: 'x', password: 'pw-for-test', remember: '0' }]);
    expect(getSession()).toBe(fresh);
    expect(screen.queryByText(/Your sign-in has expired/)).toBeNull();
    expect(screen.getByLabelText('half filled card').value).toBe('45 minutes');
  });

  it('keeps someone who chose to stay signed in that way', async () => {
    localStorage.setItem('kmc_auth', 'true');
    const fresh = token('user');
    reply = json({ status: 'ok', session: fresh, user: { username: 'x' } });
    await signIn('pw-for-test');
    expect(posted[0].remember).toBe('1');
    expect(localStorage.getItem('kmc_session')).toBe(fresh);
  });

  it('says why when it cannot', async () => {
    for (const [answer, shown] of [
      [json({ status: 'error' }), /Incorrect password/],
      [json({ status: 'error', message: 'too-many-attempts' }), /wait 10 minutes/],
      [() => { throw new TypeError('offline'); }, /Could not reach the server/],
    ]) {
      reply = answer;
      await signIn('wrong');
      expect(screen.getByRole('alert').textContent).toMatch(shown);
      cleanup();
    }
  });
});
