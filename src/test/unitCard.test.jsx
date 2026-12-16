import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const filed = [];
vi.mock('../data/cardOutbox', () => ({ fileCard: vi.fn(async card => { filed.push(card); return { ok: true, kept: true }; }) }));
vi.mock('../utils/cardEmail', () => ({ notifyApprovers: vi.fn(async () => ({ approvers: 1 })), needsApproval: () => true, describeCardEmail: () => '' }));

const { default: UnitCard } = await import('../components/jobs/UnitCard');

const catalog = { projectProcesses: { 'TST-9': {
  id: 'TST-9', name: 'Test Cabinets', independent: true, unitLabel: 'Serial', units: [{ id: 'CAB1', variant: 'Small' }],
  lines: [{ line: 'Cabinet Line', stations: [{ code: 'E01-01', name: 'Frame', minutes: 30, activities: ['Weld frame', 'Grind welds'] }] }],
} } };

const { unitCardSteps } = await import('../components/jobs/UnitCard');

describe('project unit card steps', () => {
  it('follows the bus card: Downtime only when over time, Sign-off only for approvers', () => {
    expect(unitCardSteps({ over: false, approver: false })).toEqual(['identity', 'activities', 'done']);
    expect(unitCardSteps({ over: true, approver: false })).toEqual(['identity', 'activities', 'downtime', 'done']);
    expect(unitCardSteps({ over: false, approver: true })).toEqual(['identity', 'activities', 'signoff', 'done']);
    expect(unitCardSteps({ over: true, approver: true })).toEqual(['identity', 'activities', 'downtime', 'signoff', 'done']);
  });
});

describe('project unit card', () => {
  beforeEach(() => { filed.length = 0; });

  function identity() {
    expect(screen.getByText('IDENTITY', { exact: false })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Serial'), { target: { value: 'cab1' } });
    expect(screen.getByLabelText('Station').value).toBe('Cabinet Line|E01-01');
    fireEvent.click(screen.getByText('Continue →'));
  }

  it('over time: asks for downtime, then files the card for review', async () => {
    const onFiled = vi.fn();
    render(<UnitCard catalog={catalog} currentUserName="Amani Kigozi" onFiled={onFiled} onExit={() => {}} />);
    identity();
    fireEvent.change(screen.getByLabelText('Clock in time'), { target: { value: '2026-12-14T08:00' } });
    fireEvent.change(screen.getByLabelText('Clock out time'), { target: { value: '2026-12-14T09:00' } });
    fireEvent.click(screen.getByText('Continue →'));
    expect(screen.getByRole('status').textContent).toMatch(/status for: Weld frame, Grind welds/);
    fireEvent.click(screen.getByText('ALL COMPLETE'));
    fireEvent.click(screen.getByText('Continue →'));

    // 60 min against 30 designed: the downtime page.
    expect(screen.getByText('Station time exceeded')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Submit for Review →'));
    expect(screen.getByRole('status').textContent).toMatch(/root cause/);
    fireEvent.click(screen.getByLabelText('Material'));
    fireEvent.change(screen.getByLabelText('Material: minutes lost'), { target: { value: '25' } });
    fireEvent.change(screen.getByLabelText('Corrective action'), { target: { value: 'Fetched parts from stores' } });
    fireEvent.click(screen.getByText('Submit for Review →'));

    await waitFor(() => expect(filed).toHaveLength(1));
    const c = filed[0];
    expect(c.project).toBe('PU:TST-9 · Test Cabinets');
    expect(c.vin).toBe('CAB1');
    expect(c.busModel).toBe('Small');
    expect(c.line).toBe('Cabinet Line');
    expect(c.stationCode).toBe('E01-01');
    expect(c.actualTime).toBe(60);
    expect(c.designedTime).toBe(30);
    expect(c.approvalStatus).toBe('pending_review');
    expect(c.activityStatuses).toEqual({ 'Weld frame': 'complete', 'Grind welds': 'complete' });
    expect(c.hasDowntime).toBe(true);
    expect(c.downtime.selMs).toEqual(['Material']);
    expect(c.downtime.causeTimes).toEqual({ Material: 25 });
    expect(c.operators).toEqual(['Amani Kigozi']);
    expect(onFiled).toHaveBeenCalled();
    expect(await screen.findByText('Submitted - Pending Review')).toBeInTheDocument();
  });

  it('within time: no downtime page; an approver signs it off', async () => {
    render(<UnitCard catalog={catalog} currentUserName="Juma Okello" canApprove onExit={() => {}} />);
    identity();
    fireEvent.change(screen.getByLabelText('Clock in time'), { target: { value: '2026-12-14T08:00' } });
    fireEvent.change(screen.getByLabelText('Clock out time'), { target: { value: '2026-12-14T08:25' } });
    fireEvent.click(screen.getByText('ALL COMPLETE'));
    expect(screen.queryByText('Downtime')).toBeNull();
    fireEvent.click(screen.getByText('Continue →'));
    expect(screen.getByText('Reviewer sign-off')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Submit travel card'));
    expect(screen.getByRole('status').textContent).toMatch(/approval status/);
    fireEvent.change(screen.getByLabelText('Approval status'), { target: { value: 'approved' } });
    fireEvent.click(screen.getByText('Submit travel card'));
    await waitFor(() => expect(filed).toHaveLength(1));
    expect(filed[0].hasDowntime).toBe(false);
    expect(filed[0].downtime).toBe(null);
    expect(filed[0].approvalStatus).toBe('approved');
    expect(filed[0].reviewer).toBe('Juma Okello');
  });

  it('edits a filed card and resubmits it', async () => {
    const onSaveEdit = vi.fn(async () => ({ ok: true }));
    const editCard = { recordId: 'r1', timestamp: '2026-12-14T10:00:00.000Z', project: 'PU:TST-9 · Test Cabinets', vin: 'CAB1', line: 'Cabinet Line',
      stationCode: 'E01-01', designedTime: 30, clockIn: '2026-12-14T08:00:00', clockOut: '2026-12-14T08:20:00', operators: ['Amani Kigozi'],
      activityStatuses: { 'Weld frame': 'complete', 'Grind welds': 'incomplete' }, activityTimes: {}, addedActivities: [], approvalStatus: 'rejected' };
    render(<UnitCard catalog={catalog} currentUserName="Amani Kigozi" editCard={editCard} onSaveEdit={onSaveEdit} onExit={() => {}} />);
    fireEvent.click(screen.getByText('Continue →'));
    fireEvent.change(screen.getByLabelText('Status: Grind welds'), { target: { value: 'complete' } });
    fireEvent.click(screen.getByText('Resubmit for Review →'));
    await waitFor(() => expect(onSaveEdit).toHaveBeenCalled());
    const patch = onSaveEdit.mock.calls[0][0];
    expect(patch.recordId).toBe('r1');
    expect(patch.approvalStatus).toBe('pending_review');
    expect(patch.reviewDate).toBe('');
    expect(patch.activityStatuses['Grind welds']).toBe('complete');
    expect('reviewer' in patch).toBe(false);
  });
});
