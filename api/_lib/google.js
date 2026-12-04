// Read-only access to the tracker sheet with a service account, using only
// Node's own crypto and fetch. The account is shared as Viewer on that sheet.
import { createSign } from 'node:crypto';

const SHEET_ID = '1npt7Tf2yFVZxb93wsFxj3SGLuTLFMVc2GQBTdaMw_es';
const BASE = `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}`;
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const TITLES_TTL = 60_000;

let token = null;    // { value, expiresAt }
let titles = null;   // { list, at }

export const hasCredentials = () => !!String(process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '').trim();

function credentials() {
  const raw = String(process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '').trim();
  const c = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
  if (!c.client_email || !c.private_key) throw new Error('The service account key is incomplete.');
  return { email: c.client_email, key: String(c.private_key).replace(/\\n/g, '\n') };
}

const b64url = v => Buffer.from(v).toString('base64url');

async function accessToken() {
  if (token && token.expiresAt > Date.now() + 60_000) return token.value;
  const { email, key } = credentials();
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ iss: email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 }))}`;
  const sig = createSign('RSA-SHA256').update(unsigned).sign(key);
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64url(sig)}` }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) throw new Error(`Google refused the service account (${json.error || res.status}).`);
  token = { value: json.access_token, expiresAt: Date.now() + (json.expires_in || 3600) * 1000 };
  return token.value;
}

async function sheetsGet(path) {
  const res = await fetch(BASE + path, { headers: { Authorization: `Bearer ${await accessToken()}` }, signal: AbortSignal.timeout(20_000) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Could not read the tracker sheet (${json?.error?.status || res.status}).`);
  return json;
}

// The tab names that exist. Asking for a missing one would fail the whole batch.
async function existing(wanted) {
  const stale = !titles || Date.now() - titles.at > TITLES_TTL || wanted.some(t => !titles.list.includes(t) && Date.now() - titles.at > 5_000);
  if (stale) {
    const json = await sheetsGet('?fields=sheets.properties.title');
    titles = { list: (json.sheets || []).map(s => s.properties.title), at: Date.now() };
  }
  return wanted.filter(t => titles.list.includes(t));
}

// The cells of several tabs, as shown in the sheet. A missing tab yields [].
export async function readTabs(tabs) {
  const out = Object.fromEntries(tabs.map(t => [t, []]));
  const found = await existing(tabs);
  if (!found.length) return out;
  const query = new URLSearchParams({ valueRenderOption: 'FORMATTED_VALUE', majorDimension: 'ROWS' });
  found.forEach(t => query.append('ranges', `'${t.replace(/'/g, "''")}'`));
  const json = await sheetsGet(`/values:batchGet?${query}`);
  found.forEach((t, i) => {
    out[t] = (json.valueRanges?.[i]?.values || []).map(r => r.map(c => (c == null ? '' : String(c))));
  });
  return out;
}

// CSV in the shape the site already parses: every cell quoted, rows as wide as
// the heading.
export function toCsv(rows) {
  const width = rows[0]?.length || 0;
  return rows.map(r => Array.from({ length: Math.max(width, r.length) }, (_, i) => `"${String(r[i] ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
}

export function resetForTests() { token = null; titles = null; }
