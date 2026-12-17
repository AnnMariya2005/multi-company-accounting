import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db/connection";
import { assertCompanyAccess, canCreateInvoices, ForbiddenError } from "@/lib/auth";
import { createInvoice, ValidationError } from "@/lib/accounting";
import { parseMoneyToFils, parseQuantityToMilli } from "@/lib/money";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";
import { writeAuditLog } from "@/lib/audit";
import type { RateMethod } from "@/lib/types";

export async function GET(req: NextRequest) {
  try {
    const user = await requireApiUser();
    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get("companyId") || user.assigned_company_ids[0];
    if (!companyId) {
      return NextResponse.json({ error: "No assigned company found" }, { status: 400 });
    }
    assertCompanyAccess(user, companyId);

    const db = getDb();
    const statusFilter = searchParams.get("status");
    const search = searchParams.get("q")?.trim();

    if (
      user.role === "INVOICE_STAFF" && !user.can_view_issued_invoices && !user.can_create_invoices
    ) {
      throw new ForbiddenError("You do not have permission to view invoices");
    }
    if (user.role === "ACCOUNTS_USER" && !user.can_view_issued_invoices && !user.can_create_invoices) {
      throw new ForbiddenError("You do not have permission to view invoices");
    }

    const whereClauses: string[] = ["i.company_id = ?"];
    const params: Array<string | number> = [companyId];

    if (user.role === "INVOICE_STAFF") {
      // Invoice staff can only see their own invoices, never another employee's records.
      whereClauses.push("i.created_by = ?");
      params.push(user.id);
    } else if (user.role === "ACCOUNTS_USER") {
      if (!user.can_view_issued_invoices) {
        // A separately authorised invoice creator can see only the invoices they created.
        whereClauses.push("i.created_by = ?");
        params.push(user.id);
      } else if (!user.can_create_invoices) {
        whereClauses.push("i.status != 'Draft'");
      }
    }

    if (statusFilter && statusFilter !== "ALL") {
      whereClauses.push("i.status = ?");
      params.push(statusFilter);
    }

    if (search) {
      whereClauses.push("(LOWER(i.invoice_number) LIKE LOWER(?) OR LOWER(c.name) LIKE LOWER(?))");
      params.push(`%${search}%`, `%${search}%`);
    }

    const sql = `
      SELECT i.id, i.company_id, i.customer_id, c.name AS customer_name,
             i.invoice_number, i.invoice_type, i.issue_date, i.due_date,
             i.service_month, i.rate_method, i.status,
             i.total_fils, i.paid_fils, i.created_by, u.full_name AS created_by_name,
             i.issued_at, i.created_at
      FROM invoices i
      JOIN customers c ON c.id = i.customer_id
      JOIN users u ON u.id = i.created_by
      WHERE ${whereClauses.join(" AND ")}
      ORDER BY i.issue_date DESC, i.created_at DESC
    `;

    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;

    if (user.role === "INVOICE_STAFF") {
      // Strip balances/payment status details beyond invoice status for staff privacy
      const sanitized = rows.map((r) => ({
        id: r.id,
        company_id: r.company_id,
        customer_id: r.customer_id,
        customer_name: r.customer_name,
        invoice_number: r.invoice_number,
        invoice_type: r.invoice_type,
        issue_date: r.issue_date,
        service_month: r.service_month,
        status: r.status === "Partially Paid" || r.status === "Paid" ? "Issued" : r.status,
        created_at: r.created_at,
      }));
      return NextResponse.json({ invoices: sanitized });
    }

    return NextResponse.json({ invoices: rows });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (!canCreateInvoices(user)) {
      writeAuditLog({
        userId: user.id,
        userName: user.full_name,
        action: "CREATE_INVOICE",
        affectedRecord: "invoice",
        result: "DENIED",
      });
      throw new ForbiddenError("You are not authorized to create or issue invoices");
    }

    const body = (await req.json()) as {
      companyId: string;
      customerId: string;
      invoiceNumber?: string;
      invoiceType?: "product" | "hotel_service";
      issueDate: string;
      dueDate?: string;
      serviceMonth?: string;
      rateMethod?: RateMethod;
      notes?: string;
      action?: "draft" | "issue";
      idempotencyKey?: string;
      lines: Array<{
        description: string;
        quantity: string | number;
        unitLabel?: string;
        unitPrice: string | number;
      }>;
    };

    if (!body.companyId || !body.customerId) {
      throw new ValidationError("Company and customer are required");
    }

    const company = getDb()
      .prepare("SELECT billing_mode FROM companies WHERE id = ?")
      .get(body.companyId) as { billing_mode: string } | undefined;
    if (!company) throw new ValidationError("Selected company does not exist");

    const parsedLines = (body.lines || []).map((l) => ({
      description: l.description,
      quantityMilli: parseQuantityToMilli(l.quantity),
      unitLabel: l.unitLabel,
      unitPriceFils: parseMoneyToFils(l.unitPrice),
    }));

    const result = createInvoice(user, {
      companyId: body.companyId,
      customerId: body.customerId,
      invoiceNumber: body.invoiceNumber,
      invoiceType: body.invoiceType || (company.billing_mode === "service" ? "hotel_service" : "product"),
      issueDate: body.issueDate,
      dueDate: body.dueDate || null,
      serviceMonth: body.serviceMonth || null,
      rateMethod: body.rateMethod || null,
      notes: body.notes,
      action: body.action || "issue",
      idempotencyKey: body.idempotencyKey,
      lines: parsedLines,
    });

    if (user.role === "INVOICE_STAFF") {
      return NextResponse.json({
        id: result.invoice.id,
        invoice_number: result.invoice.invoice_number,
        status: result.invoice.status,
        duplicatePrevented: result.duplicatePrevented,
      });
    }

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
