"use client";

import React from "react";
import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { useApp } from "./AppContext";

export function AccessDenied({ message }: { message?: string }) {
  const { user } = useApp();
  const fallbackHref = user?.role === "INVOICE_STAFF" ? "/invoicing" : "/dashboard";

  return (
    <div className="mx-auto max-w-lg rounded-lg border border-red-200 bg-white p-6 text-center shadow-sm mt-8">
      <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-red-50 text-red-600">
        <ShieldAlert className="h-5 w-5" />
      </div>
      <h2 className="text-base font-semibold text-slate-900">Access Restricted (403)</h2>
      <p className="mt-1 text-sm text-slate-600">
        {message || "You do not have permission to view this page or company book."}
      </p>
      <Link
        href={fallbackHref}
        className="mt-4 inline-flex items-center rounded-md bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700"
      >
        Return to Allowed Workspace
      </Link>
    </div>
  );
}
