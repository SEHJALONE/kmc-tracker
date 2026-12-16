import { useEffect, useMemo, useState } from 'react';
import PageShell from './ui/PageShell';
import './staff.css';
import { fetchSubmissions } from '../hooks/useSubmissionsData';
import { useStaff, nameKey, spellingsOf, canonicalName } from '../data/staff';
import { STATIONS, LINES } from '../data/stations';

// Roles that may look at anyone's figures, not only their own.
export const SEES_EVERYONE = ['supervisor', 'manager', 'director', 'systemadmin', 'useradmin', 'prodmgmt'];

const PERIODS = [
  { id: '30', label: 'Last 30 days', days: 30 },
  { id: '90', label: 'Last 90 days', days: 90 },
  { id: 'all', label: 'All time', days: null },
];
const lineLabel = c => {
  const st = STATIONS[String(c.stationCode || '').toUpperCase()];
  return String(c.line || '').replace(/\s+—\s+(EVS|KDC|KEC)$/, '') || LINES.find(l => l.id === st?.line)?.label || 'Other';
};
const stationName = c => STATIONS[String(c.stationCode || '').toUpperCase()]?.name || String(c.station || '').split(':').slice(1).join(':').trim() || c.stationCode;
const STATUS = { approved: 'Approved', rejected: 'Rejected', pending: 'Further review', pending_review: 'Pending review' };
const mins = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
export const fmtMins = m => (m >= 60 ? `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, '0')}m` : `${Math.round(m)} min`);

// Figures for one person from the cards their name is on (any spelling).
export function performanceOf(cards, spellings, { since = null } = {}) {
  const keys = new Set(spellings);
  const mine = cards
    .filter(c => (c.operators || []).some(n => keys.has(nameKey(n))))
    .filter(c => !since || new Date(c.timestamp).getTime() >= since)
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  const timed = mine.filter(c => mins(c.designedTime) && mins(c.actualTime));
  const onTime = timed.filter(c => mins(c.actualTime) <= mins(c.designedTime)).length;
  const byStation = {};
  for (const c of mine) {
    const code = String(c.stationCode || '').toUpperCase() || '-';
    const s = (byStation[code] ||= { code, name: stationName(c), line: lineLabel(c), cards: 0, actual: 0, designed: 0, timed: 0, onTime: 0, last: c.timestamp });
    s.cards++;
    if (mins(c.designedTime) && mins(c.actualTime)) {
      s.timed++; s.actual += mins(c.actualTime); s.designed += mins(c.designedTime);
      if (mins(c.actualTime) <= mins(c.designedTime)) s.onTime++;
    }
  }
  const lineOrder = Object.fromEntries(LINES.map((l, i) => [l.label, i]));
  return {
    cards: mine,
    buses: new Set(mine.map(c => c.vin).filter(Boolean)).size,
    stations: Object.values(byStation).sort((a, b) => (lineOrder[a.line] ?? 99) - (lineOrder[b.line] ?? 99) || a.code.localeCompare(b.code, undefined, { numeric: true })),
    lines: [...new Set(mine.map(lineLabel))],
    time: mine.reduce((a, c) => a + mins(c.actualTime), 0),
    onTimePct: timed.length ? Math.round((onTime / timed.length) * 100) : null,
    approvedPct: mine.length ? Math.round((mine.filter(c => c.approvalStatus === 'approved').length / mine.length) * 100) : null,
    efficiency: timed.length ? Math.round((timed.reduce((a, c) => a + mins(c.designedTime), 0) / timed.reduce((a, c) => a + mins(c.actualTime), 0)) * 100) : null,
  };
}

export default function MyPerformance({ onBack, theme, onToggleTheme, role = '', username = '', fullName = '', embedded = false, initialWho = '' }) {
  const { staff, loading: staffLoading, error: staffError } = useStaff();
  const [cards, setCards] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [period, setPeriod] = useState('90');
  const [who, setWho] = useState(initialWho);   // a listed name, or "text:<name on cards>"
  const everyone = SEES_EVERYONE.includes(role);

  useEffect(() => {
    let alive = true;
    fetchSubmissions()
      .then(c => { if (alive) setCards(c); })
      .catch(() => { if (alive) setError('Could not load the Travel Cards.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  // Me: the listed person linked to my account, else the one with my name.
  const me = useMemo(() => staff.find(p => p.username && p.username.toLowerCase() === username.toLowerCase())
    || staff.find(p => p.name === canonicalName(fullName, staff)) || null, [staff, username, fullName]);

  // People not on the list who appear on cards (plain text until they are).
  const unlisted = useMemo(() => {
    if (!everyone) return [];
    const seen = new Map();
    for (const c of cards) for (const n of c.operators || []) {
      const name = String(n).trim();
      if (name && !canonicalName(name, staff) && !seen.has(nameKey(name))) seen.set(nameKey(name), name);
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }, [cards, staff, everyone]);

  const chosen = everyone && who ? who : (me ? me.name : '');
  const person = staff.find(p => p.name === chosen) || null;
  const plainName = chosen.startsWith('text:') ? chosen.slice(5) : (!person && !everyone ? fullName : '');
  const spellings = person ? spellingsOf(person, person === me ? fullName : '') : plainName ? [nameKey(plainName)] : [];
  const days = PERIODS.find(p => p.id === period)?.days;
  const [today] = useState(() => Date.now());
  const since = days ? today - days * 86400000 : null;
  const P = useMemo(() => performanceOf(cards, spellings, { since }), [cards, spellings.join('|'), since]);   // eslint-disable-line react-hooks/exhaustive-deps
  const shownName = person?.name || plainName || fullName || username;

  return (
    <PageShell title="Performance" subtitle="Stations worked, from the Travel Cards" onBack={onBack} theme={theme} onToggleTheme={onToggleTheme} wide embedded={embedded}>
      <div className="staff-page">
        <section className="kmc-panel staff-section">
          <div className="staff-row-actions">
            <h2 style={{ marginRight: 'auto' }}>{shownName || 'Performance'}
              {person?.department && <span className="kmc-label">{person.department}</span>}
              {person && !person.username && <span className="kmc-label">No account linked</span>}
              {!person && shownName && <span className="kmc-label">Not on the staff list</span>}
            </h2>
            {everyone && (
              <select className="kmc-input" value={who} onChange={e => setWho(e.target.value)} aria-label="Whose figures">
                <option value="">{me ? `Me (${me.name})` : 'Choose a person'}</option>
                <optgroup label="Staff list">{staff.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}</optgroup>
                {unlisted.length > 0 && <optgroup label="On cards, not on the list">{unlisted.map(n => <option key={n} value={`text:${n}`}>{n}</option>)}</optgroup>}
              </select>
            )}
            <select className="kmc-input" value={period} onChange={e => setPeriod(e.target.value)} aria-label="Period">
              {PERIODS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </div>
          {staffError && <p className="staff-help">{staffError} Figures use the name on your account until then.</p>}
          {!everyone && !staffLoading && !me && !staffError && (
            <p className="staff-help">Your account is not linked to a name on the staff list yet, so cards are matched on your account name ({fullName || username}). Ask the system administrator to link it.</p>
          )}
        </section>

        {error && <div className="kmc-panel staff-msg bad" role="alert">{error}</div>}
        {loading ? <div className="kmc-panel staff-msg">Loading cards…</div> : !spellings.length ? (
          <div className="kmc-panel staff-msg">Choose a person.</div>
        ) : !P.cards.length ? (
          <div className="kmc-panel staff-msg">No Travel Cards with {shownName} on duty in this period.</div>
        ) : (
          <>
            <div className="perf-kpis">
              <Kpi label="Cards" value={P.cards.length} sub={`${P.buses} bus${P.buses === 1 ? '' : 'es'}`} />
              <Kpi label="Stations worked" value={P.stations.length} sub={P.lines.join(', ')} />
              <Kpi label="Time on cards" value={fmtMins(P.time)} sub="as filed, shared with the crew" />
              <Kpi label="On time" value={P.onTimePct == null ? '-' : `${P.onTimePct}%`} sub="cards within designed time" />
              <Kpi label="Efficiency" value={P.efficiency == null ? '-' : `${P.efficiency}%`} sub="designed ÷ actual time" />
              <Kpi label="Approved" value={P.approvedPct == null ? '-' : `${P.approvedPct}%`} sub="of their cards" />
            </div>

            <section className="kmc-panel staff-section">
              <h2>By station</h2>
              <table className="staff-table">
                <thead><tr><th>Station</th><th>Line</th><th className="num">Cards</th><th className="num">Avg time</th><th className="num">Designed</th><th>On time</th></tr></thead>
                <tbody>{P.stations.map(s => {
                  const pct = s.timed ? Math.round((s.onTime / s.timed) * 100) : null;
                  return (
                    <tr key={s.code}>
                      <td><b>{s.code}</b> <span className="staff-sub">{s.name}</span></td>
                      <td className="staff-sub">{s.line}</td>
                      <td className="num">{s.cards}</td>
                      <td className="num">{s.timed ? fmtMins(s.actual / s.timed) : '-'}</td>
                      <td className="num">{s.timed ? fmtMins(s.designed / s.timed) : '-'}</td>
                      <td>{pct == null ? '-' : <div className="staff-row-actions"><div className="perf-bar"><i className={pct < 50 ? 'late' : ''} style={{ width: `${pct}%` }} /></div><span className="staff-sub">{pct}%</span></div>}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </section>

            <section className="kmc-panel staff-section">
              <h2>Latest cards</h2>
              <table className="staff-table">
                <thead><tr><th>Date</th><th>Station</th><th>Bus</th><th className="num">Time</th><th>Status</th></tr></thead>
                <tbody>{P.cards.slice(0, 15).map(c => (
                  <tr key={c.id || c.recordId || `${c.timestamp}-${c.stationCode}`}>
                    <td className="staff-sub">{new Date(c.timestamp).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                    <td><b>{c.stationCode}</b> <span className="staff-sub">{stationName(c)}</span></td>
                    <td className="staff-sub">{c.vin} {c.busModel && `· ${c.busModel}`}</td>
                    <td className="num">{mins(c.actualTime) ? fmtMins(mins(c.actualTime)) : '-'}{mins(c.designedTime) ? <div className="staff-sub">of {fmtMins(mins(c.designedTime))}</div> : null}</td>
                    <td className="staff-sub">{STATUS[c.approvalStatus] || 'Pending review'}</td>
                  </tr>
                ))}</tbody>
              </table>
            </section>
          </>
        )}
      </div>
    </PageShell>
  );
}

function Kpi({ label, value, sub }) {
  return (
    <div className="kmc-panel perf-kpi">
      <span className="kmc-label">{label}</span>
      <b>{value}</b>
      {sub && <small>{sub}</small>}
    </div>
  );
}
