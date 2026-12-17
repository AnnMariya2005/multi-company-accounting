"use client";

import React from "react";

const STYLES: Record<string, string> = {
  Paid: "bg-emerald-50 text-emerald-700 border-emerald-200",
  Approved: "bg-emerald-50 text-emerald-700 border-emerald-200",
  Issued: "bg-sky-50 text-sky-700 border-sky-200",
  Posted: "bg-emerald-50 text-emerald-700 border-emerald-200",
  "Partially Paid": "bg-amber-50 text-amber-800 border-amber-200",
  Unpaid: "bg-slate-100 text-slate-800 border-slate-300",
  Overdue: "bg-red-50 text-red-700 border-red-200",
  OVERDUE_7D: "bg-red-50 text-red-700 border-red-200",
  ON_DUE: "bg-amber-50 text-amber-800 border-amber-200",
  BEFORE_3D: "bg-sky-50 text-sky-700 border-sky-200",
  MISSING_DUE_DATE: "bg-orange-50 text-orange-800 border-orange-200",
  Draft: "bg-slate-50 text-slate-600 border-slate-200",
  Void: "bg-red-50 text-red-700 border-red-200",
  SUCCESS: "bg-emerald-50 text-emerald-700 border-emerald-200",
  WARNING: "bg-amber-50 text-amber-800 border-amber-200",
  FAILED: "bg-red-50 text-red-700 border-red-200",
  DENIED: "bg-red-50 text-red-700 border-red-200",
};

export function StatusBadge({ status }: { status: string }) {
  const cls = STYLES[status] || "bg-slate-100 text-slate-700 border-slate-200";
  return (
    <span className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-medium ${cls}`}>
      {status}
    </span>
  );
}
