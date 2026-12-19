import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { HandCoins } from 'lucide-react';
import { PageHeader, Segmented } from '@/components/ui';
import { useShopUser } from '@/context/AuthContext';
import { Today } from './Today';
import { Borrowers } from './Borrowers';
import { LoanList } from './LoanList';
import { LendingReports } from './LendingReports';
import { Areas } from './Areas';

/*
 * Microfinance, in the order a lender's day runs: what has to be collected today, who the borrowers are, what has
 * been lent, how it is going, and the areas the rounds are organised by.
 *
 * A collector holds only `lending.collect`. They get the day's sheet and nothing else, because the rest of these
 * screens would be empty or refused for them anyway — a shorter page is kinder than four locked tabs.
 */

type Tab = 'today' | 'borrowers' | 'loans' | 'reports' | 'areas';

export default function Microfinance() {
  const { can } = useShopUser();
  const full = can('lending.read');
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab') as Tab | null;
  const [tab, setTab] = useState<Tab>(full ? (asked && ['today', 'borrowers', 'loans', 'reports', 'areas'].includes(asked) ? asked : 'today') : 'today');

  const go = (t: Tab) => { setTab(t); setParams(t === 'today' ? {} : { tab: t }, { replace: true }); };

  return (
    <div className="page">
      <PageHeader
        icon={HandCoins}
        title="Microfinance"
        subtitle={full ? 'Borrowers, loans given and the money coming back.' : 'Your round for the day.'}
      />
      {full && (
        <Segmented
          value={tab}
          onChange={go}
          options={[
            { value: 'today', label: 'Today’s round' },
            { value: 'borrowers', label: 'Borrowers' },
            { value: 'loans', label: 'Loans' },
            { value: 'reports', label: 'Reports' },
            { value: 'areas', label: 'Areas' },
          ]}
        />
      )}
      <div style={{ marginTop: 16 }}>
        {tab === 'today' && <Today />}
        {tab === 'borrowers' && full && <Borrowers />}
        {tab === 'loans' && full && <LoanList />}
        {tab === 'reports' && full && <LendingReports />}
        {tab === 'areas' && full && <Areas />}
      </div>
    </div>
  );
}
