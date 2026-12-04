// Talks to tools/mail-relay/Maintenance.gs. Every call carries the signed
// session; the script decides what this person may see and do.
import { useCallback, useEffect, useState } from 'react';
import { CATALOG_WRITE_URL } from './catalogConfig';
import { getSession, onSignIn, sessionParam } from './session';
import { scriptIsCurrent } from './mailer';
import { DEFAULT_SETTINGS } from './maintenance';

export const NOT_DEPLOYED = 'Maintenance is not switched on yet. The system administrator needs to deploy the new Apps Script.';

const MESSAGES = {
  unauthorized: 'Your sign-in has expired. Sign in again, then retry.',
  'not-allowed': 'Your account may not do this.',
  'wrong-pin': 'That PIN is not right.',
  'pin-locked': 'Too many wrong PINs. Try again later.',
  'pin-blocked': 'Your signing PIN is blocked. Set a new one in Settings.',
  'no-signature-pin': 'You have no saved signature and PIN. Leave the PIN empty, or set them up in Settings.',
};

export async function maintCall(action, fields = {}) {
  if (!getSession()) return { ok: false, error: MESSAGES.unauthorized };
  if (!(await scriptIsCurrent())) return { ok: false, error: NOT_DEPLOYED };
  const form = { action, ...sessionParam() };
  for (const [k, v] of Object.entries(fields)) form[k] = typeof v === 'object' ? JSON.stringify(v) : String(v);
  let json;
  try {
    json = await (await fetch(CATALOG_WRITE_URL, { method: 'POST', body: new URLSearchParams(form) })).json();
  } catch {
    return { ok: false, error: 'No connection. Nothing was saved: try again.' };
  }
  if (json?.status === 'ok') return { ok: true, ...json };
  // A script without Maintenance.gs does not recognise the action and fails oddly.
  if (action === 'maintList' && json?.message !== 'unauthorized') return { ok: false, error: NOT_DEPLOYED };
  return { ok: false, error: MESSAGES[json?.message] || json?.message || 'Not saved.' };
}

const EMPTY = { jobs: [], machines: [], technicians: [], settings: DEFAULT_SETTINGS, me: {} };

export function useMaintenance() {
  const [state, setState] = useState({ ...EMPTY, loading: true, error: '' });

  const reload = useCallback(async () => {
    const r = await maintCall('maintList');
    setState(s => (r.ok
      ? { jobs: r.jobs || [], machines: r.machines || [], technicians: r.technicians || [], settings: r.settings || DEFAULT_SETTINGS, me: r.me || {}, loading: false, error: '' }
      : { ...s, loading: false, error: r.error }));
  }, []);

  useEffect(() => {
    reload();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') reload(); }, 60000);
    const stop = onSignIn(reload);
    return () => { clearInterval(timer); stop(); };
  }, [reload]);

  // Shows the saved job at once, then reads everything again.
  const apply = r => {
    if (r.ok && r.job) setState(s => ({ ...s, jobs: s.jobs.some(j => j.id === r.job.id) ? s.jobs.map(j => (j.id === r.job.id ? r.job : j)) : [...s.jobs, r.job] }));
    if (r.ok) reload();
    return r;
  };

  return {
    ...state,
    reload,
    create: async data => apply(await maintCall('maintCreate', { data })),
    act: async (id, act, data = {}, signPin = '') => apply(await maintCall('maintAct', { id, act, data, ...(signPin ? { signPin } : {}) })),
    saveMachines: async machines => apply(await maintCall('maintMachines', { op: 'save', machines })),
    removeMachine: async id => apply(await maintCall('maintMachines', { op: 'remove', id })),
    saveSettings: async settings => apply(await maintCall('maintSettings', { settings })),
  };
}
