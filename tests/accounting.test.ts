import { describe, it, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "acct-test-"));
const testDbPath = path.join(tempDir, "test-accounting.db");
process.env.ACCOUNTING_DB_PATH = testDbPath;

import { getDb, resetDbConnectionForTests } from "../src/db/connection";
import { ensureBaseConfig } from "../src/db/bootstrap";
import {
  canManagePayroll,
  canPostPayments,
  canRecordPurchasesExpenses,
  canViewBalances,
  canViewFinancialTotals,
  canViewInvoice,
  createSession,
  ForbiddenError,
  getUserFromToken,
  hashPassword,
  revokeAllUserSessions,
  assertCompanyAccess,
} from "../src/lib/auth";
import {
  ConflictError,
  createExpense,
  createInvoice,
  createPurchaseBill,
  createSalarySheet,
  getDashboardKpis,
  recordCustomerReceipt,
  recordSalaryPayment,
  recordSupplierPayment,
} from "../src/lib/accounting";
import { runAzimMonthlyBilling, runCollectionsAndSupplierReminders } from "../src/lib/automations";
import { formatFils, multiplyQtyMilliByUnitFils, parseMoneyToFils, parseQuantityToMilli } from "../src/lib/money";
import type { AuthUser } from "../src/lib/types";

function setupFreshTestEnv() {
  resetDbConnectionForTests();
  if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
  if (fs.existsSync(`${testDbPath}-wal`)) fs.unlinkSync(`${testDbPath}-wal`);
  if (fs.existsSync(`${testDbPath}-shm`)) fs.unlinkSync(`${testDbPath}-shm`);

  const db = getDb();
  ensureBaseConfig({ createDefaultOwner: false });
  const now = new Date().toISOString();
  const addTestBank = db.prepare(
    `INSERT INTO bank_accounts (
      id, company_id, bank_name, account_holder, account_identifier, last4,
      opening_balance_fils, is_default, is_active, created_at, updated_at
    ) VALUES (?, ?, 'TEST BANK (NOT REAL)', 'TEST ONLY', ?, ?, 0, 1, 1, ?, ?)`
  );
  for (const companyId of ["najila", "hafil", "azim", "company4"]) {
    addTestBank.run(`bank_${companyId}_qib`, companyId, `TEST-${companyId}-0001`, "0001", now, now);
  }

  // Create Owner, AZIM Staff, and another AZIM Staff
  const insUser = db.prepare(
    `INSERT INTO users (
      id, username, full_name, email, password_hash, role, is_active, token_version,
      can_create_invoices, can_view_issued_invoices, can_view_sales_profit,
      can_record_purchases_expenses, can_manage_payroll, can_post_payments, can_view_balances,
      created_at, updated_at
    ) VALUES (?, ?, ?, '', ?, ?, 1, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  insUser.run("u_owner", "owner", "Owner", hashPassword("pass123"), "OWNER", 1, 1, 1, 1, 1, 1, 1, now, now);
  insUser.run("u_azim_1", "azim1", "AZIM Staff 1", hashPassword("pass123"), "INVOICE_STAFF", 1, 1, 0, 0, 0, 0, 0, now, now);
  insUser.run("u_azim_2", "azim2", "AZIM Staff 2", hashPassword("pass123"), "INVOICE_STAFF", 1, 1, 0, 0, 0, 0, 0, now, now);

  db.prepare("INSERT INTO user_company_assignments (user_id, company_id) VALUES ('u_azim_1', 'azim')").run();
  db.prepare("INSERT INTO user_company_assignments (user_id, company_id) VALUES ('u_azim_2', 'azim')").run();

  // Shared customer across NAJILA and HAFIL + hotel in AZIM
  db.prepare("INSERT INTO customers (id, name, is_hotel, created_at) VALUES ('c_shared', 'Al Rayyan Group', 0, ?)").run(now);
  db.prepare("INSERT INTO company_customers (id, company_id, customer_id, opening_balance_fils, created_at) VALUES ('cc1', 'najila', 'c_shared', 0, ?)").run(now);
  db.prepare("INSERT INTO company_customers (id, company_id, customer_id, opening_balance_fils, created_at) VALUES ('cc2', 'hafil', 'c_shared', 0, ?)").run(now);

  db.prepare("INSERT INTO customers (id, name, is_hotel, created_at) VALUES ('c_hotel', 'Pearl Grand Hotel', 1, ?)").run(now);
  db.prepare("INSERT INTO company_customers (id, company_id, customer_id, opening_balance_fils, created_at) VALUES ('cc3', 'azim', 'c_hotel', 0, ?)").run(now);

  // Suppliers
  db.prepare("INSERT INTO suppliers (id, name, created_at) VALUES ('s_1', 'Safety Co', ?)").run(now);
  db.prepare("INSERT INTO company_suppliers (id, company_id, supplier_id, opening_balance_fils, created_at) VALUES ('cs1', 'azim', 's_1', 0, ?)").run(now);
  db.prepare("INSERT INTO company_suppliers (id, company_id, supplier_id, opening_balance_fils, created_at) VALUES ('cs2', 'najila', 's_1', 0, ?)").run(now);

  const ownerUser: AuthUser = {
    id: "u_owner",
    username: "owner",
    full_name: "Owner",
    email: "",
    role: "OWNER",
    is_active: true,
    token_version: 1,
    can_create_invoices: true,
    can_view_issued_invoices: true,
    can_view_sales_profit: true,
    can_record_purchases_expenses: true,
    can_manage_payroll: true,
    can_post_payments: true,
    can_view_balances: true,
    assigned_company_ids: ["najila", "hafil", "azim", "company4"],
  };

  const azimStaff1: AuthUser = {
    id: "u_azim_1",
    username: "azim1",
    full_name: "AZIM Staff 1",
    email: "",
    role: "INVOICE_STAFF",
    is_active: true,
    token_version: 1,
    can_create_invoices: true,
    can_view_issued_invoices: true,
    can_view_sales_profit: false,
    can_record_purchases_expenses: false,
    can_manage_payroll: false,
    can_post_payments: false,
    can_view_balances: false,
    assigned_company_ids: ["azim"],
  };

  const azimStaff2: AuthUser = { ...azimStaff1, id: "u_azim_2", username: "azim2", full_name: "AZIM Staff 2" };

  return { db, ownerUser, azimStaff1, azimStaff2 };
}

describe("Multi-Company Accounting Acceptance Suite", () => {
  let ctx: ReturnType<typeof setupFreshTestEnv>;

  beforeEach(() => {
    ctx = setupFreshTestEnv();
  });

  after(() => {
    resetDbConnectionForTests();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  it("Exact integer money math avoids floating point drift", () => {
    assert.equal(parseMoneyToFils("800.00"), 80000);
    assert.equal(parseMoneyToFils("0.10") + parseMoneyToFils("0.20"), 30);
    assert.equal(formatFils(365000, "QAR"), "3,650.00 QAR");
    assert.equal(multiplyQtyMilliByUnitFils(parseQuantityToMilli("5"), parseMoneyToFils("2000")), 1000000);
  });

  it("10.1 Company Separation: NAJILA (800) & HAFIL (500) to same customer, 300 receipt on NAJILA", () => {
    const najInv = createInvoice(ctx.ownerUser, {
      companyId: "najila",
      customerId: "c_shared",
      invoiceType: "product",
      issueDate: "2026-12-10",
      action: "issue",
      lines: [{ description: "Rice", quantityMilli: 1000, unitPriceFils: 80000 }],
    });
    const hafInv = createInvoice(ctx.ownerUser, {
      companyId: "hafil",
      customerId: "c_shared",
      invoiceType: "product",
      issueDate: "2026-12-10",
      action: "issue",
      lines: [{ description: "Boxes", quantityMilli: 1000, unitPriceFils: 50000 }],
    });

    recordCustomerReceipt(ctx.ownerUser, {
      companyId: "najila",
      invoiceId: String(najInv.invoice.id),
      bankAccountId: "bank_najila_qib",
      paymentDate: "2026-12-11",
      amountFils: 30000,
      bankReference: "NAJ-300",
    });

    const najKpis = getDashboardKpis("najila", "2026-12-01", "2026-12-31");
    const hafKpis = getDashboardKpis("hafil", "2026-12-01", "2026-12-31");

    assert.equal(najKpis.customers_owe_us_fils, 50000); // 500 QAR
    assert.equal(hafKpis.customers_owe_us_fils, 50000); // 500 QAR
    assert.equal(hafInv.invoice.paid_fils, 0);
  });

  it("10.2 Partial Customer Payments & Cross-Company Bank Account Blocking", () => {
    const inv = createInvoice(ctx.ownerUser, {
      companyId: "azim",
      customerId: "c_hotel",
      invoiceType: "hotel_service",
      issueDate: "2026-12-01",
      serviceMonth: "2026-12",
      rateMethod: "headcount",
      action: "issue",
      lines: [{ description: "5 Cleaners", quantityMilli: 5000, unitPriceFils: 200000 }],
    });
    assert.equal(inv.invoice.status, "Unpaid");
    assert.equal(inv.invoice.total_fils, 1000000);

    // Prevent posting receipt to another company's bank account
    assert.throws(() => {
      recordCustomerReceipt(ctx.ownerUser, {
        companyId: "azim",
        invoiceId: String(inv.invoice.id),
        bankAccountId: "bank_najila_qib",
        paymentDate: "2026-12-05",
        amountFils: 400000,
        bankReference: "BAD-BANK",
      });
    }, ForbiddenError);

    // Receive 4,000 QAR to AZIM QIB
    const r1 = recordCustomerReceipt(ctx.ownerUser, {
      companyId: "azim",
      invoiceId: String(inv.invoice.id),
      bankAccountId: "bank_azim_qib",
      paymentDate: "2026-12-05",
      amountFils: 400000,
      bankReference: "QIB-1",
    });
    assert.equal(r1.invoiceStatus, "Partially Paid");
    assert.equal(r1.remainingFils, 600000);

    const kpisMid = getDashboardKpis("azim", "2026-12-01", "2026-12-31");
    assert.equal(kpisMid.bank_ledger_balance_fils, 400000);
    assert.equal(getDashboardKpis("najila", "2026-12-01", "2026-12-31").bank_ledger_balance_fils, 0);

    // Receive remaining 6,000 QAR
    const r2 = recordCustomerReceipt(ctx.ownerUser, {
      companyId: "azim",
      invoiceId: String(inv.invoice.id),
      bankAccountId: "bank_azim_qib",
      paymentDate: "2026-12-10",
      amountFils: 600000,
      bankReference: "QIB-2",
    });
    assert.equal(r2.invoiceStatus, "Paid");
    assert.equal(r2.remainingFils, 0);
  });

  it("10.3 AZIM Profit & Dashboard Check (exact QAR figures)", () => {
    // Opening bank = 10,000 QAR
    ctx.db.prepare("UPDATE bank_accounts SET opening_balance_fils = 1000000 WHERE id = 'bank_azim_qib'").run();

    // Sales = 10,000 QAR
    const inv = createInvoice(ctx.ownerUser, {
      companyId: "azim",
      customerId: "c_hotel",
      invoiceType: "hotel_service",
      issueDate: "2026-12-01",
      serviceMonth: "2026-12",
      rateMethod: "headcount",
      action: "issue",
      lines: [{ description: "5 Cleaners", quantityMilli: 5000, unitPriceFils: 200000 }],
    });

    // Customer receipt = 4,000 QAR
    recordCustomerReceipt(ctx.ownerUser, {
      companyId: "azim",
      invoiceId: String(inv.invoice.id),
      bankAccountId: "bank_azim_qib",
      paymentDate: "2026-12-05",
      amountFils: 400000,
      bankReference: "QIB-4000",
    });

    // Purchase credit bill for safety shoes = 200 QAR, 120 paid / 80 due, linked to expense category
    createPurchaseBill(ctx.ownerUser, {
      companyId: "azim",
      supplierId: "s_1",
      supplierInvoiceNo: "SHOE-01",
      billDate: "2026-12-06",
      linkedExpenseCategoryId: "cat_safety_shoes",
      paymentMode: "partial",
      immediatePaymentFils: 12000,
      paymentSource: "Bank",
      bankAccountId: "bank_azim_qib",
      paymentReference: "PAY-120",
      lines: [{ description: "Safety Shoes", quantityMilli: 4000, unitCostFils: 5000 }],
    });

    // Own staff salary = 4,000 QAR, paid by bank
    const ownSal = createSalarySheet(ctx.ownerUser, {
      companyId: "azim",
      salaryMonth: "2026-12",
      staffType: "OWN",
      workerName: "Own Crew",
      hotelSite: "Pearl Grand Hotel",
      agreedPayFils: 400000,
      status: "Approved",
    });
    recordSalaryPayment(ctx.ownerUser, {
      companyId: "azim",
      salarySheetId: String(ownSal.salary.id),
      paymentDate: "2026-12-15",
      amountFils: 400000,
      paymentSource: "Bank",
      bankAccountId: "bank_azim_qib",
      reference: "SAL-OWN",
    });

    // External staff salary = 2,000 QAR, paid by bank
    const extSal = createSalarySheet(ctx.ownerUser, {
      companyId: "azim",
      salaryMonth: "2026-12",
      staffType: "EXTERNAL",
      workerName: "External Crew",
      agencyName: "Agency X",
      hotelSite: "Pearl Grand Hotel",
      agreedPayFils: 200000,
      status: "Approved",
    });
    recordSalaryPayment(ctx.ownerUser, {
      companyId: "azim",
      salarySheetId: String(extSal.salary.id),
      paymentDate: "2026-12-15",
      amountFils: 200000,
      paymentSource: "Bank",
      bankAccountId: "bank_azim_qib",
      reference: "SAL-EXT",
    });

    // Petrol = 150 QAR, paid by bank
    createExpense(ctx.ownerUser, {
      companyId: "azim",
      expenseDate: "2026-12-12",
      categoryId: "cat_petrol",
      amountFils: 15000,
      supplierOrPayee: "Woqod",
      receiptReference: "PET-150",
      paymentSource: "Bank",
      bankAccountId: "bank_azim_qib",
      vehicleNumber: "QAT-101",
    });

    const kpis = getDashboardKpis("azim", "2026-12-01", "2026-12-31");
    assert.equal(kpis.sales_fils, 1000000); // 10,000 QAR
    assert.equal(kpis.purchases_fils, 20000); // 200 QAR
    assert.equal(kpis.other_expenses_incl_salaries_fils, 615000); // 6,150 QAR
    assert.equal(kpis.profit_fils, 365000); // 3,650 QAR
    assert.equal(kpis.customers_owe_us_fils, 600000); // 6,000 QAR
    assert.equal(kpis.we_owe_suppliers_fils, 8000); // 80 QAR
    assert.equal(kpis.bank_ledger_balance_fils, 773000); // 7,730 QAR
  });

  it("10.4 Supplier Credit Bill & Duplicate Invoice Number Protection", () => {
    const billRes = createPurchaseBill(ctx.ownerUser, {
      companyId: "najila",
      supplierId: "s_1",
      supplierInvoiceNo: "INV-3000",
      billDate: "2026-12-05",
      dueDate: "2026-12-20",
      paymentMode: "credit",
      lines: [{ description: "Supplies", quantityMilli: 1000, unitCostFils: 300000 }],
    });

    // Duplicate supplier invoice number blocked
    assert.throws(() => {
      createPurchaseBill(ctx.ownerUser, {
        companyId: "najila",
        supplierId: "s_1",
        supplierInvoiceNo: "INV-3000",
        billDate: "2026-12-06",
        paymentMode: "credit",
        lines: [{ description: "Supplies", quantityMilli: 1000, unitCostFils: 100000 }],
      });
    }, ConflictError);

    recordSupplierPayment(ctx.ownerUser, {
      companyId: "najila",
      purchaseBillId: String(billRes.bill.id),
      paymentDate: "2026-12-07",
      amountFils: 120000,
      paymentSource: "Bank",
      bankAccountId: "bank_najila_qib",
      reference: "SP-1",
    });

    const k1 = getDashboardKpis("najila", "2026-12-01", "2026-12-31");
    assert.equal(k1.purchases_fils, 300000);
    assert.equal(k1.we_owe_suppliers_fils, 180000);

    recordSupplierPayment(ctx.ownerUser, {
      companyId: "najila",
      purchaseBillId: String(billRes.bill.id),
      paymentDate: "2026-12-10",
      amountFils: 180000,
      paymentSource: "Bank",
      bankAccountId: "bank_najila_qib",
      reference: "SP-2",
    });

    const k2 = getDashboardKpis("najila", "2026-12-01", "2026-12-31");
    assert.equal(k2.we_owe_suppliers_fils, 0);
    assert.equal(getDashboardKpis("hafil", "2026-12-01", "2026-12-31").purchases_fils, 0);
    assert.equal(getDashboardKpis("azim", "2026-12-01", "2026-12-31").purchases_fils, 0);
    assert.equal(getDashboardKpis("company4", "2026-12-01", "2026-12-31").purchases_fils, 0);
  });

  it("10.5 Idempotency: Retrying invoice, automation draft run, and receipt creates zero duplicates", () => {
    const key = crypto.randomUUID();
    const first = createInvoice(ctx.ownerUser, {
      companyId: "najila",
      customerId: "c_shared",
      invoiceType: "product",
      issueDate: "2026-12-10",
      action: "issue",
      idempotencyKey: key,
      lines: [{ description: "Item A", quantityMilli: 1000, unitPriceFils: 50000 }],
    });
    const second = createInvoice(ctx.ownerUser, {
      companyId: "najila",
      customerId: "c_shared",
      invoiceType: "product",
      issueDate: "2026-12-10",
      action: "issue",
      idempotencyKey: key,
      lines: [{ description: "Item A", quantityMilli: 1000, unitPriceFils: 50000 }],
    });
    assert.equal(first.duplicatePrevented, false);
    assert.equal(second.duplicatePrevented, true);
    assert.equal(first.invoice.id, second.invoice.id);

    // Receipt idempotency
    const rKey = crypto.randomUUID();
    const r1 = recordCustomerReceipt(ctx.ownerUser, {
      companyId: "najila",
      invoiceId: String(first.invoice.id),
      bankAccountId: "bank_najila_qib",
      paymentDate: "2026-12-11",
      amountFils: 20000,
      bankReference: "REF-IDEMP",
      idempotencyKey: rKey,
    });
    const r2 = recordCustomerReceipt(ctx.ownerUser, {
      companyId: "najila",
      invoiceId: String(first.invoice.id),
      bankAccountId: "bank_najila_qib",
      paymentDate: "2026-12-11",
      amountFils: 20000,
      bankReference: "REF-IDEMP",
      idempotencyKey: rKey,
    });
    assert.equal(r1.duplicatePrevented, false);
    assert.equal(r2.duplicatePrevented, true);
    assert.equal(getDashboardKpis("najila", "2026-12-01", "2026-12-31").customer_payments_received_fils, 20000);

    // Automation monthly billing idempotency
    ctx.db
      .prepare(
        `INSERT INTO hotel_contracts (id, company_id, customer_id, rate_method, rate_fils, billing_day, is_active)
         VALUES ('hc1', 'azim', 'c_hotel', 'headcount', 200000, 1, 1)`
      )
      .run();
    ctx.db
      .prepare(
        `INSERT INTO hotel_attendance (id, company_id, customer_id, service_month, approved_units_milli, is_approved, confirmed_by)
         VALUES ('ha1', 'azim', 'c_hotel', '2026-12', 5000, 1, 'Ops')`
      )
      .run();

    const run1 = runAzimMonthlyBilling(ctx.ownerUser, { serviceMonth: "2026-12", runDate: "2026-12-01" });
    const run2 = runAzimMonthlyBilling(ctx.ownerUser, { serviceMonth: "2026-12", runDate: "2026-12-01" });
    assert.equal(run1.itemsCreated, 1);
    assert.equal(run2.itemsCreated, 0);

    // Reminders auto-resolve when settled
    const remBefore = runCollectionsAndSupplierReminders({ today: "2026-12-15" });
    assert.ok(remBefore.itemsFlagged >= 1); // missing due date on first invoice
  });

  it("10.6 Cross-Device Persistence: Changes immediately visible on fresh DB connection", () => {
    const inv = createInvoice(ctx.ownerUser, {
      companyId: "hafil",
      customerId: "c_shared",
      invoiceType: "product",
      issueDate: "2026-12-15",
      action: "issue",
      lines: [{ description: "Product X", quantityMilli: 2000, unitPriceFils: 25000 }],
    });
    recordCustomerReceipt(ctx.ownerUser, {
      companyId: "hafil",
      invoiceId: String(inv.invoice.id),
      bankAccountId: "bank_hafil_qib",
      paymentDate: "2026-12-16",
      amountFils: 15000,
      bankReference: "CROSS-DEV-99",
    });

    // Simulate another device / fresh connection reading from persistent storage
    resetDbConnectionForTests();
    const freshKpis = getDashboardKpis("hafil", "2026-12-01", "2026-12-31");
    assert.equal(freshKpis.customer_payments_received_fils, 15000);
    assert.equal(freshKpis.customers_owe_us_fils, 35000);
    const savedRef = getDb()
      .prepare("SELECT bank_reference FROM customer_receipts WHERE company_id = 'hafil'")
      .get() as { bank_reference: string };
    assert.equal(savedRef.bank_reference, "CROSS-DEV-99");
  });

  it("10.7 Security Isolation & Immediate Session Revocation", () => {
    // AZIM staff 1 can issue AZIM invoice
    const ownInv = createInvoice(ctx.azimStaff1, {
      companyId: "azim",
      customerId: "c_hotel",
      invoiceType: "hotel_service",
      issueDate: "2026-12-10",
      serviceMonth: "2026-12",
      rateMethod: "headcount",
      action: "issue",
      lines: [{ description: "Cleaners", quantityMilli: 2000, unitPriceFils: 200000 }],
    });
    assert.equal(canViewInvoice(ctx.azimStaff1, String(ownInv.invoice.created_by), "azim"), true);

    // AZIM staff 2 issues another invoice; staff 1 MUST NOT see staff 2's invoice
    const otherInv = createInvoice(ctx.azimStaff2, {
      companyId: "azim",
      customerId: "c_hotel",
      invoiceType: "hotel_service",
      issueDate: "2026-12-10",
      serviceMonth: "2026-12",
      rateMethod: "headcount",
      action: "issue",
      lines: [{ description: "Cleaners", quantityMilli: 3000, unitPriceFils: 200000 }],
    });
    assert.equal(canViewInvoice(ctx.azimStaff1, String(otherInv.invoice.created_by), "azim"), false);

    // Blocked from financial totals, balances, payroll, purchases, payments, and other companies
    assert.equal(canViewFinancialTotals(ctx.azimStaff1), false);
    assert.equal(canViewBalances(ctx.azimStaff1), false);
    assert.equal(canManagePayroll(ctx.azimStaff1), false);
    assert.equal(canRecordPurchasesExpenses(ctx.azimStaff1), false);
    assert.equal(canPostPayments(ctx.azimStaff1), false);

    for (const otherCompany of ["najila", "hafil", "company4"]) {
      assert.throws(() => assertCompanyAccess(ctx.azimStaff1, otherCompany), ForbiddenError);
      assert.throws(
        () =>
          createInvoice(ctx.azimStaff1, {
            companyId: otherCompany,
            customerId: "c_shared",
            invoiceType: "product",
            issueDate: "2026-12-10",
            action: "issue",
            lines: [{ description: "Test", quantityMilli: 1000, unitPriceFils: 10000 }],
          }),
        ForbiddenError
      );
    }

    // Immediate session revocation check
    const { token } = createSession("u_azim_1");
    assert.ok(getUserFromToken(token) !== null);
    ctx.db.prepare("UPDATE users SET is_active = 0 WHERE id = 'u_azim_1'").run();
    revokeAllUserSessions("u_azim_1");
    assert.equal(getUserFromToken(token), null);
  });
});
