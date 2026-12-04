// A save is only "saved" when the server says so. A Travel Card that could not
// be filed waits on the device and is sent again.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { render, screen, act, cleanup, fireEvent, waitFor, renderHook } from '@testing-library/react';
import { postSave } from '../data/save';
import { fileCard, queueCard, waitingCards, flushOutbox, resetOutboxForTests } from '../data/cardOutbox';
import { setSession, clearSession } from '../data/session';
import { useNCRData } from '../hooks/useNCRData';
import WaitingCards from '../components/WaitingCards';
import CostEstimation from '../components/CostEstimation';
import TravelCard from '../components/TravelCard';
import { useStationConsumables } from '../hooks/useStationConsumables';

const token = `${btoa(JSON.stringify({ u: 'a.op', r: 'user', e: Date.now() + 3600_000 }))}.sig`;
const card = (over = {}) => ({ recordId: 'id-1', stationCode: 'P01-01', vin: 'VIN1', approvalStatus: 'approved', ...over });

let sent, answers;
const ok = (body = { status: 'ok' }) => () => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
const refused = message => ok({ status: 'error', message });
const offline = () => { throw new TypeError('Failed to fetch'); };

beforeEach(() => {
  localStorage.clear();
  resetOutboxForTests();
  localStorage.setItem('kmc_username', 'a.op');
  setSession(token, false);
  sent = []; answers = [];
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (!options?.method) return { ok: true, status: 200, text: async () => '' };
    sent.push(Object.fromEntries(options.body));
    return (answers.shift() || ok())();
  }));
});
afterEach(() => { cleanup(); clearSession(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const cardsSent = () => sent.filter(b => b.payload && !b.action).map(b => JSON.parse(b.payload).recordId);

describe('saving', () => {
  it('sends the sign-in and reads the answer, never blind', async () => {
    expect(await postSave({ payload: '{}' })).toEqual({ ok: true });
    expect(sent[0].session).toBe(token);
    expect(fetch.mock.calls[0][1].mode).toBeUndefined();
  });

  it('a refused save is reported, never as success', async () => {
    answers = [refused('unauthorized'), refused('not-allowed'), refused('empty-submission'), offline, () => ({ json: async () => { throw new Error('html'); } })];
    const got = [];
    for (let i = 0; i < 5; i++) got.push(await postSave({ payload: '{}' }));
    expect(got).toEqual([
      { ok: false, error: 'Your sign-in has expired. Sign in again to send this.', retry: true },
      { ok: false, error: 'Your account may not save this.', retry: false },
      { ok: false, error: 'Not saved: empty-submission', retry: false },
      { ok: false, error: 'No connection. Not saved yet.', retry: true },
      { ok: false, error: 'No connection. Not saved yet.', retry: true },
    ]);
  });

  it('a refused register entry is an error in its own form', async () => {
    answers = [refused('unauthorized')];
    const { result } = renderHook(() => useNCRData());
    await expect(result.current.postNCR({ description: 'x' })).rejects.toThrow('Your sign-in has expired');
  });
});

describe('forms keep what was typed', () => {
  it('a refused rate shows why and stays in its box', async () => {
    answers = [refused('not-allowed')];
    render(<CostEstimation onBack={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rates' }));
    const form = screen.getByText(/Staff Hourly Rate/).parentElement;
    const box = form.querySelector('input[type="number"]');
    fireEvent.change(box, { target: { value: '1500' } });
    await act(async () => { fireEvent.click(form.querySelector('button')); });
    expect(screen.getByRole('alert').textContent).toContain('Your account may not save this.');
    expect(box.value).toBe('1500');
  });

  it('a station consumable that could not be removed comes back, with the reason', async () => {
    const { result } = renderHook(() => useStationConsumables());
    await act(async () => { await result.current.add('P01-01', 'Tape'); });
    answers = [refused('unauthorized')];
    let r;
    await act(async () => { r = await result.current.remove('P01-01', 'Tape'); });
    expect(r.error).toContain('sign-in has expired');
    expect(result.current.namesFor('P01-01')).toEqual(['Tape']);
  });
});

describe('cards waiting on the device', () => {
  it('keeps a card the connection lost and sends it once later', async () => {
    answers = [offline, ok({ status: 'ok', duplicate: true })];
    const first = await fileCard(card(), 'a.op');
    expect(first).toMatchObject({ ok: false, retry: true, kept: true });
    expect(waitingCards('a.op').map(e => e.card.recordId)).toEqual(['id-1']);
    expect(await flushOutbox('a.op')).toEqual({ sent: 1, waiting: 0 });
    expect(await flushOutbox('a.op')).toEqual({ sent: 0, waiting: 0 });
    expect(cardsSent()).toEqual(['id-1', 'id-1']);
  });

  it('does not send the same card twice at once', async () => {
    queueCard(card(), 'a.op');
    await Promise.all([flushOutbox('a.op'), flushOutbox('a.op')]);
    expect(cardsSent()).toEqual(['id-1']);
  });

  it("does not send another person's waiting card", async () => {
    queueCard(card(), 'b.op');
    expect(await flushOutbox('a.op')).toEqual({ sent: 0, waiting: 0 });
    expect(sent).toEqual([]);
    expect(waitingCards('B.Op').length).toBe(1);
  });

  it('keeps a card the server rejects outright, with its reason, and stops retrying it', async () => {
    answers = [refused('empty-submission')];
    await fileCard(card(), 'a.op');
    expect(waitingCards('a.op')[0].lastError).toBe('Not saved: empty-submission');
    expect(await flushOutbox('a.op')).toEqual({ sent: 0, waiting: 1 });
    expect(cardsSent().length).toBe(1);
    expect(await flushOutbox('a.op', { again: true })).toEqual({ sent: 1, waiting: 0 });
  });

  it('says so when the device cannot keep the card, and still tries to send it', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    answers = [offline];
    expect(queueCard(card(), 'a.op')).toBe(false);
    expect(await fileCard(card(), 'a.op')).toMatchObject({ ok: false, kept: false });
    expect(cardsSent()).toEqual(['id-1']);
  });

  it('does not keep the attached picture, which the sheet never stores', () => {
    queueCard(card({ downtime: { attachmentName: 'p.jpg', attachmentB64: 'x'.repeat(100) } }), 'a.op');
    expect(waitingCards('a.op')[0].card.downtime).toEqual({ attachmentName: 'p.jpg' });
  });
});

describe('a save the server could not finish', () => {
  it('is kept for automatic resending, unless the server refused it for good', async () => {
    answers = [refused('Lock timeout: another process was holding the lock for too long.'), refused('Service Spreadsheets timed out'), refused('unknown-action'), refused('not-allowed')];
    const got = [];
    for (let i = 0; i < 4; i++) got.push((await postSave({ payload: '{}' })).retry);
    expect(got).toEqual([true, true, false, false]);
  });

  it('says which site version sent it', async () => {
    await postSave({ payload: '{}' });
    expect(sent[0].client).toBe('2');
  });

  it('is sent again after a minute without anyone pressing anything', async () => {
    vi.useFakeTimers();
    try {
      queueCard(card(), 'a.op');
      answers = [refused('Lock timeout')];
      await act(async () => { render(<WaitingCards />); });
      expect(waitingCards('a.op').length).toBe(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
      expect(waitingCards('a.op')).toEqual([]);
      expect(cardsSent()).toEqual(['id-1', 'id-1']);
    } finally { vi.useRealTimers(); }
  });
});

describe('filing a Travel Card', () => {
  const task = {
    taskId: 't-9', project: 'P', busModel: '12m EVS', vin: 'VIN1', line: 'Machine Shop', stationCode: 'B01-01',
    station: 'B01-01: Rectangular Tubes & Steel Plate Storage', startedAt: '2026-12-04T08:00:00', endedAt: '2026-12-04T09:00:00', activities: [],
  };
  async function file() {
    const filed = vi.fn(), refresh = vi.fn(), alerts = vi.fn();
    vi.stubGlobal('alert', alerts);
    window.scrollTo = () => {};
    render(<TravelCard role="user" currentUserName="A. Op" lockedStation="B01-01" taskPrefill={task} onCardSubmitted={filed} onSubmitSuccess={refresh} />);
    fireEvent.click(await screen.findByText(/Continue to activities/));
    await act(async () => { fireEvent.click(screen.getByText(/Submit for Review/)); });
    expect(alerts).not.toHaveBeenCalled();
    return { filed, refresh };
  }

  it('is reported filed only after the server says so', async () => {
    const { filed, refresh } = await file();
    await screen.findByText('Submitted. Awaiting supervisor review.');
    expect(filed).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(waitingCards('a.op')).toEqual([]);
  });

  it('when refused, stays on the device, is shown as not saved and closes nothing', async () => {
    answers = [refused('unauthorized')];
    const { filed, refresh } = await file();
    await screen.findByText(/Your sign-in has expired\. Sign in again to send this\./);
    expect(screen.queryByText('Submitted. Awaiting supervisor review.')).toBeNull();
    expect(screen.getByText('Download station report (PDF)')).toBeTruthy();
    expect(filed).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(waitingCards('a.op').map(e => e.taskId)).toEqual(['t-9']);
  });

  it('says to download it when the device cannot keep a copy', async () => {
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (k, v) {
      if (k === 'kmc_card_outbox') throw new Error('quota');
      return real.call(this, k, v);
    });
    answers = [offline];
    await file();
    await screen.findByText(/Download it now: this device cannot keep a copy/);
  });
});

describe('the waiting-cards bar', () => {
  it('sends on load, shows what is left, and sends on request', async () => {
    queueCard(card(), 'a.op');
    answers = [offline];
    render(<WaitingCards />);
    await screen.findByText(/1 card waiting to be sent/);
    expect(screen.getByText(/No connection/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send now' })); });
    await waitFor(() => expect(screen.queryByText(/waiting to be sent/)).toBeNull());
  });

  it('sends when the connection comes back, and closes the task the card came from', async () => {
    localStorage.setItem('kmc_travel_tasks_a.op', JSON.stringify([{ id: 't-1', status: 'open', startedAt: '2026-12-04T08:00:00Z' }]));
    answers = [offline];
    render(<WaitingCards />);
    await act(async () => { await fileCard(card(), 'a.op', { taskId: 't-1' }); });
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(JSON.parse(localStorage.getItem('kmc_travel_tasks_a.op'))[0].status).toBe('closed'));
  });

  it('does nothing while nobody is signed in', async () => {
    queueCard(card(), 'a.op');
    clearSession();
    await act(async () => { render(<WaitingCards />); });
    expect(sent).toEqual([]);
  });
});

describe('the site', () => {
  it('no site file posts blind', () => {
    const files = dir => readdirSync(dir).flatMap(n => {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) return n === 'test' ? [] : files(p);
      return /\.(js|jsx)$/.test(n) ? [p] : [];
    });
    const src = resolve(__dirname, '..');
    expect(files(src).filter(f => /mode:\s*['"]no-cors['"]/.test(readFileSync(f, 'utf8'))).map(f => f.slice(src.length + 1))).toEqual([]);
  });
});
