"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Calendar, ChevronRight, RefreshCw, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppContext";
import { AccessDenied } from "@/components/AccessDenied";
import { StatusBadge } from "@/components/StatusBadge";
import { formatFils } from "@/lib/money";
import type { DashboardKpis } from "@/lib/types";

interface DrilldownRow {
  id: string;
  reference: string;
  date: string;
  party: string;
  status: string;
  amount_fils: number;
  balance_fils: number;
}

interface DailySummaryCard {
  company_id: string;
  company_name: string;
  currency: string;
  summary_date: string;
  sales_fils: number;
  collections_fils: number;
  purchases_fils: number;
  expenses_fils: number;
  customers_owe_fils: number;
  suppliers_owe_fils: number;
  last_refreshed_at: string;
  last_error: string;
}

export default function DashboardPage() {
  const router = useRouter();
  const {
    user,
    companies,
    activeCompanyId,
    activeCompany,
    setActiveCompanyId,
    startDate,
    endDate,
    setDateRange,
    refreshTick,
    loading: authLoading,
  } = useApp();

  const [kpis, setKpis] = useState<DashboardKpis | null>(null);
  const [dailySummaries, setDailySummaries] = useState<DailySummaryCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [draftStart, setDraftStart] = useState(startDate);
  const [draftEnd, setDraftEnd] = useState(endDate);

  const [drilldown, setDrilldown] = useState<{
    open: boolean;
    title: string;
    metric: string;
    rows: DrilldownRow[];
    loading: boolean;
  }>({ open: false, title: "", metric: "", rows: [], loading: false });

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
    }
    if (!authLoading && user?.role === "INVOICE_STAFF") {
      router.replace("/invoicing");
    }
  }, [authLoading, user, router]);

  const fetchDashboard = useCallback(async () => {
    if (!activeCompanyId || !user) return;
    if (user.role === "INVOICE_STAFF" || (user.role === "ACCOUNTS_USER" && !user.can_view_sales_profit)) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await fetch(
        `/api/dashboard?companyId=${encodeURIComponent(activeCompanyId)}&startDate=${encodeURIComponent(
          startDate
        )}&endDate=${encodeURIComponent(endDate)}`,
        { cache: "no-store" }
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to load dashboard");
        return;
      }
      setKpis(data.kpis);
      setDailySummaries(data.dailySummaries || []);
    } catch {
      setError("Network error while loading dashboard");
    } finally {
      setLoading(false);
    }
  }, [activeCompanyId, startDate, endDate, user]);

  useEffect(() => {
    fetchDashboard();
  }, [fetchDashboard, refreshTick]);

  async function openDrilldown(metric: string, title: string) {
    setDrilldown({ open: true, title, metric, rows: [], loading: true });
    try {
      const res = await fetch(
        `/api/dashboard/drilldown?companyId=${encodeURIComponent(
          activeCompanyId
        )}&metric=${encodeURIComponent(metric)}&startDate=${encodeURIComponent(
          startDate
        )}&endDate=${encodeURIComponent(endDate)}`,
        { cache: "no-store" }
      );
      const data = await res.json();
      setDrilldown({
        open: true,
        title: data.title || title,
        metric,
        rows: data.rows || [],
        loading: false,
      });
    } catch {
      setDrilldown((d) => ({ ...d, loading: false }));
    }
  }

  function applyPreset(preset: "this_month" | "last_month" | "today" | "all_time") {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    let s = `${today.slice(0, 7)}-01`;
    let e = today;
    if (preset === "today") {
      s = today;
      e = today;
    } else if (preset === "last_month") {
      const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
      const prevEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
      s = prev.toISOString().slice(0, 10);
      e = prevEnd.toISOString().slice(0, 10);
    } else if (preset === "all_time") {
      s = "2020-01-01";
      e = "2030-12-31";
    }
    setDraftStart(s);
    setDraftEnd(e);
    setDateRange(s, e);
    setShowDatePicker(false);
  }

  if (!user) return null;
  if (user.role === "INVOICE_STAFF" || (user.role === "ACCOUNTS_USER" && !user.can_view_sales_profit)) {
    return (
      <AppShell>
        <AccessDenied message="Financial totals and profit dashboards are restricted for your role." />
      </AppShell>
    );
  }

  const currency = kpis?.currency || activeCompany?.currency || "QAR";

  const cards = kpis
    ? [
        // Row 1 & 2: Selected period totals
        {
          metric: "sales",
          label: "Sales",
          subtitle: "Issued invoices in period",
          value: kpis.sales_fils,
          highlight: "neutral",
        },
        {
          metric: "purchases",
          label: "Purchases",
          subtitle: "Supplier bills in period",
          value: kpis.purchases_fils,
          highlight: "neutral",
        },
        {
          metric: "other_expenses",
          label: "Other expenses incl. salaries",
          subtitle: "Direct expenses + Own & External payroll",
          value: kpis.other_expenses_incl_salaries_fils,
          highlight: "neutral",
        },
        {
          metric: "profit",
          label: "Profit",
          subtitle: "Sales − (Purchases + Expenses & Salaries)",
          value: kpis.profit_fils,
          highlight: kpis.profit_fils >= 0 ? "positive" : "negative",
        },
        {
          metric: "receipts",
          label: "Customer payments received",
          subtitle: "Bank receipts in period",
          value: kpis.customer_payments_received_fils,
          highlight: "neutral",
        },
        {
          metric: "supplier_payments",
          label: "Supplier payments made",
          subtitle: "Outflows to suppliers in period",
          value: kpis.supplier_payments_made_fils,
          highlight: "neutral",
        },
        // Row 3: Balances as of end date
        {
          metric: "receivables",
          label: "Customers owe us",
          subtitle: `Receivables as of ${endDate}`,
          value: kpis.customers_owe_us_fils,
          highlight: "neutral",
        },
        {
          metric: "payables",
          label: "We owe suppliers",
          subtitle: `Payables as of ${endDate}`,
          value: kpis.we_owe_suppliers_fils,
          highlight: "neutral",
        },
        {
          metric: "bank_ledger",
          label: "Bank ledger balance",
          subtitle: `Opening + Inflows − Outflows (${endDate})`,
          value: kpis.bank_ledger_balance_fils,
          highlight: "accent",
        },
      ]
    : [];

  return (
    <AppShell>
      <div className="space-y-5">
        {/* Top Company Selector & Date Filter Bar */}
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <div className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Financial Summary
              </div>
              <h1 className="text-xl font-semibold text-slate-900">
                {activeCompany?.name || "Company"} — {activeCompany?.activity}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 num">
                <Calendar className="h-3.5 w-3.5 text-slate-500" />
                {startDate} to {endDate}
              </span>
              <button
                type="button"
                onClick={() => {
                  setDraftStart(startDate);
                  setDraftEnd(endDate);
                  setShowDatePicker((v) => !v);
                }}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Change dates
              </button>
              <button
                type="button"
                onClick={fetchDashboard}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                title="Refresh"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
            </div>
          </div>

          {/* 4 Clearly Named Company Buttons */}
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2">
            {companies.map((c) => {
              const active = c.id === activeCompanyId;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setActiveCompanyId(c.id)}
                  className={`rounded-md border px-3 py-2.5 text-left transition-colors ${
                    active
                      ? "border-brand-600 bg-brand-600 text-white"
                      : "border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100"
                  }`}
                >
                  <div className="text-sm font-semibold">{c.name}</div>
                  <div className={`text-[11px] truncate ${active ? "text-slate-200" : "text-slate-500"}`}>
                    {c.activity}
                  </div>
                </button>
              );
            })}
          </div>

          {showDatePicker && (
            <div className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-3">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">From Date</label>
                  <input
                    type="date"
                    value={draftStart}
                    onChange={(e) => setDraftStart(e.target.value)}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">To Date</label>
                  <input
                    type="date"
                    value={draftEnd}
                    onChange={(e) => setDraftEnd(e.target.value)}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDateRange(draftStart, draftEnd);
                    setShowDatePicker(false);
                  }}
                  className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
                >
                  Apply Dates
                </button>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => applyPreset("today")}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs hover:bg-slate-100"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset("this_month")}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs hover:bg-slate-100"
                  >
                    This Month
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset("last_month")}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs hover:bg-slate-100"
                  >
                    Last Month
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset("all_time")}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs hover:bg-slate-100"
                  >
                    All Time
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        {/* 9-Card KPI Grid (3x3 desktop/tablet, stacked mobile) */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {Array.from({ length: 9 }).map((_, idx) => (
              <div key={idx} className="h-28 rounded-lg border border-slate-200 bg-white p-4 animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {cards.map((card) => (
              <button
                key={card.metric}
                type="button"
                onClick={() => openDrilldown(card.metric, card.label)}
                className="group flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-4 text-left transition-colors hover:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600"
              >
                <div className="flex items-start justify-between gap-2 w-full">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                      {card.label}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">{card.subtitle}</div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-400 group-hover:text-brand-600 shrink-0" />
                </div>
                <div
                  className={`mt-4 text-2xl font-bold num ${
                    card.highlight === "positive"
                      ? "text-emerald-700"
                      : card.highlight === "negative"
                      ? "text-red-700"
                      : card.highlight === "accent"
                      ? "text-brand-700"
                      : "text-slate-900"
                  }`}
                >
                  {formatFils(card.value, currency)}
                </div>
              </button>
            ))}
          </div>
        )}

        {/* Owner Daily Summary Strip (Automation 4) */}
        {user.role === "OWNER" && dailySummaries.length > 0 && (
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Owner Daily Summary Snapshot</h2>
                <p className="text-xs text-slate-500">
                  Latest automated daily snapshot across all 4 companies (internal dashboard only)
                </p>
              </div>
              <div className="text-[11px] text-slate-500 num">
                Last refreshed: {dailySummaries[0]?.last_refreshed_at?.slice(0, 19).replace("T", " ")} UTC
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {dailySummaries.map((ds) => (
                <div
                  key={ds.company_id}
                  onClick={() => setActiveCompanyId(ds.company_id)}
                  className="cursor-pointer rounded-md border border-slate-200 bg-slate-50 p-3 hover:border-brand-600"
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-bold text-slate-900">{ds.company_name}</span>
                    <span className="text-[11px] text-slate-500 num">{ds.summary_date}</span>
                  </div>
                  {ds.last_error && (
                    <div className="mb-2 rounded bg-amber-50 border border-amber-200 px-2 py-1 text-[11px] text-amber-800">
                      Warning: {ds.last_error}
                    </div>
                  )}
                  <dl className="space-y-1 text-xs">
                    <div className="flex justify-between">
                      <dt className="text-slate-500">Today Sales</dt>
                      <dd className="font-medium num">{formatFils(ds.sales_fils, ds.currency)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-slate-500">Collections</dt>
                      <dd className="font-medium num">{formatFils(ds.collections_fils, ds.currency)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-slate-500">Purchases</dt>
                      <dd className="font-medium num">{formatFils(ds.purchases_fils, ds.currency)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-slate-500">Expenses</dt>
                      <dd className="font-medium num">{formatFils(ds.expenses_fils, ds.currency)}</dd>
                    </div>
                    <div className="flex justify-between pt-1 border-t border-slate-200">
                      <dt className="text-slate-600">Cust. Owe</dt>
                      <dd className="font-semibold num">{formatFils(ds.customers_owe_fils, ds.currency)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-slate-600">Supp. Owe</dt>
                      <dd className="font-semibold num">{formatFils(ds.suppliers_owe_fils, ds.currency)}</dd>
                    </div>
                  </dl>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* KPI Drill-Down Modal/Drawer */}
      {drilldown.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-3 sm:p-6">
          <div className="flex max-h-[85vh] w-full max-w-4xl flex-col rounded-lg border border-slate-200 bg-white shadow-lg">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {activeCompany?.name}: {drilldown.title}
                </h3>
                <p className="text-xs text-slate-500 num">
                  Period: {startDate} to {endDate}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrilldown((d) => ({ ...d, open: false }))}
                className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4">
              {drilldown.loading ? (
                <div className="py-8 text-center text-sm text-slate-500">Loading transactions...</div>
              ) : drilldown.rows.length === 0 ? (
                <div className="py-8 text-center text-sm text-slate-500">
                  No transactions found for this period.
                </div>
              ) : (
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3 font-semibold text-slate-600">Date</th>
                      <th className="py-2 px-3 font-semibold text-slate-600">Reference</th>
                      <th className="py-2 px-3 font-semibold text-slate-600">Party / Description</th>
                      <th className="py-2 px-3 font-semibold text-slate-600">Status / Source</th>
                      <th className="py-2 px-3 font-semibold text-slate-600 text-right">Amount</th>
                      <th className="py-2 px-3 font-semibold text-slate-600 text-right">Remaining</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {drilldown.rows.map((r, idx) => (
                      <tr key={`${r.id}-${idx}`} className="hover:bg-slate-50">
                        <td className="py-2 px-3 num whitespace-nowrap">{r.date}</td>
                        <td className="py-2 px-3 font-medium text-slate-800">{r.reference || "—"}</td>
                        <td className="py-2 px-3 text-slate-700">{r.party}</td>
                        <td className="py-2 px-3">
                          <StatusBadge status={r.status} />
                        </td>
                        <td className="py-2 px-3 text-right font-medium num whitespace-nowrap">
                          {formatFils(r.amount_fils, currency)}
                        </td>
                        <td className="py-2 px-3 text-right num whitespace-nowrap text-slate-600">
                          {r.balance_fils > 0 ? formatFils(r.balance_fils, currency) : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="border-t border-slate-200 px-4 py-2.5 flex justify-end">
              <button
                type="button"
                onClick={() => setDrilldown((d) => ({ ...d, open: false }))}
                className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Back to {activeCompany?.name} Summary
              </button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
