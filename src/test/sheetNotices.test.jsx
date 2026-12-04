// What a person is told when the server will not, or cannot, read the sheet.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act, cleanup, fireEvent } from '@testing-library/react';
import SheetNotices from '../components/SheetNotices';
import { fetchTracker, resetTrackerSheetForTests } from '../data/trackerSheet';
import { setSession, clearSession, getSession } from '../data/session';

const token = (role, hoursLeft = 1) => `${btoa(JSON.stringify({ u: 'x', r: role, e: Date.now() + hoursLeft * 3600_000 }))}.sig`;
let status;
beforeEach(() => {
  resetTrackerSheetForTests();
  vi.stubGlobal('fetch', vi.fn(async url => (String(url).startsWith('/api/')
    ? { ok: false, status, text: async () => '' }
    : { ok: true, status: 200, text: async () => 'record_id\n' })));
});
afterEach(() => { cleanup(); clearSession(); vi.unstubAllGlobals(); });
const read = async code => { status = code; await act(async () => { await fetchTracker('ncrs'); }); };

describe('sheet notices', () => {
  it('says the sign-in has expired and offers to sign in again, without signing anyone out', async () => {
    setSession(token('user'), false);
    const again = vi.fn();
    render(<SheetNotices onSignInAgain={again} />);
    await read(401);
    expect(screen.getByText(/Your sign-in has expired/)).toBeTruthy();
    expect(getSession()).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
    expect(again).toHaveBeenCalled();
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
});
