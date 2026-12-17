import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db/connection";
import { assertCompanyAccess, canPostPayments, canViewBalances, ForbiddenError } from "@/lib/auth";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function GET(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (user.role === "INVOICE_STAFF" || (!canViewBalances(user) && !canPostPayments(user))) {
      throw new ForbiddenError("You do not have permission to view payment reminders");
    }

    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get("companyId") || user.assigned_company_ids[0];
    assertCompanyAccess(user, companyId);

    const db = getDb();
    const reminders = db
      .prepare(
        `SELECT r.*, c.currency
         FROM internal_reminders r
         JOIN companies c ON c.id = r.company_id
         WHERE r.company_id = ? AND r.status = 'ACTIVE'
         ORDER BY r.due_date ASC`
      )
      .all(companyId);

    return NextResponse.json({ reminders });
  } catch (err) {
    return handleApiError(err);
  }
}
