import { describe, it, expect } from 'vitest';
import { canonicalName, suggestName, tidyName, nameKey, spellingsOf } from '../data/staff';
import { performanceOf } from '../components/MyPerformance';
import { unknownCardNames, accountNameAdvice, groupOf } from '../components/StaffDirectory';

// Made-up people: the real list never goes in this public code.
const STAFF = [
  { name: 'Amani Kigozzi', aliases: [] },
  { name: 'Amani Wekesa', aliases: [] },
  { name: 'Tendo Nalubega Mirembe', aliases: ['Tendo Nalubeka Mirembe'] },
  { name: 'Juma Akena', aliases: [] },
  { name: 'Juma Ouma', aliases: [] },
];

describe('staff names', () => {
  it('matches the same name in any order or case', () => {
    expect(canonicalName('KIGOZZI AMANI', STAFF)).toBe('Amani Kigozzi');
    expect(canonicalName('tendo nalubeka mirembe', STAFF)).toBe('Tendo Nalubega Mirembe');
    expect(canonicalName('Amani', STAFF)).toBeNull();
  });
  it('suggests the listed spelling for a clear misspelling, never for a first name alone or a tie', () => {
    expect(suggestName('Amani Kigozi', STAFF).name).toBe('Amani Kigozzi');
    expect(suggestName('Tendo N Mirembe', STAFF).name).toBe('Tendo Nalubega Mirembe');
    expect(suggestName('Juma', STAFF)).toBeNull();
    expect(suggestName('Amani K', STAFF)).toBeNull();
    expect(suggestName('Totally Different', STAFF)).toBeNull();
  });
  it('tidies a typed name, and keeps a name that is not on the list', () => {
    expect(tidyName('amani kigozi', STAFF)).toBe('Amani Kigozzi');
    expect(tidyName('  Kofi Mensah ', STAFF)).toBe('Kofi Mensah');
  });
});

describe('performance', () => {
  const card = (over = {}) => ({ timestamp: '2026-12-01T10:00:00Z', vin: 'V1', stationCode: 'C01-01', line: 'Chassis Line 01', operators: ['Amani Kigozi'], actualTime: 40, designedTime: 45, approvalStatus: 'approved', ...over });
  it('counts every card with any spelling of the person, by station', () => {
    const person = STAFF[0];
    const P = performanceOf([
      card(),
      card({ vin: 'V2', operators: ['KIGOZZI AMANI', 'Other'], actualTime: 60 }),
      card({ stationCode: 'C01-02', operators: ['Amani Kigozzi'], approvalStatus: 'pending' }),
      card({ operators: ['Amani Wekesa'] }),
    ], spellingsOf(person, 'Amani Kigozi'));
    expect(P.cards).toHaveLength(3);
    expect(P.buses).toBe(2);
    expect(P.stations.map(s => [s.code, s.cards])).toEqual([['C01-01', 2], ['C01-02', 1]]);
    expect(P.onTimePct).toBe(67);
    expect(P.approvedPct).toBe(67);
    expect(P.time).toBe(140);
  });
  it('keeps to the period', () => {
    const P = performanceOf([card(), card({ timestamp: '2026-01-01T00:00:00Z' })], [nameKey('Amani Kigozi')], { since: Date.parse('2026-11-01') });
    expect(P.cards).toHaveLength(1);
  });
});

describe('names on cards not on the list', () => {
  it('lists them by use, with a guess when one clearly fits', () => {
    const u = unknownCardNames([{ operators: ['Amani Kigozi', 'Kofi Mensah'] }, { operators: ['Amani Kigozi', 'Amani Kigozzi'] }], STAFF);
    expect(u).toEqual([{ name: 'Amani Kigozi', cards: 2, guess: 'Amani Kigozzi' }, { name: 'Kofi Mensah', cards: 1, guess: '' }]);
  });
});

describe('who is kept from the employee list', () => {
  const row = (department, designation) => ({ department, designation });
  it('keeps Production, Product Development and QIT by job title, not the rest of QHSE', () => {
    expect(groupOf(row('PRODUCTION', 'TECHNICIAN'))).toBe('PRODUCTION');
    expect(groupOf(row('Product Development', 'ENGINEER'))).toBe('PRODUCT DEVELOPMENT');
    const QHSE = 'QUALITY HEALTH SAFETY AND ENVIRONMENT MANAGEMENT';
    expect(groupOf(row(QHSE, 'SENIOR QUALITY INSPECTION AND TESTING ENGINEER'))).toBe('QIT');
    expect(groupOf(row(QHSE, 'TECHNICIAN (QUALITY INSPECTION AND TESTING)'))).toBe('QIT');
    expect(groupOf(row(QHSE, 'PLANT OPERATOR III (VEHICLE TEST DRIVER)'))).toBe('QIT');
    expect(groupOf(row(QHSE, 'ASSISTANT NURSING OFFICER'))).toBe('');
    expect(groupOf(row('FINANCE AND PLANNING', 'ACCOUNTANT'))).toBe('');
  });
});

describe('account names to align', () => {
  it('suggests the list spelling, and says when someone is not on the list', () => {
    const staff = [...STAFF, { name: 'Zuri Atim', aliases: [], username: 'za' }];
    const advice = accountNameAdvice([
      { username: 'ak', fullName: 'Amani Kigozi' },          // misspelled
      { username: 'ak2', fullName: 'KIGOZZI AMANI' },        // order and case
      { username: 'tm', fullName: 'Tendo Nalubega Mirembe' }, // already right
      { username: 'za', fullName: 'Z. Atim' },               // linked by hand
      { username: 'fin', fullName: 'Kofi Mensah' },          // another department
      { username: 'blank', fullName: '' },
      { username: 'lc', fullName: 'kwame  OSEI-bonsu' },     // not on the list, wrong capitals
    ], staff);
    const by = Object.fromEntries(advice.map(a => [a.username, a]));
    expect(by.tm).toBeUndefined();
    expect(by.ak.suggested).toBe('Amani Kigozzi');
    expect(by.ak2).toMatchObject({ suggested: 'Amani Kigozzi', why: 'Same person, spelled or ordered differently' });
    expect(by.za).toMatchObject({ suggested: 'Zuri Atim', why: 'Linked by hand to this person' });
    expect(by.fin.suggested).toBe('');
    expect(by.blank.why).toBe('No full name on the account');
    expect(by.lc).toMatchObject({ suggested: 'Kwame Osei-Bonsu', why: 'Not on the staff list: capital letters only' });
  });
});
