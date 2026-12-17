import { NextRequest, NextResponse } from "next/server";
import { recordSupplierPayment } from "@/lib/accounting";
import { parseMoneyToFils } from "@/lib/money";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";
import type { PaymentSource } from "@/lib/types";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    const body = (await req.json()) as {
      companyId: string;
      paymentDate: string;
      amount: string | number;
      paymentSource: PaymentSource;
      bankAccountId?: string;
      reference?: string;
      notes?: string;
      idempotencyKey?: string;
    };

    const result = recordSupplierPayment(user, {
      companyId: body.companyId,
      purchaseBillId: id,
      paymentDate: body.paymentDate,
      amountFils: parseMoneyToFils(body.amount),
      paymentSource: body.paymentSource || "Bank",
      bankAccountId: body.bankAccountId,
      reference: body.reference || "",
      notes: body.notes,
      idempotencyKey: body.idempotencyKey,
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
