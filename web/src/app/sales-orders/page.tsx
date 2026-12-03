'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { ConfirmDialog, ErrorBanner, StatusChip } from '@/components/UiPrimitives';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';

interface SoRow {
  id: string;
  so_number: string;
  customer_name: string;
  order_date: string;
  status: string;
  total_amount?: string;
}

export default function SalesOrdersPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [confirmFulfil, setConfirmFulfil] = useState<SoRow | null>(null);
  const [errState, setErrState] = useState<{ msg: string; rid?: string } | null>(null);
  const [soForm, setSoForm] = useState({ customerId: '', itemId: '', qtyOrdered: '2.000', unitPrice: '45.0000' });

  const { data } = useQuery({
    queryKey: ['sales-orders'],
    queryFn: () => apiFetch<{ items: SoRow[] }>('/api/v1/sales-orders'),
    enabled: !!user,
  });

  const { data: customers } = useQuery({
    queryKey: ['customers'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; name: string }> }>('/api/v1/customers'),
    enabled: !!user && showCreate,
  });
  const { data: org } = useQuery({
    queryKey: ['org-structure'],
    queryFn: () => apiFetch<{ branches: Array<{ id: string }>; warehouses: Array<{ id: string }> }>('/api/v1/org-structure'),
    enabled: !!user && showCreate,
  });
  const { data: items } = useQuery({
    queryKey: ['items'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; sku: string; name: string }> }>('/api/v1/items'),
    enabled: !!user && showCreate,
  });
  const { data: taxCodes } = useQuery({
    queryKey: ['tax-codes'],
    queryFn: () => apiFetch<{ items: Array<{ id: string }> }>('/api/v1/tax-codes'),
    enabled: !!user && showCreate,
  });

  const onError = (err: unknown) => {
    if (err instanceof ApiError) setErrState({ msg: err.payload.message, rid: err.payload.requestId });
  };

  const createMut = useMutation({
    mutationFn: () => apiFetch('/api/v1/sales-orders', {
      method: 'POST',
      body: JSON.stringify({
        customerId: soForm.customerId || customers?.items[0]?.id,
        branchId: org?.branches[0]?.id,
        warehouseId: org?.warehouses[0]?.id,
        orderDate: new Date().toISOString().slice(0, 10),
        lines: [{
          itemId: soForm.itemId || items?.items[0]?.id,
          qtyOrdered: soForm.qtyOrdered,
          unitPrice: soForm.unitPrice,
          taxCodeId: taxCodes?.items[0]?.id,
        }],
      }),
    }),
    onSuccess: () => { setShowCreate(false); void qc.invalidateQueries({ queryKey: ['sales-orders'] }); },
    onError,
  });

  const actionMut = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'confirm' | 'fulfil' }) =>
      apiFetch(`/api/v1/sales-orders/${id}/${action}`, {
        method: 'POST',
        idempotencyKey: action === 'fulfil' ? crypto.randomUUID() : undefined,
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['sales-orders'] }),
    onError,
  });

  const showAmounts = user?.role !== 'warehouse_operator';

  return (
    <AppShell title="Sales orders">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-medium">Sales orders</h1>
            <p className="text-sm text-[#5E6673]">Customer orders, stock confirmation, and warehouse fulfilment</p>
          </div>
          {user?.role === 'sales_user' && (
            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              className="h-9 px-4 text-sm font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF] hover:bg-[#1D48A8]"
            >
              {showCreate ? 'Close form' : 'New sales order'}
            </button>
          )}
        </div>

        {showCreate && (
          <form
            onSubmit={(e) => { e.preventDefault(); createMut.mutate(); }}
            className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-5 grid grid-cols-1 md:grid-cols-4 gap-4"
          >
            <div>
              <label className="block text-xs font-medium text-[#5E6673] mb-1">Customer</label>
              <select value={soForm.customerId || customers?.items[0]?.id || ''} onChange={(e) => setSoForm({ ...soForm, customerId: e.target.value })} className="w-full h-9 px-2 text-sm border border-[#E3E6EB] rounded-lg bg-[#FFFFFF]">
                {(customers?.items ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#5E6673] mb-1">Item</label>
              <select value={soForm.itemId || items?.items[0]?.id || ''} onChange={(e) => setSoForm({ ...soForm, itemId: e.target.value })} className="w-full h-9 px-2 text-sm border border-[#E3E6EB] rounded-lg bg-[#FFFFFF]">
                {(items?.items ?? []).map((it) => <option key={it.id} value={it.id}>{it.sku} · {it.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#5E6673] mb-1">Qty</label>
              <input value={soForm.qtyOrdered} onChange={(e) => setSoForm({ ...soForm, qtyOrdered: e.target.value })} className="w-full h-9 px-2 text-sm border border-[#E3E6EB] rounded-lg tabular-nums" />
            </div>
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label className="block text-xs font-medium text-[#5E6673] mb-1">Price ($)</label>
                <input value={soForm.unitPrice} onChange={(e) => setSoForm({ ...soForm, unitPrice: e.target.value })} className="w-full h-9 px-2 text-sm border border-[#E3E6EB] rounded-lg tabular-nums" />
              </div>
              <button type="submit" className="h-9 px-4 text-sm font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF]">
                Create
              </button>
            </div>
          </form>
        )}

        <div className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB]">
              <tr>
                <th className="px-3 py-2 font-medium">Order number</th>
                <th className="px-3 py-2 font-medium">Customer</th>
                <th className="px-3 py-2 font-medium">Date</th>
                <th className="px-3 py-2 font-medium">Status</th>
                {showAmounts && <th className="px-3 py-2 font-medium text-right">Total</th>}
                <th className="px-3 py-2 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E3E6EB]">
              {(data?.items ?? []).map((so) => (
                <tr key={so.id} className="h-9">
                  <td className="px-3 font-medium tabular-nums">{so.so_number}</td>
                  <td className="px-3">{so.customer_name}</td>
                  <td className="px-3 tabular-nums text-[#5E6673]">{so.order_date}</td>
                  <td className="px-3"><StatusChip status={so.status} /></td>
                  {showAmounts && <td className="px-3 text-right tabular-nums">${so.total_amount}</td>}
                  <td className="px-3 text-right">
                    {user?.role === 'sales_user' && so.status === 'DRAFT' && (
                      <button
                        type="button"
                        onClick={() => actionMut.mutate({ id: so.id, action: 'confirm' })}
                        className="h-7 px-2.5 text-xs font-medium rounded bg-[#2457C5] text-[#FFFFFF]"
                      >
                        Confirm
                      </button>
                    )}
                    {user?.role === 'warehouse_operator' && so.status === 'CONFIRMED' && (
                      <button
                        type="button"
                        onClick={() => setConfirmFulfil(so)}
                        className="h-7 px-2.5 text-xs font-medium rounded bg-[#2457C5] text-[#FFFFFF]"
                      >
                        Fulfil items
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {confirmFulfil && (
        <ConfirmDialog
          open={true}
          onOpenChange={(v) => !v && setConfirmFulfil(null)}
          title="Fulfil sales order"
          recordName={confirmFulfil.so_number}
          description="Fulfilling deducts stock from the warehouse and posts the cost of goods sold journal entry."
          confirmLabel="Fulfil items"
          onConfirm={() => actionMut.mutate({ id: confirmFulfil.id, action: 'fulfil' })}
        />
      )}
      {errState && <ErrorBanner message={errState.msg} requestId={errState.rid} onDismiss={() => setErrState(null)} />}
    </AppShell>
  );
}
