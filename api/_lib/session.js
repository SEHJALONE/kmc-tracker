// Who a tracker session belongs to. The Apps Script that issued it answers, so
// no signing secret is copied here, and a removed or re-roled account loses
// access within a few minutes.
import { createHash } from 'node:crypto';
import { CATALOG_WRITE_URL as SCRIPT_URL } from '../../src/data/catalogConfig.js';

const TTL = 5 * 60_000;
const known = new Map();   // sha256(token) -> { user, at }

const unavailable = () => Object.assign(new Error('Sign-in cannot be checked right now.'), { status: 503 });

// The user, or null when the script says the session is not good. Any other
// answer is not a verdict on the session and throws.
export async function userFor(token) {
  const key = createHash('sha256').update(String(token)).digest('hex');
  const hit = known.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.user;
  known.delete(key);
  let json;
  try {
    const res = await fetch(SCRIPT_URL, {
      method: 'POST', body: new URLSearchParams({ action: 'checkSession', session: String(token) }), signal: AbortSignal.timeout(20_000),
    });
    json = await res.json();
  } catch { throw unavailable(); }
  if (json?.status === 'error' && json.message === 'unauthorized') return null;
  if (json?.status !== 'ok' || !json.user?.username) throw unavailable();
  if (known.size >= 500) known.clear();
  known.set(key, { user: json.user, at: Date.now() });
  return json.user;
}

export function resetSessionsForTests() { known.clear(); }
