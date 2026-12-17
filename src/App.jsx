import { useState, useMemo, useEffect, useCallback, lazy, Suspense } from 'react';
import { useSheetData, filterByDateRange, normVin } from './hooks/useSheetData';
import { useStationTimes } from './hooks/useStationTimes';
import { useCatalog } from './hooks/useCatalog';
import { isActive } from './data/catalogConfig';
import { getSession, clearSession } from './data/session';
import { matchesStatus, matchesProject } from './utils/trackerFilters';
import { useBreakpoint } from './hooks/useBreakpoint';
import { lookupStation, sameStationCode, stationLineOf } from './data/stations';
import { localOpenTaskCount } from './hooks/useTravelTasks';
import { usePendingAccessCount } from './hooks/useAccessRequests';
import LineTracker from './components/LineTracker';
import Dashboard from './components/Dashboard';
import BusReport from './components/BusReport';
import Login from './components/Login';
import TravelCard from './components/TravelCard';
import TravelCardHub from './components/TravelCardHub';
import ThemeSwitch from './components/ui/ThemeSwitch';
import HomeScreen from './components/HomeScreen';
import FilterBar from './components/FilterBar';
import CatalogAdmin from './components/CatalogAdmin';
import InfoModal from './components/InfoModal';
import HandoverLog from './components/HandoverLog';
import HandoverModal from './components/HandoverModal';
import { useHandoverData } from './hooks/useHandoverData';
import Scoreboard from './components/Scoreboard';
import PendingReviews from './components/PendingReviews';
import AccessRequests from './components/AccessRequests';
import UserManagementHub from './components/UserManagementHub';
import DailyFleetLog from './components/DailyFleetLog';
import CostEstimation from './components/CostEstimation';
import MySubmissions from './components/MySubmissions';
import AccountSettings from './components/AccountSettings';
import { cachedProfile, clearProfileCache } from './data/profile';
import TypeApprovals from './components/TypeApprovals';
import JobOrdersPage from './components/jobs/JobOrdersPage';
import OtherProjectsPage from './components/jobs/OtherProjectsPage';
import ProductionControl from './components/ProductionControl';
import { properName } from './utils/names';
import { isMachineShopLead, seesAllJobLines, viewLines, mayWorkOtherLines } from './data/jobOrders';
import { canReviewCards, isProdMgmt } from './data/roles';
import { workAccess, cardInWorkScope } from './data/projectAccess';
import { isUnitCardProject } from './data/projectUnits';
import { useSubmissionsData } from './hooks/useSubmissionsData';
import { canManageDrawings } from './drawings/permissions';
import TabBar, { TabStage } from './components/ui/TabBar';
// Loaded only when opened, so the CAD and PDF libraries do not slow the tracker.
const DrawingLibrary = lazy(() => import('./drawings/DrawingLibrary'));
const MaintenancePage = lazy(() => import('./components/maintenance/MaintenancePage'));
const StaffDirectory = lazy(() => import('./components/StaffDirectory'));
const MyPerformance = lazy(() => import('./components/MyPerformance'));

// ── Theme helpers ──────────────────────────────────────────────────────────────
function getInitialTheme() {
  const saved = localStorage.getItem('kmc_theme');
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

// ── Sun / Moon icons ───────────────────────────────────────────────────────────
function SunIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <circle cx="12" cy="12" r="5"/>
      <line x1="12" y1="1"  x2="12" y2="3"/>
      <line x1="12" y1="21" x2="12" y2="23"/>
      <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/>
      <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/>
      <line x1="1" y1="12" x2="3" y2="12"/>
      <line x1="21" y1="12" x2="23" y2="12"/>
      <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/>
      <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
    </svg>
  );
}
function MoonIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"/>
    </svg>
  );
}

// ── Date resolution helper ─────────────────────────────────────────────────────
function resolveDateBounds(datePreset, startDate, endDate) {
  const todayDate = new Date();
  const todayStr = todayDate.toISOString().slice(0, 10);
  if (datePreset === 'today') return { startDate: todayStr, endDate: todayStr };
  if (datePreset === 'yesterday') {
    const d = new Date(todayDate); d.setDate(d.getDate() - 1);
    const s = d.toISOString().slice(0, 10);
    return { startDate: s, endDate: s };
  }
  if (datePreset === '7d') {
    const d = new Date(todayDate); d.setDate(d.getDate() - 6);
    return { startDate: d.toISOString().slice(0, 10), endDate: todayStr };
  }
  if (datePreset === '30d') {
    const d = new Date(todayDate); d.setDate(d.getDate() - 29);
    return { startDate: d.toISOString().slice(0, 10), endDate: todayStr };
  }
  if (datePreset === 'custom') return { startDate, endDate };
  return { startDate: null, endDate: null };
}

const FILTERS_KEY = 'kmc_tracker_filters';
const DEFAULT_FILTERS = {
  model: 'ALL',
  project: '',
  line: 'ALL',
  station: '',
  status: 'ALL',
  datePreset: 'all',
  startDate: null,
  endDate: null,
};

const TABS = [
  { id: 'tracker',   label: 'Line Tracker', short: 'Line',   icon: 'tracker' },
  { id: 'report',    label: 'Bus Report',   short: 'Report', icon: 'report' },
  { id: 'dashboard', label: 'Dashboard',    icon: 'dashboard' },
];

function loadSavedFilters() {
  try {
    const saved = JSON.parse(localStorage.getItem(FILTERS_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      // Only known keys, so a stale or hand-edited entry can't break the page.
      const out = { ...DEFAULT_FILTERS };
      for (const k of Object.keys(DEFAULT_FILTERS)) {
        const v = saved[k], d = DEFAULT_FILTERS[k];
        if (d === null ? (v === null || typeof v === 'string') : typeof v === typeof d) out[k] = v;
      }
      return out;
    }
  } catch { /* storage unavailable or corrupt — start with the defaults */ }
  return DEFAULT_FILTERS;
}

function saveFilters(filters) {
  try { localStorage.setItem(FILTERS_KEY, JSON.stringify(filters)); } catch { /* private mode / full */ }
}

export default function App() {
  // A remembered login only counts while its server session is still valid;
  // otherwise (expired, or from before sessions existed) sign in again.
  const [authed,     setAuthed]     = useState(() => localStorage.getItem('kmc_auth') === 'true' && !!getSession());
  const [role,       setRole]       = useState(() => localStorage.getItem('kmc_role') || 'user');
  const [ncrDomain,  setNcrDomain]  = useState(() => localStorage.getItem('kmc_ncr_domain') || null);
  const [mode,   setMode]   = useState(() => localStorage.getItem('kmc_landing') || 'home'); // 'home' | 'travelcard' | 'tracker' | 'scoreboard'
  // True only for dedicated single-module logins (e.g. dpn.kmc) that skip HomeScreen —
  // distinct from `mode` because an admin/general user can also navigate into the
  // scoreboard from HomeScreen and should keep their way back.
  const [landingOnly, setLandingOnly] = useState(() => !!localStorage.getItem('kmc_landing'));
  const [view,   setView]   = useState('tracker');
  // Tracker filters (project, model, line, station, status, dates) are remembered
  // on this machine, so the tracker reopens exactly as it was left.
  const [filters, setFilters] = useState(loadSavedFilters);
  useEffect(() => { saveFilters(filters); }, [filters]);
  const [theme,  setTheme]  = useState(getInitialTheme);
  const [menuOpen, setMenuOpen] = useState(false);

  const { isMobile, isTablet } = useBreakpoint();

  // systemadmin sees every feature (developed + in-development); useradmin
  // keeps the same catalog-editing rights the old single "admin" role had,
  // but only sees developed modules on the home screen for now.
  const canEditCatalog = role === 'systemadmin' || role === 'useradmin';

  // "Open this account in User Management" link from a password-help email:
  // /?manage=<username>. Opens after sign-in, for admins only.
  const [manageUser, setManageUser] = useState(() => {
    try { const q = new URLSearchParams(window.location.search); return q.has('manage') ? q.get('manage') : null; }
    catch { return null; }
  });
  useEffect(() => {
    if (!authed || manageUser === null) return;
    try { window.history.replaceState(null, '', window.location.pathname); } catch { /* ignore */ }
    if (canEditCatalog) setMode('user-management');
    else setManageUser(null);
  }, [authed, manageUser, canEditCatalog]);

  const [tcPrefill, setTcPrefill] = useState(null);
  // Travel Card hub view to open on ("jobs": My job orders from the home tile).
  const [tcView, setTcView] = useState('');
  const [editingSubmission, setEditingSubmission] = useState(null);
  const { submissions: allCards, editSubmission: saveSubmissionEdit } = useSubmissionsData();

  const toggleTheme = useCallback(() => {
    setTheme(t => t === 'dark' ? 'light' : 'dark');
  }, []);

  // Sync theme to DOM + localStorage
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('kmc_theme', theme);
  }, [theme]);

  const {
    buses,
    allRows,
    loading,
    error,
    lastUpdated,
    refresh,
  } = useSheetData();

  const { stationTimes, loading: timesLoading } = useStationTimes();

  // Shared catalog — drives travel-card dropdowns AND the bus tracker so admin
  // edits to lines/stations/projects reflect everywhere.
  const { catalog, loaded: catalogLoaded, saveCatalog, saving: catalogSaving, listCatalogBackups, restoreCatalogBackup, refreshCatalog } = useCatalog();
  const [adminOpen, setAdminOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);

  // Resolve date bounds from active preset
  const dateBounds = useMemo(
    () => resolveDateBounds(filters.datePreset, filters.startDate, filters.endDate),
    [filters.datePreset, filters.startDate, filters.endDate]
  );

  // Distinct project names for the filter dropdown: union of catalog projects
  // (active) and any projects present in historical data (so legacy projects
  // stay filterable even after they're archived/removed from the catalog).
  const allProjects = useMemo(() => {
    const set = new Set(allRows.map(r => r.project).filter(Boolean));
    (catalog.projects || []).filter(isActive).forEach(p => p.name && set.add(p.name));
    return [...set].sort();
  }, [allRows, catalog.projects]);

  // Resolve the selected project to its catalog entry (for legacy-station
  // visibility in the tracker). Falls back to a bare name when only data-derived.
  const selectedProject = useMemo(() => {
    if (!filters.project) return null;
    return (catalog.projects || []).find(p => p.name === filters.project)
      || { name: filters.project };
  }, [filters.project, catalog.projects]);

  // All rows filtered by date + model + project (used for Dashboard metrics)
  const filteredRows = useMemo(() => {
    let rows = filterByDateRange(allRows, dateBounds.startDate, dateBounds.endDate);
    if (filters.model !== 'ALL') {
      rows = rows.filter(r => r.model?.toUpperCase().includes(filters.model));
    }
    if (filters.project) {
      // A bus belongs to a project if its card says so OR its VIN is on the
      // project's registered fleet (Catalog Admin → Vehicles), so buses filed
      // before/without a project name still filter correctly.
      const fleet = (catalog.projectVins || {})[filters.project] || [];
      rows = rows.filter(r => matchesProject(r, filters.project, fleet, normVin));
    }
    return rows;
  }, [allRows, dateBounds, filters.model, filters.project, catalog.projectVins]);

  // Latest bus positions after all filters applied
  const filteredBuses = useMemo(() => {
    const map = {};
    for (const row of filteredRows) {
      const ts = new Date(row.rawTimestamp || 0).getTime() || 0;
      if (!map[row.vin] || ts >= map[row.vin].ts) {
        map[row.vin] = { ...row, ts };
      }
    }
    let result = Object.values(map)
      .map(entry => {
        const station = lookupStation(entry.stationCode);
        return station ? { ...entry, station } : null;
      })
      .filter(Boolean);

    if (filters.line !== 'ALL') {
      result = result.filter(b => b.station?.line === filters.line);
    }
    if (filters.station) {
      result = result.filter(b => b.stationCode === filters.station);
    }
    if (filters.status !== 'ALL') {
      result = result.filter(b => matchesStatus(b, filters.status));
    }
    return result;
  }, [filteredRows, filters.line, filters.station, filters.status]);

  // The rows behind the Dashboard's numbers follow EVERY filter (line, station
  // and status too) — before, only date / model / project reached it, so the
  // Line, Station and Status filters changed the bus list but not the metrics.
  const dashboardRows = useMemo(() => {
    let rows = filteredRows;
    if (filters.line !== 'ALL') rows = rows.filter(r => lookupStation(r.stationCode)?.line === filters.line);
    if (filters.station) rows = rows.filter(r => r.stationCode === filters.station);
    if (filters.status !== 'ALL') rows = rows.filter(r => matchesStatus(r, filters.status));
    return rows;
  }, [filteredRows, filters.line, filters.station, filters.status]);

  // Current user info (set by Login from dynamic user record, and by Settings)
  // Capital letters, as every name is shown (mock and test accounts excepted).
  const currentUserName  = properName(localStorage.getItem('kmc_user_fullname') || '', localStorage.getItem('kmc_username') || '') || null;
  const [, refreshProfile] = useState(0);   // re-read name/photo after Settings saves
  const myPhoto = cachedProfile().photo;

  // Role-specific access assignments (set by Login from dynamic user record)
  const assignedStation  = localStorage.getItem('kmc_assigned_station') || null;
  const assignedStations = (() => { try { return JSON.parse(localStorage.getItem('kmc_assigned_stations') || 'null'); } catch { return null; } })();
  const assignedLines    = (() => { try { return JSON.parse(localStorage.getItem('kmc_assigned_lines') || 'null'); } catch { return null; } })();
  // Admin-controlled Bus Tracker module access (User Management). Missing
  // key (e.g. never logged in through the new Login flow yet) defaults to
  // allowed, matching the server-side default.
  const trackerSwitch = localStorage.getItem('kmc_can_access_tracker') !== 'false';

  // Supplementary roles on top of the primary `role` (e.g. a supervisor
  // who's also a Cost Estimations Engineer) — additive only, does not
  // change what `role` itself gates elsewhere in the app.
  const roles = (() => { try { return JSON.parse(localStorage.getItem('kmc_roles') || '[]'); } catch { return []; } })();
  const username = localStorage.getItem('kmc_username') || '';
  // Buses, other projects (chargers, cabinets...) or both: see projectAccess.js.
  // Someone on other projects only gets no Bus Tracker and no bus work.
  const work = workAccess(role, roles);
  const canAccessTracker = trackerSwitch && work.buses;
  const hasCeeAccess = role === 'systemadmin' || role === 'cee' || roles.includes('cee');
  // Type Approvals (VIN register): an additional role, like CEE. The server checks it too.
  const hasTypeApproval = role === 'systemadmin' || role === 'useradmin' || roles.includes('typeapproval');
  // Machine Shop job orders: its supervisors/managers and admins (see isMachineShopLead).
  // Admins, directors and supervisors/managers over more than one line see every line's job orders.
  const myStations = assignedStations || (assignedStation ? [assignedStation] : []);
  const seesAllLines = seesAllJobLines(role, myStations, assignedLines);
  const hasJobOrders = seesAllLines || isMachineShopLead(role, assignedStations, assignedLines);
  // Lines that take job orders (Machine Shop, Paint Shop, Parts Making) this person works on.
  const jobLines = viewLines(role, myStations, assignedLines);
  const isAdminRole = role === 'systemadmin' || role === 'useradmin';
  // Other (non-bus) projects: admins and the supervisors, managers and directors of those lines.
  const hasOtherProjects = isAdminRole || seesAllLines || (['supervisor', 'manager', 'director'].includes(role) && (jobLines.length > 0 || work.projects));
  // My job orders: anyone on those lines (and admins).
  const hasMyJobs = isAdminRole || jobLines.length > 0 || roles.includes('otherlines');
  // Work on another line (bus tasks, Travel Cards, job orders): see mayWorkOtherLines.
  const canPickLine = mayWorkOtherLines(role, roles);
  // Production Management: DPN Scoreboard, Shop Floor and Card Activity on every line.
  const prodMgmt = isProdMgmt(role, roles);
  // Shop floor: everyone who supervises, and Production Management.
  const hasShopFloor = prodMgmt || ['supervisor', 'manager', 'director', 'systemadmin', 'useradmin'].includes(role);
  const canManageStaff = role === 'systemadmin' || role === 'useradmin';
  // Cards and reviews (formerly Card Activity): the people who review Travel Cards.
  const reviewsCards = prodMgmt || ['supervisor', 'manager', 'systemadmin'].includes(role);
  // Production Control: running clocks, cards and reviews, station reports in one place.
  const hasProductionControl = hasShopFloor || reviewsCards;

  // Belt-and-braces: bounce back home if tracker access is off, even if
  // `mode` somehow got set to 'tracker' some other way (e.g. stale state).
  useEffect(() => {
    if (mode === 'tracker' && !canAccessTracker) setMode('home');
  }, [mode, canAccessTracker]);

  useEffect(() => {
    if (mode === 'cost-estimation' && !hasCeeAccess) setMode('home');
    if (mode === 'type-approvals' && !hasTypeApproval) setMode('home');
    if (mode === 'shop-floor' && !hasProductionControl) setMode('home');
  }, [mode, hasCeeAccess, hasTypeApproval, hasProductionControl]);

  const handleLogout = () => {
    clearSession();
    localStorage.removeItem('kmc_auth');
    localStorage.removeItem('kmc_role');
    localStorage.removeItem('kmc_ncr_domain');
    localStorage.removeItem('kmc_landing');
    clearProfileCache();   // name, email, phone, photo
    localStorage.removeItem('kmc_assigned_station');
    localStorage.removeItem('kmc_assigned_stations');
    localStorage.removeItem('kmc_assigned_lines');
    localStorage.removeItem('kmc_can_access_tracker');
    localStorage.removeItem('kmc_roles');
    localStorage.removeItem('kmc_username');
    setRole('user');
    setNcrDomain(null);
    setAuthed(false);
    setMode('home');
    setLandingOnly(false);
  };

  const logo = theme === 'dark' ? '/kmc logo 2.png' : '/kmc logo.png';

  // Work waiting, shown as counts on the home screen. "To review" uses the same
  // scope as the Pending Reviews page.
  // Sign-up requests waiting, for the badge on User Management (admins only).
  const pendingAccess = usePendingAccessCount(authed && role === 'systemadmin');
  const homeCounts = {
    accessRequests: pendingAccess,
    openTasks: localOpenTaskCount(username),
    toReview: allCards.filter(c => ['pending_review', 'pending', 'rejected', ''].includes(c.approvalStatus)).filter(c => {
      if (!cardInWorkScope(c, work)) return false;
      if (isUnitCardProject(c.project)) return true;
      if (role === 'supervisor' && assignedStations?.length) return assignedStations.some(s => sameStationCode(s, c.stationCode));
      if (role === 'manager' && assignedLines?.length) return assignedLines.includes(stationLineOf(c.stationCode));
      return true;
    }).length,
    awaitingReview: currentUserName ? allCards.filter(c => c.submittedBy === currentUserName && c.approvalStatus === 'pending_review').length : 0,
  };

  if (!authed) return <Login onLogin={(r, d, landing) => { setRole(r || 'user'); setNcrDomain(d || null); setAuthed(true); setMode(landing || 'home'); setLandingOnly(!!landing); }} theme={theme} toggleTheme={toggleTheme} />;

  if (mode === 'home') return (
    <HomeScreen
      theme={theme}
      toggleTheme={toggleTheme}
      onLogout={handleLogout}
      onSelectSettings={() => setMode('settings')}
      userName={currentUserName}
      username={username}
      userPhoto={myPhoto}
      onSelectTravelCard={() => { setTcView(''); setMode('travelcard'); }}
      onSelectTracker={() => setMode('tracker')}
      onSelectHandover={() => setMode('handover')}
      onSelectScoreboard={() => setMode('scoreboard')}
      onSelectPendingReviews={() => setMode('pending-reviews')}
      onSelectAccessRequests={() => setMode('access-requests')}
      onSelectUserManagement={() => setMode('user-management')}
      onSelectDailyFleetLog={work.buses ? () => setMode('daily-fleet-log') : null}
      onSelectCostEstimation={() => setMode('cost-estimation')}
      onSelectMySubmissions={() => setMode('my-submissions')}
      onSelectTypeApprovals={hasTypeApproval ? () => setMode('type-approvals') : null}
      onSelectJobOrders={hasJobOrders ? () => setMode('job-orders') : null}
      onSelectShopFloor={hasProductionControl ? () => setMode('shop-floor') : null}
      isProdMgmt={prodMgmt}
      onSelectDrawings={canManageDrawings(role, roles) ? () => setMode('drawings') : null}
      onSelectMaintenance={() => setMode('maintenance')}
      onSelectPerformance={() => setMode('performance')}
      onSelectStaffList={canManageStaff ? () => setMode('staff-list') : null}
      onSelectOtherProjects={hasOtherProjects ? () => setMode('other-projects') : null}
      onSelectMyJobs={hasMyJobs ? () => { setTcView('jobs'); setMode('travelcard'); } : null}
      role={role}
      canAccessTracker={canAccessTracker}
      hasCeeAccess={hasCeeAccess}
      counts={homeCounts}
    />
  );

  if (mode === 'settings') return (
    <AccountSettings theme={theme} onToggleTheme={toggleTheme} username={username} role={role}
      onSaved={() => refreshProfile(n => n + 1)} onBack={() => setMode('home')} />
  );

  if (mode === 'type-approvals') return (
    <TypeApprovals catalog={catalog} refreshCatalog={refreshCatalog} onBack={() => setMode('home')} />
  );

  // Open to anyone who reaches it; changes are refused unless Machine Shop supervisor/admin.
  if (mode === 'job-orders') return (
    <JobOrdersPage catalog={catalog} onBack={() => setMode('home')} />
  );

  if (mode === 'other-projects') return (
    <OtherProjectsPage catalog={catalog} saveCatalog={saveCatalog} canEditCatalog={canEditCatalog} currentUserName={currentUserName || ''} onBack={() => setMode('home')} role={role} theme={theme}
      canApprove={canReviewCards(role) && work.projects} leadsProjects={work.projects && ['supervisor', 'manager', 'director'].includes(role)} />
  );

  if (mode === 'drawings' && canManageDrawings(role, roles)) return (
    <Suspense fallback={<p style={{ padding: 24 }}>Loading station drawings…</p>}>
      <DrawingLibrary catalog={catalog} onBack={() => setMode('home')} theme={theme} onToggleTheme={toggleTheme} userName={username} />
    </Suspense>
  );

  // Everyone can ask for a repair; the other tabs depend on the maintenance roles.
  if (mode === 'staff-list' && role === 'systemadmin') return (
    <UserManagementHub theme={theme} onToggleTheme={toggleTheme} role={role} username={username} fullName={currentUserName || ''} initialTab="staff" onBack={() => setMode('home')} />
  );

  if (mode === 'staff-list' && canManageStaff) return (
    <Suspense fallback={<p style={{ padding: 24 }}>Loading staff list…</p>}>
      <StaffDirectory onBack={() => setMode('home')} theme={theme} onToggleTheme={toggleTheme} />
    </Suspense>
  );

  if (mode === 'performance') return (
    <Suspense fallback={<p style={{ padding: 24 }}>Loading…</p>}>
      <MyPerformance onBack={() => setMode('home')} theme={theme} onToggleTheme={toggleTheme} role={role} username={username} fullName={currentUserName || ''} />
    </Suspense>
  );

  if (mode === 'maintenance') return (
    <Suspense fallback={<p style={{ padding: 24 }}>Loading maintenance…</p>}>
      <MaintenancePage role={role} roles={roles} username={username} onBack={() => setMode('home')} theme={theme} onToggleTheme={toggleTheme} />
    </Suspense>
  );

  // Shop Floor and Card Activity are one page now: Production Control.
  if ((mode === 'shop-floor' || mode === 'pending-reviews') && hasProductionControl) return (
    <ProductionControl theme={theme} onToggleTheme={toggleTheme} role={role} isProdMgmt={prodMgmt} canReview={reviewsCards}
      shopRole={prodMgmt && !canReviewCards(role) ? 'prodmgmt' : role} assignedStations={assignedStations} assignedLines={assignedLines}
      currentUserName={currentUserName} catalog={catalogLoaded ? catalog : null} initialTab={mode === 'pending-reviews' ? 'cards' : 'live'} work={work}
      onBack={() => setMode('home')} />
  );

  // System admin: access requests, staff list and performance are tabs of User Management.
  if (mode === 'access-requests') return (
    role === 'systemadmin'
      ? <UserManagementHub theme={theme} onToggleTheme={toggleTheme} role={role} username={username} fullName={currentUserName || ''} initialTab="requests" onBack={() => setMode('home')} />
      : <AccessRequests theme={theme} onToggleTheme={toggleTheme} role={role} onBack={() => setMode('home')} />
  );

  if (mode === 'cost-estimation') return (
    <CostEstimation theme={theme} onBack={() => setMode('home')} />
  );

  if (mode === 'user-management') return (
    <UserManagementHub theme={theme} onToggleTheme={toggleTheme} role={role} username={username} fullName={currentUserName || ''}
      initialUsername={manageUser} onBack={() => { setManageUser(null); setMode('home'); }} />
  );

  if (mode === 'daily-fleet-log') return (
    <DailyFleetLog theme={theme} currentUserName={currentUserName} onBack={() => setMode('home')} />
  );

  if (mode === 'pending-reviews') return (
    <PendingReviews
      theme={theme}
      onToggleTheme={toggleTheme}
      role={role}
      isProdMgmt={prodMgmt}
      onBack={() => setMode('home')}
      assignedStations={assignedStations}
      assignedLines={assignedLines}
      currentUserName={currentUserName}
      catalog={catalog}
    />
  );

  if (mode === 'my-submissions') return (
    <MySubmissions
      theme={theme}
      onToggleTheme={toggleTheme}
      currentUserName={currentUserName}
      onBack={() => setMode('home')}
      onEdit={(submission) => { setEditingSubmission(submission); setMode('travelcard'); }}
    />
  );


  if (mode === 'travelcard') return (
    <div className="kmc-page" style={{ fontFamily: "'Inter', system-ui, sans-serif" }}>
      <style>{`
        .tc-header {
          border-bottom: 1px solid var(--header-border);
          padding: 0 clamp(14px, 4vw, 32px);
          display: flex;
          align-items: center;
          height: 64;
          position: sticky;
          top: 0;
          background: var(--header-bg);
          backdrop-filter: blur(14px);
          -webkit-backdrop-filter: blur(14px);
          z-index: 100;
          gap: clamp(8px, 2vw, 16px);
        }
        .tc-btn {
          background: transparent;
          border: 1px solid var(--border-subtle);
          color: var(--text-muted);
          border-radius: 6px;
          padding: 6px 12px;
          font-size: 11px;
          font-weight: 600;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          cursor: pointer;
          font-family: 'Inter', system-ui, sans-serif;
          display: flex;
          align-items: center;
          gap: 6px;
          white-space: nowrap;
          flex-shrink: 0;
        }
        .tc-btn.accent { border-color: var(--accent-border); }
        .tc-title {
          font-size: 13px;
          font-weight: 700;
          letter-spacing: 0.06em;
          color: var(--text-heading);

          white-space: nowrap;
        }
        @media (max-width: 560px) {
          .tc-title { display: none; }
          .tc-logo { height: 30px !important; }
          .tc-btn { padding: 6px 9px; }
          .tc-btn .tc-label { display: none; }
        }
      `}</style>
      <header className="tc-header" style={{ height: 64 }}>
        <button className="tc-btn" onClick={() => { setEditingSubmission(null); setMode('home'); }}>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path d="M19 12H5M12 5l-7 7 7 7"/>
          </svg>
          <span className="tc-label">Home</span>
        </button>
        <img className="tc-logo" src={theme === 'dark' ? '/kmc logo 2.png' : '/kmc logo.png'} alt="KMC" style={{ height: 36, width: 'auto', objectFit: 'contain' }} />
        <div className="tc-title">{editingSubmission ? 'Edit Travel Card' : 'Travel Card'}</div>
        <div style={{ flex: 1 }} />
        {canEditCatalog && (
          <button className="tc-btn accent" onClick={() => setAdminOpen(true)}>
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M12 2l2.4 4.8L20 8l-4 3.9.9 5.6L12 15l-4.9 2.5L8 11.9 4 8l5.6-1.2z"/>
            </svg>
            <span className="tc-label">Edit Catalog</span>
          </button>
        )}
        <button className="tc-btn" onClick={() => setInfoOpen(true)} title="About this module">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
            <circle cx="12" cy="12" r="9.5" />
            <circle cx="12" cy="7.5" r="0.6" fill="currentColor" stroke="currentColor" strokeWidth="1.6" />
            <line x1="12" y1="11" x2="12" y2="17" strokeWidth="2.8" />
          </svg>
          <span className="tc-label">Info</span>
        </button>
        <ThemeSwitch theme={theme} onToggle={toggleTheme} />
        <button className="tc-btn accent" onClick={handleLogout}>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9"/>
          </svg>
          <span className="tc-label">Sign Out</span>
        </button>
      </header>
      <main style={{ padding: 'clamp(18px, 4vw, 28px) clamp(14px, 4vw, 32px)', maxWidth: 1440, margin: '0 auto' }}>
        {/* Home of the Travel Card: Start/End tasks + dashboard, or the legacy
            form. Opening a card from the tracker or My Submissions goes straight
            to the form. */}
        <TravelCardHub
          username={username}
          currentUserName={currentUserName}
          catalog={catalog}
          catalogLoaded={catalogLoaded}
          onRefreshCatalog={refreshCatalog}
          lockedCodes={(assignedStations && assignedStations.length) ? assignedStations : (assignedStation ? [assignedStation] : [])}
          canPickLine={canPickLine}
          work={work}
          canApprove={canReviewCards(role) && work.projects}
          editSubmission={editingSubmission}
          onEditSubmit={saveSubmissionEdit}
          initialView={editingSubmission && isUnitCardProject(editingSubmission.project) ? 'unit-edit' : editingSubmission || tcPrefill ? 'legacy' : tcView || 'home'}
          onHome={() => { setTcPrefill(null); setEditingSubmission(null); setTcView(''); }}
          renderLegacy={({ taskPrefill = null, onCardSubmitted = null, onExit = null, onLegacyJobs = null, unit = false, unitRuns = [] } = {}) => (
            <TravelCard
              key={`${unit ? 'unit-' : ''}${taskPrefill ? taskPrefill.taskId : 'legacy'}`}
              unitMode={unit}
              unitRuns={unitRuns}
              prefillVin={tcPrefill?.vin ?? ''}
              prefillModel={tcPrefill?.model ?? ''}
              prefillStation={tcPrefill?.stationCode ?? ''}
              lockedStation={assignedStation}
              lockedStations={assignedStations}
              canPickLine={canPickLine}
              currentUserName={currentUserName}
              onReset={() => { setTcPrefill(null); setEditingSubmission(null); }}
              onSubmitSuccess={refresh}
              theme={theme}
              role={role}
              catalog={catalog}
              editSubmission={editingSubmission}
              onEditSubmit={saveSubmissionEdit}
              taskPrefill={taskPrefill}
              onCardSubmitted={onCardSubmitted}
              onExit={onExit}
              onLegacyJobs={onLegacyJobs}
            />
          )}
        />
      </main>
      {adminOpen && canEditCatalog && (
        <CatalogAdmin
          catalog={catalog}
          catalogLoaded={catalogLoaded}
          saveCatalog={saveCatalog}
          saving={catalogSaving}
          listCatalogBackups={listCatalogBackups}
          restoreCatalogBackup={restoreCatalogBackup}
          role={role}
          initialTab="Travel Card"
          onClose={() => setAdminOpen(false)}
        />
      )}
      {infoOpen && <InfoModal mode="travelcard" onClose={() => setInfoOpen(false)} />}
    </div>
  );

  if (mode === 'handover') return (
    <HandoverStandalone
      role={role}
      theme={theme}
      toggleTheme={toggleTheme}
      onHome={() => setMode('home')}
    />
  );

  if (mode === 'scoreboard') return (
    <ScoreboardStandalone
      onHome={() => setMode('home')}
      onLogout={handleLogout}
      hideHome={landingOnly}
    />
  );

  // Anything past this point is the Bus Tracker (the only remaining mode) —
  // guarded by the useEffect above too, not just by hiding the HomeScreen
  // card, in case mode was ever set some other way.
  if (mode === 'tracker' && !canAccessTracker) return null;

  return (
    <div style={{
      minHeight: '100vh',
      background: 'transparent',
      color: 'var(--text-primary)',
      fontFamily: "'Inter', system-ui, sans-serif",
      transition: 'background 0.25s ease, color 0.25s ease',
    }}>
      <style>{`
        .nav-btn {
          position: relative;
          background: transparent;
          border: none;
          color: var(--nav-color);
          padding: 6px 20px;
          font-size: 13px;
          font-weight: 600;
          letter-spacing: 0.04em;

          cursor: pointer;
          font-family: 'Inter', system-ui, sans-serif;
          transition: color 0.2s;
          height: 100%;
        }
        .nav-btn::after {
          content: '';
          position: absolute;
          bottom: 0;
          left: 20px;
          right: 20px;
          height: 2px;
          background: var(--accent);
          transform: scaleX(0);
          transition: transform 0.2s;
        }
        .nav-btn.active { color: var(--nav-active); }
        .nav-btn.active::after { transform: scaleX(1); }
        .nav-btn:hover { color: var(--nav-hover); }

        .icon-btn {
          background: transparent;
          border: 1px solid var(--border-subtle);
          color: var(--text-muted);
          border-radius: 6px;
          font-size: 11px;
          font-weight: 500;
          cursor: pointer;
          font-family: 'Inter', system-ui, sans-serif;
          letter-spacing: 0.03em;
          text-transform: uppercase;
          transition: all 0.15s;
          display: flex;
          align-items: center;
          gap: 6px;
          padding: 5px 12px;
        }
        .icon-btn:hover {
          border-color: var(--accent-border);
          color: var(--accent);
        }

        .loading-spinner {
          width: 14px; height: 14px;
          border: 2px solid var(--accent-alpha);
          border-top-color: var(--accent);
          border-radius: 50%;
          animation: spin 0.8s linear infinite;
          display: inline-block;
        }
        @keyframes spin { to { transform: rotate(360deg); } }

        .pulse-dot {
          width: 6px; height: 6px;
          background: var(--accent);
          border-radius: 50%;
          animation: pulse 2s ease-in-out infinite;
        }
        @keyframes pulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50%       { opacity: 0.4; transform: scale(0.7); }
        }

        @keyframes loadbar {
          0%   { transform: translateX(-100%); }
          100% { transform: translateX(350%); }
        }

        /* Mobile hamburger lines */
        .hamburger { display: flex; flex-direction: column; gap: 4px; cursor: pointer; padding: 4px; }
        .hamburger span { display: block; width: 20px; height: 2px; background: var(--text-secondary); border-radius: 2px; transition: all 0.25s; }
        .hamburger.open span:nth-child(1) { transform: rotate(45deg) translate(4px, 4px); }
        .hamburger.open span:nth-child(2) { opacity: 0; }
        .hamburger.open span:nth-child(3) { transform: rotate(-45deg) translate(4px, -4px); }

        /* Mobile drawer nav button */
        .drawer-nav-btn {
          display: flex; align-items: center; gap: 12px;
          padding: 16px 24px;
          font-size: 16px; font-weight: 600;
          letter-spacing: 0;
          color: var(--nav-color);
          background: transparent; border: none;
          width: 100%; text-align: left;
          cursor: pointer;
          font-family: 'Inter', system-ui, sans-serif;
          border-bottom: 1px solid var(--border);
          transition: color 0.15s, background 0.15s;
        }
        .drawer-nav-btn.active { color: var(--nav-active); background: var(--bg-surface-2); }
        .drawer-nav-btn:hover  { color: var(--nav-hover); }

        /* Condensed right controls on tablet */
        @media (max-width: 1023px) {
          .icon-btn .btn-label { display: none; }
          .icon-btn { padding: 5px 8px !important; }
        }
      `}</style>

      {/* ── Mobile Nav Drawer ── */}
      <div className={`mobile-nav-drawer ${menuOpen ? 'open' : ''}`}>
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '16px 20px', borderBottom: '1px solid var(--border)',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <img src={logo} alt="KMC" style={{ height: 34, width: 'auto', objectFit: 'contain' }} />
            <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0', color: 'var(--text-heading)', lineHeight: 1.25 }}>
              Production<br />Tracker
            </div>
          </div>
          <button
            onClick={() => setMenuOpen(false)}
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 8, fontSize: 20, lineHeight: 1 }}
          >
            ✕
          </button>
        </div>

        <nav style={{ flex: 1, overflowY: 'auto' }}>
          <button
            onClick={() => { setMode('home'); setMenuOpen(false); }}
            className="drawer-nav-btn"
          >
            ← Home
          </button>
          <button
            onClick={() => { setInfoOpen(true); setMenuOpen(false); }}
            className="drawer-nav-btn"
          >
            ⓘ Info
          </button>
        </nav>

        <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 10, borderTop: '1px solid var(--border)' }}>
          {/* Sync status */}
          {loading ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div className="loading-spinner" />
              <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: "'Inter', system-ui, sans-serif" }}>Syncing…</span>
            </div>
          ) : lastUpdated ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div className="pulse-dot" />
              <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: "'Inter', system-ui, sans-serif" }}>
                Updated {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            </div>
          ) : null}
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="icon-btn" onClick={() => { refresh(); setMenuOpen(false); }} style={{ flex: 1, justifyContent: 'center' }}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M23 4v6h-6M1 20v-6h6"/>
                <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"/>
              </svg>
              Refresh
            </button>
            <button className="icon-btn" onClick={toggleTheme} style={{ flex: 1, justifyContent: 'center' }}>
              {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
            <button className="icon-btn" onClick={() => { handleLogout(); setMenuOpen(false); }} style={{ flex: 1, justifyContent: 'center', borderColor: 'var(--accent-border)' }}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9"/>
              </svg>
              Out
            </button>
          </div>
        </div>
      </div>

      {/* ── Header ── */}
      <header className="app-header" style={{
        borderBottom: '1px solid var(--header-border)',
        padding: '0 32px',
        display: 'flex',
        alignItems: 'stretch',
        height: 68,
        position: 'sticky',
        top: 0,
        background: 'var(--header-bg)',
        backdropFilter: 'blur(14px)',
        WebkitBackdropFilter: 'blur(14px)',
        zIndex: 100,
        transition: 'background 0.25s ease, border-color 0.25s ease',
      }}>
        {/* Logo + brand */}
        <div className="app-header-brand" style={{
          display: 'flex', alignItems: 'center', gap: 12,
          marginRight: 40,
          borderRight: '1px solid var(--header-border)',
          paddingRight: 32,
        }}>
          <img src={logo} alt="KMC" style={{ height: isMobile ? 32 : 40, width: 'auto', objectFit: 'contain' }} />
          {!isMobile && (
            <div style={{
              fontFamily: "'Inter', system-ui, sans-serif",
              fontSize: 13, fontWeight: 700,
              letterSpacing: '0.06em',
              color: 'var(--text-heading)',

              lineHeight: 1.25,
            }}>
              Production<br />Tracker
            </div>
          )}
        </div>

        {/* Desktop/Tablet Nav */}
        <nav className="app-header-nav" style={{ display: 'flex', alignItems: 'stretch' }}>
          <button
            onClick={() => setMode('home')}
            className="nav-btn"
            style={isTablet ? { padding: '6px 12px', fontSize: 11 } : {}}
          >
            ← Home
          </button>
        </nav>

        <div style={{ flex: 1 }} />

        {/* Mobile row: hamburger on the right */}
        <div className="app-mobile-row" style={{
          display: 'none', alignItems: 'center', gap: 8, marginLeft: 'auto',
        }}>
          {/* Sync dot on mobile */}
          {loading ? (
            <div className="loading-spinner" />
          ) : lastUpdated ? (
            <div className="pulse-dot" />
          ) : null}
          <button
            onClick={toggleTheme}
            className="icon-btn"
            style={{ padding: '6px 8px' }}
            title="Toggle theme"
          >
            {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
          </button>
          <button
            onClick={() => setMenuOpen(o => !o)}
            className={`hamburger ${menuOpen ? 'open' : ''}`}
            aria-label="Open menu"
            style={{ background: 'none', border: 'none', padding: 8 }}
          >
            <span /><span /><span />
          </button>
        </div>

        {/* Desktop right controls */}
        <div className="app-header-controls" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>

          {/* Station estimates badge */}
          {!isMobile && !isTablet && (timesLoading ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <div style={{ width: 5, height: 5, borderRadius: '50%', background: 'var(--border-medium)' }} />
              <span style={{ fontSize: 9, color: 'var(--text-dim)', fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: '0.06em' }}>
                ESTIMATES…
              </span>
            </div>
          ) : Object.keys(stationTimes).length > 0 ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <div style={{ width: 5, height: 5, borderRadius: '50%', background: 'var(--success-color)' }} />
              <span style={{ fontSize: 9, color: 'var(--text-dim)', fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: '0.06em' }}>
                {Object.keys(stationTimes).length} ESTIMATES
              </span>
            </div>
          ) : null)}

          {/* Sync status */}
          {loading ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div className="loading-spinner" />
              {!isTablet && <span style={{ fontSize: 10, color: 'var(--text-muted)', fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: '0.06em' }}>SYNCING</span>}
            </div>
          ) : lastUpdated ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div className="pulse-dot" />
              {!isTablet && <span style={{ fontSize: 10, color: 'var(--text-muted)', fontFamily: "'Inter', system-ui, sans-serif", letterSpacing: '0.06em' }}>
                {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>}
            </div>
          ) : null}

          {canEditCatalog && (
            <button className="icon-btn" onClick={() => setAdminOpen(true)} style={{ borderColor: 'var(--accent-border)' }} title="Edit catalog">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M12 2l2.4 4.8L20 8l-4 3.9.9 5.6L12 15l-4.9 2.5L8 11.9 4 8l5.6-1.2z"/>
              </svg>
              <span className="btn-label">Catalog</span>
            </button>
          )}

          <button className="icon-btn" onClick={refresh} title="Refresh data">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M23 4v6h-6M1 20v-6h6"/>
              <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"/>
            </svg>
            <span className="btn-label">Refresh</span>
          </button>

          <button className="icon-btn" onClick={() => setInfoOpen(true)} title="About this module">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <circle cx="12" cy="12" r="9.5" />
              <circle cx="12" cy="7.5" r="0.6" fill="currentColor" stroke="currentColor" strokeWidth="1.6" />
              <line x1="12" y1="11" x2="12" y2="17" strokeWidth="2.8" />
            </svg>
            <span className="btn-label">Info</span>
          </button>

          <ThemeSwitch theme={theme} onToggle={toggleTheme} />

          <button className="icon-btn" onClick={handleLogout} style={{ borderColor: 'var(--accent-border)' }} title="Sign out">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9"/>
            </svg>
            <span className="btn-label">Sign Out</span>
          </button>
        </div>
      </header>

      <TabBar tabs={TABS} value={view} onChange={setView} label="Bus tracker sections" className="tb-page" />

      {/* ── Main ── */}
      <main className="app-main" style={{ padding: '28px 32px', maxWidth: 1440, margin: '0 auto' }}>

        {error && (
          <div style={{
            background: 'var(--accent-alpha)',
            border: '1px solid var(--accent-border)',
            borderLeft: '3px solid var(--accent)',
            borderRadius: '0 4px 4px 0',
            padding: '11px 16px',
            marginBottom: 22,
            fontSize: 12,
            color: 'var(--accent-text)',
            fontFamily: "'Inter', system-ui, sans-serif",
            letterSpacing: '0.04em',
          }}>
            {error}
          </div>
        )}

        {/* Filter bar — all views */}
        <FilterBar
          filters={filters}
          onChange={setFilters}
          busCount={filteredBuses.length}
          totalBusCount={buses.length}
          projects={allProjects}
          selectedProject={selectedProject}
          theme={theme}
        />

        <TabStage tabKey={view} index={TABS.findIndex(t => t.id === view)}>
        {/* Tracker legend — desktop/tablet only */}
        {view === 'tracker' && !isMobile && (
          <div style={{ display: 'flex', gap: 20, alignItems: 'center', marginBottom: 18, marginTop: -10 }}>
            {[
              { dot: 'var(--border-medium)', label: 'Station' },
              { dot: 'var(--success-color)', label: 'QA Gate' },
            ].map(item => (
              <div key={item.label} style={{
                display: 'flex', alignItems: 'center', gap: 6,
                fontSize: 10, color: 'var(--text-dim)',
                fontFamily: "'Inter', system-ui, sans-serif",
                letterSpacing: '0.06em', textTransform: 'uppercase',
              }}>
                <div style={{ width: 7, height: 7, borderRadius: '50%', background: item.dot }} />
                {item.label}
              </div>
            ))}
            <div style={{
              display: 'flex', alignItems: 'center', gap: 6,
              fontSize: 10, color: 'var(--text-dim)',
              fontFamily: "'Inter', system-ui, sans-serif",
              letterSpacing: '0.06em', textTransform: 'uppercase',
            }}>
              <img src="/Bus.png" alt="bus"
                style={{ height: 16, width: 'auto', objectFit: 'contain', opacity: 0.5 }} />
              Bus Position
            </div>
          </div>
        )}

        {/* ── Content ── */}
        {loading && buses.length === 0 ? (
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            height: 320, flexDirection: 'column', gap: 20,
          }}>
            <img src={logo} alt="KMC" style={{ height: 48, opacity: 0.2 }} />
            <div style={{
              fontSize: 11, color: 'var(--text-dim)',
              fontFamily: "'Inter', system-ui, sans-serif",
              letterSpacing: '0.16em', textTransform: 'uppercase',
            }}>
              Loading production data
            </div>
            <div style={{ width: 180, height: 2, background: 'var(--border-subtle)', borderRadius: 1, overflow: 'hidden' }}>
              <div style={{
                height: '100%', background: 'var(--accent)',
                animation: 'loadbar 1.5s ease-in-out infinite', width: '40%',
              }} />
            </div>
          </div>

        ) : view === 'tracker' ? (
          <LineTracker
            buses={filteredBuses}
            filter={filters.model}
            projectFilter={selectedProject}
            lineFilter={filters.line}
            stationFilter={filters.station}
            onOpenTravelCard={({ vin, model, stationCode }) => {
              setTcPrefill({ vin, model, stationCode });
              setMode('travelcard');
            }}
          />

        ) : view === 'report' ? (
          <BusReport
            buses={filteredBuses}
            allRows={filteredRows}
            filter={filters.model}
            stationTimes={stationTimes}
            theme={theme}
            onOpenTravelCard={({ vin, model, stationCode }) => {
              setTcPrefill({ vin, model, stationCode });
              setMode('travelcard');
            }}
          />

        ) : (
          <Dashboard
            buses={filteredBuses}
            allRows={dashboardRows}
            filters={filters}
            stationTimes={stationTimes}
            theme={theme}
            onOpenHandover={() => setMode('handover')}
          />
        )}
        </TabStage>
      </main>
      {adminOpen && canEditCatalog && (
        <CatalogAdmin
          catalog={catalog}
          catalogLoaded={catalogLoaded}
          saveCatalog={saveCatalog}
          saving={catalogSaving}
          listCatalogBackups={listCatalogBackups}
          restoreCatalogBackup={restoreCatalogBackup}
          role={role}
          onClose={() => setAdminOpen(false)}
        />
      )}
      {infoOpen && <InfoModal mode="tracker" onClose={() => setInfoOpen(false)} />}
    </div>
  );
}

// ── Scoreboard Standalone page ────────────────────────────────────────────────
// The scoreboard owns its own theme and control bar — Home, the view tabs and
// Sign Out all sit on that one toolbar row inside the board, so this wrapper
// no longer adds a bar of its own (it used to, which put the tabs and Sign Out
// on two separate strips above the toolbar).
function ScoreboardStandalone({ onHome, onLogout, hideHome }) {
  return <Scoreboard onHome={onHome} onLogout={onLogout} hideHome={hideHome} />;
}

// ── Handover Standalone page ──────────────────────────────────────────────────
function HandoverStandalone({ role, theme, toggleTheme, onHome }) {
  const { handovers, loading } = useHandoverData();
  const [modalOpen,       setModalOpen]       = useState(false);
  const [selectedHandover, setSelectedHandover] = useState(null);

  const logo = theme === 'dark' ? '/kmc logo 2.png' : '/kmc logo.png';

  return (
    <div style={{ minHeight: '100vh', background: 'transparent', color: 'var(--text-primary)', fontFamily: "'Inter', system-ui, sans-serif" }}>
      <style>{`
        .hov-header {
          border-bottom: 1px solid var(--header-border);
          padding: 0 clamp(14px, 4vw, 32px);
          display: flex; align-items: center; height: 64px;
          position: sticky; top: 0;
          background: var(--header-bg);
          backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
          z-index: 100; gap: clamp(8px, 2vw, 16px);
        }
        .hov-btn {
          background: transparent; border: 1px solid var(--border-subtle);
          color: var(--text-muted); border-radius: 6px;
          padding: 6px 12px; font-size: 11px; font-weight: 600;
          letter-spacing: 0.08em; text-transform: uppercase; cursor: pointer;
          font-family: 'Inter', system-ui, sans-serif;
          display: flex; align-items: center; gap: 6px;
          white-space: nowrap; flex-shrink: 0; transition: all 0.15s;
        }
        .hov-btn:hover { border-color: var(--accent-border); color: var(--accent); }
        .hov-btn.accent { border-color: var(--accent-border); background: var(--accent); color: #fff; }
        .hov-btn.accent:hover { opacity: 0.88; }
        .hov-title { font-size: 13px; font-weight: 700; letter-spacing: 0; color: var(--text-heading); white-space: nowrap; }
        @media (max-width: 560px) {
          .hov-title { display: none; }
          .hov-btn { padding: 6px 9px; }
          .hov-btn .hov-label { display: none; }
        }
      `}</style>

      <header className="hov-header">
        <button className="hov-btn" onClick={onHome}>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M19 12H5M12 5l-7 7 7 7"/></svg>
          <span className="hov-label">Home</span>
        </button>
        <img src={logo} alt="KMC" style={{ height: 36, width: 'auto', objectFit: 'contain' }} />
        <div className="hov-title">Shift Handover Log</div>
        <div style={{ flex: 1 }} />
        <span style={{ fontSize: 8, color: 'var(--text-dim)', fontFamily: 'inherit', letterSpacing: '0.06em' }}>KMC Production · Shift Handover</span>
        <button className="hov-btn accent" onClick={() => { setSelectedHandover(null); setModalOpen(true); }}>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          <span className="hov-label">Log Handover</span>
        </button>
        <button className="hov-btn" onClick={toggleTheme}>
          <span className="hov-label">{theme === 'dark' ? 'Light' : 'Dark'}</span>
        </button>
      </header>

      <main style={{ padding: 'clamp(18px, 4vw, 28px) clamp(14px, 4vw, 32px)', maxWidth: 1440, margin: '0 auto' }}>
        <HandoverLog
          handovers={handovers}
          loading={loading}
          onOpen={(h) => { setSelectedHandover(h); setModalOpen(true); }}
        />
      </main>

      {modalOpen && (
        <HandoverModal
          mode={selectedHandover ? 'view' : 'new'}
          handover={selectedHandover}
          role={role}
          onClose={() => { setModalOpen(false); setSelectedHandover(null); }}
          onSaved={() => { setModalOpen(false); setSelectedHandover(null); }}
        />
      )}
    </div>
  );
}
