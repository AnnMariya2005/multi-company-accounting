import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db/connection";
import { assertCompanyAccess, canViewFinancialTotals, ForbiddenError } from "@/lib/auth";
import { getDashboardKpis } from "@/lib/accounting";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function GET(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (!canViewFinancialTotals(user)) {
      throw new ForbiddenError("You do not have permission to view financial dashboards");
    }

    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get("companyId") || user.assigned_company_ids[0];
    if (!companyId) {
      return NextResponse.json({ error: "No assigned company found" }, { status: 400 });
    }
    assertCompanyAccess(user, companyId);

    const today = new Date().toISOString().slice(0, 10);
    const monthStart = `${today.slice(0, 7)}-01`;
    const startDate = searchParams.get("startDate") || monthStart;
    const endDate = searchParams.get("endDate") || today;

    const kpis = getDashboardKpis(companyId, startDate, endDate);

    const db = getDb();
    let dailySummaries: Array<Record<string, unknown>> = [];
    if (user.role === "OWNER") {
      dailySummaries = db
        .prepare(
          `SELECT ds.*, c.name AS company_name, c.currency
           FROM daily_summaries ds
           JOIN companies c ON c.id = ds.company_id
           ORDER BY c.rowid`
        )
        .all() as Array<Record<string, unknown>>;
    }

    return NextResponse.json({ kpis, dailySummaries });
  } catch (err) {
    return handleApiError(err);
  }
}
