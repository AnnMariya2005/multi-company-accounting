import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db/connection";
import { canViewBalances, canViewInvoice, ForbiddenError } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    const db = getDb();

    const invoice = db
      .prepare(
        `SELECT i.*, c.name AS customer_name, c.contact_person AS customer_contact,
                c.phone AS customer_phone, c.email AS customer_email, c.address AS customer_address,
                comp.name AS company_name, comp.activity AS company_activity,
                comp.currency AS company_currency, comp.print_bank_on_invoice
         FROM invoices i
         JOIN customers c ON c.id = i.customer_id
         JOIN companies comp ON comp.id = i.company_id
         WHERE i.id = ?`
      )
      .get(id) as
      | (Record<string, unknown> & {
          id: string;
          company_id: string;
          invoice_number: string;
          created_by: string;
          print_bank_on_invoice: number;
          status: string;
        })
      | undefined;

    if (!invoice) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }

    if (!canViewInvoice(user, invoice.created_by, invoice.company_id)) {
      writeAuditLog({
        userId: user.id,
        userName: user.full_name,
        companyId: invoice.company_id,
        invoiceNumber: invoice.invoice_number,
        action: "VIEW_INVOICE",
        affectedRecord: `invoice:${id}`,
        result: "DENIED",
      });
      throw new ForbiddenError("You are not authorized to view or print this invoice");
    }

    const lines = db
      .prepare("SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY sort_order ASC")
      .all(id) as Array<Record<string, unknown>>;

    let bankDetails: Array<Record<string, unknown>> = [];
    if (invoice.print_bank_on_invoice === 1) {
      bankDetails = db
        .prepare(
          `SELECT id, bank_name, account_holder, last4, is_default
           FROM bank_accounts WHERE company_id = ? AND is_active = 1
           ORDER BY is_default DESC`
        )
        .all(invoice.company_id) as Array<Record<string, unknown>>;
    }

    let receipts: Array<Record<string, unknown>> = [];
    if (user.role !== "INVOICE_STAFF" && canViewBalances(user)) {
      receipts = db
        .prepare(
          `SELECT r.*, ba.bank_name, ba.last4
           FROM customer_receipts r
           JOIN bank_accounts ba ON ba.id = r.bank_account_id
           WHERE r.invoice_id = ?
           ORDER BY r.payment_date DESC`
        )
        .all(id) as Array<Record<string, unknown>>;
    }

    if (user.role === "INVOICE_STAFF") {
      return NextResponse.json({
        invoice: {
          id: invoice.id,
          company_id: invoice.company_id,
          company_name: invoice.company_name,
          company_activity: invoice.company_activity,
          company_currency: invoice.company_currency,
          customer_id: invoice.customer_id,
          customer_name: invoice.customer_name,
          customer_contact: invoice.customer_contact,
          customer_address: invoice.customer_address,
          invoice_number: invoice.invoice_number,
          invoice_type: invoice.invoice_type,
          issue_date: invoice.issue_date,
          due_date: invoice.due_date,
          service_month: invoice.service_month,
          rate_method: invoice.rate_method,
          status: invoice.status === "Partially Paid" || invoice.status === "Paid" ? "Issued" : invoice.status,
          total_fils: invoice.total_fils,
          notes: invoice.notes,
        },
        lines,
        bankDetails,
        receipts: [],
      });
    }

    return NextResponse.json({ invoice, lines, bankDetails, receipts });
  } catch (err) {
    return handleApiError(err);
  }
}
