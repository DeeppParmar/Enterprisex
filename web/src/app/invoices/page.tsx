'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { ConfirmDialog, ErrorBanner, StatusChip } from '@/components/UiPrimitives';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function InvoicesPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'vendor' | 'sales'>(user?.role === 'sales_user' ? 'sales' : 'vendor');
  const [confirmPost, setConfirmPost] = useState<{ kind: 'vendor' | 'sales'; id: string; number: string } | null>(null);
  const [errState, setErrState] = useState<{ msg: string; rid?: string } | null>(null);

  const { data: vInv } = useQuery({
    queryKey: ['vendor-invoices'],
    queryFn: () => apiFetch<{ items: Array<Record<string, string>> }>('/api/v1/invoices/vendor'),
    enabled: !!user && tab === 'vendor' && user.role !== 'sales_user',
  });

  const { data: sInv } = useQuery({
    queryKey: ['sales-invoices'],
    queryFn: () => apiFetch<{ items: Array<Record<string, string>> }>('/api/v1/invoices/sales'),
    enabled: !!user && tab === 'sales' && user.role !== 'procurement_officer',
  });

  const postMut = useMutation({
    mutationFn: ({ kind, id }: { kind: 'vendor' | 'sales'; id: string }) =>
      apiFetch(`/api/v1/invoices/${kind}/${id}/post`, { method: 'POST', idempotencyKey: crypto.randomUUID() }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['vendor-invoices'] });
      void qc.invalidateQueries({ queryKey: ['sales-invoices'] });
    },
    onError: (err) => { if (err instanceof ApiError) setErrState({ msg: err.payload.message, rid: err.payload.requestId }); },
  });

  const rows = tab === 'vendor' ? (vInv?.items ?? []) : (sInv?.items ?? []);

  return (
    <AppShell title="Invoices">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-medium">Invoices</h1>
            <p className="text-sm text-[#5E6673]">Vendor bills with 3-way match status and customer invoices</p>
          </div>
          <div className="flex gap-2">
            {user?.role !== 'sales_user' && (
              <button type="button" onClick={() => setTab('vendor')} className={`h-8 px-3 text-xs font-medium rounded-lg border ${tab === 'vendor' ? 'bg-[#2457C5] text-[#FFFFFF] border-[#2457C5]' : 'bg-[#FFFFFF] text-[#5E6673] border-[#E3E6EB]'}`}>
                Vendor invoices
              </button>
            )}
            {user?.role !== 'procurement_officer' && (
              <button type="button" onClick={() => setTab('sales')} className={`h-8 px-3 text-xs font-medium rounded-lg border ${tab === 'sales' ? 'bg-[#2457C5] text-[#FFFFFF] border-[#2457C5]' : 'bg-[#FFFFFF] text-[#5E6673] border-[#E3E6EB]'}`}>
                Sales invoices
              </button>
            )}
          </div>
        </div>

        <div className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg overflow-hidden">
          {rows.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#5E6673]">No invoices recorded yet.</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB]">
                <tr>
                  <th className="px-3 py-2 font-medium">Invoice number</th>
                  <th className="px-3 py-2 font-medium">{tab === 'vendor' ? 'Vendor' : 'Customer'}</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  {tab === 'vendor' && <th className="px-3 py-2 font-medium">Price & qty check</th>}
                  <th className="px-3 py-2 font-medium text-right">Total</th>
                  <th className="px-3 py-2 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E6EB]">
                {rows.map((inv) => (
                  <tr key={inv.id} className="h-9">
                    <td className="px-3 tabular-nums font-medium">{inv.invoice_number}</td>
                    <td className="px-3">{inv.vendor_name ?? inv.customer_name}</td>
                    <td className="px-3"><StatusChip status={inv.status} /></td>
                    {tab === 'vendor' && <td className="px-3"><StatusChip status={inv.match_status} /></td>}
                    <td className="px-3 text-right tabular-nums">${inv.total_amount}</td>
                    <td className="px-3 text-right">
                      {user?.role === 'finance_officer' && inv.status === 'DRAFT' && (
                        <button
                          type="button"
                          onClick={() => setConfirmPost({ kind: tab, id: inv.id, number: inv.invoice_number })}
                          className="h-7 px-2.5 text-xs font-medium rounded bg-[#2457C5] text-[#FFFFFF]"
                        >
                          Post to ledger
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      {confirmPost && (
        <ConfirmDialog
          open={true}
          onOpenChange={(v) => !v && setConfirmPost(null)}
          title="Post invoice to ledger"
          recordName={confirmPost.number}
          description="Posting creates an immutable general ledger journal entry for this invoice."
          confirmLabel="Post invoice"
          onConfirm={() => postMut.mutate({ kind: confirmPost.kind, id: confirmPost.id })}
        />
      )}
      {errState && <ErrorBanner message={errState.msg} requestId={errState.rid} onDismiss={() => setErrState(null)} />}
    </AppShell>
  );
}
