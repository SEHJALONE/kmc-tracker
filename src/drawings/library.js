// The station drawing library: every drawing with the projects, bus models and
// stations it belongs to, the CAD Engineer's notes and published measurements.
//
// Two places it can live, with the same calls:
//   - this browser (default): works today, seen only on this computer;
//   - the server (tools/mail-relay/Drawings.gs): seen by everyone.
// Turn DRAWINGS_ON_SERVER on ONLY after the server script has been deployed.
// Sending these actions to a script that does not know them could write junk
// into the live sheets.

import { sameStationCode } from '../data/stations';
import { unitCardLabel } from '../data/projectUnits';
import { CATALOG_WRITE_URL } from '../data/catalogConfig';
import { getSession } from '../data/session';
import { newKey, seal, unseal } from './savedDrawings';

export const DRAWINGS_ON_SERVER = true;

const unique = list => [...new Set((Array.isArray(list) ? list : []).map(v => String(v).trim()).filter(Boolean))];

export const cleanAssignment = a => ({ projects: unique(a?.projects), models: unique(a?.models), stations: unique(a?.stations) });

/** A drawing reaches the floor only once it has a project and a station. */
export const isAssigned = r => !!(r.projects?.length && r.stations?.length);

/** Should this drawing show for a running task? */
export function matchesTask(record, task) {
  if (!isAssigned(record) || !task) return false;
  // A project unit card carries "PU:<id> · <name>": the name is what drawings are assigned to.
  const names = [task.project, unitCardLabel(task.project)].map(p => String(p || '').toLowerCase());
  return record.projects.some(p => names.includes(p.toLowerCase()))
    // No models chosen means every model; jobs without a bus model see them all.
    && (!record.models?.length || !task.busModel || record.models.includes(task.busModel))
    && record.stations.some(s => sameStationCode(s, task.stationCode));
}

const EDITABLE = ['projects', 'models', 'stations', 'notes', 'measurements', 'calibration', 'fileUnit', 'download'];
const pick = changes => Object.fromEntries(Object.entries(changes).filter(([k]) => EDITABLE.includes(k)));

// download: false hides the Download button from operators (they still view it).
const blank = { projects: [], models: [], stations: [], notes: '', measurements: [], calibration: {}, fileUnit: '', download: true };

// ── This browser ──────────────────────────────────────────────────────────────
// `rows` is a plain store of {id, meta, data}; both parts are encrypted.

export function localLibrary(rows, getKey) {
  let keyPromise = null;
  const key = () => (keyPromise ||= getKey());
  const json = value => new TextEncoder().encode(JSON.stringify(value));
  const readMeta = async row => JSON.parse(new TextDecoder().decode(await unseal(await key(), row.meta)));

  const list = async () => {
    const all = await rows.list();
    const found = await Promise.all(all.map(readMeta));
    return found.sort((a, b) => b.updatedAt - a.updatedAt);
  };

  const write = async (meta, data) => {
    const row = { id: meta.id, meta: await seal(await key(), json(meta)), data };
    await rows.put(row);
    return meta;
  };

  return {
    onServer: false,
    list,
    /** A file with a name already in the library replaces it and keeps its assignment. */
    async add(file, userName = '') {
      const old = (await list()).find(r => r.name.toLowerCase() === file.name.toLowerCase());
      const meta = {
        ...blank, ...old,
        id: old?.id || crypto.randomUUID(), name: file.name, size: file.size,
        // Published measurements were taken on the old version.
        measurements: [], calibration: {}, uploadedBy: userName, updatedAt: Date.now(),
      };
      return write(meta, await seal(await key(), await file.arrayBuffer()));
    },
    async update(id, changes) {
      const row = await rows.get(id);
      if (!row) throw new Error('That drawing is no longer in the library.');
      return write({ ...(await readMeta(row)), ...pick(changes), updatedAt: Date.now() }, row.data);
    },
    async file(record) {
      const row = await rows.get(record.id);
      if (!row) throw new Error('That drawing is no longer in the library.');
      return new Blob([await unseal(await key(), row.data)]);
    },
    async remove(id) { await rows.remove(id); },
  };
}

function idb(store, mode, action) {
  return new Promise((done, fail) => {
    if (typeof indexedDB === 'undefined') { fail(new Error('This browser cannot keep drawings.')); return; }
    const opening = indexedDB.open('kmc-drawing-library', 1);
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore('items', { keyPath: 'id' });
      opening.result.createObjectStore('keys');
    };
    opening.onerror = () => fail(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const transaction = db.transaction(store, mode);
      const request = action(transaction.objectStore(store));
      transaction.oncomplete = () => { db.close(); done(request.result); };
      transaction.onerror = transaction.onabort = () => { db.close(); fail(transaction.error); };
    };
  });
}

const browserRows = {
  get: id => idb('items', 'readonly', s => s.get(id)),
  put: row => idb('items', 'readwrite', s => s.put(row)),
  remove: id => idb('items', 'readwrite', s => s.delete(id)),
  list: () => idb('items', 'readonly', s => s.getAll()),
};

async function browserKey() {
  const found = await idb('keys', 'readonly', s => s.get('main'));
  if (found) return found;
  const key = await newKey();
  await idb('keys', 'readwrite', s => s.add(key, 'main')).catch(() => {}); // another tab got there first
  return idb('keys', 'readonly', s => s.get('main'));
}

// ── The server ────────────────────────────────────────────────────────────────
// DXF text shrinks about tenfold, so files travel and are stored gzipped.

const through = async (blob, stream) => new Response(blob.stream().pipeThrough(stream)).blob();
const toBase64 = async blob => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};
const fromBase64 = text => new Blob([Uint8Array.from(atob(text), c => c.charCodeAt(0))]);

export function serverLibrary(send = fetch, session = getSession) {
  async function call(action, fields = {}) {
    const token = session();
    // Not signed in: the server would refuse anyway, so do not ask it.
    if (!token) throw new Error('Please sign in again.');
    const body = new URLSearchParams({ action, session: token, ...fields });
    const json = await (await send(CATALOG_WRITE_URL, { method: 'POST', body })).json();
    if (json.status !== 'ok') throw new Error(json.message || 'The server refused that.');
    return json;
  }
  return {
    onServer: true,
    list: async () => (await call('drawingList')).drawings,
    add: async file => (await call('drawingUpload', {
      name: file.name, size: String(file.size), data: await toBase64(await through(file, new CompressionStream('gzip'))),
    })).drawing,
    update: async (id, changes) => (await call('drawingUpdate', { id, changes: JSON.stringify(pick(changes)) })).drawing,
    file: async record => through(fromBase64((await call('drawingFile', { id: record.id })).data), new DecompressionStream('gzip')),
    remove: async id => { await call('drawingRemove', { id }); },
  };
}

// What this computer holds, also once the server is in use, so it can be moved up.
export const thisComputer = localLibrary(browserRows, browserKey);

export const library = DRAWINGS_ON_SERVER ? serverLibrary() : thisComputer;

/**
 * Copies this computer's drawings to the server with their assignment, notes and
 * measurements. A local copy is removed only once the server holds all of it. A
 * name already on the server is left alone: the server's may be newer.
 */
export async function moveToServer(local, server, onProgress = () => {}) {
  const there = new Set((await server.list()).map(r => r.name.toLowerCase()));
  const records = await local.list();
  let moved = 0;
  const failed = [];
  for (const [i, record] of records.entries()) {
    onProgress(`Moving ${i + 1} of ${records.length}: ${record.name}`);
    try {
      if (there.has(record.name.toLowerCase())) throw new Error('a drawing with this name is already on the server');
      const added = await server.add(new File([await local.file(record)], record.name));
      await server.update(added.id, record);
      await local.remove(record.id);
      moved += 1;
    } catch (error) {
      failed.push(`${record.name}: ${error.message}`);
    }
  }
  return { moved, failed };
}
