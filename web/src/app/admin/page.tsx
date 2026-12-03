'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { ConfirmDialog, ErrorBanner, StatusChip } from '@/components/UiPrimitives';
import { apiFetch, ApiError } from '@/lib/api';
import { ROLE_LABELS, Role, useAuth } from '@/lib/auth';

interface UserGrant {
  id: string;
  scopeType: 'ORG' | 'BRANCH' | 'DEPARTMENT' | 'WAREHOUSE';
  scopeId: string;
}

interface UserRow {
  id: string;
  email: string;
  full_name: string;
  role: Role;
  status: 'ACTIVE' | 'DISABLED';
  approval_limit: string;
  grants: UserGrant[];
}

interface OrgStructure {
  branches: Array<{ id: string; code: string; name: string }>;
  departments: Array<{ id: string; code: string; name: string }>;
  warehouses: Array<{ id: string; branch_id: string; code: string; name: string }>;
}

interface RoleMatrixRow {
  role: Role;
  label: string;
  summary: string;
  scopeRule: string;
  restrictions: string;
}

export default function AdminPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'users' | 'roles' | 'policies' | 'org' | 'integrations' | 'audit'>('users');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [showAddUser, setShowAddUser] = useState(false);
  const [newUser, setNewUser] = useState({ fullName: '', email: '', password: '', role: 'procurement_officer' as Role, approvalLimit: '0.00' });
  const [editName, setEditName] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editRole, setEditRole] = useState<Role>('procurement_officer');
  const [editStatus, setEditStatus] = useState<'ACTIVE' | 'DISABLED'>('ACTIVE');
  const [editLimit, setEditLimit] = useState('0.00');
  const [scopeType, setScopeType] = useState<'ORG' | 'BRANCH' | 'DEPARTMENT' | 'WAREHOUSE'>('BRANCH');
  const [scopeId, setScopeId] = useState('');
  const [confirmRemoveGrant, setConfirmRemoveGrant] = useState<{ userId: string; grantId: string; label: string } | null>(null);
  const [confirmAddGrant, setConfirmAddGrant] = useState<{ userId: string; userName: string; type: string; targetId: string; summary: string; detail: string } | null>(null);
  const [confirmDeletePolicy, setConfirmDeletePolicy] = useState<{ id: string; label: string } | null>(null);
  const [confirmUserSave, setConfirmUserSave] = useState<{ id: string; fullName: string; password?: string; role: Role; status: 'ACTIVE' | 'DISABLED'; approvalLimit: string; summary: string } | null>(null);
  const [confirmToggleInteg, setConfirmToggleInteg] = useState<{ id: string; name: string; nextStatus: 'ACTIVE' | 'DISABLED' } | null>(null);

  const [newPolicy, setNewPolicy] = useState({ entityType: 'PURCHASE_ORDER', minAmount: '0.00', maxAmount: '10000.00', requiredRole: 'department_manager' });
  const [branchForm, setBranchForm] = useState({ code: '', name: '' });
  const [deptForm, setDeptForm] = useState({ code: '', name: '' });
  const [whForm, setWhForm] = useState({ branchId: '', code: '', name: '' });
  const [auditKind, setAuditKind] = useState<'changes' | 'access'>('changes');
  const [errState, setErrState] = useState<{ msg: string; rid?: string } | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const { data: usersData } = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => apiFetch<{ items: UserRow[] }>('/api/v1/users'),
    enabled: !!user,
  });

  const { data: orgData } = useQuery({
    queryKey: ['org-structure'],
    queryFn: () => apiFetch<OrgStructure>('/api/v1/org-structure'),
    enabled: !!user,
  });

  const { data: rolesData } = useQuery({
    queryKey: ['roles-matrix'],
    queryFn: () => apiFetch<{ roles: RoleMatrixRow[] }>('/api/v1/roles-matrix'),
    enabled: !!user && tab === 'roles',
  });

  const { data: policiesData } = useQuery({
    queryKey: ['admin-policies'],
    queryFn: () => apiFetch<{ items: Array<Record<string, string>> }>('/api/v1/approval-policies'),
    enabled: !!user && tab === 'policies',
  });

  const { data: integData } = useQuery({
    queryKey: ['admin-integrations'],
    queryFn: () => apiFetch<{ connections: Array<Record<string, string>>; deadLetters: Array<Record<string, string>> }>('/api/v1/integrations'),
    enabled: !!user && tab === 'integrations',
  });

  const { data: auditData } = useQuery({
    queryKey: ['admin-audit', auditKind],
    queryFn: () => apiFetch<{ items: Array<Record<string, string>> }>(auditKind === 'changes' ? '/api/v1/audit' : '/api/v1/audit-access'),
    enabled: !!user && tab === 'audit',
  });

  const onErr = (err: unknown) => {
    if (err instanceof ApiError) setErrState({ msg: err.payload.message, rid: err.payload.requestId });
  };

  const notify = (msg: string) => {
    setSavedMsg(msg);
    setTimeout(() => setSavedMsg(null), 2500);
  };

  const createUserMut = useMutation({
    mutationFn: () => apiFetch('/api/v1/users', { method: 'POST', body: JSON.stringify(newUser) }),
    onSuccess: () => {
      setShowAddUser(false);
      setNewUser({ fullName: '', email: '', password: '', role: 'procurement_officer', approvalLimit: '0.00' });
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
      notify('User created');
    },
    onError: onErr,
  });

  const updateUserMut = useMutation({
    mutationFn: ({ id, fullName, password, role, status, approvalLimit }: { id: string; fullName: string; password?: string; role: Role; status: 'ACTIVE' | 'DISABLED'; approvalLimit: string }) =>
      apiFetch(`/api/v1/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ fullName, ...(password ? { password } : {}), role, status, approvalLimit }),
      }),
    onSuccess: () => {
      setEditPassword('');
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
      notify('User profile, role, and approval limit updated');
    },
    onError: onErr,
  });

  const addScopeMut = useMutation({
    mutationFn: ({ id, type, targetId }: { id: string; type: string; targetId: string }) =>
      apiFetch(`/api/v1/users/${id}/scopes`, { method: 'POST', body: JSON.stringify({ scopeType: type, scopeId: targetId }) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
      notify('Access scope granted');
    },
    onError: onErr,
  });

  const removeScopeMut = useMutation({
    mutationFn: ({ userId, grantId }: { userId: string; grantId: string }) =>
      apiFetch(`/api/v1/users/${userId}/scopes/${grantId}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
      notify('Access scope removed');
    },
    onError: onErr,
  });

  const addPolicyMut = useMutation({
    mutationFn: () => apiFetch('/api/v1/approval-policies', { method: 'POST', body: JSON.stringify(newPolicy) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-policies'] });
      notify('Approval rule added');
    },
    onError: onErr,
  });

  const deletePolicyMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/approval-policies/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-policies'] });
      notify('Approval rule deleted');
    },
    onError: onErr,
  });

  const addBranchMut = useMutation({
    mutationFn: () => apiFetch('/api/v1/org-structure/branches', { method: 'POST', body: JSON.stringify(branchForm) }),
    onSuccess: () => { setBranchForm({ code: '', name: '' }); void qc.invalidateQueries({ queryKey: ['org-structure'] }); notify('Branch added'); },
    onError: onErr,
  });

  const addDeptMut = useMutation({
    mutationFn: () => apiFetch('/api/v1/org-structure/departments', { method: 'POST', body: JSON.stringify(deptForm) }),
    onSuccess: () => { setDeptForm({ code: '', name: '' }); void qc.invalidateQueries({ queryKey: ['org-structure'] }); notify('Department added'); },
    onError: onErr,
  });

  const addWhMut = useMutation({
    mutationFn: () => apiFetch('/api/v1/org-structure/warehouses', {
      method: 'POST',
      body: JSON.stringify({ branchId: whForm.branchId || orgData?.branches[0]?.id, code: whForm.code, name: whForm.name }),
    }),
    onSuccess: () => { setWhForm({ branchId: '', code: '', name: '' }); void qc.invalidateQueries({ queryKey: ['org-structure'] }); notify('Warehouse added'); },
    onError: onErr,
  });

  const toggleIntegMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'ACTIVE' | 'DISABLED' }) =>
      apiFetch(`/api/v1/integrations/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['admin-integrations'] }); notify('Integration status updated'); },
    onError: onErr,
  });

  const replayMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/integrations/dead-letters/${id}/replay`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-integrations'] }),
    onError: onErr,
  });

  const selectedUser = usersData?.items.find((u) => u.id === selectedUserId) ?? null;

  function selectUser(u: UserRow) {
    setSelectedUserId(u.id);
    setEditName(u.full_name);
    setEditPassword('');
    setEditRole(u.role);
    setEditStatus(u.status);
    setEditLimit(u.approval_limit);
    const defaultBranch = orgData?.branches[0]?.id ?? '';
    setScopeType('BRANCH');
    setScopeId(defaultBranch);
  }

  function formatGrantLabel(g: UserGrant): string {
    if (g.scopeType === 'ORG') return 'Organization-wide';
    if (g.scopeType === 'BRANCH') {
      const b = orgData?.branches.find((x) => x.id === g.scopeId);
      return b ? `Branch: ${b.code} — ${b.name}` : `Branch ${g.scopeId.slice(0, 8)}`;
    }
    if (g.scopeType === 'DEPARTMENT') {
      const d = orgData?.departments.find((x) => x.id === g.scopeId);
      return d ? `Department: ${d.code} — ${d.name}` : `Department ${g.scopeId.slice(0, 8)}`;
    }
    const w = orgData?.warehouses.find((x) => x.id === g.scopeId);
    return w ? `Warehouse: ${w.code} — ${w.name}` : `Warehouse ${g.scopeId.slice(0, 8)}`;
  }

  const scopeOptions = scopeType === 'ORG'
    ? [{ id: user?.orgId ?? '', label: 'Entire organization' }]
    : scopeType === 'BRANCH'
      ? (orgData?.branches ?? []).map((b) => ({ id: b.id, label: `${b.code} — ${b.name}` }))
      : scopeType === 'DEPARTMENT'
        ? (orgData?.departments ?? []).map((d) => ({ id: d.id, label: `${d.code} — ${d.name}` }))
        : (orgData?.warehouses ?? []).map((w) => ({ id: w.id, label: `${w.code} — ${w.name}` }));

  return (
    <AppShell title="Administration">
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-medium">Role & access administration</h1>
            <p className="text-sm text-[#5E6673]">Create and edit users, assign roles, grant branch/warehouse scopes, and configure approval rules</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {([
              ['users', 'Users & access'],
              ['roles', 'Role permissions'],
              ['policies', 'Approval rules'],
              ['org', 'Organization'],
              ['integrations', 'Integrations'],
              ['audit', 'Audit logs'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`h-8 px-3 text-xs font-medium rounded-lg border transition-colors ${
                  tab === key
                    ? 'bg-[#2457C5] text-[#FFFFFF] border-[#2457C5]'
                    : 'bg-[#FFFFFF] text-[#5E6673] border-[#E3E6EB] hover:bg-[#F6F7F9]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {savedMsg && (
          <div className="text-sm text-[#1B7F4B] bg-[#ECFDF5] border border-[#A7F3D0] rounded-lg px-4 py-2">
            {savedMsg}
          </div>
        )}

        {tab === 'users' && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowAddUser((v) => !v)}
                className="h-9 px-4 text-sm font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF] hover:bg-[#1D48A8]"
              >
                {showAddUser ? 'Close form' : 'Add user'}
              </button>
            </div>

            {showAddUser && (
              <form
                onSubmit={(e) => { e.preventDefault(); createUserMut.mutate(); }}
                className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-5 grid grid-cols-1 md:grid-cols-5 gap-4"
              >
                <div>
                  <label className="block text-xs font-medium text-[#5E6673] mb-1">Full name</label>
                  <input required value={newUser.fullName} onChange={(e) => setNewUser({ ...newUser, fullName: e.target.value })} className="w-full h-9 px-3 text-sm border border-[#E3E6EB] rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5E6673] mb-1">Work email</label>
                  <input required type="email" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} className="w-full h-9 px-3 text-sm border border-[#E3E6EB] rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5E6673] mb-1">Initial password</label>
                  <input required type="password" minLength={8} value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} className="w-full h-9 px-3 text-sm border border-[#E3E6EB] rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5E6673] mb-1">Role</label>
                  <select value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value as Role })} className="w-full h-9 px-2 text-sm border border-[#E3E6EB] rounded-lg bg-[#FFFFFF]">
                    {Object.entries(ROLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </div>
                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <label className="block text-xs font-medium text-[#5E6673] mb-1">Limit ($)</label>
                    <input value={newUser.approvalLimit} onChange={(e) => setNewUser({ ...newUser, approvalLimit: e.target.value })} className="w-full h-9 px-3 text-sm border border-[#E3E6EB] rounded-lg tabular-nums" />
                  </div>
                  <button type="submit" className="h-9 px-4 text-sm font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF]">
                    Save
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB]">
                    <tr>
                      <th className="px-3 py-2 font-medium">Person</th>
                      <th className="px-3 py-2 font-medium">Role</th>
                      <th className="px-3 py-2 font-medium">Scopes</th>
                      <th className="px-3 py-2 font-medium text-right">Limit</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E3E6EB]">
                    {(usersData?.items ?? []).map((u) => (
                      <tr
                        key={u.id}
                        className={`h-10 hover:bg-[#F6F7F9] ${selectedUserId === u.id ? 'bg-[#F6F7F9]' : ''}`}
                      >
                        <td className="px-3">
                          <div className="font-medium">{u.full_name}</div>
                          <div className="text-xs text-[#5E6673]">{u.email}</div>
                        </td>
                        <td className="px-3">{ROLE_LABELS[u.role]}</td>
                        <td className="px-3 text-xs text-[#5E6673]">{u.grants.length} granted</td>
                        <td className="px-3 text-right tabular-nums">${Number(u.approval_limit).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                        <td className="px-3"><StatusChip status={u.status} /></td>
                        <td className="px-3 text-right">
                          <button
                            type="button"
                            onClick={() => selectUser(u)}
                            className="h-7 px-2.5 text-xs font-medium rounded border border-[#E3E6EB] bg-[#FFFFFF] text-[#2457C5] hover:bg-[#F6F7F9]"
                          >
                            Edit
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <section className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-5">
                {!selectedUser ? (
                  <p className="text-sm text-[#5E6673]">Click Edit on any user to update their name, role, status, approval limit, password, or access scopes.</p>
                ) : (
                  <div className="space-y-5">
                    <div>
                      <h2 className="text-base font-medium">{selectedUser.full_name}</h2>
                      <p className="text-xs text-[#5E6673]">{selectedUser.email}</p>
                    </div>

                    <div className="space-y-3 pt-3 border-t border-[#E3E6EB]">
                      <div>
                        <label className="block text-xs font-medium text-[#5E6673] mb-1">Full name</label>
                        <input value={editName} onChange={(e) => setEditName(e.target.value)} className="w-full h-9 px-3 text-sm border border-[#E3E6EB] rounded-lg" />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#5E6673] mb-1">Assigned role</label>
                        <select value={editRole} onChange={(e) => setEditRole(e.target.value as Role)} className="w-full h-9 px-2 text-sm border border-[#E3E6EB] rounded-lg bg-[#FFFFFF]">
                          {Object.entries(ROLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                        </select>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-[#5E6673] mb-1">Account status</label>
                          <select value={editStatus} onChange={(e) => setEditStatus(e.target.value as 'ACTIVE' | 'DISABLED')} className="w-full h-9 px-2 text-sm border border-[#E3E6EB] rounded-lg bg-[#FFFFFF]">
                            <option value="ACTIVE">Active</option>
                            <option value="DISABLED">Disabled</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-[#5E6673] mb-1">Approval limit ($)</label>
                          <input value={editLimit} onChange={(e) => setEditLimit(e.target.value)} className="w-full h-9 px-3 text-sm border border-[#E3E6EB] rounded-lg tabular-nums" />
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#5E6673] mb-1">New password (optional)</label>
                        <input type="password" minLength={8} value={editPassword} onChange={(e) => setEditPassword(e.target.value)} placeholder="Leave blank to keep current" className="w-full h-9 px-3 text-sm border border-[#E3E6EB] rounded-lg" />
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const actionDesc = editStatus === 'DISABLED' ? 'Disable account' : 'Update role & permissions';
                          setConfirmUserSave({
                            id: selectedUser.id,
                            fullName: editName,
                            password: editPassword || undefined,
                            role: editRole,
                            status: editStatus,
                            approvalLimit: editLimit,
                            summary: `${actionDesc} for ${selectedUser.full_name} (${ROLE_LABELS[editRole]}, limit $${editLimit})`,
                          });
                        }}
                        className="w-full h-9 text-sm font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF] hover:bg-[#1D48A8]"
                      >
                        Save changes
                      </button>
                    </div>

                    <div className="space-y-3 pt-3 border-t border-[#E3E6EB]">
                      <div className="text-xs font-medium text-[#5E6673]">Granted access scopes</div>
                      {selectedUser.grants.length === 0 ? (
                        <p className="text-xs text-[#5E6673]">No scopes granted yet.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {selectedUser.grants.map((g) => {
                            const label = formatGrantLabel(g);
                            return (
                              <div key={g.id} className="flex items-center justify-between text-xs bg-[#F6F7F9] border border-[#E3E6EB] rounded px-2.5 py-1.5">
                                <span>{label}</span>
                                <button
                                  type="button"
                                  onClick={() => setConfirmRemoveGrant({ userId: selectedUser.id, grantId: g.id, label })}
                                  className="text-[#B42318] hover:underline"
                                >
                                  Remove
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-2 pt-2">
                        <div className="flex gap-2">
                          <select
                            value={scopeType}
                            onChange={(e) => {
                              const next = e.target.value as 'ORG' | 'BRANCH' | 'DEPARTMENT' | 'WAREHOUSE';
                              setScopeType(next);
                              if (next === 'ORG') setScopeId(user?.orgId ?? '');
                              else if (next === 'BRANCH') setScopeId(orgData?.branches[0]?.id ?? '');
                              else if (next === 'DEPARTMENT') setScopeId(orgData?.departments[0]?.id ?? '');
                              else setScopeId(orgData?.warehouses[0]?.id ?? '');
                            }}
                            className="h-8 px-2 text-xs border border-[#E3E6EB] rounded-lg bg-[#FFFFFF]"
                          >
                            <option value="BRANCH">Branch</option>
                            <option value="DEPARTMENT">Department</option>
                            <option value="WAREHOUSE">Warehouse</option>
                            <option value="ORG">Organization</option>
                          </select>
                          <select value={scopeId} onChange={(e) => setScopeId(e.target.value)} className="flex-1 h-8 px-2 text-xs border border-[#E3E6EB] rounded-lg bg-[#FFFFFF]">
                            {scopeOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                          </select>
                        </div>
                        <button
                          type="button"
                          disabled={!scopeId}
                          onClick={() => {
                            const targetLabel = scopeOptions.find((o) => o.id === scopeId)?.label ?? scopeId;
                            const shortType = scopeType === 'ORG' ? 'Entire company' : scopeType.charAt(0) + scopeType.slice(1).toLowerCase();
                            setConfirmAddGrant({
                              userId: selectedUser.id,
                              userName: selectedUser.full_name,
                              type: scopeType,
                              targetId: scopeId,
                              summary: `${selectedUser.full_name} → ${shortType}: ${targetLabel}`,
                              detail: `Allows ${selectedUser.full_name} to view and work with records in ${shortType.toLowerCase()} "${targetLabel}".`,
                            });
                          }}
                          className="h-8 text-xs font-medium rounded-lg border border-[#E3E6EB] bg-[#FFFFFF] hover:bg-[#F6F7F9]"
                        >
                          Give access
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </section>
            </div>
          </div>
        )}

        {tab === 'roles' && (
          <div className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Role</th>
                  <th className="px-4 py-2.5 font-medium">What they can do</th>
                  <th className="px-4 py-2.5 font-medium">Data scope</th>
                  <th className="px-4 py-2.5 font-medium">Privacy & segregation rules</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E6EB]">
                {(rolesData?.roles ?? []).map((r) => (
                  <tr key={r.role}>
                    <td className="px-4 py-3 font-medium whitespace-nowrap">{r.label}</td>
                    <td className="px-4 py-3 text-[#5E6673]">{r.summary}</td>
                    <td className="px-4 py-3">{r.scopeRule}</td>
                    <td className="px-4 py-3 text-[#5E6673]">{r.restrictions}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'policies' && (
          <div className="space-y-4">
            <form
              onSubmit={(e) => { e.preventDefault(); addPolicyMut.mutate(); }}
              className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-4 grid grid-cols-1 md:grid-cols-5 gap-3"
            >
              <select value={newPolicy.entityType} onChange={(e) => setNewPolicy({ ...newPolicy, entityType: e.target.value })} className="h-9 px-2 text-sm border border-[#E3E6EB] rounded-lg bg-[#FFFFFF]">
                <option value="PURCHASE_ORDER">Purchase order</option>
                <option value="MANUAL_JOURNAL">Manual journal</option>
                <option value="INVOICE_EXCEPTION">Invoice exception</option>
                <option value="PAYMENT">Payment</option>
              </select>
              <input value={newPolicy.minAmount} onChange={(e) => setNewPolicy({ ...newPolicy, minAmount: e.target.value })} placeholder="Min ($)" className="h-9 px-3 text-sm border border-[#E3E6EB] rounded-lg tabular-nums" />
              <input value={newPolicy.maxAmount} onChange={(e) => setNewPolicy({ ...newPolicy, maxAmount: e.target.value })} placeholder="Max ($)" className="h-9 px-3 text-sm border border-[#E3E6EB] rounded-lg tabular-nums" />
              <select value={newPolicy.requiredRole} onChange={(e) => setNewPolicy({ ...newPolicy, requiredRole: e.target.value })} className="h-9 px-2 text-sm border border-[#E3E6EB] rounded-lg bg-[#FFFFFF]">
                <option value="department_manager">Department Manager</option>
                <option value="finance_officer">Finance Officer</option>
              </select>
              <button type="submit" className="h-9 px-4 text-sm font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF]">
                Add approval rule
              </button>
            </form>

            <div className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB]">
                  <tr>
                    <th className="px-3 py-2 font-medium">Document type</th>
                    <th className="px-3 py-2 font-medium text-right">Min amount</th>
                    <th className="px-3 py-2 font-medium text-right">Max amount</th>
                    <th className="px-3 py-2 font-medium">Required approver</th>
                    <th className="px-3 py-2 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E3E6EB]">
                  {(policiesData?.items ?? []).map((p) => (
                    <tr key={p.id} className="h-9">
                      <td className="px-3 font-medium">{p.entity_type.replace(/_/g, ' ')}</td>
                      <td className="px-3 text-right tabular-nums">${p.min_amount}</td>
                      <td className="px-3 text-right tabular-nums">${p.max_amount}</td>
                      <td className="px-3">{p.required_role.replace(/_/g, ' ')}</td>
                      <td className="px-3 text-right">
                        <button
                          type="button"
                          onClick={() => setConfirmDeletePolicy({ id: p.id, label: `${p.entity_type} ($${p.min_amount}–$${p.max_amount})` })}
                          className="text-xs text-[#B42318] hover:underline"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'org' && orgData && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <section className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-4 space-y-3">
              <h2 className="text-sm font-medium">Branches</h2>
              <form onSubmit={(e) => { e.preventDefault(); addBranchMut.mutate(); }} className="flex gap-1.5">
                <input required value={branchForm.code} onChange={(e) => setBranchForm({ ...branchForm, code: e.target.value })} placeholder="Code" className="w-20 h-8 px-2 text-xs border border-[#E3E6EB] rounded-lg" />
                <input required value={branchForm.name} onChange={(e) => setBranchForm({ ...branchForm, name: e.target.value })} placeholder="Branch name" className="flex-1 h-8 px-2 text-xs border border-[#E3E6EB] rounded-lg" />
                <button type="submit" className="h-8 px-2.5 text-xs font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF]">Add</button>
              </form>
              <div className="divide-y divide-[#E3E6EB] text-sm">
                {orgData.branches.map((b) => (
                  <div key={b.id} className="py-2 flex justify-between"><span className="font-medium">{b.code}</span><span className="text-[#5E6673]">{b.name}</span></div>
                ))}
              </div>
            </section>

            <section className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-4 space-y-3">
              <h2 className="text-sm font-medium">Departments</h2>
              <form onSubmit={(e) => { e.preventDefault(); addDeptMut.mutate(); }} className="flex gap-1.5">
                <input required value={deptForm.code} onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value })} placeholder="Code" className="w-20 h-8 px-2 text-xs border border-[#E3E6EB] rounded-lg" />
                <input required value={deptForm.name} onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })} placeholder="Department name" className="flex-1 h-8 px-2 text-xs border border-[#E3E6EB] rounded-lg" />
                <button type="submit" className="h-8 px-2.5 text-xs font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF]">Add</button>
              </form>
              <div className="divide-y divide-[#E3E6EB] text-sm">
                {orgData.departments.map((d) => (
                  <div key={d.id} className="py-2 flex justify-between"><span className="font-medium">{d.code}</span><span className="text-[#5E6673]">{d.name}</span></div>
                ))}
              </div>
            </section>

            <section className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg p-4 space-y-3">
              <h2 className="text-sm font-medium">Warehouses</h2>
              <form onSubmit={(e) => { e.preventDefault(); addWhMut.mutate(); }} className="space-y-1.5">
                <select value={whForm.branchId || orgData.branches[0]?.id || ''} onChange={(e) => setWhForm({ ...whForm, branchId: e.target.value })} className="w-full h-8 px-2 text-xs border border-[#E3E6EB] rounded-lg bg-[#FFFFFF]">
                  {orgData.branches.map((b) => <option key={b.id} value={b.id}>Branch: {b.code}</option>)}
                </select>
                <div className="flex gap-1.5">
                  <input required value={whForm.code} onChange={(e) => setWhForm({ ...whForm, code: e.target.value })} placeholder="Code" className="w-20 h-8 px-2 text-xs border border-[#E3E6EB] rounded-lg" />
                  <input required value={whForm.name} onChange={(e) => setWhForm({ ...whForm, name: e.target.value })} placeholder="Warehouse name" className="flex-1 h-8 px-2 text-xs border border-[#E3E6EB] rounded-lg" />
                  <button type="submit" className="h-8 px-2.5 text-xs font-medium rounded-lg bg-[#2457C5] text-[#FFFFFF]">Add</button>
                </div>
              </form>
              <div className="divide-y divide-[#E3E6EB] text-sm">
                {orgData.warehouses.map((w) => (
                  <div key={w.id} className="py-2 flex justify-between"><span className="font-medium">{w.code}</span><span className="text-[#5E6673]">{w.name}</span></div>
                ))}
              </div>
            </section>
          </div>
        )}

        {tab === 'integrations' && (
          <div className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg overflow-hidden divide-y divide-[#E3E6EB]">
            <table className="w-full text-sm">
              <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB]">
                <tr>
                  <th className="px-3 py-2 font-medium">Provider</th>
                  <th className="px-3 py-2 font-medium">Name</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Last error</th>
                  <th className="px-3 py-2 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E6EB]">
                {(integData?.connections ?? []).map((c) => (
                  <tr key={c.id} className="h-9">
                    <td className="px-3 font-medium">{c.provider}</td>
                    <td className="px-3">{c.name}</td>
                    <td className="px-3"><StatusChip status={c.status} /></td>
                    <td className="px-3 text-xs text-[#5E6673]">{c.last_error ?? '—'}</td>
                    <td className="px-3 text-right">
                      <button
                        type="button"
                        onClick={() => setConfirmToggleInteg({ id: c.id, name: c.name, nextStatus: c.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' })}
                        className="h-7 px-2.5 text-xs rounded border border-[#E3E6EB] hover:bg-[#F6F7F9]"
                      >
                        {c.status === 'ACTIVE' ? 'Disable' : 'Enable'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {(integData?.deadLetters ?? []).length > 0 && (
              <div className="p-4">
                <h2 className="text-sm font-medium mb-2">Failed background messages</h2>
                {integData!.deadLetters.map((dl) => (
                  <div key={dl.id} className="flex items-center justify-between py-2 text-sm">
                    <span>{dl.topic} · {dl.error_message}</span>
                    <button type="button" onClick={() => replayMut.mutate(dl.id)} className="h-7 px-2.5 text-xs font-medium rounded bg-[#2457C5] text-[#FFFFFF]">
                      Replay
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'audit' && (
          <div className="space-y-3">
            <div className="flex gap-2">
              <button type="button" onClick={() => setAuditKind('changes')} className={`h-8 px-3 text-xs font-medium rounded-lg border ${auditKind === 'changes' ? 'bg-[#2457C5] text-[#FFFFFF] border-[#2457C5]' : 'bg-[#FFFFFF] text-[#5E6673] border-[#E3E6EB]'}`}>
                State changes
              </button>
              <button type="button" onClick={() => setAuditKind('access')} className={`h-8 px-3 text-xs font-medium rounded-lg border ${auditKind === 'access' ? 'bg-[#2457C5] text-[#FFFFFF] border-[#2457C5]' : 'bg-[#FFFFFF] text-[#5E6673] border-[#E3E6EB]'}`}>
                Sensitive access & security events
              </button>
            </div>
            <div className="bg-[#FFFFFF] border border-[#E3E6EB] rounded-lg overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-[#F6F7F9] text-left text-xs text-[#5E6673] border-b border-[#E3E6EB]">
                  <tr>
                    <th className="px-3 py-2 font-medium">{auditKind === 'changes' ? 'Action' : 'Event'}</th>
                    <th className="px-3 py-2 font-medium">Entity</th>
                    <th className="px-3 py-2 font-medium">Actor role</th>
                    <th className="px-3 py-2 font-medium">Request ID</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E3E6EB]">
                  {(auditData?.items ?? []).map((a) => (
                    <tr key={a.id} className="h-9">
                      <td className="px-3 font-medium">{a.action ?? a.event_type}</td>
                      <td className="px-3 text-[#5E6673]">{a.entity_type}</td>
                      <td className="px-3 text-[#5E6673]">{a.actor_role ?? 'system'}</td>
                      <td className="px-3 tabular-nums text-xs text-[#5E6673]">{a.request_id}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {confirmAddGrant && (
        <ConfirmDialog
          open={true}
          onOpenChange={(v) => !v && setConfirmAddGrant(null)}
          title="Confirm giving access"
          recordName={confirmAddGrant.summary}
          description={confirmAddGrant.detail}
          confirmLabel="Give access"
          onConfirm={() => addScopeMut.mutate({ id: confirmAddGrant.userId, type: confirmAddGrant.type, targetId: confirmAddGrant.targetId })}
        />
      )}
      {confirmRemoveGrant && (
        <ConfirmDialog
          open={true}
          onOpenChange={(v) => !v && setConfirmRemoveGrant(null)}
          title="Remove access scope"
          recordName={confirmRemoveGrant.label}
          description="The user will immediately lose access to records in this scope."
          confirmLabel="Remove scope"
          onConfirm={() => removeScopeMut.mutate({ userId: confirmRemoveGrant.userId, grantId: confirmRemoveGrant.grantId })}
        />
      )}
      {confirmDeletePolicy && (
        <ConfirmDialog
          open={true}
          onOpenChange={(v) => !v && setConfirmDeletePolicy(null)}
          title="Delete approval rule"
          recordName={confirmDeletePolicy.label}
          description="Requests in this range will fall back to the default approver role."
          confirmLabel="Delete rule"
          onConfirm={() => deletePolicyMut.mutate(confirmDeletePolicy.id)}
        />
      )}
      {confirmUserSave && (
        <ConfirmDialog
          open={true}
          onOpenChange={(v) => !v && setConfirmUserSave(null)}
          title="Confirm account change"
          recordName={confirmUserSave.summary}
          description="This updates the user's permissions immediately and signs them out of active sessions."
          confirmLabel="Save changes"
          onConfirm={() => updateUserMut.mutate(confirmUserSave)}
        />
      )}
      {confirmToggleInteg && (
        <ConfirmDialog
          open={true}
          onOpenChange={(v) => !v && setConfirmToggleInteg(null)}
          title={confirmToggleInteg.nextStatus === 'DISABLED' ? 'Disable integration' : 'Enable integration'}
          recordName={confirmToggleInteg.name}
          description={confirmToggleInteg.nextStatus === 'DISABLED' ? 'Disabling pauses automated messages to this service.' : 'Enabling resumes automated messages to this service.'}
          confirmLabel={confirmToggleInteg.nextStatus === 'DISABLED' ? 'Disable' : 'Enable'}
          onConfirm={() => toggleIntegMut.mutate({ id: confirmToggleInteg.id, status: confirmToggleInteg.nextStatus })}
        />
      )}
      {errState && <ErrorBanner message={errState.msg} requestId={errState.rid} onDismiss={() => setErrState(null)} />}
    </AppShell>
  );
}
