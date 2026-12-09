// A supervisor assigned to several stations on different lines closes a
// Start/End task: the line box must show the task station's line, not the line
// of the first assigned station (Paint Shop PQ-02 showed as Machine Shop, Dec 2026).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import TravelCard from '../components/TravelCard';

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

const task = {
  taskId: 't-pq', project: 'P', busModel: '10.5m EVS', vin: 'VIN1', line: 'Paint Shop', stationCode: 'PQ-02',
  station: 'PQ-02: Finishing and Inspection', startedAt: '2026-12-09T07:00:00', endedAt: '2026-12-09T08:00:00', activities: [],
};

const lineBox = () => screen.getAllByRole('combobox').find(s => [...s.options].some(o => o.textContent === 'Select line…'));

describe('closing a task on a supervisor card', () => {
  it('shows the line of the task station, whatever the first assigned station is', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}), text: async () => '' })));
    window.scrollTo = () => {};
    render(<TravelCard role="supervisor" currentUserName="A. Sup" lockedStations={['B01-01', 'P01-02', 'PQ-02']} taskPrefill={task} />);
    await screen.findByText(/Continue to activities/);
    await new Promise(r => setTimeout(r, 50));
    expect(lineBox().value).toBe('Paint Shop');
  });

  it('also when the task station is not one of the assigned stations', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}), text: async () => '' })));
    window.scrollTo = () => {};
    render(<TravelCard role="supervisor" currentUserName="A. Sup" lockedStations={['B01-01', 'B01-03']} taskPrefill={task} />);
    await screen.findByText(/Continue to activities/);
    await new Promise(r => setTimeout(r, 50));
    expect(lineBox().value).toBe('Paint Shop');
  });
});
