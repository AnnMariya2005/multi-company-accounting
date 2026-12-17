"use client";

import React from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
      <div className="max-w-md w-full rounded-lg border border-red-200 bg-white p-6 text-center shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">Something went wrong</h2>
        <p className="mt-1 text-xs text-slate-600">{error.message || "Unexpected application error"}</p>
        <button
          type="button"
          onClick={reset}
          className="mt-4 rounded-md bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700"
        >
          Try Again
        </button>
      </div>
    </div>
  );
}
