// Keeps a PDF's or image's calibration in this browser, against the file's
// contents, so a supervisor sets it once. A changed file starts uncalibrated.
// (Someone technical with the computer could edit this; a server would not let them.)

const KEY = 'kmc_drawing_calibration';

const readAll = storage => {
  try { return JSON.parse(storage.getItem(KEY)) || {}; } catch { return {}; }
};

/** {page: {mmPerUnit}} for this file. Damaged entries are ignored. */
export function loadCalibration(hash, storage = globalThis.localStorage) {
  const saved = readAll(storage)[hash] || {};
  return Object.fromEntries(Object.entries(saved).filter(([, v]) => v?.mmPerUnit > 0));
}

export function saveCalibration(hash, page, value, storage = globalThis.localStorage) {
  const all = readAll(storage);
  all[hash] = { ...all[hash], [page]: { mmPerUnit: value.mmPerUnit } };
  try { storage.setItem(KEY, JSON.stringify(all)); return true; } catch { return false; }
}
