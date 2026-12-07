import { useState } from 'react';
import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import RolePicker from '../components/RolePicker';
import { heldRoles, needsStation, splitRoles, usesTravelCard } from '../data/roles';
import { isMaintSupervisor, isTechnician, tabsFor } from '../data/maintenance';

describe('one list of roles', () => {
  it('keeps a Supervisor who is also the Maintenance Engineer on the Travel Card', () => {
    const saved = splitRoles(['supervisor', 'maintsup']);
    expect(saved).toEqual({ role: 'supervisor', roles: ['maintsup'] });
    expect(usesTravelCard(saved.role)).toBe(true);
    expect(isMaintSupervisor(saved.role, saved.roles)).toBe(true);
  });

  it('gives a Maintenance Engineer alone all of Maintenance and no Travel Card', () => {
    const saved = splitRoles(['maintsup']);
    expect(saved).toEqual({ role: 'maintsup', roles: [] });
    expect(usesTravelCard(saved.role)).toBe(false);
    expect(tabsFor(saved.role, saved.roles)).toHaveLength(5);
  });

  it('keeps a technician at general user level, with no station needed', () => {
    const saved = splitRoles(['mainttech']);
    expect(saved).toEqual({ role: 'user', roles: ['mainttech'] });
    expect(isTechnician(saved.role, saved.roles)).toBe(true);
    expect(needsStation(['mainttech'])).toBe(false);
    expect(needsStation(['user'])).toBe(true);
  });

  it('reads existing accounts back without losing anything', () => {
    for (const user of [{ role: 'cee', roles: [] }, { role: 'manager', roles: ['cadeng'] }, { role: 'systemadmin', roles: [] }]) {
      expect(splitRoles(heldRoles(user))).toEqual(user);
    }
  });

  it('lets several be ticked, but only one level', () => {
    let latest;
    function Host() {
      const [held, setHeld] = useState(['user']);
      latest = held;
      return <RolePicker held={held} onChange={setHeld} />;
    }
    render(<Host />);
    fireEvent.click(screen.getByLabelText('CAD Engineer'));
    fireEvent.click(screen.getByLabelText('Supervisor'));
    expect(latest).toEqual(['cadeng', 'supervisor']);
  });
});
