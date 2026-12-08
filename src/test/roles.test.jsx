import { useState } from 'react';
import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import RolePicker from '../components/RolePicker';
import { canReviewCards, heldRoles, isProdMgmt, needsStation, rolesForDivisions, splitRoles, usesTravelCard } from '../data/roles';
import { DEFAULT_DEPARTMENTS } from '../data/departments';
import { isMaintSupervisor, isTechnician, tabsFor } from '../data/maintenance';

describe('Maintenance and Production Management divisions', () => {
  it('are Production units, and suggest their roles on an access request', () => {
    const units = DEFAULT_DEPARTMENTS.find(d => d.name === 'Production').units;
    expect(units).toEqual(expect.arrayContaining(['Paint Shop', 'Maintenance', 'Production Management']));
    expect(rolesForDivisions(['Maintenance'])).toEqual(['user', 'mainttech']);
    expect(rolesForDivisions(['Production Management'])).toEqual(['prodmgmt']);
    expect(rolesForDivisions(['Paint Shop'])).toEqual(['user']);
  });

  it('Production Management stands alone, needs no station or Travel Card, and does not approve', () => {
    const saved = splitRoles(['prodmgmt']);
    expect(saved).toEqual({ role: 'prodmgmt', roles: [] });
    expect(needsStation(['prodmgmt'])).toBe(false);
    expect(needsStation(['user', 'prodmgmt'])).toBe(false);
    expect(usesTravelCard('prodmgmt')).toBe(false);
    expect(canReviewCards('prodmgmt')).toBe(false);
    expect(isProdMgmt('prodmgmt')).toBe(true);
    expect(isProdMgmt('supervisor', ['prodmgmt'])).toBe(true);
    expect(isProdMgmt('user', [])).toBe(false);
  });
});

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
