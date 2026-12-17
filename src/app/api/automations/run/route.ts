import { NextRequest, NextResponse } from "next/server";
import { ForbiddenError } from "@/lib/auth";
import {
  runAzimMonthlyBilling,
  runCollectionsAndSupplierReminders,
  runOwnerDailySummary,
  runRecurringCostsAndPayrollDrafts,
} from "@/lib/automations";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function POST(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (user.role !== "OWNER") {
      throw new ForbiddenError("Only the Owner can manually trigger automations");
    }

    const body = (await req.json()) as {
      automationId: string;
      serviceMonth?: string;
      today?: string;
    };

    let result;
    switch (body.automationId) {
      case "azim_monthly_billing":
        result = runAzimMonthlyBilling(user, { serviceMonth: body.serviceMonth });
        break;
      case "collections_reminders":
        result = runCollectionsAndSupplierReminders({ today: body.today });
        break;
      case "recurring_costs_payroll":
        result = runRecurringCostsAndPayrollDrafts(user, { targetMonth: body.serviceMonth });
        break;
      case "owner_daily_summary":
        result = runOwnerDailySummary({ summaryDate: body.today });
        break;
      default:
        return NextResponse.json({ error: "Unknown automation ID" }, { status: 400 });
    }

    return NextResponse.json({ result });
  } catch (err) {
    return handleApiError(err);
  }
}
