// Travel Cards that have not been confirmed as filed wait here, on the device,
// until the server answers "ok". The card's own id stops a resend being filed
// twice.
import { postSave } from './save';

const KEY = 'kmc_card_outbox';
const listeners = new Set();
const sending = new Map();            // recordId -> promise
let flushing = Promise.resolve();

const sameUser = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
function load() {
  try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
function store(list) {
  let kept = true;
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { kept = false; }
  listeners.forEach(fn => fn());
  return kept;
}

export function onOutboxChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// The attached picture can be larger than the device will keep, and the sheet
// only records its name.
function slim(card) {
  if (!card.downtime?.attachmentB64) return card;
  const { attachmentB64, ...downtime } = card.downtime;
  return { ...card, downtime };
}

// False if the device refuses to keep it. extra: { taskId }.
export function queueCard(card, username, extra = {}) {
  const others = load().filter(e => e.card.recordId !== card.recordId);
  return store([...others, { ...extra, card: slim(card), username, lastError: '' }]);
}

export const waitingCards = username => load().filter(e => sameUser(e.username, username));

export function sendCard(card) {
  const id = card.recordId;
  if (sending.has(id)) return sending.get(id);
  const attempt = postSave({ payload: JSON.stringify(card) })
    .then(r => {
      store(load().flatMap(e => (e.card.recordId !== id ? [e] : r.ok ? [] : [{ ...e, lastError: r.error, stopped: !r.retry }])));
      return r;
    })
    .finally(() => sending.delete(id));
  sending.set(id, attempt);
  return attempt;
}

// Keep, then send. { ok, error?, retry?, kept }
export async function fileCard(card, username, extra = {}) {
  const kept = queueCard(card, username, extra);
  // Claimed before anyone else can pick it up from the queue.
  const r = await sendCard(card);
  return { ...r, kept };
}

// Sends this person's waiting cards. Cards the server rejected outright are
// only tried again when asked to (again: true).
export function flushOutbox(username, { again = false, onSent } = {}) {
  const run = async () => {
    let sent = 0;
    for (const entry of waitingCards(username)) {
      if (sending.has(entry.card.recordId) || (entry.stopped && !again)) continue;
      if ((await sendCard(entry.card)).ok) { sent += 1; onSent?.(entry); }
    }
    return { sent, waiting: waitingCards(username).length };
  };
  flushing = flushing.catch(() => {}).then(run);
  return flushing;
}

export function resetOutboxForTests() { sending.clear(); flushing = Promise.resolve(); }
