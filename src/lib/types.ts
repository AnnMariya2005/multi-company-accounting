export type UserRole = "OWNER" | "INVOICE_STAFF" | "ACCOUNTS_USER";
export type BillingMode = "product" | "service" | "hybrid";
export type RateMethod = "headcount" | "shifts" | "hours";
export type InvoiceStatus = "Draft" | "Unpaid" | "Partially Paid" | "Paid" | "Void";
export type PaymentSource = "Bank" | "Petty Cash" | "Other";
export type StaffType = "OWN" | "EXTERNAL";

export interface Company {
  id: string;
  code: string;
  name: string;
  activity: string;
  billing_mode: BillingMode;
  currency: string;
  azim_rate_method: RateMethod;
  print_bank_on_invoice: number;
  stock_cost_policy: string;
  invoice_correction_policy: string;
  invoice_prefix: string;
  next_invoice_seq: number;
  created_at: string;
  updated_at: string;
}

export interface BankAccount {
  id: string;
  company_id: string;
  bank_name: string;
  account_holder: string;
  account_identifier: string;
  last4: string;
  opening_balance_fils: number;
  is_default: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface UserPermissions {
  can_create_invoices: boolean;
  can_view_issued_invoices: boolean;
  can_view_sales_profit: boolean;
  can_record_purchases_expenses: boolean;
  can_manage_payroll: boolean;
  can_post_payments: boolean;
  can_view_balances: boolean;
}

export interface AuthUser extends UserPermissions {
  id: string;
  username: string;
  full_name: string;
  email: string;
  role: UserRole;
  is_active: boolean;
  token_version: number;
  assigned_company_ids: string[];
}

export interface DashboardKpis {
  company_id: string;
  company_name: string;
  currency: string;
  start_date: string;
  end_date: string;
  sales_fils: number;
  purchases_fils: number;
  other_expenses_incl_salaries_fils: number;
  profit_fils: number;
  customer_payments_received_fils: number;
  supplier_payments_made_fils: number;
  customers_owe_us_fils: number;
  we_owe_suppliers_fils: number;
  bank_ledger_balance_fils: number;
  own_staff_salary_fils: number;
  external_staff_salary_fils: number;
  direct_expenses_fils: number;
  linked_purchases_fils: number;
}
