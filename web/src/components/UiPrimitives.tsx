'use client';

import React, { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  CheckCircle2,
  Clock,
  AlertTriangle,
  XCircle,
  Copy,
  X,
  Table as TableIcon,
  BarChart2,
  Info,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
} from 'recharts';

export function StatusChip({ status }: { status: string }) {
  const norm = status.toUpperCase();
  let cls = 'bg-[#F6F7F9] text-[#5E6673] border-[#E3E6EB]';
  let Icon = Clock;

  if (['APPROVED', 'POSTED', 'PAID', 'RECEIVED', 'FULFILLED', 'DONE', 'MATCHED', 'ACTIVE', 'OPEN'].includes(norm)) {
    cls = 'bg-[#ECFDF5] text-[#1B7F4B] border-[#A7F3D0]';
    Icon = CheckCircle2;
  } else if (['PENDING_APPROVAL', 'PENDING', 'PARTIALLY_RECEIVED', 'PARTIALLY_FULFILLED', 'REVIEW'].includes(norm)) {
    cls = 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]';
    Icon = AlertTriangle;
  } else if (['CANCELLED', 'REJECTED', 'VOID', 'FAILED', 'EXCEPTION', 'CLOSED', 'ERROR'].includes(norm)) {
    cls = 'bg-[#FEF2F2] text-[#B42318] border-[#FECACA]';
    Icon = XCircle;
  }

  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded border ${cls}`}>
      <Icon className="w-3.5 h-3.5" strokeWidth={1.5} />
      <span>{status.replace(/_/g, ' ')}</span>
    </span>
  );
}

export function ErrorBanner({
  message,
  requestId,
  onDismiss,
}: {
  message: string;
  requestId?: string;
  onDismiss: () => void;
}) {
  const [copied, setCopied] = useState(false);

  return (
    <div
      role="alert"
      className="fixed bottom-4 right-4 z-50 max-w-md bg-[#FFFFFF] border border-[#FECACA] rounded-lg shadow-lg p-4 flex items-start gap-3"
    >
      <XCircle className="w-5 h-5 text-[#B42318] shrink-0 mt-0.5" strokeWidth={1.5} />
      <div className="flex-1 text-sm">
        <div className="font-medium text-[#14181F]">{message}</div>
        {requestId && (
          <div className="mt-1 flex items-center gap-2 text-xs text-[#5E6673]">
            <span className="tabular-nums">Support ID: {requestId}</span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(requestId);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="inline-flex items-center gap-1 text-[#2457C5] hover:underline focus:outline-none focus:ring-2 focus:ring-[#2457C5] rounded"
            >
              <Copy className="w-3 h-3" strokeWidth={1.5} />
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss error"
        className="text-[#5E6673] hover:text-[#14181F] focus:outline-none focus:ring-2 focus:ring-[#2457C5] rounded"
      >
        <X className="w-4 h-4" strokeWidth={1.5} />
      </button>
    </div>
  );
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  recordName,
  description,
  confirmLabel,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  recordName: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-[#14181F]/30 z-40" />
        <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-full max-w-md bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg shadow-lg p-6">
          <Dialog.Title className="text-base font-medium text-[#14181F]">
            {title}: <span className="tabular-nums">{recordName}</span>
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-[#5E6673]">{description}</Dialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="h-9 px-3 text-sm rounded-lg border border-[#E3E6EB] bg-[#FFFFFF] text-[#14181F] hover:bg-[#F6F7F9]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => { onConfirm(); onOpenChange(false); }}
              className="h-9 px-4 text-sm font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF] hover:bg-[#1D48A8]"
            >
              {confirmLabel}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ConflictDialog({
  open,
  mine,
  theirs,
  onKeepMine,
  onTakeTheirs,
}: {
  open: boolean;
  mine: Record<string, unknown>;
  theirs: Record<string, unknown>;
  onKeepMine: () => void;
  onTakeTheirs: () => void;
}) {
  const keys = Array.from(new Set([...Object.keys(mine), ...Object.keys(theirs)])).filter(
    (k) => String(mine[k] ?? '') !== String(theirs[k] ?? '')
  );

  return (
    <Dialog.Root open={open}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-[#14181F]/30 z-40" />
        <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-full max-w-lg bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg shadow-lg p-6">
          <Dialog.Title className="text-base font-medium text-[#14181F]">
            Someone else updated this record
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-sm text-[#5E6673]">
            Compare your changes with the latest saved values before continuing.
          </Dialog.Description>
          <div className="mt-4 border border-[#E3E6EB] rounded-lg overflow-hidden text-sm">
            <table className="w-full">
              <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673]">
                <tr>
                  <th className="px-3 py-2 font-medium">Field</th>
                  <th className="px-3 py-2 font-medium">Your edit</th>
                  <th className="px-3 py-2 font-medium">Latest saved</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E6EB]">
                {keys.map((k) => (
                  <tr key={k}>
                    <td className="px-3 py-2 font-medium">{k}</td>
                    <td className="px-3 py-2 text-[#2457C5]">{String(mine[k] ?? '—')}</td>
                    <td className="px-3 py-2 text-[#5E6673]">{String(theirs[k] ?? '—')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={onTakeTheirs}
              className="h-9 px-3 text-sm rounded-lg border border-[#E3E6EB] bg-[#FFFFFF] text-[#14181F] hover:bg-[#F6F7F9]"
            >
              Take theirs
            </button>
            <button
              type="button"
              onClick={onKeepMine}
              className="h-9 px-4 text-sm font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF] hover:bg-[#1D48A8]"
            >
              Keep mine
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function formatCompactValue(v: number, unit: 'currency' | 'count'): string {
  if (unit === 'count') return String(Math.round(v));
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(0)}k`;
  return `${sign}$${abs.toFixed(0)}`;
}

function formatFullValue(v: number, unit: 'currency' | 'count'): string {
  if (unit === 'count') return v.toLocaleString('en-US');
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function ChartCard({
  title,
  subtitle,
  formula,
  data,
  unit = 'currency',
  kind = 'bar',
}: {
  title: string;
  subtitle?: string;
  formula: string;
  data: Array<{ label: string; value: number; highlight?: boolean }>;
  unit?: 'currency' | 'count';
  kind?: 'bar' | 'line';
}) {
  const [asTable, setAsTable] = useState(false);
  const [chartType, setChartType] = useState<'bar' | 'line'>(kind);
  const hasAnyNonZero = data.some((d) => d.value !== 0);

  return (
    <section className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-5">
      <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-medium text-[#14181F]">{title}</h2>
            <span title={formula} className="text-[#5E6673] cursor-help" aria-label={`Formula: ${formula}`}>
              <Info className="w-4 h-4" strokeWidth={1.5} />
            </span>
          </div>
          {subtitle && <p className="text-xs text-[#5E6673] mt-0.5">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-1.5">
          {!asTable && (
            <div className="inline-flex rounded-lg border border-[#E3E6EB] p-0.5 bg-[#F6F7F9]">
              <button
                type="button"
                onClick={() => setChartType('bar')}
                className={`h-7 px-2.5 text-xs font-medium rounded-md transition-colors ${
                  chartType === 'bar' ? 'bg-[#FFFFFF] text-[#14181F] border border-[#E3E6EB]' : 'text-[#5E6673] hover:text-[#14181F]'
                }`}
              >
                Bar
              </button>
              <button
                type="button"
                onClick={() => setChartType('line')}
                className={`h-7 px-2.5 text-xs font-medium rounded-md transition-colors ${
                  chartType === 'line' ? 'bg-[#FFFFFF] text-[#14181F] border border-[#E3E6EB]' : 'text-[#5E6673] hover:text-[#14181F]'
                }`}
              >
                Line
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => setAsTable((v) => !v)}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium rounded-lg border border-[#E3E6EB] text-[#5E6673] hover:text-[#14181F] hover:bg-[#F6F7F9]"
          >
            {asTable ? <BarChart2 className="w-3.5 h-3.5" strokeWidth={1.5} /> : <TableIcon className="w-3.5 h-3.5" strokeWidth={1.5} />}
            <span>{asTable ? 'View as chart' : 'View as table'}</span>
          </button>
        </div>
      </div>

      {asTable ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB]">
              <tr>
                <th className="px-3 py-2 font-medium">Category</th>
                <th className="px-3 py-2 font-medium text-right">{unit === 'currency' ? 'Amount' : 'Count'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E3E6EB]">
              {data.map((d) => (
                <tr key={d.label} className="h-9">
                  <td className="px-3">{d.label}</td>
                  <td className="px-3 text-right tabular-nums">{formatFullValue(d.value, unit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : !hasAnyNonZero ? (
        <div className="h-64 flex items-center justify-center text-sm text-[#5E6673] border border-dashed border-[#E3E6EB] rounded-lg">
          No posted activity recorded for this period yet.
        </div>
      ) : (
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            {chartType === 'bar' ? (
              <BarChart data={data} margin={{ top: 10, right: 12, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E3E6EB" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: '#5E6673', fontSize: 12 }} axisLine={{ stroke: '#E3E6EB' }} tickLine={false} />
                <YAxis
                  tickFormatter={(v: number) => formatCompactValue(v, unit)}
                  tick={{ fill: '#5E6673', fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                  width={56}
                />
                <Tooltip
                  cursor={{ fill: '#F6F7F9' }}
                  formatter={(val: number) => [formatFullValue(Number(val), unit), unit === 'currency' ? 'Balance' : 'Items']}
                  contentStyle={{ backgroundColor: '#FFFFFF', border: '1px solid #E3E6EB', borderRadius: '8px', fontSize: '12px', color: '#14181F' }}
                />
                <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={44}>
                  {data.map((entry, idx) => (
                    <Cell key={entry.label} fill={entry.highlight || idx === 0 ? '#2457C5' : '#94A3B8'} />
                  ))}
                </Bar>
              </BarChart>
            ) : (
              <LineChart data={data} margin={{ top: 10, right: 12, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E3E6EB" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: '#5E6673', fontSize: 12 }} axisLine={{ stroke: '#E3E6EB' }} tickLine={false} />
                <YAxis
                  tickFormatter={(v: number) => formatCompactValue(v, unit)}
                  tick={{ fill: '#5E6673', fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                  width={56}
                />
                <Tooltip
                  formatter={(val: number) => [formatFullValue(Number(val), unit), unit === 'currency' ? 'Balance' : 'Items']}
                  contentStyle={{ backgroundColor: '#FFFFFF', border: '1px solid #E3E6EB', borderRadius: '8px', fontSize: '12px', color: '#14181F' }}
                />
                <Line
                  type="monotone"
                  dataKey="value"
                  stroke="#2457C5"
                  strokeWidth={2}
                  dot={{ r: 3.5, fill: '#2457C5', strokeWidth: 0 }}
                  activeDot={{ r: 5, fill: '#2457C5' }}
                />
              </LineChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

export function RankedMetricList({
  title,
  items,
}: {
  title: string;
  items: Array<{ label: string; displayValue: string; pct: number }>;
}) {
  return (
    <section className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-5">
      <h2 className="text-base font-medium text-[#14181F] mb-3">{title}</h2>
      <div className="space-y-3">
        {items.map((item) => (
          <div key={item.label} className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-[#5E6673]">{item.label}</span>
              <span className="font-medium tabular-nums text-[#14181F]">{item.displayValue}</span>
            </div>
            <div className="h-1.5 w-full bg-[#F6F7F9] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#2457C5] rounded-full"
                style={{ width: `${Math.max(0, Math.min(100, item.pct))}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
