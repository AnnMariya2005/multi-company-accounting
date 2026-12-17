"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppContext";
import { AccessDenied } from "@/components/AccessDenied";
import { StatusBadge } from "@/components/StatusBadge";
import type { UserRole } from "@/lib/types";

interface UserRow {
  id: string;
  username: string;
  full_name: string;
  email: string;
  role: UserRole;
  is_active: number;
  assigned_company_ids: string[];
  can_create_invoices: number;
  can_view_issued_invoices: number;
  can_view_sales_profit: number;
  can_record_purchases_expenses: number;
  can_manage_payroll: number;
  can_post_payments: number;
  can_view_balances: number;
}

export default function UsersPage() {
  const router = useRouter();
  const { user, companies, refreshSession, loading: authLoading } = useApp();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [showNew, setShowNew] = useState(false);
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>("INVOICE_STAFF");
  const [assignedIds, setAssignedIds] = useState<string[]>(["azim"]);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!authLoading && !user) router.push("/login");
  }, [authLoading, user, router]);

  const loadUsers = useCallback(async () => {
    if (!user || user.role !== "OWNER") return;
    const res = await fetch("/api/users", { cache: "no-store" });
    if (res.ok) setUsers((await res.json()).users || []);
  }, [user]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  if (!user) return null;
  if (user.role !== "OWNER") {
    return (
      <AppShell>
        <AccessDenied message="Only the Owner can manage users and permissions." />
      </AppShell>
    );
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username,
        fullName,
        password,
        role,
        assignedCompanyIds: assignedIds,
        canViewIssuedInvoices: role === "ACCOUNTS_USER",
        canRecordPurchasesExpenses: role === "ACCOUNTS_USER",
        canPostPayments: role === "ACCOUNTS_USER",
        canViewBalances: role === "ACCOUNTS_USER",
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Failed to create user");
      return;
    }
    setShowNew(false);
    setUsername("");
    setFullName("");
    setPassword("");
    await loadUsers();
  }

  async function togglePerm(u: UserRow, key: string, currentVal: number) {
    await fetch(`/api/users/${u.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [key]: currentVal !== 1 }),
    });
    await refreshSession();
    await loadUsers();
  }

  async function toggleActive(u: UserRow) {
    await fetch(`/api/users/${u.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: u.is_active !== 1 }),
    });
    await loadUsers();
  }

  async function toggleCompanyAssign(u: UserRow, cid: string) {
    const has = u.assigned_company_ids.includes(cid);
    const next = has
      ? u.assigned_company_ids.filter((id) => id !== cid)
      : [...u.assigned_company_ids, cid];
    await fetch(`/api/users/${u.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assignedCompanyIds: next }),
    });
    await loadUsers();
  }

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">Users, Roles & Immediate Revocation</h1>
            <p className="text-xs text-slate-500">
              Revoking access terminates active sessions immediately. Permissions are enforced server-side on every request.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowNew((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Add User
          </button>
        </div>

        {showNew && (
          <form onSubmit={handleCreate} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            {error && (
              <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <input
                type="text"
                required
                placeholder="Username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="rounded border border-slate-300 px-2.5 py-2 text-xs"
              />
              <input
                type="text"
                required
                placeholder="Full Name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="rounded border border-slate-300 px-2.5 py-2 text-xs"
              />
              <input
                type="password"
                required
                placeholder="Password (min 6)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="rounded border border-slate-300 px-2.5 py-2 text-xs"
              />
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="rounded border border-slate-300 bg-white px-2.5 py-2 text-xs"
              >
                <option value="INVOICE_STAFF">Invoice Staff</option>
                <option value="ACCOUNTS_USER">Accounts User</option>
                <option value="OWNER">Owner</option>
              </select>
            </div>
            {role !== "OWNER" && (
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="font-medium text-slate-700">Assigned Companies:</span>
                {companies.map((c) => (
                  <label key={c.id} className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={assignedIds.includes(c.id)}
                      onChange={() =>
                        setAssignedIds((prev) =>
                          prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                        )
                      }
                    />
                    {c.name}
                  </label>
                ))}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNew(false)}
                className="rounded border border-slate-300 px-3 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button type="submit" className="rounded bg-brand-600 px-4 py-1.5 text-xs font-semibold text-white">
                Create User
              </button>
            </div>
          </form>
        )}

        <div className="space-y-3">
          {users.map((u) => (
            <div key={u.id} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">{u.full_name}</span>
                    <span className="text-xs text-slate-500">@{u.username}</span>
                    <StatusBadge status={u.role} />
                    <StatusBadge status={u.is_active === 1 ? "Approved" : "Void"} />
                  </div>
                </div>
                {u.id !== user.id && (
                  <button
                    type="button"
                    onClick={() => toggleActive(u)}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                      u.is_active === 1
                        ? "border border-red-300 bg-red-50 text-red-700 hover:bg-red-100"
                        : "bg-emerald-700 text-white"
                    }`}
                  >
                    {u.is_active === 1 ? "Revoke Access Immediately" : "Restore Access"}
                  </button>
                )}
              </div>

              {u.role !== "OWNER" && (
                <div className="flex flex-wrap items-center gap-3 text-xs pt-2 border-t border-slate-100">
                  <span className="font-medium text-slate-600">Companies:</span>
                  {companies.map((c) => (
                    <label key={c.id} className="inline-flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={u.assigned_company_ids.includes(c.id)}
                        onChange={() => toggleCompanyAssign(u, c.id)}
                      />
                      {c.name}
                    </label>
                  ))}
                </div>
              )}

              {u.role === "OWNER" && (
                <div className="flex flex-wrap items-center gap-4 text-xs pt-2 border-t border-slate-100">
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={u.can_create_invoices === 1}
                      onChange={() => togglePerm(u, "canCreateInvoices", u.can_create_invoices)}
                    />
                    Grant Owner Invoice Creation (Separately Granted)
                  </label>
                </div>
              )}

              {u.role === "ACCOUNTS_USER" && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs pt-2 border-t border-slate-100">
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={u.can_create_invoices === 1}
                      onChange={() => togglePerm(u, "canCreateInvoices", u.can_create_invoices)}
                    />
                    Create Invoices
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={u.can_view_issued_invoices === 1}
                      onChange={() => togglePerm(u, "canViewIssuedInvoices", u.can_view_issued_invoices)}
                    />
                    View Issued Invoices
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={u.can_view_sales_profit === 1}
                      onChange={() => togglePerm(u, "canViewSalesProfit", u.can_view_sales_profit)}
                    />
                    Sales Totals & Profit
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={u.can_record_purchases_expenses === 1}
                      onChange={() =>
                        togglePerm(u, "canRecordPurchasesExpenses", u.can_record_purchases_expenses)
                      }
                    />
                    Purchases & Expenses
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={u.can_manage_payroll === 1}
                      onChange={() => togglePerm(u, "canManagePayroll", u.can_manage_payroll)}
                    />
                    Manage Payroll
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={u.can_post_payments === 1}
                      onChange={() => togglePerm(u, "canPostPayments", u.can_post_payments)}
                    />
                    Post Receipts & Payments
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={u.can_view_balances === 1}
                      onChange={() => togglePerm(u, "canViewBalances", u.can_view_balances)}
                    />
                    Customer/Supplier Balances
                  </label>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
