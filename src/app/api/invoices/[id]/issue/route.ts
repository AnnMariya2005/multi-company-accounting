import { NextRequest, NextResponse } from "next/server";
import { issueDraftInvoice } from "@/lib/accounting";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    const result = issueDraftInvoice(user, id);

    if (user.role === "INVOICE_STAFF") {
      return NextResponse.json({
        id: result.invoice.id,
        invoice_number: result.invoice.invoice_number,
        status: result.invoice.status,
        alreadyIssued: result.alreadyIssued,
      });
    }
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
