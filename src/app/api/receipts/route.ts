import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db/connection";
import {
  assertCompanyAccess,
  canPostPayments,
  canViewBalances,
  canViewFinancialTotals,
  ForbiddenError,
} from "@/lib/auth";
import { recordCustomerReceipt } from "@/lib/accounting";
import { parseMoneyToFils } from "@/lib/money";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function GET(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (
      user.role === "INVOICE_STAFF" ||
      (!canPostPayments(user) && !canViewBalances(user) && !canViewFinancialTotals(user))
    ) {
      throw new ForbiddenError("You do not have permission to view customer receipts");
    }

    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get("companyId") || user.assigned_company_ids[0];
    assertCompanyAccess(user, companyId);

    const bankAccountId = searchParams.get("bankAccountId");
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");

    const where: string[] = ["r.company_id = ?"];
    const params: Array<string> = [companyId];

    if (bankAccountId && bankAccountId !== "ALL") {
      where.push("r.bank_account_id = ?");
      params.push(bankAccountId);
    }
    if (startDate) {
      where.push("r.payment_date >= ?");
      params.push(startDate);
    }
    if (endDate) {
      where.push("r.payment_date <= ?");
      params.push(endDate);
    }

    const db = getDb();
    const receipts = db
      .prepare(
        `SELECT r.*, c.name AS customer_name, i.invoice_number, i.total_fils AS invoice_total_fils,
                (i.total_fils - i.paid_fils) AS remaining_balance_fils,
                ba.bank_name, ba.last4
         FROM customer_receipts r
         JOIN customers c ON c.id = r.customer_id
         JOIN invoices i ON i.id = r.invoice_id
         JOIN bank_accounts ba ON ba.id = r.bank_account_id
         WHERE ${where.join(" AND ")}
         ORDER BY r.payment_date DESC, r.created_at DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    return NextResponse.json({ receipts });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireApiUser();
    const body = (await req.json()) as {
      companyId: string;
      invoiceId: string;
      bankAccountId: string;
      paymentDate: string;
      amount: string | number;
      bankReference: string;
      notes?: string;
      idempotencyKey?: string;
    };

    const result = recordCustomerReceipt(user, {
      companyId: body.companyId,
      invoiceId: body.invoiceId,
      bankAccountId: body.bankAccountId,
      paymentDate: body.paymentDate,
      amountFils: parseMoneyToFils(body.amount),
      bankReference: body.bankReference,
      notes: body.notes,
      idempotencyKey: body.idempotencyKey,
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
