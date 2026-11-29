import { useState, useMemo } from 'react';
import ThemeSwitch from './ui/ThemeSwitch';
import { StatTile } from './ui/Charts';
import { SEED_LINES, SEED_STATIONS } from '../data/stations';
import { useAccessRequests } from '../hooks/useAccessRequests';
import { useDynamicUsers } from '../hooks/useDynamicUsers';

const ROLE_OPTIONS = [
  { value: 'user',       label: 'General User',  desc: 'Assigned to one or more stations - travel card prefilled & locked' },
  { value: 'supervisor', label: 'Supervisor',     desc: 'Reviews travel cards for assigned stations' },
  // Manager removed from selection for now — role + its review logic stay
  // intact in code in case it's needed again later.
  { value: 'director',   label: 'Director',       desc: 'Reviews travel cards across all lines' },
  { value: 'useradmin',  label: 'User Admin',     desc: 'Manages users, no system settings' },
];

const ROLE_COLOR = {
  user: '#10b981', supervisor: '#f59e0b', manager: '#6366f1',
  director: '#0ea5e9', useradmin: '#a855f7',
};

// Build a map: lineId → array of station codes, sorted by order
function buildStationsByLine() {
  const map = {};
  SEED_LINES.forEach(l => { map[l.id] = []; });
  Object.entries(SEED_STATIONS).forEach(([code, st]) => {
    if (map[st.line]) map[st.line].push({ code, ...st });
  });
  Object.values(map).forEach(arr => arr.sort((a, b) => a.order - b.order));
  return map;
}

// Chassis Line 01 and 02 are two physical lines but one continuous flow —
// grouped as a single pick for General User so one person can be assigned
// stations spanning both without it being treated as "crossing lines".
const CHASSIS_GROUP_ID = 'CHASSIS_ALL';
const USER_LINE_OPTIONS = (() => {
  const out = [];
  let inserted = false;
  SEED_LINES.forEach(l => {
    if (l.id === 'CHASSIS1' || l.id === 'CHASSIS2') {
      if (!inserted) { out.push({ id: CHASSIS_GROUP_ID, label: 'Chassis Line (01 & 02)' }); inserted = true; }
      return;
    }
    out.push(l);
  });
  return out;
})();
function userLineStationsFor(stationsByLine, lineId) {
  if (lineId === CHASSIS_GROUP_ID) {
    return [...(stationsByLine.CHASSIS1 || []), ...(stationsByLine.CHASSIS2 || [])];
  }
  return stationsByLine[lineId] || [];
}

export default function AccessRequests({ onBack, onToggleTheme = null, theme = 'dark' }) {
  const isDark = theme === 'dark';
  const bg     = 'transparent';
  const card   = 'var(--bg-card)';
  const text   = 'var(--text-primary)';
  const muted  = 'var(--text-secondary)';
  const dim    = 'var(--text-muted)';
  const border = 'var(--border-subtle)';
  const inpBg  = 'var(--input-bg)';
  const inpBor = 'var(--input-border)';
  const R      = '#dc2626';
  const GR     = '#10b981';
  const AM     = '#f59e0b';
  const fm     = "'Inter', system-ui, sans-serif";

  const stationsByLine = useMemo(buildStationsByLine, []);

  const { requests, loading: requestsLoading, loadError, refreshRequests, updateRequest: persistRequestUpdate, deleteRequest: persistRequestDelete } = useAccessRequests();
  const { createUser } = useDynamicUsers();
  const [selected, setSelected]     = useState(null);
  const [tab, setTab]               = useState('pending');
  const [toast, setToast]           = useState(null);
  const [busy, setBusy]             = useState(false);

  // Grant form state
  const [form, setForm] = useState({
    username: '', role: 'user',
    assignedStation: '',     // user: one station code
    assignedLines: {},       // manager: { [lineId]: true }
    assignedStations: {},    // supervisor: { [code]: true }
    stationLine: '',         // user: line filter for station picker
    supervisorLines: {},     // supervisor: { [lineId]: true } — which lines to show stations for
    canAccessTracker: true,  // whether this account can open the Bus Tracker module
    ceeAccess: false,        // supplementary role, independent of the primary role above
    cadAccess: false,        // supplementary role: CAD Engineer (station drawings)
    typeApprovalAccess: false, // supplementary role: Type Approvals (VIN register)
    otherLinesAccess: false, // supplementary role: may pick another line's job orders
  });

  function setF(k, v) { setForm(f => ({ ...f, [k]: v })); }

  function showToast(msg, ok = true) {
    setToast({ msg, ok });
    setTimeout(() => setToast(null), 3500);
  }

  function openRequest(req) {
    setSelected(req);
    // Pre-fill from whatever the applicant picked at sign-up (preferredStations)
    // so the admin can approve as-is, or still add/remove before granting —
    // it's a starting point, not a lock.
    const preferred = (req.preferredStations || []).filter(code => SEED_STATIONS[code]);
    const preselectedStations = {};
    preferred.forEach(code => { preselectedStations[code] = true; });
    const preselectedLines = {};
    preferred.forEach(code => { preselectedLines[SEED_STATIONS[code].line] = true; });
    const firstLine = preferred.length ? SEED_STATIONS[preferred[0]].line : '';
    const preselectedStationLine = firstLine === 'CHASSIS1' || firstLine === 'CHASSIS2' ? CHASSIS_GROUP_ID : firstLine;

    setForm({
      username: req.username || '', role: 'user',
      assignedStation: '', assignedLines: {}, assignedStations: preselectedStations,
      stationLine: preselectedStationLine, supervisorLines: preselectedLines, canAccessTracker: true,
      ceeAccess: !!req.ceeInterest,
      cadAccess: false,
      typeApprovalAccess: !!req.typeApprovalInterest,
      otherLinesAccess: false,
    });
  }

  function toggleStation(code) {
    setForm(f => ({
      ...f,
      assignedStations: { ...f.assignedStations, [code]: !f.assignedStations[code] },
    }));
  }

  async function handleApprove() {
    if (!form.username.trim()) return alert('Username is required.');
    if (!selected.password) return alert('This request has no password set. Ask the applicant to resubmit.');
    if (form.role === 'supervisor') {
      const picked = Object.keys(form.assignedStations).filter(k => form.assignedStations[k]);
      if (!picked.length) return alert('Assign at least one station to this supervisor.');
    }
    if (form.role === 'manager') {
      const pickedLines = Object.keys(form.assignedLines).filter(k => form.assignedLines[k]);
      if (!pickedLines.length) return alert('Select at least one line for this manager.');
    }
    if (form.role === 'user') {
      const pickedU = Object.keys(form.assignedStations).filter(k => form.assignedStations[k]);
      if (!pickedU.length) return alert('Assign at least one station to this user.');
    }
    setBusy(true);

    const assignedStationCodes = (form.role === 'supervisor' || form.role === 'user')
      ? Object.keys(form.assignedStations).filter(k => form.assignedStations[k])
      : [];

    const newUser = {
      username:         form.username.trim().toLowerCase(),
      password:         selected.password,
      role:             form.role,
      domain:           null,
      landing:          null,
      fullName:         selected.fullName,
      email:            selected.email,
      department:       selected.department,
      productionLine:   selected.productionLine,
      productionLines:  selected.productionLines?.length ? selected.productionLines : (selected.productionLine ? [selected.productionLine] : []),
      position:         selected.position,
      createdAt:        new Date().toISOString(),
      // role-specific access
      assignedStation:  form.role === 'user'       ? (assignedStationCodes[0] || '') : null,
      assignedLine:     null,
      assignedLines:    form.role === 'manager'    ? Object.keys(form.assignedLines).filter(k => form.assignedLines[k]) : [],
      assignedStations: (form.role === 'supervisor' || form.role === 'user') ? assignedStationCodes : [],
      canAccessTracker: form.canAccessTracker,
      // Supplementary roles on top of the primary role above — see the
      // DYNAMIC_USERS_HEADERS "roles" comment in APPS_SCRIPT_CATALOG.md.
      roles: [form.ceeAccess && 'cee', form.cadAccess && 'cadeng', form.typeApprovalAccess && 'typeapproval', form.otherLinesAccess && 'otherlines'].filter(Boolean),
    };

    const result = await createUser(newUser);
    if (!result.ok) {
      setBusy(false);
      return alert(`Could not create the account: ${result.error || 'unknown error'}`);
    }

    const marked = await persistRequestUpdate({
      id: selected.id, status: 'approved',
      assignedUsername: newUser.username, assignedRole: form.role,
      processedAt: new Date().toISOString(),
    });

    // The server emails the applicant itself when the request is marked approved.
    const emailed = marked.ok && marked.emailed, emailNote = marked.emailError || '';

    setSelected(null);
    setBusy(false);
    // If the email didn't go, say why, so the admin shares the details by hand
    // rather than assuming the applicant was told.
    showToast(
      !marked.ok
        ? `Account created for ${selected.fullName}, but the request could not be marked approved (${marked.error}). It may still show as pending: do not approve it twice.`
        : emailed
        ? `Access granted to ${selected.fullName} - confirmation emailed to ${selected.email}`
        : `Access granted to ${selected.fullName} - email not sent${emailNote ? ` (${emailNote})` : ''}, share credentials manually`,
      true
    );
  }

  async function handleDeny() {
    if (!confirm(`Deny access for ${selected.fullName}?`)) return;
    const denied = await persistRequestUpdate({ id: selected.id, status: 'denied', processedAt: new Date().toISOString() });
    setSelected(null);
    showToast(denied.ok ? 'Request denied.' : `Could not deny the request: ${denied.error}`, false);
  }

  async function deleteRequest(id) {
    const r = await persistRequestDelete(id);
    if (!r.ok) showToast(`Could not remove the request: ${r.error}`, false);
  }

  const inp = {
    width: '100%', fontSize: 13, padding: '9px 11px',
    border: `1px solid ${inpBor}`, borderRadius: 10,
    background: inpBg, color: text, outline: 'none',
    boxSizing: 'border-box', fontFamily: fm,
    colorScheme: isDark ? 'dark' : 'light',
  };
  const lbl = { display: 'block', fontSize: 12, color: muted, fontFamily: fm, letterSpacing: '0.04em', textTransform: 'uppercase', marginBottom: 5 };

  const pending   = requests.filter(r => r.status === 'pending');
  const processed = requests.filter(r => r.status !== 'pending');
  const displayed = tab === 'pending' ? pending : processed;

  // For user role: stations in the selected line
  const userLineStations = form.stationLine ? userLineStationsFor(stationsByLine, form.stationLine) : [];

  return (
    <div style={{ minHeight: '100vh', background: bg, fontFamily: fm, color: text, padding: 'clamp(20px,4vw,36px) clamp(14px,4vw,32px)', maxWidth: 1000, margin: '0 auto' }}>

      {/* Banner */}
      <div style={{
        width: '100%', maxWidth: '100%', height: 150, borderRadius: 20, overflow: 'hidden', boxShadow: 'var(--panel-shadow)',
        marginBottom: 28, position: 'relative',
        backgroundImage: `url('${isDark ? '/img 2.png' : '/img 1.png'}')`,
        backgroundSize: 'cover', backgroundPosition: 'center 30%',
      }}>
        <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(90deg, rgba(10,13,20,0.92) 0%, rgba(10,13,20,0.72) 58%, rgba(10,13,20,0.5) 100%)' }} />
        {onToggleTheme && <div style={{ position: 'absolute', top: 12, right: 14, zIndex: 2 }}><ThemeSwitch theme={theme} onToggle={onToggleTheme} /></div>}
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', padding: '0 24px', gap: 14 }}>
          <button onClick={onBack} className="kmc-btn" style={{ background: 'rgba(255,255,255,0.12)', borderColor: 'rgba(255,255,255,0.25)', color: '#fff', backdropFilter: 'blur(6px)' }}>← Back</button>
          <div>
            <div className="kmc-title" style={{ color: '#fff', fontSize: 34, textShadow: '0 2px 10px rgba(0,0,0,0.4)' }}>Access Requests</div>
            <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.78)', letterSpacing: '0.02em', marginTop: 4 }}>Review and grant system access - assign roles, lines, and stations</div>
          </div>
          <div style={{ marginLeft: 'auto', background: pending.length > 0 ? `${AM}33` : 'rgba(255,255,255,0.1)', color: pending.length > 0 ? AM : 'rgba(255,255,255,0.6)', border: `1px solid ${pending.length > 0 ? AM + '55' : 'rgba(255,255,255,0.15)'}`, borderRadius: 20, padding: '4px 14px', fontSize: 13, fontWeight: 700, backdropFilter: 'blur(6px)' }}>
            {pending.length} pending
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12, marginBottom: 22 }}>
        <StatTile label="Waiting for you" value={pending.length} tone="amber" sub="requests to review" />
        <StatTile label="Approved" value={processed.filter(r => r.status === 'approved').length} tone="lime" sub="accounts created" />
        <StatTile label="Denied" value={processed.filter(r => r.status === 'denied').length} tone="red" sub="not granted" />
      </div>

      {/* The list could not be loaded from the server: say so, never pass a saved copy off as live */}
      {loadError && (
        <div role="alert" style={{ maxWidth: '100%', marginBottom: 16, padding: '12px 16px', borderRadius: 10, border: `1px solid ${R}66`, background: 'rgba(220,38,38,0.10)', fontSize: 12.5, lineHeight: 1.55, color: text }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>The latest requests could not be loaded from the server.</div>
          <div style={{ color: muted }}>{loadError.message}</div>
          <div style={{ color: muted, marginTop: 4 }}>
            {requests.length ? 'The list below is a copy saved on this device and may be out of date.' : 'Nothing is saved on this device either, so new requests will not show here yet.'}
          </div>
          <button onClick={refreshRequests} style={{ marginTop: 10, background: 'transparent', border: `1px solid ${border}`, color: text, borderRadius: 10, padding: '6px 12px', fontSize: 13, cursor: 'pointer', fontFamily: fm, letterSpacing: '0.06em', textTransform: 'uppercase' }}>Try again</button>
        </div>
      )}

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 20, maxWidth: '100%', borderBottom: `1px solid ${border}`, paddingBottom: 0 }}>
        {[['pending', `Pending (${pending.length})`], ['processed', `Processed (${processed.length})`]].map(([t, label]) => (
          <button key={t} onClick={() => { setTab(t); setSelected(null); }} style={{
            padding: '8px 18px', background: 'none', border: 'none',
            borderBottom: tab === t ? `2px solid ${R}` : '2px solid transparent',
            color: tab === t ? text : dim, cursor: 'pointer',
            fontSize: 13, fontWeight: tab === t ? 700 : 400,
            fontFamily: fm, letterSpacing: '0.04em', transition: 'all 0.15s', marginBottom: -1,
          }}>{label}</button>
        ))}
      </div>

      {/* Empty state */}
      {!selected && displayed.length === 0 && (
        <div style={{ textAlign: 'center', padding: '60px 20px', color: dim }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: tab === 'pending' ? muted : GR }}>
            {tab === 'pending' ? 'No pending requests' : 'No processed requests yet'}
          </div>
          <div style={{ fontSize: 13, marginTop: 6 }}>
            {tab === 'pending' ? 'Users who sign up will appear here.' : 'Approved and denied requests will appear here.'}
          </div>
        </div>
      )}

      {/* Request list */}
      {!selected && displayed.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: '100%' }}>
          {displayed.map(req => {
            const statusColor = req.status === 'approved' ? GR : req.status === 'denied' ? R : AM;
            const rc = ROLE_COLOR[req.assignedRole] || AM;
            return (
              <div key={req.id} style={{
                border: `1px solid ${border}`, borderRadius: 10, padding: '14px 18px',
                background: card, display: 'flex', alignItems: 'center', gap: 14,
                cursor: req.status === 'pending' ? 'pointer' : 'default',
              }} onClick={() => req.status === 'pending' && openRequest(req)}>
                <div style={{ width: 40, height: 40, borderRadius: '50%', background: `${AM}20`, border: `2px solid ${AM}55`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 15, fontWeight: 700, color: AM, flexShrink: 0 }}>
                  {req.fullName?.[0]?.toUpperCase() || '?'}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 14, fontWeight: 700 }}>{req.fullName}</span>
                    <span style={{ fontSize: 12, background: `${statusColor}15`, color: statusColor, border: `1px solid ${statusColor}40`, borderRadius: 20, padding: '2px 8px', fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                      {req.status}
                    </span>
                    {req.assignedRole && (
                      <span style={{ fontSize: 12, background: `${rc}15`, color: rc, border: `1px solid ${rc}40`, borderRadius: 20, padding: '2px 8px', fontWeight: 700 }}>
                        {ROLE_OPTIONS.find(r => r.value === req.assignedRole)?.label || req.assignedRole}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 13, color: muted, marginTop: 3 }}>{req.position} · {req.department}{req.productionLines?.length ? ` · ${req.productionLines.join(', ')}` : req.productionLine ? ` · ${req.productionLine}` : ''}</div>
                  <div style={{ fontSize: 12, color: dim, fontFamily: "'Courier New', monospace", marginTop: 2 }}>
                    {req.email} · {new Date(req.submittedAt).toLocaleString()}
                    {req.assignedUsername && <span style={{ color: GR }}> · @{req.assignedUsername}</span>}
                  </div>
                </div>
                {req.status === 'pending' ? (
                  <div style={{ fontSize: 13, color: AM, fontFamily: fm, letterSpacing: '0.06em', flexShrink: 0 }}>Review →</div>
                ) : (
                  <button onClick={e => { e.stopPropagation(); deleteRequest(req.id); }} style={{ background: 'none', border: `1px solid ${border}`, borderRadius: 10, color: dim, cursor: 'pointer', fontSize: 13, padding: '4px 10px', fontFamily: fm }}>Remove</button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Review panel */}
      {selected && (
        <div style={{ maxWidth: 640 }}>
          <button onClick={() => setSelected(null)} style={{ background: 'transparent', border: `1px solid ${border}`, color: muted, borderRadius: 10, padding: '6px 12px', fontSize: 13, cursor: 'pointer', fontFamily: fm, letterSpacing: '0.04em', marginBottom: 18 }}>← Back to List</button>

          {/* Applicant card */}
          <div style={{ border: `1px solid ${border}`, borderRadius: 10, padding: '18px 20px', background: card, marginBottom: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: R, textTransform: 'uppercase', letterSpacing: '0.04em', fontFamily: fm, marginBottom: 14, paddingBottom: 8, borderBottom: `1px solid rgba(220,38,38,0.2)` }}>Applicant Details</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16 }}>
              <div style={{ width: 52, height: 52, borderRadius: '50%', background: `${AM}20`, border: `2px solid ${AM}55`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, fontWeight: 800, color: AM, flexShrink: 0 }}>
                {selected.fullName?.[0]?.toUpperCase() || '?'}
              </div>
              <div>
                <div style={{ fontSize: 16, fontWeight: 800 }}>{selected.fullName}</div>
                <div style={{ fontSize: 13, color: muted }}>{selected.position} · {selected.department}{selected.productionLines?.length ? ` / ${selected.productionLines.join(', ')}` : selected.productionLine ? ` / ${selected.productionLine}` : ''}</div>
              </div>
            </div>
            {[
              ['Email',              selected.email],
              ['Requested Username', `@${selected.username}`],
              ['Submitted',         new Date(selected.submittedAt).toLocaleString()],
            ].map(([l, v]) => (
              <div key={l} style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', borderBottom: `1px solid ${border}`, fontSize: 13 }}>
                <span style={{ color: dim, fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.06em', fontFamily: fm }}>{l}</span>
                <span style={{ fontWeight: 600, color: text }}>{v}</span>
              </div>
            ))}
            {selected.reason && (
              <div style={{ marginTop: 12, padding: '10px 12px', background: isDark ? 'rgba(255,255,255,0.03)' : '#f1f5f9', borderRadius: 10, borderLeft: '2px solid rgba(99,102,241,0.4)' }}>
                <div style={{ fontSize: 12, color: dim, textTransform: 'uppercase', letterSpacing: '0.04em', fontFamily: fm, marginBottom: 4 }}>Reason</div>
                <div style={{ fontSize: 13, color: muted, lineHeight: 1.5 }}>{selected.reason}</div>
              </div>
            )}
            {selected.preferredStations?.length > 0 && (
              <div style={{ marginTop: 12, padding: '10px 12px', background: isDark ? 'rgba(16,185,129,0.06)' : 'rgba(16,185,129,0.05)', borderRadius: 10, borderLeft: `2px solid ${GR}` }}>
                <div style={{ fontSize: 12, color: dim, textTransform: 'uppercase', letterSpacing: '0.04em', fontFamily: fm, marginBottom: 4 }}>Applicant requested (preselected below - adjust as needed)</div>
                <div style={{ fontSize: 13, color: muted, lineHeight: 1.5 }}>
                  {selected.preferredStations.filter(c => SEED_STATIONS[c]).map(c => `${c}: ${SEED_STATIONS[c].name}`).join(', ')}
                </div>
              </div>
            )}
            {selected.ceeInterest && (
              <div style={{ marginTop: 12, padding: '10px 12px', background: isDark ? 'rgba(220,38,38,0.06)' : 'rgba(220,38,38,0.05)', borderRadius: 10, borderLeft: `2px solid ${R}` }}>
                <div style={{ fontSize: 13, color: muted }}>Applicant also requested <strong style={{ color: text }}>Cost Estimations Engineer (CEE)</strong> access (preselected below).</div>
              </div>
            )}
            {selected.typeApprovalInterest && (
              <div style={{ marginTop: 12, padding: '10px 12px', background: isDark ? 'rgba(220,38,38,0.06)' : 'rgba(220,38,38,0.05)', borderRadius: 10, borderLeft: `2px solid ${R}` }}>
                <div style={{ fontSize: 13, color: muted }}>Applicant also requested <strong style={{ color: text }}>Type Approvals</strong> access (preselected below).</div>
              </div>
            )}
          </div>

          {/* Grant access form */}
          <div style={{ border: `1px solid ${border}`, borderRadius: 10, padding: '18px 20px', background: card, marginBottom: 10 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: GR, textTransform: 'uppercase', letterSpacing: '0.04em', fontFamily: fm, marginBottom: 14, paddingBottom: 8, borderBottom: `1px solid rgba(16,185,129,0.2)` }}>Grant Access</div>

            {/* Username */}
            <div style={{ marginBottom: 14 }}>
              <label style={lbl}>Assign Username</label>
              <input style={inp} value={form.username} onChange={e => setF('username', e.target.value.replace(/\s/g, '').toLowerCase())} placeholder="username" />
              <div style={{ fontSize: 12, color: dim, marginTop: 4, fontFamily: fm }}>Password was set by the applicant during sign-up.</div>
            </div>

            {/* Role selector — cards */}
            <div style={{ marginBottom: 16 }}>
              <label style={lbl}>Assign Role</label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {ROLE_OPTIONS.map(r => {
                  const rc = ROLE_COLOR[r.value];
                  const sel = form.role === r.value;
                  return (
                    <button key={r.value} onClick={() => setForm(f => ({ ...f, role: r.value, assignedStation: '', assignedLines: {}, assignedStations: {}, stationLine: '', supervisorLines: {} }))} style={{
                      display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left',
                      padding: '10px 14px', borderRadius: 10, cursor: 'pointer',
                      background: sel ? `${rc}12` : (isDark ? 'rgba(255,255,255,0.02)' : '#f8fafc'),
                      border: `1px solid ${sel ? rc + '50' : border}`,
                      transition: 'all 0.15s',
                    }}>
                      <div style={{ width: 8, height: 8, borderRadius: '50%', background: sel ? rc : dim, flexShrink: 0 }} />
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 700, color: sel ? rc : text, fontFamily: fm }}>{r.label}</div>
                        <div style={{ fontSize: 12, color: dim, fontFamily: fm, marginTop: 1 }}>{r.desc}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* ── Role-specific assignment ── */}

            {/* DIRECTOR: no assignment needed */}
            {form.role === 'director' && (
              <div style={{ padding: '10px 14px', background: isDark ? 'rgba(14,165,233,0.07)' : '#f0f9ff', border: '1px solid rgba(14,165,233,0.25)', borderRadius: 10, fontSize: 13, color: '#0ea5e9', marginBottom: 14 }}>
                Director has read access to travel cards across all lines.
              </div>
            )}

            {/* MANAGER: pick one or more lines */}
            {form.role === 'manager' && (
              <div style={{ marginBottom: 14 }}>
                <label style={lbl}>Lines to Manage <span style={{ color: '#6366f1' }}>(select one or more)</span></label>
                <div style={{ border: `1px solid ${inpBor}`, borderRadius: 10, background: inpBg }}>
                  {SEED_LINES.map(l => (
                    <label key={l.id} style={{
                      display: 'flex', alignItems: 'center', gap: 10,
                      padding: '8px 14px', cursor: 'pointer',
                      borderBottom: `1px solid ${border}`,
                      background: form.assignedLines[l.id] ? (isDark ? 'rgba(99,102,241,0.10)' : 'rgba(99,102,241,0.05)') : 'transparent',
                    }}>
                      <input type="checkbox" checked={!!form.assignedLines[l.id]}
                        onChange={() => setForm(f => ({ ...f, assignedLines: { ...f.assignedLines, [l.id]: !f.assignedLines[l.id] } }))}
                        style={{ accentColor: '#6366f1', width: 13, height: 13 }} />
                      <span style={{ fontSize: 13, color: form.assignedLines[l.id] ? text : muted }}>{l.label}</span>
                    </label>
                  ))}
                </div>
                <div style={{ fontSize: 12, color: dim, marginTop: 5 }}>
                  {Object.values(form.assignedLines).filter(Boolean).length} line(s) selected
                </div>
              </div>
            )}

            {/* SUPERVISOR: pick one or more lines, then stations within each */}
            {form.role === 'supervisor' && (
              <div style={{ marginBottom: 14 }}>
                <label style={lbl}>Lines to Supervise <span style={{ color: AM }}>(select one or more)</span></label>
                <div style={{ border: `1px solid ${inpBor}`, borderRadius: 10, background: inpBg, marginBottom: 10 }}>
                  {SEED_LINES.map(l => (
                    <label key={l.id} style={{
                      display: 'flex', alignItems: 'center', gap: 10,
                      padding: '8px 14px', cursor: 'pointer',
                      borderBottom: `1px solid ${border}`,
                      background: form.supervisorLines[l.id] ? (isDark ? 'rgba(245,158,11,0.10)' : 'rgba(245,158,11,0.05)') : 'transparent',
                    }}>
                      <input type="checkbox" checked={!!form.supervisorLines[l.id]}
                        onChange={() => setForm(f => {
                          const nowChecked = !f.supervisorLines[l.id];
                          const nextStations = { ...f.assignedStations };
                          if (!nowChecked) {
                            // Line deselected — drop any stations picked from it.
                            (stationsByLine[l.id] || []).forEach(s => { delete nextStations[s.code]; });
                          }
                          return { ...f, supervisorLines: { ...f.supervisorLines, [l.id]: nowChecked }, assignedStations: nextStations };
                        })}
                        style={{ accentColor: AM, width: 13, height: 13 }} />
                      <span style={{ fontSize: 13, color: form.supervisorLines[l.id] ? text : muted }}>{l.label}</span>
                    </label>
                  ))}
                </div>

                <label style={lbl}>Assigned Stations <span style={{ color: AM }}>(select one or more)</span></label>
                {!Object.values(form.supervisorLines).some(Boolean) && (
                  <div style={{ fontSize: 13, color: dim, fontFamily: fm, padding: '6px 2px' }}>Select at least one line above to see its stations.</div>
                )}

                <div style={{ border: `1px solid ${inpBor}`, borderRadius: 10, maxHeight: 240, overflowY: 'auto', background: inpBg }}>
                  {SEED_LINES.filter(l => form.supervisorLines[l.id]).map(line => {
                    const stns = stationsByLine[line.id] || [];
                    if (!stns.length) return null;
                    const anyChecked = stns.some(s => form.assignedStations[s.code]);
                    const allChecked = stns.every(s => form.assignedStations[s.code]);
                    return (
                      <div key={line.id}>
                        {/* Line header — quick-toggle the whole line at once */}
                        <div style={{
                          padding: '7px 12px', fontSize: 12, fontWeight: 700,
                          color: anyChecked ? AM : dim,
                          textTransform: 'uppercase', letterSpacing: '0.04em',
                          borderBottom: `1px solid ${border}`,
                          background: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)',
                          fontFamily: fm,
                          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                        }}>
                          <span>{line.label} ({stns.length})</span>
                          <button
                            type="button"
                            onClick={() => setForm(f => {
                              const next = { ...f.assignedStations };
                              stns.forEach(s => { next[s.code] = !allChecked; });
                              return { ...f, assignedStations: next };
                            })}
                            style={{
                              background: 'none', border: `1px solid ${AM}55`, color: AM, borderRadius: 10,
                              padding: '2px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer',
                              textTransform: 'none', letterSpacing: 0, fontFamily: fm,
                            }}
                          >
                            {allChecked ? 'Clear whole line' : 'Select whole line'}
                          </button>
                        </div>
                        {stns.map(s => (
                          <label key={s.code} style={{
                            display: 'flex', alignItems: 'center', gap: 10,
                            padding: '7px 14px', cursor: 'pointer',
                            borderBottom: `1px solid ${border}`,
                            background: form.assignedStations[s.code]
                              ? (isDark ? 'rgba(245,158,11,0.07)' : 'rgba(245,158,11,0.05)')
                              : 'transparent',
                          }}>
                            <input
                              type="checkbox"
                              checked={!!form.assignedStations[s.code]}
                              onChange={() => toggleStation(s.code)}
                              style={{ accentColor: AM, width: 13, height: 13 }}
                            />
                            <span style={{ fontSize: 13, fontFamily: "'Courier New', monospace", color: AM, flexShrink: 0, minWidth: 52 }}>{s.code}</span>
                            <span style={{ fontSize: 13, color: form.assignedStations[s.code] ? text : muted }}>{s.name}</span>
                          </label>
                        ))}
                      </div>
                    );
                  })}
                </div>
                <div style={{ fontSize: 12, color: dim, marginTop: 6, fontFamily: fm }}>
                  {Object.values(form.assignedStations).filter(Boolean).length} station(s) selected
                </div>
              </div>
            )}

            {/* USER: pick line → then one or more stations (locked to that line on login) */}
            {form.role === 'user' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 14 }}>
                <div>
                  <label style={lbl}>Line</label>
                  <select style={inp} value={form.stationLine} onChange={e => setForm(f => ({ ...f, stationLine: e.target.value, assignedStations: {} }))}>
                    <option value="">Select line…</option>
                    {USER_LINE_OPTIONS.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
                  </select>
                </div>
                {form.stationLine && (
                  <div>
                    <label style={lbl}>Assigned Station(s) <span style={{ color: GR }}>(select one or more - prefilled & locked on login)</span></label>
                    <div style={{ border: `1px solid ${inpBor}`, borderRadius: 10, maxHeight: 240, overflowY: 'auto', background: inpBg }}>
                      {userLineStations.map(s => (
                        <label key={s.code} style={{
                          display: 'flex', alignItems: 'center', gap: 10,
                          padding: '7px 14px', cursor: 'pointer',
                          borderBottom: `1px solid ${border}`,
                          background: form.assignedStations[s.code]
                            ? (isDark ? 'rgba(16,185,129,0.07)' : 'rgba(16,185,129,0.05)')
                            : 'transparent',
                        }}>
                          <input
                            type="checkbox"
                            checked={!!form.assignedStations[s.code]}
                            onChange={() => toggleStation(s.code)}
                            style={{ accentColor: GR, width: 13, height: 13 }}
                          />
                          <span style={{ fontSize: 13, fontFamily: "'Courier New', monospace", color: GR, flexShrink: 0, minWidth: 52 }}>{s.code}</span>
                          <span style={{ fontSize: 13, color: form.assignedStations[s.code] ? text : muted }}>{s.name}</span>
                        </label>
                      ))}
                    </div>
                    <div style={{ fontSize: 12, color: dim, marginTop: 6, fontFamily: fm }}>
                      {Object.values(form.assignedStations).filter(Boolean).length} station(s) selected
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Bus Tracker module access — independent of role/station assignment */}
            <div style={{ marginBottom: 14 }}>
              <label style={lbl}>System Access</label>
              <label style={{
                display: 'flex', alignItems: 'center', gap: 10,
                padding: '9px 12px', borderRadius: 10, cursor: 'pointer',
                border: `1px solid ${inpBor}`, background: inpBg,
              }}>
                <input
                  type="checkbox"
                  checked={form.canAccessTracker}
                  onChange={() => setForm(f => ({ ...f, canAccessTracker: !f.canAccessTracker }))}
                  style={{ accentColor: GR, width: 14, height: 14 }}
                />
                <span style={{ fontSize: 13, color: text }}>Bus Tracker access</span>
                <span style={{ fontSize: 12, color: dim, marginLeft: 'auto' }}>
                  {form.canAccessTracker ? 'Can open the Bus Tracker module' : 'Bus Tracker hidden - Travel Card only'}
                </span>
              </label>
              <label style={{
                display: 'flex', alignItems: 'center', gap: 10,
                padding: '9px 12px', borderRadius: 10, cursor: 'pointer',
                border: `1px solid ${inpBor}`, background: inpBg, marginTop: 8,
              }}>
                <input
                  type="checkbox"
                  checked={form.ceeAccess}
                  onChange={() => setForm(f => ({ ...f, ceeAccess: !f.ceeAccess }))}
                  style={{ accentColor: R, width: 14, height: 14 }}
                />
                <span style={{ fontSize: 13, color: text }}>Cost Estimations Engineer (CEE) access</span>
                <span style={{ fontSize: 12, color: dim, marginLeft: 'auto' }}>
                  Supplementary - added on top of the role above
                </span>
              </label>
              <label style={{
                display: 'flex', alignItems: 'center', gap: 10,
                padding: '9px 12px', borderRadius: 10, cursor: 'pointer',
                border: `1px solid ${inpBor}`, background: inpBg, marginTop: 8,
              }}>
                <input
                  type="checkbox"
                  checked={form.cadAccess}
                  onChange={() => setForm(f => ({ ...f, cadAccess: !f.cadAccess }))}
                  style={{ accentColor: R, width: 14, height: 14 }}
                />
                <span style={{ fontSize: 13, color: text }}>CAD Engineer (station drawings) access</span>
                <span style={{ fontSize: 12, color: dim, marginLeft: 'auto' }}>
                  Can upload, download and calibrate drawings
                </span>
              </label>
              <label style={{
                display: 'flex', alignItems: 'center', gap: 10,
                padding: '9px 12px', borderRadius: 10, cursor: 'pointer',
                border: `1px solid ${inpBor}`, background: inpBg, marginTop: 8,
              }}>
                <input
                  type="checkbox"
                  checked={form.typeApprovalAccess}
                  onChange={() => setForm(f => ({ ...f, typeApprovalAccess: !f.typeApprovalAccess }))}
                  style={{ accentColor: R, width: 14, height: 14 }}
                />
                <span style={{ fontSize: 13, color: text }}>Type Approvals (VIN register) access</span>
                <span style={{ fontSize: 12, color: dim, marginLeft: 'auto' }}>
                  Supplementary - added on top of the role above
                </span>
              </label>
              <label style={{
                display: 'flex', alignItems: 'center', gap: 10,
                padding: '9px 12px', borderRadius: 10, cursor: 'pointer',
                border: `1px solid ${inpBor}`, background: inpBg, marginTop: 8,
              }}>
                <input
                  type="checkbox"
                  checked={form.otherLinesAccess}
                  onChange={() => setForm(f => ({ ...f, otherLinesAccess: !f.otherLinesAccess }))}
                  style={{ accentColor: R, width: 14, height: 14 }}
                />
                <span style={{ fontSize: 13, color: text }}>Work on other lines (job orders)</span>
                <span style={{ fontSize: 12, color: dim, marginLeft: 'auto' }}>
                  Can pick another line's job orders, besides their own
                </span>
              </label>
            </div>

            {/* Deny / Approve */}
            <div style={{ display: 'flex', gap: 10 }}>
              <button onClick={handleDeny} style={{ flex: 1, padding: '10px 0', background: 'rgba(220,38,38,0.07)', border: '1px solid rgba(220,38,38,0.3)', borderRadius: 10, color: '#f87171', cursor: 'pointer', fontSize: 13, fontWeight: 700, fontFamily: fm, letterSpacing: '0', }}>
                Deny
              </button>
              <button onClick={handleApprove} disabled={busy} style={{ flex: 2, padding: '10px 0', background: GR, border: `1px solid ${GR}`, borderRadius: 10, color: '#fff', cursor: busy ? 'not-allowed' : 'pointer', fontSize: 13, fontWeight: 700, fontFamily: fm, letterSpacing: '0', opacity: busy ? 0.7 : 1 }}>
                {busy ? 'Granting…' : 'Grant Access'}
              </button>
            </div>
          </div>

          <div style={{ fontSize: 12, color: dim, lineHeight: 1.6, textAlign: 'center' }}>
            Credentials are created immediately. Share username and password with the user directly.
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div style={{ position: 'fixed', bottom: 24, right: 24, zIndex: 9999, background: toast.ok ? 'rgba(16,185,129,0.12)' : 'rgba(220,38,38,0.12)', border: `1px solid ${toast.ok ? 'rgba(16,185,129,0.35)' : 'rgba(220,38,38,0.35)'}`, borderLeft: `3px solid ${toast.ok ? GR : R}`, borderRadius: '0 6px 6px 0', padding: '10px 18px', fontSize: 13, fontFamily: fm, color: toast.ok ? GR : R }}>
          {toast.msg}
        </div>
      )}
    </div>
  );
}
