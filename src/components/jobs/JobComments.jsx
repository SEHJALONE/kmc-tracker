import { useEffect, useState } from 'react';
import { jobLine, reviewState, REVIEW_STATES } from '../../data/jobOrders';
import { JOB_ERRORS, useJobData } from '../../hooks/useJobData';
import JobFiles from './JobFiles';

// Supervisors' comments on a job order, shown to the people doing the work in
// an amber panel that cannot be missed (newest first, with "New" on the ones
// this person has not seen yet), plus the supervisors' own tools: add a
// comment, delete the job order with a reason.

const seenKey = () => `kmc_jo_seen_comments_${String(localStorage.getItem('kmc_username') || 'anon').toLowerCase()}`;
const readSeen = () => { try { return JSON.parse(localStorage.getItem(seenKey()) || '{}') || {}; } catch { return {}; } };
const writeSeen = m => { try { localStorage.setItem(seenKey(), JSON.stringify(m)); } catch { /* blocked */ } };

// Comments on this job order this person has not opened yet.
export const unseenComments = job => Math.max(0, (job.comments || []).length - (readSeen()[job.id] || 0));

const when = iso => (iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

export default function JobComments({ job, limit = 0, markSeen = true }) {
  const list = [...(job?.comments || [])].reverse();
  const [seenBefore] = useState(() => (job ? readSeen()[job.id] || 0 : 0));
  const total = (job?.comments || []).length;
  useEffect(() => {
    if (!job || !markSeen || !total) return;
    const m = readSeen();
    if ((m[job.id] || 0) < total) { m[job.id] = total; writeSeen(m); }
  }, [job, total, markSeen]);
  if (!list.length) return null;
  const shown = limit ? list.slice(0, limit) : list;
  const fresh = total - seenBefore;
  return (
    <div role="note" aria-label="Supervisor comments" style={{
      border: '1px solid var(--warning-color)', borderLeft: '5px solid var(--warning-color)', borderRadius: 12,
      background: 'color-mix(in srgb, var(--warning-color) 12%, transparent)', padding: '10px 14px', marginTop: 10,
    }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
        <span className="kmc-label" style={{ color: 'var(--warning-color)', fontWeight: 700 }}>Supervisor comments</span>
        {fresh > 0 && <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: '.08em', color: '#fff', background: '#dc2626', borderRadius: 999, padding: '2px 8px' }}>{fresh} NEW</span>}
      </div>
      {shown.map((c, i) => (
        <div key={`${c.at}-${i}`} style={{ padding: '4px 0', borderTop: i ? '1px solid var(--border-subtle)' : 'none' }}>
          <div style={{ fontSize: 14, color: 'var(--text-heading)', fontWeight: i < fresh ? 700 : 500, lineHeight: 1.45, whiteSpace: 'pre-wrap' }}>{c.text}</div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{c.byName || c.by} · {when(c.at)}</div>
        </div>
      ))}
      {limit > 0 && list.length > limit && <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>{list.length - limit} earlier comment{list.length - limit === 1 ? '' : 's'} on the job order.</div>}
    </div>
  );
}

// Comments for a running task's job order (loads the job data itself).
export function JobCommentsLive({ jobOrderId }) {
  const jobData = useJobData();
  const job = jobData.jobOrders.find(j => j.id === jobOrderId) || jobData.deletedJobs.find(j => j.id === jobOrderId);
  if (!job) return null;
  return (
    <>
      {job.status === 'deleted' && (
        <div style={{ fontSize: 13, color: '#dc2626', marginTop: 10, fontWeight: 600 }}>
          This job order was deleted by {job.deletedBy}: {job.deleteReason}. Check with your supervisor before carrying on.
        </div>
      )}
      <JobFiles job={job} jobData={jobData} compact />
      <JobComments job={job} />
    </>
  );
}

// Where a job order's review stands, for everyone who sees the job order.
export function ReviewLine({ job, runs }) {
  const state = reviewState(job, runs);
  if (!state) return null;
  const [label, color] = REVIEW_STATES[state];
  const by = job.reviewedByName || job.reviewedBy;
  return (
    <div style={{ fontSize: 12, marginTop: 6, display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
      <span style={{ fontWeight: 700, color }}>{label}</span>
      {state !== 'awaiting' && by && <span style={{ color: 'var(--text-muted)' }}>by {by}{job.reviewedAt ? ` · ${when(job.reviewedAt)}` : ''}</span>}
      {state === 'awaiting' && job.reviewStatus === 'returned' && <span style={{ color: 'var(--text-muted)' }}>again, after being sent back</span>}
      {state === 'returned' && job.reviewNote && <span style={{ color: 'var(--text-secondary)' }}>{job.reviewNote}</span>}
    </div>
  );
}

// Supervisor tools on a job order card: approve or send back once the work is
// done (the supervisor's own work included), comment, delete with a reason.
// An approved job order can still be sent back; Edit (on the page) lets the
// reviewer correct it after the work.
export function JobOrderAdmin({ job, jobData, onDeleted }) {
  const [mode, setMode] = useState('');   // '' | 'comment' | 'delete' | 'approve' | 'return'
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!(jobData.manageLines || []).includes(jobLine(job)) || job.status === 'deleted') return null;
  const review = reviewState(job, jobData.runs);

  async function submit() {
    setBusy(true); setError('');
    try {
      if (mode === 'comment') await jobData.commentJobOrder(job.id, text.trim());
      else if (mode === 'approve') await jobData.reviewJobOrder(job.id, 'approve', text.trim());
      else if (mode === 'return') await jobData.reviewJobOrder(job.id, 'return', text.trim());
      else { await jobData.deleteJobOrder(job.id, text.trim()); onDeleted?.(job.id); }
      setMode(''); setText('');
    } catch (e) { setError(JOB_ERRORS[e.message] || e.message); }
    setBusy(false);
  }
  const LABELS = {
    comment: ['Comment for the people working on this job order', 'e.g. Use drawing revision C for the brackets', 'Post comment'],
    delete: [`Why is ${job.id} being deleted? (required)`, 'e.g. Duplicate of JO-261120-AB12', 'Delete job order'],
    approve: ['Note with the approval (optional)', 'e.g. Checked against the drawing, all parts fit', 'Approve'],
    return: ['What needs changing? (required, the operators see it)', 'e.g. Re-cut part 14, the length is 5 mm short', 'Send back'],
  };
  const open = m => { setMode(mode === m ? '' : m); setText(''); setError(''); };
  const inp = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 10, border: '1px solid var(--input-border)', background: 'var(--input-bg)', color: 'var(--text-primary)', fontSize: 13, fontFamily: 'inherit', minHeight: 64 };
  return (
    <div style={{ marginTop: 8 }}>
      <ReviewLine job={job} runs={jobData.runs} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
        {(review === 'awaiting' || review === 'returned') && (
          <button className="kmc-btn" style={{ fontSize: 12, padding: '5px 12px', borderColor: '#10b981', color: mode === 'approve' ? '#fff' : '#10b981', background: mode === 'approve' ? '#10b981' : undefined }} onClick={() => open('approve')}>Approve</button>
        )}
        {(review === 'awaiting' || review === 'approved') && (
          <button className="kmc-btn" style={{ fontSize: 12, padding: '5px 12px', color: mode === 'return' ? '#fff' : '#dc2626', background: mode === 'return' ? '#dc2626' : undefined }} onClick={() => open('return')}>Send back</button>
        )}
        <button className={`kmc-btn${mode === 'comment' ? ' primary' : ''}`} style={{ fontSize: 12, padding: '5px 12px' }} onClick={() => open('comment')}>Comment</button>
        <button className="kmc-btn ghost" style={{ fontSize: 12, padding: '5px 12px', color: mode === 'delete' ? '#dc2626' : undefined }} onClick={() => open('delete')}>Delete</button>
      </div>
      {mode && (
        <div style={{ marginTop: 8, display: 'grid', gap: 6, maxWidth: 560 }}>
          <label style={{ fontSize: 11, color: 'var(--text-muted)' }} htmlFor={`jo-${mode}-${job.id}`}>{LABELS[mode][0]}</label>
          <textarea id={`jo-${mode}-${job.id}`} style={inp} value={text} onChange={e => setText(e.target.value)} placeholder={LABELS[mode][1]} />
          {mode === 'delete' && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>The job order disappears from the operators' lists. Runs already filed against it keep their times.</div>}
          {mode === 'approve' && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Approving closes the job order. It can still be sent back later. To change its figures first, press Edit.</div>}
          {mode === 'return' && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>The job order opens again for the operators, with your reason shown on it.</div>}
          {error && <div style={{ fontSize: 12, color: 'var(--accent-text)' }}>{error}</div>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="kmc-btn primary" disabled={busy || (mode === 'delete' ? text.trim().length < 3 : mode === 'approve' ? false : !text.trim())} onClick={submit}
              style={mode === 'delete' || mode === 'return' ? { background: '#dc2626', borderColor: '#dc2626' } : mode === 'approve' ? { background: '#10b981', borderColor: '#10b981' } : undefined}>
              {busy ? 'Saving…' : LABELS[mode][2]}
            </button>
            <button className="kmc-btn ghost" onClick={() => open('')}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
