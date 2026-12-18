import '@/styles/attendance.css';
import { Link } from 'react-router-dom';
import {
  ArrowLeftRight, BarChart3, Boxes, BrainCircuit, CalendarCheck2, CalendarDays, Clock, Fingerprint, Headset, MapPin, MapPinned, Plane, ScanLine,
  SlidersHorizontal, Truck, Users, type LucideIcon,
} from 'lucide-react';
import { useShopUser } from '@/context/AuthContext';
import { PageHeader } from '@/components/ui';
import { canOpen, isWebOnly } from '@/layouts/nav';
import { featureForPage } from '../../../shared/features';

interface Service { title: string; text: string; to: string; icon: LucideIcon; tone: [string, string]; show?: boolean }

const T = {
  green: ['#ecfdf5', '#047857'], blue: ['#eff6ff', '#1d4ed8'], violet: ['#f5f3ff', '#6d28d9'], amber: ['#fffbeb', '#b45309'],
  rose: ['#fff1f2', '#be123c'], teal: ['#f0fdfa', '#0f766e'], slate: ['#f1f5f9', '#334155'],
} satisfies Record<string, [string, string]>;

/**
 * Operations: every day-to-day service of the shop in one place (people, field, stock, help), like an HR / operations
 * services home. Only services this person can open, and add-ons the shop has, are shown.
 */
export default function Operations() {
  const me = useShopUser();
  const manage = me.can('attendance.manage');
  const sections: Array<{ title: string; services: Service[] }> = [
    { title: 'People', services: [
      { title: 'Check in / out', text: 'Punch in and out on the fingerprint scanner, or with location.', to: '/app/attendance', icon: Fingerprint, tone: T.green },
      { title: 'Attendance summary', text: 'First in, last out, hours, payable days, late and absent days.', to: '/app/attendance?tab=summary', icon: CalendarCheck2, tone: T.blue },
      { title: 'Leave tracker', text: 'Apply for leave, see your balance, approve your team’s requests.', to: '/app/attendance?tab=leave', icon: Plane, tone: T.violet },
      { title: 'Holidays', text: 'The shop’s holiday list for the year.', to: '/app/attendance?tab=holidays', icon: CalendarDays, tone: T.teal },
      { title: 'Team today', text: 'Who is in, who is late, who is on leave right now.', to: '/app/attendance?tab=team', icon: Users, tone: T.amber, show: manage },
      { title: 'Shifts & setup', text: 'Shift timings, weekly offs, reporting managers and leave types.', to: '/app/attendance?tab=shifts', icon: Clock, tone: T.slate, show: manage },
      { title: 'Thumb scanner kiosk', text: 'Staff punch with their thumb on the shop PC.', to: '/app/attendance?tab=thumb', icon: ScanLine, tone: T.rose, show: manage },
    ] },
    { title: 'Field and delivery', services: [
      { title: 'My day (field)', text: 'Start your day, check in at customers, log visits.', to: '/app/field', icon: MapPin, tone: T.rose },
      { title: 'Field team', text: 'Where your field staff are and the visits they made.', to: '/app/field/team', icon: MapPinned, tone: T.blue },
      { title: 'Delivery challans', text: 'Send goods with a challan and track delivery.', to: '/app/sales/challans', icon: Truck, tone: T.amber, show: me.can('sales.write') },
    ] },
    { title: 'Stock operations', services: [
      { title: 'Stock transfers', text: 'Move stock between branches and warehouses.', to: '/app/inventory/transfers', icon: ArrowLeftRight, tone: T.teal, show: me.can('items.write') },
      { title: 'Stock adjustments', text: 'Fix counts after stock-taking, damage or expiry.', to: '/app/inventory/adjustments', icon: SlidersHorizontal, tone: T.slate, show: me.can('items.write') },
      { title: 'Smart reorder', text: 'What to buy next, from how fast items sell.', to: '/app/inventory/reorder', icon: BrainCircuit, tone: T.violet },
      { title: 'Stock summary', text: 'Stock in hand and its value, by item and warehouse.', to: '/app/inventory/stock-summary', icon: Boxes, tone: T.green },
      { title: 'Reports', text: 'Sales, stock, dues, GST and attendance reports.', to: '/app/reports', icon: BarChart3, tone: T.blue },
    ] },
    { title: 'Help', services: [
      { title: 'Support', text: 'Knowledge base, chat with us, or send a screen recording.', to: '/app/support', icon: Headset, tone: T.green },
    ] },
  ];
  const usable = (s: Service) => {
    if (s.show === false || isWebOnly(s.to)) return false;
    const path = s.to.split('?')[0]!;
    const f = featureForPage(path);
    return (!f || me.has(f.key)) && canOpen(path, me.can);
  };
  const shown = sections.map((s) => ({ ...s, services: s.services.filter(usable) })).filter((s) => s.services.length);
  return (
    <div className="page">
      <PageHeader title="Operations" subtitle="Every day-to-day service in one place: people, field, stock and help." />
      {shown.map((s) => (
        <section key={s.title} className="ops-sec">
          <h2>{s.title}</h2>
          <div className="ops-grid">
            {s.services.map((x) => (
              <Link key={x.to} to={x.to} className="card ops-card" style={{ ['--ops-bg' as string]: x.tone[0], ['--ops-fg' as string]: x.tone[1] }}>
                <span className="ops-ic"><x.icon size={22} /></span>
                <strong>{x.title}</strong>
                <span>{x.text}</span>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
