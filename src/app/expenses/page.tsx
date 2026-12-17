"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppContext";
import { AccessDenied } from "@/components/AccessDenied";
import { StatusBadge } from "@/components/StatusBadge";
import { formatFils } from "@/lib/money";
import type { PaymentSource } from "@/lib/types";

interface ExpenseEntry {
  id: string;
  entry_kind: "EXPENSE" | "LINKED_PURCHASE";
  date: string;
  month: string;
  category_id: string;
  category_name: string;
  group_name: string;
  amount_fils: number;
  supplier_or_payee: string;
  reference: string;
  notes: string;
  payment_source: string;
  bank_name: string | null;
  last4: string | null;
  vehicle_number: string;
  status: string;
}

interface ExpenseCategory {
  id: string;
  group_name: string;
  name: string;
  requires_description: number;
}

export default function ExpensesPage() {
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

  const [entries, setEntries] = useState<ExpenseEntry[]>([]);
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [summary, setSummary] = useState({
    direct_expenses_fils: 0,
    linked_purchases_fils: 0,
    combined_view_fils: 0,
  });

  const [filterStart, setFilterStart] = useState("");
  const [filterEnd, setFilterEnd] = useState("");
  const [filterCat, setFilterCat] = useState("ALL");
  const [filterVehicle, setFilterVehicle] = useState("");

  const [showNew, setShowNew] = useState(false);
  const [expenseDate, setExpenseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [categoryId, setCategoryId] = useState("");
  const [categorySearch, setCategorySearch] = useState("");
  const [amount, setAmount] = useState("");
  const [payee, setPayee] = useState("");
  const [receiptRef, setReceiptRef] = useState("");
  const [notes, setNotes] = useState("");
  const [paymentSource, setPaymentSource] = useState<PaymentSource>("Petty Cash");
  const [bankAccountId, setBankAccountId] = useState("");
  const [vehicleNumber, setVehicleNumber] = useState("");
  const [idempKey, setIdempKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!authLoading && !user) router.push("/login");
    if (!authLoading && user?.role === "INVOICE_STAFF") router.replace("/invoicing");
  }, [authLoading, user, router]);

  const companyBanks = bankAccounts.filter((b) => b.company_id === activeCompanyId);

  const loadExpenses = useCallback(async () => {
    if (!activeCompanyId || !user || user.role === "INVOICE_STAFF") return;
    const qs = new URLSearchParams({ companyId: activeCompanyId });
    if (filterStart) qs.set("startDate", filterStart);
    if (filterEnd) qs.set("endDate", filterEnd);
    if (filterCat !== "ALL") qs.set("categoryId", filterCat);
    if (filterVehicle) qs.set("vehicle", filterVehicle);

    const res = await fetch(`/api/expenses?${qs.toString()}`, { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setEntries(data.entries || []);
      setCategories(data.categories || []);
      setSummary(data.summary || { direct_expenses_fils: 0, linked_purchases_fils: 0, combined_view_fils: 0 });
      if (data.categories?.length) {
        setCategoryId((p) => p || data.categories[0].id);
      }
    }
  }, [activeCompanyId, filterStart, filterEnd, filterCat, filterVehicle, user]);

  useEffect(() => {
    loadExpenses();
  }, [loadExpenses, refreshTick]);

  useEffect(() => {
    const def = companyBanks.find((b) => b.is_default === 1) || companyBanks[0];
    if (def) setBankAccountId(def.id);
  }, [activeCompanyId, bankAccounts]);

  if (!user) return null;
  if (user.role === "INVOICE_STAFF" || (user.role === "ACCOUNTS_USER" && !user.can_record_purchases_expenses)) {
    return (
      <AppShell>
        <AccessDenied />
      </AppShell>
    );
  }

  const filteredCategories = categories.filter(
    (c) =>
      c.name.toLowerCase().includes(categorySearch.toLowerCase()) ||
      c.group_name.toLowerCase().includes(categorySearch.toLowerCase())
  );

  async function handleAddExpense(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: activeCompanyId,
          expenseDate,
          expenseMonth: expenseDate.slice(0, 7),
          categoryId,
          amount,
          supplierOrPayee: payee,
          receiptReference: receiptRef,
          notes,
          paymentSource,
          bankAccountId: paymentSource === "Bank" ? bankAccountId : undefined,
          vehicleNumber,
          status: "Posted",
          idempotencyKey: idempKey,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to save expense");
        return;
      }
      setShowNew(false);
      setAmount("");
      setPayee("");
      setReceiptRef("");
      setNotes("");
      setVehicleNumber("");
      setIdempKey(crypto.randomUUID());
      triggerDataRefresh();
      await loadExpenses();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleApproveDraft(id: string) {
    const res = await fetch(`/api/expenses/${id}/post`, { method: "POST" });
    if (res.ok) {
      triggerDataRefresh();
      await loadExpenses();
    }
  }

  const currency = activeCompany?.currency || "QAR";
  const selectedCategoryObj = categories.find((c) => c.id === categoryId);

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              {activeCompany?.name} — Daily Expenses & Linked Purchases
            </h1>
            <p className="text-xs text-slate-500">
              Single-entry view: linked purchase bills appear here for tracking without double-counting in Profit.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowNew((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700"
          >
            <Plus className="h-3.5 w-3.5" />
            Record Expense
          </button>
        </div>

        {/* Summary Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-lg border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Direct Posted Expenses</div>
            <div className="mt-1 text-lg font-bold num text-slate-900">
              {formatFils(summary.direct_expenses_fils, currency)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Linked Purchase Bills</div>
            <div className="mt-1 text-lg font-bold num text-slate-700">
              {formatFils(summary.linked_purchases_fils, currency)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Combined Expense View</div>
            <div className="mt-1 text-lg font-bold num text-brand-700">
              {formatFils(summary.combined_view_fils, currency)}
            </div>
          </div>
        </div>

        {showNew && (
          <form onSubmit={handleAddExpense} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">Record Daily Expense ({activeCompany?.name})</h2>
            {error && (
              <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={expenseDate}
                  onChange={(e) => setExpenseDate(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Search & Select Category
                </label>
                <input
                  type="text"
                  placeholder="Search category (e.g. Petrol, Kahramaa)..."
                  value={categorySearch}
                  onChange={(e) => setCategorySearch(e.target.value)}
                  className="mb-1 w-full rounded-md border border-slate-300 px-2.5 py-1 text-xs"
                />
                <select
                  required
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  {filteredCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.group_name}: {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Amount ({currency})</label>
                <input
                  type="text"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Supplier / Payee</label>
                <input
                  type="text"
                  required
                  value={payee}
                  onChange={(e) => setPayee(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Receipt Reference</label>
                <input
                  type="text"
                  value={receiptRef}
                  onChange={(e) => setReceiptRef(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Vehicle Number (Repairs / Fuel)
                </label>
                <input
                  type="text"
                  value={vehicleNumber}
                  onChange={(e) => setVehicleNumber(e.target.value)}
                  placeholder="Optional e.g. QAT-45821"
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Payment Source</label>
                <select
                  value={paymentSource}
                  onChange={(e) => setPaymentSource(e.target.value as PaymentSource)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="Petty Cash">Petty Cash</option>
                  <option value="Bank">Bank</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              {paymentSource === "Bank" && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Bank Account</label>
                  <select
                    value={bankAccountId}
                    onChange={(e) => setBankAccountId(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                  >
                    {companyBanks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.bank_name} •••• {b.last4}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Notes {selectedCategoryObj?.requires_description === 1 ? "(Required for Miscellaneous)" : ""}
                </label>
                <input
                  type="text"
                  required={selectedCategoryObj?.requires_description === 1}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNew(false)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-md bg-brand-600 px-4 py-1.5 text-xs font-semibold text-white"
              >
                {submitting ? "Posting..." : "Post Expense"}
              </button>
            </div>
          </form>
        )}

        {/* Filters */}
        <div className="rounded-lg border border-slate-200 bg-white p-3 flex flex-wrap gap-2 items-center">
          <input
            type="date"
            value={filterStart}
            onChange={(e) => setFilterStart(e.target.value)}
            className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <span className="text-xs text-slate-400">to</span>
          <input
            type="date"
            value={filterEnd}
            onChange={(e) => setFilterEnd(e.target.value)}
            className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <select
            value={filterCat}
            onChange={(e) => setFilterCat(e.target.value)}
            className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Filter vehicle #..."
            value={filterVehicle}
            onChange={(e) => setFilterVehicle(e.target.value)}
            className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Date</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Category</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Payee / Supplier</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Ref / Vehicle</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Source</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Status</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 text-right">Amount</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {entries.map((e) => (
                <tr key={`${e.entry_kind}-${e.id}`} className="hover:bg-slate-50">
                  <td className="py-2.5 px-3 num whitespace-nowrap">{e.date}</td>
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-slate-900">{e.category_name}</div>
                    <div className="text-[11px] text-slate-400">{e.group_name}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="text-slate-800">{e.supplier_or_payee}</div>
                    {e.notes && <div className="text-[11px] text-slate-400">{e.notes}</div>}
                  </td>
                  <td className="py-2.5 px-3 text-slate-600">
                    {e.reference || "—"}
                    {e.vehicle_number ? ` · ${e.vehicle_number}` : ""}
                  </td>
                  <td className="py-2.5 px-3 text-slate-600">
                    {e.bank_name ? `${e.bank_name} •••• ${e.last4}` : e.payment_source}
                  </td>
                  <td className="py-2.5 px-3">
                    <StatusBadge status={e.status} />
                  </td>
                  <td className="py-2.5 px-3 text-right font-semibold num">
                    {formatFils(e.amount_fils, currency)}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    {e.entry_kind === "EXPENSE" && e.status === "Draft" && (
                      <button
                        type="button"
                        onClick={() => handleApproveDraft(e.id)}
                        className="rounded bg-brand-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                      >
                        Approve & Post
                      </button>
                    )}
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
