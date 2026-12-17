"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppContext";
import { AccessDenied } from "@/components/AccessDenied";
import { formatFils } from "@/lib/money";

interface ReceiptTx {
  id: string;
  payment_date: string;
  customer_name: string;
  invoice_number: string;
  invoice_total_fils: number;
  remaining_balance_fils: number;
  amount_fils: number;
  bank_reference: string;
  bank_name: string;
  last4: string;
  notes: string;
}

interface LedgerTx {
  id: string;
  entry_date: string;
  direction: string;
  amount_fils: number;
  reference: string;
  source_type: string;
  description: string;
  bank_name: string | null;
  last4: string | null;
}

export default function BankReportPage() {
  const router = useRouter();
  const { user, activeCompanyId, activeCompany, refreshTick, loading: authLoading } = useApp();

  const [banks, setBanks] = useState<Array<{ id: string; bank_name: string; last4: string; account_holder: string }>>([]);
  const [selectedBank, setSelectedBank] = useState("ALL");
  const [startDate, setStartDate] = useState(() => `${new Date().toISOString().slice(0, 7)}-01`);
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));

  const [receipts, setReceipts] = useState<ReceiptTx[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerTx[]>([]);
  const [summary, setSummary] = useState({
    opening_balance_fils: 0,
    total_received_period_fils: 0,
    total_outflows_period_fils: 0,
    closing_balance_fils: 0,
  });
  const [inspecting, setInspecting] = useState<ReceiptTx | null>(null);

  useEffect(() => {
    if (!authLoading && !user) router.push("/login");
    if (!authLoading && user?.role === "INVOICE_STAFF") router.replace("/invoicing");
  }, [authLoading, user, router]);

  const loadReport = useCallback(async () => {
    if (!activeCompanyId || !user || user.role === "INVOICE_STAFF") return;
    const qs = new URLSearchParams({
      companyId: activeCompanyId,
      bankAccountId: selectedBank,
      startDate,
      endDate,
    });
    const res = await fetch(`/api/bank-report?${qs.toString()}`, { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setBanks(data.banks || []);
      setReceipts(data.receipts || []);
      setLedgerEntries(data.ledgerEntries || []);
      setSummary(data.summary);
    }
  }, [activeCompanyId, selectedBank, startDate, endDate, user]);

  useEffect(() => {
    setSelectedBank("ALL");
  }, [activeCompanyId]);

  useEffect(() => {
    loadReport();
  }, [loadReport, refreshTick]);

  if (!user) return null;
  if (
    user.role === "INVOICE_STAFF" ||
    (user.role === "ACCOUNTS_USER" &&
      !user.can_view_balances &&
      !user.can_post_payments &&
      !user.can_view_sales_profit)
  ) {
    return (
      <AppShell>
        <AccessDenied />
      </AppShell>
    );
  }

  const currency = activeCompany?.currency || "QAR";

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              {activeCompany?.name} — Bank Report & Receipts Ledger
            </h1>
            <p className="text-xs text-slate-500">
              Filter by bank account (Bank Name + Last 4) and date. Click any receipt to inspect invoice details.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedBank}
              onChange={(e) => setSelectedBank(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="ALL">All {activeCompany?.name} Banks</option>
              {banks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.bank_name} •••• {b.last4}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-lg border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Opening Bank Balance</div>
            <div className="mt-1 text-lg font-bold num">{formatFils(summary.opening_balance_fils, currency)}</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Customer Receipts (Period)</div>
            <div className="mt-1 text-lg font-bold num text-emerald-700">
              {formatFils(summary.total_received_period_fils, currency)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Bank Outflows (Period)</div>
            <div className="mt-1 text-lg font-bold num text-red-700">
              {formatFils(summary.total_outflows_period_fils, currency)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Closing Bank Ledger</div>
            <div className="mt-1 text-lg font-bold num text-brand-700">
              {formatFils(summary.closing_balance_fils, currency)}
            </div>
          </div>
        </div>

        {/* Receipts Table */}
        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700">
            Customer Receipts Received (Click row to inspect)
          </div>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50">
              <tr>
                <th className="py-2 px-3">Date</th>
                <th className="py-2 px-3">Customer</th>
                <th className="py-2 px-3">Invoice #</th>
                <th className="py-2 px-3">Bank</th>
                <th className="py-2 px-3">Reference</th>
                <th className="py-2 px-3 text-right">Received</th>
                <th className="py-2 px-3 text-right">Invoice Remaining</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {receipts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-500">
                    No customer receipts in this date range.
                  </td>
                </tr>
              ) : (
                receipts.map((r) => (
                  <tr key={r.id} onClick={() => setInspecting(r)} className="cursor-pointer hover:bg-slate-50">
                    <td className="py-2 px-3 num">{r.payment_date}</td>
                    <td className="py-2 px-3 font-medium text-brand-700">{r.customer_name}</td>
                    <td className="py-2 px-3 font-medium">{r.invoice_number}</td>
                    <td className="py-2 px-3">
                      {r.bank_name} •••• {r.last4}
                    </td>
                    <td className="py-2 px-3">{r.bank_reference}</td>
                    <td className="py-2 px-3 text-right font-semibold num text-emerald-700">
                      {formatFils(r.amount_fils, currency)}
                    </td>
                    <td className="py-2 px-3 text-right num">
                      {formatFils(r.remaining_balance_fils, currency)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Full Ledger Movements */}
        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700">
            All Bank Ledger Movements (Inflows & Outflows)
          </div>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50">
              <tr>
                <th className="py-2 px-3">Date</th>
                <th className="py-2 px-3">Bank</th>
                <th className="py-2 px-3">Type</th>
                <th className="py-2 px-3">Description</th>
                <th className="py-2 px-3">Reference</th>
                <th className="py-2 px-3 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ledgerEntries.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50">
                  <td className="py-2 px-3 num">{l.entry_date}</td>
                  <td className="py-2 px-3">
                    {l.bank_name ? `${l.bank_name} •••• ${l.last4}` : "Bank"}
                  </td>
                  <td className="py-2 px-3">{l.source_type}</td>
                  <td className="py-2 px-3 text-slate-700">{l.description}</td>
                  <td className="py-2 px-3">{l.reference || "—"}</td>
                  <td
                    className={`py-2 px-3 text-right font-semibold num ${
                      l.direction === "INFLOW" ? "text-emerald-700" : "text-red-700"
                    }`}
                  >
                    {l.direction === "INFLOW" ? "+" : "-"}
                    {formatFils(l.amount_fils, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {inspecting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-lg space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <h3 className="text-base font-semibold text-slate-900">Receipt Details</h3>
              <button type="button" onClick={() => setInspecting(null)} className="p-1 text-slate-500">
                <X className="h-4 w-4" />
              </button>
            </div>
            <dl className="space-y-2 text-xs">
              <div className="flex justify-between">
                <dt className="text-slate-500">Company</dt>
                <dd className="font-semibold">{activeCompany?.name}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Customer</dt>
                <dd className="font-semibold">{inspecting.customer_name}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Invoice Number</dt>
                <dd className="font-semibold">{inspecting.invoice_number}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Bank Account</dt>
                <dd>
                  {inspecting.bank_name} •••• {inspecting.last4}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Payment Date</dt>
                <dd className="num">{inspecting.payment_date}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Bank Reference</dt>
                <dd>{inspecting.bank_reference}</dd>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-2">
                <dt className="text-slate-600">Amount Received</dt>
                <dd className="font-bold num text-emerald-700">
                  {formatFils(inspecting.amount_fils, currency)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Remaining Invoice Balance</dt>
                <dd className="font-bold num">{formatFils(inspecting.remaining_balance_fils, currency)}</dd>
              </div>
            </dl>
          </div>
        </div>
      )}
    </AppShell>
  );
}
