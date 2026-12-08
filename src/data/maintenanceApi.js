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

// Files travel gzipped and in base64, the way drawings do.
const through = (blob, stream) => new Response(blob.stream().pipeThrough(stream)).blob();
async function toBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
const fromBase64 = text => new Blob([Uint8Array.from(atob(text), c => c.charCodeAt(0))]);

// Photos are made smaller before sending: 1600 px on the long side is plenty.
async function shrink(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || typeof createImageBitmap !== 'function') return file;
  try {
    const img = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    if (scale === 1 && file.size < 1500000) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = await new Promise(done => canvas.toBlob(done, 'image/jpeg', 0.85));
    return out ? new File([out], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }) : file;
  } catch {
    return file;
  }
}

export async function uploadFile(id, kind, file) {
  const ready = kind === 'photo' ? await shrink(file) : file;
  const data = await toBase64(await through(ready, new CompressionStream('gzip')));
  return maintCall('maintUpload', { id, kind, name: ready.name, size: ready.size, data });
}

export async function downloadFile(jobId, file) {
  const r = await maintCall('maintFile', { id: jobId, file: file.id });
  if (!r.ok) return r;
  const blob = await through(fromBase64(r.data), new DecompressionStream('gzip'));
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return { ok: true };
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
    // Every 3 minutes while in view, and on return to the tab: Apps Script
    // calls, kept light. A step you take shows at once (apply, below).
    const timer = setInterval(() => { if (document.visibilityState === 'visible') reload(); }, 3 * 60 * 1000);
    let readAt = Date.now();
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - readAt > 60000) { readAt = Date.now(); reload(); } };
    document.addEventListener('visibilitychange', back);
    const stop = onSignIn(reload);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', back); stop(); };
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
    upload: async (id, kind, file) => apply(await uploadFile(id, kind, file)),
    download: (jobId, file) => downloadFile(jobId, file),
    removeFile: async (id, file) => apply(await maintCall('maintAct', { id, act: 'removeFile', data: { file } })),
  };
}
