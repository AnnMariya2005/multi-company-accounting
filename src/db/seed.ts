import crypto from "node:crypto";
import { getDb, resetDbConnectionForTests } from "./connection";
import { ensureBaseConfig } from "./bootstrap";
import { hashPassword } from "@/lib/auth";
import {
  createExpense,
  createInvoice,
  createPurchaseBill,
  createSalarySheet,
  recordCustomerReceipt,
  recordSalaryPayment,
  recordSupplierPayment,
} from "@/lib/accounting";
import {
  runAzimMonthlyBilling,
  runCollectionsAndSupplierReminders,
  runOwnerDailySummary,
  runRecurringCostsAndPayrollDrafts,
} from "@/lib/automations";
import type { AuthUser } from "@/lib/types";

export function seedDemoDatabase(): void {
  resetDbConnectionForTests();
  const db = getDb();

  // Clear operational tables cleanly while preserving schema
  const tables = [
    "captured_receipts",
    "bank_statement_lines",
    "bank_statement_imports",
    "daily_summaries",
    "recurring_agreements",
    "internal_reminders",
    "hotel_attendance",
    "hotel_contracts",
    "automation_runs",
    "automations_config",
    "audit_logs",
    "bank_ledger_entries",
    "salary_payments",
    "salary_sheets",
    "expenses",
    "supplier_payments",
    "purchase_bill_lines",
    "purchase_bills",
    "customer_receipts",
    "invoice_lines",
    "invoices",
    "company_suppliers",
    "suppliers",
    "company_customers",
    "customers",
    "expense_categories",
    "sessions",
    "user_company_assignments",
    "users",
    "bank_accounts",
    "companies",
  ];
  for (const t of tables) {
    db.exec(`DELETE FROM ${t};`);
  }

  ensureBaseConfig({ createDefaultOwner: false });

  // Clearly labelled DEMO-ONLY bank records keep automated tests and the sample
  // walkthrough reproducible. These are not real banks or usable account details.
  const demoBank = db.prepare(
    `INSERT INTO bank_accounts (
      id, company_id, bank_name, account_holder, account_identifier, last4,
      opening_balance_fils, is_default, is_active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 1, ?, ?)`
  );
  const now = new Date().toISOString();
  for (const companyId of ["najila", "hafil", "azim", "company4"]) {
    const code = companyId.toUpperCase();
    demoBank.run(`bank_${companyId}_qib`, companyId, "QIB (DEMO ONLY)", "DEMO ONLY - NOT A REAL ACCOUNT", `DEMO-${code}-QIB-0001`, "0001", 1, now, now);
    demoBank.run(`bank_${companyId}_cbq`, companyId, "Commercial Bank (DEMO ONLY)", "DEMO ONLY - NOT A REAL ACCOUNT", `DEMO-${code}-CBQ-0002`, "0002", 0, now, now);
  }

  const today = new Date().toISOString().slice(0, 10);
  const currentMonth = today.slice(0, 7);

  // Set opening bank balances for QIB accounts
  db.prepare("UPDATE bank_accounts SET opening_balance_fils = ? WHERE id = ?").run(5000000, "bank_najila_qib"); // 50,000 QAR
  db.prepare("UPDATE bank_accounts SET opening_balance_fils = ? WHERE id = ?").run(3500000, "bank_hafil_qib"); // 35,000 QAR
  db.prepare("UPDATE bank_accounts SET opening_balance_fils = ? WHERE id = ?").run(1000000, "bank_azim_qib"); // 10,000 QAR
  db.prepare("UPDATE bank_accounts SET opening_balance_fils = ? WHERE id = ?").run(2000000, "bank_company4_qib"); // 20,000 QAR

  // Create users
  const insertUser = db.prepare(
    `INSERT INTO users (
      id, username, full_name, email, password_hash, role, is_active, token_version,
      can_create_invoices, can_view_issued_invoices, can_view_sales_profit,
      can_record_purchases_expenses, can_manage_payroll, can_post_payments, can_view_balances,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  insertUser.run(
    "user_owner",
    "owner",
    "Managing Owner",
    "owner@group.qa",
    hashPassword("Owner@2026"),
    "OWNER",
    0,
    1,
    1,
    1,
    1,
    1,
    1,
    now,
    now
  );
  insertUser.run(
    "user_azim_staff",
    "azim_staff",
    "Salim (AZIM Billing)",
    "salim@azim.qa",
    hashPassword("Staff@2026"),
    "INVOICE_STAFF",
    1,
    1,
    0,
    0,
    0,
    0,
    0,
    now,
    now
  );
  insertUser.run(
    "user_najila_staff",
    "najila_staff",
    "Nadia (NAJILA Billing)",
    "nadia@najila.qa",
    hashPassword("Staff@2026"),
    "INVOICE_STAFF",
    1,
    1,
    0,
    0,
    0,
    0,
    0,
    now,
    now
  );
  insertUser.run(
    "user_accounts",
    "accounts",
    "Tariq (Senior Accountant)",
    "accounts@group.qa",
    hashPassword("Accounts@2026"),
    "ACCOUNTS_USER",
    0,
    1,
    1,
    1,
    0,
    1,
    1,
    now,
    now
  );

  db.prepare("INSERT INTO user_company_assignments (user_id, company_id) VALUES (?, ?)").run(
    "user_azim_staff",
    "azim"
  );
  db.prepare("INSERT INTO user_company_assignments (user_id, company_id) VALUES (?, ?)").run(
    "user_najila_staff",
    "najila"
  );
  for (const cid of ["najila", "hafil", "azim"]) {
    db.prepare("INSERT INTO user_company_assignments (user_id, company_id) VALUES (?, ?)").run(
      "user_accounts",
      cid
    );
  }

  // Customers & Company Links
  const insertCust = db.prepare(
    `INSERT INTO customers (id, name, contact_person, phone, email, address, is_hotel, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertCC = db.prepare(
    `INSERT INTO company_customers (id, company_id, customer_id, opening_balance_fils, default_rate_method, default_rate_fils, created_at)
     VALUES (?, ?, ?, 0, ?, ?, ?)`
  );

  insertCust.run("cust_alrayyan", "Al Rayyan Hospitality W.L.L.", "Faisal Al-Thani", "+974 4412 1001", "ap@alrayyan.qa", "Doha, Qatar", 0, now);
  insertCC.run(crypto.randomUUID(), "najila", "cust_alrayyan", null, 0, now);
  insertCC.run(crypto.randomUUID(), "hafil", "cust_alrayyan", null, 0, now);

  insertCust.run("cust_dohafresh", "Doha Fresh Hypermarket", "Imran Khan", "+974 4422 2002", "purchasing@dohafresh.qa", "Al Sadd, Doha", 0, now);
  insertCC.run(crypto.randomUUID(), "najila", "cust_dohafresh", null, 0, now);

  insertCust.run("cust_lusail", "Lusail Retail Trading", "Mariam Al-Sulaiti", "+974 4433 3003", "finance@lusailretail.qa", "Lusail City", 0, now);
  insertCC.run(crypto.randomUUID(), "hafil", "cust_lusail", null, 0, now);

  insertCust.run("cust_pearl_hotel", "Pearl Grand Hotel", "Rashid Al-Mansoor", "+974 4455 4004", "accounts@pearlgrand.qa", "The Pearl, Doha", 1, now);
  insertCC.run(crypto.randomUUID(), "azim", "cust_pearl_hotel", "headcount", 200000, now);

  insertCust.run("cust_westbay", "West Bay Suites", "Elena Petrova", "+974 4466 5005", "billing@westbaysuites.qa", "West Bay, Doha", 1, now);
  insertCC.run(crypto.randomUUID(), "azim", "cust_westbay", "headcount", 220000, now);

  // Suppliers & Company Links
  const insertSupp = db.prepare(
    `INSERT INTO suppliers (id, name, contact_person, phone, email, address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const insertCS = db.prepare(
    `INSERT INTO company_suppliers (id, company_id, supplier_id, opening_balance_fils, created_at)
     VALUES (?, ?, ?, 0, ?)`
  );

  insertSupp.run("supp_qfd", "Qatar Food Distributors", "Hassan Ali", "+974 4477 6001", "sales@qfd.qa", "Industrial Area St 12", now);
  insertCS.run(crypto.randomUUID(), "najila", "supp_qfd", now);
  insertCS.run(crypto.randomUUID(), "hafil", "supp_qfd", now);

  insertSupp.run("supp_safety", "Al Wataniya Safety & Uniforms", "Yousuf Ahmed", "+974 4488 7002", "orders@wataniyasafety.qa", "Salwa Road, Doha", now);
  insertCS.run(crypto.randomUUID(), "azim", "supp_safety", now);

  insertSupp.run("supp_woqod", "Woqod Fuel & Fleet Services", "Fleet Desk", "+974 4021 7777", "fleet@woqod.qa", "Doha, Qatar", now);
  insertCS.run(crypto.randomUUID(), "azim", "supp_woqod", now);

  // Hotel contracts & approved attendance for AZIM automation
  db.prepare(
    `INSERT INTO hotel_contracts (id, company_id, customer_id, rate_method, rate_fils, billing_day, is_active)
     VALUES (?, 'azim', 'cust_pearl_hotel', 'headcount', 200000, 1, 1)`
  ).run("hc_pearl");
  db.prepare(
    `INSERT INTO hotel_contracts (id, company_id, customer_id, rate_method, rate_fils, billing_day, is_active)
     VALUES (?, 'azim', 'cust_westbay', 'headcount', 220000, 1, 1)`
  ).run("hc_westbay");
  db.prepare(
    `INSERT INTO hotel_attendance (id, company_id, customer_id, service_month, approved_units_milli, is_approved, confirmed_by)
     VALUES (?, 'azim', 'cust_westbay', ?, 6000, 1, 'Operations Manager')`
  ).run("att_westbay_curr", currentMonth);

  // Recurring rent agreement for AZIM
  db.prepare(
    `INSERT INTO recurring_agreements (id, company_id, kind, category_id, payee_name, amount_fils, day_of_month, payment_source, bank_account_id, is_active)
     VALUES ('ag_azim_rent', 'azim', 'RENT', 'cat_rent', 'Barwa Staff Accommodation', 450000, 1, 'Bank', 'bank_azim_qib', 1)`
  ).run();
  db.prepare(
    `INSERT INTO recurring_agreements (id, company_id, kind, category_id, payee_name, amount_fils, day_of_month, payment_source, bank_account_id, is_active)
     VALUES ('ag_azim_kahramaa', 'azim', 'VARIABLE_UTILITY', 'cat_kahramaa', 'Kahramaa', 0, 5, 'Bank', 'bank_azim_qib', 1)`
  ).run();

  const ownerActor: AuthUser = {
    id: "user_owner",
    username: "owner",
    full_name: "Managing Owner",
    email: "owner@group.qa",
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

  const azimStaffActor: AuthUser = {
    ...ownerActor,
    id: "user_azim_staff",
    username: "azim_staff",
    full_name: "Salim (AZIM Billing)",
    role: "INVOICE_STAFF",
    assigned_company_ids: ["azim"],
  };

  const najilaStaffActor: AuthUser = {
    ...ownerActor,
    id: "user_najila_staff",
    username: "najila_staff",
    full_name: "Nadia (NAJILA Billing)",
    role: "INVOICE_STAFF",
    assigned_company_ids: ["najila"],
  };

  // Sample NAJILA transactions
  const najInv = createInvoice(najilaStaffActor, {
    companyId: "najila",
    customerId: "cust_alrayyan",
    invoiceType: "product",
    issueDate: today,
    dueDate: today,
    action: "issue",
    notes: "Dry goods & dairy supply",
    lines: [
      { description: "Basmati Rice 20kg Bags", quantityMilli: 20000, unitLabel: "bag", unitPriceFils: 8500 },
      { description: "Olive Oil 5L Tins", quantityMilli: 15000, unitLabel: "tin", unitPriceFils: 12000 },
    ],
  });
  recordCustomerReceipt(ownerActor, {
    companyId: "najila",
    invoiceId: String(najInv.invoice.id),
    bankAccountId: "bank_najila_qib",
    paymentDate: today,
    amountFils: 150000,
    bankReference: "QIB-NAJ-8801",
  });

  createPurchaseBill(ownerActor, {
    companyId: "najila",
    supplierId: "supp_qfd",
    supplierInvoiceNo: "QFD-2026-104",
    billDate: today,
    dueDate: today,
    paymentMode: "partial",
    immediatePaymentFils: 100000,
    paymentSource: "Bank",
    bankAccountId: "bank_najila_qib",
    paymentReference: "QIB-PAY-301",
    lines: [{ description: "Wholesale Rice & Oil Stock", quantityMilli: 1000, unitCostFils: 210000 }],
  });

  // Sample HAFIL transactions
  createInvoice(ownerActor, {
    companyId: "hafil",
    customerId: "cust_alrayyan",
    invoiceType: "product",
    issueDate: today,
    dueDate: today,
    action: "issue",
    notes: "Packaging & catering disposables",
    lines: [{ description: "Heavy Duty Catering Boxes", quantityMilli: 50000, unitLabel: "box", unitPriceFils: 1800 }],
  });

  // Sample AZIM transactions (5 cleaners x 2,000 QAR = 10,000 QAR, 4,000 paid)
  const azimInv = createInvoice(azimStaffActor, {
    companyId: "azim",
    customerId: "cust_pearl_hotel",
    invoiceType: "hotel_service",
    issueDate: today,
    dueDate: today,
    serviceMonth: currentMonth,
    rateMethod: "headcount",
    action: "issue",
    notes: "Monthly hotel housekeeping staff supply",
    lines: [
      {
        description: `Housekeeping Cleaners (${currentMonth})`,
        quantityMilli: 5000,
        unitLabel: "cleaners",
        unitPriceFils: 200000,
      },
    ],
  });
  recordCustomerReceipt(ownerActor, {
    companyId: "azim",
    invoiceId: String(azimInv.invoice.id),
    bankAccountId: "bank_azim_qib",
    paymentDate: today,
    amountFils: 400000,
    bankReference: "QIB-AZM-4412",
  });

  createPurchaseBill(ownerActor, {
    companyId: "azim",
    supplierId: "supp_safety",
    supplierInvoiceNo: "WSU-991",
    billDate: today,
    dueDate: today,
    linkedExpenseCategoryId: "cat_safety_shoes",
    paymentMode: "partial",
    immediatePaymentFils: 12000,
    paymentSource: "Bank",
    bankAccountId: "bank_azim_qib",
    paymentReference: "QIB-AZM-PAY1",
    lines: [{ description: "Steel-Toe Safety Shoes", quantityMilli: 4000, unitCostFils: 5000 }],
  });

  createExpense(ownerActor, {
    companyId: "azim",
    expenseDate: today,
    expenseMonth: currentMonth,
    categoryId: "cat_petrol",
    amountFils: 15000,
    supplierOrPayee: "Woqod Petrol Station",
    receiptReference: "WQ-7741",
    notes: "Staff transport van fuel",
    paymentSource: "Bank",
    bankAccountId: "bank_azim_qib",
    vehicleNumber: "QAT-45821",
  });

  const ownSal = createSalarySheet(ownerActor, {
    companyId: "azim",
    salaryMonth: currentMonth,
    staffType: "OWN",
    workerName: "Arjun Sharma & Team (Own)",
    workerCode: "AZM-EMP-01",
    hotelSite: "Pearl Grand Hotel",
    agreedPayFils: 400000,
    adjustmentsFils: 0,
    status: "Approved",
  });
  recordSalaryPayment(ownerActor, {
    companyId: "azim",
    salarySheetId: String(ownSal.salary.id),
    paymentDate: today,
    amountFils: 400000,
    paymentSource: "Bank",
    bankAccountId: "bank_azim_qib",
    reference: "SAL-OWN-001",
  });

  const extSal = createSalarySheet(ownerActor, {
    companyId: "azim",
    salaryMonth: currentMonth,
    staffType: "EXTERNAL",
    workerName: "Al Noor Manpower Crew",
    workerCode: "EXT-09",
    agencyName: "Al Noor Manpower W.L.L.",
    hotelSite: "Pearl Grand Hotel",
    agreedPayFils: 200000,
    adjustmentsFils: 0,
    status: "Approved",
  });
  recordSalaryPayment(ownerActor, {
    companyId: "azim",
    salarySheetId: String(extSal.salary.id),
    paymentDate: today,
    amountFils: 200000,
    paymentSource: "Bank",
    bankAccountId: "bank_azim_qib",
    reference: "SAL-EXT-001",
  });

  // Run automations once for initial dashboards
  runAzimMonthlyBilling(ownerActor, { serviceMonth: currentMonth, runDate: today });
  runCollectionsAndSupplierReminders({ today });
  runRecurringCostsAndPayrollDrafts(ownerActor, { targetMonth: currentMonth });
  runOwnerDailySummary({ summaryDate: today });
}

if (require.main === module) {
  seedDemoDatabase();
  console.log("Seed completed successfully.");
}
