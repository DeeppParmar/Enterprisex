'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { ConfirmDialog, ErrorBanner, StatusChip } from '@/components/UiPrimitives';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';

interface PoRow {
  id: string;
  po_number: string;
  vendor_name: string;
  order_date: string;
  status: string;
  vendor_status: string;
  total_amount?: string;
}

export default function PurchaseOrdersPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState<PoRow | null>(null);
  const [confirmReceive, setConfirmReceive] = useState<(PoRow & { lines: Array<Record<string, string>> }) | null>(null);
  const [pageSize, setPageSize] = useState<number>(() => {
    if (typeof window === 'undefined') return 25;
    return Number(sessionStorage.getItem('ex_po_page_size') ?? '25');
  });
  const [errState, setErrState] = useState<{ msg: string; rid?: string } | null>(null);
  const [poForm, setPoForm] = useState({
    vendorId: '', branchId: '', departmentId: '', warehouseId: '',
    itemId: '', qtyOrdered: '10.000', unitPrice: '25.0000', taxCodeId: '',
  });

  const { data, isLoading } = useQuery({
    queryKey: ['purchase-orders', statusFilter, pageSize],
    queryFn: () => apiFetch<{ items: PoRow[] }>(`/api/v1/purchase-orders?limit=${pageSize}${statusFilter ? `&status=${statusFilter}` : ''}`),
    enabled: !!user,
  });

  const { data: detail } = useQuery({
    queryKey: ['purchase-order', selectedId],
    queryFn: () => apiFetch<{ purchaseOrder: PoRow & { lines: Array<Record<string, string>>; receipts: Array<Record<string, string>> } }>(`/api/v1/purchase-orders/${selectedId}`),
    enabled: !!selectedId,
  });

  const { data: org } = useQuery({
    queryKey: ['org-structure'],
    queryFn: () => apiFetch<{ branches: Array<{ id: string; name: string }>; departments: Array<{ id: string; name: string }>; warehouses: Array<{ id: string; name: string }> }>('/api/v1/org-structure'),
    enabled: !!user && showCreate,
  });
  const { data: vendors } = useQuery({
    queryKey: ['vendors'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; name: string }> }>('/api/v1/vendors'),
    enabled: !!user && showCreate,
  });
  const { data: items } = useQuery({
    queryKey: ['items'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; sku: string; name: string }> }>('/api/v1/items'),
    enabled: !!user && showCreate,
  });
  const { data: taxCodes } = useQuery({
    queryKey: ['tax-codes'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; code: string }> }>('/api/v1/tax-codes'),
    enabled: !!user && showCreate,
  });

  const onError = (err: unknown) => {
    if (err instanceof ApiError) setErrState({ msg: err.payload.message, rid: err.payload.requestId });
  };

  const createMut = useMutation({
    mutationFn: () => apiFetch('/api/v1/purchase-orders', {
      method: 'POST',
      body: JSON.stringify({
        vendorId: poForm.vendorId || vendors?.items[0]?.id,
        branchId: poForm.branchId || org?.branches[0]?.id,
        departmentId: poForm.departmentId || org?.departments[0]?.id,
        warehouseId: poForm.warehouseId || org?.warehouses[0]?.id,
        orderDate: new Date().toISOString().slice(0, 10),
        lines: [{
          itemId: poForm.itemId || items?.items[0]?.id,
          qtyOrdered: poForm.qtyOrdered,
          unitPrice: poForm.unitPrice,
          taxCodeId: poForm.taxCodeId || taxCodes?.items[0]?.id,
        }],
      }),
    }),
    onSuccess: () => {
      setShowCreate(false);
      void qc.invalidateQueries({ queryKey: ['purchase-orders'] });
    },
    onError,
  });

  const submitMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/purchase-orders/${id}/submit`, { method: 'POST' }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['purchase-orders'] }); void qc.invalidateQueries({ queryKey: ['purchase-order', selectedId] }); },
    onError,
  });

  const cancelMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/purchase-orders/${id}/cancel`, { method: 'POST' }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['purchase-orders'] }); void qc.invalidateQueries({ queryKey: ['purchase-order', selectedId] }); },
    onError,
  });

  const receiveAllMut = useMutation({
    mutationFn: async (po: PoRow & { lines: Array<Record<string, string>> }) => {
      const openLines = po.lines
        .map((l) => ({ poLineId: l.id, rem: Number(l.qty_ordered) - Number(l.qty_received) }))
        .filter((l) => l.rem > 0)
        .map((l) => ({ poLineId: l.poLineId, qtyReceived: l.rem.toFixed(3) }));
      const gr = await apiFetch<{ receipt: { id: string } }>('/api/v1/goods-receipts', {
        method: 'POST',
        body: JSON.stringify({ poId: po.id, receiptDate: new Date().toISOString().slice(0, 10), lines: openLines }),
      });
      await apiFetch(`/api/v1/goods-receipts/${gr.receipt.id}/post`, {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
      });
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['purchase-orders'] }); void qc.invalidateQueries({ queryKey: ['purchase-order', selectedId] }); },
    onError,
  });

  const showAmounts = user?.role !== 'warehouse_operator';

  return (
    <AppShell title="Purchase orders">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-medium">Purchase orders</h1>
            <p className="text-sm text-[#5E6673]">Create vendor orders, route approvals, and record warehouse receipts</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {['', 'DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'RECEIVED'].map((s) => (
              <button
                key={s || 'ALL'}
                type="button"
                onClick={() => setStatusFilter(s)}
                className={`h-8 px-3 text-xs font-medium rounded-lg border ${
                  statusFilter === s
                    ? 'bg-[#2457C5] text-[#FFFFFF] border-[#2457C5]'
                    : 'bg-[#FFFFFF] text-[#5E6673] border-[#E3E6EB] hover:bg-[#F6F7F9]'
                }`}
              >
                {s ? s.replace(/_/g, ' ') : 'All'}
              </button>
            ))}
            <select
              aria-label="Rows per page"
              value={pageSize}
              onChange={(e) => {
                const n = Number(e.target.value);
                setPageSize(n);
                if (typeof window !== 'undefined') sessionStorage.setItem('ex_po_page_size', String(n));
              }}
              className="h-8 px-2 text-xs border border-[#E3E6EB] rounded-lg bg-[#FFFFFF] text-[#5E6673]"
            >
              <option value={25}>25 rows</option>
              <option value={50}>50 rows</option>
              <option value={100}>100 rows</option>
            </select>
            {user?.role === 'procurement_officer' && (
              <button
                type="button"
                onClick={() => setShowCreate((v) => !v)}
                className="h-8 px-3 text-xs font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF] hover:bg-[#1D48A8]"
              >
                {showCreate ? 'Close form' : 'New purchase order'}
              </button>
            )}
          </div>
        </div>

        {showCreate && (
          <form
            onSubmit={(e) => { e.preventDefault(); createMut.mutate(); }}
            className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-5 grid grid-cols-1 md:grid-cols-4 gap-4"
          >
            <div>
              <label className="block text-xs font-medium text-[#5E6673] mb-1">Vendor</label>
              <select value={poForm.vendorId || vendors?.items[0]?.id || ''} onChange={(e) => setPoForm({ ...poForm, vendorId: e.target.value })} className="w-full h-9 px-2 text-sm border border-[#E3E6EB] rounded-lg bg-[#FFFFFF]">
                {(vendors?.items ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#5E6673] mb-1">Branch & Warehouse</label>
              <select value={poForm.warehouseId || org?.warehouses[0]?.id || ''} onChange={(e) => setPoForm({ ...poForm, warehouseId: e.target.value })} className="w-full h-9 px-2 text-sm border border-[#E3E6EB] rounded-lg bg-[#FFFFFF]">
                {(org?.warehouses ?? []).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#5E6673] mb-1">Item</label>
              <select value={poForm.itemId || items?.items[0]?.id || ''} onChange={(e) => setPoForm({ ...poForm, itemId: e.target.value })} className="w-full h-9 px-2 text-sm border border-[#E3E6EB] rounded-lg bg-[#FFFFFF]">
                {(items?.items ?? []).map((it) => <option key={it.id} value={it.id}>{it.sku} · {it.name}</option>)}
              </select>
            </div>
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label className="block text-xs font-medium text-[#5E6673] mb-1">Qty</label>
                <input value={poForm.qtyOrdered} onChange={(e) => setPoForm({ ...poForm, qtyOrdered: e.target.value })} className="w-full h-9 px-2 text-sm border border-[#E3E6EB] rounded-lg tabular-nums" />
              </div>
              <div className="flex-1">
                <label className="block text-xs font-medium text-[#5E6673] mb-1">Price ($)</label>
                <input value={poForm.unitPrice} onChange={(e) => setPoForm({ ...poForm, unitPrice: e.target.value })} className="w-full h-9 px-2 text-sm border border-[#E3E6EB] rounded-lg tabular-nums" />
              </div>
              <button type="submit" className="h-9 px-4 text-sm font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF]">
                Create
              </button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg overflow-hidden">
            {isLoading ? (
              <div className="p-6 text-sm text-[#5E6673]">Loading purchase orders</div>
            ) : !data || data.items.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#5E6673]">No purchase orders match this filter.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB] sticky top-0">
                    <tr>
                      <th className="px-3 py-2 font-medium">Order number</th>
                      <th className="px-3 py-2 font-medium">Vendor</th>
                      <th className="px-3 py-2 font-medium">Date</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      {showAmounts && <th className="px-3 py-2 font-medium text-right">Total</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E3E6EB]">
                    {data.items.map((po) => (
                      <tr
                        key={po.id}
                        onClick={() => setSelectedId(po.id)}
                        className={`h-9 cursor-pointer hover:bg-[#F6F7F9] ${selectedId === po.id ? 'bg-[#F6F7F9]' : ''}`}
                      >
                        <td className="px-3 font-medium tabular-nums text-[#2457C5]">{po.po_number}</td>
                        <td className="px-3">{po.vendor_name}</td>
                        <td className="px-3 tabular-nums text-[#5E6673]">{po.order_date}</td>
                        <td className="px-3"><StatusChip status={po.status} /></td>
                        {showAmounts && (
                          <td className="px-3 text-right tabular-nums">
                            ${Number(po.total_amount ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <section className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-5">
            {!detail ? (
              <p className="text-sm text-[#5E6673]">Select a purchase order to inspect lines, receipts, and actions.</p>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start justify-between">
                  <div>
                    <h2 className="text-base font-medium tabular-nums">{detail.purchaseOrder.po_number}</h2>
                    <p className="text-xs text-[#5E6673]">{detail.purchaseOrder.vendor_name}</p>
                  </div>
                  <StatusChip status={detail.purchaseOrder.status} />
                </div>

                <div className="border-t border-[#E3E6EB] pt-3">
                  <div className="text-xs font-medium text-[#5E6673] mb-2">Order lines (received / ordered)</div>
                  <div className="space-y-2 text-sm">
                    {detail.purchaseOrder.lines.map((l) => (
                      <div key={l.id} className="flex justify-between">
                        <span>{l.item_name}</span>
                        <span className="tabular-nums text-[#5E6673]">
                          {l.qty_received} / {l.qty_ordered}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {user?.role === 'procurement_officer' && detail.purchaseOrder.status === 'DRAFT' && (
                  <div className="pt-3 border-t border-[#E3E6EB] flex gap-2">
                    <button
                      type="button"
                      onClick={() => submitMut.mutate(detail.purchaseOrder.id)}
                      className="h-9 px-3 text-sm font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF] hover:bg-[#1D48A8]"
                    >
                      Submit for approval
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmCancel(detail.purchaseOrder)}
                      className="h-9 px-3 text-sm rounded-lg border border-[#E3E6EB] text-[#B42318] hover:bg-[#FEF2F2]"
                    >
                      Cancel order
                    </button>
                  </div>
                )}

                {user?.role === 'warehouse_operator' && ['APPROVED', 'PARTIALLY_RECEIVED'].includes(detail.purchaseOrder.status) && (
                  <div className="pt-3 border-t border-[#E3E6EB]">
                    <button
                      type="button"
                      onClick={() => setConfirmReceive(detail.purchaseOrder)}
                      className="w-full h-9 px-3 text-sm font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF] hover:bg-[#1D48A8]"
                    >
                      Post goods receipt
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>

      {confirmCancel && (
        <ConfirmDialog
          open={true}
          onOpenChange={(v) => !v && setConfirmCancel(null)}
          title="Cancel purchase order"
          recordName={confirmCancel.po_number}
          description="This marks the purchase order as cancelled. It cannot be reopened."
          confirmLabel="Cancel order"
          onConfirm={() => cancelMut.mutate(confirmCancel.id)}
        />
      )}
      {confirmReceive && (
        <ConfirmDialog
          open={true}
          onOpenChange={(v) => !v && setConfirmReceive(null)}
          title="Post goods receipt"
          recordName={confirmReceive.po_number}
          description="Posting updates warehouse stock balances and records the inventory journal entry."
          confirmLabel="Post receipt"
          onConfirm={() => receiveAllMut.mutate(confirmReceive)}
        />
      )}
      {errState && <ErrorBanner message={errState.msg} requestId={errState.rid} onDismiss={() => setErrState(null)} />}
    </AppShell>
  );
}
