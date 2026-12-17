import { getDb } from "./connection";
import { hashPassword } from "@/lib/auth";

export const DEFAULT_EXPENSE_CATEGORIES = [
  { id: "cat_rent", group_name: "Premises and utilities", name: "Rent", requires_description: 0, sort_order: 1 },
  { id: "cat_kahramaa", group_name: "Premises and utilities", name: "Kahramaa (Electricity & Water)", requires_description: 0, sort_order: 2 },
  { id: "cat_gov_fees", group_name: "Government payments", name: "Government Fees", requires_description: 0, sort_order: 3 },
  { id: "cat_gov_other", group_name: "Government payments", name: "Other Government Payments", requires_description: 0, sort_order: 4 },
  { id: "cat_safety_shoes", group_name: "Worker supplies", name: "Safety Shoes", requires_description: 0, sort_order: 5 },
  { id: "cat_labour_other", group_name: "Worker supplies", name: "Other Labour Supplies", requires_description: 0, sort_order: 6 },
  { id: "cat_petrol", group_name: "Vehicles", name: "Petrol", requires_description: 0, sort_order: 7 },
  { id: "cat_repairs", group_name: "Vehicles", name: "Breakdown Repairs", requires_description: 0, sort_order: 8 },
  { id: "cat_servicing", group_name: "Vehicles", name: "Routine Servicing", requires_description: 0, sort_order: 9 },
  { id: "cat_vehicle_other", group_name: "Vehicles", name: "Other Vehicle Costs", requires_description: 0, sort_order: 10 },
  { id: "cat_misc", group_name: "Other expenses", name: "Miscellaneous Expenses (Idealo / Other)", requires_description: 1, sort_order: 11 },
];

export const DEFAULT_COMPANIES = [
  {
    id: "najila",
    code: "NAJILA",
    name: "NAJILA",
    activity: "Food product supply",
    billing_mode: "product",
    currency: "QAR",
    azim_rate_method: "headcount",
    print_bank_on_invoice: 1,
    invoice_prefix: "NAJ",
  },
  {
    id: "hafil",
    code: "HAFIL",
    name: "HAFIL",
    activity: "Product sales",
    billing_mode: "product",
    currency: "QAR",
    azim_rate_method: "headcount",
    print_bank_on_invoice: 1,
    invoice_prefix: "HAF",
  },
  {
    id: "azim",
    code: "AZIM",
    name: "AZIM",
    activity: "Cleaning staff supply",
    billing_mode: "service",
    currency: "QAR",
    azim_rate_method: "headcount",
    print_bank_on_invoice: 1,
    invoice_prefix: "AZM",
  },
  {
    id: "company4",
    code: "COMP4",
    name: "Company 4",
    activity: "Pending confirmation",
    billing_mode: "hybrid",
    currency: "QAR",
    azim_rate_method: "headcount",
    print_bank_on_invoice: 1,
    invoice_prefix: "C4",
  },
];

export function ensureBaseConfig(options?: { createDefaultOwner?: boolean }): void {
  const db = getDb();
  const now = new Date().toISOString();

  const existingCompanies = db.prepare("SELECT COUNT(*) as cnt FROM companies").get() as { cnt: number };
  if (existingCompanies.cnt === 0) {
    const insertCompany = db.prepare(
      `INSERT INTO companies (
        id, code, name, activity, billing_mode, currency, azim_rate_method,
        print_bank_on_invoice, stock_cost_policy, invoice_correction_policy,
        invoice_prefix, next_invoice_seq, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'linked_purchase_expense', 'owner_approval_edit', ?, 1, ?, ?)`
    );

    for (const c of DEFAULT_COMPANIES) {
      insertCompany.run(
        c.id,
        c.code,
        c.name,
        c.activity,
        c.billing_mode,
        c.currency,
        c.azim_rate_method,
        c.print_bank_on_invoice,
        c.invoice_prefix,
        now,
        now
      );

      // Bank assignments and account identifiers are client-provided.
      // Do not create sample IBANs or assume which bank belongs to this company.
    }
  }

  // Older builds generated fictitious IBAN-like values. Disable only those exact
  // known sample patterns; preserve ledger history and require owner verification.
  db.prepare(
    `UPDATE bank_accounts
     SET bank_name = 'Pending confirmation', account_holder = 'Pending confirmation',
         account_identifier = '', last4 = '----', is_default = 0, is_active = 0
     WHERE (account_identifier LIKE 'QA58QISB000000000100%' OR account_identifier LIKE 'QA29CBQA000000000200%')`
  ).run();

  const existingCats = db.prepare("SELECT COUNT(*) as cnt FROM expense_categories").get() as { cnt: number };
  if (existingCats.cnt === 0) {
    const insertCat = db.prepare(
      `INSERT INTO expense_categories (id, group_name, name, requires_description, is_active, sort_order)
       VALUES (?, ?, ?, ?, 1, ?)`
    );
    for (const cat of DEFAULT_EXPENSE_CATEGORIES) {
      insertCat.run(cat.id, cat.group_name, cat.name, cat.requires_description, cat.sort_order);
    }
  }

  const existingAutomations = db.prepare("SELECT COUNT(*) as cnt FROM automations_config").get() as { cnt: number };
  if (existingAutomations.cnt === 0) {
    const insertAuto = db.prepare(
      `INSERT INTO automations_config (id, name, description, is_enabled, schedule_config, last_status, last_message)
       VALUES (?, ?, ?, 1, ?, 'IDLE', 'Ready to run')`
    );
    insertAuto.run(
      "azim_monthly_billing",
      "AZIM Monthly Hotel Invoice Drafts",
      "Creates one invoice draft per active hotel contract and service month using approved attendance/headcount and contract rates.",
      JSON.stringify({ billingDay: 1 })
    );
    insertAuto.run(
      "collections_reminders",
      "Collections & Supplier Reminders",
      "Lists unpaid invoices and supplier bills at 3 days before due, on due date, and 7 days overdue. Stops automatically when settled.",
      JSON.stringify({ beforeDays: 3, overdueDays: 7 })
    );
    insertAuto.run(
      "recurring_costs_payroll",
      "Recurring Costs & Payroll Drafts",
      "Generates monthly rent drafts, variable utility reminders (Kahramaa), and separate Own/External AZIM salary drafts for approval.",
      JSON.stringify({ runDay: 1 })
    );
    insertAuto.run(
      "owner_daily_summary",
      "Owner's Daily Summary",
      "Refreshes one financial summary card per company at the configured time inside the owner dashboard.",
      JSON.stringify({ summaryTime: "18:00" })
    );
  }

  if (options?.createDefaultOwner !== false) {
    const existingUsers = db.prepare("SELECT COUNT(*) as cnt FROM users").get() as { cnt: number };
    if (existingUsers.cnt === 0) {
      const initialPassword = process.env.INITIAL_OWNER_PASSWORD;
      if (
        !initialPassword ||
        initialPassword.length < 14 ||
        initialPassword.toLowerCase().includes("replace-with")
      ) {
        throw new Error(
          "First-run setup required: set INITIAL_OWNER_PASSWORD to a unique password of at least 14 characters, then restart the application."
        );
      }
      db.prepare(
        `INSERT INTO users (
          id, username, full_name, email, password_hash, role, is_active, token_version,
          can_create_invoices, can_view_issued_invoices, can_view_sales_profit,
          can_record_purchases_expenses, can_manage_payroll, can_post_payments, can_view_balances,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'OWNER', 1, 1, 0, 1, 1, 1, 1, 1, 1, ?, ?)`
      ).run(
        "user_owner",
        "owner",
        "Managing Owner",
        "owner@company.local",
        hashPassword(initialPassword),
        now,
        now
      );
    }
  }
}
