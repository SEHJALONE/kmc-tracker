import { lazy, Suspense, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { library as defaultLibrary, matchesTask } from './library';
import { canCalibrateDrawings } from './permissions';

// The "Drawings" button on a running task: what is assigned to this project,
// bus model and station.

const DrawingWorkspace = lazy(() => import('./DrawingWorkspace'));

const stored = (key, fallback) => {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
};
const storedRoles = () => {
  try { return JSON.parse(stored('kmc_roles', '[]')) || []; } catch { return []; }
};

export default function TaskDrawings({ task, library = defaultLibrary }) {
  const [records, setRecords] = useState(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);

  const load = () => library.list()
    .then(all => { setRecords(all.filter(r => matchesTask(r, task))); setFailed(false); })
    .catch(() => setFailed(true));
  useEffect(() => { load(); }, [task.project, task.busModel, task.stationCode, library]);

  const count = records?.length || 0;
  return (
    <div style={{ display: 'flex', justifyContent: 'center', marginTop: 14 }}>
      <button type="button" className={`kmc-btn${count ? ' ok' : ''}`} style={{ minHeight: 48, fontSize: 15, padding: '12px 26px' }}
        disabled={!count && !failed} onClick={() => (failed ? load() : setOpen(true))}>
        {failed ? 'Drawings did not load: try again'
          : records === null ? 'Looking for drawings…'
            : count ? `View drawings (${count})` : 'No drawings for this station'}
      </button>
      {/* On the page itself: the task card's blur would otherwise trap a full-screen view. */}
      {open && createPortal(
        <Suspense fallback={null}>
          <DrawingWorkspace records={records} library={library}
            canCalibrate={canCalibrateDrawings(stored('kmc_role', ''), storedRoles())}
            userName={stored('kmc_username', '')} onBack={() => setOpen(false)} />
        </Suspense>,
        document.body,
      )}
    </div>
  );
}
