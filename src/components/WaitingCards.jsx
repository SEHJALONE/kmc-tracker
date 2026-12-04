// Sends Travel Cards that are waiting on this device (on opening the site, on
// signing in, when the connection returns, and every minute) and says how many
// are left.
import { useCallback, useEffect, useReducer, useState } from 'react';
import { flushOutbox, waitingCards, onOutboxChange } from '../data/cardOutbox';
import { onSignIn, onSignOut, onExpired, sessionUser } from '../data/session';
import { closeStoredTask } from '../hooks/useTravelTasks';
import { notifyApprovers } from '../utils/cardEmail';

// What filing a card does besides saving it, for one that is filed late.
function filedLate(entry) {
  if (entry.taskId) closeStoredTask(entry.username, entry.taskId);
  Promise.resolve(notifyApprovers(entry.card)).catch(e => console.warn('Approval email not sent:', e.message));
}

const RETRY_EVERY = 60_000;

const bar = {
  position: 'fixed', top: 8, left: 12, right: 12, zIndex: 4900, margin: '0 auto', maxWidth: 560,
  display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '8px 14px', borderRadius: 10,
  background: '#78350f', color: '#fff', font: '13px/1.4 Inter, sans-serif', boxShadow: '0 6px 24px rgba(0,0,0,.35)',
};
const button = { font: 'inherit', fontWeight: 600, padding: '5px 12px', borderRadius: 8, border: 0, cursor: 'pointer', background: '#fff', color: '#78350f' };

export default function WaitingCards() {
  const [, redraw] = useReducer(n => n + 1, 0);
  const [busy, setBusy] = useState(false);

  const send = useCallback(async (again = false) => {
    const user = sessionUser();
    if (!user || !waitingCards(user).length) return;
    setBusy(true);
    try { await flushOutbox(user, { again, onSent: filedLate }); }
    finally { setBusy(false); }
  }, []);

  useEffect(() => {
    const online = () => send();
    window.addEventListener('online', online);
    const timer = setInterval(online, RETRY_EVERY);
    const stops = [
      onOutboxChange(redraw),
      onSignIn(() => { redraw(); send(); }),
      onSignOut(redraw),
      onExpired(redraw),
    ];
    send();
    return () => { clearInterval(timer); window.removeEventListener('online', online); stops.forEach(stop => stop()); };
  }, [send]);

  const user = sessionUser();
  const waiting = user ? waitingCards(user) : [];
  if (!waiting.length) return null;
  const reason = waiting.map(e => e.lastError).find(Boolean);
  return (
    <div role="status" style={bar}>
      <span style={{ flex: 1 }}>
        {waiting.length} card{waiting.length === 1 ? '' : 's'} waiting to be sent.{reason ? ` ${reason}` : ''}
      </span>
      <button type="button" style={button} disabled={busy} onClick={() => send(true)}>{busy ? 'Sending' : 'Send now'}</button>
    </div>
  );
}
