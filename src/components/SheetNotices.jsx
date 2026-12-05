// What a person is told about reading the sheet: that their sign-in has run out
// (nobody is signed out for them, so a half-filled card stays on screen), and,
// for system admins, that the old public read is being used.
import { useEffect, useState } from 'react';
import { onSheetNotice } from '../data/trackerSheet';
import { onSignIn, onExpired, setSession, sessionRole } from '../data/session';
import { CATALOG_WRITE_URL } from '../data/catalogConfig';

const stored = key => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };

const bar = {
  position: 'fixed', left: 12, right: 12, bottom: 12, zIndex: 5000, margin: '0 auto', maxWidth: 560,
  display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: 10,
  background: '#1f2937', color: '#fff', font: "13px/1.4 Inter, sans-serif", boxShadow: '0 6px 24px rgba(0,0,0,.35)',
};
const field = { font: 'inherit', flex: 1, minWidth: 160, padding: '5px 10px', borderRadius: 8, border: 0, color: '#111827', background: '#fff' };
const button = { font: 'inherit', fontWeight: 600, padding: '5px 12px', borderRadius: 8, border: 0, cursor: 'pointer', background: '#fff', color: '#111827' };

// Signs in over the open page: reloading would throw away anything half filled.
function SignInAgain() {
  const known = stored('kmc_username');
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    const username = (known || name).trim().toLowerCase();
    if (!username || !password) return;
    const remember = stored('kmc_auth') === 'true';
    setBusy(true); setError('');
    let json;
    try {
      const body = new URLSearchParams({ action: 'login', username, password, remember: remember ? '1' : '0' });
      json = await (await fetch(CATALOG_WRITE_URL, { method: 'POST', body })).json();
    } catch {
      setError('Could not reach the server. Check your connection and try again.'); setBusy(false); return;
    }
    if (json?.status === 'ok' && json.session) { setSession(json.session, remember); return; }
    setError(json?.message === 'too-many-attempts' ? 'Too many wrong attempts. Please wait 10 minutes, then try again.' : 'Incorrect password.');
    setBusy(false);
  }

  return (
    <div role="group" aria-label="Sign in again" style={bar}>
      <span style={{ flex: 1 }}>Your sign-in has expired.</span>
      {!open && <button type="button" style={button} onClick={() => setOpen(true)}>Sign in again</button>}
      {open && (
        <form onSubmit={submit} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, width: '100%' }}>
          {!known && <input style={field} aria-label="Username" placeholder="Username" autoComplete="username" value={name} onChange={e => setName(e.target.value)} />}
          <input style={field} type="password" aria-label={known ? `Password for ${known}` : 'Password'} placeholder={known ? `Password for ${known}` : 'Password'} autoComplete="current-password" autoFocus value={password} onChange={e => setPassword(e.target.value)} />
          <button type="submit" style={button} disabled={busy}>{busy ? 'Signing in' : 'Sign in'}</button>
          {error && <span role="alert" style={{ width: '100%' }}>{error}</span>}
        </form>
      )}
    </div>
  );
}

// What the system admin has to do, for the reasons the server can name.
const REASONS = {
  'not-set-up': 'The website server has no Google key yet: add GOOGLE_SERVICE_ACCOUNT_JSON in Vercel and redeploy.',
  'check-unavailable': 'The website server cannot check sign-ins: deploy the new Apps Script as a new version of the existing deployment.',
  'sheet-unavailable': 'The website server cannot open the sheet: share it with the service account as Viewer.',
};

export default function SheetNotices() {
  const [expired, setExpired] = useState(false);
  const [oldWay, setOldWay] = useState(null);   // the server's reason, '' if none given

  useEffect(() => {
    const stops = [
      onSheetNotice((kind, why) => {
        if (kind === 'sign-in') setExpired(true);
        else if (sessionRole() === 'systemadmin') setOldWay(why || '');
      }),
      onExpired(() => setExpired(true)),
      onSignIn(() => { setExpired(false); setOldWay(null); }),
    ];
    return () => stops.forEach(stop => stop());
  }, []);

  if (expired) return <SignInAgain />;
  if (oldWay !== null) return (
    <div role="status" style={bar}>
      <span style={{ flex: 1 }}>Reading the sheet the old way. {REASONS[oldWay] || 'The website server could not answer.'}</span>
      <button type="button" style={button} onClick={() => setOldWay(null)}>Hide</button>
    </div>
  );
  return null;
}
