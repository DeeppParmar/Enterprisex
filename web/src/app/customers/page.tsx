'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { ErrorBanner } from '@/components/UiPrimitives';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function CustomersPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ code: '', name: '', email: '' });
  const [errState, setErrState] = useState<{ msg: string; rid?: string } | null>(null);

  const { data } = useQuery({
    queryKey: ['customers'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; code: string; name: string; email?: string; payment_terms_days: number }> }>('/api/v1/customers'),
    enabled: !!user,
  });

  const createMut = useMutation({
    mutationFn: () => apiFetch('/api/v1/customers', { method: 'POST', body: JSON.stringify(form) }),
    onSuccess: () => {
      setShowCreate(false);
      setForm({ code: '', name: '', email: '' });
      void qc.invalidateQueries({ queryKey: ['customers'] });
    },
    onError: (err) => { if (err instanceof ApiError) setErrState({ msg: err.payload.message, rid: err.payload.requestId }); },
  });

  return (
    <AppShell title="Customers">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-medium">Customers</h1>
            <p className="text-sm text-[#5E6673]">Customer accounts and payment terms</p>
          </div>
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="h-9 px-4 text-sm font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF] hover:bg-[#1D48A8]"
          >
            {showCreate ? 'Close form' : 'Add customer'}
          </button>
        </div>

        {showCreate && (
          <form
            onSubmit={(e) => { e.preventDefault(); createMut.mutate(); }}
            className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-5 grid grid-cols-1 md:grid-cols-4 gap-4"
          >
            <div>
              <label className="block text-xs font-medium text-[#5E6673] mb-1">Code</label>
              <input required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="C-099" className="w-full h-9 px-3 text-sm border border-[#E3E6EB] rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#5E6673] mb-1">Customer name</label>
              <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full h-9 px-3 text-sm border border-[#E3E6EB] rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#5E6673] mb-1">Billing email</label>
              <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full h-9 px-3 text-sm border border-[#E3E6EB] rounded-lg" />
            </div>
            <div className="flex items-end">
              <button type="submit" className="h-9 px-4 text-sm font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF]">
                Save customer
              </button>
            </div>
          </form>
        )}

        <div className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB]">
              <tr>
                <th className="px-3 py-2 font-medium">Code</th>
                <th className="px-3 py-2 font-medium">Name</th>
                <th className="px-3 py-2 font-medium">Email</th>
                <th className="px-3 py-2 font-medium text-right">Terms (days)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E3E6EB]">
              {(data?.items ?? []).map((c) => (
                <tr key={c.id} className="h-9">
                  <td className="px-3 tabular-nums font-medium">{c.code}</td>
                  <td className="px-3">{c.name}</td>
                  <td className="px-3 text-[#5E6673]">{c.email ?? '—'}</td>
                  <td className="px-3 text-right tabular-nums">{c.payment_terms_days}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {errState && <ErrorBanner message={errState.msg} requestId={errState.rid} onDismiss={() => setErrState(null)} />}
    </AppShell>
  );
}
