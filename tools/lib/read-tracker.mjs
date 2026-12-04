// Reads the catalog the way the site does: signed in, through the website
// server. Needs KMC_USER and KMC_PASSWORD (or the KMC_ADMIN_USER and
// KMC_ADMIN_PASS the migration scripts already use) in the environment.
import fs from 'node:fs';

const SITE = 'https://kmc-tracker.vercel.app';
const cfg = fs.readFileSync(new URL('../../src/data/catalogConfig.js', import.meta.url), 'utf8');
const SCRIPT_URL = /CATALOG_WRITE_URL\s*=\s*\n?\s*'([^']+)'/.exec(cfg)[1];

export async function readCatalogCsv() {
  const username = process.env.KMC_USER || process.env.KMC_ADMIN_USER;
  const password = process.env.KMC_PASSWORD || process.env.KMC_ADMIN_PASS;
  if (!username || !password) throw new Error('Set KMC_USER and KMC_PASSWORD in the environment first.');
  const login = await (await fetch(SCRIPT_URL, { method: 'POST', redirect: 'follow', body: new URLSearchParams({ action: 'login', username, password }) })).json();
  if (!login.session) throw new Error(`Sign-in failed: ${login.message || 'no session'}`);
  const res = await fetch(`${SITE}/api/sheet?tab=Catalog&fresh=1`, { headers: { 'x-kmc-session': login.session } });
  if (!res.ok) throw new Error(`Could not read the catalog (${res.status}).`);
  return res.text();
}
