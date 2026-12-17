"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppContext";
import { AccessDenied } from "@/components/AccessDenied";
import { StatusBadge } from "@/components/StatusBadge";
import { filsToDecimalString, formatFils } from "@/lib/money";
import type { PaymentSource, StaffType } from "@/lib/types";

interface SalaryRow {
  id: string;
  salary_month: string;
  staff_type: StaffType;
  worker_name: string;
  worker_code: string;
  agency_name: string;
  hotel_site: string;
  agreed_pay_fils: number;
  adjustments_fils: number;
  net_due_fils: number;
  paid_fils: number;
  balance_fils: number;
  status: string;
}

export default function PayrollPage() {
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

  const [monthFilter, setMonthFilter] = useState("");
  const [ownStaff, setOwnStaff] = useState<SalaryRow[]>([]);
  const [externalStaff, setExternalStaff] = useState<SalaryRow[]>([]);
  const [ownTotals, setOwnTotals] = useState({ total_net_due_fils: 0, total_paid_fils: 0, total_balance_fils: 0 });
  const [externalTotals, setExternalTotals] = useState({
    total_net_due_fils: 0,
    total_paid_fils: 0,
    total_balance_fils: 0,
  });

  const [showNew, setShowNew] = useState(false);
  const [staffType, setStaffType] = useState<StaffType>("OWN");
  const [salaryMonth, setSalaryMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [workerName, setWorkerName] = useState("");
  const [workerCode, setWorkerCode] = useState("");
  const [agencyName, setAgencyName] = useState("");
  const [hotelSite, setHotelSite] = useState("");
  const [agreedPay, setAgreedPay] = useState("");
  const [adjustments, setAdjustments] = useState("0");
  const [idempKey, setIdempKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");

  // Pay salary modal
  const [payingRow, setPayingRow] = useState<SalaryRow | null>(null);
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [payAmount, setPayAmount] = useState("");
  const [paySource, setPaySource] = useState<PaymentSource>("Bank");
  const [payBankId, setPayBankId] = useState("");
  const [payRef, setPayRef] = useState("");
  const [payIdempKey, setPayIdempKey] = useState(() => crypto.randomUUID());

  useEffect(() => {
    if (!authLoading && !user) router.push("/login");
    if (!authLoading && user?.role === "INVOICE_STAFF") router.replace("/invoicing");
  }, [authLoading, user, router]);

  const companyBanks = bankAccounts.filter((b) => b.company_id === activeCompanyId);

  const loadPayroll = useCallback(async () => {
    if (!activeCompanyId || !user || user.role === "INVOICE_STAFF") return;
    const qs = new URLSearchParams({ companyId: activeCompanyId });
    if (monthFilter) qs.set("month", monthFilter);
    const res = await fetch(`/api/payroll?${qs.toString()}`, { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setOwnStaff(data.ownStaff || []);
      setExternalStaff(data.externalStaff || []);
      setOwnTotals(data.ownTotals);
      setExternalTotals(data.externalTotals);
    }
  }, [activeCompanyId, monthFilter, user]);

  useEffect(() => {
    loadPayroll();
  }, [loadPayroll, refreshTick]);

  useEffect(() => {
    const def = companyBanks.find((b) => b.is_default === 1) || companyBanks[0];
    if (def) setPayBankId(def.id);
  }, [activeCompanyId, bankAccounts]);

  if (!user) return null;
  if (user.role === "INVOICE_STAFF" || (user.role === "ACCOUNTS_USER" && !user.can_manage_payroll)) {
    return (
      <AppShell>
        <AccessDenied message="Payroll sheets are restricted unless explicitly granted." />
      </AppShell>
    );
  }

  async function handleAddSalary(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/payroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: activeCompanyId,
        salaryMonth,
        staffType,
        workerName,
        workerCode,
        agencyName,
        hotelSite,
        agreedPay,
        adjustments,
        status: "Approved",
        idempotencyKey: idempKey,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Failed to add salary row");
      return;
    }
    setShowNew(false);
    setWorkerName("");
    setAgreedPay("");
    setAdjustments("0");
    setIdempKey(crypto.randomUUID());
    triggerDataRefresh();
    await loadPayroll();
  }

  async function handleApproveDraft(id: string) {
    const res = await fetch(`/api/payroll/${id}/approve`, { method: "POST" });
    if (res.ok) {
      triggerDataRefresh();
      await loadPayroll();
    }
  }

  async function handlePaySalary(e: React.FormEvent) {
    e.preventDefault();
    if (!payingRow) return;
    setError("");
    const res = await fetch(`/api/payroll/${payingRow.id}/pay`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: activeCompanyId,
        paymentDate: payDate,
        amount: payAmount,
        paymentSource: paySource,
        bankAccountId: paySource === "Bank" ? payBankId : undefined,
        reference: payRef,
        idempotencyKey: payIdempKey,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Failed to pay salary");
      return;
    }
    setPayingRow(null);
    triggerDataRefresh();
    await loadPayroll();
  }

  const currency = activeCompany?.currency || "QAR";

  function renderSheet(
    title: string,
    rows: SalaryRow[],
    totals: { total_net_due_fils: number; total_paid_fils: number; total_balance_fils: number },
    isExternal: boolean
  ) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border-b border-slate-200 px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
            <p className="text-[11px] text-slate-500">
              Hotel / Site is tracked separately from employment type. Paying clears balance without creating a second expense.
            </p>
          </div>
          <div className="flex flex-wrap gap-4 text-xs">
            <div>
              <span className="text-slate-500">Net Due: </span>
              <span className="font-semibold num">{formatFils(totals.total_net_due_fils, currency)}</span>
            </div>
            <div>
              <span className="text-slate-500">Paid: </span>
              <span className="font-semibold num text-emerald-700">{formatFils(totals.total_paid_fils, currency)}</span>
            </div>
            <div>
              <span className="text-slate-500">Balance: </span>
              <span className="font-bold num text-slate-900">{formatFils(totals.total_balance_fils, currency)}</span>
            </div>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2 px-3">Month</th>
                <th className="py-2 px-3">Worker</th>
                {isExternal && <th className="py-2 px-3">Supplying Agency / Individual</th>}
                <th className="py-2 px-3">Hotel / Site</th>
                <th className="py-2 px-3 text-right">Agreed Pay</th>
                <th className="py-2 px-3 text-right">Adj.</th>
                <th className="py-2 px-3 text-right">Net Due</th>
                <th className="py-2 px-3 text-right">Paid</th>
                <th className="py-2 px-3 text-right">Balance</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={isExternal ? 11 : 10} className="py-6 text-center text-slate-500">
                    No salary entries found.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="py-2 px-3 num">{r.salary_month}</td>
                    <td className="py-2 px-3 font-medium text-slate-900">
                      {r.worker_name}
                      {r.worker_code ? <span className="text-slate-400"> ({r.worker_code})</span> : null}
                    </td>
                    {isExternal && <td className="py-2 px-3 text-slate-700">{r.agency_name || "—"}</td>}
                    <td className="py-2 px-3 text-slate-700">{r.hotel_site || "—"}</td>
                    <td className="py-2 px-3 text-right num">{formatFils(r.agreed_pay_fils, currency)}</td>
                    <td className="py-2 px-3 text-right num">{formatFils(r.adjustments_fils, currency)}</td>
                    <td className="py-2 px-3 text-right font-medium num">{formatFils(r.net_due_fils, currency)}</td>
                    <td className="py-2 px-3 text-right num text-emerald-700">{formatFils(r.paid_fils, currency)}</td>
                    <td className="py-2 px-3 text-right font-semibold num">{formatFils(r.balance_fils, currency)}</td>
                    <td className="py-2 px-3">
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      {r.status === "Draft" && (
                        <button
                          type="button"
                          onClick={() => handleApproveDraft(r.id)}
                          className="rounded bg-brand-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                        >
                          Approve
                        </button>
                      )}
                      {r.status !== "Draft" && r.balance_fils > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setPayingRow(r);
                            setPayAmount(filsToDecimalString(r.balance_fils));
                            setPayRef("");
                            setPayIdempKey(crypto.randomUUID());
                          }}
                          className="rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white"
                        >
                          Pay Salary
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
    );
  }

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              {activeCompany?.name} — Monthly Salary Sheets (Own & External Staff)
            </h1>
            <p className="text-xs text-slate-500">Separate payroll totals for Own Staff and External Staff</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="month"
              value={monthFilter}
              onChange={(e) => setMonthFilter(e.target.value)}
              className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            {monthFilter && (
              <button
                type="button"
                onClick={() => setMonthFilter("")}
                className="rounded border border-slate-300 px-2 py-1.5 text-xs"
              >
                All Months
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowNew((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Salary Entry
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
        )}

        {showNew && (
          <form onSubmit={handleAddSalary} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Staff Group</label>
                <select
                  value={staffType}
                  onChange={(e) => setStaffType(e.target.value as StaffType)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="OWN">Own Staff (AZIM Employees)</option>
                  <option value="EXTERNAL">External Staff (Agency / Individual)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Month</label>
                <input
                  type="month"
                  required
                  value={salaryMonth}
                  onChange={(e) => setSalaryMonth(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Worker Name / Crew</label>
                <input
                  type="text"
                  required
                  value={workerName}
                  onChange={(e) => setWorkerName(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Employee ID / Code</label>
                <input
                  type="text"
                  value={workerCode}
                  onChange={(e) => setWorkerCode(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              {staffType === "EXTERNAL" && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Supplying Agency</label>
                  <input
                    type="text"
                    value={agencyName}
                    onChange={(e) => setAgencyName(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Hotel / Site</label>
                <input
                  type="text"
                  value={hotelSite}
                  onChange={(e) => setHotelSite(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Agreed Pay ({currency})</label>
                <input
                  type="text"
                  required
                  value={agreedPay}
                  onChange={(e) => setAgreedPay(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Adjustments (+/-)</label>
                <input
                  type="text"
                  value={adjustments}
                  onChange={(e) => setAdjustments(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs num"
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
              <button type="submit" className="rounded-md bg-brand-600 px-4 py-1.5 text-xs font-semibold text-white">
                Save & Approve Salary
              </button>
            </div>
          </form>
        )}

        {renderSheet("1. Own Staff Salary Sheet", ownStaff, ownTotals, false)}
        {renderSheet("2. External Staff Salary Sheet", externalStaff, externalTotals, true)}
      </div>

      {payingRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-lg">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Pay Salary</h3>
                <p className="text-xs text-slate-500">
                  {payingRow.worker_name} ({payingRow.salary_month})
                </p>
              </div>
              <button type="button" onClick={() => setPayingRow(null)} className="p-1 text-slate-500">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handlePaySalary} className="mt-4 space-y-3">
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
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs num"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Payment Source</label>
                <select
                  value={paySource}
                  onChange={(e) => setPaySource(e.target.value as PaymentSource)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="Bank">Bank</option>
                  <option value="Petty Cash">Petty Cash</option>
                </select>
              </div>
              {paySource === "Bank" && (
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
                  onClick={() => setPayingRow(null)}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                >
                  Cancel
                </button>
                <button type="submit" className="rounded-md bg-emerald-700 px-4 py-1.5 text-xs font-semibold text-white">
                  Post Salary Payment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
