// A person's measurements on a drawing, kept in this browser against the file's
// contents and their user name. Every role may save these: they mark up a view,
// they do not change the drawing.

const KEY = 'kmc_drawing_measurements';

const readAll = storage => {
  try { return JSON.parse(storage.getItem(KEY)) || {}; } catch { return {}; }
};

const point = p => p && Number.isFinite(p.x) && Number.isFinite(p.y);
const valid = m => m && ['distance', 'angle', 'area', 'radius'].includes(m.type)
  && Array.isArray(m.points) && m.points.length >= 2 && m.points.every(point);

const entryKey = (hash, user) => `${user || ''}|${hash}`;

/** {measurements, fileUnit}, or null when nothing was saved. */
export function loadAnnotations(hash, user, storage = globalThis.localStorage) {
  const found = readAll(storage)[entryKey(hash, user)];
  if (!found) return null;
  return { measurements: (found.measurements || []).filter(valid), fileUnit: found.fileUnit || '' };
}

/** False when the browser could not keep it. */
export function saveAnnotations(hash, user, { measurements, fileUnit = '' }, storage = globalThis.localStorage) {
  const all = readAll(storage);
  all[entryKey(hash, user)] = { measurements, fileUnit, savedAt: Date.now() };
  try { storage.setItem(KEY, JSON.stringify(all)); return true; } catch { return false; }
}

export const hasUnsaved = doc => !!(doc.unitChanged || doc.edited) || JSON.stringify(doc.measurements) !== doc.savedJson;
