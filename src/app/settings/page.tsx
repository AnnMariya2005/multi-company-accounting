"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppContext";
import { AccessDenied } from "@/components/AccessDenied";
import { filsToDecimalString } from "@/lib/money";

interface CompanySetting {
  id: string;
  code: string;
  name: string;
  activity: string;
  billing_mode: string;
  currency: string;
  azim_rate_method: string;
  print_bank_on_invoice: number;
  stock_cost_policy: string;
  invoice_correction_policy: string;
}

interface BankSetting {
  id: string;
  company_id: string;
  bank_name: string;
  account_holder: string;
  account_identifier: string;
  last4: string;
  opening_balance_fils: number;
  is_default: number;
  is_active: number;
}

interface CategorySetting {
  id: string;
  group_name: string;
  name: string;
  requires_description: number;
}

export default function SettingsPage() {
  const router = useRouter();
  const { user, refreshSession, triggerDataRefresh, loading: authLoading } = useApp();

  const [companies, setCompanies] = useState<CompanySetting[]>([]);
  const [banks, setBanks] = useState<BankSetting[]>([]);
  const [categories, setCategories] = useState<CategorySetting[]>([]);
  const [message, setMessage] = useState("");

  // New Category form
  const [newCatGroup, setNewCatGroup] = useState("Premises and utilities");
  const [newCatName, setNewCatName] = useState("");

  // New Bank form
  const [newBankComp, setNewBankComp] = useState("company4");
  const [newBankName, setNewBankName] = useState("");
  const [newBankHolder, setNewBankHolder] = useState("");
  const [newBankIdent, setNewBankIdent] = useState("");
  const [newBankOpen, setNewBankOpen] = useState("0");

  useEffect(() => {
    if (!authLoading && !user) router.push("/login");
  }, [authLoading, user, router]);

  const loadSettings = useCallback(async () => {
    if (!user || user.role !== "OWNER") return;
    const res = await fetch("/api/settings", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setCompanies(data.companies || []);
      setBanks(data.bankAccounts || []);
      setCategories(data.expenseCategories || []);
    }
  }, [user]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  if (!user) return null;
  if (user.role !== "OWNER") {
    return (
      <AppShell>
        <AccessDenied message="Only the Owner can edit company and accounting configuration." />
      </AppShell>
    );
  }

  async function saveCompany(c: CompanySetting) {
    setMessage("");
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update_company", payload: c }),
    });
    if (res.ok) {
      setMessage(`Saved settings for ${c.name}`);
      await refreshSession();
      triggerDataRefresh();
    }
  }

  async function saveBank(b: BankSetting, openingStr: string) {
    setMessage("");
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "upsert_bank",
        payload: { ...b, opening_balance: openingStr },
      }),
    });
    if (res.ok) {
      setMessage(`Saved bank account ${b.bank_name}`);
      await refreshSession();
      await loadSettings();
      triggerDataRefresh();
    }
  }

  async function addBank(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "upsert_bank",
        payload: {
          company_id: newBankComp,
          bank_name: newBankName,
          account_holder: newBankHolder,
          account_identifier: newBankIdent,
          opening_balance: newBankOpen,
          is_default: false,
        },
      }),
    });
    if (res.ok) {
      setNewBankHolder("");
      setNewBankIdent("");
      setNewBankOpen("0");
      await refreshSession();
      await loadSettings();
    }
  }

  async function saveCategory(cat: CategorySetting) {
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "upsert_category", payload: cat }),
    });
    if (res.ok) {
      setMessage(`Updated category "${cat.name}" (all past records preserved)`);
      await loadSettings();
    }
  }

  async function addCategory(e: React.FormEvent) {
    e.preventDefault();
    if (!newCatName.trim()) return;
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "upsert_category",
        payload: { group_name: newCatGroup, name: newCatName.trim(), requires_description: false },
      }),
    });
    if (res.ok) {
      setNewCatName("");
      await loadSettings();
    }
  }

  return (
    <AppShell>
      <div className="space-y-5">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h1 className="text-lg font-semibold text-slate-900">Configurable Company & Accounting Settings</h1>
          <p className="text-xs text-slate-500">
            Configure company profiles, confirmed bank accounts, opening balances, AZIM billing rules, policies, and expense categories. Bank assignments and account details must be verified with the client before use.
          </p>
        </div>

        {message && (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-800">
            {message}
          </div>
        )}

        {/* Company Profiles */}
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">1. Company Profiles & Policies</h2>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {companies.map((c, idx) => (
              <div key={c.id} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="text-xs font-bold uppercase text-slate-500">{c.code}</span>
                  <button
                    type="button"
                    onClick={() => saveCompany(c)}
                    className="rounded bg-brand-600 px-3 py-1 text-xs font-semibold text-white hover:bg-brand-700"
                  >
                    Save Company
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Company Name</label>
                    <input
                      type="text"
                      value={c.name}
                      onChange={(e) => {
                        const next = [...companies];
                        next[idx].name = e.target.value;
                        setCompanies(next);
                      }}
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Currency</label>
                    <input
                      type="text"
                      value={c.currency}
                      onChange={(e) => {
                        const next = [...companies];
                        next[idx].currency = e.target.value;
                        setCompanies(next);
                      }}
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Business Activity</label>
                    <input
                      type="text"
                      value={c.activity}
                      onChange={(e) => {
                        const next = [...companies];
                        next[idx].activity = e.target.value;
                        setCompanies(next);
                      }}
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Billing Mode</label>
                    <select
                      value={c.billing_mode}
                      onChange={(e) => {
                        const next = [...companies];
                        next[idx].billing_mode = e.target.value;
                        setCompanies(next);
                      }}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                    >
                      <option value="product">Product Sales</option>
                      <option value="service">Hotel / Staff Service</option>
                      <option value="hybrid">Hybrid</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Rate Method (Service)</label>
                    <select
                      value={c.azim_rate_method}
                      onChange={(e) => {
                        const next = [...companies];
                        next[idx].azim_rate_method = e.target.value;
                        setCompanies(next);
                      }}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                    >
                      <option value="headcount">Headcount (Cleaners)</option>
                      <option value="shifts">Shifts</option>
                      <option value="hours">Hours</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Stock Cost Policy</label>
                    <select
                      value={c.stock_cost_policy}
                      onChange={(e) => {
                        const next = [...companies];
                        next[idx].stock_cost_policy = e.target.value;
                        setCompanies(next);
                      }}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                    >
                      <option value="linked_purchase_expense">Linked Purchase Expense</option>
                      <option value="immediate_expense">Immediate Expense</option>
                      <option value="inventory_on_hand">Inventory On Hand</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Invoice Correction Policy</label>
                    <select
                      value={c.invoice_correction_policy}
                      onChange={(e) => {
                        const next = [...companies];
                        next[idx].invoice_correction_policy = e.target.value;
                        setCompanies(next);
                      }}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                    >
                      <option value="owner_approval_edit">Owner Approval Edit</option>
                      <option value="credit_note_only">Credit Note Only</option>
                      <option value="void_and_reissue">Void & Reissue</option>
                    </select>
                  </div>
                  <label className="col-span-2 inline-flex items-center gap-2 pt-1">
                    <input
                      type="checkbox"
                      checked={c.print_bank_on_invoice === 1}
                      onChange={(e) => {
                        const next = [...companies];
                        next[idx].print_bank_on_invoice = e.target.checked ? 1 : 0;
                        setCompanies(next);
                      }}
                    />
                    Print company bank details on PDF invoices
                  </label>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Bank Accounts */}
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">
            2. Bank Accounts & Opening Balances
          </h2>
          <p className="text-xs text-slate-500">Enter only bank assignments and account details confirmed by the client. No bank account is preconfigured.</p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="py-2 px-2">Company</th>
                  <th className="py-2 px-2">Bank Name</th>
                  <th className="py-2 px-2">Account Holder</th>
                  <th className="py-2 px-2">Account Identifier / IBAN</th>
                  <th className="py-2 px-2">Opening Balance</th>
                  <th className="py-2 px-2">Default</th>
                  <th className="py-2 px-2">Active</th>
                  <th className="py-2 px-2 text-right">Save</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {banks.map((b, idx) => (
                  <BankRowEditor
                    key={b.id}
                    bank={b}
                    companyName={companies.find((c) => c.id === b.company_id)?.name || b.company_id}
                    onSave={saveBank}
                    onChange={(updated) => {
                      const next = [...banks];
                      next[idx] = updated;
                      setBanks(next);
                    }}
                  />
                ))}
              </tbody>
            </table>
          </div>

          <form onSubmit={addBank} className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-6 gap-2 text-xs">
            <select
              value={newBankComp}
              onChange={(e) => setNewBankComp(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1.5"
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              placeholder="Confirmed bank name"
              value={newBankName}
              onChange={(e) => setNewBankName(e.target.value)}
              className="rounded border border-slate-300 px-2 py-1.5"
            />
            <input
              type="text"
              required
              placeholder="Verified account holder"
              value={newBankHolder}
              onChange={(e) => setNewBankHolder(e.target.value)}
              className="rounded border border-slate-300 px-2 py-1.5"
            />
            <input
              type="text"
              required
              placeholder="Verified IBAN / account number"
              value={newBankIdent}
              onChange={(e) => setNewBankIdent(e.target.value)}
              className="rounded border border-slate-300 px-2 py-1.5"
            />
            <input
              type="text"
              placeholder="Opening Balance"
              value={newBankOpen}
              onChange={(e) => setNewBankOpen(e.target.value)}
              className="rounded border border-slate-300 px-2 py-1.5 num"
            />
            <button type="submit" className="rounded bg-brand-600 px-3 py-1.5 font-semibold text-white">
              + Add Bank
            </button>
          </form>
        </div>

        {/* Expense Categories */}
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">
            3. Expense Category Labels (Rename Without Losing Past Records)
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {categories.map((cat, idx) => (
              <div key={cat.id} className="flex items-center gap-2 rounded border border-slate-200 p-2 text-xs">
                <span className="w-36 shrink-0 text-[11px] text-slate-500 truncate">{cat.group_name}</span>
                <input
                  type="text"
                  value={cat.name}
                  onChange={(e) => {
                    const next = [...categories];
                    next[idx].name = e.target.value;
                    setCategories(next);
                  }}
                  className="flex-1 rounded border border-slate-300 px-2 py-1"
                />
                <button
                  type="button"
                  onClick={() => saveCategory(cat)}
                  className="rounded border border-slate-300 px-2.5 py-1 font-medium hover:bg-slate-50"
                >
                  Save
                </button>
              </div>
            ))}
          </div>
          <form onSubmit={addCategory} className="flex flex-wrap gap-2 pt-2 border-t border-slate-100 text-xs">
            <select
              value={newCatGroup}
              onChange={(e) => setNewCatGroup(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
            >
              <option value="Premises and utilities">Premises and utilities</option>
              <option value="Government payments">Government payments</option>
              <option value="Worker supplies">Worker supplies</option>
              <option value="Vehicles">Vehicles</option>
              <option value="Other expenses">Other expenses</option>
            </select>
            <input
              type="text"
              placeholder="New category label..."
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              className="flex-1 min-w-[200px] rounded border border-slate-300 px-2.5 py-1.5"
            />
            <button type="submit" className="rounded bg-brand-600 px-4 py-1.5 font-semibold text-white">
              Add Category
            </button>
          </form>
        </div>
      </div>
    </AppShell>
  );
}

function BankRowEditor({
  bank,
  companyName,
  onSave,
  onChange,
}: {
  bank: BankSetting;
  companyName: string;
  onSave: (b: BankSetting, openingStr: string) => void;
  onChange: (b: BankSetting) => void;
}) {
  const [openStr, setOpenStr] = useState(() => filsToDecimalString(bank.opening_balance_fils));
  return (
    <tr>
      <td className="py-2 px-2 font-medium">{companyName}</td>
      <td className="py-2 px-2">
        <input
          type="text"
          value={bank.bank_name}
          onChange={(e) => onChange({ ...bank, bank_name: e.target.value })}
          className="w-32 rounded border border-slate-300 px-2 py-1"
        />
      </td>
      <td className="py-2 px-2">
        <input
          type="text"
          value={bank.account_holder}
          onChange={(e) => onChange({ ...bank, account_holder: e.target.value })}
          className="w-40 rounded border border-slate-300 px-2 py-1"
        />
      </td>
      <td className="py-2 px-2">
        <input
          type="text"
          value={bank.account_identifier}
          onChange={(e) => onChange({ ...bank, account_identifier: e.target.value })}
          className="w-48 rounded border border-slate-300 px-2 py-1 font-mono text-[11px]"
        />
      </td>
      <td className="py-2 px-2">
        <input
          type="text"
          value={openStr}
          onChange={(e) => setOpenStr(e.target.value)}
          className="w-24 rounded border border-slate-300 px-2 py-1 num"
        />
      </td>
      <td className="py-2 px-2">
        <input
          type="checkbox"
          checked={bank.is_default === 1}
          onChange={(e) => onChange({ ...bank, is_default: e.target.checked ? 1 : 0 })}
        />
      </td>
      <td className="py-2 px-2">
        <input
          type="checkbox"
          checked={bank.is_active === 1}
          onChange={(e) => onChange({ ...bank, is_active: e.target.checked ? 1 : 0 })}
          aria-label={`Activate ${bank.bank_name} for ${companyName}`}
        />
      </td>
      <td className="py-2 px-2 text-right">
        <button
          type="button"
          onClick={() => onSave(bank, openStr)}
          className="rounded border border-slate-300 px-2.5 py-1 font-medium hover:bg-slate-50"
        >
          Save
        </button>
      </td>
    </tr>
  );
}
