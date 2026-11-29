import { useEffect, useState } from 'react';
import { fetchSubmissions } from '../hooks/useSubmissionsData';
import { myStationActivities, forgetActivity } from '../utils/stationActivities';

// The person's own extra activities for this station, offered as optional
// chips next to the station's list: tap to add, × to stop offering it.
export default function MyActivities({ code, fullName = '', exclude = [], onAdd }) {
  const [submissions, setSubmissions] = useState([]);
  const [, setForgotten] = useState(0);

  useEffect(() => {
    let alive = true;
    if (!fullName) return undefined;
    fetchSubmissions()
      .then(s => { if (alive) setSubmissions(s); })
      .catch(() => { /* offline: what this device remembers is still offered */ });
    return () => { alive = false; };
  }, [fullName]);

  const names = myStationActivities({ submissions, fullName, code, exclude });
  if (!names.length) return null;

  const chip = { display: 'inline-flex', alignItems: 'center', borderRadius: 999, border: '1px dashed var(--border-subtle)', overflow: 'hidden', maxWidth: '100%' };
  const part = { background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', fontSize: 12, fontFamily: 'inherit', padding: '7px 10px', textAlign: 'left' };

  return (
    <div style={{ marginTop: 10 }} data-testid="my-activities">
      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>Your other activities at {code} - optional, tap to add</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {names.map(n => (
          <span key={n} style={chip}>
            <button type="button" style={part} onClick={() => onAdd(n)}>+ {n}</button>
            <button type="button" style={{ ...part, padding: '7px 9px', color: 'var(--text-dim)' }} title="Stop offering this" aria-label={`Stop offering ${n}`}
              onClick={() => { forgetActivity(code, n); setForgotten(x => x + 1); }}>×</button>
          </span>
        ))}
      </div>
    </div>
  );
}
