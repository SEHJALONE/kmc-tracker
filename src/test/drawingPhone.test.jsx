import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, within } from '@testing-library/react';

vi.mock('../drawings/DrawingPane', () => ({ default: () => <div className="dw-pane-body">drawing</div> }));
vi.mock('../drawings/savedDrawings', () => ({ asFile: ({ name }) => ({ name }), fingerprint: async () => 'hash' }));

import DrawingWorkspace from '../drawings/DrawingWorkspace';

const record = { id: 'r1', name: 'bracket.dxf', measurements: [], notes: 'Drill after bending', calibration: {} };
const library = { file: async () => 'x', update: async () => {} };

function phone(matches) {
  window.matchMedia = query => ({ matches, media: query, addEventListener() {}, removeEventListener() {} });
}
async function open(props = {}) {
  const view = render(<DrawingWorkspace records={[record]} library={library} onBack={() => {}} {...props} />);
  await act(async () => {});
  return view;
}

beforeEach(() => {
  URL.createObjectURL = () => 'blob:x';
  URL.revokeObjectURL = () => {};
  localStorage.clear();
});
afterEach(() => { delete window.matchMedia; vi.useRealTimers(); });

describe('drawing viewer on a phone', () => {
  it('shows a slim top bar and five buttons instead of the toolbar', async () => {
    phone(true);
    const { container } = await open();
    expect(container.querySelector('.dw-bar')).toBeNull();
    const dock = screen.getByRole('toolbar', { name: 'Drawing tools' });
    expect(within(dock).getAllByRole('button').map(b => b.getAttribute('aria-label'))).toEqual(['Pan', 'Measure', 'Fit', 'Layers', 'More']);
    expect(screen.queryByText('Drill after bending')).toBeNull();
  });

  it('raises the measuring tools only when Measure is tapped', async () => {
    phone(true);
    await open();
    expect(screen.queryByRole('toolbar', { name: 'Measuring tools' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Measure' }));
    const strip = screen.getByRole('toolbar', { name: 'Measuring tools' });
    expect(within(strip).getByRole('button', { name: 'Distance' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Pan' }));
    expect(screen.queryByRole('toolbar', { name: 'Measuring tools' })).toBeNull();
  });

  it('keeps everything else in a sheet behind More', async () => {
    phone(true);
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    const sheet = screen.getByRole('dialog', { name: 'More' });
    expect(within(sheet).getByRole('button', { name: 'Rotate' })).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Notes' }));
    expect(within(screen.getByRole('dialog', { name: 'Notes' })).getByText('Drill after bending')).toBeTruthy();
  });

  it('hides the controls when the drawing is tapped, and brings them back', async () => {
    phone(true);
    const { container } = await open();
    vi.useFakeTimers();
    const grid = container.querySelector('.dw-grid');
    const tap = () => {
      fireEvent.pointerDown(grid, { pointerId: 1, clientX: 100, clientY: 200 });
      fireEvent.pointerUp(grid, { pointerId: 1, clientX: 100, clientY: 200 });
      act(() => { vi.advanceTimersByTime(400); });
    };
    tap();
    expect(screen.queryByRole('toolbar', { name: 'Drawing tools' })).toBeNull();
    tap();
    expect(screen.getByRole('toolbar', { name: 'Drawing tools' })).toBeTruthy();
  });

  it('leaves the desktop toolbar as it was', async () => {
    phone(false);
    const { container } = await open();
    expect(container.querySelector('.dw-bar')).not.toBeNull();
    expect(screen.queryByRole('toolbar', { name: 'Drawing tools' })).toBeNull();
  });
});
