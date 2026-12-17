import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db/connection";
import { assertCompanyAccess, canManagePayroll, ForbiddenError } from "@/lib/auth";
import { createSalarySheet } from "@/lib/accounting";
import { parseMoneyToFils } from "@/lib/money";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";
import type { StaffType } from "@/lib/types";

export async function GET(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (user.role === "INVOICE_STAFF" || !canManagePayroll(user)) {
      throw new ForbiddenError("You do not have permission to access payroll");
    }

    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get("companyId") || user.assigned_company_ids[0];
    assertCompanyAccess(user, companyId);

    const month = searchParams.get("month");
    const where: string[] = ["company_id = ?"];
    const params: string[] = [companyId];
    if (month) {
      where.push("salary_month = ?");
      params.push(month);
    }

    const db = getDb();
    const rows = db
      .prepare(
        `SELECT *, (net_due_fils - paid_fils) AS balance_fils
         FROM salary_sheets
         WHERE ${where.join(" AND ")}
         ORDER BY salary_month DESC, staff_type ASC, worker_name ASC`
      )
      .all(...params) as Array<
      Record<string, unknown> & {
        staff_type: StaffType;
        net_due_fils: number;
        paid_fils: number;
        balance_fils: number;
        status: string;
      }
    >;

    const ownStaff = rows.filter((r) => r.staff_type === "OWN");
    const externalStaff = rows.filter((r) => r.staff_type === "EXTERNAL");

    const summarize = (list: typeof rows) => ({
      total_net_due_fils: list.reduce((s, r) => s + r.net_due_fils, 0),
      total_paid_fils: list.reduce((s, r) => s + r.paid_fils, 0),
      total_balance_fils: list.reduce((s, r) => s + r.balance_fils, 0),
    });

    return NextResponse.json({
      ownStaff,
      externalStaff,
      ownTotals: summarize(ownStaff),
      externalTotals: summarize(externalStaff),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireApiUser();
    const body = (await req.json()) as {
      companyId: string;
      salaryMonth: string;
      staffType: StaffType;
      workerName: string;
      workerCode?: string;
      agencyName?: string;
      hotelSite?: string;
      agreedPay: string | number;
      adjustments?: string | number;
      status?: "Draft" | "Approved";
      notes?: string;
      idempotencyKey?: string;
    };

    const result = createSalarySheet(user, {
      companyId: body.companyId,
      salaryMonth: body.salaryMonth,
      staffType: body.staffType,
      workerName: body.workerName,
      workerCode: body.workerCode,
      agencyName: body.agencyName,
      hotelSite: body.hotelSite,
      agreedPayFils: parseMoneyToFils(body.agreedPay),
      adjustmentsFils:
        body.adjustments !== undefined && body.adjustments !== ""
          ? parseMoneyToFils(body.adjustments)
          : 0,
      status: body.status || "Approved",
      notes: body.notes,
      idempotencyKey: body.idempotencyKey,
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
