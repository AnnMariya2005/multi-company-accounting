"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { AuthUser, BankAccount, Company } from "@/lib/types";

interface AppContextValue {
  user: AuthUser | null;
  companies: Company[];
  bankAccounts: BankAccount[];
  activeCompanyId: string;
  activeCompany: Company | null;
  setActiveCompanyId: (id: string) => void;
  startDate: string;
  endDate: string;
  setDateRange: (start: string, end: string) => void;
  loading: boolean;
  refreshTick: number;
  refreshSession: () => Promise<void>;
  triggerDataRefresh: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function getDefaultDates() {
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01`;
  return { monthStart, today };
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const defaults = getDefaultDates();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [activeCompanyId, setActiveCompanyIdState] = useState<string>("");
  const [startDate, setStartDate] = useState<string>(defaults.monthStart);
  const [endDate, setEndDate] = useState<string>(defaults.today);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshTick, setRefreshTick] = useState<number>(0);

  const refreshSession = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (!res.ok) {
        setUser(null);
        setCompanies([]);
        setBankAccounts([]);
        return;
      }
      const data = (await res.json()) as {
        user: AuthUser;
        companies: Company[];
        bankAccounts: BankAccount[];
      };
      setUser(data.user);
      setCompanies(data.companies);
      setBankAccounts(data.bankAccounts || []);

      setActiveCompanyIdState((prev) => {
        if (prev && data.companies.some((c) => c.id === prev)) {
          return prev;
        }
        const saved = typeof window !== "undefined" ? localStorage.getItem("acct_active_company") : null;
        if (saved && data.companies.some((c) => c.id === saved)) {
          return saved;
        }
        return data.companies[0]?.id || "";
      });
    } catch {
      // ignore transient network errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  // Cross-device real-time sync: refresh on focus and every 15s when logged in
  useEffect(() => {
    const onFocus = () => {
      if (user) {
        refreshSession();
        setRefreshTick((t) => t + 1);
      }
    };
    window.addEventListener("focus", onFocus);
    const timer = setInterval(() => {
      if (user) {
        setRefreshTick((t) => t + 1);
      }
    }, 15000);
    return () => {
      window.removeEventListener("focus", onFocus);
      clearInterval(timer);
    };
  }, [user, refreshSession]);

  const setActiveCompanyId = useCallback((id: string) => {
    setActiveCompanyIdState(id);
    if (typeof window !== "undefined") {
      localStorage.setItem("acct_active_company", id);
    }
  }, []);

  const setDateRange = useCallback((start: string, end: string) => {
    setStartDate(start);
    setEndDate(end);
  }, []);

  const triggerDataRefresh = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  const activeCompany = companies.find((c) => c.id === activeCompanyId) || companies[0] || null;

  return (
    <AppContext.Provider
      value={{
        user,
        companies,
        bankAccounts,
        activeCompanyId: activeCompany?.id || activeCompanyId,
        activeCompany,
        setActiveCompanyId,
        startDate,
        endDate,
        setDateRange,
        loading,
        refreshTick,
        refreshSession,
        triggerDataRefresh,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error("useApp must be used within AppProvider");
  }
  return ctx;
}
