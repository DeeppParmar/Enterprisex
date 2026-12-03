'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { ApiError } from '@/lib/api';

const DEMO_ACCOUNTS = [
  { label: 'Finance Officer', email: 'fin1@acme.local', desc: 'Ledgers, invoices, payments, reports' },
  { label: 'Procurement Officer', email: 'proc1@acme.local', desc: 'Vendors, purchase orders' },
  { label: 'Warehouse Operator', email: 'wh1@acme.local', desc: 'Goods receipts, stock quantities' },
  { label: 'Sales Representative', email: 'sales1@acme.local', desc: 'Customers, sales orders' },
  { label: 'Department Manager', email: 'mgr1@acme.local', desc: 'Department approvals & overview' },
  { label: 'System Administrator', email: 'admin@acme.local', desc: 'Users, scopes, integrations, audit' },
];

export default function LoginPage() {
  const { login, user } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<{ msg: string; rid?: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    document.title = 'Sign in · EnterpriseX';
    if (user) {
      router.replace(user.role === 'erp_admin' ? '/admin' : '/dashboard');
    }
  }, [user, router]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email, password);
    } catch (err) {
      if (err instanceof ApiError) {
        setError({ msg: err.payload.message, rid: err.payload.requestId });
      } else {
        setError({
          msg: 'Cannot reach the API server. Locally, start services with run.bat. On Vercel, set NEXT_PUBLIC_API_URL to your hosted API URL.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-[#F6F7F9] p-4">
      <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-6">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-xl font-medium text-[#14181F]">EnterpriseX</h1>
            <p className="text-sm text-[#5E6673] mt-0.5">Sign in to your organization workspace</p>
          </div>
          <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-[#F6F7F9] text-[#5E6673] border border-[#E3E6EB]">
            SANDBOX
          </span>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-[#14181F] mb-1">
              Work email
            </label>
            <input
              id="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-describedby={error ? 'login-error' : undefined}
              className="w-full h-10 px-3 text-base bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2457C5]"
              placeholder="name@acme.local"
            />
          </div>
          <div>
            <label htmlFor="password" className="block text-sm font-medium text-[#14181F] mb-1">
              Password
            </label>
            <input
              id="password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-describedby={error ? 'login-error' : undefined}
              className="w-full h-10 px-3 text-base bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2457C5]"
            />
          </div>

          {error && (
            <div id="login-error" role="alert" className="text-sm text-[#B42318] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-3 py-2">
              {error.msg} {error.rid ? `(${error.rid})` : ''}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full h-10 bg-[#2457C5] text-[#FFFFFF] text-sm font-medium rounded-lg hover:bg-[#1D48A8] disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-[#2457C5] focus:ring-offset-2"
          >
            {submitting ? 'Signing in' : 'Sign in'}
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-[#E3E6EB]">
          <p className="text-xs font-medium text-[#5E6673] mb-2">Sandbox demo accounts (click to fill)</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.email}
                type="button"
                onClick={() => { setEmail(acc.email); setPassword('DemoPass123!'); }}
                className="text-left p-2 rounded-lg border border-[#E3E6EB] hover:bg-[#F6F7F9] focus:outline-none focus:ring-2 focus:ring-[#2457C5]"
              >
                <div className="text-xs font-medium text-[#14181F]">{acc.label}</div>
                <div className="text-[11px] text-[#5E6673] truncate">{acc.desc}</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}
