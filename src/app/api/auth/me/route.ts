import { NextResponse } from "next/server";
import { getDb } from "@/db/connection";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function GET() {
  try {
    const user = await requireApiUser();
    const db = getDb();

    const placeholders = user.assigned_company_ids.map(() => "?").join(",");
    const companies =
      user.assigned_company_ids.length > 0
        ? (db
            .prepare(
              `SELECT id, code, name, activity, billing_mode, currency, azim_rate_method,
                      print_bank_on_invoice, stock_cost_policy, invoice_correction_policy, invoice_prefix
               FROM companies WHERE id IN (${placeholders}) ORDER BY rowid`
            )
            .all(...user.assigned_company_ids) as Array<Record<string, unknown>>)
        : [];

    // Bank accounts are NOT returned to INVOICE_STAFF (they do not access bank ledgers/receipts)
    const bankAccounts =
      user.role !== "INVOICE_STAFF" && user.assigned_company_ids.length > 0
        ? (db
            .prepare(
              `SELECT id, company_id, bank_name, account_holder, last4, is_default, is_active
               FROM bank_accounts WHERE company_id IN (${placeholders}) AND is_active = 1 ORDER BY is_default DESC, bank_name`
            )
            .all(...user.assigned_company_ids) as Array<Record<string, unknown>>)
        : [];

    return NextResponse.json({
      user,
      companies,
      bankAccounts,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
