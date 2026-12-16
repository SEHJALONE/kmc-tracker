// The project unit card is the bus Travel Card in its project-unit mode: the
// same pages, with project, unit and station on the first page instead of bus
// project, model and VIN. Names, projects and serials here are made up.
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const filed = [];
vi.mock('../data/cardOutbox', () => ({ fileCard: vi.fn(async card => { filed.push(card); return { ok: true, kept: true }; }) }));
vi.mock('../utils/cardEmail', () => ({ notifyApprovers: vi.fn(async () => ({ approvers: 1 })), needsApproval: () => true, describeCardEmail: () => '' }));
const shared = { 'OPS-PU-TST-9-E01-01': ['Juma Okello'] };
const added = [], removed = [];
vi.mock('../hooks/useStationConsumables', () => ({
  useStationConsumables: () => ({
    namesFor: code => shared[code] || [],
    add: vi.fn(async (code, name) => { added.push([code, name]); return { ok: true }; }),
    remove: vi.fn(async (code, name) => { removed.push([code, name]); return { ok: true }; }),
  }),
}));

const { default: TravelCard } = await import('../components/TravelCard');

const catalog = { projectProcesses: { 'TST-9': {
  id: 'TST-9', name: 'Test Cabinets', independent: true, unitLabel: 'Serial', units: [{ id: 'CAB1', variant: 'Small' }],
  lines: [{ line: 'Cabinet Line', stations: [{ code: 'E01-01', name: 'Frame', minutes: 30, activities: ['Weld frame', 'Grind welds'] }] }],
} } };

const task = {
  taskId: 't-1', project: 'PU:TST-9 · Test Cabinets', busModel: 'Small', vin: 'CAB1', line: 'Cabinet Line', stationCode: 'E01-01',
  station: 'E01-01: Frame', jobOrderId: 'PU:TST-9', startedAt: '2026-12-14T08:00:00', endedAt: '2026-12-14T08:20:00',
  activities: [{ name: 'Weld frame', doneAt: '2026-12-14T08:10:00', added: true }, { name: 'Grind welds', doneAt: '', added: true }],
};

beforeEach(() => {
  filed.length = 0; added.length = 0; removed.length = 0;
  for (const k of Object.keys(shared)) if (k !== 'OPS-PU-TST-9-E01-01') delete shared[k];
  localStorage.clear();
  localStorage.setItem('kmc_username', 'a.kigozi');
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
  vi.stubGlobal('alert', vi.fn());
  window.scrollTo = () => {};
});
afterEach(() => vi.unstubAllGlobals());

describe('project unit card in the Travel Card', () => {
  it('shows the project, unit and station, and the staff as tick boxes from the shared list', async () => {
    render(<TravelCard unitMode catalog={catalog} role="user" currentUserName="Amani Kigozi" taskPrefill={task} />);
    await waitFor(() => expect(screen.getByLabelText('Station').value).toBe('Cabinet Line|E01-01'));
    expect(screen.getByLabelText('Project').value).toBe('TST-9');
    expect(screen.getByLabelText('Serial').value).toBe('CAB1');
    expect(screen.queryByText('Bus project')).toBeNull();
    // The bus card's staff tick list: the shared station list plus me, both ticked.
    const juma = screen.getByText('Juma Okello').closest('label').querySelector('input[type=checkbox]');
    const me = screen.getByText('Amani Kigozi').closest('label').querySelector('input[type=checkbox]');
    expect(juma.checked).toBe(true);
    expect(me.checked).toBe(true);
    fireEvent.click(juma);
    expect(juma.checked).toBe(false);
    // PPE follows the crew like on the bus card.
    expect(screen.getByText('PPE required')).toBeTruthy();
  });

  it('adds a new name to the station list for everyone', async () => {
    render(<TravelCard unitMode catalog={catalog} role="user" currentUserName="Amani Kigozi" taskPrefill={task} />);
    await waitFor(() => expect(screen.getByLabelText('Station').value).toBe('Cabinet Line|E01-01'));
    const box = screen.getByPlaceholderText('Add staff member name…');
    fireEvent.change(box, { target: { value: 'Rose Nakato' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(added).toContainEqual(['OPS-PU-TST-9-E01-01', 'Rose Nakato']));
    expect(screen.getByText('Rose Nakato').closest('label').querySelector('input').checked).toBe(true);
  });

  it('files the ticked staff under the project and unit, with the bus card fields', async () => {
    const done = vi.fn();
    render(<TravelCard unitMode catalog={catalog} role="user" currentUserName="Amani Kigozi" taskPrefill={task} onCardSubmitted={done} />);
    await waitFor(() => expect(screen.getByLabelText('Station').value).toBe('Cabinet Line|E01-01'));
    fireEvent.click(screen.getByText('Juma Okello').closest('label').querySelector('input'));
    fireEvent.click(await screen.findByText(/Continue to activities/));
    // The project station's own activities, not "other" ones.
    expect(screen.getByText('Weld frame')).toBeTruthy();
    expect(screen.getByText('Other activity (not in list)')).toBeTruthy();
    fireEvent.click(screen.getByText('ALL COMPLETE'));
    await act(async () => { fireEvent.click(screen.getByText(/Submit for Review/)); });
    await waitFor(() => expect(filed).toHaveLength(1));
    const c = filed[0];
    expect(c.project).toBe('PU:TST-9 · Test Cabinets');
    expect(c.vin).toBe('CAB1');
    expect(c.busModel).toBe('Small');
    expect(c.line).toBe('Cabinet Line');
    expect(c.stationCode).toBe('E01-01');
    expect(c.designedTime).toBe(30);
    expect(c.operators).toEqual(['Amani Kigozi']);
    expect(c.addedActivities).toEqual([]);
    expect(c.hseResources).toBeTruthy();
    expect(done).toHaveBeenCalled();
  });

  it('fills in the waste and tools last filed at the station, and keeps the new ones', async () => {
    shared['WASTE-PU-TST-9-E01-01'] = ['Metal offcuts'];
    shared['TOOLS-PU-TST-9-E01-01'] = ['Grinder'];
    render(<TravelCard unitMode catalog={catalog} role="user" currentUserName="Amani Kigozi" taskPrefill={task} />);
    await waitFor(() => expect(screen.getByLabelText('Station').value).toBe('Cabinet Line|E01-01'));
    fireEvent.click(await screen.findByText(/Continue to activities/));
    expect(screen.getByLabelText('Waste generated').value).toBe('Metal offcuts');
    expect(screen.getByLabelText('Tools used').value).toBe('Grinder');
    fireEvent.change(screen.getByLabelText('Tools used'), { target: { value: 'Grinder, drill' } });
    fireEvent.click(screen.getByText('ALL COMPLETE'));
    await act(async () => { fireEvent.click(screen.getByText(/Submit for Review/)); });
    await waitFor(() => expect(filed).toHaveLength(1));
    expect(filed[0].wasteGenerated).toBe('Metal offcuts');
    expect(filed[0].generalComments).toMatch(/^Tools used: Grinder, drill/);
    expect(added).toContainEqual(['TOOLS-PU-TST-9-E01-01', 'Grinder, drill']);
    expect(removed).toContainEqual(['TOOLS-PU-TST-9-E01-01', 'Grinder']);
    // The waste did not change: nothing to rewrite.
    expect(added.some(([k]) => k.startsWith('WASTE-'))).toBe(false);
    expect(JSON.parse(localStorage.getItem('kmc_tools_PU-TST-9-E01-01'))).toBe('Grinder, drill');
  });

  it("uses this device's last values when the station has none shared", async () => {
    localStorage.setItem('kmc_waste_PU-TST-9-E01-01', JSON.stringify('Solvent rags'));
    render(<TravelCard unitMode catalog={catalog} role="user" currentUserName="Amani Kigozi" taskPrefill={task} />);
    await waitFor(() => expect(screen.getByLabelText('Station').value).toBe('Cabinet Line|E01-01'));
    fireEvent.click(await screen.findByText(/Continue to activities/));
    expect(screen.getByLabelText('Waste generated').value).toBe('Solvent rags');
    expect(screen.getByLabelText('Tools used').value).toBe('');
  });

  it('ticks the staff and fills the PPE last filed at the station, and keeps the new ones', async () => {
    shared['SEL-PU-TST-9-E01-01'] = ['["Juma Okello"]'];
    shared['PPE-PU-TST-9-E01-01'] = ['{"Safety helmet":3,"Welding mask":1}'];
    render(<TravelCard unitMode catalog={catalog} role="supervisor" currentUserName="Amani Kigozi" taskPrefill={task} />);
    await waitFor(() => expect(screen.getByLabelText('Station').value).toBe('Cabinet Line|E01-01'));
    expect(screen.getByText('Juma Okello').closest('label').querySelector('input').checked).toBe(true);
    const qty = name => screen.getByText(name).parentElement.querySelector('input');
    expect(qty('Safety helmet').value).toBe('3');
    expect(qty('Welding mask').value).toBe('1');
  });

  it('remembers the filed staff, PPE and quantities only once the card is filed', async () => {
    render(<TravelCard unitMode catalog={catalog} role="user" currentUserName="Amani Kigozi" taskPrefill={task} />);
    await waitFor(() => expect(screen.getByLabelText('Station').value).toBe('Cabinet Line|E01-01'));
    fireEvent.click(screen.getByText('Juma Okello').closest('label').querySelector('input'));
    fireEvent.click(await screen.findByText(/Continue to activities/));
    fireEvent.click(screen.getByText('ALL COMPLETE'));
    expect(added).toEqual([]);
    await act(async () => { fireEvent.click(screen.getByText(/Submit for Review/)); });
    await waitFor(() => expect(added.map(([k]) => k)).toEqual(expect.arrayContaining(['SEL-PU-TST-9-E01-01', 'PPE-PU-TST-9-E01-01'])));
    expect(added).toContainEqual(['SEL-PU-TST-9-E01-01', '["Amani Kigozi"]']);
    expect(JSON.parse(added.find(([k]) => k === 'PPE-PU-TST-9-E01-01')[1])['Safety helmet']).toBe(1);
  });
});

describe('bus Travel Card station memory', () => {
  it("shows the station's shared staff list on a bus card too", async () => {
    shared['OPS-B01-01'] = ['Rose Nakato'];
    render(<TravelCard prefillModel="12m EVS" prefillVin="VIN1" lockedStation="B01-01" role="supervisor" currentUserName="Amani Kigozi" />);
    expect(await screen.findByText('Rose Nakato')).toBeTruthy();
  });
});
