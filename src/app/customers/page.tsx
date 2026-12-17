"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppContext";
import { AccessDenied } from "@/components/AccessDenied";
import { StatusBadge } from "@/components/StatusBadge";
import { formatFils } from "@/lib/money";

interface CustomerRow {
  id: string;
  name: string;
  contact_person: string;
  phone: string;
  opening_balance_fils: number;
  total_billed_fils: number;
  total_paid_fils: number;
  balance_fils: number;
}

interface CustomerLedger {
  customer: { id: string; name: string; contact_person: string; phone: string; address: string };
  invoices: Array<{
    id: string;
    invoice_number: string;
    issue_date: string;
    status: string;
    total_fils: number;
    paid_fils: number;
    balance_fils: number;
  }>;
  receipts: Array<{
    id: string;
    payment_date: string;
    invoice_number: string;
    bank_name: string;
    last4: string;
    bank_reference: string;
    amount_fils: number;
  }>;
  summary: {
    opening_balance_fils: number;
    total_billed_fils: number;
    total_paid_fils: number;
    balance_fils: number;
  };
}

export default function CustomersPage() {
  const router = useRouter();
  const { user, activeCompanyId, activeCompany, refreshTick, triggerDataRefresh, loading: authLoading } =
    useApp();

  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [isHotel, setIsHotel] = useState(false);
  const [openingBalance, setOpeningBalance] = useState("0");
  const [error, setError] = useState("");

  const [ledger, setLedger] = useState<CustomerLedger | null>(null);

  useEffect(() => {
    if (!authLoading && !user) router.push("/login");
    if (!authLoading && user?.role === "INVOICE_STAFF") router.replace("/invoicing");
  }, [authLoading, user, router]);

  const loadCustomers = useCallback(async () => {
    if (!activeCompanyId || !user || user.role === "INVOICE_STAFF") return;
    const res = await fetch(`/api/customers?companyId=${encodeURIComponent(activeCompanyId)}`, {
      cache: "no-store",
    });
    if (res.ok) {
      const data = await res.json();
      setCustomers(data.customers || []);
    }
  }, [activeCompanyId, user]);

  useEffect(() => {
    loadCustomers();
    setLedger(null);
  }, [loadCustomers, refreshTick]);

  if (!user) return null;
  if (user.role === "INVOICE_STAFF" || (user.role === "ACCOUNTS_USER" && !user.can_view_balances)) {
    return (
      <AppShell>
        <AccessDenied />
      </AppShell>
    );
  }

  async function handleAddCustomer(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/customers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: activeCompanyId,
        name,
        contactPerson: contact,
        phone,
        address,
        isHotel,
        openingBalance,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Failed to add customer");
      return;
    }
    setShowAdd(false);
    setName("");
    setContact("");
    setPhone("");
    setAddress("");
    setOpeningBalance("0");
    triggerDataRefresh();
    await loadCustomers();
  }

  async function openLedger(id: string) {
    const res = await fetch(`/api/customers/${id}?companyId=${encodeURIComponent(activeCompanyId)}`, {
      cache: "no-store",
    });
    if (res.ok) {
      setLedger(await res.json());
    }
  }

  const currency = activeCompany?.currency || "QAR";

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              {activeCompany?.name} — Customer Accounts & Receivables
            </h1>
            <p className="text-xs text-slate-500">
              Customer balances are strictly isolated to {activeCompany?.name}. Click any customer to inspect invoices & receipts.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Customer
          </button>
        </div>

        {showAdd && (
          <form onSubmit={handleAddCustomer} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">Register Customer in {activeCompany?.name}</h2>
            {error && (
              <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                required
                placeholder="Customer / Hotel Name"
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
                placeholder="Address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
              <input
                type="text"
                placeholder="Opening Balance (QAR)"
                value={openingBalance}
                onChange={(e) => setOpeningBalance(e.target.value)}
                className="rounded-md border border-slate-300 px-3 py-2 text-xs num"
              />
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={isHotel} onChange={(e) => setIsHotel(e.target.checked)} />
                Hotel Client (AZIM Service)
              </label>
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
                Save Customer
              </button>
            </div>
          </form>
        )}

        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Customer</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600">Contact</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 text-right">Opening</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 text-right">Total Billed</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 text-right">Total Received</th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 text-right">Balance Owed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {customers.map((c) => (
                <tr
                  key={c.id}
                  onClick={() => openLedger(c.id)}
                  className="cursor-pointer hover:bg-slate-50"
                >
                  <td className="py-2.5 px-3 font-semibold text-brand-700">{c.name}</td>
                  <td className="py-2.5 px-3 text-slate-600">
                    {c.contact_person} {c.phone ? `· ${c.phone}` : ""}
                  </td>
                  <td className="py-2.5 px-3 text-right num">{formatFils(c.opening_balance_fils, currency)}</td>
                  <td className="py-2.5 px-3 text-right num">{formatFils(c.total_billed_fils, currency)}</td>
                  <td className="py-2.5 px-3 text-right num text-emerald-700">
                    {formatFils(c.total_paid_fils, currency)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-semibold num text-slate-900">
                    {formatFils(c.balance_fils, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {ledger && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="flex max-h-[88vh] w-full max-w-4xl flex-col rounded-lg border border-slate-200 bg-white shadow-lg">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {activeCompany?.name} Ledger — {ledger.customer.name}
                </h3>
                <p className="text-xs text-slate-500">
                  Balance Owed: <span className="font-semibold num">{formatFils(ledger.summary.balance_fils, currency)}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLedger(null)}
                className="rounded p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4 space-y-5">
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600 mb-2">Invoices</h4>
                <table className="w-full text-left text-xs border border-slate-200">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">Invoice #</th>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3 text-right">Total</th>
                      <th className="py-2 px-3 text-right">Paid</th>
                      <th className="py-2 px-3 text-right">Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ledger.invoices.map((i) => (
                      <tr key={i.id}>
                        <td className="py-2 px-3 font-medium">{i.invoice_number}</td>
                        <td className="py-2 px-3 num">{i.issue_date}</td>
                        <td className="py-2 px-3">
                          <StatusBadge status={i.status} />
                        </td>
                        <td className="py-2 px-3 text-right num">{formatFils(i.total_fils, currency)}</td>
                        <td className="py-2 px-3 text-right num">{formatFils(i.paid_fils, currency)}</td>
                        <td className="py-2 px-3 text-right font-semibold num">
                          {formatFils(i.balance_fils, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600 mb-2">
                  Receipts Received
                </h4>
                <table className="w-full text-left text-xs border border-slate-200">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Invoice #</th>
                      <th className="py-2 px-3">Bank</th>
                      <th className="py-2 px-3">Reference</th>
                      <th className="py-2 px-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ledger.receipts.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2 px-3 num">{r.payment_date}</td>
                        <td className="py-2 px-3 font-medium">{r.invoice_number}</td>
                        <td className="py-2 px-3">
                          {r.bank_name} •••• {r.last4}
                        </td>
                        <td className="py-2 px-3">{r.bank_reference}</td>
                        <td className="py-2 px-3 text-right font-semibold num text-emerald-700">
                          {formatFils(r.amount_fils, currency)}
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
