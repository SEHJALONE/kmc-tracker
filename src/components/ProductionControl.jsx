import { useState } from 'react';
import PageShell from './ui/PageShell';
import TabBar, { TabStage } from './ui/TabBar';
import ShopFloor from './ShopFloor';
import PendingReviews from './PendingReviews';

// Production Control: the shop floor and the paperwork in one place.
//   Running clocks     every open Start/End task, line by line, live
//   Cards and reviews  Travel Cards filed: submissions, reviews and approvals
//   Station reports    cards and job-order runs added up per station
// Each tab keeps the scope it had on its own page (a supervisor sees their
// stations, a manager their lines). Cards and reviews shows only for those
// who review cards.

export default function ProductionControl({
  onBack, theme, onToggleTheme, role, isProdMgmt = false, canReview = true, shopRole, assignedStations, assignedLines,
  currentUserName = null, catalog = null, initialTab = 'live', work = { buses: true, projects: true },
}) {
  const tabs = [
    { id: 'live', label: 'Running clocks', short: 'Clocks', icon: 'live' },
    canReview && { id: 'cards', label: 'Cards and reviews', short: 'Cards', icon: 'review' },
    { id: 'reports', label: 'Station reports', short: 'Reports', icon: 'report' },
  ].filter(Boolean);
  const [tab, setTab] = useState(tabs.some(t => t.id === initialTab) ? initialTab : 'live');

  return (
    <PageShell title="Production Control" subtitle="Running clocks, cards and reviews, station reports" onBack={onBack} theme={theme} onToggleTheme={onToggleTheme} wide>
      <TabBar tabs={tabs} value={tab} onChange={setTab} label="Production control sections" />
      <TabStage tabKey={tab} index={tabs.findIndex(t => t.id === tab)}>
        {tab === 'live' && <ShopFloor embedded section="live" work={work} role={shopRole} assignedStations={assignedStations} assignedLines={assignedLines} catalog={catalog} onBack={onBack} />}
        {tab === 'cards' && (
          <PendingReviews embedded work={work} theme={theme} role={role} isProdMgmt={isProdMgmt} onBack={onBack}
            assignedStations={assignedStations} assignedLines={assignedLines} currentUserName={currentUserName} catalog={catalog} />
        )}
        {tab === 'reports' && <ShopFloor embedded section="reports" work={work} role={shopRole} assignedStations={assignedStations} assignedLines={assignedLines} catalog={catalog} onBack={onBack} />}
      </TabStage>
    </PageShell>
  );
}
