import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db/connection";
import {
  assertCompanyAccess,
  canPostPayments,
  canViewBalances,
  canViewFinancialTotals,
  ForbiddenError,
} from "@/lib/auth";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function GET(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (
      user.role === "INVOICE_STAFF" ||
      (!canViewBalances(user) && !canPostPayments(user) && !canViewFinancialTotals(user))
    ) {
      throw new ForbiddenError("You do not have permission to view bank reports");
    }

    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get("companyId") || user.assigned_company_ids[0];
    assertCompanyAccess(user, companyId);

    const bankAccountId = searchParams.get("bankAccountId") || "ALL";
    const startDate = searchParams.get("startDate") || "2000-01-01";
    const endDate = searchParams.get("endDate") || "2099-12-31";

    const db = getDb();
    const banks = db
      .prepare("SELECT * FROM bank_accounts WHERE company_id = ? AND is_active = 1 ORDER BY is_default DESC")
      .all(companyId) as Array<
      Record<string, unknown> & { id: string; opening_balance_fils: number }
    >;

    const bankFilter = bankAccountId !== "ALL" ? " AND bank_account_id = ?" : "";
    const bankParams = bankAccountId !== "ALL" ? [companyId, bankAccountId] : [companyId];

    const openingBalanceFils =
      bankAccountId !== "ALL"
        ? banks.find((b) => b.id === bankAccountId)?.opening_balance_fils ?? 0
        : banks.reduce((s, b) => s + b.opening_balance_fils, 0);

    const receipts = db
      .prepare(
        `SELECT r.*, c.name AS customer_name, i.invoice_number, i.total_fils AS invoice_total_fils,
                (i.total_fils - i.paid_fils) AS remaining_balance_fils,
                ba.bank_name, ba.last4
         FROM customer_receipts r
         JOIN customers c ON c.id = r.customer_id
         JOIN invoices i ON i.id = r.invoice_id
         JOIN bank_accounts ba ON ba.id = r.bank_account_id
         WHERE r.company_id = ? ${bankAccountId !== "ALL" ? "AND r.bank_account_id = ?" : ""}
           AND r.payment_date >= ? AND r.payment_date <= ?
         ORDER BY r.payment_date DESC, r.created_at DESC`
      )
      .all(...bankParams, startDate, endDate) as Array<Record<string, unknown> & { amount_fils: number }>;

    const ledgerEntries = db
      .prepare(
        `SELECT bl.*, ba.bank_name, ba.last4
         FROM bank_ledger_entries bl
         LEFT JOIN bank_accounts ba ON ba.id = bl.bank_account_id
         WHERE bl.company_id = ? AND bl.payment_source = 'Bank' ${bankFilter}
           AND bl.entry_date >= ? AND bl.entry_date <= ?
         ORDER BY bl.entry_date DESC, bl.created_at DESC`
      )
      .all(...bankParams, startDate, endDate) as Array<
      Record<string, unknown> & { direction: string; amount_fils: number }
    >;

    const inflowsAllTime = db
      .prepare(
        `SELECT COALESCE(SUM(amount_fils), 0) AS total FROM bank_ledger_entries
         WHERE company_id = ? AND payment_source = 'Bank' AND direction = 'INFLOW' ${bankFilter} AND entry_date <= ?`
      )
      .get(...bankParams, endDate) as { total: number };
    const outflowsAllTime = db
      .prepare(
        `SELECT COALESCE(SUM(amount_fils), 0) AS total FROM bank_ledger_entries
         WHERE company_id = ? AND payment_source = 'Bank' AND direction = 'OUTFLOW' ${bankFilter} AND entry_date <= ?`
      )
      .get(...bankParams, endDate) as { total: number };

    const totalReceivedPeriodFils = receipts.reduce((s, r) => s + r.amount_fils, 0);
    const totalOutflowsPeriodFils = ledgerEntries
      .filter((e) => e.direction === "OUTFLOW")
      .reduce((s, e) => s + e.amount_fils, 0);

    return NextResponse.json({
      banks,
      receipts,
      ledgerEntries,
      summary: {
        opening_balance_fils: openingBalanceFils,
        total_received_period_fils: totalReceivedPeriodFils,
        total_outflows_period_fils: totalOutflowsPeriodFils,
        closing_balance_fils: openingBalanceFils + inflowsAllTime.total - outflowsAllTime.total,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
