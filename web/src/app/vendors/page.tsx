'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { ConflictDialog, ErrorBanner } from '@/components/UiPrimitives';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';

interface VendorRow {
  id: string;
  code: string;
  name: string;
  payment_terms_days: number;
  email?: string;
  tax_id?: string;
  bank_account?: string;
  version: number;
}

export default function VendorsPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ code: '', name: '', taxId: '', email: '' });
  const [dupWarning, setDupWarning] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ mine: Record<string, unknown>; theirs: Record<string, unknown> } | null>(null);
  const [errState, setErrState] = useState<{ msg: string; rid?: string } | null>(null);

  const { data } = useQuery({
    queryKey: ['vendors'],
    queryFn: () => apiFetch<{ items: VendorRow[] }>('/api/v1/vendors'),
    enabled: !!user,
  });

  const { data: detail } = useQuery({
    queryKey: ['vendor', selectedId],
    queryFn: () => apiFetch<{ vendor: VendorRow }>(`/api/v1/vendors/${selectedId}`),
    enabled: !!selectedId,
  });

  const createMut = useMutation({
    mutationFn: () => apiFetch('/api/v1/vendors', { method: 'POST', body: JSON.stringify(form) }),
    onSuccess: () => {
      setShowCreate(false);
      setDupWarning(null);
      setForm({ code: '', name: '', taxId: '', email: '' });
      void qc.invalidateQueries({ queryKey: ['vendors'] });
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        if (err.status === 409 && err.payload.code === 'DUPLICATE') {
          setDupWarning(err.payload.existingId ? `A matching vendor already exists (${err.payload.existingId})` : 'A matching vendor already exists');
        } else {
          setErrState({ msg: err.payload.message, rid: err.payload.requestId });
        }
      }
    },
  });

  return (
    <AppShell title="Vendors">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-medium">Vendors</h1>
            <p className="text-sm text-[#5E6673]">Supplier directory with role-filtered tax and bank details</p>
          </div>
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="h-9 px-4 text-sm font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF] hover:bg-[#1D48A8]"
          >
            {showCreate ? 'Close form' : 'Add vendor'}
          </button>
        </div>

        {showCreate && (
          <form
            onSubmit={(e) => { e.preventDefault(); createMut.mutate(); }}
            className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-5 grid grid-cols-1 md:grid-cols-4 gap-4"
          >
            <div>
              <label className="block text-xs font-medium text-[#5E6673] mb-1">Code</label>
              <input required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="w-full h-9 px-3 text-sm border border-[#E3E6EB] rounded-lg" placeholder="V-099" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#5E6673] mb-1">Vendor name</label>
              <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full h-9 px-3 text-sm border border-[#E3E6EB] rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#5E6673] mb-1">Tax ID</label>
              <input required value={form.taxId} onChange={(e) => setForm({ ...form, taxId: e.target.value })} className="w-full h-9 px-3 text-sm border border-[#E3E6EB] rounded-lg" placeholder="US-TAX-100001" />
            </div>
            <div className="flex items-end">
              <button type="submit" className="h-9 px-4 text-sm font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF]">
                Save vendor
              </button>
            </div>
            {dupWarning && (
              <div className="md:col-span-4 text-sm text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] rounded-lg px-3 py-2">
                {dupWarning}
              </div>
            )}
          </form>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB]">
                <tr>
                  <th className="px-3 py-2 font-medium">Code</th>
                  <th className="px-3 py-2 font-medium">Name</th>
                  <th className="px-3 py-2 font-medium text-right">Terms (days)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E6EB]">
                {(data?.items ?? []).map((v) => (
                  <tr key={v.id} onClick={() => setSelectedId(v.id)} className="h-9 cursor-pointer hover:bg-[#F6F7F9]">
                    <td className="px-3 font-medium tabular-nums text-[#2457C5]">{v.code}</td>
                    <td className="px-3">{v.name}</td>
                    <td className="px-3 text-right tabular-nums">{v.payment_terms_days}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <section className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-5">
            {!detail ? (
              <p className="text-sm text-[#5E6673]">Select a vendor to view masked tax and bank details.</p>
            ) : (
              <div className="space-y-3 text-sm">
                <h2 className="text-base font-medium">{detail.vendor.name}</h2>
                <div className="flex justify-between"><span className="text-[#5E6673]">Code</span><span className="tabular-nums">{detail.vendor.code}</span></div>
                <div className="flex justify-between"><span className="text-[#5E6673]">Tax ID</span><span className="tabular-nums">{detail.vendor.tax_id ?? 'Hidden by policy'}</span></div>
                <div className="flex justify-between"><span className="text-[#5E6673]">Bank account</span><span className="tabular-nums">{detail.vendor.bank_account ?? 'Hidden by policy'}</span></div>
                <div className="flex justify-between"><span className="text-[#5E6673]">Payment terms</span><span className="tabular-nums">{detail.vendor.payment_terms_days} days</span></div>
              </div>
            )}
          </section>
        </div>
      </div>

      {conflict && (
        <ConflictDialog
          open={true}
          mine={conflict.mine}
          theirs={conflict.theirs}
          onKeepMine={() => setConflict(null)}
          onTakeTheirs={() => setConflict(null)}
        />
      )}
      {errState && <ErrorBanner message={errState.msg} requestId={errState.rid} onDismiss={() => setErrState(null)} />}
    </AppShell>
  );
}
