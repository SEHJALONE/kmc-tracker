import { renderHook, act, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';

// A project uploaded on one account shows on everyone else's open page: the
// job data is read again every minute (one timer for every page) and when the
// tab comes back into view.
const send = vi.fn();
vi.mock('../data/mailer', () => ({ sendViaAppsScript: (...a) => send(...a) }));

describe('job data reaches every open page', () => {
  afterEach(() => { cleanup(); vi.useRealTimers(); send.mockReset(); });

  it('reads again every minute and on return to the tab, once for all pages', async () => {
    vi.useFakeTimers();
    let projects = [];
    send.mockImplementation(async () => ({ otherProjects: projects }));
    const { useJobData } = await import('../hooks/useJobData');
    const a = renderHook(() => useJobData());
    renderHook(() => useJobData());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const first = send.mock.calls.length;

    projects = [{ id: 'KRA-7.1', name: 'Plant upkeep', kra: '7. Plant' }];
    await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
    expect(send.mock.calls.length).toBe(first + 1);
    expect(a.result.current.otherProjects.map(p => p.id)).toEqual(['KRA-7.1']);

    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0); });
    expect(send.mock.calls.length).toBe(first + 2);
  });
});
