"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Pause, Play, RefreshCw } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppContext";
import { AccessDenied } from "@/components/AccessDenied";
import { StatusBadge } from "@/components/StatusBadge";

interface AutoConfig {
  id: string;
  name: string;
  description: string;
  is_enabled: number;
  schedule_config: string;
  last_run_at: string | null;
  last_status: string;
  last_message: string;
}

interface AutoRun {
  id: string;
  automation_id: string;
  finished_at: string;
  status: string;
  summary: string;
  items_created: number;
  items_flagged: number;
  error_message: string;
}

export default function AutomationsPage() {
  const router = useRouter();
  const { user, triggerDataRefresh, loading: authLoading } = useApp();
  const [configs, setConfigs] = useState<AutoConfig[]>([]);
  const [runs, setRuns] = useState<AutoRun[]>([]);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    if (!authLoading && !user) router.push("/login");
  }, [authLoading, user, router]);

  const loadAutomations = useCallback(async () => {
    if (!user || user.role !== "OWNER") return;
    const res = await fetch("/api/automations", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setConfigs(data.configs || []);
      setRuns(data.runs || []);
    }
  }, [user]);

  useEffect(() => {
    loadAutomations();
  }, [loadAutomations]);

  if (!user) return null;
  if (user.role !== "OWNER") {
    return (
      <AppShell>
        <AccessDenied message="Only the Owner can manage or trigger Release 1 automations." />
      </AppShell>
    );
  }

  async function toggleEnabled(c: AutoConfig) {
    await fetch("/api/automations", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: c.id, isEnabled: c.is_enabled !== 1 }),
    });
    await loadAutomations();
  }

  async function runNow(id: string) {
    setRunningId(id);
    setFeedback("");
    try {
      const res = await fetch("/api/automations/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ automationId: id }),
      });
      const data = await res.json();
      if (res.ok && data.result) {
        setFeedback(`${data.result.automationId}: ${data.result.summary}`);
      } else {
        setFeedback(data.error || "Run failed");
      }
      triggerDataRefresh();
      await loadAutomations();
    } finally {
      setRunningId(null);
    }
  }

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h1 className="text-lg font-semibold text-slate-900">Modular Automations (Release 1)</h1>
          <p className="text-xs text-slate-500">
            Pause, resume, or run each scheduled automation independently. All runs are idempotent and require human approval before posting sales or payments.
          </p>
        </div>

        {feedback && (
          <div className="rounded-md border border-slate-200 bg-white px-4 py-2.5 text-xs font-medium text-slate-800">
            {feedback}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {configs.map((c) => (
            <div key={c.id} className="rounded-lg border border-slate-200 bg-white p-4 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">{c.name}</h2>
                  <StatusBadge status={c.last_status} />
                </div>
                <p className="mt-1 text-xs text-slate-600">{c.description}</p>
                <div className="mt-2 rounded bg-slate-50 border border-slate-200 px-2.5 py-1.5 text-[11px] text-slate-600">
                  <div>Status: {c.is_enabled === 1 ? "Active" : "Paused"}</div>
                  <div>Last run: {c.last_run_at ? c.last_run_at.slice(0, 19).replace("T", " ") : "Never"}</div>
                  <div className="truncate">Message: {c.last_message}</div>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => toggleEnabled(c)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {c.is_enabled === 1 ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  {c.is_enabled === 1 ? "Pause" : "Resume"}
                </button>
                <button
                  type="button"
                  disabled={runningId === c.id || c.is_enabled !== 1}
                  onClick={() => runNow(c.id)}
                  className="inline-flex items-center gap-1 rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${runningId === c.id ? "animate-spin" : ""}`} />
                  Run Now
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700">
            Execution Logs
          </div>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50">
              <tr>
                <th className="py-2 px-3">Timestamp</th>
                <th className="py-2 px-3">Automation</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3 text-right">Created</th>
                <th className="py-2 px-3 text-right">Flagged</th>
                <th className="py-2 px-3">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {runs.map((r) => (
                <tr key={r.id}>
                  <td className="py-2 px-3 num whitespace-nowrap">{r.finished_at.slice(0, 19).replace("T", " ")}</td>
                  <td className="py-2 px-3 font-medium">{r.automation_id}</td>
                  <td className="py-2 px-3">
                    <StatusBadge status={r.status} />
                  </td>
                  <td className="py-2 px-3 text-right num">{r.items_created}</td>
                  <td className="py-2 px-3 text-right num">{r.items_flagged}</td>
                  <td className="py-2 px-3 text-slate-700">{r.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
