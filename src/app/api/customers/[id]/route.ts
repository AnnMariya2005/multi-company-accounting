import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db/connection";
import { assertCompanyAccess, canViewBalances, ForbiddenError } from "@/lib/auth";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireApiUser();
    if (user.role === "INVOICE_STAFF" || !canViewBalances(user)) {
      throw new ForbiddenError("You do not have permission to view customer account ledgers");
    }

    const { id } = await context.params;
    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get("companyId") || user.assigned_company_ids[0];
    assertCompanyAccess(user, companyId);

    const db = getDb();
    const customer = db
      .prepare(
        `SELECT c.*, cc.opening_balance_fils, cc.default_rate_method, cc.default_rate_fils
         FROM company_customers cc
         JOIN customers c ON c.id = cc.customer_id
         WHERE cc.company_id = ? AND cc.customer_id = ?`
      )
      .get(companyId, id) as
      | (Record<string, unknown> & { opening_balance_fils: number })
      | undefined;

    if (!customer) {
      return NextResponse.json({ error: "Customer not found in this company" }, { status: 404 });
    }

    const invoices = db
      .prepare(
        `SELECT id, invoice_number, invoice_type, issue_date, due_date, service_month, status,
                total_fils, paid_fils, (total_fils - paid_fils) AS balance_fils
         FROM invoices
         WHERE company_id = ? AND customer_id = ? AND status != 'Void'
         ORDER BY issue_date DESC, created_at DESC`
      )
      .all(companyId, id) as Array<Record<string, unknown> & { status: string; total_fils: number }>;

    const receipts = db
      .prepare(
        `SELECT r.*, i.invoice_number, ba.bank_name, ba.last4
         FROM customer_receipts r
         JOIN invoices i ON i.id = r.invoice_id
         JOIN bank_accounts ba ON ba.id = r.bank_account_id
         WHERE r.company_id = ? AND r.customer_id = ?
         ORDER BY r.payment_date DESC, r.created_at DESC`
      )
      .all(companyId, id) as Array<Record<string, unknown> & { amount_fils: number }>;

    const totalBilledFils = invoices
      .filter((i) => i.status !== "Draft")
      .reduce((sum, i) => sum + i.total_fils, 0);
    const totalPaidFils = receipts.reduce((sum, r) => sum + r.amount_fils, 0);
    const balanceFils = customer.opening_balance_fils + totalBilledFils - totalPaidFils;

    return NextResponse.json({
      customer,
      invoices,
      receipts,
      summary: {
        opening_balance_fils: customer.opening_balance_fils,
        total_billed_fils: totalBilledFils,
        total_paid_fils: totalPaidFils,
        balance_fils: balanceFils,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
