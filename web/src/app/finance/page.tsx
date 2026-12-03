'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { ConfirmDialog, ErrorBanner, StatusChip } from '@/components/UiPrimitives';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function FinancePage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'journals' | 'accounts' | 'periods'>('journals');
  const [showNewJe, setShowNewJe] = useState(false);
  const [jeForm, setJeForm] = useState({ description: '', debitAccountId: '', creditAccountId: '', amount: '100.00' });
  const [confirmReverse, setConfirmReverse] = useState<{ id: string; entry_number: string } | null>(null);
  const [confirmPeriod, setConfirmPeriod] = useState<{ id: string; name: string; action: 'close' | 'reopen' } | null>(null);
  const [errState, setErrState] = useState<{ msg: string; rid?: string } | null>(null);

  const { data: journals } = useQuery({
    queryKey: ['journals'],
    queryFn: () => apiFetch<{ items: Array<Record<string, string>> }>('/api/v1/journals'),
    enabled: !!user && tab === 'journals',
  });

  const { data: accounts } = useQuery({
    queryKey: ['accounts'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; code: string; name: string; account_type: string; is_postable: boolean; control_kind?: string }> }>('/api/v1/accounts'),
    enabled: !!user && (tab === 'accounts' || showNewJe),
  });

  const { data: periods } = useQuery({
    queryKey: ['periods'],
    queryFn: () => apiFetch<{ items: Array<Record<string, string>> }>('/api/v1/periods'),
    enabled: !!user && tab === 'periods',
  });

  const onError = (err: unknown) => {
    if (err instanceof ApiError) setErrState({ msg: err.payload.message, rid: err.payload.requestId });
  };

  const postableAccounts = (accounts?.items ?? []).filter((a) => a.is_postable);

  const createJeMut = useMutation({
    mutationFn: async () => {
      const dAcct = jeForm.debitAccountId || postableAccounts[0]?.id;
      const cAcct = jeForm.creditAccountId || postableAccounts[1]?.id || postableAccounts[0]?.id;
      const created = await apiFetch<{ journal: { id: string } }>('/api/v1/journals', {
        method: 'POST',
        body: JSON.stringify({
          entryDate: new Date().toISOString().slice(0, 10),
          description: jeForm.description,
          lines: [
            { accountId: dAcct, debit: jeForm.amount, credit: '0.00' },
            { accountId: cAcct, debit: '0.00', credit: jeForm.amount },
          ],
        }),
      });
      await apiFetch(`/api/v1/journals/${created.journal.id}/post`, {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
      });
    },
    onSuccess: () => {
      setShowNewJe(false);
      setJeForm({ description: '', debitAccountId: '', creditAccountId: '', amount: '100.00' });
      void qc.invalidateQueries({ queryKey: ['journals'] });
    },
    onError,
  });

  const reverseMut = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/v1/journals/${id}/reverse`, {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
        body: JSON.stringify({ reason: 'User initiated reversal' }),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['journals'] }),
    onError,
  });

  const periodMut = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'close' | 'reopen' }) =>
      apiFetch(`/api/v1/periods/${id}/${action}`, {
        method: 'POST',
        idempotencyKey: action === 'close' ? crypto.randomUUID() : undefined,
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['periods'] }),
    onError,
  });

  return (
    <AppShell title="General ledger">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-medium">General ledger</h1>
            <p className="text-sm text-[#5E6673]">Chart of accounts, immutable journal entries, and fiscal periods</p>
          </div>
          <div className="flex gap-2">
            {(['journals', 'accounts', 'periods'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`h-8 px-3 text-xs font-medium rounded-lg border capitalize ${tab === t ? 'bg-[#2457C5] text-[#FFFFFF] border-[#2457C5]' : 'bg-[#FFFFFF] text-[#5E6673] border-[#E3E6EB]'}`}
              >
                {t}
              </button>
            ))}
            {tab === 'journals' && (
              <button
                type="button"
                onClick={() => setShowNewJe((v) => !v)}
                className="h-8 px-3 text-xs font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF] hover:bg-[#1D48A8]"
              >
                {showNewJe ? 'Close form' : 'New journal entry'}
              </button>
            )}
          </div>
        </div>

        {tab === 'journals' && showNewJe && (
          <form
            onSubmit={(e) => { e.preventDefault(); createJeMut.mutate(); }}
            className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-5 grid grid-cols-1 md:grid-cols-4 gap-4"
          >
            <div>
              <label className="block text-xs font-medium text-[#5E6673] mb-1">Description</label>
              <input required value={jeForm.description} onChange={(e) => setJeForm({ ...jeForm, description: e.target.value })} placeholder="Office supplies adjustment" className="w-full h-9 px-3 text-sm border border-[#E3E6EB] rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#5E6673] mb-1">Debit account</label>
              <select value={jeForm.debitAccountId || postableAccounts[0]?.id || ''} onChange={(e) => setJeForm({ ...jeForm, debitAccountId: e.target.value })} className="w-full h-9 px-2 text-sm border border-[#E3E6EB] rounded-lg bg-[#FFFFFF]">
                {postableAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#5E6673] mb-1">Credit account</label>
              <select value={jeForm.creditAccountId || postableAccounts[1]?.id || ''} onChange={(e) => setJeForm({ ...jeForm, creditAccountId: e.target.value })} className="w-full h-9 px-2 text-sm border border-[#E3E6EB] rounded-lg bg-[#FFFFFF]">
                {postableAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
              </select>
            </div>
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label className="block text-xs font-medium text-[#5E6673] mb-1">Amount ($)</label>
                <input required value={jeForm.amount} onChange={(e) => setJeForm({ ...jeForm, amount: e.target.value })} className="w-full h-9 px-3 text-sm border border-[#E3E6EB] rounded-lg tabular-nums" />
              </div>
              <button type="submit" className="h-9 px-4 text-sm font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF]">
                Post
              </button>
            </div>
          </form>
        )}

        <div className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg overflow-hidden">
          {tab === 'journals' && (
            <table className="w-full text-sm">
              <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB]">
                <tr>
                  <th className="px-3 py-2 font-medium">Entry number</th>
                  <th className="px-3 py-2 font-medium">Date</th>
                  <th className="px-3 py-2 font-medium">Description</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E6EB]">
                {(journals?.items ?? []).map((j) => (
                  <tr key={j.id} className="h-9">
                    <td className="px-3 tabular-nums font-medium">{j.entry_number}</td>
                    <td className="px-3 tabular-nums text-[#5E6673]">{j.entry_date}</td>
                    <td className="px-3">{j.description}</td>
                    <td className="px-3"><StatusChip status={j.status} /></td>
                    <td className="px-3 text-right">
                      {j.status === 'POSTED' && (
                        <button
                          type="button"
                          onClick={() => setConfirmReverse({ id: j.id, entry_number: j.entry_number })}
                          className="h-7 px-2.5 text-xs rounded border border-[#E3E6EB] text-[#B42318] hover:bg-[#FEF2F2]"
                        >
                          Reverse entry
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'accounts' && (
            <table className="w-full text-sm">
              <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB]">
                <tr>
                  <th className="px-3 py-2 font-medium">Code</th>
                  <th className="px-3 py-2 font-medium">Account name</th>
                  <th className="px-3 py-2 font-medium">Type</th>
                  <th className="px-3 py-2 font-medium">Control</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E6EB]">
                {(accounts?.items ?? []).map((a) => (
                  <tr key={a.id} className="h-9">
                    <td className="px-3 tabular-nums font-medium">{a.code}</td>
                    <td className="px-3">{a.name}</td>
                    <td className="px-3 text-[#5E6673]">{a.account_type}</td>
                    <td className="px-3 text-xs text-[#5E6673]">{a.control_kind ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'periods' && (
            <table className="w-full text-sm">
              <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB]">
                <tr>
                  <th className="px-3 py-2 font-medium">Period</th>
                  <th className="px-3 py-2 font-medium">Start</th>
                  <th className="px-3 py-2 font-medium">End</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E6EB]">
                {(periods?.items ?? []).map((p) => (
                  <tr key={p.id} className="h-9">
                    <td className="px-3 font-medium tabular-nums">{p.name}</td>
                    <td className="px-3 tabular-nums text-[#5E6673]">{p.start_date}</td>
                    <td className="px-3 tabular-nums text-[#5E6673]">{p.end_date}</td>
                    <td className="px-3"><StatusChip status={p.status} /></td>
                    <td className="px-3 text-right">
                      {p.status === 'OPEN' ? (
                        <button type="button" onClick={() => setConfirmPeriod({ id: p.id, name: p.name, action: 'close' })} className="h-7 px-2.5 text-xs rounded border border-[#E3E6EB] hover:bg-[#F6F7F9]">
                          Close period
                        </button>
                      ) : (
                        <button type="button" onClick={() => setConfirmPeriod({ id: p.id, name: p.name, action: 'reopen' })} className="h-7 px-2.5 text-xs rounded border border-[#E3E6EB] hover:bg-[#F6F7F9]">
                          Reopen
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

      {confirmReverse && (
        <ConfirmDialog
          open={true}
          onOpenChange={(v) => !v && setConfirmReverse(null)}
          title="Reverse journal entry"
          recordName={confirmReverse.entry_number}
          description="This creates an equal and opposite mirror journal entry and marks the original entry as reversed."
          confirmLabel="Reverse entry"
          onConfirm={() => reverseMut.mutate(confirmReverse.id)}
        />
      )}
      {confirmPeriod && (
        <ConfirmDialog
          open={true}
          onOpenChange={(v) => !v && setConfirmPeriod(null)}
          title={confirmPeriod.action === 'close' ? 'Close fiscal period' : 'Reopen fiscal period'}
          recordName={confirmPeriod.name}
          description={confirmPeriod.action === 'close' ? 'Closing prevents any new postings into this period until reopened.' : 'Reopening allows new journal postings into this period and is recorded in the security audit log.'}
          confirmLabel={confirmPeriod.action === 'close' ? 'Close period' : 'Reopen period'}
          onConfirm={() => periodMut.mutate({ id: confirmPeriod.id, action: confirmPeriod.action })}
        />
      )}
      {errState && <ErrorBanner message={errState.msg} requestId={errState.rid} onDismiss={() => setErrState(null)} />}
    </AppShell>
  );
}
