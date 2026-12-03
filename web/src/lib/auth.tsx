'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { apiFetch, setAccessToken } from './api';

export type Role =
  | 'procurement_officer'
  | 'warehouse_operator'
  | 'sales_user'
  | 'finance_officer'
  | 'department_manager'
  | 'erp_admin';

export interface AuthUser {
  id: string;
  orgId: string;
  email: string;
  fullName: string;
  role: Role;
  approvalLimit: string;
  grants: Array<{ scopeType: string; scopeId: string }>;
}

export const ROLE_LABELS: Record<Role, string> = {
  procurement_officer: 'Procurement Officer',
  warehouse_operator: 'Warehouse Operator',
  sales_user: 'Sales Representative',
  finance_officer: 'Finance Officer',
  department_manager: 'Department Manager',
  erp_admin: 'System Administrator',
};

interface AuthCtx {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const res = await apiFetch<{ user: AuthUser }>('/api/v1/me');
        setUser(res.user);
      } catch {
        setUser(null);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function login(email: string, password: string) {
    const res = await apiFetch<{ accessToken: string; user: AuthUser }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setAccessToken(res.accessToken);
    setUser(res.user);
  }

  async function logout() {
    try {
      await apiFetch('/api/v1/auth/logout', { method: 'POST' });
    } finally {
      setAccessToken(null);
      setUser(null);
    }
  }

  return <AuthContext.Provider value={{ user, loading, login, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthCtx {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
