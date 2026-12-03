'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { ConfirmDialog, ErrorBanner, StatusChip } from '@/components/UiPrimitives';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function PaymentsPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [confirmPost, setConfirmPost] = useState<{ id: string; number: string; amount: string } | null>(null);
  const [errState, setErrState] = useState<{ msg: string; rid?: string } | null>(null);

  const { data } = useQuery({
    queryKey: ['payments'],
    queryFn: () => apiFetch<{ items: Array<Record<string, string>> }>('/api/v1/payments'),
    enabled: !!user,
  });

  const postMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/payments/${id}/post`, { method: 'POST', idempotencyKey: crypto.randomUUID() }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['payments'] }),
    onError: (err) => { if (err instanceof ApiError) setErrState({ msg: err.payload.message, rid: err.payload.requestId }); },
  });

  return (
    <AppShell title="Payments">
      <div className="space-y-4">
        <div>
          <h1 className="text-xl font-medium">Payments</h1>
          <p className="text-sm text-[#5E6673]">Vendor disbursements and customer receipts</p>
        </div>
        <div className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg overflow-hidden">
          {(data?.items ?? []).length === 0 ? (
            <div className="p-8 text-center text-sm text-[#5E6673]">No payments recorded yet.</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB]">
                <tr>
                  <th className="px-3 py-2 font-medium">Payment number</th>
                  <th className="px-3 py-2 font-medium">Direction</th>
                  <th className="px-3 py-2 font-medium">Date</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium text-right">Amount</th>
                  <th className="px-3 py-2 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E6EB]">
                {(data?.items ?? []).map((p) => (
                  <tr key={p.id} className="h-9">
                    <td className="px-3 tabular-nums font-medium">{p.payment_number}</td>
                    <td className="px-3">{p.direction}</td>
                    <td className="px-3 tabular-nums text-[#5E6673]">{p.payment_date}</td>
                    <td className="px-3"><StatusChip status={p.status} /></td>
                    <td className="px-3 text-right tabular-nums">${p.amount}</td>
                    <td className="px-3 text-right">
                      {p.status === 'DRAFT' && (
                        <button
                          type="button"
                          onClick={() => setConfirmPost({ id: p.id, number: p.payment_number, amount: p.amount })}
                          className="h-7 px-2.5 text-xs font-medium rounded bg-[#2457C5] text-[#FFFFFF]"
                        >
                          Post payment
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
          title="Post payment"
          recordName={`${confirmPost.number} ($${confirmPost.amount})`}
          description="Posting settles the allocated invoices and records an immutable bank/subledger journal entry."
          confirmLabel="Post payment"
          onConfirm={() => postMut.mutate(confirmPost.id)}
        />
      )}
      {errState && <ErrorBanner message={errState.msg} requestId={errState.rid} onDismiss={() => setErrState(null)} />}
    </AppShell>
  );
}
