'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  ShoppingCart,
  Package,
  TrendingUp,
  FileText,
  CreditCard,
  CheckSquare,
  BookOpen,
  BarChart3,
  Building2,
  Shield,
  Search,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Users,
} from 'lucide-react';
import { Role, ROLE_LABELS, useAuth } from '@/lib/auth';
import { apiFetch } from '@/lib/api';

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  roles: Role[];
}

const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard, roles: ['finance_officer', 'procurement_officer', 'warehouse_operator', 'sales_user', 'department_manager'] },
  { href: '/approvals', label: 'Approvals', icon: CheckSquare, roles: ['finance_officer', 'department_manager', 'procurement_officer'] },
  { href: '/purchase-orders', label: 'Purchase orders', icon: ShoppingCart, roles: ['procurement_officer', 'warehouse_operator', 'finance_officer', 'department_manager'] },
  { href: '/vendors', label: 'Vendors', icon: Building2, roles: ['procurement_officer', 'finance_officer'] },
  { href: '/inventory', label: 'Inventory', icon: Package, roles: ['warehouse_operator', 'sales_user', 'procurement_officer', 'finance_officer'] },
  { href: '/sales-orders', label: 'Sales orders', icon: TrendingUp, roles: ['sales_user', 'warehouse_operator', 'finance_officer', 'department_manager'] },
  { href: '/customers', label: 'Customers', icon: Users, roles: ['sales_user', 'finance_officer'] },
  { href: '/invoices', label: 'Invoices', icon: FileText, roles: ['finance_officer', 'procurement_officer', 'sales_user'] },
  { href: '/payments', label: 'Payments', icon: CreditCard, roles: ['finance_officer'] },
  { href: '/finance', label: 'General ledger', icon: BookOpen, roles: ['finance_officer'] },
  { href: '/reports', label: 'Reports', icon: BarChart3, roles: ['finance_officer', 'procurement_officer', 'warehouse_operator', 'sales_user', 'department_manager'] },
  { href: '/admin', label: 'Administration', icon: Shield, roles: ['erp_admin'] },
];

interface SearchResults {
  vendors: Array<{ id: string; code: string; name: string }>;
  customers: Array<{ id: string; code: string; name: string }>;
  items: Array<{ id: string; sku: string; name: string }>;
  purchaseOrders: Array<{ id: string; po_number: string; status: string }>;
  salesOrders: Array<{ id: string; so_number: string; status: string }>;
}

export function AppShell({ children, title }: { children: React.ReactNode; title: string }) {
  const { user, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResults | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = `${title} · EnterpriseX`;
  }, [title]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        e.preventDefault();
        searchRef.current?.focus();
      }
      if (e.key === 'Escape') {
        setResults(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!query.trim()) {
      setResults(null);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await apiFetch<SearchResults>(`/api/v1/search?q=${encodeURIComponent(query)}`);
        setResults(res);
      } catch {}
    }, 200);
    return () => clearTimeout(t);
  }, [query]);

  if (!user) return null;

  const visibleNav = NAV_ITEMS.filter((item) => item.roles.includes(user.role));
  const initials = user.fullName
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F7F9] text-[#14181F]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:bg-[#FFFFFF] focus:px-3 focus:py-2 focus:rounded-lg focus:ring-2 focus:ring-[#2457C5]"
      >
        Skip to content
      </a>

      {/* Top bar */}
      <header className="h-14 bg-[#FFFFFF] border-b border-[#E3E6EB] px-4 flex items-center justify-between gap-4 sticky top-0 z-30">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
            className="hidden md:inline-flex items-center justify-center w-8 h-8 rounded-lg text-[#5E6673] hover:bg-[#F6F7F9] focus:outline-none focus:ring-2 focus:ring-[#2457C5]"
          >
            {collapsed ? <PanelLeftOpen className="w-4 h-4" strokeWidth={1.5} /> : <PanelLeftClose className="w-4 h-4" strokeWidth={1.5} />}
          </button>
          <span className="font-medium text-[15px] tracking-tight text-[#14181F]">EnterpriseX</span>
          <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-[#F6F7F9] text-[#5E6673] border border-[#E3E6EB]">
            SANDBOX · synthetic data
          </span>
        </div>

        {/* Search */}
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#5E6673] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.5} />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search orders, vendors, items"
            aria-label="Global search"
            className="w-full h-9 pl-9 pr-10 text-sm bg-[#F6F7F9] border border-[#E3E6EB] rounded-lg focus:bg-[#FFFFFF] focus:outline-none focus:ring-2 focus:ring-[#2457C5]"
          />
          <kbd className="hidden sm:inline-block absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-[#5E6673] bg-[#FFFFFF] border border-[#E3E6EB] rounded px-1.5 py-0.5">
            /
          </kbd>

          {results && (
            <div className="absolute left-0 right-0 mt-1 bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg shadow-lg p-2 z-50 max-h-80 overflow-y-auto text-sm">
              {results.purchaseOrders.length > 0 && (
                <div className="mb-2">
                  <div className="px-2 py-1 text-xs font-medium text-[#5E6673]">Purchase orders</div>
                  {results.purchaseOrders.map((po) => (
                    <button
                      key={po.id}
                      type="button"
                      onClick={() => { setResults(null); setQuery(''); router.push(`/purchase-orders?id=${po.id}`); }}
                      className="w-full text-left px-2 py-1.5 rounded hover:bg-[#F6F7F9] flex justify-between"
                    >
                      <span className="tabular-nums">{po.po_number}</span>
                      <span className="text-xs text-[#5E6673]">{po.status}</span>
                    </button>
                  ))}
                </div>
              )}
              {results.vendors.length > 0 && (
                <div className="mb-2">
                  <div className="px-2 py-1 text-xs font-medium text-[#5E6673]">Vendors</div>
                  {results.vendors.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => { setResults(null); setQuery(''); router.push(`/vendors?id=${v.id}`); }}
                      className="w-full text-left px-2 py-1.5 rounded hover:bg-[#F6F7F9]"
                    >
                      {v.code} · {v.name}
                    </button>
                  ))}
                </div>
              )}
              {results.items.length > 0 && (
                <div>
                  <div className="px-2 py-1 text-xs font-medium text-[#5E6673]">Items</div>
                  {results.items.map((it) => (
                    <button
                      key={it.id}
                      type="button"
                      onClick={() => { setResults(null); setQuery(''); router.push(`/inventory`); }}
                      className="w-full text-left px-2 py-1.5 rounded hover:bg-[#F6F7F9]"
                    >
                      <span className="tabular-nums">{it.sku}</span> · {it.name}
                    </button>
                  ))}
                </div>
              )}
              {results.purchaseOrders.length === 0 && results.vendors.length === 0 && results.items.length === 0 && (
                <div className="px-2 py-2 text-xs text-[#5E6673]">No matching records found</div>
              )}
            </div>
          )}
        </div>

        {/* User menu */}
        <div className="flex items-center gap-3">
          <div className="hidden sm:block text-right">
            <div className="text-sm font-medium leading-tight">{user.fullName}</div>
            <div className="text-xs text-[#5E6673]">{ROLE_LABELS[user.role]}</div>
          </div>
          <div className="w-8 h-8 rounded-full bg-[#2457C5] text-[#FFFFFF] text-xs font-medium flex items-center justify-center">
            {initials}
          </div>
          <button
            type="button"
            onClick={() => void logout().then(() => router.push('/login'))}
            aria-label="Sign out"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#5E6673] hover:text-[#14181F] hover:bg-[#F6F7F9] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2457C5]"
          >
            <LogOut className="w-4 h-4" strokeWidth={1.5} />
            <span className="hidden md:inline">Sign out</span>
          </button>
        </div>
      </header>

      <div className="flex flex-1">
        {/* Desktop left rail */}
        <aside
          className={`hidden md:flex flex-col bg-[#FFFFFF] border-r border-[#E3E6EB] py-4 px-2 gap-1 transition-[width] duration-100 ${
            collapsed ? 'w-14' : 'w-60'
          }`}
        >
          {visibleNav.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`h-9 px-2.5 rounded-lg flex items-center gap-2.5 text-sm transition-colors focus:outline-none focus:ring-2 focus:ring-[#2457C5] ${
                  active
                    ? 'bg-[#F6F7F9] text-[#14181F] font-medium border border-[#E3E6EB]'
                    : 'text-[#5E6673] hover:bg-[#F6F7F9] hover:text-[#14181F]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </Link>
            );
          })}
        </aside>

        {/* Main content */}
        <main id="main-content" className="flex-1 p-4 md:p-6 pb-20 md:pb-8">
          <div className="max-w-[1280px] mx-auto">{children}</div>
        </main>
      </div>

      {/* Mobile bottom tab bar */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-[#FFFFFF] border-t border-[#E3E6EB] flex justify-around py-1.5 z-30">
        {visibleNav.slice(0, 5).map((item) => {
          const active = pathname === item.href;
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center gap-0.5 px-2 py-1 text-[11px] ${
                active ? 'text-[#2457C5] font-medium' : 'text-[#5E6673]'
              }`}
            >
              <Icon className="w-4 h-4" strokeWidth={1.5} />
              <span>{item.label.split(' ')[0]}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
