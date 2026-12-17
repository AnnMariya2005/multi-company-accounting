import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { runInTransaction } from "@/db/connection";
import { assertCompanyAccess, canRecordPurchasesExpenses, ForbiddenError } from "@/lib/auth";
import { ValidationError } from "@/lib/accounting";
import { writeAuditLog } from "@/lib/audit";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireApiUser();
    if (!canRecordPurchasesExpenses(user)) {
      throw new ForbiddenError("You are not authorized to approve expense drafts");
    }
    const { id } = await context.params;

    const result = runInTransaction((db) => {
      const exp = db.prepare("SELECT * FROM expenses WHERE id = ?").get(id) as
        | {
            id: string;
            company_id: string;
            expense_date: string;
            amount_fils: number;
            supplier_or_payee: string;
            receipt_reference: string;
            payment_source: string;
            bank_account_id: string | null;
            status: string;
          }
        | undefined;
      if (!exp) throw new ValidationError("Expense not found");
      assertCompanyAccess(user, exp.company_id);

      if (exp.status === "Posted") {
        return { expense: exp, alreadyPosted: true };
      }

      const now = new Date().toISOString();
      db.prepare("UPDATE expenses SET status = 'Posted' WHERE id = ?").run(id);
      db.prepare(
        `INSERT INTO bank_ledger_entries (
          id, company_id, bank_account_id, payment_source, entry_date, direction,
          amount_fils, reference, source_type, source_id, description, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, 'OUTFLOW', ?, ?, 'EXPENSE', ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        exp.company_id,
        exp.bank_account_id,
        exp.payment_source,
        exp.expense_date,
        exp.amount_fils,
        exp.receipt_reference,
        exp.id,
        `Approved Expense: ${exp.supplier_or_payee}`,
        user.id,
        now
      );

      writeAuditLog({
        userId: user.id,
        userName: user.full_name,
        companyId: exp.company_id,
        action: "POST_EXPENSE_DRAFT",
        affectedRecord: `expense:${id}`,
        result: "SUCCESS",
      });

      const updated = db.prepare("SELECT * FROM expenses WHERE id = ?").get(id);
      return { expense: updated, alreadyPosted: false };
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
