import { describe, expect, it, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { useState } from 'react';
import TabBar, { TabStage } from '../components/ui/TabBar';

const TABS = [
  { id: 'a', label: 'Line Tracker', short: 'Tracker', icon: 'tracker' },
  { id: 'b', label: 'Bus Report', short: 'Report', icon: 'report', badge: 3 },
];

function Demo({ onChange = () => {} }) {
  const [tab, setTab] = useState('a');
  return (
    <>
      <TabBar tabs={TABS} value={tab} onChange={id => { setTab(id); onChange(id); }} />
      <TabStage tabKey={tab} index={TABS.findIndex(t => t.id === tab)}>
        {tab === 'a' ? <p>first page</p> : <p>second page</p>}
      </TabStage>
    </>
  );
}

describe('tab bar', () => {
  beforeEach(() => { cleanup(); localStorage.clear(); });

  it('marks the chosen tab, shows counts and changes page', () => {
    const changed = vi.fn();
    render(<Demo onChange={changed} />);
    expect(screen.getByRole('tab', { name: /Line Tracker/ }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: /Bus Report/ }));
    expect(changed).toHaveBeenCalledWith('b');
    expect(screen.getByText('second page')).toBeTruthy();
    expect(screen.queryByText('first page')).toBeNull();
    expect(screen.getByText('3')).toBeTruthy();
  });

  it('collapses the lower bar and remembers it', () => {
    const first = render(<Demo />);
    fireEvent.click(screen.getByRole('button', { name: 'Hide the tab bar' }));
    expect(screen.getByRole('button', { name: 'Show the tab bar' })).toBeTruthy();
    first.unmount();
    render(<Demo />);
    fireEvent.click(screen.getByRole('button', { name: 'Show the tab bar' }));
    expect(screen.getByRole('button', { name: 'Hide the tab bar' })).toBeTruthy();
  });

  it('keeps room at the foot of the page only while a bar is on screen', () => {
    const view = render(<Demo />);
    expect(document.body.classList.contains('has-tabbar')).toBe(true);
    view.unmount();
    expect(document.body.classList.contains('has-tabbar')).toBe(false);
  });
});
