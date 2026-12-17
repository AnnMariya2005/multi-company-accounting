"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  Bell,
  Building2,
  CreditCard,
  FilePlus2,
  FileText,
  Landmark,
  LayoutGrid,
  LogOut,
  Menu,
  Receipt,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Truck,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useApp } from "./AppContext";

interface NavItem {
  href: string;
  label: string;
  icon: React.ReactNode;
  visible: boolean;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, companies, activeCompany, setActiveCompanyId, loading, refreshSession, triggerDataRefresh } =
    useApp();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
        Loading accounting workspace...
      </div>
    );
  }

  if (!user) {
    return <>{children}</>;
  }

  const isOwner = user.role === "OWNER";
  const isStaff = user.role === "INVOICE_STAFF";

  const navItems: NavItem[] = isStaff
    ? [
        {
          href: "/invoicing",
          label: "Create & Issue Invoice",
          icon: <FilePlus2 className="h-4 w-4" />,
          visible: true,
        },
      ]
    : [
        {
          href: "/dashboard",
          label: "Dashboard",
          icon: <LayoutGrid className="h-4 w-4" />,
          visible: isOwner || user.can_view_sales_profit,
        },
        {
          href: "/invoicing",
          label: "New Invoice",
          icon: <FilePlus2 className="h-4 w-4" />,
          visible: isOwner ? user.can_create_invoices : user.can_create_invoices,
        },
        {
          href: "/invoices",
          label: "Sales & Invoices",
          icon: <FileText className="h-4 w-4" />,
          visible: isOwner || user.can_view_issued_invoices || user.can_post_payments,
        },
        {
          href: "/customers",
          label: "Customers",
          icon: <Users className="h-4 w-4" />,
          visible: isOwner || user.can_view_balances,
        },
        {
          href: "/purchases",
          label: "Purchases",
          icon: <ShoppingBag className="h-4 w-4" />,
          visible: isOwner || user.can_record_purchases_expenses || user.can_view_balances,
        },
        {
          href: "/suppliers",
          label: "Suppliers",
          icon: <Truck className="h-4 w-4" />,
          visible: isOwner || user.can_view_balances,
        },
        {
          href: "/expenses",
          label: "Expenses",
          icon: <Receipt className="h-4 w-4" />,
          visible: isOwner || user.can_record_purchases_expenses,
        },
        {
          href: "/payroll",
          label: "Payroll Sheets",
          icon: <Wallet className="h-4 w-4" />,
          visible: isOwner || user.can_manage_payroll,
        },
        {
          href: "/bank-report",
          label: "Bank Report",
          icon: <Landmark className="h-4 w-4" />,
          visible: isOwner || user.can_view_balances || user.can_post_payments || user.can_view_sales_profit,
        },
        {
          href: "/reminders",
          label: "Reminders",
          icon: <Bell className="h-4 w-4" />,
          visible: isOwner || user.can_view_balances || user.can_post_payments,
        },
        {
          href: "/integrations",
          label: "Statement & OCR (R2)",
          icon: <CreditCard className="h-4 w-4" />,
          visible: isOwner || user.can_post_payments || user.can_record_purchases_expenses,
        },
        {
          href: "/automations",
          label: "Automations",
          icon: <Activity className="h-4 w-4" />,
          visible: isOwner,
        },
        {
          href: "/users",
          label: "Users & Access",
          icon: <ShieldCheck className="h-4 w-4" />,
          visible: isOwner,
        },
        {
          href: "/settings",
          label: "Settings",
          icon: <Settings className="h-4 w-4" />,
          visible: isOwner,
        },
        {
          href: "/audit-log",
          label: "Audit Log",
          icon: <Building2 className="h-4 w-4" />,
          visible: isOwner,
        },
      ];

  const visibleNav = navItems.filter((n) => n.visible);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    await refreshSession();
    router.push("/login");
  }

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:flex lg:w-60 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 bg-white">
        <div className="flex h-14 items-center gap-2 border-b border-slate-200 px-4">
          <div className="flex h-7 w-7 items-center justify-center rounded bg-brand-600 text-xs font-bold text-white">
            MC
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-slate-900">Group Books</div>
            <div className="truncate text-[11px] text-slate-500">
              {user.role === "OWNER"
                ? "Owner"
                : user.role === "INVOICE_STAFF"
                ? "Invoice Staff"
                : "Accounts User"}
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-0.5">
          {visibleNav.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors ${
                  active
                    ? "bg-brand-600 text-white"
                    : "text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                {item.icon}
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-3">
          <div className="mb-2 truncate text-xs font-medium text-slate-800">{user.full_name}</div>
          <button
            onClick={handleLogout}
            className="flex w-full items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </aside>

      {/* Main Content Wrapper */}
      <div className="flex-1 flex flex-col lg:pl-60 min-w-0">
        {/* Top Header Bar (Always displays Active Company + Switcher) */}
        <header className="no-print sticky top-0 z-20 border-b border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-5">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen((v) => !v)}
                className="inline-flex lg:hidden items-center justify-center rounded-md border border-slate-200 p-2 text-slate-700 hover:bg-slate-100"
                aria-label="Toggle navigation"
              >
                {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
              </button>
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-500">
                  Active Book:
                </span>
                <span className="inline-flex items-center rounded bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white">
                  {activeCompany ? activeCompany.name : "No Company"}
                </span>
                {activeCompany && (
                  <span className="hidden sm:inline text-xs text-slate-500">
                    {activeCompany.activity} · {activeCompany.currency}
                  </span>
                )}
              </div>
            </div>

            {/* Company Switcher Buttons */}
            <div className="flex flex-wrap items-center gap-1.5">
              {companies.map((comp) => {
                const selected = comp.id === activeCompany?.id;
                return (
                  <button
                    key={comp.id}
                    type="button"
                    onClick={() => {
                      setActiveCompanyId(comp.id);
                      triggerDataRefresh();
                    }}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-semibold border transition-colors ${
                      selected
                        ? "border-brand-600 bg-brand-600 text-white"
                        : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {comp.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Mobile Drawer */}
          {mobileMenuOpen && (
            <div className="lg:hidden border-t border-slate-200 bg-white px-3 py-2 space-y-1">
              {visibleNav.map((item) => {
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex items-center gap-2.5 rounded-md px-3 py-2.5 text-sm font-medium ${
                      active ? "bg-brand-600 text-white" : "text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </Link>
                );
              })}
              <div className="pt-2 border-t border-slate-200 flex items-center justify-between px-2 py-1">
                <span className="text-xs text-slate-600">{user.full_name}</span>
                <button
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign out
                </button>
              </div>
            </div>
          )}
        </header>

        <main className="flex-1 p-3 sm:p-5 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
