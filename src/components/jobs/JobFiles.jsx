import { useRef, useState } from 'react';
import { jobLine } from '../../data/jobOrders';
import { JOB_ERRORS } from '../../hooks/useJobData';

// Drawings attached to a job order. Everyone who sees the job order can open
// them (operators at the machine too); supervisors of its line attach and
// remove them.
export const JOB_FILE_ACCEPT = '.pdf,.dxf,.dwg,.png,.jpg,.jpeg,.webp,.svg,.step,.stp';
const kb = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export default function JobFiles({ job, jobData, compact = false }) {
  const pick = useRef(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const files = job?.files || [];
  const canEdit = (jobData.manageLines || []).includes(jobLine(job)) && job.status !== 'deleted';
  if (!files.length && (!canEdit || compact)) return null;

  const run = async (what, fn) => {
    setBusy(what); setError('');
    try { await fn(); } catch (e) { setError(JOB_ERRORS[e.message] || e.message); }
    setBusy('');
  };
  const attach = e => {
    const list = [...(e.target.files || [])];
    e.target.value = '';
    if (list.length) run('attach', async () => { for (const f of list) await jobData.attachJobFile(job.id, f); });
  };

  return (
    <div style={{ marginTop: 8, display: 'grid', gap: 4 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span className="kmc-label">Drawings{files.length ? ` (${files.length})` : ''}</span>
        {files.map(f => (
          <span key={f.id} className="kmc-chip" title={`${f.name}, ${kb(f.size || 0)}, added by ${f.by}`} style={{ gap: 4 }}>
            <button type="button" className="kmc-btn ghost" style={{ fontSize: 12, padding: '3px 8px' }} disabled={!!busy}
              onClick={() => run(f.id, () => jobData.openJobFile(job.id, f))}>{busy === f.id ? 'Opening…' : f.name}</button>
            {canEdit && !compact && (
              <button type="button" aria-label={`Remove ${f.name}`} disabled={!!busy} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
                onClick={() => window.confirm(`Remove ${f.name} from ${job.id}?`) && run('remove', () => jobData.removeJobFile(job.id, f.id))}>×</button>
            )}
          </span>
        ))}
        {canEdit && !compact && (
          <label className="kmc-btn" style={{ fontSize: 12, padding: '4px 10px', cursor: busy ? 'wait' : 'pointer' }}>
            {busy === 'attach' ? 'Attaching…' : '+ Attach drawing'}
            <input ref={pick} type="file" multiple accept={JOB_FILE_ACCEPT} onChange={attach} disabled={!!busy} hidden />
          </label>
        )}
      </div>
      {error && <div style={{ fontSize: 12, color: 'var(--accent-text)' }}>{error}</div>}
    </div>
  );
}

// Drawings picked while a job order is being set up, attached once it is saved.
export function PendingDrawings({ files, onChange }) {
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <label className="kmc-btn" style={{ fontSize: 12, padding: '5px 12px', cursor: 'pointer' }}>
          + Attach drawing
          <input type="file" multiple accept={JOB_FILE_ACCEPT} hidden onChange={e => { const list = [...(e.target.files || [])]; e.target.value = ''; onChange([...files, ...list]); }} />
        </label>
        {files.map((f, i) => (
          <span key={`${f.name}-${i}`} className="kmc-chip" style={{ gap: 4 }}>
            <span>{f.name}</span>
            <button type="button" aria-label={`Remove ${f.name}`} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
              onClick={() => onChange(files.filter((_, k) => k !== i))}>×</button>
          </span>
        ))}
      </div>
      <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>PDF, DXF, DWG, STEP or pictures, up to 15 MB each. Operators can open them from the job order.</span>
    </div>
  );
}
