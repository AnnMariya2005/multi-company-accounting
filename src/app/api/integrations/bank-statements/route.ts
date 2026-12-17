import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb, runInTransaction } from "@/db/connection";
import { assertCompanyAccess, canPostPayments, ForbiddenError } from "@/lib/auth";
import { recordCustomerReceipt } from "@/lib/accounting";
import { parseMoneyToFils } from "@/lib/money";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function GET(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (user.role === "INVOICE_STAFF" || !canPostPayments(user)) {
      throw new ForbiddenError("You do not have permission to access bank statement matching");
    }
    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get("companyId") || user.assigned_company_ids[0];
    assertCompanyAccess(user, companyId);

    const db = getDb();
    const lines = db
      .prepare(
        `SELECT l.*, ba.bank_name, ba.last4, r.bank_reference AS matched_ref
         FROM bank_statement_lines l
         JOIN bank_accounts ba ON ba.id = l.bank_account_id
         LEFT JOIN customer_receipts r ON r.id = l.matched_receipt_id
         WHERE l.company_id = ?
         ORDER BY l.tx_date DESC, l.rowid DESC LIMIT 100`
      )
      .all(companyId);

    return NextResponse.json({ lines });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (user.role === "INVOICE_STAFF" || !canPostPayments(user)) {
      throw new ForbiddenError("You do not have permission to import bank statements");
    }

    const body = (await req.json()) as {
      action?: "import" | "link_receipt";
      companyId: string;
      bankAccountId?: string;
      filename?: string;
      csvText?: string;
      statementLineId?: string;
      invoiceId?: string;
    };

    assertCompanyAccess(user, body.companyId);

    if (body.action === "link_receipt") {
      if (!body.statementLineId || !body.invoiceId) {
        return NextResponse.json({ error: "Statement line and invoice are required" }, { status: 400 });
      }
      const db = getDb();
      const line = db
        .prepare("SELECT * FROM bank_statement_lines WHERE id = ? AND company_id = ?")
        .get(body.statementLineId, body.companyId) as
        | {
            id: string;
            bank_account_id: string;
            line_hash: string;
            tx_date: string;
            amount_fils: number;
            reference: string;
            match_status: string;
          }
        | undefined;
      if (!line) {
        return NextResponse.json({ error: "Statement line not found" }, { status: 404 });
      }
      const res = recordCustomerReceipt(user, {
        companyId: body.companyId,
        invoiceId: body.invoiceId,
        bankAccountId: line.bank_account_id,
        paymentDate: line.tx_date,
        amountFils: line.amount_fils,
        bankReference: line.reference || `STMT-${line.line_hash.slice(0, 8)}`,
        notes: "Matched from Release 2 Bank Statement Import",
        statementLineHash: line.line_hash,
      });
      db.prepare(
        "UPDATE bank_statement_lines SET match_status = 'LINKED', matched_receipt_id = ? WHERE id = ?"
      ).run(String(res.receipt.id), line.id);

      return NextResponse.json({ ok: true, receipt: res.receipt, duplicatePrevented: res.duplicatePrevented });
    }

    if (!body.bankAccountId || !body.csvText) {
      return NextResponse.json({ error: "Bank account and CSV statement rows are required" }, { status: 400 });
    }

    const db = getDb();
    const bank = db
      .prepare("SELECT id, company_id FROM bank_accounts WHERE id = ? AND is_active = 1")
      .get(body.bankAccountId) as { id: string; company_id: string } | undefined;
    if (!bank || bank.company_id !== body.companyId) {
      throw new ForbiddenError("Selected bank account does not belong to the active company");
    }

    const rawLines = body.csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.toLowerCase().startsWith("date,"));

    let imported = 0;
    let skipped = 0;

    runInTransaction((tx) => {
      const importId = crypto.randomUUID();
      tx.prepare(
        `INSERT INTO bank_statement_imports (id, company_id, bank_account_id, filename, imported_by, imported_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        importId,
        body.companyId,
        bank.id,
        body.filename || "statement.csv",
        user.id,
        new Date().toISOString()
      );

      for (const raw of rawLines) {
        const [txDate, amountStr, ref = "", desc = ""] = raw.split(",").map((s) => s.trim());
        if (!txDate || !amountStr) continue;
        const amountFils = parseMoneyToFils(amountStr);
        const lineHash = crypto
          .createHash("sha256")
          .update(`${body.companyId}|${bank.id}|${txDate}|${amountFils}|${ref}|${desc}`)
          .digest("hex")
          .slice(0, 24);

        const existingLine = tx
          .prepare("SELECT id FROM bank_statement_lines WHERE company_id = ? AND bank_account_id = ? AND line_hash = ?")
          .get(body.companyId, bank.id, lineHash);
        if (existingLine) {
          skipped++;
          continue;
        }

        // Check if receipt already exists by reference + amount
        const existingReceipt = ref
          ? (tx
              .prepare(
                `SELECT id FROM customer_receipts
                 WHERE company_id = ? AND bank_account_id = ? AND amount_fils = ? AND LOWER(bank_reference) = LOWER(?)`
              )
              .get(body.companyId, bank.id, amountFils, ref) as { id: string } | undefined)
          : undefined;

        let matchStatus: "MATCHED_EXISTING" | "SUGGESTED" | "NEEDS_REVIEW" = "NEEDS_REVIEW";
        if (existingReceipt) {
          matchStatus = "MATCHED_EXISTING";
        } else {
          const openInvoice = tx
            .prepare(
              `SELECT id FROM invoices
               WHERE company_id = ? AND status IN ('Unpaid', 'Partially Paid') AND (total_fils - paid_fils) = ?`
            )
            .get(body.companyId, amountFils);
          if (openInvoice) {
            matchStatus = "SUGGESTED";
          }
        }

        tx.prepare(
          `INSERT INTO bank_statement_lines (
            id, import_id, company_id, bank_account_id, line_hash, tx_date, amount_fils,
            reference, description, match_status, matched_receipt_id, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '')`
        ).run(
          crypto.randomUUID(),
          importId,
          body.companyId,
          bank.id,
          lineHash,
          txDate,
          amountFils,
          ref,
          desc,
          matchStatus,
          existingReceipt?.id || null
        );
        imported++;
      }
    });

    return NextResponse.json({ ok: true, imported, skipped });
  } catch (err) {
    return handleApiError(err);
  }
}
