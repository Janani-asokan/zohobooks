import '@/styles/hr-people.css';
import { useState, type FormEvent } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  BarChart3, Bell, CalendarCheck, Clock, Fingerprint, Home, LayoutGrid, Search, Settings, Target, UserPlus, Users, type LucideIcon,
} from 'lucide-react';
import { useShopUser } from '@/context/AuthContext';
import { useOverview } from './common';
import { Calendar, Dashboard, Delegation, Overview } from './MySpace';
import { Departments, Directory, EmployeeProfile, Offboarding, Onboarding } from './People';
import { JobSchedule, Jobs, Projects, TimeLogs, Timesheets } from './Time';
import { Objectives, Reviews } from './Performance';
import { Approvals, Claims, Engagement, Files, Letters, OperationsGrid, Pay, Tasks, Travel } from './Services';
import { ReportList, ReportView } from './Reports';
import { HrSettings } from './Settings';

interface Module { key: string; label: string; icon: LucideIcon; to: string; tabs?: Array<[string, string]>; external?: boolean }

/** Which rail module a path belongs to (the first part after /app/hr). */
const SECTION: Record<string, string> = {
  '': 'home', dashboard: 'home', calendar: 'home', delegation: 'home',
  employees: 'people', departments: 'people',
  onboarding: 'onboarding', offboarding: 'onboarding',
  time: 'time',
  performance: 'performance', reviews: 'performance',
  operations: 'operations', tasks: 'operations', engagement: 'operations', files: 'operations', letters: 'operations', travel: 'operations', claims: 'operations', pay: 'operations', approvals: 'operations',
  reports: 'reports', settings: 'settings',
};

/**
 * HR & people (add-on "hr"): a Zoho-People-style module inside Corpus360 Lite. Leave and attendance stay on the
 * attendance add-on's own page; everything else lives under /app/hr. What each person may see and do is checked
 * by the server; the screens only hide what would be refused.
 */
export default function Hr() {
  const { has } = useShopUser();
  const ov = useOverview();
  const loc = useLocation();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const isHr = !!ov.data?.isHr;
  const part = loc.pathname.replace(/^\/app\/hr\/?/, '').split('/')[0] ?? '';
  const active = SECTION[part] ?? 'home';

  const modules: Module[] = [
    { key: 'home', label: 'My space', icon: Home, to: '/app/hr', tabs: [['/app/hr', 'Overview'], ['/app/hr/dashboard', 'Dashboard'], ['/app/hr/calendar', 'Calendar'], ['/app/hr/delegation', 'Delegation']] },
    { key: 'people', label: 'Employees', icon: Users, to: '/app/hr/employees', tabs: [['/app/hr/employees', 'Directory'], ['/app/hr/departments', 'Departments']] },
    ...(isHr ? [{ key: 'onboarding', label: 'Onboarding', icon: UserPlus, to: '/app/hr/onboarding', tabs: [['/app/hr/onboarding', 'Onboarding'], ['/app/hr/offboarding', 'Offboarding']] as Array<[string, string]> }] : []),
    ...(has('attendance') ? [
      { key: 'leave', label: 'Leave tracker', icon: CalendarCheck, to: '/app/attendance?tab=leave', external: true },
      { key: 'attendance', label: 'Attendance', icon: Fingerprint, to: '/app/attendance', external: true },
    ] : []),
    { key: 'time', label: 'Time tracker', icon: Clock, to: '/app/hr/time/logs', tabs: [['/app/hr/time/logs', 'Time logs'], ['/app/hr/time/timesheets', 'Timesheets'], ['/app/hr/time/jobs', 'Jobs'], ['/app/hr/time/projects', 'Projects'], ['/app/hr/time/schedule', 'Job schedule']] },
    { key: 'performance', label: 'Performance', icon: Target, to: '/app/hr/performance', tabs: [['/app/hr/performance', 'Objectives'], ['/app/hr/reviews', 'Reviews']] },
    { key: 'operations', label: 'Operations', icon: LayoutGrid, to: '/app/hr/operations' },
    { key: 'reports', label: 'Reports', icon: BarChart3, to: '/app/hr/reports' },
    ...(isHr ? [{ key: 'settings', label: 'Settings', icon: Settings, to: '/app/hr/settings' }] : []),
  ];
  const mod = modules.find((m) => m.key === active);

  const search = (e: FormEvent) => { e.preventDefault(); nav(`/app/hr/employees${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`); };

  return (
    <div className="page hrp">
      <div className="hrp-head">
        <div>
          <h1 className="hrp-title">HR &amp; people</h1>
          <p className="small muted">{ov.data?.me ? `${ov.data.me.name}${ov.data.me.designation ? ` · ${ov.data.me.designation}` : ''}${ov.data.me.department ? ` · ${ov.data.me.department}` : ''}` : ' '}</p>
        </div>
        <span style={{ flex: 1 }} />
        <form className="hrp-search" role="search" onSubmit={search}>
          <Search size={16} aria-hidden />
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search employees" aria-label="Search employees" />
        </form>
        <Link to="/app/hr/approvals" className="btn btn-secondary hrp-bell" title="Waiting for your approval">
          <Bell size={16} /> Approvals{ov.data?.approvals ? <span className="hrp-count">{ov.data.approvals}</span> : null}
        </Link>
      </div>

      <nav className="hrp-rail" aria-label="HR modules">
        {modules.map((m) => (
          <Link key={m.key} to={m.to} className={`hrp-rail-item${m.key === active ? ' active' : ''}`} aria-current={m.key === active ? 'page' : undefined}>
            <m.icon size={18} aria-hidden /><span>{m.label}</span>
          </Link>
        ))}
      </nav>

      {mod?.tabs && (
        <div className="tabs hr-tabs hrp-tabs" role="tablist">
          {mod.tabs.map(([to, label]) => (
            <NavLink key={to} to={to} end role="tab" className={({ isActive }) => (isActive ? 'active' : '')}>{label}</NavLink>
          ))}
        </div>
      )}

      <div className="hrp-body">
        <Routes>
          <Route index element={<Overview />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="calendar" element={<Calendar />} />
          <Route path="delegation" element={<Delegation />} />
          <Route path="employees" element={<Directory />} />
          <Route path="employees/:id" element={<EmployeeProfile />} />
          <Route path="departments" element={<Departments />} />
          <Route path="onboarding" element={<Onboarding />} />
          <Route path="offboarding" element={<Offboarding />} />
          <Route path="time" element={<Navigate to="/app/hr/time/logs" replace />} />
          <Route path="time/logs" element={<TimeLogs />} />
          <Route path="time/timesheets" element={<Timesheets />} />
          <Route path="time/jobs" element={<Jobs />} />
          <Route path="time/projects" element={<Projects />} />
          <Route path="time/schedule" element={<JobSchedule />} />
          <Route path="performance" element={<Objectives />} />
          <Route path="reviews" element={<Reviews />} />
          <Route path="operations" element={<OperationsGrid />} />
          <Route path="tasks" element={<Tasks />} />
          <Route path="engagement" element={<Engagement />} />
          <Route path="files" element={<Files />} />
          <Route path="letters" element={<Letters />} />
          <Route path="travel" element={<Travel />} />
          <Route path="claims" element={<Claims />} />
          <Route path="pay" element={<Pay />} />
          <Route path="approvals" element={<Approvals />} />
          <Route path="reports" element={<ReportList />} />
          <Route path="reports/:key" element={<ReportView />} />
          <Route path="settings" element={<HrSettings />} />
          <Route path="*" element={<Navigate to="/app/hr" replace />} />
        </Routes>
      </div>
    </div>
  );
}
