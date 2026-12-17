"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppContext";
import { AccessDenied } from "@/components/AccessDenied";
import { StatusBadge } from "@/components/StatusBadge";
import { filsToDecimalString, formatFils } from "@/lib/money";

interface StatementLine {
  id: string;
  tx_date: string;
  amount_fils: number;
  reference: string;
  description: string;
  match_status: string;
  bank_name: string;
  last4: string;
  matched_ref: string | null;
}

interface CapturedReceipt {
  id: string;
  filename: string;
  image_data_url: string;
  extracted_supplier: string;
  extracted_date: string;
  extracted_amount_fils: number;
  extracted_reference: string;
  duplicate_warning: number;
  status: string;
}

export default function IntegrationsPage() {
  const router = useRouter();
  const { user, activeCompanyId, activeCompany, bankAccounts, triggerDataRefresh, loading: authLoading } =
    useApp();

  const [tab, setTab] = useState<"statement" | "receipt">("statement");

  // Statement matching state
  const [stmtBankId, setStmtBankId] = useState("");
  const [csvText, setCsvText] = useState("date,amount,reference,description\n2026-12-17,6000.00,QIB-AZM-9001,Hotel transfer");
  const [stmtLines, setStmtLines] = useState<StatementLine[]>([]);
  const [openInvoices, setOpenInvoices] = useState<Array<{ id: string; invoice_number: string; customer_name: string; total_fils: number; paid_fils: number }>>([]);
  const [stmtMessage, setStmtMessage] = useState("");

  // Receipt capture state
  const [captures, setCaptures] = useState<CapturedReceipt[]>([]);
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }>>([]);
  const [imageDataUrl, setImageDataUrl] = useState("");
  const [filename, setFilename] = useState("");
  const [capSupplier, setCapSupplier] = useState("");
  const [capDate, setCapDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [capAmount, setCapAmount] = useState("");
  const [capRef, setCapRef] = useState("");
  const [approveSupplierId, setApproveSupplierId] = useState("");

  useEffect(() => {
    if (!authLoading && !user) router.push("/login");
    if (!authLoading && user?.role === "INVOICE_STAFF") router.replace("/invoicing");
  }, [authLoading, user, router]);

  const companyBanks = bankAccounts.filter((b) => b.company_id === activeCompanyId);

  useEffect(() => {
    const def = companyBanks.find((b) => b.is_default === 1) || companyBanks[0];
    if (def) setStmtBankId(def.id);
  }, [activeCompanyId, bankAccounts]);

  const loadData = useCallback(async () => {
    if (!activeCompanyId || !user || user.role === "INVOICE_STAFF") return;
    const [sRes, invRes, cRes, supRes] = await Promise.all([
      fetch(`/api/integrations/bank-statements?companyId=${encodeURIComponent(activeCompanyId)}`),
      fetch(`/api/invoices?companyId=${encodeURIComponent(activeCompanyId)}`),
      fetch(`/api/integrations/receipt-capture?companyId=${encodeURIComponent(activeCompanyId)}`),
      fetch(`/api/suppliers?companyId=${encodeURIComponent(activeCompanyId)}`),
    ]);
    if (sRes.ok) setStmtLines((await sRes.json()).lines || []);
    if (invRes.ok) {
      const all = (await invRes.json()).invoices || [];
      setOpenInvoices(all.filter((i: { status: string }) => i.status === "Unpaid" || i.status === "Partially Paid"));
    }
    if (cRes.ok) setCaptures((await cRes.json()).captures || []);
    if (supRes.ok) {
      const sups = (await supRes.json()).suppliers || [];
      setSuppliers(sups);
      if (sups.length) setApproveSupplierId((p) => p || sups[0].id);
    }
  }, [activeCompanyId, user]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (!user) return null;
  if (user.role === "INVOICE_STAFF" || (user.role === "ACCOUNTS_USER" && !user.can_post_payments && !user.can_record_purchases_expenses)) {
    return (
      <AppShell>
        <AccessDenied />
      </AppShell>
    );
  }

  async function handleImportCsv(e: React.FormEvent) {
    e.preventDefault();
    setStmtMessage("");
    const res = await fetch("/api/integrations/bank-statements", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "import",
        companyId: activeCompanyId,
        bankAccountId: stmtBankId,
        csvText,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setStmtMessage(`Imported ${data.imported} line(s), skipped ${data.skipped} duplicate(s).`);
      await loadData();
    } else {
      setStmtMessage(data.error || "Import failed");
    }
  }

  async function handleLinkStatementLine(lineId: string, invoiceId: string) {
    if (!invoiceId) return;
    const res = await fetch("/api/integrations/bank-statements", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "link_receipt",
        companyId: activeCompanyId,
        statementLineId: lineId,
        invoiceId,
      }),
    });
    if (res.ok) {
      triggerDataRefresh();
      await loadData();
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFilename(file.name);
    const reader = new FileReader();
    reader.onload = () => setImageDataUrl(String(reader.result || ""));
    reader.readAsDataURL(file);
  }

  async function handleUploadCapture(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/integrations/receipt-capture", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "upload",
        companyId: activeCompanyId,
        filename: filename || "receipt-photo.png",
        imageDataUrl,
        extractedSupplier: capSupplier,
        extractedDate: capDate,
        extractedAmount: capAmount,
        extractedReference: capRef,
      }),
    });
    if (res.ok) {
      setCapSupplier("");
      setCapAmount("");
      setCapRef("");
      setImageDataUrl("");
      await loadData();
    }
  }

  async function handleApproveCapture(cap: CapturedReceipt) {
    const res = await fetch("/api/integrations/receipt-capture", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "approve",
        companyId: activeCompanyId,
        captureId: cap.id,
        supplierId: approveSupplierId,
      }),
    });
    if (res.ok) {
      triggerDataRefresh();
      await loadData();
    }
  }

  const currency = activeCompany?.currency || "QAR";

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              {activeCompany?.name} — Release 2 Integration Hooks
            </h1>
            <p className="text-xs text-slate-500">
              Optional bank statement matching & receipt capture interfaces (core accounting operates independently).
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setTab("statement")}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                tab === "statement" ? "bg-brand-600 text-white" : "border border-slate-300 bg-white text-slate-700"
              }`}
            >
              Bank Statement Matching
            </button>
            <button
              type="button"
              onClick={() => setTab("receipt")}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                tab === "receipt" ? "bg-brand-600 text-white" : "border border-slate-300 bg-white text-slate-700"
              }`}
            >
              Receipt Capture Staging
            </button>
          </div>
        </div>

        {tab === "statement" ? (
          <div className="space-y-4">
            <form onSubmit={handleImportCsv} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Confirm Company & Bank Account ({activeCompany?.name})
                  </label>
                  <select
                    value={stmtBankId}
                    onChange={(e) => setStmtBankId(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                  >
                    {companyBanks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.bank_name} •••• {b.last4}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Paste Exported CSV Lines (date,amount,reference,description)
                </label>
                <textarea
                  rows={4}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  className="w-full rounded-md border border-slate-300 p-2.5 font-mono text-xs"
                />
              </div>
              {stmtMessage && <div className="text-xs font-medium text-brand-700">{stmtMessage}</div>}
              <button type="submit" className="rounded-md bg-brand-600 px-4 py-2 text-xs font-semibold text-white">
                Import Statement (Idempotent)
              </button>
            </form>

            <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3">Date</th>
                    <th className="py-2 px-3">Bank</th>
                    <th className="py-2 px-3">Reference</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3 text-right">Amount</th>
                    <th className="py-2 px-3 text-right">Match / Link Invoice</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stmtLines.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2 px-3 num">{l.tx_date}</td>
                      <td className="py-2 px-3">
                        {l.bank_name} •••• {l.last4}
                      </td>
                      <td className="py-2 px-3">{l.reference}</td>
                      <td className="py-2 px-3">
                        <StatusBadge status={l.match_status} />
                      </td>
                      <td className="py-2 px-3 text-right font-semibold num">
                        {formatFils(l.amount_fils, currency)}
                      </td>
                      <td className="py-2 px-3 text-right">
                        {l.match_status === "MATCHED_EXISTING" || l.match_status === "LINKED" ? (
                          <span className="text-emerald-700 font-medium">Linked ({l.matched_ref || "OK"})</span>
                        ) : (
                          <select
                            defaultValue=""
                            onChange={(e) => handleLinkStatementLine(l.id, e.target.value)}
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                          >
                            <option value="">Link to Open Invoice...</option>
                            {openInvoices.map((inv) => (
                              <option key={inv.id} value={inv.id}>
                                {inv.invoice_number} — {inv.customer_name} (Bal{" "}
                                {filsToDecimalString(inv.total_fils - inv.paid_fils)})
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <form onSubmit={handleUploadCapture} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">Upload Supplier Bill / Receipt Image</h2>
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                <input type="file" accept="image/*" onChange={handleFileChange} className="text-xs" />
                <input
                  type="text"
                  required
                  placeholder="Extracted Supplier"
                  value={capSupplier}
                  onChange={(e) => setCapSupplier(e.target.value)}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <input
                  type="date"
                  required
                  value={capDate}
                  onChange={(e) => setCapDate(e.target.value)}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  required
                  placeholder={`Amount (${currency})`}
                  value={capAmount}
                  onChange={(e) => setCapAmount(e.target.value)}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs num"
                />
                <input
                  type="text"
                  required
                  placeholder="Receipt Ref #"
                  value={capRef}
                  onChange={(e) => setCapRef(e.target.value)}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <button type="submit" className="rounded-md bg-brand-600 px-4 py-1.5 text-xs font-semibold text-white">
                Stage Draft for Approval
              </button>
            </form>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {captures.map((cap) => (
                <div key={cap.id} className="rounded-lg border border-slate-200 bg-white p-4 grid grid-cols-2 gap-3">
                  <div className="border border-slate-200 rounded bg-slate-50 flex items-center justify-center p-2 min-h-[120px]">
                    {cap.image_data_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={cap.image_data_url} alt={cap.filename} className="max-h-36 object-contain" />
                    ) : (
                      <span className="text-[11px] text-slate-400">{cap.filename}</span>
                    )}
                  </div>
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <span className="font-semibold">{cap.extracted_supplier}</span>
                      <StatusBadge status={cap.status} />
                    </div>
                    <div className="num text-slate-600">Date: {cap.extracted_date}</div>
                    <div className="num font-bold">{formatFils(cap.extracted_amount_fils, currency)}</div>
                    <div className="text-slate-600">Ref: {cap.extracted_reference}</div>
                    {cap.duplicate_warning === 1 && (
                      <div className="text-[11px] text-amber-700 font-medium">
                        Warning: Duplicate reference detected
                      </div>
                    )}
                    {cap.status === "PENDING_REVIEW" && (
                      <div className="pt-2 space-y-1.5">
                        <select
                          value={approveSupplierId}
                          onChange={(e) => setApproveSupplierId(e.target.value)}
                          className="w-full rounded border border-slate-300 px-2 py-1 text-[11px]"
                        >
                          {suppliers.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => handleApproveCapture(cap)}
                          className="w-full rounded bg-emerald-700 px-2.5 py-1.5 text-[11px] font-semibold text-white"
                        >
                          Approve into Purchase Bill
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
