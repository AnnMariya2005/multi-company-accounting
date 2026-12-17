import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db/connection";
import { ForbiddenError } from "@/lib/auth";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function GET(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (user.role !== "OWNER") {
      throw new ForbiddenError("Only the Owner can view the audit log");
    }

    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get("companyId");
    const db = getDb();

    const logs = companyId && companyId !== "ALL"
      ? db
          .prepare("SELECT * FROM audit_logs WHERE company_id = ? ORDER BY timestamp DESC LIMIT 200")
          .all(companyId)
      : db.prepare("SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT 200").all();

    return NextResponse.json({ logs });
  } catch (err) {
    return handleApiError(err);
  }
}
