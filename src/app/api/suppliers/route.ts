import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb, runInTransaction } from "@/db/connection";
import {
  assertCompanyAccess,
  canRecordPurchasesExpenses,
  canViewBalances,
  ForbiddenError,
} from "@/lib/auth";
import { parseMoneyToFils } from "@/lib/money";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function GET(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (
      user.role === "INVOICE_STAFF" ||
      (!canViewBalances(user) && !canRecordPurchasesExpenses(user))
    ) {
      throw new ForbiddenError("You do not have permission to view suppliers");
    }

    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get("companyId") || user.assigned_company_ids[0];
    assertCompanyAccess(user, companyId);

    const db = getDb();
    const suppliers = db
      .prepare(
        `SELECT s.id, s.name, s.contact_person, s.phone, s.email, s.address,
                cs.opening_balance_fils,
                COALESCE((
                  SELECT SUM(b.total_fils) FROM purchase_bills b
                  WHERE b.company_id = cs.company_id AND b.supplier_id = s.id
                ), 0) AS total_billed_fils,
                COALESCE((
                  SELECT SUM(sp.amount_fils) FROM supplier_payments sp
                  WHERE sp.company_id = cs.company_id AND sp.supplier_id = s.id
                ), 0) AS total_paid_fils
         FROM company_suppliers cs
         JOIN suppliers s ON s.id = cs.supplier_id
         WHERE cs.company_id = ?
         ORDER BY s.name ASC`
      )
      .all(companyId) as Array<
      Record<string, unknown> & {
        opening_balance_fils: number;
        total_billed_fils: number;
        total_paid_fils: number;
      }
    >;

    const enriched = suppliers.map((s) => ({
      ...s,
      balance_fils: s.opening_balance_fils + s.total_billed_fils - s.total_paid_fils,
    }));

    return NextResponse.json({ suppliers: enriched });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (user.role === "INVOICE_STAFF" || !canRecordPurchasesExpenses(user)) {
      throw new ForbiddenError("You do not have permission to add suppliers");
    }
    const body = (await req.json()) as {
      companyId: string;
      name: string;
      contactPerson?: string;
      phone?: string;
      email?: string;
      address?: string;
      openingBalance?: string | number;
    };
    assertCompanyAccess(user, body.companyId);

    const name = body.name?.trim();
    if (!name) {
      return NextResponse.json({ error: "Supplier name is required" }, { status: 400 });
    }
    const openingFils = body.openingBalance ? parseMoneyToFils(body.openingBalance) : 0;

    const result = runInTransaction((db) => {
      const now = new Date().toISOString();
      const existing = db
        .prepare("SELECT id FROM suppliers WHERE LOWER(name) = LOWER(?)")
        .get(name) as { id: string } | undefined;

      let supplierId: string;
      if (!existing) {
        supplierId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO suppliers (id, name, contact_person, phone, email, address, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(
          supplierId,
          name,
          body.contactPerson?.trim() || "",
          body.phone?.trim() || "",
          body.email?.trim() || "",
          body.address?.trim() || "",
          now
        );
      } else {
        supplierId = existing.id;
      }

      const linkExists = db
        .prepare("SELECT id FROM company_suppliers WHERE company_id = ? AND supplier_id = ?")
        .get(body.companyId, supplierId);
      if (linkExists) {
        throw new Error("Supplier already exists in this company");
      }

      db.prepare(
        `INSERT INTO company_suppliers (id, company_id, supplier_id, opening_balance_fils, created_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), body.companyId, supplierId, openingFils, now);

      return { id: supplierId, name };
    });

    return NextResponse.json({ supplier: result });
  } catch (err) {
    return handleApiError(err);
  }
}
