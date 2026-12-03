'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { apiFetch, getAccessToken } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function ReportsPage() {
  const { user } = useAuth();
  const [kind, setKind] = useState<'trial-balance' | 'income-statement' | 'balance-sheet'>('trial-balance');

  const { data } = useQuery({
    queryKey: ['report', kind],
    queryFn: () => apiFetch<{
      as_of: string;
      trial_balance: { rows: Array<Record<string, string>>; total_debit: string; total_credit: string; balanced: boolean };
      income_statement: { revenue: string; expenses: string; net_income: string };
      balance_sheet: { assets: string; liabilities: string; equity_plus_net_income: string };
    }>(`/api/v1/reports/${kind}`),
    enabled: !!user,
  });

  async function downloadCsv() {
    const base = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
    const res = await fetch(`${base}/api/v1/reports/${kind}?format=csv`, {
      headers: { Authorization: `Bearer ${getAccessToken() ?? ''}` },
    });
    const text = await res.text();
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `enterprisex-${kind}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <AppShell title="Reports">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-medium">Financial reports</h1>
            <p className="text-sm text-[#5E6673]">Deterministic statements as of {data?.as_of ?? 'today'}</p>
          </div>
          <div className="flex items-center gap-2">
            {(['trial-balance', 'income-statement', 'balance-sheet'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className={`h-8 px-3 text-xs font-medium rounded-lg border ${kind === k ? 'bg-[#2457C5] text-[#FFFFFF] border-[#2457C5]' : 'bg-[#FFFFFF] text-[#5E6673] border-[#E3E6EB]'}`}
              >
                {k.replace(/-/g, ' ')}
              </button>
            ))}
            <button
              type="button"
              onClick={() => void downloadCsv()}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded-lg border border-[#E3E6EB] bg-[#FFFFFF] hover:bg-[#F6F7F9]"
            >
              <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {data && kind === 'trial-balance' && (
          <div className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB]">
                <tr>
                  <th className="px-3 py-2 font-medium">Code</th>
                  <th className="px-3 py-2 font-medium">Account</th>
                  <th className="px-3 py-2 font-medium text-right">Debit</th>
                  <th className="px-3 py-2 font-medium text-right">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E6EB]">
                {data.trial_balance.rows.map((r) => (
                  <tr key={r.code} className="h-9">
                    <td className="px-3 tabular-nums font-medium">{r.code}</td>
                    <td className="px-3">{r.name}</td>
                    <td className="px-3 text-right tabular-nums">${r.debit}</td>
                    <td className="px-3 text-right tabular-nums">${r.credit}</td>
                  </tr>
                ))}
                <tr className="h-9 bg-[#F6F7F9] font-medium">
                  <td className="px-3" colSpan={2}>Totals ({data.trial_balance.balanced ? 'Balanced' : 'Unbalanced'})</td>
                  <td className="px-3 text-right tabular-nums">${data.trial_balance.total_debit}</td>
                  <td className="px-3 text-right tabular-nums">${data.trial_balance.total_credit}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {data && kind === 'income-statement' && (
          <div className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-5 space-y-2 text-sm max-w-md">
            <div className="flex justify-between"><span>Revenue</span><span className="tabular-nums font-medium">${data.income_statement.revenue}</span></div>
            <div className="flex justify-between"><span>Expenses</span><span className="tabular-nums font-medium">${data.income_statement.expenses}</span></div>
            <div className="flex justify-between pt-2 border-t border-[#E3E6EB] font-medium"><span>Net income</span><span className="tabular-nums">${data.income_statement.net_income}</span></div>
          </div>
        )}

        {data && kind === 'balance-sheet' && (
          <div className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-5 space-y-2 text-sm max-w-md">
            <div className="flex justify-between"><span>Total assets</span><span className="tabular-nums font-medium">${data.balance_sheet.assets}</span></div>
            <div className="flex justify-between"><span>Total liabilities</span><span className="tabular-nums font-medium">${data.balance_sheet.liabilities}</span></div>
            <div className="flex justify-between pt-2 border-t border-[#E3E6EB] font-medium"><span>Equity + Net income</span><span className="tabular-nums">${data.balance_sheet.equity_plus_net_income}</span></div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
