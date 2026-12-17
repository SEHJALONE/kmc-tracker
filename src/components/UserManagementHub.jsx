import { lazy, Suspense, useState } from 'react';
import PageShell from './ui/PageShell';
import TabBar, { TabStage } from './ui/TabBar';
import UserManagement from './UserManagement';
import AccessRequests from './AccessRequests';
import { useStaff, canonicalName } from '../data/staff';
import { usePendingAccessCount } from '../hooks/useAccessRequests';

const StaffDirectory = lazy(() => import('./StaffDirectory'));
const MyPerformance = lazy(() => import('./MyPerformance'));

// User Management for the system admin, in one place:
//   Users            roles, stations, access rights
//   Access requests  grant access to new people
//   Staff list       names for Travel Cards, linked to accounts
//   Performance      anyone's stations, time and on-time cards
// The tabs lead into each other: an account opens its staff list entry and
// its performance, a staff entry its account and performance, an approved
// request its new account.

const TABS = [
  { id: 'users', label: 'Users', icon: 'people' },
  { id: 'requests', label: 'Access requests', short: 'Requests', icon: 'request' },
  { id: 'staff', label: 'Staff list', short: 'Staff', icon: 'folder' },
  { id: 'performance', label: 'Performance', short: 'Perf.', icon: 'dashboard' },
];

export default function UserManagementHub({ onBack, theme, onToggleTheme, role, username = '', fullName = '', initialUsername = null, initialTab = 'users' }) {
  const [tab, setTab] = useState(initialTab);
  const [focus, setFocus] = useState({ user: initialUsername, staffQuery: '', who: '', n: 0 });
  const { staff } = useStaff();
  // Sign-up requests waiting: a badge on the Access requests tab.
  const pending = usePendingAccessCount(role === 'systemadmin' || role === 'useradmin');
  const tabs = TABS.map(t => (t.id === 'requests' && pending ? { ...t, badge: pending } : t));
  const go = (t, patch) => { setFocus(f => ({ ...f, ...patch, n: f.n + 1 })); setTab(t); window.scrollTo(0, 0); };

  // The Performance tab wants a listed name, or "text:<name>" for someone not on the list.
  const whoFor = (uname, name) => {
    const p = staff.find(x => x.username && x.username.toLowerCase() === String(uname || '').toLowerCase())
      || staff.find(x => x.name === canonicalName(name, staff));
    return p ? p.name : name ? `text:${name}` : '';
  };
  const loading = <p style={{ padding: 16, color: 'var(--text-muted)' }}>Loading…</p>;

  return (
    <PageShell title="User Management" subtitle="Users, access requests, staff list and performance" onBack={onBack} theme={theme} onToggleTheme={onToggleTheme} wide>
      <TabBar tabs={tabs} value={tab} onChange={setTab} label="User management sections" />
      <TabStage tabKey={tab} index={TABS.findIndex(t => t.id === tab)}>
        {tab === 'users' && (
          <UserManagement key={`u${focus.n}`} embedded theme={theme} role={role} initialUsername={focus.user}
            onOpenStaff={u => go('staff', { staffQuery: u.fullName || u.username })}
            onOpenPerformance={u => go('performance', { who: whoFor(u.username, u.fullName) })} />
        )}
        {tab === 'requests' && <AccessRequests embedded theme={theme} role={role} onOpenUser={u => go('users', { user: u })} />}
        {tab === 'staff' && (
          <Suspense fallback={loading}>
            <StaffDirectory key={`s${focus.n}`} embedded theme={theme} initialQuery={focus.staffQuery}
              onOpenUser={u => go('users', { user: u })}
              onOpenPerformance={name => go('performance', { who: name })} />
          </Suspense>
        )}
        {tab === 'performance' && (
          <Suspense fallback={loading}>
            <MyPerformance key={`p${focus.n}`} embedded theme={theme} role={role} username={username} fullName={fullName} initialWho={focus.who} />
          </Suspense>
        )}
      </TabStage>
    </PageShell>
  );
}
