"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppContext";
import { AccessDenied } from "@/components/AccessDenied";
import { StatusBadge } from "@/components/StatusBadge";

interface AuditRow {
  id: string;
  user_name: string;
  company_id: string | null;
  invoice_number: string | null;
  timestamp: string;
  action: string;
  affected_record: string;
  result: string;
  approver_name: string | null;
  details: string;
}

export default function AuditLogPage() {
  const router = useRouter();
  const { user, activeCompanyId, loading: authLoading } = useApp();
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [scope, setScope] = useState<"ACTIVE" | "ALL">("ALL");

  useEffect(() => {
    if (!authLoading && !user) router.push("/login");
  }, [authLoading, user, router]);

  const loadLogs = useCallback(async () => {
    if (!user || user.role !== "OWNER") return;
    const qs = scope === "ACTIVE" && activeCompanyId ? `?companyId=${encodeURIComponent(activeCompanyId)}` : "";
    const res = await fetch(`/api/audit-logs${qs}`, { cache: "no-store" });
    if (res.ok) setLogs((await res.json()).logs || []);
  }, [user, scope, activeCompanyId]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  if (!user) return null;
  if (user.role !== "OWNER") {
    return (
      <AppShell>
        <AccessDenied message="Only the Owner can view system audit logs." />
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">Audit Log</h1>
            <p className="text-xs text-slate-500">
              Immutable record of logins, invoices, receipts, purchases, expenses, permissions, and denied actions.
            </p>
          </div>
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as "ACTIVE" | "ALL")}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
          >
            <option value="ALL">All Companies & System</option>
            <option value="ACTIVE">Active Company Only</option>
          </select>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2 px-3">Timestamp</th>
                <th className="py-2 px-3">User</th>
                <th className="py-2 px-3">Company</th>
                <th className="py-2 px-3">Invoice #</th>
                <th className="py-2 px-3">Action</th>
                <th className="py-2 px-3">Affected Record</th>
                <th className="py-2 px-3">Result</th>
                <th className="py-2 px-3">Approver / Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50">
                  <td className="py-2 px-3 num whitespace-nowrap">{l.timestamp.slice(0, 19).replace("T", " ")}</td>
                  <td className="py-2 px-3 font-medium">{l.user_name}</td>
                  <td className="py-2 px-3 uppercase">{l.company_id || "—"}</td>
                  <td className="py-2 px-3 font-medium">{l.invoice_number || "—"}</td>
                  <td className="py-2 px-3 font-mono text-[11px]">{l.action}</td>
                  <td className="py-2 px-3 text-slate-600">{l.affected_record}</td>
                  <td className="py-2 px-3">
                    <StatusBadge status={l.result} />
                  </td>
                  <td className="py-2 px-3 text-slate-600">
                    {l.approver_name ? `Approver: ${l.approver_name}. ` : ""}
                    {l.details}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
