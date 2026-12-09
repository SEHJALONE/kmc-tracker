import { useEffect, useMemo, useState } from 'react';
import { fetchSubmissions } from '../hooks/useSubmissionsData';
import { downloadStationReport, downloadBusReport, latestCardPerStation, cardLineLabel } from '../export/travelCardReport';
import { STATIONS } from '../data/stations';

// Pick any bus and any station it has a Travel Card for, then download that
// Station Report — or the Full Bus Report — without needing to have just
// submitted the card. Cards come live from the sheet, so every device sees the
// same list.
export default function ReportDownloadPanel({ theme = 'dark', vins = [] }) {
  const [cards, setCards] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [project, setProject] = useState('');
  const [vin, setVin] = useState('');
  const [cardId, setCardId] = useState('');
  const [busy, setBusy] = useState('');
  // Full bus report: the stations to report on (picked before generating).
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState(() => new Set());

  useEffect(() => {
    let live = true;
    fetchSubmissions({ withDowntime: true })
      .then(c => { if (live) setCards(c); })
      .catch(() => { if (live) setErr('Could not load cards from the sheet.'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);

  const key = v => String(v || '').trim().toUpperCase();
  const projects = useMemo(() => [...new Set(cards.map(c => String(c.project || '').trim()).filter(Boolean))].sort(), [cards]);
  // Only the VINs that have cards under the chosen project.
  const allVins = useMemo(() => {
    const src = project ? cards.filter(c => String(c.project || '').trim() === project).map(c => c.vin) : [...vins, ...cards.map(c => c.vin)];
    return [...new Set(src.map(v => String(v || '').trim()).filter(Boolean))].sort();
  }, [vins, cards, project]);
  const forVin = useMemo(() => cards
    .filter(c => key(c.vin) === key(vin))
    .sort((a, b) => String(a.stationCode).localeCompare(String(b.stationCode), undefined, { numeric: true }) || new Date(b.timestamp) - new Date(a.timestamp)),
  [cards, vin]);
  // One entry per station (its latest card), grouped by line in build order.
  const stationGroups = useMemo(() => {
    const groups = {};
    for (const [code, c] of latestCardPerStation(forVin)) (groups[cardLineLabel(c)] ||= []).push({ code, card: c });
    const order = code => STATIONS[code]?.order ?? 999;
    return Object.entries(groups).map(([line, list]) => ({ line, list: list.sort((a, b) => order(a.code) - order(b.code) || a.code.localeCompare(b.code)) }));
  }, [forVin]);
  const allCodes = useMemo(() => stationGroups.flatMap(g => g.list.map(x => x.code)), [stationGroups]);
  function openPicker() { setPicked(new Set(allCodes)); setPicking(true); setErr(''); }
  function toggle(codes, on) {
    setPicked(prev => { const n = new Set(prev); codes.forEach(c => (on ? n.add(c) : n.delete(c))); return n; });
  }
  const card = forVin.find(c => String(c.id ?? c.recordId ?? c.timestamp) === cardId) || null;
  const cardKey = c => String(c.id ?? c.recordId ?? c.timestamp);

  const dark = theme === 'dark';
  const sel = {
    background: dark ? 'rgba(255,255,255,0.05)' : '#fff', color: 'var(--text-primary)',
    border: '1px solid var(--border)', borderRadius: 6, padding: '8px 10px', fontSize: 12, minWidth: 0, flex: '1 1 200px',
  };
  const btn = (on) => ({
    background: on ? '#dc2626' : 'transparent', color: on ? '#fff' : 'var(--text-muted)',
    border: `1px solid ${on ? '#dc2626' : 'var(--border)'}`, borderRadius: 6, padding: '8px 14px',
    fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', cursor: on ? 'pointer' : 'not-allowed',
  });

  const linkBtn = { background: 'none', border: 'none', color: 'var(--text-muted)', textDecoration: 'underline', fontSize: 11, cursor: 'pointer', padding: 0 };

  async function run(kind) {
    setBusy(kind); setErr('');
    try {
      if (kind === 'station') await downloadStationReport(card, { theme: 'light' });
      else { await downloadBusReport(forVin, { theme: 'light', vin, only: picked }); setPicking(false); }
    } catch (e) { console.error(e); setErr('PDF generation failed.'); }
    finally { setBusy(''); }
  }

  return (
    <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 8, padding: '12px 16px', boxShadow: 'var(--shadow-card)' }}>
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--text-heading)', marginBottom: 8 }}>
        Download a report
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select style={sel} value={project} onChange={e => { setProject(e.target.value); setVin(''); setCardId(''); setPicking(false); }} aria-label="Bus project">
          <option value="">{loading ? 'Loading projects…' : 'All bus projects'}</option>
          {projects.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
        <select style={sel} value={vin} onChange={e => { setVin(e.target.value); setCardId(''); setPicking(false); }} aria-label="Bus VIN">
          <option value="">{loading ? 'Loading buses…' : 'Choose a bus (VIN)'}</option>
          {allVins.map(v => <option key={v} value={v}>{v}</option>)}
        </select>
        <select style={sel} value={cardId} onChange={e => setCardId(e.target.value)} disabled={!vin} aria-label="Station">
          <option value="">{vin ? (forVin.length ? 'Choose a station' : 'No cards for this bus') : 'Choose a bus first'}</option>
          {forVin.map(c => (
            <option key={cardKey(c)} value={cardKey(c)}>
              {c.stationCode}{c.station ? ` - ${String(c.station).replace(/^[^:]+:\s*/, '')}` : ''} · {new Date(c.timestamp).toLocaleDateString()}
            </option>
          ))}
        </select>
        <button style={btn(!!card && !busy)} disabled={!card || !!busy} onClick={() => run('station')}>
          {busy === 'station' ? 'Preparing…' : 'Station report'}
        </button>
        <button style={btn(forVin.length > 0 && !busy)} disabled={!forVin.length || !!busy} onClick={() => (picking ? setPicking(false) : openPicker())} aria-expanded={picking}>
          Full bus report
        </button>
      </div>
      {picking && forVin.length > 0 && (
        <div style={{ marginTop: 10, borderTop: '1px solid var(--border)', paddingTop: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
            <span style={{ fontSize: 12, color: 'var(--text-primary)', fontWeight: 600 }}>Stations to include</span>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{picked.size} of {allCodes.length} ticked. Untick any you do not need.</span>
            <button type="button" style={linkBtn} onClick={() => toggle(allCodes, true)}>Tick all</button>
            <button type="button" style={linkBtn} onClick={() => toggle(allCodes, false)}>Untick all</button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 10, maxHeight: 360, overflowY: 'auto' }}>
            {stationGroups.map(g => {
              const codes = g.list.map(x => x.code);
              const on = codes.filter(c => picked.has(c)).length;
              return (
                <fieldset key={g.line} style={{ border: '1px solid var(--border)', borderRadius: 6, padding: '6px 10px', margin: 0, minWidth: 0 }}>
                  <legend style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--text-heading)', padding: '0 4px' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                      <input type="checkbox" checked={on === codes.length} ref={el => { if (el) el.indeterminate = on > 0 && on < codes.length; }}
                        onChange={e => toggle(codes, e.target.checked)} />
                      {g.line} ({on}/{codes.length})
                    </label>
                  </legend>
                  {g.list.map(({ code, card: c }) => (
                    <label key={code} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 12, color: 'var(--text-primary)', padding: '2px 0', cursor: 'pointer' }}>
                      <input type="checkbox" checked={picked.has(code)} onChange={e => toggle([code], e.target.checked)} style={{ marginTop: 2 }} />
                      <span><b>{c.stationCode || code}</b>{c.station ? ` ${String(c.station).replace(/^[^:]+:\s*/, '')}` : ''}</span>
                    </label>
                  ))}
                </fieldset>
              );
            })}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10, justifyContent: 'flex-end' }}>
            <button type="button" style={btn(!busy)} disabled={!!busy} onClick={() => setPicking(false)}>Cancel</button>
            <button type="button" style={btn(picked.size > 0 && !busy)} disabled={!picked.size || !!busy} onClick={() => run('bus')}>
              {busy === 'bus' ? 'Preparing…' : `Generate report (${picked.size})`}
            </button>
          </div>
        </div>
      )}
      {err && <div style={{ marginTop: 6, fontSize: 11, color: '#dc2626' }}>{err}</div>}
    </div>
  );
}
