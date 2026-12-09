import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';

const card = (code, station, line) => ({
  id: code, vin: 'KMC0012', project: '45 Bus Project', busModel: '12m KDC', timestamp: '2026-12-01T10:00:00Z',
  stationCode: code, station: `${code}: ${station}`, line,
});
const CARDS = [
  card('C01-01', 'VIN Engraving', 'Chassis Line 01 — KDC'),
  card('C01-02', 'Axles', 'Chassis Line 01 — KDC'),
  card('T01-01', 'Floor', 'Trim Line 01'),
];

vi.mock('../hooks/useSubmissionsData', () => ({ fetchSubmissions: async () => CARDS }));
const download = vi.fn(async () => {});
vi.mock('../export/travelCardReport', async importOriginal => ({ ...(await importOriginal()), downloadBusReport: (...a) => download(...a) }));

const { default: ReportDownloadPanel } = await import('../components/ReportDownloadPanel');

afterEach(cleanup);

describe('Full bus report station picker', () => {
  it('lists the bus stations by line, all ticked, and reports only the ticked ones', async () => {
    render(<ReportDownloadPanel />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'KMC0012' })).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Bus VIN'), { target: { value: 'KMC0012' } });
    fireEvent.click(screen.getByRole('button', { name: 'Full bus report' }));

    expect(screen.getByText(/Chassis Line 01 \(2\/2\)/)).toBeTruthy();
    expect(screen.getByText(/Trim Line 01 \(1\/1\)/)).toBeTruthy();
    expect(screen.getByText('3 of 3 ticked. Untick any you do not need.')).toBeTruthy();

    fireEvent.click(screen.getByLabelText(/T01-01/));
    fireEvent.click(screen.getByRole('button', { name: 'Generate report (2)' }));
    await waitFor(() => expect(download).toHaveBeenCalled());
    const [, opts] = download.mock.calls[0];
    expect([...opts.only].sort()).toEqual(['C01-01', 'C01-02']);
  });

  it('can untick a whole line at once, and will not generate an empty report', async () => {
    render(<ReportDownloadPanel />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'KMC0012' })).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Bus VIN'), { target: { value: 'KMC0012' } });
    fireEvent.click(screen.getByRole('button', { name: 'Full bus report' }));
    fireEvent.click(screen.getByLabelText(/Chassis Line 01 \(2\/2\)/));
    expect(screen.getByText('1 of 3 ticked. Untick any you do not need.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Untick all' }));
    expect(screen.getByRole('button', { name: 'Generate report (0)' }).disabled).toBe(true);
  });
});
