import { lazy, Suspense, useState } from 'react';
import { createPortal } from 'react-dom';
import { jobLine } from '../../data/jobOrders';
import { JOB_ERRORS } from '../../hooks/useJobData';
import { fileKind } from '../../drawings/fileKinds';

// Drawings attached to a job order. Everyone who sees the job order can view
// them in the drawing viewer (also on the running task, as station drawings
// are) and download them unless the uploader switched that off; supervisors of
// its line attach, remove and allow downloads.
export const JOB_FILE_ACCEPT = '.pdf,.dxf,.dwg,.png,.jpg,.jpeg,.webp,.svg,.step,.stp';
const kb = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const DrawingWorkspace = lazy(() => import('../../drawings/DrawingWorkspace'));

const stored = key => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
const xBtn = { background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 15 };
const small = { fontSize: 12, padding: '4px 10px' };
const allow = { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-muted)', cursor: 'pointer' };

// The viewer reads files through a "library"; this one reads the job order's files.
// A DWG is turned into a DXF first, as the station library does on upload.
export function jobFileLibrary(jobData, job) {
  return {
    onServer: true,
    list: async () => job.files || [],
    update: async () => null,
    file: async record => {
      const blob = await jobData.jobFileBlob(job.id, record.source || record);
      if (fileKind(record.source?.name || record.name) !== 'dwg') return blob;
      const { openDwg } = await import('../../drawings/savedDrawings');
      return (await openDwg(new File([blob], record.source.name))).file;
    },
  };
}
const viewable = f => !!fileKind(f.name);
const asRecord = f => {
  const dwg = fileKind(f.name) === 'dwg';
  return { id: f.id, name: dwg ? f.name.replace(/\.dwg$/i, '.dxf') : f.name, source: dwg ? f : null, notes: '', measurements: [], calibration: {}, download: f.download !== false };
};

export default function JobFiles({ job, jobData, compact = false }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [viewing, setViewing] = useState(null);
  const [letDownload, setLetDownload] = useState(true);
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
    if (list.length) run('attach', async () => { for (const f of list) await jobData.attachJobFile(job.id, f, letDownload); });
  };
  const shown = files.filter(viewable);

  return (
    <div style={{ marginTop: 8, display: 'grid', gap: 6 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span className="kmc-label">Drawings{files.length ? ` (${files.length})` : ''}</span>
        {shown.length > 0 && (
          <button type="button" className="kmc-btn ok" style={small} onClick={() => setViewing(shown.slice(0, 8).map(asRecord))}>
            View drawings ({shown.length})
          </button>
        )}
        {canEdit && !compact && (
          <>
            <label className="kmc-btn" style={{ ...small, cursor: busy ? 'wait' : 'pointer' }}>
              {busy === 'attach' ? 'Attaching…' : '+ Attach drawing'}
              <input type="file" multiple accept={JOB_FILE_ACCEPT} onChange={attach} disabled={!!busy} hidden />
            </label>
            <label style={allow}>
              <input type="checkbox" checked={letDownload} onChange={e => setLetDownload(e.target.checked)} />
              Operators may download
            </label>
          </>
        )}
      </div>
      {files.map(f => {
        const mayDownload = canEdit || f.download !== false;
        return (
          <div key={f.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
            {viewable(f)
              ? <button type="button" className="kmc-btn ghost" style={small} onClick={() => setViewing([asRecord(f)])}>{f.name}</button>
              : <span style={{ padding: '4px 0' }}>{f.name}</span>}
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{kb(f.size || 0)}{f.by ? `, by ${f.by}` : ''}</span>
            {mayDownload && (
              <button type="button" className="kmc-btn" style={small} disabled={!!busy}
                onClick={() => run(f.id, () => jobData.openJobFile(job.id, f))}>{busy === f.id ? 'Downloading…' : 'Download'}</button>
            )}
            {canEdit && !compact && (
              <>
                <label style={allow}>
                  <input type="checkbox" checked={f.download !== false} disabled={!!busy}
                    onChange={e => run('access', () => jobData.setJobFileAccess(job.id, f.id, e.target.checked))} />
                  Operators may download
                </label>
                <button type="button" aria-label={`Remove ${f.name}`} disabled={!!busy} style={xBtn}
                  onClick={() => window.confirm(`Remove ${f.name} from ${job.id}?`) && run('remove', () => jobData.removeJobFile(job.id, f.id))}>×</button>
              </>
            )}
          </div>
        );
      })}
      {error && <div style={{ fontSize: 12, color: 'var(--accent-text)' }}>{error}</div>}
      {/* On the page itself: a task card's blur would otherwise trap a full-screen view. */}
      {viewing && createPortal(
        <Suspense fallback={null}>
          <DrawingWorkspace records={viewing} library={jobFileLibrary(jobData, job)} canManage={false}
            userName={stored('kmc_username')} onBack={() => setViewing(null)} />
        </Suspense>,
        document.body,
      )}
    </div>
  );
}

// Drawings picked while a job order is being set up, attached once it is saved.
// files: [{ file, download }]
export function PendingDrawings({ files, onChange }) {
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <label className="kmc-btn" style={{ fontSize: 12, padding: '5px 12px', cursor: 'pointer', justifySelf: 'start' }}>
        + Attach drawing
        <input type="file" multiple accept={JOB_FILE_ACCEPT} hidden
          onChange={e => { const list = [...(e.target.files || [])].map(file => ({ file, download: true })); e.target.value = ''; onChange([...files, ...list]); }} />
      </label>
      {files.map((f, i) => (
        <div key={`${f.file.name}-${i}`} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
          <span>{f.file.name}</span>
          <label style={allow}>
            <input type="checkbox" checked={f.download} onChange={e => onChange(files.map((x, k) => (k === i ? { ...x, download: e.target.checked } : x)))} />
            Operators may download
          </label>
          <button type="button" aria-label={`Remove ${f.file.name}`} style={xBtn} onClick={() => onChange(files.filter((_, k) => k !== i))}>×</button>
        </div>
      ))}
      <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>PDF, DXF, DWG, STEP or pictures, up to 15 MB each. Operators view them from the job order and on the running task; untick to stop them downloading.</span>
    </div>
  );
}
