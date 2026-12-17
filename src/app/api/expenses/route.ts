import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db/connection";
import { assertCompanyAccess, canRecordPurchasesExpenses, ForbiddenError } from "@/lib/auth";
import { createExpense } from "@/lib/accounting";
import { parseMoneyToFils } from "@/lib/money";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";
import type { PaymentSource } from "@/lib/types";

export async function GET(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (user.role === "INVOICE_STAFF" || !canRecordPurchasesExpenses(user)) {
      throw new ForbiddenError("You do not have permission to view expenses");
    }

    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get("companyId") || user.assigned_company_ids[0];
    assertCompanyAccess(user, companyId);

    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");
    const categoryId = searchParams.get("categoryId");
    const vehicle = searchParams.get("vehicle")?.trim();

    const db = getDb();
    const categories = db
      .prepare("SELECT * FROM expense_categories WHERE is_active = 1 ORDER BY sort_order ASC, name ASC")
      .all() as Array<Record<string, unknown>>;

    // Unified single-entry Expense Report: direct expenses + linked purchase bills (tagged clearly)
    const expWhere: string[] = ["e.company_id = ?"];
    const expParams: Array<string> = [companyId];
    if (startDate) {
      expWhere.push("e.expense_date >= ?");
      expParams.push(startDate);
    }
    if (endDate) {
      expWhere.push("e.expense_date <= ?");
      expParams.push(endDate);
    }
    if (categoryId && categoryId !== "ALL") {
      expWhere.push("e.category_id = ?");
      expParams.push(categoryId);
    }
    if (vehicle) {
      expWhere.push("LOWER(e.vehicle_number) LIKE LOWER(?)");
      expParams.push(`%${vehicle}%`);
    }

    const directExpenses = db
      .prepare(
        `SELECT e.id, 'EXPENSE' AS entry_kind, e.expense_date AS date, e.expense_month AS month,
                e.category_id, ec.name AS category_name, ec.group_name, e.amount_fils,
                e.supplier_or_payee, e.receipt_reference AS reference, e.notes,
                e.payment_source, e.bank_account_id, ba.bank_name, ba.last4,
                e.vehicle_number, e.status, e.created_at
         FROM expenses e
         JOIN expense_categories ec ON ec.id = e.category_id
         LEFT JOIN bank_accounts ba ON ba.id = e.bank_account_id
         WHERE ${expWhere.join(" AND ")}`
      )
      .all(...expParams) as Array<Record<string, unknown>>;

    const billWhere: string[] = ["b.company_id = ?", "b.linked_expense_category_id IS NOT NULL"];
    const billParams: Array<string> = [companyId];
    if (startDate) {
      billWhere.push("b.bill_date >= ?");
      billParams.push(startDate);
    }
    if (endDate) {
      billWhere.push("b.bill_date <= ?");
      billParams.push(endDate);
    }
    if (categoryId && categoryId !== "ALL") {
      billWhere.push("b.linked_expense_category_id = ?");
      billParams.push(categoryId);
    }

    const linkedPurchases = vehicle
      ? []
      : (db
          .prepare(
            `SELECT b.id, 'LINKED_PURCHASE' AS entry_kind, b.bill_date AS date, substr(b.bill_date, 1, 7) AS month,
                    b.linked_expense_category_id AS category_id, ec.name AS category_name, ec.group_name,
                    b.total_fils AS amount_fils, s.name AS supplier_or_payee, b.supplier_invoice_no AS reference,
                    b.notes, b.status AS payment_source, NULL AS bank_account_id, NULL AS bank_name, NULL AS last4,
                    '' AS vehicle_number, 'Posted (Linked Purchase)' AS status, b.created_at
             FROM purchase_bills b
             JOIN suppliers s ON s.id = b.supplier_id
             JOIN expense_categories ec ON ec.id = b.linked_expense_category_id
             WHERE ${billWhere.join(" AND ")}`
          )
          .all(...billParams) as Array<Record<string, unknown>>);

    const entries = [...directExpenses, ...linkedPurchases].sort((a, b) =>
      String(b.date).localeCompare(String(a.date))
    );

    const directTotalFils = directExpenses
      .filter((e) => e.status === "Posted")
      .reduce((sum, e) => sum + Number(e.amount_fils), 0);
    const linkedPurchaseTotalFils = linkedPurchases.reduce((sum, e) => sum + Number(e.amount_fils), 0);

    return NextResponse.json({
      categories,
      entries,
      summary: {
        direct_expenses_fils: directTotalFils,
        linked_purchases_fils: linkedPurchaseTotalFils,
        combined_view_fils: directTotalFils + linkedPurchaseTotalFils,
      },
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
      expenseDate: string;
      expenseMonth?: string;
      categoryId: string;
      amount: string | number;
      supplierOrPayee: string;
      receiptReference?: string;
      notes?: string;
      paymentSource: PaymentSource;
      bankAccountId?: string;
      vehicleNumber?: string;
      status?: "Draft" | "Posted";
      idempotencyKey?: string;
    };

    const result = createExpense(user, {
      companyId: body.companyId,
      expenseDate: body.expenseDate,
      expenseMonth: body.expenseMonth,
      categoryId: body.categoryId,
      amountFils: parseMoneyToFils(body.amount),
      supplierOrPayee: body.supplierOrPayee,
      receiptReference: body.receiptReference,
      notes: body.notes,
      paymentSource: body.paymentSource || "Petty Cash",
      bankAccountId: body.bankAccountId,
      vehicleNumber: body.vehicleNumber,
      status: body.status || "Posted",
      idempotencyKey: body.idempotencyKey,
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
