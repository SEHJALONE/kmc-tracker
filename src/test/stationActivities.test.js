import { describe, it, expect, beforeEach } from 'vitest';
import { myStationActivities, rememberActivity, forgetActivity } from '../utils/stationActivities';
import { inkBounds, signatureFileKind } from '../utils/signatureImage';

const card = (submittedBy, stationCode, addedActivities) => ({ submittedBy, stationCode, addedActivities });
const mine = (code, extra = {}) => myStationActivities({ fullName: 'Op One', code, ...extra });

describe('my extra activities at a station', () => {
  beforeEach(() => { localStorage.clear(); localStorage.setItem('kmc_username', 'op.one'); });

  it('offers what I typed at that station, and only there', () => {
    rememberActivity('T01-01', 'Fit extra bracket');
    expect(mine('t01-01')).toEqual(['Fit extra bracket']);
    expect(mine('T01-02')).toEqual([]);
  });

  it('is kept per user on a shared device', () => {
    rememberActivity('T01-01', 'Fit extra bracket');
    localStorage.setItem('kmc_username', 'op.two');
    expect(myStationActivities({ fullName: 'Op Two', code: 'T01-01' })).toEqual([]);
  });

  it('includes my filed cards, not other people\'s or cut-list parts', () => {
    const submissions = [
      card('Op One', 'T01-01', ['Seal joints', 'seal joints', '#16 · Column · ×2']),
      card('Op Two', 'T01-01', ['Someone else']),
      card('Op One', 'T01-02', ['Other station']),
    ];
    expect(mine('T01-01', { submissions })).toEqual(['Seal joints']);
  });

  it('leaves out what the station lists or the card already has', () => {
    rememberActivity('T01-01', 'Seal joints');
    rememberActivity('T01-01', 'Clean up');
    expect(mine('T01-01', { exclude: ['seal joints'] })).toEqual(['Clean up']);
  });

  it('stops offering one I remove, until I type it again', () => {
    const submissions = [card('Op One', 'T01-01', ['Seal joints'])];
    forgetActivity('T01-01', 'Seal joints');
    expect(mine('T01-01', { submissions })).toEqual([]);
    rememberActivity('T01-01', 'Seal joints');
    expect(mine('T01-01', { submissions })).toEqual(['Seal joints']);
  });
});

describe('signature files', () => {
  it('accepts PNG, JPEG and PDF only', () => {
    expect(signatureFileKind({ type: 'image/png', name: 'a.png' })).toBe('image');
    expect(signatureFileKind({ type: '', name: 'a.JPG' })).toBe('image');
    expect(signatureFileKind({ type: 'application/pdf', name: 'a.pdf' })).toBe('pdf');
    expect(signatureFileKind({ type: 'image/gif', name: 'a.gif' })).toBe('');
  });

  it('finds the inked area and spots a blank page', () => {
    const px = new Uint8ClampedArray(10 * 8 * 4).fill(255);
    expect(inkBounds(px, 10, 8)).toBeNull();
    for (const [x, y] of [[2, 3], [6, 5]]) px.set([0, 0, 0, 255], (y * 10 + x) * 4);
    expect(inkBounds(px, 10, 8)).toEqual({ left: 2, top: 3, width: 5, height: 3 });
  });
});
