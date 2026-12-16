import { useState, useEffect, useCallback, useRef } from 'react';
import { properName } from '../utils/names';
import { CATALOG_WRITE_URL } from '../data/catalogConfig';
import { sessionParam } from '../data/session';

// Dynamic (granted-access) user accounts, shared across every device via the
// Apps Script-backed private sheet (see APPS_SCRIPT_CATALOG.md) instead of
// per-browser localStorage. Passwords are never sent back on reads — only
// `login`, `createDynamicUser` (from an approved request, which already
// carries the applicant's real password) and `updateDynamicUser` (only when
// the admin explicitly sets a new one) ever touch a password server-side.

const LS_CACHE_KEY = 'kmc_dynamic_users_cache';
const REFRESH_INTERVAL = 3 * 60 * 1000; // Apps Script read: keep it light

function loadCache() { try { return JSON.parse(localStorage.getItem(LS_CACHE_KEY) || '[]'); } catch { return []; } }
function saveCache(list) { localStorage.setItem(LS_CACHE_KEY, JSON.stringify(list)); }

export function useDynamicUsers() {
  const [users, setUsers]     = useState(loadCache);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving]   = useState(false);
  // Why the last load failed (shown on the page) — never pass a stale or empty cache off as live.
  const [loadError, setLoadError] = useState('');
  const mounted = useRef(true);

  const fetchUsers = useCallback(async () => {
    try {
      const body = new URLSearchParams({ action: 'listDynamicUsers', ...sessionParam() });
      const res = await fetch(CATALOG_WRITE_URL, { method: 'POST', body });
      const json = await res.json();
      if (json.status !== 'ok') throw new Error(json.message || 'unknown-error');
      const list = (json.users || []).map(u => ({ ...u, fullName: properName(u.fullName, u.username) }));
      if (mounted.current) { setUsers(list); setLoadError(''); }
      saveCache(list);
    } catch (e) {
      console.warn('Dynamic users: could not load shared list, using local cache.', e.message);
      if (mounted.current) setLoadError(e.message === 'unauthorized'
        ? 'The server refused this sign-in for the user list. The live Apps Script is out of date (it still expects the old shared password), so the list cannot load until it is updated - see tools/mail-relay/UPDATE-LIVE-SCRIPT.md. No accounts were lost.'
        : 'Could not reach the server (' + e.message + '). Check the connection and try again.');
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    fetchUsers();
    const id = setInterval(() => { if (document.visibilityState === 'visible') fetchUsers(); }, REFRESH_INTERVAL);
    return () => { mounted.current = false; clearInterval(id); };
  }, [fetchUsers]);

  // Create a brand-new dynamic user — used when an access request is approved.
  // `user` includes the applicant's real password (set at sign-up).
  const createUser = useCallback(async (user) => {
    setUsers(prev => { const next = [...prev, user]; saveCache(next); return next; });
    setSaving(true);
    try {
      const body = new URLSearchParams({ action: 'createDynamicUser', ...sessionParam(), payload: JSON.stringify(user) });
      const res = await fetch(CATALOG_WRITE_URL, { method: 'POST', body });
      const json = await res.json();
      if (json.status !== 'ok') fetchUsers();   // undo the optimistic change
      return json.status === 'ok' ? { ok: true, username: json.username } : { ok: false, error: json.message };
    } catch (e) {
      return { ok: false, error: e.message };
    } finally {
      if (mounted.current) setSaving(false);
    }
  }, []);

  // Patch fields on an existing user by username. Only pass `password` in the
  // patch when the admin entered a new one (>= 8 chars) — omitting it leaves
  // the stored password untouched server-side, since it's never read back.
  const updateUser = useCallback(async (username, patch) => {
    // `newUsername` renames the account; show it under the new name right away.
    const { newUsername, ...fields } = patch;
    setUsers(prev => { const next = prev.map(u => u.username === username ? { ...u, ...fields, username: newUsername || u.username } : u); saveCache(next); return next; });
    setSaving(true);
    try {
      const body = new URLSearchParams({ action: 'updateDynamicUser', ...sessionParam(), payload: JSON.stringify({ username, ...patch }) });
      const res = await fetch(CATALOG_WRITE_URL, { method: 'POST', body });
      const json = await res.json();
      if (json.status !== 'ok') fetchUsers();   // undo the optimistic change
      return json.status === 'ok' ? { ok: true, username: json.username } : { ok: false, error: json.message };
    } catch (e) {
      return { ok: false, error: e.message };
    } finally {
      if (mounted.current) setSaving(false);
    }
  }, [fetchUsers]);

  const deleteUser = useCallback(async (username) => {
    setUsers(prev => { const next = prev.filter(u => u.username !== username); saveCache(next); return next; });
    try {
      const body = new URLSearchParams({ action: 'deleteDynamicUser', ...sessionParam(), username });
      const res = await fetch(CATALOG_WRITE_URL, { method: 'POST', body });
      const json = await res.json();
      if (json.status !== 'ok') fetchUsers();   // undo the optimistic change
      return json.status === 'ok' ? { ok: true, username: json.username } : { ok: false, error: json.message };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }, []);

  return { dynamicUsers: users, loading, loadError, saving, createUser, updateUser, deleteUser, refreshDynamicUsers: fetchUsers };
}
