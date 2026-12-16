import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const editSubmission = vi.fn(async () => ({ ok: true }));
const reviewSubmission = vi.fn(async () => ({ ok: true }));
const card = {
  recordId: 'r1', vin: 'VIN123', project: '45 Bus Project', busModel: '12m KDC', line: 'Paint Shop', stationCode: 'P01-01', station: 'Primer',
  clockIn: '2026-12-08T08:00:00', clockOut: '2026-12-08T09:00:00', operators: ['A. Op'], activityStatuses: { Sanding: 'complete' },
  activityTimes: { Sanding: 30 }, approvalStatus: 'pending_review', submittedBy: 'A. Op', timestamp: '2026-12-08T09:00:00',
};
vi.mock('../hooks/useSubmissionsData', () => ({
  useSubmissionsData: () => ({ submissions: [card], loading: false, reviewSubmission, reviewAndEditSubmission: vi.fn(), editSubmission }),
}));
vi.mock('../components/SignOff', () => ({ default: () => null, PinField: () => null, useMySignature: () => null }));

const { default: PendingReviews } = await import('../components/PendingReviews');

describe('Card Activity for Production Management', () => {
  beforeEach(() => { editSubmission.mockClear(); reviewSubmission.mockClear(); });

  it('sees every line, completes a card and saves it without a review decision', async () => {
    render(<PendingReviews role="prodmgmt" isProdMgmt onBack={() => {}} currentUserName="P. Main" />);
    fireEvent.click(await screen.findByText('Open →'));
    expect(screen.queryByText('Submit Review')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save details' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));
    await waitFor(() => expect(editSubmission).toHaveBeenCalledTimes(1));
    const sent = editSubmission.mock.calls[0][0];
    expect(sent.recordId).toBe('r1');
    expect(sent.approvalStatus).toBeUndefined();
    expect(reviewSubmission).not.toHaveBeenCalled();
    expect(await screen.findByText('Card details saved. A supervisor still approves it.')).toBeInTheDocument();
  });

  it('a supervisor who also holds Production Management still reviews', async () => {
    render(<PendingReviews role="supervisor" isProdMgmt onBack={() => {}} currentUserName="Sup" />);
    fireEvent.click(await screen.findByText('Review →'));
    expect(screen.getByText('Submit Review')).toBeInTheDocument();
  });
});

const { default: HomeScreen } = await import('../components/HomeScreen');

describe('home screen for Production Management', () => {
  it('shows DPN Scoreboard and Production Control (clocks, cards and reviews), not Travel Card', () => {
    const go = () => {};
    render(<HomeScreen role="prodmgmt" isProdMgmt userName="P. Main" onSelectScoreboard={go} onSelectPendingReviews={go}
      onSelectShopFloor={go} onSelectTravelCard={go} onSelectMaintenance={go} theme="dark" />);
    for (const name of ['DPN Scoreboard', 'Production Control']) expect(screen.getByText(name)).toBeInTheDocument();
    expect(screen.queryByText('Shop Floor')).toBeNull();
    expect(screen.queryByText('Card Activity')).toBeNull();
    expect(screen.queryByText('Travel Card')).toBeNull();
    expect(screen.queryByText('Access Requests')).toBeNull();
  });
});
