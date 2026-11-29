import { useEffect, useRef, useState } from 'react';
import { fetchMySignature, saveMySignature, setMySignPin, signatureErrorText } from '../data/signature';
import { signatureFromFile, SIGNATURE_ACCEPT } from '../utils/signatureImage';

// Settings → My signature (supervisors and above). Upload the signature, then
// set the 4-digit PIN that puts it on a Travel Card.

const field = { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 };
const input = {
  background: 'var(--input-bg)', border: '1px solid var(--input-border)', borderRadius: 10,
  color: 'var(--text-primary)', fontSize: 14, padding: '10px 12px', width: '100%', boxSizing: 'border-box',
  fontFamily: "'Inter', system-ui, sans-serif", minHeight: 44,
};
const hint = { fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5 };
const digits = v => v.replace(/\D/g, '').slice(0, 4);

export default function SignatureSettings() {
  const [state, setState] = useState(null);        // { signature, hasPin, pinBlocked } from the server
  const [loadNote, setLoadNote] = useState('');
  const [picked, setPicked] = useState('');        // new signature, not saved yet
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);            // { ok, text }
  const fileRef = useRef(null);

  useEffect(() => {
    let alive = true;
    fetchMySignature().then(r => {
      if (!alive) return;
      if (r.ok) setState(r);
      else setLoadNote(signatureErrorText(r.error));
    });
    return () => { alive = false; };
  }, []);

  async function pickFile(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setMsg(null);
    setBusy(true);
    try { setPicked(await signatureFromFile(file)); }
    catch (err) { setMsg({ ok: false, text: err.message }); }
    setBusy(false);
  }

  async function run(send, done) {
    if (!password) { setMsg({ ok: false, text: 'Enter your current password first.' }); return; }
    setBusy(true);
    setMsg(null);
    const r = await send();
    setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: signatureErrorText(r.error) }); return; }
    setState(r);
    setPassword('');
    done();
  }

  const saveSignature = () => run(() => saveMySignature(picked, password), () => {
    setPicked('');
    setMsg({ ok: true, text: state?.hasPin ? 'Signature saved.' : 'Signature saved. Now set your 4-digit PIN.' });
  });
  const removeSignature = () => {
    if (!password) { setMsg({ ok: false, text: 'Enter your current password first.' }); return; }
    if (!window.confirm('Remove your signature and PIN? Cards you have already signed keep their signature.')) return;
    run(() => saveMySignature('', password), () => setMsg({ ok: true, text: 'Signature and PIN removed.' }));
  };
  const savePin = () => {
    if (pin.length !== 4) { setMsg({ ok: false, text: 'The PIN must be exactly 4 digits.' }); return; }
    if (pin !== pin2) { setMsg({ ok: false, text: 'The two PINs do not match.' }); return; }
    run(() => setMySignPin(pin, password), () => { setPin(''); setPin2(''); setMsg({ ok: true, text: 'PIN saved. Use it to sign Travel Cards you approve.' }); });
  };

  const shown = picked || state?.signature || '';

  return (
    <section className="kmc-panel" style={{ padding: 20 }} aria-label="My signature">
      <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 16, color: 'var(--text-heading)', margin: '0 0 6px', fontWeight: 700 }}>My signature</h2>
      <div style={{ ...hint, marginBottom: 14 }}>
        Goes on a Travel Card you approve, only when you enter your PIN. PNG, JPEG or PDF (first page).
      </div>
      {loadNote && <div role="alert" style={{ ...hint, color: 'var(--c-amber)' }}>{loadNote}</div>}
      {!loadNote && !state && <div style={hint}>Loading…</div>}
      {state && (
        <>
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
            <div style={{ width: 240, maxWidth: '100%', height: 100, background: '#fff', borderRadius: 10, border: '1px solid var(--input-border)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
              {shown
                ? <img src={shown} alt="My signature" style={{ maxWidth: '100%', maxHeight: '100%' }} />
                : <span style={{ fontSize: 12, color: '#666' }}>No signature yet</span>}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button type="button" className="kmc-btn" disabled={busy} onClick={() => fileRef.current && fileRef.current.click()}>{state.signature ? 'Choose a new file' : 'Choose file'}</button>
              <input ref={fileRef} type="file" accept={SIGNATURE_ACCEPT} onChange={pickFile} style={{ display: 'none' }} aria-label="Signature file" />
              {picked && <span style={hint}>Not saved yet.</span>}
              <span style={hint}>PIN: {state.pinBlocked ? 'blocked, set a new one' : state.hasPin ? 'set' : 'not set'}</span>
            </div>
          </div>

          <label style={{ ...field, maxWidth: 360, marginBottom: 12 }}><span className="kmc-label">Current password</span>
            <input style={input} type="password" value={password} autoComplete="current-password" aria-label="Current password for signature" onChange={e => setPassword(e.target.value)} />
            <span style={hint}>Needed to change your signature or PIN.</span>
          </label>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
            <button type="button" className="kmc-btn primary" disabled={busy || !picked} onClick={saveSignature}>Save signature</button>
            {state.signature && <button type="button" className="kmc-btn ghost" disabled={busy} onClick={removeSignature}>Remove</button>}
          </div>

          {state.signature && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <label style={{ ...field, width: 150 }}><span className="kmc-label">{state.hasPin ? 'New PIN' : '4-digit PIN'}</span>
                <input style={input} type="password" inputMode="numeric" maxLength={4} value={pin} autoComplete="off" onChange={e => setPin(digits(e.target.value))} />
              </label>
              <label style={{ ...field, width: 150 }}><span className="kmc-label">Repeat PIN</span>
                <input style={input} type="password" inputMode="numeric" maxLength={4} value={pin2} autoComplete="off" onChange={e => setPin2(digits(e.target.value))} />
              </label>
              <button type="button" className="kmc-btn primary" style={{ minHeight: 44 }} disabled={busy || !pin} onClick={savePin}>{state.hasPin ? 'Change PIN' : 'Set PIN'}</button>
            </div>
          )}
        </>
      )}
      {msg && <div role="status" style={{ marginTop: 12, fontSize: 13, fontWeight: 600, color: msg.ok ? 'var(--c-lime)' : 'var(--c-red)' }}>{msg.text}</div>}
    </section>
  );
}
