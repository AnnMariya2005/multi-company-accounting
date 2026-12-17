import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db/connection";
import { assertCompanyAccess, canViewFinancialTotals, ForbiddenError } from "@/lib/auth";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function GET(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (!canViewFinancialTotals(user)) {
      throw new ForbiddenError("You do not have permission to view financial drill-downs");
    }
    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get("companyId") || user.assigned_company_ids[0];
    const metric = searchParams.get("metric") || "sales";
    const startDate = searchParams.get("startDate") || "2000-01-01";
    const endDate = searchParams.get("endDate") || "2099-12-31";
    assertCompanyAccess(user, companyId);

    const db = getDb();
    const startMonth = startDate.slice(0, 7);
    const endMonth = endDate.slice(0, 7);

    let rows: Array<Record<string, unknown>> = [];
    let title = "";

    switch (metric) {
      case "sales":
        title = "Sales Invoices";
        rows = db
          .prepare(
            `SELECT i.id, i.invoice_number AS reference, i.issue_date AS date, c.name AS party,
                    i.status, i.total_fils AS amount_fils, (i.total_fils - i.paid_fils) AS balance_fils
             FROM invoices i
             JOIN customers c ON c.id = i.customer_id
             WHERE i.company_id = ? AND i.status IN ('Unpaid','Partially Paid','Paid')
               AND i.issue_date >= ? AND i.issue_date <= ?
             ORDER BY i.issue_date DESC, i.created_at DESC`
          )
          .all(companyId, startDate, endDate) as Array<Record<string, unknown>>;
        break;
      case "purchases":
        title = "Purchase Bills";
        rows = db
          .prepare(
            `SELECT b.id, b.supplier_invoice_no AS reference, b.bill_date AS date, s.name AS party,
                    b.status, b.total_fils AS amount_fils, (b.total_fils - b.paid_fils) AS balance_fils
             FROM purchase_bills b
             JOIN suppliers s ON s.id = b.supplier_id
             WHERE b.company_id = ? AND b.bill_date >= ? AND b.bill_date <= ?
             ORDER BY b.bill_date DESC, b.created_at DESC`
          )
          .all(companyId, startDate, endDate) as Array<Record<string, unknown>>;
        break;
      case "other_expenses":
        title = "Other Expenses & Salaries";
        rows = db
          .prepare(
            `SELECT e.id, e.receipt_reference AS reference, e.expense_date AS date,
                    (ec.name || ' - ' || e.supplier_or_payee) AS party,
                    e.payment_source AS status, e.amount_fils, 0 AS balance_fils
             FROM expenses e
             JOIN expense_categories ec ON ec.id = e.category_id
             WHERE e.company_id = ? AND e.status = 'Posted'
               AND e.expense_date >= ? AND e.expense_date <= ?
             UNION ALL
             SELECT s.id, s.salary_month AS reference, (s.salary_month || '-01') AS date,
                    (s.staff_type || ' Salary: ' || s.worker_name) AS party,
                    s.status, s.net_due_fils AS amount_fils, (s.net_due_fils - s.paid_fils) AS balance_fils
             FROM salary_sheets s
             WHERE s.company_id = ? AND s.status IN ('Approved','Partially Paid','Paid')
               AND s.salary_month >= ? AND s.salary_month <= ?
             ORDER BY date DESC`
          )
          .all(companyId, startDate, endDate, companyId, startMonth, endMonth) as Array<Record<string, unknown>>;
        break;
      case "profit":
        title = "Profit Breakdown (Sales vs Costs)";
        rows = db
          .prepare(
            `SELECT i.id, i.invoice_number AS reference, i.issue_date AS date,
                    ('Sale: ' || c.name) AS party, 'INFLOW' AS status, i.total_fils AS amount_fils, 0 AS balance_fils
             FROM invoices i JOIN customers c ON c.id = i.customer_id
             WHERE i.company_id = ? AND i.status IN ('Unpaid','Partially Paid','Paid') AND i.issue_date >= ? AND i.issue_date <= ?
             UNION ALL
             SELECT b.id, b.supplier_invoice_no AS reference, b.bill_date AS date,
                    ('Purchase: ' || s.name) AS party, 'COST' AS status, -b.total_fils AS amount_fils, 0 AS balance_fils
             FROM purchase_bills b JOIN suppliers s ON s.id = b.supplier_id
             WHERE b.company_id = ? AND b.bill_date >= ? AND b.bill_date <= ?
             UNION ALL
             SELECT e.id, e.receipt_reference AS reference, e.expense_date AS date,
                    ('Expense: ' || ec.name) AS party, 'COST' AS status, -e.amount_fils AS amount_fils, 0 AS balance_fils
             FROM expenses e JOIN expense_categories ec ON ec.id = e.category_id
             WHERE e.company_id = ? AND e.status = 'Posted' AND e.expense_date >= ? AND e.expense_date <= ?
             UNION ALL
             SELECT s.id, s.salary_month AS reference, (s.salary_month || '-01') AS date,
                    ('Salary (' || s.staff_type || '): ' || s.worker_name) AS party, 'COST' AS status, -s.net_due_fils AS amount_fils, 0 AS balance_fils
             FROM salary_sheets s
             WHERE s.company_id = ? AND s.status IN ('Approved','Partially Paid','Paid') AND s.salary_month >= ? AND s.salary_month <= ?
             ORDER BY date DESC`
          )
          .all(
            companyId, startDate, endDate,
            companyId, startDate, endDate,
            companyId, startDate, endDate,
            companyId, startMonth, endMonth
          ) as Array<Record<string, unknown>>;
        break;
      case "receipts":
        title = "Customer Payments Received";
        rows = db
          .prepare(
            `SELECT r.id, r.bank_reference AS reference, r.payment_date AS date,
                    (c.name || ' (' || i.invoice_number || ')') AS party,
                    (ba.bank_name || ' •••• ' || ba.last4) AS status,
                    r.amount_fils, (i.total_fils - i.paid_fils) AS balance_fils
             FROM customer_receipts r
             JOIN customers c ON c.id = r.customer_id
             JOIN invoices i ON i.id = r.invoice_id
             JOIN bank_accounts ba ON ba.id = r.bank_account_id
             WHERE r.company_id = ? AND r.payment_date >= ? AND r.payment_date <= ?
             ORDER BY r.payment_date DESC, r.created_at DESC`
          )
          .all(companyId, startDate, endDate) as Array<Record<string, unknown>>;
        break;
      case "supplier_payments":
        title = "Supplier Payments Made";
        rows = db
          .prepare(
            `SELECT sp.id, sp.reference, sp.payment_date AS date,
                    (s.name || ' (' || b.supplier_invoice_no || ')') AS party,
                    sp.payment_source AS status, sp.amount_fils, (b.total_fils - b.paid_fils) AS balance_fils
             FROM supplier_payments sp
             JOIN suppliers s ON s.id = sp.supplier_id
             JOIN purchase_bills b ON b.id = sp.purchase_bill_id
             WHERE sp.company_id = ? AND sp.payment_date >= ? AND sp.payment_date <= ?
             ORDER BY sp.payment_date DESC, sp.created_at DESC`
          )
          .all(companyId, startDate, endDate) as Array<Record<string, unknown>>;
        break;
      case "receivables":
        title = "Customers Owe Us (As of End Date)";
        rows = db
          .prepare(
            `SELECT i.id, i.invoice_number AS reference, i.issue_date AS date, c.name AS party,
                    i.status, i.total_fils AS amount_fils, (i.total_fils - i.paid_fils) AS balance_fils
             FROM invoices i
             JOIN customers c ON c.id = i.customer_id
             WHERE i.company_id = ? AND i.status IN ('Unpaid','Partially Paid') AND i.issue_date <= ?
             ORDER BY i.issue_date ASC`
          )
          .all(companyId, endDate) as Array<Record<string, unknown>>;
        break;
      case "payables":
        title = "We Owe Suppliers (As of End Date)";
        rows = db
          .prepare(
            `SELECT b.id, b.supplier_invoice_no AS reference, b.bill_date AS date, s.name AS party,
                    b.status, b.total_fils AS amount_fils, (b.total_fils - b.paid_fils) AS balance_fils
             FROM purchase_bills b
             JOIN suppliers s ON s.id = b.supplier_id
             WHERE b.company_id = ? AND b.status IN ('Unpaid','Partially Paid') AND b.bill_date <= ?
             ORDER BY b.bill_date ASC`
          )
          .all(companyId, endDate) as Array<Record<string, unknown>>;
        break;
      case "bank_ledger":
        title = "Bank Ledger Movements";
        rows = db
          .prepare(
            `SELECT bl.id, bl.reference, bl.entry_date AS date, bl.description AS party,
                    (COALESCE(ba.bank_name || ' •••• ' || ba.last4, bl.payment_source) || ' (' || bl.direction || ')') AS status,
                    CASE WHEN bl.direction = 'INFLOW' THEN bl.amount_fils ELSE -bl.amount_fils END AS amount_fils,
                    0 AS balance_fils
             FROM bank_ledger_entries bl
             LEFT JOIN bank_accounts ba ON ba.id = bl.bank_account_id
             WHERE bl.company_id = ? AND bl.payment_source = 'Bank' AND bl.entry_date <= ?
             ORDER BY bl.entry_date DESC, bl.created_at DESC`
          )
          .all(companyId, endDate) as Array<Record<string, unknown>>;
        break;
      default:
        return NextResponse.json({ error: "Unknown drill-down metric" }, { status: 400 });
    }

    return NextResponse.json({ title, metric, companyId, startDate, endDate, rows });
  } catch (err) {
    return handleApiError(err);
  }
}
