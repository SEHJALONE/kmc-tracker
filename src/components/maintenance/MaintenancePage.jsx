import { useState } from 'react';
import { isMaintSupervisor, tabsFor } from '../../data/maintenance';
import { useMaintenance } from '../../data/maintenanceApi';
import PageShell from '../ui/PageShell';
import TabBar, { TabStage } from '../ui/TabBar';
import RequestTab from './RequestTab';
import OrdersTab from './OrdersTab';
import ExecuteTab from './ExecuteTab';
import EquipmentTab from './EquipmentTab';
import DashboardTab from './DashboardTab';
import { downloadForms } from '../../export/maintenanceReport';
import './maintenance.css';

const TABS = {
  request: { id: 'request', label: 'Maintenance request', short: 'Request', icon: 'request' },
  orders: { id: 'orders', label: 'Work orders', short: 'Orders', icon: 'orders' },
  execute: { id: 'execute', label: 'Execution', short: 'Execute', icon: 'execute' },
  equipment: { id: 'equipment', label: 'Machines and tools', short: 'Machines', icon: 'equipment' },
  dashboard: { id: 'dashboard', label: 'Dashboard', short: 'Figures', icon: 'dashboard' },
};

export default function MaintenancePage({ role, roles = [], username = '', onBack, theme, onToggleTheme }) {
  const store = useMaintenance();
  // The server sends the person's current role with the list, so a Maintenance
  // Engineer ticked after signing in gets every tab without signing in again.
  const liveRole = store.me?.role || role;
  const liveRoles = store.me?.role ? (store.me.roles || []) : roles;
  const allowed = tabsFor(liveRole, liveRoles);
  const supervisor = isMaintSupervisor(liveRole, liveRoles);
  const [tab, setTab] = useState('request');
  const [prefill, setPrefill] = useState(null);
  const [error, setError] = useState('');
  const current = allowed.includes(tab) ? tab : 'request';

  const badge = {
    request: store.jobs.filter(j => j.canApprove).length,
    orders: supervisor ? store.jobs.filter(j => j.status === 'received' || j.status === 'completed').length : 0,
    execute: store.jobs.filter(j => ['ordered', 'repairing'].includes(j.status) && String(j.technician).toLowerCase() === username.toLowerCase()).length,
  };
  const tabs = allowed.map(id => ({ ...TABS[id], badge: badge[id] || 0 }));

  const download = async job => {
    try { await downloadForms(job); setError(''); } catch (e) { setError(`The forms could not be made: ${e.message}`); }
  };

  return (
    <PageShell title="Maintenance" subtitle="Requests, work orders, equipment and figures" onBack={onBack} theme={theme} onToggleTheme={onToggleTheme} wide>
      {tabs.length > 1 && <TabBar tabs={tabs} value={current} onChange={id => { setPrefill(null); setTab(id); }} label="Maintenance sections" />}
      {(store.error || error) && <div className="kmc-panel mx-error mx-banner" role="alert">{store.error || error} <button type="button" className="kmc-btn sm" onClick={store.reload}>Try again</button></div>}
      <TabStage tabKey={current} index={allowed.indexOf(current)}>
        {current === 'request' && <RequestTab store={store} username={username} prefill={prefill} />}
        {current === 'orders' && <OrdersTab store={store} onDownload={download} />}
        {current === 'execute' && <ExecuteTab store={store} username={username} supervisor={supervisor} />}
        {current === 'equipment' && <EquipmentTab store={store} onRequest={m => { setPrefill({ workshop: m.workshop, machineId: m.id, machineName: m.name }); setTab('request'); }} />}
        {current === 'dashboard' && <DashboardTab store={store} />}
      </TabStage>
    </PageShell>
  );
}
