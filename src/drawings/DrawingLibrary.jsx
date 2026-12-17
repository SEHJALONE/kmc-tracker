import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import PageShell from '../components/ui/PageShell';
import AssignDialog from './AssignDialog';
import { ACCEPT, fileKind } from './fileKinds';
import { isAssigned, library as defaultLibrary, moveToServer, thisComputer } from './library';
import { openDwg } from './savedDrawings';
import './library.css';

// The CAD Engineer's page: upload many drawings at once, assign them to
// projects and stations, and keep notes and measurements on them.

const DrawingWorkspace = lazy(() => import('./DrawingWorkspace'));

export default function DrawingLibrary({
  catalog = {}, onBack = null, theme, onToggleTheme, userName = '', library = defaultLibrary, local = thisComputer,
}) {
  const [records, setRecords] = useState([]);
  const [picked, setPicked] = useState([]);       // ids ticked
  const [assigning, setAssigning] = useState(null);   // records in the dialog
  const [viewing, setViewing] = useState(null);       // records in the viewer
  const [notice, setNotice] = useState('');
  const [progress, setProgress] = useState('');
  const [find, setFind] = useState('');
  const [onlyHere, setOnlyHere] = useState(0);   // drawings not yet on the server
  const inputRef = useRef(null);

  const refresh = useCallback(() => library.list()
    .then(setRecords)
    .catch(e => setNotice(e.message || 'The library could not be read.')), [library]);
  useEffect(() => { refresh(); }, [refresh]);

  const countLocal = useCallback(() => {
    if (library.onServer) local.list().then(found => setOnlyHere(found.length)).catch(() => setOnlyHere(0));
  }, [library, local]);
  useEffect(() => { countLocal(); }, [countLocal]);

  const move = async () => {
    try {
      const { moved, failed } = await moveToServer(local, library, setProgress);
      setNotice([`${moved} moved to the server.`, ...failed].join(' · '));
    } catch (error) {
      setNotice(`Nothing was moved: ${error.message}`);
    }
    setProgress('');
    countLocal();
    refresh();
  };

  // Whether operators get a Download button for what is uploaded next.
  const [letDownload, setLetDownload] = useState(true);
  const setDownload = async (record, value) => {
    try { await library.update(record.id, { download: value }); } catch (error) { setNotice(error.message); }
    refresh();
  };

  const upload = async files => {
    const added = [], failed = [];
    for (const [i, original] of files.entries()) {
      setProgress(`Uploading ${i + 1} of ${files.length}: ${original.name}`);
      try {
        const kind = fileKind(original.name);
        if (!kind) throw new Error('this file type is not accepted');
        const file = kind === 'dwg' ? (await openDwg(original)).file : original;
        let record = await library.add(file, userName);
        if (!letDownload) record = (await library.update(record.id, { download: false })) || record;
        added.push(record);
      } catch (error) {
        failed.push(`${original.name}: ${error.message}`);
      }
    }
    setProgress('');
    setNotice(failed.join(' · '));
    await refresh();
    setPicked(added.filter(r => !isAssigned(r)).map(r => r.id));
  };

  const assign = async value => {
    try {
      for (const record of assigning) await library.update(record.id, value);
      setAssigning(null);
      setPicked([]);
    } catch (error) {
      setNotice(error.message);
    }
    await refresh();
  };

  const remove = async record => {
    if (!window.confirm(`Remove ${record.name} from the library? Stations will no longer show it.`)) return;
    await library.remove(record.id).catch(e => setNotice(e.message));
    setPicked(p => p.filter(id => id !== record.id));
    refresh();
  };

  const needle = find.trim().toLowerCase();
  const shown = records.filter(r => !needle || [r.name, ...r.projects, ...r.stations].join(' ').toLowerCase().includes(needle));
  const waiting = records.filter(r => !isAssigned(r));
  const chosen = records.filter(r => picked.includes(r.id));

  if (viewing) {
    return (
      <Suspense fallback={<p style={{ padding: 24 }}>Loading drawing viewer…</p>}>
        <DrawingWorkspace records={viewing} library={library} canManage canCalibrate userName={userName}
          onBack={() => { setViewing(null); refresh(); }} />
      </Suspense>
    );
  }

  return (
    <PageShell title="Station Drawings" subtitle="Upload, assign to stations, annotate" onBack={onBack} theme={theme} onToggleTheme={onToggleTheme} wide>
      {!library.onServer && (
        <div className="dl-banner">These drawings are kept on <strong>this computer only</strong>. People see them on this computer, not on other devices, until server storage is switched on.</div>
      )}

      {library.onServer && onlyHere > 0 && (
        <div className="dl-banner">
          {onlyHere} drawing{onlyHere === 1 ? ' is' : 's are'} still only on this computer.{' '}
          <button type="button" className="kmc-btn dl-glow" disabled={!!progress} onClick={move}>Move to the server</button>
        </div>
      )}

      <div className="dl-toolbar kmc-panel"
        onDragOver={e => e.preventDefault()}
        onDrop={e => { e.preventDefault(); upload(Array.from(e.dataTransfer.files)); }}>
        <input ref={inputRef} type="file" multiple accept={ACCEPT} hidden aria-label="Drawing files"
          onChange={e => { upload(Array.from(e.target.files)); e.target.value = ''; }} />
        <button type="button" className="kmc-btn primary" disabled={!!progress} onClick={() => inputRef.current.click()}>Upload drawings</button>
        <label className="dl-allow">
          <input type="checkbox" checked={letDownload} onChange={e => setLetDownload(e.target.checked)} />
          Operators may download
        </label>
        <button type="button" className={`kmc-btn${chosen.some(r => !isAssigned(r)) ? ' dl-glow' : ''}`} disabled={!chosen.length}
          onClick={() => setAssigning(chosen)}>Assign selected ({chosen.length})</button>
        {waiting.length > 0 && (
          <button type="button" className="kmc-btn dl-glow" onClick={() => setPicked(waiting.map(r => r.id))}>
            {waiting.length} not assigned yet: select
          </button>
        )}
        <button type="button" className="kmc-btn" disabled={!chosen.length} onClick={() => setViewing(chosen.slice(0, 8))}>Open selected</button>
        <span style={{ flex: 1 }} />
        <input className="kmc-input" type="search" placeholder="Find by name, project or station" aria-label="Find a drawing"
          value={find} onChange={e => setFind(e.target.value)} />
      </div>
      {progress && <div className="dl-banner" role="status">{progress}</div>}
      {notice && <div className="dl-banner bad" role="alert">{notice} <button type="button" className="kmc-btn ghost" onClick={() => setNotice('')}>Dismiss</button></div>}

      {!records.length && !progress && <p className="dl-empty">No drawings yet. Press Upload drawings, or drop DWG, DXF, PDF or image files on the bar above.</p>}
      <div className="dl-list">
        {shown.map(r => (
          <article key={r.id} className="dl-card kmc-panel" aria-label={r.name}>
            <label className="dl-name">
              <input type="checkbox" checked={picked.includes(r.id)}
                onChange={() => setPicked(p => (p.includes(r.id) ? p.filter(id => id !== r.id) : [...p, r.id]))} />
              {r.name}
            </label>
            <div className="dl-meta">
              {isAssigned(r) ? (
                <>
                  <div><span className="kmc-label">Projects</span> {r.projects.join(', ')}</div>
                  <div><span className="kmc-label">Models</span> {r.models.join(', ') || 'All'}</div>
                  <div><span className="kmc-label">Stations</span> {r.stations.join(', ')}</div>
                </>
              ) : <div className="dl-warn">Not assigned: no station sees it yet.</div>}
              {r.notes && <div className="dl-note">{r.notes}</div>}
              <label className="dl-allow">
                <input type="checkbox" checked={r.download !== false} onChange={e => setDownload(r, e.target.checked)} />
                Operators may download (they can always view it at the station)
              </label>
            </div>
            <div className="dl-actions">
              <button type="button" className={`kmc-btn${isAssigned(r) ? '' : ' primary dl-glow'}`} onClick={() => setAssigning([r])}>
                {isAssigned(r) ? 'Edit stations' : 'Assign'}
              </button>
              <button type="button" className="kmc-btn" onClick={() => setViewing([r])}>Open</button>
              <button type="button" className="kmc-btn ghost" onClick={() => remove(r)}>Remove</button>
            </div>
          </article>
        ))}
      </div>
      {assigning && <AssignDialog catalog={catalog} drawings={assigning} onSave={assign} onClose={() => setAssigning(null)} />}
    </PageShell>
  );
}
