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
      throw new ForbiddenError("You do not have permission to view supplier statements");
    }

    const { id } = await context.params;
    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get("companyId") || user.assigned_company_ids[0];
    assertCompanyAccess(user, companyId);

    const db = getDb();
    const supplier = db
      .prepare(
        `SELECT s.*, cs.opening_balance_fils
         FROM company_suppliers cs
         JOIN suppliers s ON s.id = cs.supplier_id
         WHERE cs.company_id = ? AND cs.supplier_id = ?`
      )
      .get(companyId, id) as
      | (Record<string, unknown> & { opening_balance_fils: number })
      | undefined;

    if (!supplier) {
      return NextResponse.json({ error: "Supplier not found in this company" }, { status: 404 });
    }

    const bills = db
      .prepare(
        `SELECT b.*, (b.total_fils - b.paid_fils) AS balance_fils
         FROM purchase_bills b
         WHERE b.company_id = ? AND b.supplier_id = ?
         ORDER BY b.bill_date DESC, b.created_at DESC`
      )
      .all(companyId, id) as Array<Record<string, unknown> & { total_fils: number }>;

    const payments = db
      .prepare(
        `SELECT sp.*, b.supplier_invoice_no, ba.bank_name, ba.last4
         FROM supplier_payments sp
         JOIN purchase_bills b ON b.id = sp.purchase_bill_id
         LEFT JOIN bank_accounts ba ON ba.id = sp.bank_account_id
         WHERE sp.company_id = ? AND sp.supplier_id = ?
         ORDER BY sp.payment_date DESC, sp.created_at DESC`
      )
      .all(companyId, id) as Array<Record<string, unknown> & { amount_fils: number }>;

    const totalBilledFils = bills.reduce((sum, b) => sum + b.total_fils, 0);
    const totalPaidFils = payments.reduce((sum, p) => sum + p.amount_fils, 0);

    return NextResponse.json({
      supplier,
      bills,
      payments,
      summary: {
        opening_balance_fils: supplier.opening_balance_fils,
        total_billed_fils: totalBilledFils,
        total_paid_fils: totalPaidFils,
        balance_fils: supplier.opening_balance_fils + totalBilledFils - totalPaidFils,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
