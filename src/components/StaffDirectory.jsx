import { useEffect, useMemo, useState } from 'react';
import PageShell from './ui/PageShell';
import './staff.css';
import { fetchSubmissions } from '../hooks/useSubmissionsData';
import { canonicalName, loadStaff, nameKey, staffCall, suggestName } from '../data/staff';

const DEPARTMENTS = ['PRODUCTION', 'PRODUCT DEVELOPMENT'];
// Names typed on cards that matched nobody join the list with this department (Staff.gs).
export const ADDED_DEPT = 'Added from a card';
// Quality Inspection and Testing sits inside the QHSE department: kept by job
// title (inspectors, testing engineers and technicians, vehicle test drivers).
const QIT_TITLE = /QUALITY INSPECTION AND TESTING|TEST DRIVER/i;
export const groupOf = r => (DEPARTMENTS.includes(r.department.toUpperCase()) ? r.department.toUpperCase() : QIT_TITLE.test(r.designation) ? 'QIT' : '');
const cell = (row, ...names) => {
  const k = Object.keys(row).find(h => names.includes(h.trim().toUpperCase()));
  return k ? String(row[k] ?? '').trim() : '';
};

// Rows from an uploaded staff list (.xlsx or .csv). Only Production and
// Product Development are kept when the file has a department column.
export async function readStaffFile(file) {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
  const hasDept = rows.some(r => cell(r, 'DEPARTMENT'));
  return rows
    .map(r => ({
      name: cell(r, 'NAME', 'FULL NAME', 'STAFF NAME'),
      designation: cell(r, 'DESIGNATION', 'POSITION', 'TITLE'),
      department: cell(r, 'DEPARTMENT'),
      aliases: cell(r, 'ALIASES', 'OTHER SPELLINGS').split('|').map(a => a.trim()).filter(Boolean),
    }))
    .filter(r => r.name && (!hasDept || groupOf(r)));
}

// "amani KIGOZZI" -> "Amani Kigozzi" (Mc/Mac and the like are left as typed).
export const capitalise = s => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase()
  .replace(/(^|[\s'-])([a-z])/g, (m, a, b) => a + b.toUpperCase());

// Accounts whose full name is not spelled as on the staff list, with the
// spelling to use. Renaming the account makes it link to its person.
export function accountNameAdvice(accounts, staff) {
  const linked = new Map(staff.filter(p => p.username).map(p => [p.username.toLowerCase(), p]));
  const rows = accounts.map(a => {
    const current = String(a.fullName || '').trim();
    const own = linked.get(String(a.username).toLowerCase());
    const exact = canonicalName(current, staff);
    const listed = own?.name || exact || suggestName(current, staff, { min: 0.75 })?.name || '';
    const row = (suggested, why) => ({ username: a.username, current, suggested, why });
    if (!current) return row(listed, 'No full name on the account');
    if (listed) {
      if (listed === current) return null;
      return row(listed, own && own.name !== exact ? 'Linked by hand to this person'
        : exact ? 'Same person, spelled or ordered differently'
        : 'Closest name on the list: check it is the same person');
    }
    // Not on the list: still offer the name with capital letters.
    const cap = capitalise(current);
    return cap !== current ? row(cap, 'Not on the staff list: capital letters only')
      : row('', 'Not on the staff list (another department, or not on the list yet)');
  });
  return rows.filter(Boolean).sort((x, y) => (y.suggested ? 1 : 0) - (x.suggested ? 1 : 0) || x.current.localeCompare(y.current));
}

// Operator names on filed cards that are not on the list, most used first.
export function unknownCardNames(cards, staff) {
  const counts = {};
  for (const c of cards) for (const n of c.operators || []) {
    const name = String(n).trim();
    if (name && !canonicalName(name, staff)) counts[name] = (counts[name] || 0) + 1;
  }
  return Object.entries(counts).map(([name, cards]) => ({ name, cards, guess: suggestName(name, staff, { min: 0.75 })?.name || '' }))
    .sort((a, b) => b.cards - a.cards || a.name.localeCompare(b.name));
}

export default function StaffDirectory({ onBack, theme, onToggleTheme, embedded = false, onOpenUser = null, onOpenPerformance = null, initialQuery = '' }) {
  const [staff, setStaff] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [cards, setCards] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [upload, setUpload] = useState(null);   // rows read from a file, not yet saved
  const [query, setQuery] = useState(initialQuery);
  const [fixes, setFixes] = useState(null);     // dry run of the spelling fix

  useEffect(() => {
    let alive = true;
    loadStaff({ fresh: true }).then(r => {
      if (!alive) return;
      if (r.ok) { setStaff(r.staff || []); setAccounts(r.accounts || []); } else setError(r.error);
      setLoading(false);
    });
    fetchSubmissions().then(c => { if (alive) setCards(c); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const save = async (fields, done) => {
    setBusy('save'); setError('');
    const r = await staffCall('staffSave', fields);
    setBusy('');
    if (!r.ok) { setError(r.error); return false; }
    setStaff(r.staff || []);
    loadStaff({ fresh: true });
    setFixes(null);
    if (done) setNotice(done);
    return true;
  };
  const savePerson = (person, changes, done) => save({ staff: [{ name: person.name, ...changes }] }, done);

  const pickFile = async e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const rows = await readStaffFile(file);
      setUpload(rows.length ? rows : null);
      setError(rows.length ? '' : 'No Production, Product Development or QIT staff found in that file. It needs NAME, DESIGNATION and DEPARTMENT columns.');
    } catch { setError('That file could not be read. Use an Excel or CSV file.'); }
  };

  const unknown = useMemo(() => unknownCardNames(cards, staff), [cards, staff]);
  const advice = useMemo(() => accountNameAdvice(accounts, staff), [accounts, staff]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? staff.filter(p => [p.name, p.department, p.designation, p.username, ...(p.aliases || [])].join(' ').toLowerCase().includes(q)) : staff;
  }, [staff, query]);
  const linked = staff.filter(p => p.username).length;

  const checkFixes = async () => {
    setBusy('check'); setError('');
    const r = await staffCall('staffFixNames', { dryRun: 1 });
    setBusy('');
    if (r.ok) setFixes(r); else setError(r.error);
  };
  const applyFixes = async () => {
    if (!window.confirm(`Change ${fixes.changed} name entries on filed cards to the list's spelling? Each change is logged and can be undone.`)) return;
    setBusy('fix');
    const r = await staffCall('staffFixNames', {});
    setBusy('');
    if (!r.ok) { setError(r.error); return; }
    setFixes(null);
    setNotice(`${r.changed} name entries on filed cards now use the list's spelling.`);
  };
  const undoFixes = async () => {
    if (!window.confirm('Put back the names as they were before the spelling fixes?')) return;
    setBusy('undo');
    const r = await staffCall('staffFixNames', { undo: 1 });
    setBusy('');
    if (r.ok) setNotice(`${r.changed} name entries put back as they were.`); else setError(r.error);
  };

  return (
    <PageShell title="Staff List" subtitle="Names for Travel Cards, linked to accounts" onBack={onBack} theme={theme} onToggleTheme={onToggleTheme} wide embedded={embedded}>
      <div className="staff-page">
        {error && <div className="kmc-panel staff-msg bad" role="alert">{error}</div>}
        {notice && <div className="kmc-panel staff-msg" role="status">{notice} <button type="button" className="kmc-btn sm ghost" onClick={() => setNotice('')}>OK</button></div>}

        <section className="kmc-panel staff-section" aria-label="Upload the staff list">
          <h2>Staff list <span className="kmc-label">{staff.length} people · {linked} linked to an account</span></h2>
          <p className="staff-help">
            Upload the active employee list (Excel or CSV with NAME, DESIGNATION and DEPARTMENT). Production, Product Development and
            Quality Inspection and Testing (by job title) are kept. An ALIASES column (spellings separated by |) adds known misspellings. Names stay in the private spreadsheet.
          </p>
          <label className="kmc-btn sm">
            Choose file
            <input type="file" accept=".xlsx,.xls,.csv" onChange={pickFile} hidden />
          </label>
          {upload && (
            <div className="staff-upload">
              <b>{upload.length} people in the file</b> ({[...DEPARTMENTS, 'QIT'].map(d => `${upload.filter(r => groupOf(r) === d).length} ${d === 'QIT' ? 'QIT' : d.toLowerCase()}`).join(', ')}).
              People not in the file are removed from the list, except names added from cards; spellings and account links of those kept stay.
              <div className="staff-row-actions">
                <button type="button" className="kmc-btn sm primary" disabled={!!busy}
                  onClick={async () => { if (await save({ mode: 'replace', staff: upload }, `The staff list now has ${upload.length} people.`)) setUpload(null); }}>
                  {busy === 'save' ? 'Saving…' : 'Save as the staff list'}
                </button>
                <button type="button" className="kmc-btn sm ghost" onClick={() => setUpload(null)}>Cancel</button>
              </div>
            </div>
          )}
        </section>

        <section className="kmc-panel staff-section" aria-label="Spelling on filed cards">
          <h2>Spelling on filed cards</h2>
          <p className="staff-help">Changes names already filed on Travel Cards to the list's spelling, using each person's other spellings. Every change is logged and can be undone.</p>
          <div className="staff-row-actions">
            <button type="button" className="kmc-btn sm" disabled={!!busy || !staff.length} onClick={checkFixes}>{busy === 'check' ? 'Checking…' : 'Check filed cards'}</button>
            <button type="button" className="kmc-btn sm ghost" disabled={!!busy} onClick={undoFixes}>{busy === 'undo' ? 'Undoing…' : 'Undo the fixes'}</button>
          </div>
          {fixes && (fixes.changed ? (
            <>
              <table className="staff-table">
                <thead><tr><th>On the cards</th><th>Becomes</th><th className="num">Entries</th></tr></thead>
                <tbody>{fixes.changes.map(c => <tr key={c.from + c.to}><td>{c.from}</td><td>{c.to}</td><td className="num">{c.cards}</td></tr>)}</tbody>
              </table>
              <button type="button" className="kmc-btn sm primary" disabled={!!busy} onClick={applyFixes}>{busy === 'fix' ? 'Fixing…' : `Fix ${fixes.changed} entries`}</button>
            </>
          ) : <p className="staff-help">Every name on the cards that belongs to someone on the list is already spelled the list's way.</p>)}
        </section>

        {staff.length > 0 && advice.length > 0 && (
          <section className="kmc-panel staff-section" aria-label="Account names to align">
            <h2>Account names to align <span className="kmc-label">{advice.filter(a => a.suggested).length} to change</span></h2>
            <p className="staff-help">
              Full names on accounts that are not spelled as on the employee list. Change them in User Management to the suggested
              spelling: the account then links to the person, and their cards count on their Performance page.
            </p>
            <table className="staff-table">
              <thead><tr><th>Account</th><th>Name on the account</th><th>Change to</th><th>Why</th></tr></thead>
              <tbody>{advice.map(a => (
                <tr key={a.username}>
                  <td className="staff-sub">{a.username}</td>
                  <td>{a.current || '-'}</td>
                  <td><b>{a.suggested || '-'}</b></td>
                  <td className="staff-sub">{a.why}</td>
                </tr>
              ))}</tbody>
            </table>
          </section>
        )}

        {unknown.length > 0 && (
          <section className="kmc-panel staff-section" aria-label="Names on cards not on the list">
            <h2>Names on cards that match nobody on the list <span className="kmc-label">{unknown.length}</span></h2>
            <p className="staff-help">
              Names typed on cards that match nobody on the staff list. If the name is a misspelling of someone on the list, pick that
              person and press Add spelling: their cards then count for them. If it is a different person, press Add as new person.
              New full names typed on cards from now on join the list by themselves, marked "{ADDED_DEPT}".
            </p>
            <table className="staff-table">
              <thead><tr><th>Name on cards</th><th className="num">Entries</th><th>Who is it?</th></tr></thead>
              <tbody>{unknown.slice(0, 80).map(u => <UnknownRow key={u.name} item={u} staff={staff} busy={!!busy} onLink={person => savePerson(person, { aliases: [...(person.aliases || []), u.name] }, `"${u.name}" now counts as ${person.name}.`)}
                onAddNew={() => save({ staff: [{ name: u.name, department: ADDED_DEPT }] }, `${u.name} was added to the staff list.`)} />)}</tbody>
            </table>
          </section>
        )}

        <section className="kmc-panel staff-section" aria-label="People">
          <div className="staff-row-actions">
            <h2 style={{ marginRight: 'auto' }}>People</h2>
            <input className="kmc-input" placeholder="Search name, department, account" value={query} onChange={e => setQuery(e.target.value)} aria-label="Search staff" />
          </div>
          {loading ? <p className="staff-help">Loading…</p> : !staff.length ? <p className="staff-help">No staff list yet. Upload one above.</p> : (
            <table className="staff-table">
              <thead><tr><th>Name</th><th>Department</th><th>Account</th><th>Other spellings</th><th /></tr></thead>
              <tbody>{shown.map(p => (
                <PersonRow key={p.name} person={p} accounts={accounts} busy={!!busy} onOpenUser={onOpenUser} onOpenPerformance={onOpenPerformance}
                  onAccount={username => savePerson(p, { username }, username ? `${p.name} is linked to ${username}.` : `${p.name} is no longer linked.`)}
                  onAliases={aliases => savePerson(p, { aliases })}
                  onRemove={() => window.confirm(`Remove ${p.name} from the staff list?`) && save({ staff: [], remove: [p.name] }, `${p.name} was removed.`)} />
              ))}</tbody>
            </table>
          )}
        </section>
      </div>
    </PageShell>
  );
}

function UnknownRow({ item, staff, busy, onLink, onAddNew }) {
  const [pick, setPick] = useState(item.guess);
  const person = staff.find(p => p.name === pick);
  return (
    <tr>
      <td>{item.name}</td>
      <td className="num">{item.cards}</td>
      <td>
        <div className="staff-row-actions">
          <select className="kmc-input" value={pick} onChange={e => setPick(e.target.value)} aria-label={`Same person as ${item.name}`}>
            <option value="">Choose who this is…</option>
            {staff.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
          </select>
          <button type="button" className="kmc-btn sm" disabled={busy || !person} onClick={() => onLink(person)}>Add spelling</button>
          <button type="button" className="kmc-btn sm ghost" disabled={busy} onClick={onAddNew} title="A different person: add this name to the staff list">Add as new person</button>
        </div>
      </td>
    </tr>
  );
}

function PersonRow({ person, accounts, busy, onAccount, onAliases, onRemove, onOpenUser = null, onOpenPerformance = null }) {
  const [alias, setAlias] = useState('');
  const auto = person.linked === 'auto';
  const sorted = useMemo(() => [...accounts].sort((a, b) => (a.fullName || a.username).localeCompare(b.fullName || b.username)), [accounts]);
  const add = () => {
    const a = alias.trim();
    if (!a || (person.aliases || []).some(x => nameKey(x) === nameKey(a))) return;
    onAliases([...(person.aliases || []), a]);
    setAlias('');
  };
  return (
    <tr>
      <td><b>{person.name}</b>{person.designation && <div className="staff-sub">{person.designation}</div>}</td>
      <td className="staff-sub">{person.department}</td>
      <td>
        <select className="kmc-input" value={auto ? '' : person.username} disabled={busy} onChange={e => onAccount(e.target.value)} aria-label={`Account of ${person.name}`}>
          <option value="">{auto ? `${person.username} (matched by name)` : 'No account yet'}</option>
          {sorted.map(a => <option key={a.username} value={a.username}>{a.fullName ? `${a.fullName} (${a.username})` : a.username}</option>)}
        </select>
      </td>
      <td>
        <div className="staff-aliases">
          {(person.aliases || []).map(a => (
            <span key={a} className="staff-alias">{a}
              <button type="button" aria-label={`Remove spelling ${a}`} disabled={busy} onClick={() => onAliases(person.aliases.filter(x => x !== a))}>×</button>
            </span>
          ))}
          <input className="kmc-input staff-alias-input" placeholder="Add spelling" value={alias} onChange={e => setAlias(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && add()} aria-label={`Add a spelling for ${person.name}`} />
        </div>
      </td>
      <td>
        <div className="staff-row-actions" style={{ flexWrap: 'nowrap' }}>
          {onOpenUser && person.username && <button type="button" className="kmc-btn sm" onClick={() => onOpenUser(person.username)}>Account</button>}
          {onOpenPerformance && <button type="button" className="kmc-btn sm" onClick={() => onOpenPerformance(person.name)}>Performance</button>}
          <button type="button" className="kmc-btn sm ghost danger" disabled={busy} onClick={onRemove}>Remove</button>
        </div>
      </td>
    </tr>
  );
}
