"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CreditCard, Printer, Search, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppContext";
import { AccessDenied } from "@/components/AccessDenied";
import { StatusBadge } from "@/components/StatusBadge";
import { filsToDecimalString, formatFils } from "@/lib/money";

interface InvoiceRow {
  id: string;
  company_id: string;
  customer_id: string;
  customer_name: string;
  invoice_number: string;
  invoice_type: string;
  issue_date: string;
  due_date: string | null;
  service_month: string | null;
  status: string;
  total_fils: number;
  paid_fils: number;
  created_by_name: string;
}

export default function InvoicesPage() {
  const router = useRouter();
  const {
    user,
    activeCompanyId,
    activeCompany,
    bankAccounts,
    refreshTick,
    triggerDataRefresh,
    loading: authLoading,
  } = useApp();

  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Receipt modal
  const [payingInvoice, setPayingInvoice] = useState<InvoiceRow | null>(null);
  const [bankAccountId, setBankAccountId] = useState("");
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paymentAmount, setPaymentAmount] = useState("");
  const [bankRef, setBankRef] = useState("");
  const [paymentNotes, setPaymentNotes] = useState("");
  const [receiptIdempKey, setReceiptIdempKey] = useState(() => crypto.randomUUID());
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!authLoading && !user) router.push("/login");
    if (!authLoading && user?.role === "INVOICE_STAFF") router.replace("/invoicing");
  }, [authLoading, user, router]);

  const companyBanks = bankAccounts.filter((b) => b.company_id === activeCompanyId);

  const loadInvoices = useCallback(async () => {
    if (!activeCompanyId || !user || user.role === "INVOICE_STAFF") return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch(
        `/api/invoices?companyId=${encodeURIComponent(activeCompanyId)}&status=${encodeURIComponent(
          statusFilter
        )}&q=${encodeURIComponent(search)}`,
        { cache: "no-store" }
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to load invoices");
        return;
      }
      setInvoices(data.invoices || []);
    } catch {
      setError("Network error while loading invoices");
    } finally {
      setLoading(false);
    }
  }, [activeCompanyId, statusFilter, search, user]);

  useEffect(() => {
    loadInvoices();
  }, [loadInvoices, refreshTick]);

  if (!user) return null;
  if (
    user.role === "INVOICE_STAFF" ||
    (user.role === "ACCOUNTS_USER" && !user.can_view_issued_invoices && !user.can_post_payments)
  ) {
    return (
      <AppShell>
        <AccessDenied />
      </AppShell>
    );
  }

  function openPaymentModal(inv: InvoiceRow) {
    const remaining = inv.total_fils - inv.paid_fils;
    const defaultBank = companyBanks.find((b) => b.is_default === 1) || companyBanks[0];
    setPayingInvoice(inv);
    setBankAccountId(defaultBank?.id || "");
    setPaymentDate(new Date().toISOString().slice(0, 10));
    setPaymentAmount(filsToDecimalString(remaining));
    setBankRef("");
    setPaymentNotes("");
    setReceiptIdempKey(crypto.randomUUID());
    setError("");
  }

  async function handleRecordReceipt(e: React.FormEvent) {
    e.preventDefault();
    if (!payingInvoice) return;
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/receipts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: activeCompanyId,
          invoiceId: payingInvoice.id,
          bankAccountId,
          paymentDate,
          amount: paymentAmount,
          bankReference: bankRef,
          notes: paymentNotes,
          idempotencyKey: receiptIdempKey,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to record receipt");
        return;
      }
      setPayingInvoice(null);
      triggerDataRefresh();
      await loadInvoices();
    } catch {
      setError("Network error recording receipt");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleIssueDraft(id: string) {
    const res = await fetch(`/api/invoices/${id}/issue`, { method: "POST" });
    if (res.ok) {
      triggerDataRefresh();
      await loadInvoices();
    }
  }

  const canPay = user.role === "OWNER" || user.can_post_payments;
  const canCreate = user.role === "OWNER" ? user.can_create_invoices : user.can_create_invoices;
  const currency = activeCompany?.currency || "QAR";

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-lg font-semibold text-slate-900">
                {activeCompany?.name} — Sales & Customer Invoices
              </h1>
              <p className="text-xs text-slate-500">
                Issue drafts, track balances, and record bank receipts into {activeCompany?.name}&apos;s bank accounts only
              </p>
            </div>
            {canCreate && (
              <Link
                href="/invoicing"
                className="rounded-md bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700"
              >
                + New Invoice
              </Link>
            )}
          </div>

          <div className="mt-4 flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search invoice # or customer..."
                className="w-full rounded-md border border-slate-300 pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
            >
              <option value="ALL">All Statuses</option>
              <option value="Draft">Draft</option>
              <option value="Unpaid">Unpaid</option>
              <option value="Partially Paid">Partially Paid</option>
              <option value="Paid">Paid</option>
            </select>
          </div>
        </div>

        {error && !payingInvoice && (
          <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
        )}

        {/* Desktop Table */}
        <div className="hidden md:block rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Invoice #</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Customer</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Date</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Due</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Status</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 text-right">Total</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 text-right">Paid</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 text-right">Balance Due</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-500">
                    Loading invoices...
                  </td>
                </tr>
              ) : invoices.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-500">
                    No invoices found in {activeCompany?.name}.
                  </td>
                </tr>
              ) : (
                invoices.map((inv) => {
                  const balance = inv.total_fils - inv.paid_fils;
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-semibold text-slate-900">{inv.invoice_number}</td>
                      <td className="py-2.5 px-3 text-slate-700">{inv.customer_name}</td>
                      <td className="py-2.5 px-3 num">{inv.issue_date}</td>
                      <td className="py-2.5 px-3 num text-slate-500">{inv.due_date || "—"}</td>
                      <td className="py-2.5 px-3">
                        <StatusBadge status={inv.status} />
                      </td>
                      <td className="py-2.5 px-3 text-right num font-medium">
                        {formatFils(inv.total_fils, currency)}
                      </td>
                      <td className="py-2.5 px-3 text-right num text-slate-600">
                        {formatFils(inv.paid_fils, currency)}
                      </td>
                      <td className="py-2.5 px-3 text-right num font-semibold text-slate-900">
                        {formatFils(balance, currency)}
                      </td>
                      <td className="py-2.5 px-3 text-right space-x-1.5 whitespace-nowrap">
                        {inv.status === "Draft" && canCreate && (
                          <button
                            type="button"
                            onClick={() => handleIssueDraft(inv.id)}
                            className="rounded bg-brand-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-brand-700"
                          >
                            Issue
                          </button>
                        )}
                        {canPay && (inv.status === "Unpaid" || inv.status === "Partially Paid") && (
                          <button
                            type="button"
                            onClick={() => openPaymentModal(inv)}
                            className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800"
                          >
                            <CreditCard className="h-3 w-3" />
                            Receive
                          </button>
                        )}
                        <Link
                          href={`/invoices/${inv.id}/print`}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Printer className="h-3 w-3" />
                          Print
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Stacked Cards */}
        <div className="md:hidden space-y-2.5">
          {invoices.map((inv) => {
            const balance = inv.total_fils - inv.paid_fils;
            return (
              <div key={inv.id} className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-2">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{inv.invoice_number}</div>
                    <div className="text-xs text-slate-600">{inv.customer_name}</div>
                  </div>
                  <StatusBadge status={inv.status} />
                </div>
                <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
                  <div>
                    <div className="text-[11px] text-slate-400">Date</div>
                    <div className="num">{inv.issue_date}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">Total</div>
                    <div className="num font-medium">{formatFils(inv.total_fils, currency)}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-slate-400">Balance</div>
                    <div className="num font-semibold">{formatFils(balance, currency)}</div>
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  {canPay && (inv.status === "Unpaid" || inv.status === "Partially Paid") && (
                    <button
                      type="button"
                      onClick={() => openPaymentModal(inv)}
                      className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      Record Payment
                    </button>
                  )}
                  <Link
                    href={`/invoices/${inv.id}/print`}
                    className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700"
                  >
                    Print
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Record Receipt Modal */}
      {payingInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-lg">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Record Customer Payment</h3>
                <p className="text-xs text-slate-500">
                  {activeCompany?.name} · {payingInvoice.invoice_number} ({payingInvoice.customer_name})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayingInvoice(null)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {error && (
              <div className="mt-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}

            <form onSubmit={handleRecordReceipt} className="mt-4 space-y-3">
              <div className="rounded bg-slate-50 border border-slate-200 px-3 py-2 flex justify-between text-xs">
                <span className="text-slate-600">Remaining Invoice Balance</span>
                <span className="font-semibold text-slate-900 num">
                  {formatFils(payingInvoice.total_fils - payingInvoice.paid_fils, currency)}
                </span>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Receiving Bank ({activeCompany?.name} accounts only)
                </label>
                <select
                  required
                  value={bankAccountId}
                  onChange={(e) => setBankAccountId(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  {companyBanks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.bank_name} •••• {b.last4} ({b.account_holder})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Payment Date</label>
                  <input
                    type="date"
                    required
                    value={paymentDate}
                    onChange={(e) => setPaymentDate(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Amount ({currency})
                  </label>
                  <input
                    type="text"
                    required
                    value={paymentAmount}
                    onChange={(e) => setPaymentAmount(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs num"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Bank Transaction Reference
                </label>
                <input
                  type="text"
                  required
                  value={bankRef}
                  onChange={(e) => setBankRef(e.target.value)}
                  placeholder="e.g. QIB-TRF-9021"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <input
                  type="text"
                  value={paymentNotes}
                  onChange={(e) => setPaymentNotes(e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setPayingInvoice(null)}
                  className="rounded-md border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-md bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
                >
                  {submitting ? "Saving..." : "Post Receipt"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
