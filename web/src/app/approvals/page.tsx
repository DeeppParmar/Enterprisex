'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { ConfirmDialog, ErrorBanner, StatusChip } from '@/components/UiPrimitives';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';

interface ApprovalRow {
  id: string;
  entity_type: string;
  entity_id: string;
  amount: string;
  required_role: string;
  status: string;
  decision_comment?: string;
}

export default function ApprovalsPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [comment, setComment] = useState('');
  const [confirmDecision, setConfirmDecision] = useState<{ id: string; label: string; decision: 'APPROVED' | 'REJECTED' } | null>(null);
  const [errState, setErrState] = useState<{ msg: string; rid?: string } | null>(null);

  const { data } = useQuery({
    queryKey: ['approvals'],
    queryFn: () => apiFetch<{ items: ApprovalRow[] }>('/api/v1/approvals'),
    enabled: !!user,
  });

  const decideMut = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'APPROVED' | 'REJECTED' }) =>
      apiFetch(`/api/v1/approvals/${id}/decide`, { method: 'POST', body: JSON.stringify({ decision, comment }) }),
    onSuccess: () => { setComment(''); void qc.invalidateQueries({ queryKey: ['approvals'] }); },
    onError: (err) => { if (err instanceof ApiError) setErrState({ msg: err.payload.message, rid: err.payload.requestId }); },
  });

  return (
    <AppShell title="Approvals">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-medium">Approvals inbox</h1>
            <p className="text-sm text-[#5E6673]">
              Your approval limit: <span className="tabular-nums font-medium text-[#14181F]">${user?.approvalLimit ?? '0.00'}</span>
            </p>
          </div>
          <input
            type="text"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Optional decision note"
            className="h-9 px-3 text-sm bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg w-64"
          />
        </div>

        <div className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB]">
              <tr>
                <th className="px-3 py-2 font-medium">Request type</th>
                <th className="px-3 py-2 font-medium">Required role</th>
                <th className="px-3 py-2 font-medium text-right">Amount</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium text-right">Decision</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E3E6EB]">
              {(data?.items ?? []).map((a) => (
                <tr key={a.id} className="h-9">
                  <td className="px-3 font-medium">{a.entity_type.replace(/_/g, ' ')}</td>
                  <td className="px-3 text-[#5E6673]">{a.required_role.replace(/_/g, ' ')}</td>
                  <td className="px-3 text-right tabular-nums">${a.amount}</td>
                  <td className="px-3"><StatusChip status={a.status} /></td>
                  <td className="px-3 text-right">
                    {a.status === 'PENDING' && ['finance_officer', 'department_manager'].includes(user?.role ?? '') ? (
                      <div className="inline-flex gap-1.5">
                        <button type="button" onClick={() => setConfirmDecision({ id: a.id, label: `${a.entity_type.replace(/_/g, ' ')} ($${a.amount})`, decision: 'APPROVED' })} className="h-7 px-2.5 text-xs font-medium rounded bg-[#2457C5] text-[#FFFFFF]">
                          Approve
                        </button>
                        <button type="button" onClick={() => setConfirmDecision({ id: a.id, label: `${a.entity_type.replace(/_/g, ' ')} ($${a.amount})`, decision: 'REJECTED' })} className="h-7 px-2 text-xs rounded border border-[#E3E6EB] text-[#B42318]">
                          Reject
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-[#5E6673]">{a.decision_comment ?? '—'}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {confirmDecision && (
        <ConfirmDialog
          open={true}
          onOpenChange={(v) => !v && setConfirmDecision(null)}
          title={confirmDecision.decision === 'APPROVED' ? 'Approve request' : 'Reject request'}
          recordName={confirmDecision.label}
          description={confirmDecision.decision === 'APPROVED' ? 'Approving allows this request to proceed.' : 'Rejecting returns this request to the submitter.'}
          confirmLabel={confirmDecision.decision === 'APPROVED' ? 'Approve' : 'Reject'}
          onConfirm={() => decideMut.mutate({ id: confirmDecision.id, decision: confirmDecision.decision })}
        />
      )}
      {errState && <ErrorBanner message={errState.msg} requestId={errState.rid} onDismiss={() => setErrState(null)} />}
    </AppShell>
  );
}
