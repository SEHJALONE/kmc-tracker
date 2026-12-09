import { render, screen, fireEvent, waitFor, within, cleanup, configure } from '@testing-library/react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadScripts } from './gsHarness';
import { periodFor } from '../data/maintenance';

// The maintenance screens against the real Apps Script: one repair from request
// to sign-off, then the figures and the printable forms.
const current = { session: '' };
vi.mock('../data/session', () => ({
  getSession: () => current.session,
  sessionParam: () => ({ session: current.session }),
  sessionUser: () => null,
  onSignIn: () => () => {},
  onExpired: () => () => {},
  onSignOut: () => () => {},
}));
vi.mock('../data/mailer', () => ({ scriptIsCurrent: async () => true }));
const written = [];
vi.mock('xlsx', async load => ({ ...(await load()), writeFile: (book, name) => written.push({ book, name }) }));
// The real script runs inside the test: allow for a busy machine.
configure({ asyncUtilTimeout: 10000 });

const read = f => readFileSync(resolve(process.cwd(), `tools/mail-relay/${f}`), 'utf8');
const PW = 'Passw0rd-123';

describe('maintenance screens', () => {
  let env, sessions;

  beforeEach(async () => {
    localStorage.clear();
    env = loadScripts(['Code-with-email.gs', 'Mail.gs', 'Maintenance.gs'].map(read));
    sessions = {};
    for (const u of [
      { username: 'op', role: 'user', fullName: 'Op One', email: 'op@kmc.example', department: 'Trim', position: 'Fitter', assignedStations: ['T01-01'] },
      { username: 'sue', role: 'supervisor', fullName: 'Sue Super', email: 'sue@kmc.example', assignedStations: ['T01-01'] },
      { username: 'tom', role: 'user', fullName: 'Tom Tech', email: 'tom@kmc.example', roles: ['mainttech'] },
      { username: 'mary', role: 'user', fullName: 'Mary Maint', email: 'mary@kmc.example', roles: ['maintsup'] },
    ]) {
      await env.call({ action: 'createDynamicUser', token: 'kmcisgood', payload: JSON.stringify({ password: PW, ...u }) });
      sessions[u.username] = (await env.call({ action: 'login', username: u.username, password: PW })).session;
    }
    await env.call({ action: 'maintMachines', session: sessions.mary, op: 'save', machines: JSON.stringify([{ workshop: 'Trim Shop', name: 'Test press', make: 'Acme', serial: 'S-1' }]) });
    vi.stubGlobal('fetch', async (_, options) => {
      const result = await env.call(Object.fromEntries(options.body));
      return { json: async () => result };
    });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  async function open(username, roles = [], role = 'user') {
    const { default: MaintenancePage } = await import('../components/maintenance/MaintenancePage');
    cleanup();
    current.session = sessions[username];
    render(<MaintenancePage role={role} roles={roles} username={username} onBack={() => {}} theme="light" onToggleTheme={() => {}} />);
  }
  const tab = name => fireEvent.click(screen.getByRole('tab', { name: new RegExp(name, 'i') }));
  const job = async () => (await env.call({ action: 'maintList', session: sessions.mary })).jobs[0];
  const reaches = status => waitFor(async () => expect((await job())?.status).toBe(status));

  it('carries one repair from the request to sign-off, each person seeing their own tabs', async () => {
    await open('op');
    await screen.findByText('Op One');
    expect(screen.queryByRole('tablist')).toBeNull();
    fireEvent.change(screen.getByLabelText('Workshop'), { target: { value: 'Trim Shop' } });
    fireEvent.change(screen.getByLabelText('Machine'), { target: { value: 'S-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Leak' }));
    fireEvent.click(screen.getByRole('radio', { name: /Critical/ }));
    expect(screen.queryByRole('checkbox', { name: 'Harm to people' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
    await screen.findByText(/Sent to maintenance/);

    await open('mary', ['maintsup']);
    await screen.findByRole('tab', { name: /Dashboard/i });
    expect(screen.getAllByRole('tab')).toHaveLength(5);
    tab('Work orders');
    fireEvent.click(await screen.findByRole('button', { name: 'Create work order' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add a task for another person' }));
    fireEvent.change(screen.getByLabelText('Task 1: person'), { target: { value: 'tom' } });
    fireEvent.change(screen.getByLabelText('Task 2: person'), { target: { value: 'tom' } });
    fireEvent.click(screen.getByRole('button', { name: 'Issue 2 work orders' }));
    expect(await screen.findByText('Task 1: say what this person is to do.')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove task' })[1]);
    fireEvent.change(screen.getByLabelText('Technician'), { target: { value: 'tom' } });
    // The HSE assessment is made during execution, not on the work order.
    expect(screen.queryByRole('checkbox', { name: 'Harm to people' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Issue work order' }));
    await reaches('ordered');

    await open('tom', ['mainttech']);
    await screen.findByRole('tab', { name: /Execut/i });
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    tab('Execut');
    fireEvent.click(await screen.findByRole('button', { name: 'Start repair' }));
    fireEvent.change(await screen.findByLabelText('Description of work completed'), { target: { value: 'Replaced the seal' } });
    fireEvent.change(screen.getByLabelText('Description 1'), { target: { value: 'Seal' } });
    fireEvent.change(screen.getByLabelText('Price 1'), { target: { value: '15000' } });
    expect(screen.getByText(/Add a photo of the finished work/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Harm to people' }));
    fireEvent.change(screen.getByLabelText('Harm to people severity'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Finish repair' }));
    expect(await screen.findByText('Choose how likely it is (IMS likelihood).')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Likelihood'), { target: { value: '4' } });
    expect(screen.getByText('High risk 12')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Finish repair' }));
    await reaches('completed');
    expect((await job()).risk).toEqual({ score: 12, level: 'High' });

    await open('mary', ['maintsup']);
    await screen.findByRole('tab', { name: /Dashboard/i });
    tab('Work orders');
    fireEvent.click(await screen.findByRole('button', { name: /To sign off \(1\)/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve and close' }));
    fireEvent.click(within(screen.getByRole('article')).getByRole('button', { name: 'Approve and close' }));
    await reaches('closed');

    tab('Dashboard');
    expect(await screen.findByText('Key performance indicators')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Cost against budget' })).toBeInTheDocument();
    expect(screen.getAllByText('Set a figure').length).toBeGreaterThan(5);
    expect(screen.getByRole('img', { name: 'Completion rate: 100%' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('Targets, budget and planned hours'));
    fireEvent.change(screen.getByLabelText('Maintenance budget per month (UGX)'), { target: { value: '30000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save figures' }));
    expect(await screen.findByRole('cell', { name: 'At most UGX 30,000' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '50%' })).toBeInTheDocument();

    const { requestFormHtml, workOrderHtml, reportHtml } = await import('../export/maintenanceReport');
    const done = await job();
    const { jobs, machines, settings } = await env.call({ action: 'maintList', session: sessions.mary });
    const pages = [requestFormHtml(done), workOrderHtml(done), reportHtml({ jobs, machines, settings, period: periodFor('month') })];
    expect(pages[0]).toContain('FM004');
    expect(pages[1]).toContain(done.woId);
    expect(pages[1]).toContain('Replaced the seal');
    expect(pages[1]).toContain('15,000');
    expect(pages[2]).toContain('Monthly maintenance report');
    for (const html of pages) expect(html).not.toMatch(/[—\u{1F300}-\u{1FAFF}]/u);

    const { downloadReportExcel } = await import('../export/maintenanceReport');
    await downloadReportExcel({ jobs, machines, settings, period: periodFor('quarter') });
    expect(written[0].name).toMatch(/^KMC_Quarterly_Maintenance_.*\.xlsx$/);
    expect(written[0].book.SheetNames).toEqual(['KPIs', 'Summary', 'Work orders']);
  }, 90000);

  it('lists equipment by workshop and starts a request from a machine', { timeout: 60000 }, async () => {
    await open('mary', ['maintsup']);
    await screen.findByRole('tab', { name: /Dashboard/i });
    tab('Machines');
    expect(await screen.findByText('Test press')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByRole('button', { name: 'Confirm delete' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    fireEvent.click(screen.getByRole('button', { name: 'Request repair' }));
    expect(screen.getByLabelText('Machine')).toHaveValue('S-1');
  });

  it('says plainly when the new script is not deployed yet', { timeout: 60000 }, async () => {
    vi.stubGlobal('fetch', async () => ({ json: async () => ({ status: 'error', message: 'Unknown action' }) }));
    await open('op');
    expect(await screen.findByRole('alert')).toHaveTextContent('Maintenance is not switched on yet');
  });
});
