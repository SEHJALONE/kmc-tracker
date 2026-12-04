// Google's gviz CSV feed guesses how many heading rows a tab has. Left to guess,
// it folded hundreds of the oldest activity and operator rows into the heading
// (they looked "missing"), and it drops text cells from columns it takes to be
// numbers. Every read of the tracker sheet must therefore state headers=1, and
// the card list comes from the literal CSV export.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fetchSubmissions } from '../hooks/useSubmissionsData';
import { setSession, clearSession } from '../data/session';

const SRC = resolve(__dirname, '..');
const ID = '1npt7Tf2yFVZxb93wsFxj3SGLuTLFMVc2GQBTdaMw_es';
const files = dir => readdirSync(dir).flatMap(n => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) return n === 'test' ? [] : files(p);
  return /\.(js|jsx)$/.test(n) ? [p] : [];
});

describe('reading the tracker sheet', () => {
  it('is done in one place only', () => {
    const elsewhere = [];
    for (const f of files(SRC)) {
      if (f.endsWith('trackerSheet.js')) continue;
      const text = readFileSync(f, 'utf8');
      const names = [...text.matchAll(new RegExp(`const (\\w+)\\s*=\\s*['"\`]${ID}`, 'g'))].map(m => m[1]);
      const direct = [`${ID}/gviz`, `${ID}/export`, ...names.flatMap(n => [`\${${n}}/gviz`, `\${${n}}/export`])];
      if (direct.some(d => text.includes(d))) elsewhere.push(f.slice(SRC.length + 1));
    }
    expect(elsewhere).toEqual([]);
  });

  it('states the heading row on the public fallback read and on the report builder', () => {
    for (const f of ['data/trackerSheet.js', '../server/build-report.js', '../api/build-report.js']) {
      const lines = readFileSync(join(SRC, f), 'utf8').split('\n').filter(l => l.includes('gviz/tq') && !l.trim().startsWith('//'));
      expect(lines.filter(l => !l.includes('headers=1'))).toEqual([]);
    }
  });
});

describe('loading Travel Cards', () => {
  beforeEach(() => setSession(`${btoa(JSON.stringify({ u: 'x', r: 'user', e: Date.now() + 3600_000 }))}.sig`, false));
  afterEach(() => { clearSession(); vi.unstubAllGlobals(); });
  const SUBS = 'record_id,vin,station_code,hse_resources,submitted_by\nr1,VIN1,W01-01,"Gloves, Goggles",A. Op\n';
  // What gviz returns for the same row: the text is gone from a "numeric" column.
  const SUBS_GVIZ = 'record_id,vin,station_code,hse_resources,submitted_by\nr1,VIN1,W01-01,,A. Op\n';
  const serve = ({ exportOk }) => {
    const asked = [];
    vi.stubGlobal('fetch', vi.fn(async url => {
      asked.push(url);
      if (url.startsWith('/api/')) return { ok: false, status: 503, text: async () => '' };
      if (url.includes('/export?')) return { ok: exportOk, status: exportOk ? 200 : 500, text: async () => (exportOk ? SUBS : 'no') };
      if (url.includes('sheet=submissions')) return { ok: true, text: async () => SUBS_GVIZ };
      return { ok: true, text: async () => 'record_id\n' };
    }));
    return asked;
  };

  it('takes the card list from the literal export, so text in HSE entries survives', async () => {
    const asked = serve({ exportOk: true });
    const [card] = await fetchSubmissions();
    expect(card.hseResources).toBe('Gloves, Goggles');
    expect(asked.some(u => u.includes('/export?format=csv&gid=781152338'))).toBe(true);
  });

  it('takes the cards from the website server when it can', async () => {
    const asked = [];
    vi.stubGlobal('fetch', vi.fn(async url => {
      asked.push(url);
      return { ok: true, status: 200, text: async () => (url.includes('tab=submissions') ? SUBS : 'record_id\n') };
    }));
    expect((await fetchSubmissions())[0].hseResources).toBe('Gloves, Goggles');
    expect(asked.every(u => u.startsWith('/api/sheet?tab='))).toBe(true);
  });

  it('still loads the cards if the export is unavailable', async () => {
    serve({ exportOk: false });
    expect((await fetchSubmissions()).map(c => c.id)).toEqual(['r1']);
  });
});
