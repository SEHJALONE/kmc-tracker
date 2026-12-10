// Two accounts in two tabs of one browser: each tab keeps its own sign-in.
import { describe, it, expect } from 'vitest';
import { installTabStore } from '../data/tabStore';

// A tab: its own sessionStorage, and the browser's shared localStorage. Each
// tab gets its own Storage class, as each tab has its own window.
function tab(shared) {
  class Store {
    constructor(map) { this.m = map; }
    get length() { return this.m.size; }
    key(i) { return [...this.m.keys()][i] ?? null; }
    getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
    setItem(k, v) { this.m.set(k, String(v)); }
    removeItem(k) { this.m.delete(k); }
  }
  const ls = new Store(shared), ss = new Store(new Map());
  installTabStore(ls, ss);
  return { ls, ss };
}
const signIn = (t, user, remember = true) => {
  t.ls.removeItem('kmc_session');
  (remember ? t.ls : t.ss).setItem('kmc_session', `token-${user}`);
  t.ls.setItem('kmc_username', user);
  t.ls.setItem('kmc_role', user === 'sup' ? 'supervisor' : 'user');
  t.ls.setItem('kmc_auth', 'true');
};

describe('each browser tab is its own sign-in', () => {
  it('a second account on another tab does not take over the first', () => {
    const browser = new Map();
    const a = tab(browser), b = tab(browser);
    signIn(a, 'op');
    signIn(b, 'sup');
    expect(a.ls.getItem('kmc_username')).toBe('op');
    expect(a.ls.getItem('kmc_role')).toBe('user');
    expect(b.ls.getItem('kmc_username')).toBe('sup');
    // Signing out of one tab leaves the other signed in.
    ['kmc_session', 'kmc_auth', 'kmc_username'].forEach(k => b.ls.removeItem(k));
    expect(a.ls.getItem('kmc_auth')).toBe('true');
    expect(a.ss.getItem('kmc_session')).toBe('token-op');
  });

  it('a new tab opens as the last remembered sign-in, then goes its own way', () => {
    const browser = new Map();
    const a = tab(browser);
    signIn(a, 'op');
    const c = tab(browser);
    expect(c.ls.getItem('kmc_username')).toBe('op');
    expect(c.ls.getItem('kmc_session')).toBe('token-op');
    signIn(c, 'sup');
    expect(a.ls.getItem('kmc_username')).toBe('op');
  });

  it('a sign-in without "Keep me signed in" is not handed to new tabs', () => {
    const browser = new Map();
    const a = tab(browser);
    signIn(a, 'op', false);
    const c = tab(browser);
    expect(c.ls.getItem('kmc_session')).toBeNull();
    expect(c.ls.getItem('kmc_username')).toBeNull();
  });

  it('everything else stays shared between tabs', () => {
    const browser = new Map();
    const a = tab(browser), b = tab(browser);
    a.ls.setItem('kmc_theme', 'dark');
    expect(b.ls.getItem('kmc_theme')).toBe('dark');
  });
});
