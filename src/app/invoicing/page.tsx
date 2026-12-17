"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Plus, Printer, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppContext";
import { AccessDenied } from "@/components/AccessDenied";
import { StatusBadge } from "@/components/StatusBadge";
import { formatFils, multiplyQtyMilliByUnitFils, parseMoneyToFils, parseQuantityToMilli } from "@/lib/money";
import type { RateMethod } from "@/lib/types";

interface CustomerBillingInfo {
  id: string;
  name: string;
  contact_person: string;
  address: string;
  is_hotel: number;
  default_rate_method: RateMethod | null;
  default_rate_fils: number;
}

interface StaffInvoiceRow {
  id: string;
  invoice_number: string;
  customer_name: string;
  issue_date: string;
  service_month: string | null;
  status: string;
}

interface LineDraft {
  description: string;
  quantity: string;
  unitLabel: string;
  unitPrice: string;
}

export default function InvoicingPage() {
  const router = useRouter();
  const { user, activeCompanyId, activeCompany, loading: authLoading, triggerDataRefresh } = useApp();

  const [customers, setCustomers] = useState<CustomerBillingInfo[]>([]);
  const [myInvoices, setMyInvoices] = useState<StaffInvoiceRow[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [issueDate, setIssueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState("");
  const [serviceMonth, setServiceMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [rateMethod, setRateMethod] = useState<RateMethod>("headcount");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<LineDraft[]>([
    { description: "", quantity: "1", unitLabel: "unit", unitPrice: "0.00" },
  ]);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [issuedConfirmation, setIssuedConfirmation] = useState<{
    id: string;
    invoiceNumber: string;
    status: string;
  } | null>(null);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
    }
  }, [authLoading, user, router]);

  const isHotelMode = activeCompany?.billing_mode === "service";

  const loadData = useCallback(async () => {
    if (!activeCompanyId || !user) return;
    if (user.role === "OWNER" && !user.can_create_invoices) return;
    if (user.role === "ACCOUNTS_USER" && !user.can_create_invoices) return;

    const [custRes, invRes] = await Promise.all([
      fetch(`/api/customers?companyId=${encodeURIComponent(activeCompanyId)}`, { cache: "no-store" }),
      fetch(`/api/invoices?companyId=${encodeURIComponent(activeCompanyId)}`, { cache: "no-store" }),
    ]);

    if (custRes.ok) {
      const cData = (await custRes.json()) as { customers: CustomerBillingInfo[] };
      setCustomers(cData.customers || []);
      if (cData.customers.length > 0) {
        setCustomerId((prev) =>
          cData.customers.some((c) => c.id === prev) ? prev : cData.customers[0].id
        );
      } else {
        setCustomerId("");
      }
    }
    if (invRes.ok) {
      const iData = (await invRes.json()) as { invoices: StaffInvoiceRow[] };
      setMyInvoices(iData.invoices || []);
    }
  }, [activeCompanyId, user]);

  useEffect(() => {
    loadData();
    setIssuedConfirmation(null);
    setError("");
  }, [loadData]);

  // Adjust default line label when switching to/from AZIM hotel mode
  useEffect(() => {
    if (activeCompany) {
      const method = activeCompany.azim_rate_method || "headcount";
      setRateMethod(method);
      if (activeCompany.billing_mode === "service") {
        setLines([
          {
            description: `Monthly cleaning staff supply (${serviceMonth})`,
            quantity: "5",
            unitLabel: method === "headcount" ? "cleaners" : method,
            unitPrice: "2000.00",
          },
        ]);
      } else {
        setLines([{ description: "", quantity: "1", unitLabel: "unit", unitPrice: "" }]);
      }
    }
  }, [activeCompany, serviceMonth]);

  const computedTotalFils = useMemo(() => {
    try {
      return lines.reduce((sum, l) => {
        if (!l.quantity || !l.unitPrice) return sum;
        const q = parseQuantityToMilli(l.quantity);
        const p = parseMoneyToFils(l.unitPrice);
        return sum + multiplyQtyMilliByUnitFils(q, p);
      }, 0);
    } catch {
      return 0;
    }
  }, [lines]);

  if (!user) return null;

  const allowedToCreate =
    user.role === "INVOICE_STAFF" ||
    (user.role === "OWNER" && user.can_create_invoices) ||
    (user.role === "ACCOUNTS_USER" && user.can_create_invoices);

  if (!allowedToCreate) {
    return (
      <AppShell>
        <AccessDenied message="Invoice creation is disabled for your user account. The Owner can grant this permission in Users & Access." />
      </AppShell>
    );
  }

  async function handleSubmit(action: "draft" | "issue") {
    setError("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: activeCompanyId,
          customerId,
          invoiceType: isHotelMode ? "hotel_service" : "product",
          issueDate,
          dueDate: dueDate || undefined,
          serviceMonth: isHotelMode ? serviceMonth : undefined,
          rateMethod: isHotelMode ? rateMethod : undefined,
          notes,
          action,
          idempotencyKey,
          lines,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to save invoice");
        return;
      }

      const invoiceId = data.id || data.invoice?.id;
      const invoiceNumber = data.invoice_number || data.invoice?.invoice_number;
      const status = data.status || data.invoice?.status;

      setIssuedConfirmation({ id: invoiceId, invoiceNumber, status });
      setIdempotencyKey(crypto.randomUUID());
      triggerDataRefresh();
      await loadData();
    } catch {
      setError("Network error while submitting invoice");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleIssueDraft(id: string) {
    setError("");
    const res = await fetch(`/api/invoices/${id}/issue`, { method: "POST" });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Failed to issue draft");
      return;
    }
    const invoiceNumber = data.invoice_number || data.invoice?.invoice_number;
    setIssuedConfirmation({ id, invoiceNumber, status: "Unpaid" });
    triggerDataRefresh();
    await loadData();
  }

  const selectedCustomer = customers.find((c) => c.id === customerId);

  return (
    <AppShell>
      <div className="space-y-5">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
            <div>
              <h1 className="text-lg font-semibold text-slate-900">
                {activeCompany?.name} — Create & Issue Invoice
              </h1>
              <p className="text-xs text-slate-500">
                {isHotelMode
                  ? "Hotel monthly service billing (headcount, shifts, or hours)"
                  : "Product supply invoicing"}
              </p>
            </div>
            <span className="rounded bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
              Currency: {activeCompany?.currency || "QAR"}
            </span>
          </div>

          {issuedConfirmation ? (
            <div className="my-6 rounded-lg border border-emerald-200 bg-emerald-50 p-6 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600 mb-2" />
              <div className="text-base font-semibold text-slate-900">
                {issuedConfirmation.status === "Draft"
                  ? `Draft Saved: ${issuedConfirmation.invoiceNumber}`
                  : `Invoice Issued: ${issuedConfirmation.invoiceNumber}`}
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Posted under {activeCompany?.name}. Reference number: {issuedConfirmation.invoiceNumber}
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Link
                  href={`/invoices/${issuedConfirmation.id}/print`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Print / PDF
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setIssuedConfirmation(null);
                    setNotes("");
                    setLines([{ description: "", quantity: "1", unitLabel: "unit", unitPrice: "" }]);
                  }}
                  className="rounded-md bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700"
                >
                  Create Another Invoice
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              {error && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {isHotelMode ? "Hotel / Customer" : "Customer"}
                  </label>
                  <select
                    value={customerId}
                    onChange={(e) => setCustomerId(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {customers.length === 0 && <option value="">No customers in this company</option>}
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  {selectedCustomer && (
                    <div className="mt-1 text-[11px] text-slate-500">
                      {selectedCustomer.contact_person}
                      {selectedCustomer.address ? ` · ${selectedCustomer.address}` : ""}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Issue Date</label>
                  <input
                    type="date"
                    value={issueDate}
                    onChange={(e) => setIssueDate(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                {isHotelMode ? (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Service Month</label>
                      <input
                        type="month"
                        value={serviceMonth}
                        onChange={(e) => setServiceMonth(e.target.value)}
                        className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Rate Method</label>
                      <select
                        value={rateMethod}
                        onChange={(e) => setRateMethod(e.target.value as RateMethod)}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm"
                      >
                        <option value="headcount">Headcount (Cleaners)</option>
                        <option value="shifts">Shifts</option>
                        <option value="hours">Hours</option>
                      </select>
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Due Date (Optional)
                    </label>
                    <input
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                )}
              </div>

              {/* Line Items */}
              <div className="rounded-md border border-slate-200 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3 font-semibold text-slate-600">Item / Service Description</th>
                      <th className="py-2 px-3 font-semibold text-slate-600 w-24">Qty</th>
                      <th className="py-2 px-3 font-semibold text-slate-600 w-28">Unit</th>
                      <th className="py-2 px-3 font-semibold text-slate-600 w-32">Unit Price</th>
                      <th className="py-2 px-3 font-semibold text-slate-600 w-32 text-right">Line Total</th>
                      <th className="py-2 px-2 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {lines.map((line, idx) => {
                      let lineTotal = 0;
                      try {
                        if (line.quantity && line.unitPrice) {
                          lineTotal = multiplyQtyMilliByUnitFils(
                            parseQuantityToMilli(line.quantity),
                            parseMoneyToFils(line.unitPrice)
                          );
                        }
                      } catch {
                        lineTotal = 0;
                      }
                      return (
                        <tr key={idx}>
                          <td className="p-2">
                            <input
                              type="text"
                              value={line.description}
                              onChange={(e) => {
                                const next = [...lines];
                                next[idx].description = e.target.value;
                                setLines(next);
                              }}
                              placeholder="Enter product or service description"
                              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              value={line.quantity}
                              onChange={(e) => {
                                const next = [...lines];
                                next[idx].quantity = e.target.value;
                                setLines(next);
                              }}
                              className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs num"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              value={line.unitLabel}
                              onChange={(e) => {
                                const next = [...lines];
                                next[idx].unitLabel = e.target.value;
                                setLines(next);
                              }}
                              className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              value={line.unitPrice}
                              onChange={(e) => {
                                const next = [...lines];
                                next[idx].unitPrice = e.target.value;
                                setLines(next);
                              }}
                              placeholder="0.00"
                              className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs num"
                            />
                          </td>
                          <td className="p-2 text-right font-medium num">
                            {formatFils(lineTotal, activeCompany?.currency)}
                          </td>
                          <td className="p-2 text-center">
                            {lines.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                                className="text-slate-400 hover:text-red-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() =>
                    setLines([
                      ...lines,
                      {
                        description: "",
                        quantity: "1",
                        unitLabel: isHotelMode ? rateMethod : "unit",
                        unitPrice: "",
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Line
                </button>

                <div className="text-sm font-semibold text-slate-900 num">
                  Invoice Total: {formatFils(computedTotalFils, activeCompany?.currency)}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional invoice notes or PO reference"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={submitting || !customerId}
                  onClick={() => handleSubmit("draft")}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={submitting || !customerId}
                  onClick={() => handleSubmit("issue")}
                  className="rounded-md bg-brand-600 px-5 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
                >
                  {submitting ? "Posting..." : "Issue Invoice"}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Own Invoices List (Staff sees ONLY own invoices, without company financial totals) */}
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">
            {user.role === "INVOICE_STAFF"
              ? `My Invoices (${activeCompany?.name})`
              : `Recent Invoices (${activeCompany?.name})`}
          </h2>
          {myInvoices.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">
              No invoices created by you in {activeCompany?.name} yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3 font-semibold text-slate-600">Invoice #</th>
                    <th className="py-2 px-3 font-semibold text-slate-600">Customer</th>
                    <th className="py-2 px-3 font-semibold text-slate-600">Date</th>
                    <th className="py-2 px-3 font-semibold text-slate-600">Status</th>
                    <th className="py-2 px-3 font-semibold text-slate-600 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {myInvoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-semibold text-slate-900">{inv.invoice_number}</td>
                      <td className="py-2 px-3 text-slate-700">{inv.customer_name}</td>
                      <td className="py-2 px-3 num">{inv.issue_date}</td>
                      <td className="py-2 px-3">
                        <StatusBadge status={inv.status} />
                      </td>
                      <td className="py-2 px-3 text-right space-x-2">
                        {inv.status === "Draft" && (
                          <button
                            type="button"
                            onClick={() => handleIssueDraft(inv.id)}
                            className="rounded bg-brand-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-brand-700"
                          >
                            Issue
                          </button>
                        )}
                        <Link
                          href={`/invoices/${inv.id}/print`}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Printer className="h-3 w-3" />
                          Print PDF
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
