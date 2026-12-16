import { describe, it, expect } from 'vitest';
import { properName, isMockName } from '../utils/names';

describe('names with capital letters', () => {
  it('capitalises lower- and upper-case names, keeps mixed case and hyphens', () => {
    expect(properName('amani kigozi')).toBe('Amani Kigozi');
    expect(properName('  JUMA   OKELLO ')).toBe('Juma Okello');
    expect(properName('mary-jane o\'neil')).toBe("Mary-Jane O'Neil");
    expect(properName('Ian McDonald')).toBe('Ian McDonald');
    expect(properName('eng. juma W')).toBe('Eng. Juma W');
  });
  it('leaves mock and test accounts as they are', () => {
    expect(properName('test supervisor')).toBe('test supervisor');
    expect(properName('jane', 'demo-user')).toBe('jane');
    expect(isMockName('Mock Operator')).toBe(true);
    expect(isMockName('Testimony Ainembabazi')).toBe(false);
    expect(properName('')).toBe('');
    expect(properName(null)).toBe(null);
  });
});
