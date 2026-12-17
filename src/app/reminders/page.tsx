"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { MessageSquare, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppContext";
import { AccessDenied } from "@/components/AccessDenied";
import { StatusBadge } from "@/components/StatusBadge";
import { formatFils } from "@/lib/money";

interface ReminderRow {
  id: string;
  company_id: string;
  item_type: "INVOICE" | "PURCHASE_BILL";
  item_id: string;
  item_number: string;
  party_name: string;
  due_date: string | null;
  milestone: string;
  remaining_fils: number;
  currency: string;
}

export default function RemindersPage() {
  const router = useRouter();
  const { user, activeCompanyId, activeCompany, refreshTick, loading: authLoading } = useApp();
  const [reminders, setReminders] = useState<ReminderRow[]>([]);
  const [preview, setPreview] = useState<ReminderRow | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!authLoading && !user) router.push("/login");
    if (!authLoading && user?.role === "INVOICE_STAFF") router.replace("/invoicing");
  }, [authLoading, user, router]);

  const loadReminders = useCallback(async () => {
    if (!activeCompanyId || !user || user.role === "INVOICE_STAFF") return;
    const res = await fetch(`/api/reminders?companyId=${encodeURIComponent(activeCompanyId)}`, {
      cache: "no-store",
    });
    if (res.ok) {
      setReminders((await res.json()).reminders || []);
    }
  }, [activeCompanyId, user]);

  useEffect(() => {
    loadReminders();
  }, [loadReminders, refreshTick]);

  if (!user) return null;
  if (user.role === "INVOICE_STAFF" || (user.role === "ACCOUNTS_USER" && !user.can_view_balances && !user.can_post_payments)) {
    return (
      <AppShell>
        <AccessDenied />
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h1 className="text-lg font-semibold text-slate-900">
            {activeCompany?.name} — Collections & Supplier Reminders
          </h1>
          <p className="text-xs text-slate-500">
            Internal reminders at 3 days before due, on due date, and 7+ days overdue. Settled items clear automatically.
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Number</th>
                <th className="py-2.5 px-3">Customer / Supplier</th>
                <th className="py-2.5 px-3">Due Date</th>
                <th className="py-2.5 px-3">Milestone</th>
                <th className="py-2.5 px-3 text-right">Remaining Balance</th>
                <th className="py-2.5 px-3 text-right">External Preview (R2)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {reminders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    No active payment reminders for {activeCompany?.name}.
                  </td>
                </tr>
              ) : (
                reminders.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 font-medium">
                      {r.item_type === "INVOICE" ? "Receivable" : "Payable"}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900">{r.item_number}</td>
                    <td className="py-2.5 px-3">{r.party_name}</td>
                    <td className="py-2.5 px-3 num">{r.due_date || "Missing"}</td>
                    <td className="py-2.5 px-3">
                      <StatusBadge status={r.milestone} />
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold num">
                      {formatFils(r.remaining_fils, r.currency)}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {r.item_type === "INVOICE" && (
                        <button
                          type="button"
                          onClick={() => {
                            setPreview(r);
                            setCopied(false);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <MessageSquare className="h-3 w-3" />
                          Preview Reminder
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-lg space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <h3 className="text-base font-semibold text-slate-900">
                External Reminder Preview (Release 2 Hook)
              </h3>
              <button type="button" onClick={() => setPreview(null)} className="p-1 text-slate-500">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="rounded border border-slate-200 bg-slate-50 p-3 text-xs space-y-1.5">
              <div>
                <span className="font-semibold">Company:</span> {activeCompany?.name}
              </div>
              <div>
                <span className="font-semibold">Recipient:</span> {preview.party_name}
              </div>
              <div>
                <span className="font-semibold">Invoice:</span> {preview.item_number}
              </div>
              <div>
                <span className="font-semibold">Rechecked Remaining Balance:</span>{" "}
                <span className="font-bold num">{formatFils(preview.remaining_fils, preview.currency)}</span>
              </div>
            </div>
            <textarea
              readOnly
              rows={4}
              value={`Dear ${preview.party_name}, this is a payment reminder from ${activeCompany?.name} regarding invoice ${preview.item_number}${
                preview.due_date ? ` (due ${preview.due_date})` : ""
              }. Current remaining balance: ${formatFils(preview.remaining_fils, preview.currency)}. Thank you.`}
              className="w-full rounded border border-slate-300 p-2.5 text-xs text-slate-700"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(
                    `Dear ${preview.party_name}, reminder from ${activeCompany?.name} for invoice ${preview.item_number}. Remaining balance: ${formatFils(
                      preview.remaining_fils,
                      preview.currency
                    )}.`
                  );
                  setCopied(true);
                }}
                className="rounded-md bg-brand-600 px-4 py-1.5 text-xs font-semibold text-white"
              >
                {copied ? "Copied to Clipboard" : "Copy WhatsApp / Email Text"}
              </button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
