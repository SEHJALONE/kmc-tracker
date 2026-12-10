// Other-project job orders: VIN / ID, part details, and tools used on the card.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import OtherJobSetup from '../components/jobs/OtherJobSetup';
import { fillPartCodes } from '../components/jobs/PartDetails';
import { joinTools, splitTools } from '../utils/toolsUsed';

afterEach(cleanup);

describe('tools used on a card', () => {
  it('ride in the comments and come back out', () => {
    const text = joinTools('Grinder,  cordless drill\ntape measure', 'All good');
    expect(text).toBe('Tools used: Grinder, cordless drill, tape measure\nAll good');
    expect(splitTools(text)).toEqual({ tools: 'Grinder, cordless drill, tape measure', comments: 'All good' });
    expect(splitTools('Just a note')).toEqual({ tools: '', comments: 'Just a note' });
    expect(joinTools('', '')).toBe('');
  });
});

describe('part codes', () => {
  it('a blank code gets one from the project, never one already used', () => {
    const out = fillPartCodes([{ code: '' }, { code: 'PRJ-1-P01' }, { code: 'DRW-55' }, { code: '' }], 'PRJ-1');
    expect(out.map(p => p.code)).toEqual(['PRJ-1-P02', 'PRJ-1-P01', 'DRW-55', 'PRJ-1-P03']);
  });
});

describe('other-project job order form', () => {
  it('saves the VIN / ID and the part details, with a code made for a part we designed', async () => {
    const saveJobOrder = vi.fn(async () => ({ id: 'OP-1' }));
    const jobData = { otherProjects: [{ id: 'PRJ-009', name: 'Sensor brackets', lines: ['Machine Shop'] }], cutLists: {}, materials: [], saveJobOrder };
    render(<OtherJobSetup jobData={jobData} line="Machine Shop" lines={['Machine Shop']} onSaved={() => {}} />);
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: 'PRJ-009' } });
    fireEvent.change(screen.getByLabelText('What is to be done'), { target: { value: 'Brackets for the test bus' } });
    fireEvent.change(screen.getByLabelText('VIN / ID (optional)'), { target: { value: 'kmc-sn-001' } });
    fireEvent.change(screen.getByLabelText('Part 1 name'), { target: { value: 'Height sensor bracket' } });
    fireEvent.change(screen.getByLabelText('Part 1 quantity'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Part 1 material'), { target: { value: 'Mild steel' } });
    fireEvent.change(screen.getByLabelText('Part 1 dimensions'), { target: { value: '800x460x70 mm' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Submit job order' })); });
    const sent = saveJobOrder.mock.calls[0][0];
    expect(sent.vins).toEqual(['KMC-SN-001']);
    expect(sent.items[0]).toMatchObject({ name: 'Height sensor bracket', code: 'PRJ-009-P01', qty: 4, material: 'Mild steel', spec: '800x460x70 mm' });
  });
});
