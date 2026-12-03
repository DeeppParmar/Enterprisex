'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';

interface StockRow {
  id: string;
  sku: string;
  item_name: string;
  uom: string;
  warehouse_code: string;
  qty: string;
  reorder_level: string;
  avg_cost?: string;
  value?: string;
}

export default function InventoryPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<'balances' | 'movements'>('balances');

  const { data: balances } = useQuery({
    queryKey: ['stock-balances'],
    queryFn: () => apiFetch<{ items: StockRow[] }>('/api/v1/stock/balances'),
    enabled: !!user,
  });

  const { data: movements } = useQuery({
    queryKey: ['stock-movements'],
    queryFn: () => apiFetch<{ items: Array<Record<string, string>> }>('/api/v1/stock/movements'),
    enabled: !!user && tab === 'movements' && user.role !== 'sales_user',
  });

  const showCost = user && !['warehouse_operator', 'sales_user'].includes(user.role);

  return (
    <AppShell title="Inventory">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-medium">Inventory</h1>
            <p className="text-sm text-[#5E6673]">Real-time stock quantities by warehouse</p>
          </div>
          {user?.role !== 'sales_user' && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setTab('balances')}
                className={`h-8 px-3 text-xs font-medium rounded-lg border ${tab === 'balances' ? 'bg-[#2457C5] text-[#FFFFFF] border-[#2457C5]' : 'bg-[#FFFFFF] text-[#5E6673] border-[#E3E6EB]'}`}
              >
                Stock balances
              </button>
              <button
                type="button"
                onClick={() => setTab('movements')}
                className={`h-8 px-3 text-xs font-medium rounded-lg border ${tab === 'movements' ? 'bg-[#2457C5] text-[#FFFFFF] border-[#2457C5]' : 'bg-[#FFFFFF] text-[#5E6673] border-[#E3E6EB]'}`}
              >
                Movement ledger
              </button>
            </div>
          )}
        </div>

        <div className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg overflow-hidden">
          {tab === 'balances' ? (
            <table className="w-full text-sm">
              <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB]">
                <tr>
                  <th className="px-3 py-2 font-medium">SKU</th>
                  <th className="px-3 py-2 font-medium">Item</th>
                  <th className="px-3 py-2 font-medium">Warehouse</th>
                  <th className="px-3 py-2 font-medium text-right">On hand</th>
                  {showCost && <th className="px-3 py-2 font-medium text-right">Avg cost</th>}
                  {showCost && <th className="px-3 py-2 font-medium text-right">Valuation</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E6EB]">
                {(balances?.items ?? []).map((row) => (
                  <tr key={row.id} className="h-9">
                    <td className="px-3 tabular-nums font-medium">{row.sku}</td>
                    <td className="px-3">{row.item_name}</td>
                    <td className="px-3 text-[#5E6673]">{row.warehouse_code}</td>
                    <td className="px-3 text-right tabular-nums">{row.qty} {row.uom}</td>
                    {showCost && <td className="px-3 text-right tabular-nums">${row.avg_cost}</td>}
                    {showCost && <td className="px-3 text-right tabular-nums">${row.value}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB]">
                <tr>
                  <th className="px-3 py-2 font-medium">SKU</th>
                  <th className="px-3 py-2 font-medium">Kind</th>
                  <th className="px-3 py-2 font-medium">Warehouse</th>
                  <th className="px-3 py-2 font-medium text-right">Qty</th>
                  {showCost && <th className="px-3 py-2 font-medium text-right">Value</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E6EB]">
                {(movements?.items ?? []).map((m) => (
                  <tr key={m.id} className="h-9">
                    <td className="px-3 tabular-nums">{m.sku}</td>
                    <td className="px-3">{m.movement_kind}</td>
                    <td className="px-3 text-[#5E6673]">{m.warehouse_code}</td>
                    <td className="px-3 text-right tabular-nums">{m.qty}</td>
                    {showCost && <td className="px-3 text-right tabular-nums">${m.value}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </AppShell>
  );
}
