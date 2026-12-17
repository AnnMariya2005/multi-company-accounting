import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db/connection";
import { assertCompanyAccess, canRecordPurchasesExpenses, ForbiddenError } from "@/lib/auth";
import { createPurchaseBill } from "@/lib/accounting";
import { parseMoneyToFils } from "@/lib/money";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function GET(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (user.role === "INVOICE_STAFF" || !canRecordPurchasesExpenses(user)) {
      throw new ForbiddenError("You do not have permission to access receipt capture");
    }
    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get("companyId") || user.assigned_company_ids[0];
    assertCompanyAccess(user, companyId);

    const db = getDb();
    const captures = db
      .prepare("SELECT * FROM captured_receipts WHERE company_id = ? ORDER BY created_at DESC LIMIT 50")
      .all(companyId);

    return NextResponse.json({ captures });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (user.role === "INVOICE_STAFF" || !canRecordPurchasesExpenses(user)) {
      throw new ForbiddenError("You do not have permission to capture receipts");
    }

    const body = (await req.json()) as {
      action?: "upload" | "approve";
      companyId: string;
      filename?: string;
      imageDataUrl?: string;
      extractedSupplier?: string;
      extractedDate?: string;
      extractedAmount?: string | number;
      extractedReference?: string;
      captureId?: string;
      supplierId?: string;
      linkedExpenseCategoryId?: string;
    };

    assertCompanyAccess(user, body.companyId);
    const db = getDb();

    if (body.action === "approve") {
      if (!body.captureId) {
        return NextResponse.json({ error: "Captured receipt ID is required" }, { status: 400 });
      }
      const cap = db
        .prepare("SELECT * FROM captured_receipts WHERE id = ? AND company_id = ?")
        .get(body.captureId, body.companyId) as
        | {
            id: string;
            extracted_supplier: string;
            extracted_date: string;
            extracted_amount_fils: number;
            extracted_reference: string;
            status: string;
          }
        | undefined;
      if (!cap) {
        return NextResponse.json({ error: "Captured receipt not found" }, { status: 404 });
      }
      if (!body.supplierId) {
        return NextResponse.json({ error: "Select a supplier to approve into Purchase Bill" }, { status: 400 });
      }
      const billRes = createPurchaseBill(user, {
        companyId: body.companyId,
        supplierId: body.supplierId,
        supplierInvoiceNo: body.extractedReference || cap.extracted_reference || `RCP-${cap.id.slice(0, 6)}`,
        billDate: body.extractedDate || cap.extracted_date || new Date().toISOString().slice(0, 10),
        linkedExpenseCategoryId: body.linkedExpenseCategoryId || null,
        paymentMode: "credit",
        notes: "Approved from Receipt Capture",
        idempotencyKey: `capture_approve:${cap.id}`,
        lines: [
          {
            description: `Receipt Capture: ${cap.extracted_supplier || "Supplier Bill"}`,
            quantityMilli: 1000,
            unitCostFils:
              body.extractedAmount !== undefined
                ? parseMoneyToFils(body.extractedAmount)
                : cap.extracted_amount_fils,
          },
        ],
      });

      db.prepare("UPDATE captured_receipts SET status = 'APPROVED', purchase_bill_id = ? WHERE id = ?").run(
        String(billRes.bill.id),
        cap.id
      );

      return NextResponse.json({ ok: true, bill: billRes.bill });
    }

    const amountFils = body.extractedAmount ? parseMoneyToFils(body.extractedAmount) : 0;
    const ref = body.extractedReference?.trim() || "";
    const dup = ref
      ? db
          .prepare(
            "SELECT id FROM purchase_bills WHERE company_id = ? AND LOWER(supplier_invoice_no) = LOWER(?)"
          )
          .get(body.companyId, ref)
      : undefined;

    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO captured_receipts (
        id, company_id, filename, image_data_url, extracted_supplier, extracted_date,
        extracted_amount_fils, extracted_reference, duplicate_warning, status, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_REVIEW', ?, ?)`
    ).run(
      id,
      body.companyId,
      body.filename || "receipt.png",
      body.imageDataUrl || "",
      body.extractedSupplier?.trim() || "",
      body.extractedDate || new Date().toISOString().slice(0, 10),
      amountFils,
      ref,
      dup ? 1 : 0,
      user.id,
      new Date().toISOString()
    );

    return NextResponse.json({ id, duplicateWarning: Boolean(dup) });
  } catch (err) {
    return handleApiError(err);
  }
}
