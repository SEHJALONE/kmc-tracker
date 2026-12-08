import { useState, useEffect, useCallback, useRef } from 'react';
import {
  CATALOG_WRITE_URL,
  EMPTY_CATALOG,
  normalizeCatalog,
} from '../data/catalogConfig';
import { sessionParam, getSession, onSignIn } from '../data/session';
import { fetchTracker, noteSave } from '../data/trackerSheet';
import { applyCatalog } from '../data/stations';

const REFRESH_INTERVAL = 5 * 60 * 1000; // catalog changes rarely; also read on return to the tab

// Parse a full CSV document into rows of cells. Handles quoted fields with
// embedded commas, newlines, and doubled-quote escapes ("" → ").
function parseCSV(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else inQ = false;
      } else cell += ch;
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === ',') {
      row.push(cell); cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// Extract the catalog JSON document from the Catalog tab CSV.
// The tab holds rows of [key, value]. A large catalog is split across several
// rows ('catalog', 'catalog.1', 'catalog.2', …) because a single Sheets cell
// caps at 50k characters — so we gather every chunk, order them, and join.
export function extractCatalog(csvText) {
  const rows = parseCSV(csvText);
  if (rows.length < 2) return null;
  const chunks = [];
  for (let i = 1; i < rows.length; i++) {
    const key = (rows[i][0] || '').trim().toLowerCase();
    if (key === 'catalog' || key.startsWith('catalog.')) {
      const idx = key === 'catalog' ? 0 : parseInt(key.split('.')[1] || '0', 10);
      chunks.push({ idx, val: rows[i][1] || '' });
    }
  }
  if (!chunks.length) return null;
  chunks.sort((a, b) => a.idx - b.idx);
  try { return JSON.parse(chunks.map(c => c.val).join('')); } catch { return null; }
}

// The catalog as it is on the server right now (no caching). Null on failure.
export async function readLiveCatalog() {
  try {
    const res = await fetchTracker('Catalog', { fresh: true });
    if (!res.ok) return null;
    return extractCatalog(await res.text());
  } catch { return null; }
}

export function useCatalog() {
  const [catalog, setCatalog] = useState(() => ({ ...EMPTY_CATALOG }));
  const [loading, setLoading] = useState(true);
  // True once the shared catalog has actually been read (not just the seed),
  // so nothing mistakes the built-in defaults for the admin's edits.
  const [loaded, setLoaded]   = useState(false);
  const lastSave = useRef(0);
  const [error, setError]     = useState(null);
  const [saving, setSaving]   = useState(false);
  const mounted = useRef(true);

  // Push the catalog into the stations module so the bus tracker reflects edits.
  const apply = useCallback((cat) => {
    const normalized = normalizeCatalog(cat);
    applyCatalog(normalized);
    if (mounted.current) setCatalog(normalized);
    return normalized;
  }, []);

  // A read right after a save can return the sheet's old copy (gviz lags), so
  // routine refreshes wait a minute after a save; `force` reads regardless.
  const lastRead = useRef(0);
  const fetchCatalog = useCallback(async (force = false) => {
    if (force !== true && Date.now() - lastSave.current < 60000) return;
    if (!getSession()) return;   // nothing to read until someone signs in
    try {
      const res = await fetchTracker('Catalog', { fresh: force === true });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const raw = extractCatalog(await res.text());
      lastRead.current = Date.now();
      apply(raw); // raw may be null → normalizes to empty seed
      if (mounted.current) { setError(null); if (raw) setLoaded(true); }
    } catch (e) {
      // Non-fatal: the app falls back to built-in seed data.
      console.warn('Catalog: could not load shared catalog, using defaults.', e.message);
      if (mounted.current) setError('catalog-unavailable');
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [apply]);

  useEffect(() => {
    mounted.current = true;
    fetchCatalog();
    const stop = onSignIn(() => fetchCatalog(true));
    const id = setInterval(() => { if (document.visibilityState === 'visible') fetchCatalog(); }, REFRESH_INTERVAL);
    // Coming back to the tab reads it again (another admin may have changed
    // it), at most once a minute: each read is a Vercel function call.
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - lastRead.current > 60000) fetchCatalog(); };
    document.addEventListener('visibilitychange', back);
    return () => { mounted.current = false; stop(); clearInterval(id); document.removeEventListener('visibilitychange', back); };
  }, [fetchCatalog]);

  // Persist a new catalog. Optimistically applies locally, then writes through
  // the Apps Script and reads its verdict.
  // We deliberately do NOT immediately re-fetch: the gviz read can lag several
  // seconds behind a write, which would momentarily revert a good save. The
  // optimistic state stays authoritative; the periodic refresh reconciles later.
  const saveCatalog = useCallback(async (next) => {
    const normalized = apply(next); // optimistic local update + tracker reflect
    lastSave.current = Date.now();
    setSaving(true);
    try {
      const body = new URLSearchParams({
        action: 'saveCatalog',
        ...sessionParam(),
        payload: JSON.stringify(normalized),
      });
      // The response is read (not no-cors) so a refused save is reported as
      // refused: the server checks the signed session, and an expired or
      // non-admin session must not look like a successful save.
      const res = await fetch(CATALOG_WRITE_URL, { method: 'POST', body });
      const json = await res.json();
      if (json.status !== 'ok') {
        lastSave.current = 0;
        fetchCatalog(true); // drop the optimistic local change — the server kept the old one
        return { ok: false, error: json.message || 'unknown-error' };
      }
      return { ok: true };
    } catch (e) {
      console.error('Catalog save failed:', e);
      return { ok: false, error: e.message };
    } finally {
      if (mounted.current) setSaving(false);
    }
  }, [apply, fetchCatalog]);

  // List available server-side backup snapshots (newest first). Each save
  // auto-backs-up the previous catalog before overwriting it — see
  // APPS_SCRIPT_CATALOG.md. Uses a readable (cors) response, unlike saveCatalog,
  // since the UI needs the actual list rather than an optimistic guess.
  const listCatalogBackups = useCallback(async () => {
    try {
      const body = new URLSearchParams({ action: 'listCatalogBackups', ...sessionParam() });
      const res = await fetch(CATALOG_WRITE_URL, { method: 'POST', body });
      const json = await res.json();
      if (json.status !== 'ok') return { ok: false, error: json.message || 'unknown-error' };
      return { ok: true, backups: json.backups || [] };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }, []);

  // Restore the Catalog tab from a given backup_id, then re-fetch so the app
  // reflects the restored data. The restore itself backs up the (bad) current
  // state first, so it can always be undone by restoring again.
  const restoreCatalogBackup = useCallback(async (backupId) => {
    try {
      const body = new URLSearchParams({ action: 'restoreCatalogBackup', ...sessionParam(), backupId });
      const res = await fetch(CATALOG_WRITE_URL, { method: 'POST', body });
      const json = await res.json();
      if (json.status !== 'ok') return { ok: false, error: json.message || 'unknown-error' };
      lastSave.current = 0;
      await fetchCatalog(true);
      return { ok: true, rows: json.rows };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }, [fetchCatalog]);

  return {
    catalog, loading, loaded, error, saving, saveCatalog, refreshCatalog: fetchCatalog,
    listCatalogBackups, restoreCatalogBackup,
  };
}
