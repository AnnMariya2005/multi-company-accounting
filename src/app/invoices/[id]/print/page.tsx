"use client";

import React, { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { useApp } from "@/components/AppContext";
import { AccessDenied } from "@/components/AccessDenied";
import { StatusBadge } from "@/components/StatusBadge";
import { formatFils, formatMilli } from "@/lib/money";

interface PrintableData {
  invoice: {
    id: string;
    company_id: string;
    company_name: string;
    company_activity: string;
    company_currency: string;
    customer_name: string;
    customer_contact: string;
    customer_phone: string;
    customer_address: string;
    invoice_number: string;
    invoice_type: string;
    issue_date: string;
    due_date: string | null;
    service_month: string | null;
    rate_method: string | null;
    status: string;
    total_fils: number;
    paid_fils?: number;
    notes: string;
  };
  lines: Array<{
    id: string;
    description: string;
    quantity_milli: number;
    unit_label: string;
    unit_price_fils: number;
    line_total_fils: number;
  }>;
  bankDetails: Array<{
    id: string;
    bank_name: string;
    account_holder: string;
    last4: string;
  }>;
}

export default function InvoicePrintPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { user, loading: authLoading } = useApp();
  const [data, setData] = useState<PrintableData | null>(null);
  const [error, setError] = useState("");
  const [forbidden, setForbidden] = useState(false);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
    }
  }, [authLoading, user, router]);

  useEffect(() => {
    if (!params?.id || !user) return;
    fetch(`/api/invoices/${params.id}`, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json();
        if (res.status === 403) {
          setForbidden(true);
          setError(body.error || "Access denied");
          return;
        }
        if (!res.ok) {
          setError(body.error || "Invoice not found");
          return;
        }
        setData(body);
      })
      .catch(() => setError("Network error loading invoice"));
  }, [params?.id, user]);

  if (forbidden) {
    return (
      <div className="min-h-screen bg-slate-50 p-6">
        <AccessDenied message={error} />
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-slate-50 p-8 text-center text-sm text-red-700">{error}</div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-slate-50 p-8 text-center text-sm text-slate-500">
        Loading printable invoice...
      </div>
    );
  }

  const { invoice, lines, bankDetails } = data;
  const currency = invoice.company_currency || "QAR";

  return (
    <div className="min-h-screen bg-slate-100 p-4 sm:p-8">
      <div className="no-print mx-auto mb-4 flex max-w-3xl items-center justify-between">
        <button
          type="button"
          onClick={() => router.back()}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back
        </button>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 rounded-md bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700"
        >
          <Printer className="h-3.5 w-3.5" />
          Print / Save PDF
        </button>
      </div>

      <div className="print-only-full mx-auto max-w-3xl rounded-lg border border-slate-200 bg-white p-8 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-6">
          <div>
            <div className="text-xl font-bold text-slate-900">{invoice.company_name}</div>
            <div className="text-xs text-slate-500">{invoice.company_activity}</div>
          </div>
          <div className="text-right">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">INVOICE</div>
            <div className="text-lg font-bold text-slate-900">{invoice.invoice_number}</div>
            <div className="mt-1">
              <StatusBadge status={invoice.status} />
            </div>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <div className="font-semibold uppercase tracking-wider text-slate-400 mb-1">Bill To</div>
            <div className="text-sm font-semibold text-slate-900">{invoice.customer_name}</div>
            {invoice.customer_contact && <div className="text-slate-600">{invoice.customer_contact}</div>}
            {invoice.customer_address && <div className="text-slate-600">{invoice.customer_address}</div>}
          </div>
          <div className="sm:text-right space-y-1">
            <div>
              <span className="text-slate-500">Issue Date: </span>
              <span className="font-medium num">{invoice.issue_date}</span>
            </div>
            {invoice.due_date && (
              <div>
                <span className="text-slate-500">Due Date: </span>
                <span className="font-medium num">{invoice.due_date}</span>
              </div>
            )}
            {invoice.service_month && (
              <div>
                <span className="text-slate-500">Service Month: </span>
                <span className="font-medium num">{invoice.service_month}</span>
              </div>
            )}
          </div>
        </div>

        <table className="mt-6 w-full text-left text-xs border-collapse">
          <thead>
            <tr className="border-y border-slate-300 bg-slate-50">
              <th className="py-2.5 px-3 font-semibold text-slate-700">Description</th>
              <th className="py-2.5 px-3 font-semibold text-slate-700 text-right">Qty</th>
              <th className="py-2.5 px-3 font-semibold text-slate-700">Unit</th>
              <th className="py-2.5 px-3 font-semibold text-slate-700 text-right">Unit Price</th>
              <th className="py-2.5 px-3 font-semibold text-slate-700 text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {lines.map((l) => (
              <tr key={l.id}>
                <td className="py-2.5 px-3 text-slate-800">{l.description}</td>
                <td className="py-2.5 px-3 text-right num">{formatMilli(l.quantity_milli)}</td>
                <td className="py-2.5 px-3 text-slate-600">{l.unit_label}</td>
                <td className="py-2.5 px-3 text-right num">{formatFils(l.unit_price_fils, currency)}</td>
                <td className="py-2.5 px-3 text-right font-medium num">{formatFils(l.line_total_fils, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="mt-4 flex justify-end">
          <div className="w-64 space-y-1.5 text-xs">
            <div className="flex justify-between border-t border-slate-300 pt-2 text-sm font-bold text-slate-900">
              <span>Total</span>
              <span className="num">{formatFils(invoice.total_fils, currency)}</span>
            </div>
            {typeof invoice.paid_fils === "number" && user?.role !== "INVOICE_STAFF" && (
              <>
                <div className="flex justify-between text-slate-600">
                  <span>Paid</span>
                  <span className="num">{formatFils(invoice.paid_fils, currency)}</span>
                </div>
                <div className="flex justify-between font-semibold text-slate-900">
                  <span>Balance Due</span>
                  <span className="num">{formatFils(invoice.total_fils - invoice.paid_fils, currency)}</span>
                </div>
              </>
            )}
          </div>
        </div>

        {invoice.notes && (
          <div className="mt-6 rounded border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
            <span className="font-semibold">Notes: </span>
            {invoice.notes}
          </div>
        )}

        {bankDetails.length > 0 && (
          <div className="mt-6 border-t border-slate-200 pt-4 text-xs text-slate-600">
            <div className="font-semibold text-slate-800 mb-1">Bank Payment Details ({invoice.company_name})</div>
            <div className="space-y-1">
              {bankDetails.map((b) => (
                <div key={b.id}>
                  {b.bank_name} •••• {b.last4} — Account Holder: {b.account_holder}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
