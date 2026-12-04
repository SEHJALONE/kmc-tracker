// What a person is told about reading the sheet: that their sign-in has run out
// (nobody is signed out for them, so a half-filled card stays on screen), and,
// for system admins, that the old public read is being used.
import { useEffect, useState } from 'react';
import { onSheetNotice } from '../data/trackerSheet';
import { onSignIn, onExpired, clearSession, sessionRole } from '../data/session';

function signInAfresh() {
  clearSession();
  try { ['kmc_auth', 'kmc_role', 'kmc_ncr_domain', 'kmc_landing'].forEach(k => localStorage.removeItem(k)); } catch { /* storage blocked */ }
  window.location.reload();
}

const bar = {
  position: 'fixed', left: 12, right: 12, bottom: 12, zIndex: 5000, margin: '0 auto', maxWidth: 560,
  display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: 10,
  background: '#1f2937', color: '#fff', font: "13px/1.4 Inter, sans-serif", boxShadow: '0 6px 24px rgba(0,0,0,.35)',
};
const button = { font: 'inherit', fontWeight: 600, padding: '5px 12px', borderRadius: 8, border: 0, cursor: 'pointer', background: '#fff', color: '#111827' };

export default function SheetNotices({ onSignInAgain = signInAfresh }) {
  const [expired, setExpired] = useState(false);
  const [oldWay, setOldWay] = useState(false);

  useEffect(() => {
    const stops = [
      onSheetNotice(kind => {
        if (kind === 'sign-in') setExpired(true);
        else if (sessionRole() === 'systemadmin') setOldWay(true);
      }),
      onExpired(() => setExpired(true)),
      onSignIn(() => { setExpired(false); setOldWay(false); }),
    ];
    return () => stops.forEach(stop => stop());
  }, []);

  if (expired) return (
    <div role="alert" style={bar}>
      <span style={{ flex: 1 }}>Your sign-in has expired.</span>
      <button type="button" style={button} onClick={onSignInAgain}>Sign in again</button>
    </div>
  );
  if (oldWay) return (
    <div role="status" style={bar}>
      <span style={{ flex: 1 }}>Reading the sheet the old way. The website server could not answer.</span>
      <button type="button" style={button} onClick={() => setOldWay(false)}>Hide</button>
    </div>
  );
  return null;
}
