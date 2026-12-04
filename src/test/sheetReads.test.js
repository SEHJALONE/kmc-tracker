// Google's gviz CSV feed guesses how many heading rows a tab has. Left to guess,
// it folded hundreds of the oldest activity and operator rows into the heading
// (they looked "missing"), and it drops text cells from columns it takes to be
// numbers. Every read of the tracker sheet must therefore state headers=1, and
// the card list comes from the literal CSV export.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fetchSubmissions } from '../hooks/useSubmissionsData';

const ROOT = resolve(__dirname, '../..');
const files = dir => readdirSync(dir).flatMap(n => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) return n === 'test' ? [] : files(p);
  return /\.(js|jsx)$/.test(n) ? [p] : [];
});

describe('reading the tracker sheet', () => {
  it('states the heading row on every gviz read of the tracker sheet', () => {
    const guessing = [];
    for (const f of [...files(join(ROOT, 'src')), ...files(join(ROOT, 'server')), join(ROOT, 'api/build-report.js')]) {
      const text = readFileSync(f, 'utf8');
      if (!text.includes('1npt7Tf2yFVZxb93wsFxj3SGLuTLFMVc2GQBTdaMw_es')) continue;
      for (const line of text.split('\n')) {
        // The scoreboard's own workbook has title rows and is left alone.
        if (!line.includes('gviz/tq') || line.includes('${DOWNTIME_LOG_SHEET_ID}')) continue;
        if (f.endsWith('useScoreboardData.js') && !line.includes('${TRAVEL_SHEET_ID}')) continue;
        if (!line.includes('headers=1')) guessing.push(`${f.slice(ROOT.length + 1)}: ${line.trim()}`);
      }
    }
    expect(guessing).toEqual([]);
  });
});

describe('loading Travel Cards', () => {
  afterEach(() => vi.unstubAllGlobals());
  const SUBS = 'record_id,vin,station_code,hse_resources,submitted_by\nr1,VIN1,W01-01,"Gloves, Goggles",A. Op\n';
  // What gviz returns for the same row: the text is gone from a "numeric" column.
  const SUBS_GVIZ = 'record_id,vin,station_code,hse_resources,submitted_by\nr1,VIN1,W01-01,,A. Op\n';
  const serve = ({ exportOk }) => {
    const asked = [];
    vi.stubGlobal('fetch', vi.fn(async url => {
      asked.push(url);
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

  it('still loads the cards if the export is unavailable', async () => {
    serve({ exportOk: false });
    expect((await fetchSubmissions()).map(c => c.id)).toEqual(['r1']);
  });
});
