'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { ChartCard, ConfirmDialog, ErrorBanner, RankedMetricList } from '@/components/UiPrimitives';
import { apiFetch, ApiError } from '@/lib/api';
import { ROLE_LABELS, useAuth } from '@/lib/auth';

interface DashboardResponse {
  kind: string;
  as_of: string;
  kpis: {
    cash?: string;
    ap_open?: string;
    ar_open?: string;
    inventory_value?: string;
    open_pos: number;
    open_sos: number;
    pending_approvals: number;
    low_stock: number;
  };
  metrics?: {
    finance: { revenue: string; expenses: string; net_margin: string; dso_days: string; dpo_days: string };
    inventory: { valuation: string; turnover: string };
  };
}

interface ApprovalRow {
  id: string;
  entity_type: string;
  entity_id: string;
  amount: string;
  required_role: string;
  status: string;
}

export default function DashboardPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [confirmDecision, setConfirmDecision] = useState<{ id: string; label: string; decision: 'APPROVED' | 'REJECTED' } | null>(null);
  const [errState, setErrState] = useState<{ msg: string; rid?: string } | null>(null);

  const kind = user?.role === 'finance_officer' ? 'finance'
    : user?.role === 'procurement_officer' ? 'procurement'
    : user?.role === 'warehouse_operator' ? 'inventory'
    : user?.role === 'sales_user' ? 'sales'
    : 'executive';

  const { data, isLoading } = useQuery({
    queryKey: ['dashboard', kind],
    queryFn: () => apiFetch<DashboardResponse>(`/api/v1/dashboards/${kind}`),
    enabled: !!user,
  });

  const canApprove = user && ['finance_officer', 'department_manager'].includes(user.role);
  const { data: approvals } = useQuery({
    queryKey: ['approvals', 'PENDING'],
    queryFn: () => apiFetch<{ items: ApprovalRow[] }>('/api/v1/approvals?status=PENDING'),
    enabled: !!canApprove,
  });

  const decideMut = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'APPROVED' | 'REJECTED' }) =>
      apiFetch(`/api/v1/approvals/${id}/decide`, { method: 'POST', body: JSON.stringify({ decision }) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['approvals'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => {
      if (err instanceof ApiError) setErrState({ msg: err.payload.message, rid: err.payload.requestId });
    },
  });

  const isFinancialView = !!data?.metrics;
  const chartData = isFinancialView && data?.metrics
    ? [
        { label: 'Cash', value: Number(data.kpis.cash ?? 0), highlight: true },
        { label: 'Inventory', value: Number(data.kpis.inventory_value ?? 0) },
        { label: 'Revenue', value: Number(data.metrics.finance.revenue) },
        { label: 'Expenses', value: Number(data.metrics.finance.expenses) },
        { label: 'Open AP', value: Number(data.kpis.ap_open ?? 0) },
        { label: 'Open AR', value: Number(data.kpis.ar_open ?? 0) },
      ]
    : [
        { label: 'Open POs', value: data?.kpis.open_pos ?? 0, highlight: true },
        { label: 'Open SOs', value: data?.kpis.open_sos ?? 0 },
        { label: 'Low stock', value: data?.kpis.low_stock ?? 0 },
        { label: 'Approvals', value: data?.kpis.pending_approvals ?? 0 },
      ];

  const ratioItems = data?.metrics
    ? [
        { label: 'Net margin', displayValue: `$${Number(data.metrics.finance.net_margin).toLocaleString('en-US', { minimumFractionDigits: 2 })}`, pct: 65 },
        { label: 'Avg customer collection', displayValue: data.metrics.finance.dso_days === 'insufficient_data' ? 'No sales yet' : `${data.metrics.finance.dso_days} days`, pct: 40 },
        { label: 'Avg supplier payment', displayValue: data.metrics.finance.dpo_days === 'insufficient_data' ? 'No purchases yet' : `${data.metrics.finance.dpo_days} days`, pct: 50 },
        { label: 'Inventory turnover', displayValue: data.metrics.inventory.turnover === 'insufficient_data' ? 'No sales yet' : `${data.metrics.inventory.turnover}x`, pct: 35 },
      ]
    : [
        { label: 'Open purchase orders', displayValue: String(data?.kpis.open_pos ?? 0), pct: Math.min(100, (data?.kpis.open_pos ?? 0) * 3) },
        { label: 'Open sales orders', displayValue: String(data?.kpis.open_sos ?? 0), pct: Math.min(100, (data?.kpis.open_sos ?? 0) * 3) },
        { label: 'Items below reorder', displayValue: String(data?.kpis.low_stock ?? 0), pct: Math.min(100, (data?.kpis.low_stock ?? 0) * 10) },
      ];

  return (
    <AppShell title="Overview">
      <div className="space-y-6">
        <div className="flex items-baseline justify-between">
          <div>
            <h1 className="text-xl font-medium text-[#14181F]">Overview</h1>
            <p className="text-sm text-[#5E6673] mt-0.5">
              {user ? `${ROLE_LABELS[user.role]} workspace · As of ${data?.as_of ?? 'today'}` : ''}
            </p>
          </div>
        </div>

        {isLoading || !data ? (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-24 bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg animate-pulse" />
            ))}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {data.kpis.cash !== undefined && (
                <div className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-5">
                  <div className="text-xs text-[#5E6673]">Cash balance</div>
                  <div className="mt-1 text-2xl font-medium tabular-nums">
                    ${Number(data.kpis.cash).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </div>
                </div>
              )}
              {data.kpis.inventory_value !== undefined && (
                <div className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-5">
                  <div className="text-xs text-[#5E6673]">Inventory valuation</div>
                  <div className="mt-1 text-2xl font-medium tabular-nums">
                    ${Number(data.kpis.inventory_value).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </div>
                </div>
              )}
              <div className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-5">
                <div className="text-xs text-[#5E6673]">Open purchase orders</div>
                <div className="mt-1 text-2xl font-medium tabular-nums">{data.kpis.open_pos}</div>
              </div>
              <div className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-5">
                <div className="text-xs text-[#5E6673]">Items below reorder</div>
                <div className="mt-1 text-2xl font-medium tabular-nums">{data.kpis.low_stock}</div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2">
                <ChartCard
                  title={isFinancialView ? 'Financial position summary' : 'Operational workload'}
                  subtitle={isFinancialView ? 'Posted GL balances and open subledgers' : 'Active orders and stock alerts in your scope'}
                  formula="Posted GL balances and open subledger totals as of today"
                  data={chartData}
                  unit={isFinancialView ? 'currency' : 'count'}
                />
              </div>

              <div className="space-y-6">
                <RankedMetricList
                  title={isFinancialView ? 'Working capital ratios' : 'Queue summary'}
                  items={ratioItems}
                />

                <section className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-5">
                  <h2 className="text-base font-medium text-[#14181F] mb-3">Needs my approval</h2>
                  {!canApprove ? (
                    <p className="text-sm text-[#5E6673]">Approval actions are handled by department managers and finance officers.</p>
                  ) : !approvals || approvals.items.length === 0 ? (
                    <p className="text-sm text-[#5E6673]">No pending approvals right now.</p>
                  ) : (
                    <div className="divide-y divide-[#E3E6EB]">
                      {approvals.items
                        .filter((a) => Number(a.amount) <= Number(user?.approvalLimit ?? 0))
                        .slice(0, 5)
                        .map((a) => (
                          <div key={a.id} className="py-3 flex items-center justify-between gap-2">
                            <div>
                              <div className="text-sm font-medium">{a.entity_type.replace(/_/g, ' ')}</div>
                              <div className="text-xs text-[#5E6673] tabular-nums">${Number(a.amount).toLocaleString('en-US', { minimumFractionDigits: 2 })}</div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setConfirmDecision({ id: a.id, label: `${a.entity_type.replace(/_/g, ' ')} ($${a.amount})`, decision: 'APPROVED' })}
                                className="h-7 px-2.5 text-xs font-medium rounded bg-[#2457C5] text-[#FFFFFF] hover:bg-[#1D48A8]"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDecision({ id: a.id, label: `${a.entity_type.replace(/_/g, ' ')} ($${a.amount})`, decision: 'REJECTED' })}
                                className="h-7 px-2 text-xs rounded border border-[#E3E6EB] text-[#5E6673] hover:bg-[#F6F7F9]"
                              >
                                Reject
                              </button>
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          </>
        )}
      </div>

      {confirmDecision && (
        <ConfirmDialog
          open={true}
          onOpenChange={(v) => !v && setConfirmDecision(null)}
          title={confirmDecision.decision === 'APPROVED' ? 'Approve request' : 'Reject request'}
          recordName={confirmDecision.label}
          description={confirmDecision.decision === 'APPROVED' ? 'Approving allows this order to proceed.' : 'Rejecting sends this request back to the requester.'}
          confirmLabel={confirmDecision.decision === 'APPROVED' ? 'Approve' : 'Reject'}
          onConfirm={() => decideMut.mutate({ id: confirmDecision.id, decision: confirmDecision.decision })}
        />
      )}
      {errState && (
        <ErrorBanner message={errState.msg} requestId={errState.rid} onDismiss={() => setErrState(null)} />
      )}
    </AppShell>
  );
}
