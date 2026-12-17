"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppContext";
import { AccessDenied } from "@/components/AccessDenied";
import { StatusBadge } from "@/components/StatusBadge";
import { formatFils } from "@/lib/money";

interface SupplierRow {
  id: string;
  name: string;
  contact_person: string;
  phone: string;
  opening_balance_fils: number;
  total_billed_fils: number;
  total_paid_fils: number;
  balance_fils: number;
}

interface SupplierStatement {
  supplier: { id: string; name: string };
  bills: Array<{
    id: string;
    supplier_invoice_no: string;
    bill_date: string;
    status: string;
    total_fils: number;
    paid_fils: number;
    balance_fils: number;
  }>;
  payments: Array<{
    id: string;
    payment_date: string;
    supplier_invoice_no: string;
    payment_source: string;
    bank_name: string | null;
    last4: string | null;
    reference: string;
    amount_fils: number;
  }>;
  summary: {
    opening_balance_fils: number;
    total_billed_fils: number;
    total_paid_fils: number;
    balance_fils: number;
  };
}

export default function SuppliersPage() {
  const router = useRouter();
  const { user, activeCompanyId, activeCompany, refreshTick, triggerDataRefresh, loading: authLoading } =
    useApp();

  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [phone, setPhone] = useState("");
  const [openingBalance, setOpeningBalance] = useState("0");
  const [error, setError] = useState("");
  const [statement, setStatement] = useState<SupplierStatement | null>(null);

  useEffect(() => {
    if (!authLoading && !user) router.push("/login");
    if (!authLoading && user?.role === "INVOICE_STAFF") router.replace("/invoicing");
  }, [authLoading, user, router]);

  const loadSuppliers = useCallback(async () => {
    if (!activeCompanyId || !user || user.role === "INVOICE_STAFF") return;
    const res = await fetch(`/api/suppliers?companyId=${encodeURIComponent(activeCompanyId)}`, {
      cache: "no-store",
    });
    if (res.ok) {
      setSuppliers((await res.json()).suppliers || []);
    }
  }, [activeCompanyId, user]);

  useEffect(() => {
    loadSuppliers();
    setStatement(null);
  }, [loadSuppliers, refreshTick]);

  if (!user) return null;
  if (user.role === "INVOICE_STAFF" || (user.role === "ACCOUNTS_USER" && !user.can_view_balances)) {
    return (
      <AppShell>
        <AccessDenied />
      </AppShell>
    );
  }

  async function handleAddSupplier(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/suppliers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: activeCompanyId,
        name,
        contactPerson: contact,
        phone,
        openingBalance,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Failed to add supplier");
      return;
    }
    setShowAdd(false);
    setName("");
    setContact("");
    setPhone("");
    setOpeningBalance("0");
    triggerDataRefresh();
    await loadSuppliers();
  }

  async function openStatement(id: string) {
    const res = await fetch(`/api/suppliers/${id}?companyId=${encodeURIComponent(activeCompanyId)}`, {
      cache: "no-store",
    });
    if (res.ok) setStatement(await res.json());
  }

  const currency = activeCompany?.currency || "QAR";

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              {activeCompany?.name} — Suppliers & Payables Statements
            </h1>
            <p className="text-xs text-slate-500">
              Payables are strictly separate from customer receivables and isolated per company.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Supplier
          </button>
        </div>

        {showAdd && (
          <form onSubmit={handleAddSupplier} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            {error && (
              <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <input
                type="text"
                required
                placeholder="Supplier Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
              <input
                type="text"
                placeholder="Contact Person"
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                className="rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
              <input
                type="text"
                placeholder="Phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
              <input
                type="text"
                placeholder="Opening Balance (QAR)"
                value={openingBalance}
                onChange={(e) => setOpeningBalance(e.target.value)}
                className="rounded-md border border-slate-300 px-3 py-2 text-xs num"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button type="submit" className="rounded-md bg-brand-600 px-4 py-1.5 text-xs font-semibold text-white">
                Save Supplier
              </button>
            </div>
          </form>
        )}

        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Supplier</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Contact</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 text-right">Opening</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 text-right">Total Billed</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 text-right">Total Paid</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 text-right">Remaining Due</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {suppliers.map((s) => (
                <tr key={s.id} onClick={() => openStatement(s.id)} className="cursor-pointer hover:bg-slate-50">
                  <td className="py-2.5 px-3 font-semibold text-brand-700">{s.name}</td>
                  <td className="py-2.5 px-3 text-slate-600">
                    {s.contact_person} {s.phone ? `· ${s.phone}` : ""}
                  </td>
                  <td className="py-2.5 px-3 text-right num">{formatFils(s.opening_balance_fils, currency)}</td>
                  <td className="py-2.5 px-3 text-right num">{formatFils(s.total_billed_fils, currency)}</td>
                  <td className="py-2.5 px-3 text-right num">{formatFils(s.total_paid_fils, currency)}</td>
                  <td className="py-2.5 px-3 text-right font-semibold num">
                    {formatFils(s.balance_fils, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {statement && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="flex max-h-[88vh] w-full max-w-4xl flex-col rounded-lg border border-slate-200 bg-white shadow-lg">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {activeCompany?.name} Supplier Statement — {statement.supplier.name}
                </h3>
                <p className="text-xs text-slate-500">
                  Remaining Dues: <span className="font-semibold num">{formatFils(statement.summary.balance_fils, currency)}</span>
                </p>
              </div>
              <button type="button" onClick={() => setStatement(null)} className="p-1.5 text-slate-500">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4 space-y-5">
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600 mb-2">Bills</h4>
                <table className="w-full text-left text-xs border border-slate-200">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">Supplier Inv #</th>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3 text-right">Total</th>
                      <th className="py-2 px-3 text-right">Paid</th>
                      <th className="py-2 px-3 text-right">Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {statement.bills.map((b) => (
                      <tr key={b.id}>
                        <td className="py-2 px-3 font-medium">{b.supplier_invoice_no}</td>
                        <td className="py-2 px-3 num">{b.bill_date}</td>
                        <td className="py-2 px-3">
                          <StatusBadge status={b.status} />
                        </td>
                        <td className="py-2 px-3 text-right num">{formatFils(b.total_fils, currency)}</td>
                        <td className="py-2 px-3 text-right num">{formatFils(b.paid_fils, currency)}</td>
                        <td className="py-2 px-3 text-right font-semibold num">
                          {formatFils(b.balance_fils, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600 mb-2">Payments Made</h4>
                <table className="w-full text-left text-xs border border-slate-200">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Bill #</th>
                      <th className="py-2 px-3">Source</th>
                      <th className="py-2 px-3">Reference</th>
                      <th className="py-2 px-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {statement.payments.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2 px-3 num">{p.payment_date}</td>
                        <td className="py-2 px-3 font-medium">{p.supplier_invoice_no}</td>
                        <td className="py-2 px-3">
                          {p.bank_name ? `${p.bank_name} •••• ${p.last4}` : p.payment_source}
                        </td>
                        <td className="py-2 px-3">{p.reference}</td>
                        <td className="py-2 px-3 text-right font-semibold num">
                          {formatFils(p.amount_fils, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
