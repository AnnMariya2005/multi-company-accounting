import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db/connection";
import {
  assertCompanyAccess,
  canRecordPurchasesExpenses,
  canViewBalances,
  ForbiddenError,
} from "@/lib/auth";
import { createPurchaseBill } from "@/lib/accounting";
import { parseMoneyToFils, parseQuantityToMilli } from "@/lib/money";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";
import type { PaymentSource } from "@/lib/types";

export async function GET(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (
      user.role === "INVOICE_STAFF" ||
      (!canRecordPurchasesExpenses(user) && !canViewBalances(user))
    ) {
      throw new ForbiddenError("You do not have permission to view purchases");
    }

    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get("companyId") || user.assigned_company_ids[0];
    assertCompanyAccess(user, companyId);

    const db = getDb();
    const bills = db
      .prepare(
        `SELECT b.*, s.name AS supplier_name, ec.name AS linked_expense_category_name,
                (b.total_fils - b.paid_fils) AS balance_fils
         FROM purchase_bills b
         JOIN suppliers s ON s.id = b.supplier_id
         LEFT JOIN expense_categories ec ON ec.id = b.linked_expense_category_id
         WHERE b.company_id = ?
         ORDER BY b.bill_date DESC, b.created_at DESC`
      )
      .all(companyId) as Array<Record<string, unknown>>;

    return NextResponse.json({ bills });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireApiUser();
    const body = (await req.json()) as {
      companyId: string;
      supplierId: string;
      supplierInvoiceNo: string;
      billDate: string;
      dueDate?: string;
      linkedExpenseCategoryId?: string;
      notes?: string;
      paymentMode: "credit" | "full" | "partial";
      immediatePayment?: string | number;
      paymentSource?: PaymentSource;
      bankAccountId?: string;
      paymentReference?: string;
      idempotencyKey?: string;
      lines: Array<{
        description: string;
        quantity: string | number;
        unitCost: string | number;
      }>;
    };

    const parsedLines = (body.lines || []).map((l) => ({
      description: l.description,
      quantityMilli: parseQuantityToMilli(l.quantity),
      unitCostFils: parseMoneyToFils(l.unitCost),
    }));

    const result = createPurchaseBill(user, {
      companyId: body.companyId,
      supplierId: body.supplierId,
      supplierInvoiceNo: body.supplierInvoiceNo,
      billDate: body.billDate,
      dueDate: body.dueDate || null,
      linkedExpenseCategoryId: body.linkedExpenseCategoryId || null,
      notes: body.notes,
      paymentMode: body.paymentMode || "credit",
      immediatePaymentFils:
        body.paymentMode === "partial" && body.immediatePayment !== undefined
          ? parseMoneyToFils(body.immediatePayment)
          : undefined,
      paymentSource: body.paymentSource,
      bankAccountId: body.bankAccountId,
      paymentReference: body.paymentReference,
      idempotencyKey: body.idempotencyKey,
      lines: parsedLines,
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
