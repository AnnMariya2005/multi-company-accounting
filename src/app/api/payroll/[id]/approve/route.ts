import { NextRequest, NextResponse } from "next/server";
import { approveSalarySheet } from "@/lib/accounting";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    const result = approveSalarySheet(user, id);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
