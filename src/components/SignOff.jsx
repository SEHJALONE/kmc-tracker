import { useEffect, useState } from 'react';
import { fetchCardSignoff, fetchMySignature, signCard, signatureErrorText, canHaveSignature } from '../data/signature';

// The sign-off section at the bottom of a Travel Card: who filled it (name,
// email) and who approved it (name, email, signature). The signature is
// optional and goes on only with the approver's PIN.

const muted = 'var(--text-muted)';
const label = { fontSize: 10, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', color: muted, marginBottom: 4 };
const pinInput = {
  width: 110, fontSize: 16, letterSpacing: '0.3em', textAlign: 'center', padding: '8px 10px', borderRadius: 8,
  border: '1px solid var(--input-border)', background: 'var(--input-bg)', color: 'var(--text-primary)', boxSizing: 'border-box',
};
export const cleanPin = v => v.replace(/\D/g, '').slice(0, 4);

function Person({ title, person, empty, children }) {
  return (
    <div style={{ flex: '1 1 220px', minWidth: 0 }}>
      <div style={label}>{title}</div>
      {person?.name ? (
        <>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-heading)', wordBreak: 'break-word' }}>{person.name}</div>
          <div style={{ fontSize: 12, color: muted, wordBreak: 'break-word' }}>{person.email || 'No email on record'}</div>
        </>
      ) : <div style={{ fontSize: 12, color: muted }}>{empty}</div>}
      {children}
    </div>
  );
}

export function SignOffSection({ filledBy, approvedBy, notApproved = 'Not approved yet', style = null, children = null }) {
  return (
    <div className="kmc-panel" data-testid="sign-off" style={{ padding: '16px 20px', marginBottom: 14, ...style }}>
      <div style={{ ...label, color: 'var(--accent-text)', borderBottom: '1px solid var(--border-subtle)', paddingBottom: 8, marginBottom: 12 }}>Sign-off</div>
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
        <Person title="Filled by" person={filledBy} empty="Not recorded" />
        <Person title="Approved by" person={approvedBy} empty={notApproved}>
          {approvedBy?.name && (approvedBy.signature
            ? <img src={approvedBy.signature} alt={`Signature of ${approvedBy.name}`} style={{ display: 'block', marginTop: 8, maxWidth: '100%', maxHeight: 70, background: '#fff', borderRadius: 6, padding: 4 }} />
            : <div style={{ marginTop: 8, fontSize: 12, color: muted }}>Not signed (signature is optional)</div>)}
        </Person>
      </div>
      {children}
    </div>
  );
}

// The signed-in person's own signature setup, or null while unknown or for
// roles that cannot sign.
export function useMySignature(role) {
  const [state, setState] = useState(null);
  useEffect(() => {
    let alive = true;
    if (!canHaveSignature(role)) return undefined;
    fetchMySignature().then(r => { if (alive) setState(r.ok ? r : { error: r.error }); });
    return () => { alive = false; };
  }, [role]);
  return state;
}

// "Add my signature" before approving: a PIN box. An empty box means approve
// without a signature.
export function PinField({ mine, value, onChange }) {
  if (!mine || mine.error) return null;
  if (!mine.signature || !mine.hasPin) {
    return <div style={{ marginTop: 12, fontSize: 12, color: muted }}>To sign cards, upload your signature and set a PIN in Settings.</div>;
  }
  return (
    <label style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 14, fontSize: 12, color: 'var(--text-secondary)' }}>
      <span>PIN to add your signature (optional)</span>
      <input style={pinInput} type="password" inputMode="numeric" autoComplete="off" maxLength={4} aria-label="Signing PIN" value={value} onChange={e => onChange(cleanPin(e.target.value))} />
    </label>
  );
}

// A filed card's sign-off as the server holds it. `filledBy`/`approvedBy` are
// shown until (or if) the server answers. Change `refreshKey` to read again.
export default function CardSignoff({ recordId, role, username = '', fullName = '', filledBy = null, approvedBy = null, refreshKey = '', style = null }) {
  // Until a card is approved the server names no approver; the caller's preview
  // (the person about to approve) is shown instead.
  const [signoff, setSignoff] = useState(null);
  const [note, setNote] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const mine = useMySignature(role);

  useEffect(() => { setSignoff(null); setNote(''); setPin(''); }, [recordId]);
  useEffect(() => {
    let alive = true;
    if (!recordId) return undefined;
    fetchCardSignoff(recordId).then(r => {
      if (!alive) return;
      if (r.ok) { setSignoff(r.signoff); setNote(''); }
      // A card still on its way to the records is normal right after filing.
      else if (r.error !== 'not-found') setNote(signatureErrorText(r.error));
    });
    return () => { alive = false; };
  }, [recordId, refreshKey]);

  const filled = signoff?.filledBy?.name ? signoff.filledBy : filledBy;
  const approved = signoff?.approvedBy || approvedBy;
  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  // The server decides; this only hides the box from everyone else.
  const iApproved = !!signoff?.approvedBy && (signoff.approvedBy.username
    ? same(signoff.approvedBy.username, username)
    : same(signoff.approvedBy.name, fullName) || same(signoff.approvedBy.name, username));

  async function sign() {
    setBusy(true);
    setNote('');
    const r = await signCard(recordId, pin);
    setBusy(false);
    setPin('');
    if (r.ok) setSignoff(r.signoff);
    else setNote(signatureErrorText(r.error));
  }

  return (
    <SignOffSection filledBy={filled} approvedBy={approved} style={style}>
      {iApproved && !signoff.approvedBy.signature && (
        <>
          <PinField mine={mine} value={pin} onChange={setPin} />
          {mine?.signature && mine?.hasPin && (
            <button type="button" className="kmc-btn primary" style={{ marginTop: 10 }} disabled={busy || pin.length !== 4} onClick={sign}>{busy ? 'Signing…' : 'Add my signature'}</button>
          )}
        </>
      )}
      {note && <div role="status" style={{ marginTop: 10, fontSize: 12, color: 'var(--c-amber)' }}>{note}</div>}
    </SignOffSection>
  );
}
