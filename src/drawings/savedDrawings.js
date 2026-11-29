// Keeps each converted DXF in this browser, so a drawing is converted only once.
// One saved copy per file name: a changed DWG replaces the old copy, so an old
// revision is not left lying beside the new one.
//
// Copies are stored encrypted, names included, with a key the browser will not
// export. That stops them being read or copied out of the browser's storage by
// looking at it. It is NOT proof against someone technical with this computer:
// the page must be able to decrypt, so code run in the page can too. Real
// protection needs drawings held on a server that checks who is asking.

import { dwgToDxf, dxfName } from './dwgClient';

const DB = 'kmc-drawing-cache';
const COPIES = 'copies';
const KEYS = 'keys';
// Part of every fingerprint: raise it when the converter changes, to convert afresh.
const CONVERTER = 'libredwg-0.9.5';

function run(storeName, mode, action) {
  return new Promise((done, fail) => {
    if (typeof indexedDB === 'undefined') { fail(new Error('This browser cannot save drawings.')); return; }
    const opening = indexedDB.open(DB, 1);
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore(COPIES, { keyPath: 'id' });
      opening.result.createObjectStore(KEYS);
    };
    opening.onerror = () => fail(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const transaction = db.transaction(storeName, mode);
      const request = action(transaction.objectStore(storeName));
      transaction.oncomplete = () => { db.close(); done(request.result); };
      transaction.onerror = transaction.onabort = () => { db.close(); fail(transaction.error); };
    };
  });
}

const browserRows = {
  get: id => run(COPIES, 'readonly', s => s.get(id)),
  put: row => run(COPIES, 'readwrite', s => s.put(row)),
  remove: id => run(COPIES, 'readwrite', s => s.delete(id)),
  list: () => run(COPIES, 'readonly', s => s.getAll()),
};

const newKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

async function browserKey() {
  const found = await run(KEYS, 'readonly', s => s.get('main'));
  if (found) return found;
  const key = await newKey();
  // `add` fails if another tab made the key first; then theirs is used.
  await run(KEYS, 'readwrite', s => s.add(key, 'main')).catch(() => {});
  return run(KEYS, 'readonly', s => s.get('main'));
}

const hex = buffer => Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2, '0')).join('');
const sha256 = async bytes => hex(await crypto.subtle.digest('SHA-256', bytes));
const nameId = name => sha256(new TextEncoder().encode(name));

async function seal(key, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv, data: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes) };
}
const unseal = (key, box) => crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv }, key, box.data);

/** Wraps a plain row store so that only encrypted bytes ever reach it. */
export function sealedStore(rows, getKey) {
  let keyPromise = null;
  const key = () => (keyPromise ||= getKey());
  const readName = async row => new TextDecoder().decode(await unseal(await key(), row.name));
  return {
    async get(name) {
      const row = await rows.get(await nameId(name));
      if (!row) return undefined;
      const dxf = await unseal(await key(), row.dxf);
      return { name, key: row.fingerprint, dxf: new Blob([dxf]), savedAt: row.savedAt };
    },
    async put({ name, key: fingerprintValue, dxf, savedAt }) {
      const secret = await key();
      await rows.put({
        id: await nameId(name),
        fingerprint: fingerprintValue,
        name: await seal(secret, new TextEncoder().encode(name)),
        dxf: await seal(secret, await dxf.arrayBuffer()),
        savedAt,
      });
    },
    async remove(name) { await rows.remove(await nameId(name)); },
    /** Names and dates only; a drawing is decrypted when it is opened. */
    async list() {
      const all = await rows.list();
      return Promise.all(all.map(async row => ({ name: await readName(row), savedAt: row.savedAt })));
    },
  };
}

export const browserStore = sealedStore(browserRows, browserKey);
export { newKey, seal, unseal };

/** Identifies the DWG by its contents, not its name or date. */
export async function fingerprint(file) {
  return `${CONVERTER}:${await sha256(await file.arrayBuffer())}`;
}

const TYPES = { dxf: 'application/dxf', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

export const asFile = record => new File([record.dxf], record.name, { type: TYPES[record.name.toLowerCase().split('.').pop()] || '' });

/**
 * The DXF for a DWG: the saved one if this exact file was converted before,
 * otherwise a new conversion, which is then saved.
 * Returns {file, reused, saved}. Failing to save does not stop the drawing opening.
 */
export async function openDwg(file, { store = browserStore, convert = dwgToDxf } = {}) {
  const name = dxfName(file.name);
  const key = await fingerprint(file);
  const found = await store.get(name).catch(() => null);
  if (found?.key === key) return { file: asFile(found), reused: true, saved: true };
  const dxf = await convert(file);
  const saved = await store.put({ name, key, dxf, savedAt: Date.now() }).then(() => true, () => false);
  return { file: dxf, reused: false, saved };
}
