"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppContext";
import { AccessDenied } from "@/components/AccessDenied";
import { StatusBadge } from "@/components/StatusBadge";
import { filsToDecimalString, formatFils } from "@/lib/money";
import type { PaymentSource } from "@/lib/types";

interface BillRow {
  id: string;
  supplier_name: string;
  supplier_invoice_no: string;
  bill_date: string;
  due_date: string | null;
  total_fils: number;
  paid_fils: number;
  balance_fils: number;
  status: string;
  linked_expense_category_name: string | null;
}

export default function PurchasesPage() {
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

  const [bills, setBills] = useState<BillRow[]>([]);
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }>>([]);
  const [categories, setCategories] = useState<Array<{ id: string; name: string; group_name: string }>>([]);
  const [showNew, setShowNew] = useState(false);
  const [error, setError] = useState("");

  // New Bill form
  const [supplierId, setSupplierId] = useState("");
  const [supplierInvNo, setSupplierInvNo] = useState("");
  const [billDate, setBillDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState("");
  const [linkedCatId, setLinkedCatId] = useState("");
  const [paymentMode, setPaymentMode] = useState<"credit" | "full" | "partial">("credit");
  const [immediatePay, setImmediatePay] = useState("");
  const [paymentSource, setPaymentSource] = useState<PaymentSource>("Bank");
  const [bankAccountId, setBankAccountId] = useState("");
  const [paymentRef, setPaymentRef] = useState("");
  const [lines, setLines] = useState([{ description: "", quantity: "1", unitCost: "" }]);
  const [idempKey, setIdempKey] = useState(() => crypto.randomUUID());
  const [submitting, setSubmitting] = useState(false);

  // Pay Supplier modal
  const [payingBill, setPayingBill] = useState<BillRow | null>(null);
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [payAmt, setPayAmt] = useState("");
  const [paySrc, setPaySrc] = useState<PaymentSource>("Bank");
  const [payBankId, setPayBankId] = useState("");
  const [payRef, setPayRef] = useState("");
  const [payIdempKey, setPayIdempKey] = useState(() => crypto.randomUUID());

  useEffect(() => {
    if (!authLoading && !user) router.push("/login");
    if (!authLoading && user?.role === "INVOICE_STAFF") router.replace("/invoicing");
  }, [authLoading, user, router]);

  const companyBanks = bankAccounts.filter((b) => b.company_id === activeCompanyId);

  const loadAll = useCallback(async () => {
    if (!activeCompanyId || !user || user.role === "INVOICE_STAFF") return;
    const [bRes, sRes, eRes] = await Promise.all([
      fetch(`/api/purchases?companyId=${encodeURIComponent(activeCompanyId)}`, { cache: "no-store" }),
      fetch(`/api/suppliers?companyId=${encodeURIComponent(activeCompanyId)}`, { cache: "no-store" }),
      fetch(`/api/expenses?companyId=${encodeURIComponent(activeCompanyId)}`, { cache: "no-store" }),
    ]);
    if (bRes.ok) setBills((await bRes.json()).bills || []);
    if (sRes.ok) {
      const sData = await sRes.json();
      setSuppliers(sData.suppliers || []);
      if (sData.suppliers?.length) setSupplierId((p) => p || sData.suppliers[0].id);
    }
    if (eRes.ok) setCategories((await eRes.json()).categories || []);
  }, [activeCompanyId, user]);

  useEffect(() => {
    loadAll();
  }, [loadAll, refreshTick]);

  useEffect(() => {
    const def = companyBanks.find((b) => b.is_default === 1) || companyBanks[0];
    if (def) {
      setBankAccountId(def.id);
      setPayBankId(def.id);
    }
  }, [activeCompanyId, bankAccounts]);

  if (!user) return null;
  if (
    user.role === "INVOICE_STAFF" ||
    (user.role === "ACCOUNTS_USER" && !user.can_record_purchases_expenses && !user.can_view_balances)
  ) {
    return (
      <AppShell>
        <AccessDenied />
      </AppShell>
    );
  }

  async function handleCreateBill(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/purchases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: activeCompanyId,
          supplierId,
          supplierInvoiceNo: supplierInvNo,
          billDate,
          dueDate: dueDate || undefined,
          linkedExpenseCategoryId: linkedCatId || undefined,
          paymentMode,
          immediatePayment: paymentMode === "partial" ? immediatePay : undefined,
          paymentSource,
          bankAccountId: paymentSource === "Bank" ? bankAccountId : undefined,
          paymentReference: paymentRef,
          idempotencyKey: idempKey,
          lines,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to save purchase bill");
        return;
      }
      setShowNew(false);
      setSupplierInvNo("");
      setLines([{ description: "", quantity: "1", unitCost: "" }]);
      setIdempKey(crypto.randomUUID());
      triggerDataRefresh();
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePayBill(e: React.FormEvent) {
    e.preventDefault();
    if (!payingBill) return;
    setError("");
    setSubmitting(true);
    try {
      const res = await fetch(`/api/purchases/${payingBill.id}/pay`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: activeCompanyId,
          paymentDate: payDate,
          amount: payAmt,
          paymentSource: paySrc,
          bankAccountId: paySrc === "Bank" ? payBankId : undefined,
          reference: payRef,
          idempotencyKey: payIdempKey,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to record supplier payment");
        return;
      }
      setPayingBill(null);
      triggerDataRefresh();
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  const currency = activeCompany?.currency || "QAR";
  const canPay = user.role === "OWNER" || user.can_post_payments;

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              {activeCompany?.name} — Purchases & Supplier Bills
            </h1>
            <p className="text-xs text-slate-500">
              Duplicate supplier invoice numbers are blocked per supplier. Link to an expense category for single-entry reporting.
            </p>
          </div>
          {(user.role === "OWNER" || user.can_record_purchases_expenses) && (
            <button
              type="button"
              onClick={() => setShowNew((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700"
            >
              <Plus className="h-3.5 w-3.5" />
              New Purchase Bill
            </button>
          )}
        </div>

        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
        )}

        {showNew && (
          <form onSubmit={handleCreateBill} className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">Record Purchase Bill ({activeCompany?.name})</h2>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Supplier</label>
                <select
                  required
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Supplier Invoice #</label>
                <input
                  type="text"
                  required
                  value={supplierInvNo}
                  onChange={(e) => setSupplierInvNo(e.target.value)}
                  placeholder="e.g. SUP-2026-01"
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Bill Date</label>
                <input
                  type="date"
                  required
                  value={billDate}
                  onChange={(e) => setBillDate(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Due Date (Optional)</label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
            </div>

            <div className="border border-slate-200 rounded-md overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3">Item Description</th>
                    <th className="py-2 px-3 w-28">Qty</th>
                    <th className="py-2 px-3 w-36">Unit Cost ({currency})</th>
                    <th className="py-2 px-2 w-10"></th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, idx) => (
                    <tr key={idx} className="border-t border-slate-100">
                      <td className="p-2">
                        <input
                          type="text"
                          required
                          value={l.description}
                          onChange={(e) => {
                            const n = [...lines];
                            n[idx].description = e.target.value;
                            setLines(n);
                          }}
                          className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          required
                          value={l.quantity}
                          onChange={(e) => {
                            const n = [...lines];
                            n[idx].quantity = e.target.value;
                            setLines(n);
                          }}
                          className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs num"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          required
                          value={l.unitCost}
                          onChange={(e) => {
                            const n = [...lines];
                            n[idx].unitCost = e.target.value;
                            setLines(n);
                          }}
                          className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs num"
                        />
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
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Link to Expense Report (Single-Entry)
                </label>
                <select
                  value={linkedCatId}
                  onChange={(e) => setLinkedCatId(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="">None (Purchase Register only)</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.group_name}: {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Payment Mode</label>
                <select
                  value={paymentMode}
                  onChange={(e) => setPaymentMode(e.target.value as "credit" | "full" | "partial")}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="credit">On Credit (Unpaid)</option>
                  <option value="partial">Immediate Partial Payment</option>
                  <option value="full">Immediate Full Payment</option>
                </select>
              </div>
              {paymentMode !== "credit" && (
                <>
                  {paymentMode === "partial" && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Paid Now ({currency})
                      </label>
                      <input
                        type="text"
                        required
                        value={immediatePay}
                        onChange={(e) => setImmediatePay(e.target.value)}
                        className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs num"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Payment Source</label>
                    <select
                      value={paymentSource}
                      onChange={(e) => setPaymentSource(e.target.value as PaymentSource)}
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                    >
                      <option value="Bank">Bank</option>
                      <option value="Petty Cash">Petty Cash</option>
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
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Payment Ref</label>
                    <input
                      type="text"
                      value={paymentRef}
                      onChange={(e) => setPaymentRef(e.target.value)}
                      className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                    />
                  </div>
                </>
              )}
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
                {submitting ? "Posting..." : "Confirm Purchase Bill"}
              </button>
            </div>
          </form>
        )}

        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Supplier Inv #</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Supplier</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Bill Date</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Linked Expense</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Status</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 text-right">Total</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 text-right">Balance Due</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {bills.map((b) => (
                <tr key={b.id} className="hover:bg-slate-50">
                  <td className="py-2.5 px-3 font-semibold text-slate-900">{b.supplier_invoice_no}</td>
                  <td className="py-2.5 px-3 text-slate-700">{b.supplier_name}</td>
                  <td className="py-2.5 px-3 num">{b.bill_date}</td>
                  <td className="py-2.5 px-3 text-slate-500">{b.linked_expense_category_name || "—"}</td>
                  <td className="py-2.5 px-3">
                    <StatusBadge status={b.status} />
                  </td>
                  <td className="py-2.5 px-3 text-right num font-medium">{formatFils(b.total_fils, currency)}</td>
                  <td className="py-2.5 px-3 text-right num font-semibold">
                    {formatFils(b.balance_fils, currency)}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    {canPay && b.balance_fils > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setPayingBill(b);
                          setPayAmt(filsToDecimalString(b.balance_fils));
                          setPayRef("");
                          setPayIdempKey(crypto.randomUUID());
                        }}
                        className="rounded bg-brand-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-brand-700"
                      >
                        Pay Supplier
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {payingBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-lg">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Pay Supplier Bill</h3>
                <p className="text-xs text-slate-500">
                  {payingBill.supplier_name} · {payingBill.supplier_invoice_no}
                </p>
              </div>
              <button type="button" onClick={() => setPayingBill(null)} className="p-1 text-slate-500">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handlePayBill} className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Payment Date</label>
                  <input
                    type="date"
                    required
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Amount ({currency})</label>
                  <input
                    type="text"
                    required
                    value={payAmt}
                    onChange={(e) => setPayAmt(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs num"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Payment Source</label>
                <select
                  value={paySrc}
                  onChange={(e) => setPaySrc(e.target.value as PaymentSource)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="Bank">Bank</option>
                  <option value="Petty Cash">Petty Cash</option>
                </select>
              </div>
              {paySrc === "Bank" && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Bank Account</label>
                  <select
                    value={payBankId}
                    onChange={(e) => setPayBankId(e.target.value)}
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
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reference</label>
                <input
                  type="text"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPayingBill(null)}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-md bg-brand-600 px-4 py-1.5 text-xs font-semibold text-white"
                >
                  Post Supplier Payment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
