import type { DatabaseSync } from "node:sqlite";

export function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS companies (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      activity TEXT NOT NULL,
      billing_mode TEXT NOT NULL CHECK (billing_mode IN ('product', 'service', 'hybrid')),
      currency TEXT NOT NULL DEFAULT 'QAR',
      azim_rate_method TEXT NOT NULL DEFAULT 'headcount' CHECK (azim_rate_method IN ('headcount', 'shifts', 'hours')),
      print_bank_on_invoice INTEGER NOT NULL DEFAULT 1,
      stock_cost_policy TEXT NOT NULL DEFAULT 'linked_purchase_expense',
      invoice_correction_policy TEXT NOT NULL DEFAULT 'owner_approval_edit',
      invoice_prefix TEXT NOT NULL,
      next_invoice_seq INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bank_accounts (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      bank_name TEXT NOT NULL,
      account_holder TEXT NOT NULL,
      account_identifier TEXT NOT NULL,
      last4 TEXT NOT NULL,
      opening_balance_fils INTEGER NOT NULL DEFAULT 0,
      is_default INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('OWNER', 'INVOICE_STAFF', 'ACCOUNTS_USER')),
      is_active INTEGER NOT NULL DEFAULT 1,
      token_version INTEGER NOT NULL DEFAULT 1,
      can_create_invoices INTEGER NOT NULL DEFAULT 0,
      can_view_issued_invoices INTEGER NOT NULL DEFAULT 0,
      can_view_sales_profit INTEGER NOT NULL DEFAULT 0,
      can_record_purchases_expenses INTEGER NOT NULL DEFAULT 0,
      can_manage_payroll INTEGER NOT NULL DEFAULT 0,
      can_post_payments INTEGER NOT NULL DEFAULT 0,
      can_view_balances INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_company_assignments (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, company_id)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_version INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      contact_person TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      is_hotel INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS company_customers (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      opening_balance_fils INTEGER NOT NULL DEFAULT 0,
      default_rate_method TEXT,
      default_rate_fils INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE (company_id, customer_id)
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      contact_person TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS company_suppliers (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      supplier_id TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
      opening_balance_fils INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE (company_id, supplier_id)
    );

    CREATE TABLE IF NOT EXISTS expense_categories (
      id TEXT PRIMARY KEY,
      group_name TEXT NOT NULL,
      name TEXT NOT NULL,
      requires_description INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      customer_id TEXT NOT NULL REFERENCES customers(id),
      invoice_number TEXT NOT NULL,
      invoice_type TEXT NOT NULL CHECK (invoice_type IN ('product', 'hotel_service')),
      issue_date TEXT NOT NULL,
      due_date TEXT,
      service_month TEXT,
      rate_method TEXT,
      status TEXT NOT NULL CHECK (status IN ('Draft', 'Unpaid', 'Partially Paid', 'Paid', 'Void')),
      total_fils INTEGER NOT NULL CHECK (total_fils >= 0),
      paid_fils INTEGER NOT NULL DEFAULT 0 CHECK (paid_fils >= 0),
      notes TEXT NOT NULL DEFAULT '',
      idempotency_key TEXT,
      automation_key TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      issued_by TEXT,
      issued_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (company_id, invoice_number)
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_idempotency
      ON invoices(company_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_automation
      ON invoices(company_id, automation_key) WHERE automation_key IS NOT NULL;

    CREATE TABLE IF NOT EXISTS invoice_lines (
      id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      description TEXT NOT NULL,
      quantity_milli INTEGER NOT NULL CHECK (quantity_milli > 0),
      unit_label TEXT NOT NULL DEFAULT 'unit',
      unit_price_fils INTEGER NOT NULL CHECK (unit_price_fils >= 0),
      line_total_fils INTEGER NOT NULL CHECK (line_total_fils >= 0),
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS customer_receipts (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      customer_id TEXT NOT NULL REFERENCES customers(id),
      invoice_id TEXT NOT NULL REFERENCES invoices(id),
      bank_account_id TEXT NOT NULL REFERENCES bank_accounts(id),
      payment_date TEXT NOT NULL,
      amount_fils INTEGER NOT NULL CHECK (amount_fils > 0),
      bank_reference TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      idempotency_key TEXT,
      statement_line_hash TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_idempotency
      ON customer_receipts(company_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_statement_hash
      ON customer_receipts(company_id, statement_line_hash) WHERE statement_line_hash IS NOT NULL;

    CREATE TABLE IF NOT EXISTS purchase_bills (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      supplier_id TEXT NOT NULL REFERENCES suppliers(id),
      supplier_invoice_no TEXT NOT NULL,
      bill_date TEXT NOT NULL,
      due_date TEXT,
      total_fils INTEGER NOT NULL CHECK (total_fils > 0),
      paid_fils INTEGER NOT NULL DEFAULT 0 CHECK (paid_fils >= 0),
      status TEXT NOT NULL CHECK (status IN ('Unpaid', 'Partially Paid', 'Paid')),
      linked_expense_category_id TEXT REFERENCES expense_categories(id),
      notes TEXT NOT NULL DEFAULT '',
      idempotency_key TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      UNIQUE (company_id, supplier_id, supplier_invoice_no)
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_purchase_bills_idempotency
      ON purchase_bills(company_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

    CREATE TABLE IF NOT EXISTS purchase_bill_lines (
      id TEXT PRIMARY KEY,
      purchase_bill_id TEXT NOT NULL REFERENCES purchase_bills(id) ON DELETE CASCADE,
      description TEXT NOT NULL,
      quantity_milli INTEGER NOT NULL CHECK (quantity_milli > 0),
      unit_cost_fils INTEGER NOT NULL CHECK (unit_cost_fils >= 0),
      line_total_fils INTEGER NOT NULL CHECK (line_total_fils >= 0),
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS supplier_payments (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      supplier_id TEXT NOT NULL REFERENCES suppliers(id),
      purchase_bill_id TEXT NOT NULL REFERENCES purchase_bills(id),
      payment_date TEXT NOT NULL,
      amount_fils INTEGER NOT NULL CHECK (amount_fils > 0),
      payment_source TEXT NOT NULL CHECK (payment_source IN ('Bank', 'Petty Cash', 'Other')),
      bank_account_id TEXT REFERENCES bank_accounts(id),
      reference TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      idempotency_key TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_supplier_payments_idempotency
      ON supplier_payments(company_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

    CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      expense_date TEXT NOT NULL,
      expense_month TEXT NOT NULL,
      category_id TEXT NOT NULL REFERENCES expense_categories(id),
      amount_fils INTEGER NOT NULL CHECK (amount_fils > 0),
      supplier_or_payee TEXT NOT NULL,
      receipt_reference TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      payment_source TEXT NOT NULL CHECK (payment_source IN ('Petty Cash', 'Bank', 'Other')),
      bank_account_id TEXT REFERENCES bank_accounts(id),
      vehicle_number TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Posted' CHECK (status IN ('Draft', 'Posted')),
      automation_key TEXT,
      idempotency_key TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_expenses_idempotency
      ON expenses(company_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_expenses_automation
      ON expenses(company_id, automation_key) WHERE automation_key IS NOT NULL;

    CREATE TABLE IF NOT EXISTS salary_sheets (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      salary_month TEXT NOT NULL,
      staff_type TEXT NOT NULL CHECK (staff_type IN ('OWN', 'EXTERNAL')),
      worker_name TEXT NOT NULL,
      worker_code TEXT NOT NULL DEFAULT '',
      agency_name TEXT NOT NULL DEFAULT '',
      hotel_site TEXT NOT NULL DEFAULT '',
      agreed_pay_fils INTEGER NOT NULL CHECK (agreed_pay_fils >= 0),
      adjustments_fils INTEGER NOT NULL DEFAULT 0,
      net_due_fils INTEGER NOT NULL CHECK (net_due_fils >= 0),
      paid_fils INTEGER NOT NULL DEFAULT 0 CHECK (paid_fils >= 0),
      status TEXT NOT NULL CHECK (status IN ('Draft', 'Approved', 'Partially Paid', 'Paid')),
      notes TEXT NOT NULL DEFAULT '',
      automation_key TEXT,
      idempotency_key TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_salary_idempotency
      ON salary_sheets(company_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_salary_automation
      ON salary_sheets(company_id, automation_key) WHERE automation_key IS NOT NULL;

    CREATE TABLE IF NOT EXISTS salary_payments (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      salary_sheet_id TEXT NOT NULL REFERENCES salary_sheets(id) ON DELETE CASCADE,
      payment_date TEXT NOT NULL,
      amount_fils INTEGER NOT NULL CHECK (amount_fils > 0),
      payment_source TEXT NOT NULL CHECK (payment_source IN ('Bank', 'Petty Cash', 'Other')),
      bank_account_id TEXT REFERENCES bank_accounts(id),
      reference TEXT NOT NULL DEFAULT '',
      idempotency_key TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_salary_payments_idempotency
      ON salary_payments(company_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

    CREATE TABLE IF NOT EXISTS bank_ledger_entries (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      bank_account_id TEXT REFERENCES bank_accounts(id),
      payment_source TEXT NOT NULL CHECK (payment_source IN ('Bank', 'Petty Cash', 'Other')),
      entry_date TEXT NOT NULL,
      direction TEXT NOT NULL CHECK (direction IN ('INFLOW', 'OUTFLOW')),
      amount_fils INTEGER NOT NULL CHECK (amount_fils > 0),
      reference TEXT NOT NULL DEFAULT '',
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      company_id TEXT,
      invoice_number TEXT,
      timestamp TEXT NOT NULL,
      action TEXT NOT NULL,
      affected_record TEXT NOT NULL,
      result TEXT NOT NULL CHECK (result IN ('SUCCESS', 'DENIED', 'ERROR')),
      approver_name TEXT,
      details TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS automations_config (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      is_enabled INTEGER NOT NULL DEFAULT 1,
      schedule_config TEXT NOT NULL DEFAULT '{}',
      last_run_at TEXT,
      last_status TEXT NOT NULL DEFAULT 'IDLE',
      last_message TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS automation_runs (
      id TEXT PRIMARY KEY,
      automation_id TEXT NOT NULL REFERENCES automations_config(id) ON DELETE CASCADE,
      started_at TEXT NOT NULL,
      finished_at TEXT NOT NULL,
      status TEXT NOT NULL,
      summary TEXT NOT NULL,
      items_created INTEGER NOT NULL DEFAULT 0,
      items_flagged INTEGER NOT NULL DEFAULT 0,
      error_message TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS hotel_contracts (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      rate_method TEXT NOT NULL CHECK (rate_method IN ('headcount', 'shifts', 'hours')),
      rate_fils INTEGER NOT NULL CHECK (rate_fils > 0),
      billing_day INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      UNIQUE (company_id, customer_id)
    );

    CREATE TABLE IF NOT EXISTS hotel_attendance (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      service_month TEXT NOT NULL,
      approved_units_milli INTEGER NOT NULL CHECK (approved_units_milli > 0),
      is_approved INTEGER NOT NULL DEFAULT 0,
      confirmed_by TEXT NOT NULL DEFAULT '',
      UNIQUE (company_id, customer_id, service_month)
    );

    CREATE TABLE IF NOT EXISTS internal_reminders (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      item_type TEXT NOT NULL CHECK (item_type IN ('INVOICE', 'PURCHASE_BILL')),
      item_id TEXT NOT NULL,
      item_number TEXT NOT NULL,
      party_name TEXT NOT NULL,
      due_date TEXT,
      milestone TEXT NOT NULL,
      remaining_fils INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RESOLVED')),
      created_at TEXT NOT NULL,
      resolved_at TEXT,
      UNIQUE (item_type, item_id, milestone)
    );

    CREATE TABLE IF NOT EXISTS recurring_agreements (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('RENT', 'VARIABLE_UTILITY')),
      category_id TEXT NOT NULL REFERENCES expense_categories(id),
      payee_name TEXT NOT NULL,
      amount_fils INTEGER NOT NULL DEFAULT 0,
      day_of_month INTEGER NOT NULL DEFAULT 1,
      payment_source TEXT NOT NULL DEFAULT 'Bank',
      bank_account_id TEXT REFERENCES bank_accounts(id),
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS daily_summaries (
      company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
      summary_date TEXT NOT NULL,
      sales_fils INTEGER NOT NULL DEFAULT 0,
      collections_fils INTEGER NOT NULL DEFAULT 0,
      purchases_fils INTEGER NOT NULL DEFAULT 0,
      expenses_fils INTEGER NOT NULL DEFAULT 0,
      customers_owe_fils INTEGER NOT NULL DEFAULT 0,
      suppliers_owe_fils INTEGER NOT NULL DEFAULT 0,
      last_refreshed_at TEXT NOT NULL,
      last_error TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS bank_statement_imports (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      bank_account_id TEXT NOT NULL REFERENCES bank_accounts(id),
      filename TEXT NOT NULL,
      imported_by TEXT NOT NULL,
      imported_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bank_statement_lines (
      id TEXT PRIMARY KEY,
      import_id TEXT NOT NULL REFERENCES bank_statement_imports(id) ON DELETE CASCADE,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      bank_account_id TEXT NOT NULL REFERENCES bank_accounts(id),
      line_hash TEXT NOT NULL,
      tx_date TEXT NOT NULL,
      amount_fils INTEGER NOT NULL,
      reference TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      match_status TEXT NOT NULL CHECK (match_status IN ('MATCHED_EXISTING', 'SUGGESTED', 'NEEDS_REVIEW', 'LINKED')),
      matched_receipt_id TEXT REFERENCES customer_receipts(id),
      notes TEXT NOT NULL DEFAULT '',
      UNIQUE (company_id, bank_account_id, line_hash)
    );

    CREATE TABLE IF NOT EXISTS captured_receipts (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      image_data_url TEXT NOT NULL,
      extracted_supplier TEXT NOT NULL DEFAULT '',
      extracted_date TEXT NOT NULL DEFAULT '',
      extracted_amount_fils INTEGER NOT NULL DEFAULT 0,
      extracted_reference TEXT NOT NULL DEFAULT '',
      duplicate_warning INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (status IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED')),
      purchase_bill_id TEXT REFERENCES purchase_bills(id),
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
}
