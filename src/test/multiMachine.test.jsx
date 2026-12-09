// A specification whose parts go through more than one machine (cut, then bend).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import MachineShopJobs from '../components/jobs/MachineShopJobs';
import { makeItem, DEFAULT_MATERIALS } from '../data/jobOrders';

afterEach(cleanup);

describe('more than one machine for a specification', () => {
  it('adds a second machine, saves both, and gives the parts to each', async () => {
    const job = {
      id: 'JO-1', status: 'open', project: 'P', busModel: '10.5m EVS', vins: ['V1'], specMachines: {},
      items: [makeItem({ spec: 'Plate 3mm', material: 'Sheet', balloon: '1', name: 'Bracket', qty: 2 })],
    };
    const assignMachines = vi.fn(async () => ({}));
    const jobData = { jobOrders: [job], materials: DEFAULT_MATERIALS, specMachines: {}, runs: [], canManage: false, assignMachines };
    const onStart = vi.fn();
    render(<MachineShopJobs catalog={{}} jobData={jobData} project="P" busModel="10.5m EVS" initialJobId="JO-1" onStart={onStart} />);

    expect(screen.queryByRole('button', { name: /Add another machine/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Machine for Plate 3mm'), { target: { value: 'B02-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add another machine for Plate 3mm' }));
    fireEvent.change(screen.getByLabelText('Machine 2 for Plate 3mm'), { target: { value: 'B02-03' } });
    const starts = [...screen.getByLabelText('Machine').options].map(o => o.value).filter(Boolean);
    expect(starts).toEqual(['B02-01', 'B02-03']);
    fireEvent.change(screen.getByLabelText('Machine'), { target: { value: 'B02-03' } });
    expect(screen.getByText('#1 · Bracket · ×2 · Plate 3mm')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save machine choices' })); });
    expect(assignMachines).toHaveBeenCalledWith('JO-1', { 'Plate 3mm': 'B02-01|B02-03' });
  });
});
