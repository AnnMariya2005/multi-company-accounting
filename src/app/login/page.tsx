"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { useApp } from "@/components/AppContext";

export default function LoginPage() {
  const router = useRouter();
  const { refreshSession } = useApp();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        user?: { role: string };
      };
      if (!res.ok) {
        setError(data.error || "Sign in failed");
        return;
      }
      await refreshSession();
      if (data.user?.role === "INVOICE_STAFF") {
        router.push("/invoicing");
      } else {
        router.push("/dashboard");
      }
    } catch {
      setError("Network error while signing in");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-100 p-4">
      <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-3 mb-5 pb-4 border-b border-slate-200">
          <div className="flex h-10 w-10 items-center justify-center rounded-md bg-brand-600 text-white">
            <Lock className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-slate-900">Group Accounting Sign-In</h1>
            <p className="text-xs text-slate-500">NAJILA · HAFIL · AZIM · Company 4</p>
          </div>
        </div>

        {error && (
          <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Username</label>
            <input
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. owner"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-md bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
          >
            {submitting ? "Signing in..." : "Sign in"}
          </button>
        </form>

        {process.env.NODE_ENV !== "production" && (
          <div className="mt-6 rounded-md border border-slate-200 bg-slate-50 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-2">
            Quick Demo Accounts (after seed)
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setUsername("owner");
                setPassword("Owner@2026");
              }}
              className="rounded border border-slate-200 bg-white px-2 py-1.5 text-left hover:bg-slate-100"
            >
              <div className="font-medium text-slate-800">Owner</div>
              <div className="text-[11px] text-slate-500">owner / Owner@2026</div>
            </button>
            <button
              type="button"
              onClick={() => {
                setUsername("azim_staff");
                setPassword("Staff@2026");
              }}
              className="rounded border border-slate-200 bg-white px-2 py-1.5 text-left hover:bg-slate-100"
            >
              <div className="font-medium text-slate-800">AZIM Staff</div>
              <div className="text-[11px] text-slate-500">azim_staff / Staff@2026</div>
            </button>
            <button
              type="button"
              onClick={() => {
                setUsername("najila_staff");
                setPassword("Staff@2026");
              }}
              className="rounded border border-slate-200 bg-white px-2 py-1.5 text-left hover:bg-slate-100"
            >
              <div className="font-medium text-slate-800">NAJILA Staff</div>
              <div className="text-[11px] text-slate-500">najila_staff / Staff@2026</div>
            </button>
            <button
              type="button"
              onClick={() => {
                setUsername("accounts");
                setPassword("Accounts@2026");
              }}
              className="rounded border border-slate-200 bg-white px-2 py-1.5 text-left hover:bg-slate-100"
            >
              <div className="font-medium text-slate-800">Accounts User</div>
              <div className="text-[11px] text-slate-500">accounts / Accounts@2026</div>
            </button>
          </div>
          </div>
        )}
      </div>
    </div>
  );
}
