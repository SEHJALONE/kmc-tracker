import { useCallback, useEffect, useState } from 'react';
import { properName } from '../utils/names';
import { sendViaAppsScript } from '../data/mailer';
import { gunzipBase64, gzipBase64, saveGzipBase64 } from '../utils/fileTransfer';
import { DEFAULT_CUT_LISTS, DEFAULT_MATERIALS, makeItem, makeActivity } from '../data/jobOrders';

// Machine Shop job orders, cut lists and materials from the Apps Script
// (listJobData_). Cut lists and materials fall back to the built-in defaults
// until a supervisor saves their own. Shared across pages in this tab.

let cache = null;
const LOAD_TIMEOUT_MS = 45000;
const LOAD_TIMEOUT_MSG = 'The job orders took too long to load. Press Refresh to try again.';
const listeners = new Set();
const publish = v => { cache = v; listeners.forEach(f => f(v)); };

function shape(r) {
  const all = (r.jobOrders || []).map(j => ({
    ...j, items: (j.items || []).map(makeItem), activities: (j.activities || []).map(makeActivity),
    comments: Array.isArray(j.comments) ? j.comments : [], vins: Array.isArray(j.vins) ? j.vins : [],
  }));
  const saved = r.cutLists || {};
  const cutLists = {};
  for (const [m, items] of Object.entries(DEFAULT_CUT_LISTS)) cutLists[m] = { items, builtIn: true };
  for (const [m, v] of Object.entries(saved)) cutLists[m] = { items: (v.items || []).map(makeItem), updatedBy: v.updatedBy, updatedAt: v.updatedAt };
  return {
    // Deleted job orders are kept apart: only supervisors look at them.
    jobOrders: all.filter(j => j.status !== 'deleted'),
    deletedJobs: all.filter(j => j.status === 'deleted'),
    otherProjects: Array.isArray(r.otherProjects) ? r.otherProjects : [],
    // Machine runs on these job orders (tracker, edit lock). Empty before the script redeploy.
    runs: Array.isArray(r.runs) ? r.runs.map(x => ({ ...x, ownerName: properName(x.ownerName, x.owner) })) : [],
    cutLists,
    materials: Array.isArray(r.settings?.materials) && r.settings.materials.length ? r.settings.materials : DEFAULT_MATERIALS,
    specMachines: r.settings?.specMachines || {},
    canManage: !!r.canManage,
    // Lines this person may manage (server's word) and the lines they work on.
    manageLines: Array.isArray(r.manageLines) ? r.manageLines : (r.canManage ? ['Machine Shop'] : []),
    scope: Array.isArray(r.scope) ? r.scope : [],
  };
}

// What one person uploads or saves (projects, cut lists, job orders) reaches
// everyone else's open page within 3 minutes, and when they come back to the
// tab (if the copy is over a minute old). One timer serves every page that
// uses this hook, to keep server calls low.
const POLL_MS = 3 * 60 * 1000;
let users = 0;
let poll = null;
let polling = false;
let readAt = 0;
async function quietLoad() {
  if (polling || document.visibilityState !== 'visible') return;
  polling = true;
  try { publish(shape(await sendViaAppsScript('listJobData', {}))); readAt = Date.now(); } catch { /* the next round tries again */ }
  polling = false;
}
const onVisible = () => { if (document.visibilityState === 'visible' && Date.now() - readAt > 60000) quietLoad(); };
function startPolling() {
  if (users++ > 0) return;
  poll = setInterval(quietLoad, POLL_MS);
  document.addEventListener('visibilitychange', onVisible);
}
function stopPolling() {
  if (--users > 0) return;
  clearInterval(poll);
  poll = null;
  document.removeEventListener('visibilitychange', onVisible);
}

export function useJobData() {
  const [data, setData] = useState(cache);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(!cache);

  useEffect(() => { listeners.add(setData); startPolling(); return () => { listeners.delete(setData); stopPolling(); }; }, []);

  // A request the script never answers must not leave the page on "Loading..."
  // for good: give up after a while and say so (Refresh tries again).
  const refresh = useCallback(async () => {
    setLoading(true);
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(LOAD_TIMEOUT_MSG)), LOAD_TIMEOUT_MS); });
    try { publish(shape(await Promise.race([sendViaAppsScript('listJobData', {}), late]))); readAt = Date.now(); setError(''); }
    catch (e) { setError(e.message); }
    finally { clearTimeout(timer); }
    setLoading(false);
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const call = useCallback(async (action, payload) => {
    const r = await sendViaAppsScript(action, payload);
    await refresh();
    return r;
  }, [refresh]);

  const empty = shape({});
  return {
    ...(data || empty),
    // loaded: the server has answered at least once. Lists show "Loading..."
    // only before that; a refresh in the background keeps showing what is known.
    loaded: !!data, loading, error, refresh,
    saveJobOrder: job => call('saveJobOrder', job),
    setJobStatus: (job, status) => call('saveJobOrder', { ...job, status, statusOnly: true }),
    saveCutList: (busModel, items) => call('saveCutList', { busModel, items }),
    saveMaterials: materials => call('saveJoMaterials', { materials }),
    assignMachines: (id, specMachines) => call('assignJobMachines', { id, specMachines }),
    deleteJobOrder: (id, reason) => call('deleteJobOrder', { id, reason }),
    commentJobOrder: (id, text) => call('commentJobOrder', { id, text }),
    // Drawings on a job order (supervisors of its line attach and remove).
    // download: false, operators view it but get no Download button.
    attachJobFile: async (id, file, download = true) => call('jobOrderUpload', { id, name: file.name, size: file.size, download, data: await gzipBase64(file) }),
    removeJobFile: (id, fileId) => call('jobOrderRemoveFile', { id, file: fileId }),
    setJobFileAccess: (id, fileId, download) => call('jobOrderFileAccess', { id, file: fileId, download }),
    openJobFile: async (id, f) => { const r = await sendViaAppsScript('jobOrderFile', { id, file: f.id }); await saveGzipBase64(r.data, f.name); },
    jobFileBlob: async (id, f) => gunzipBase64((await sendViaAppsScript('jobOrderFile', { id, file: f.id })).data),
    // decision: 'approve' | 'return' (a note is required to send it back).
    reviewJobOrder: (id, decision, note = '') => call('reviewJobOrder', { id, decision, note }),
    saveOtherProjects: projects => call('saveOtherProjects', { projects }),
    // A past run, filed closed (legacy). Same shape as a Start/End task.
    saveLegacyRun: task => call('saveTravelTask', { ...task, status: 'closed', source: 'legacy' }),
  };
}

export const JOB_ERRORS = {
  'not-machine-shop-supervisor': 'Only Machine Shop supervisors (and admins) can change job orders, cut lists and materials.',
  'missing-vins': 'Choose at least one VIN.',
  'missing-items': 'The job order has no parts. Add parts or load the cut list.',
  'missing-project-or-model': 'Choose the project and the bus model.',
  'too-many-items': 'Too many parts for one job order. Split it into two.',
  'job-order-started': 'A machine has already run on this job order, so it can no longer be edited. Close it and set up a new one instead.',
  'not-line-supervisor': 'Only supervisors of this line (and admins) can do that.',
  'unknown-other-project': 'That project ID is not in the register. Add it under Other Projects, Projects first.',
  'missing-activities': 'Add at least one activity.',
  'missing-reason': 'Give a reason for deleting the job order.',
  'missing-comment': 'Write the comment first.',
  'job-order-deleted': 'That job order was deleted.',
  'bad-line': 'Choose the line: Machine Shop, Paint Shop or Parts Making.',
  'bad-period': 'Choose a period whose start is before its end.',
  'job-order-not-found': 'That job order no longer exists. Refresh and try again.',
  'bad-file-type': 'Attach a drawing as PDF, DXF, DWG, STEP or a picture (PNG, JPG, WEBP, SVG).',
  'file-too-large': 'That file is too large. Keep it under 15 MB.',
  'too-many-files': 'This job order already has 15 files. Remove one first.',
  'file-not-found': 'That file is no longer on the job order. Refresh and try again.',
  'missing-return-reason': 'Say what needs changing before sending it back.',
  'bad-decision': 'Choose Approve or Send back.',
};

export { firstLoad } from '../data/jobOrders';
