import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import HomeScreen from '../components/HomeScreen';

describe('home screen: grouped modules', () => {
  const go = () => {};
  it('gives the system admin one User Management card for users, requests, staff and performance', () => {
    render(<HomeScreen role="systemadmin" userName="A. Admin" onSelectUserManagement={go} onSelectAccessRequests={go} onSelectStaffList={go}
      onSelectPerformance={go} onSelectShopFloor={go} onSelectPendingReviews={go} theme="dark" />);
    expect(screen.getByText('User Management')).toBeInTheDocument();
    expect(screen.getByText('Users, access requests, staff list, performance')).toBeInTheDocument();
    for (const gone of ['Access Requests', 'Staff List', 'Performance', 'Shop Floor', 'Card Activity']) expect(screen.queryByText(gone)).toBeNull();
    expect(screen.getByText('Production Control')).toBeInTheDocument();
  });
  it('keeps Performance on its own card for everyone else', () => {
    render(<HomeScreen role="user" userName="O. Operator" onSelectPerformance={go} onSelectTravelCard={go} theme="dark" />);
    expect(screen.getByText('Performance')).toBeInTheDocument();
    expect(screen.queryByText('Production Control')).toBeNull();
  });
});
