import { useMemo, useRef, useState } from 'react';
import TravelCard from '../TravelCard';
import { runsWithCards } from '../../data/projectUnits';
import { unitProjects } from './ProjectUnitStart';
import { useSubmissionsData } from '../../hooks/useSubmissionsData';
import {
  JO_LINES, LINE_TINT, MACHINE_SHOP_LINE, PROJECT_TEMPLATE_ROWS, PROJECT_COLUMNS, parseProjectsCsv, downloadCsv, projectRow,
  cutListKey, isOtherJob, jobLine, jobHeading, jobProgress, stateLabel, JOB_STATES, isActivityJob, groupBySpec,
} from '../../data/jobOrders';
import { useJobData, JOB_ERRORS } from '../../hooks/useJobData';
import { firstLoad, reviewState, jobsToReview } from '../../data/jobOrders';
import { normalizeProjectProcesses, withProjectProcess } from '../../data/projectProcess';
import { readLiveCatalog } from '../../hooks/useCatalog';
import { unitCardProjectId } from '../../data/projectUnits';
import ProjectProcessEditor from './ProjectProcessEditor';
import ProjectTracker, { ProjectCard } from './ProjectBoard';
import ProjectDashboard from './ProjectDashboard';
import OtherJobSetup from './OtherJobSetup';
import JobTracker from './JobTracker';
import LegacyJobRuns from './LegacyJobRuns';
import JobComments, { JobOrderAdmin } from './JobComments';
import JobFiles from './JobFiles';
import { CutListsTab, DeletedJobs } from './JobOrdersPage';
import TabBar, { TabStage } from '../ui/TabBar';

// Other Projects: work that is not a bus, on the Machine Shop, Paint Shop and
// Parts Making lines, and projects tracked unit by unit on lines of their own
// (chargers, cabinets).
//   Dashboard    every project's progress, then one project in detail: each
//                unit ID, running clocks, station times against the standard
//   Job orders   set up per project and line: a cut list (Machine Shop) or a
//                list of activities (Paint Shop, Parts Making); comment, close,
//                delete with a reason
//   Tracker      each project moving through its lines and stations (from the
//                runs on its job orders), then every job order and its runs
//   Projects     picture cards; an admin sets up a project's lines, stations
//                and PNG; the register of IDs and names, typed in or from a CSV
//   Cut lists    one per project, for the Machine Shop
//   Legacy       old jobs filled in after the fact

const TABS = [
  { id: 'Dashboard', label: 'Dashboard', short: 'Dash', icon: 'dashboard' },
  { id: 'Job orders', label: 'Job orders', short: 'Orders', icon: 'orders' },
  { id: 'Tracker', label: 'Tracker', icon: 'tracker' },
  { id: 'Projects', label: 'Projects', icon: 'folder' },
  { id: 'Cut lists', label: 'Cut lists', short: 'Cuts', icon: 'cut' },
  { id: 'Legacy', label: 'Legacy', icon: 'history' },
];
const label = { display: 'block', fontSize: 10, fontWeight: 700, letterSpacing: '.12em', textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: 6 };
const inp = { width: '100%', padding: '8px 10px', borderRadius: 10, border: '1px solid var(--input-border)', background: 'var(--input-bg)', color: 'var(--text-primary)', fontSize: 14, boxSizing: 'border-box', fontFamily: 'inherit' };
const th = { fontSize: 9, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--text-muted)', textAlign: 'left', padding: '6px 8px', whiteSpace: 'nowrap' };
const td = { padding: '7px 8px', fontSize: 13, borderTop: '1px solid var(--border-subtle)', verticalAlign: 'top' };

const LineTag = ({ line }) => (
  <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: '#fff', background: LINE_TINT[line] || '#64748b', borderRadius: 999, padding: '3px 9px' }}>{line}</span>
);

function JobsTab({ jobData }) {
  const manage = jobData.manageLines || [];
  const [editing, setEditing] = useState(null);   // 'new' | job
  const [line, setLine] = useState('');
  const [showClosed, setShowClosed] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);
  // Open job orders, and closed ones still waiting for review.
  const list = jobData.jobOrders.filter(j => isOtherJob(j) && (!line || jobLine(j) === line) && (showClosed || j.status === 'open' || reviewState(j, jobData.runs) === 'awaiting'))
    .sort((a, b) => (a.status === b.status ? String(b.createdAt).localeCompare(String(a.createdAt)) : a.status === 'open' ? -1 : 1));

  if (editing) return (
    <OtherJobSetup jobData={jobData} job={editing === 'new' ? null : editing} lines={manage} line={editing === 'new' ? (manage.includes(line) ? line : '') : ''}
      onCancel={() => setEditing(null)} onSaved={() => setEditing(null)} />
  );
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {manage.length > 0 && <button className="kmc-btn primary" onClick={() => setEditing('new')}>+ New job order</button>}
        {['', ...JO_LINES].map(l => (
          <button key={l || 'all'} className={`kmc-btn${line === l ? ' primary' : ' ghost'}`} style={{ fontSize: 12, padding: '5px 12px' }} onClick={() => setLine(l)}>{l || 'All lines'}</button>
        ))}
        <label style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={showClosed} onChange={e => setShowClosed(e.target.checked)} /> Show closed
        </label>
        {manage.length > 0 && (
          <label style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={showDeleted} onChange={e => setShowDeleted(e.target.checked)} /> Show deleted
          </label>
        )}
        <span style={{ flex: 1 }} />
        <button className="kmc-btn ghost" onClick={jobData.refresh}>↻ Refresh</button>
      </div>
      {!list.length && <div className="kmc-panel" style={{ padding: '14px 16px', fontSize: 13, color: 'var(--text-secondary)' }}>{firstLoad(jobData) ? (jobData.error ? 'Could not load the job orders.' : 'Loading…') : line ? `No ${showClosed ? '' : 'open '}job orders for other projects on ${line}.` : `No ${showClosed ? '' : 'open '}job orders for other projects yet.`}</div>}
      {list.map(j => {
        const p = jobProgress(j, jobData.runs);
        const [, color] = JOB_STATES[p.state];
        const mine = manage.includes(jobLine(j));
        const locked = p.runs.length > 0;
        // After the work, its reviewer may still correct it.
        const reviewing = locked && !!reviewState(j, jobData.runs);
        return (
          <div key={j.id} className="kmc-panel" style={{ padding: '12px 16px', opacity: j.status === 'open' ? 1 : 0.65, borderLeft: `4px solid ${LINE_TINT[jobLine(j)]}` }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
              <strong style={{ color: 'var(--accent-text)' }}>{j.id}</strong>
              <LineTag line={jobLine(j)} />
              <span style={{ fontSize: 13 }}>{jobHeading(j)}</span>
              <span className="kmc-label">{j.legacy ? 'legacy' : j.status}</span>
              <span style={{ fontSize: 12, fontWeight: 600, color }}>{stateLabel(j, p.state)}{p.runs.length ? ` · ${p.done}/${p.total} done` : ''}</span>
              <span style={{ flex: 1 }} />
              {mine && (
                <button className="kmc-btn" disabled={locked && !reviewing} onClick={() => setEditing(reviewing ? { ...j, reviewEdit: true } : j)}
                  title={reviewing ? 'Correct the job order as its reviewer (noted on it)' : locked ? 'Work is still running on this job order: it can be corrected once the work is done.' : 'Edit this job order'}>
                  {reviewing ? 'Edit (review)' : locked ? 'Edit (started)' : 'Edit'}
                </button>
              )}
              {mine && (
                <button className="kmc-btn ghost" onClick={() => jobData.setJobStatus(j, j.status === 'open' ? 'closed' : 'open').catch(e => alert(JOB_ERRORS[e.message] || e.message))}>
                  {j.status === 'open' ? 'Close' : 'Reopen'}
                </button>
              )}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
              {isActivityJob(j) ? `${j.activities.length} activities` : `${j.items.filter(it => it.cut).length} parts to cut in ${groupBySpec(j.items.filter(it => it.cut)).length} specifications`}
              {j.dueDate ? ` · due ${j.dueDate}` : ''} · set up by {j.createdByName || j.createdBy} · {new Date(j.createdAt).toLocaleString()}
            </div>
            {j.notes && <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>{j.notes}</div>}
            <JobFiles job={j} jobData={jobData} />
            <JobComments job={j} markSeen={false} />
            <JobOrderAdmin job={j} jobData={jobData} />
          </div>
        );
      })}
      {showDeleted && <DeletedJobs jobs={jobData.deletedJobs.filter(j => isOtherJob(j) && (!line || jobLine(j) === line))} />}
    </div>
  );
}

const blank = { id: '', name: '', kra: '', client: '', description: '', lines: [...JO_LINES] };

// Deletes a project: its set-up (lines, stations, unit list) from the catalog
// and its entry from the register. The server refuses while job orders are
// filed under it; Travel Cards already filed stay on record.
export async function deleteProject(p, { jobData, catalog, saveCatalog, cardCount = 0 }) {
  const id = String(p.id).toUpperCase();
  const inRegister = (jobData.otherProjects || []).some(r => String(r.id).toUpperCase() === id);
  const hasProcess = !!normalizeProjectProcesses(catalog?.projectProcesses)[id];
  if (!window.confirm(`Delete ${id} · ${p.name || ''}?\n\n${hasProcess ? 'Its lines, stations and unit list are removed' : 'It is removed'}${inRegister ? ' and it leaves the register' : ''}.`
    + `${cardCount ? ` The ${cardCount} Travel Card${cardCount === 1 ? '' : 's'} filed for it stay on record.` : ''}\n\nThis cannot be undone.`)) return null;
  if (inRegister) {
    const r = await jobData.saveOtherProjects([{ id, remove: true }]);
    const res = r?.result || {};
    if (!Array.isArray(res.removed)) throw new Error('The server script is out of date and cannot delete projects yet. Redeploy Code-with-email.gs.');
    if ((res.inUse || []).includes(id)) throw new Error(`Job orders are filed under ${id}, so it cannot be deleted. Retire it in the register instead.`);
  }
  if (hasProcess) {
    const live = await readLiveCatalog();
    if (!live) throw new Error('The live catalog could not be read. Try again.');
    const res = await saveCatalog(withProjectProcess(live, id, null, catalog?.projectProcesses));
    if (!res?.ok) throw new Error(`The project set-up was not removed${res?.error ? ` (${res.error})` : ''}.`);
  }
  return `${id} deleted.`;
}

function ProjectCards({ catalog, saveCatalog, canEditCatalog, canEditRegister = false, jobData, processes, children }) {
  const [editing, setEditing] = useState(null);   // { project?, registerEntry? }
  const [delMsg, setDelMsg] = useState('');
  const [deleting, setDeleting] = useState('');
  const { submissions } = useSubmissionsData();
  const register = jobData.otherProjects || [];
  async function remove(p) {
    setDeleting(p.id); setDelMsg('');
    try {
      const done = await deleteProject(p, { jobData, catalog, saveCatalog, cardCount: submissions.filter(c => unitCardProjectId(c.project) === String(p.id).toUpperCase()).length });
      if (done) setDelMsg(done);
    } catch (e) { setDelMsg(`Error: ${JOB_ERRORS[e.message] || e.message}`); }
    setDeleting('');
  }
  const retired = new Set(register.filter(p => p.active === false).map(p => p.id));
  const cards = [
    ...Object.values(processes).filter(p => !retired.has(p.id)),
    ...register.filter(r => r.active !== false && !processes[r.id]).map(r => ({ ...r, lines: (r.lines || []).map(l => ({ line: l, stations: [] })), unset: true })),
  ].sort((a, b) => a.id.localeCompare(b.id));
  if (editing) return (
    <ProjectProcessEditor catalog={catalog} saveCatalog={saveCatalog} jobData={jobData} existing={processes}
      project={editing.project} registerEntry={editing.registerEntry} onDone={() => setEditing(null)} />
  );
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <div className="kmc-label">Projects</div>
        <span style={{ flex: 1 }} />
        {canEditCatalog && <button className="kmc-btn primary" onClick={() => setEditing({})}>+ Set up a project</button>}
      </div>
      {!canEditCatalog && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>An admin sets up each project's lines, stations and picture.</div>}
      {delMsg && <div role="status" style={{ fontSize: 13, color: delMsg.startsWith('Error:') ? 'var(--accent-text)' : 'var(--text-secondary)' }}>{delMsg}</div>}
      {!cards.length && <div className="kmc-panel" style={{ padding: '14px 16px', fontSize: 13, color: 'var(--text-secondary)' }}>No projects yet.</div>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        {cards.map(p => (
          <ProjectCard key={p.id} proc={p} onClick={canEditCatalog ? () => setEditing(p.unset ? { registerEntry: p } : { project: p }) : undefined}
            actions={(
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 12, color: 'var(--text-muted)' }}>
                {p.unset ? <span>Lines and stations not set up yet.</span> : <span>{p.lines.reduce((n, l) => n + l.stations.length, 0)} stations on {p.lines.length} line{p.lines.length === 1 ? '' : 's'}</span>}
                <span style={{ flex: 1 }} />
                {canEditCatalog && <button className="kmc-btn ghost" style={{ fontSize: 12, padding: '3px 9px' }} onClick={() => setEditing(p.unset ? { registerEntry: p } : { project: p })}>{p.unset ? 'Set up' : 'Edit'}</button>}
                {(canEditCatalog || (p.unset && canEditRegister)) && <button className="kmc-btn ghost danger" style={{ fontSize: 12, padding: '3px 9px' }} disabled={!!deleting} onClick={e => { e.stopPropagation(); remove(p); }} aria-label={`Delete ${p.id}`}>{deleting === p.id ? 'Deleting…' : 'Delete'}</button>}
              </div>
            )} />
        ))}
      </div>
      {children}
    </div>
  );
}

function ProjectsTab({ jobData, processes = {}, catalog, leadsProjects = false }) {
  // Line supervisors, and supervisors and managers of Other Projects (the
  // server lets both change the register).
  const canEdit = (jobData.manageLines || []).length > 0 || leadsProjects;
  const [draft, setDraft] = useState(blank);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [showRetired, setShowRetired] = useState(false);
  const file = useRef(null);
  const list = (jobData.otherProjects || []).filter(p => showRetired || p.active !== false);

  async function send(projects, done) {
    setBusy(true); setMsg('');
    try {
      const r = await jobData.saveOtherProjects(projects);
      const { added = [], updated = [], invalid = [] } = r.result || {};
      setMsg(`${added.length} added, ${updated.length} updated${invalid.length ? `. Not saved (the ID may use letters, digits and - _ . / only): ${invalid.join(', ')}` : ''}.`);
      done?.();
    } catch (e) { setMsg(`Error: ${JOB_ERRORS[e.message] || e.message}`); }
    setBusy(false);
  }
  function upload(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      if (file.current) file.current.value = '';
      const { projects, errors } = parseProjectsCsv(String(r.result || ''));
      if (!projects.length) { setMsg(`Error: ${errors.join(' ')}`); return; }
      if (!window.confirm(`Save the ${projects.length} projects in ${f.name}? Projects whose ID is already in the register are updated.${errors.length ? `\n\nSkipped: ${errors.join(' ')}` : ''}`)) return;
      send(projects);
    };
    r.readAsText(f);
  }
  const toggleLine = l => setDraft(d => ({ ...d, lines: d.lines.includes(l) ? d.lines.filter(x => x !== l) : [...d.lines, l] }));

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
        The register: each project not for a bus gets an ID here, under its key result area (KRA). Job orders, cut lists and runs are filed under it.
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="kmc-btn" onClick={() => downloadCsv('other-projects-template.csv', PROJECT_TEMPLATE_ROWS)}>Template</button>
        {list.length > 0 && <button className="kmc-btn" onClick={() => downloadCsv('other-projects.csv', [PROJECT_COLUMNS, ...list.map(projectRow)])}>Download register</button>}
        {canEdit && <label className="kmc-btn" style={{ cursor: 'pointer' }}>Upload CSV<input ref={file} type="file" accept=".csv,text/csv" onChange={upload} style={{ display: 'none' }} /></label>}
        <label style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={showRetired} onChange={e => setShowRetired(e.target.checked)} /> Show retired
        </label>
      </div>
      {msg && <div style={{ fontSize: 13, color: msg.startsWith('Error:') ? 'var(--accent-text)' : 'var(--text-secondary)' }}>{msg}</div>}
      <div className="kmc-panel" style={{ padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720 }}>
          <thead><tr><th style={th}>Project ID</th><th style={th}>Name</th><th style={th}>KRA</th><th style={th}>Client</th><th style={th}>Description</th><th style={th}>Lines</th><th style={th}>Job orders</th>{canEdit && <th style={th} />}</tr></thead>
          <tbody>
            {!list.length && <tr><td style={td} colSpan={8}>{firstLoad(jobData) ? 'Loading…' : 'No projects yet.'}</td></tr>}
            {list.map(p => (
              <tr key={p.id} style={{ opacity: p.active === false ? 0.5 : 1 }}>
                <td style={{ ...td, fontWeight: 700 }}>{p.id}</td>
                <td style={td}>{p.name}</td>
                <td style={td}>{p.kra || '-'}</td>
                <td style={td}>{p.client || '-'}</td>
                <td style={{ ...td, maxWidth: 280 }}>{p.description || '-'}</td>
                <td style={td}><div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>{(p.lines || []).map(l => <LineTag key={l} line={l} />)}</div></td>
                <td style={td}>{jobData.jobOrders.filter(j => j.projectId === p.id).length}</td>
                {canEdit && (
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>
                    <button className="kmc-btn ghost" style={{ fontSize: 12, padding: '3px 9px' }} onClick={() => { setDraft({ ...blank, ...p }); window.scrollTo(0, document.body.scrollHeight); }}>Edit</button>
                    <button className="kmc-btn ghost" style={{ fontSize: 12, padding: '3px 9px' }} disabled={busy} onClick={() => send([{ ...p, active: p.active === false }])}>{p.active === false ? 'Restore' : 'Retire'}</button>
                    {!processes[String(p.id).toUpperCase()] && (
                      <button className="kmc-btn ghost danger" style={{ fontSize: 12, padding: '3px 9px' }} disabled={busy} aria-label={`Delete ${p.id}`}
                        onClick={async () => { setBusy(true); setMsg(''); try { const d = await deleteProject(p, { jobData, catalog }); if (d) setMsg(d); } catch (e) { setMsg(`Error: ${JOB_ERRORS[e.message] || e.message}`); } setBusy(false); }}>Delete</button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit && (
        <div className="kmc-panel" style={{ padding: '14px 16px', display: 'grid', gap: 12 }}>
          <div className="kmc-label">{(jobData.otherProjects || []).some(p => p.id === draft.id.trim().toUpperCase()) ? `Edit ${draft.id}` : 'Add a project'}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
            <div><label style={label} htmlFor="op-id">Project ID</label><input id="op-id" style={inp} value={draft.id} onChange={e => setDraft({ ...draft, id: e.target.value.toUpperCase() })} placeholder="e.g. PRJ-001" /></div>
            <div><label style={label} htmlFor="op-name">Name</label><input id="op-name" style={inp} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Steel water tank" /></div>
            <div><label style={label} htmlFor="op-kra">Key result area (KRA)</label><input id="op-kra" style={inp} list="op-kras" value={draft.kra || ''} onChange={e => setDraft({ ...draft, kra: e.target.value })} placeholder="e.g. 7. Plant Operations" />
              <datalist id="op-kras">{[...new Set((jobData.otherProjects || []).map(x => x.kra).filter(Boolean))].map(k => <option key={k} value={k} />)}</datalist></div>
            <div><label style={label} htmlFor="op-client">Client (optional)</label><input id="op-client" style={inp} value={draft.client} onChange={e => setDraft({ ...draft, client: e.target.value })} /></div>
          </div>
          <div><label style={label} htmlFor="op-desc">Description (optional)</label><input id="op-desc" style={inp} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} /></div>
          <div>
            <div style={label}>Lines that work on it</div>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              {JO_LINES.map(l => (
                <label key={l} style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input type="checkbox" checked={draft.lines.includes(l)} onChange={() => toggleLine(l)} /> {l}
                </label>
              ))}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="kmc-btn primary" disabled={busy || !draft.id.trim() || !draft.name.trim()} onClick={() => send([{ ...draft, id: draft.id.trim(), name: draft.name.trim() }], () => setDraft(blank))}>
              {busy ? 'Saving…' : 'Save project'}
            </button>
            {(draft.id || draft.name) && <button className="kmc-btn ghost" onClick={() => setDraft(blank)}>Clear</button>}
          </div>
        </div>
      )}
    </div>
  );
}

// Past work for the Legacy tab: a project unit (filled in on the project card,
// which goes for approval) or a job-order run.
function LegacyTab({ catalog, jobData, currentUserName, role, theme, onExit }) {
  const { submissions } = useSubmissionsData();
  const hasUnits = unitProjects(catalog).length > 0;
  const [kind, setKind] = useState(hasUnits ? 'unit' : 'job');
  const [n, setN] = useState(0);
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {hasUnits && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className={`kmc-btn${kind === 'unit' ? ' primary' : ''}`} onClick={() => setKind('unit')}>Project unit</button>
          <button className={`kmc-btn${kind === 'job' ? ' primary' : ''}`} onClick={() => setKind('job')}>Job order run</button>
        </div>
      )}
      {kind === 'unit'
        ? <TravelCard key={n} unitMode unitRuns={runsWithCards(jobData.runs, submissions)} catalog={catalog} currentUserName={currentUserName} role={role} theme={theme}
            onCardSubmitted={() => jobData.refresh()} onExit={() => setN(x => x + 1)} />
        : <LegacyJobRuns catalog={catalog} currentUserName={currentUserName} onExit={onExit} />}
    </div>
  );
}

export default function OtherProjectsPage({ catalog, saveCatalog, canEditCatalog = false, currentUserName = '', onBack, canApprove = false, leadsProjects = false, role = 'user', theme = 'dark' }) {
  const jobData = useJobData();
  const processes = useMemo(() => normalizeProjectProcesses(catalog?.projectProcesses), [catalog]);
  const [tab, setTab] = useState(TABS[0].id);
  const manage = jobData.manageLines || [];
  const msProjects = (jobData.otherProjects || []).filter(p => p.active !== false && (!p.lines?.length || p.lines.includes(MACHINE_SHOP_LINE)));
  // Finished job orders waiting for this supervisor's review: a badge on the tab.
  const toReview = jobsToReview(jobData.jobOrders.filter(isOtherJob), jobData.runs, manage).length;
  const tabs = TABS.map(t => (t.id === 'Job orders' && toReview ? { ...t, badge: toReview } : t));
  return (
    <div style={{ maxWidth: 1200, margin: '0 auto', padding: '20px 16px 60px', color: 'var(--text-primary)' }}>
      <button className="kmc-btn" onClick={onBack} style={{ marginBottom: 16 }}>← Home</button>
      <div className="kmc-label" style={{ color: 'var(--accent-text)' }}>Chargers, cabinets and other non-bus work</div>
      <h1 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 24, letterSpacing: '-0.01em', margin: '2px 0 14px', color: 'var(--text-heading)' }}>Other projects</h1>
      {!manage.length && !leadsProjects && !firstLoad(jobData) && (
        <div className="kmc-panel" style={{ padding: '10px 14px', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12 }}>
          View only: setting up projects and job orders needs a supervisor of the Machine Shop, Paint Shop or Parts Making, or an admin. You can still fill in legacy jobs for your own line.
        </div>
      )}
      {manage.length > 0 && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }}>You manage: {manage.join(', ')}.</div>}
      {jobData.error && <div style={{ fontSize: 13, color: 'var(--accent-text)', marginBottom: 12 }}>{jobData.error}</div>}
      <TabBar tabs={tabs} value={tab} onChange={setTab} label="Other project sections" />
      <TabStage tabKey={tab} index={TABS.findIndex(t => t.id === tab)}>
      {tab === 'Dashboard' && <ProjectDashboard processes={processes} register={jobData.otherProjects || []} jobData={jobData} />}
      {tab === 'Job orders' && <JobsTab jobData={jobData} />}
      {tab === 'Tracker' && (
        <div style={{ display: 'grid', gap: 18, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <ProjectTracker processes={processes} register={jobData.otherProjects || []} jobData={jobData} />
          <div className="kmc-label">Job orders</div>
          <JobTracker catalog={catalog} jobData={jobData} filter={isOtherJob} />
        </div>
      )}
      {tab === 'Projects' && (
        <ProjectCards catalog={catalog} saveCatalog={saveCatalog} canEditCatalog={canEditCatalog && !!saveCatalog} canEditRegister={manage.length > 0 || leadsProjects} jobData={jobData} processes={processes}>
          <div style={{ marginTop: 10 }}><ProjectsTab jobData={jobData} processes={processes} catalog={catalog} leadsProjects={leadsProjects} /></div>
        </ProjectCards>
      )}
      {tab === 'Cut lists' && (msProjects.length
        ? <CutListsTab key={msProjects.length} jobData={jobData} choices={msProjects.map(p => ({ key: cutListKey(p.id), label: `${p.id} · ${p.name}` }))} canEdit={manage.includes(MACHINE_SHOP_LINE)} />
        : <div className="kmc-panel" style={{ padding: '14px 16px', fontSize: 13, color: 'var(--text-secondary)' }}>Add a project for the Machine Shop under Projects first.</div>)}
      {tab === 'Legacy' && <LegacyTab catalog={catalog} jobData={jobData} currentUserName={currentUserName} role={role} theme={theme} onExit={() => setTab(TABS[0].id)} />}
      </TabStage>
    </div>
  );
}
