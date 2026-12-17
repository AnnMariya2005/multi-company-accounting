import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb, runInTransaction } from "@/db/connection";
import { assertCompanyAccess, canCreateInvoices, canViewBalances, ForbiddenError } from "@/lib/auth";
import { parseMoneyToFils } from "@/lib/money";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function GET(req: NextRequest) {
  try {
    const user = await requireApiUser();
    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get("companyId") || user.assigned_company_ids[0];
    assertCompanyAccess(user, companyId);

    const db = getDb();

    if (user.role === "INVOICE_STAFF") {
      // Basic billing details only; NEVER expose balances or financial totals
      const customers = db
        .prepare(
          `SELECT c.id, c.name, c.contact_person, c.phone, c.email, c.address, c.is_hotel,
                  cc.default_rate_method, cc.default_rate_fils
           FROM company_customers cc
           JOIN customers c ON c.id = cc.customer_id
           WHERE cc.company_id = ?
           ORDER BY c.name ASC`
        )
        .all(companyId) as Array<Record<string, unknown>>;
      return NextResponse.json({ customers });
    }

    if (!canViewBalances(user) && !canCreateInvoices(user) && user.role !== "OWNER") {
      throw new ForbiddenError("You do not have permission to view customers");
    }

    const customers = db
      .prepare(
        `SELECT c.id, c.name, c.contact_person, c.phone, c.email, c.address, c.is_hotel,
                cc.opening_balance_fils, cc.default_rate_method, cc.default_rate_fils,
                COALESCE((
                  SELECT SUM(i.total_fils) FROM invoices i
                  WHERE i.company_id = cc.company_id AND i.customer_id = c.id
                    AND i.status IN ('Unpaid','Partially Paid','Paid')
                ), 0) AS total_billed_fils,
                COALESCE((
                  SELECT SUM(r.amount_fils) FROM customer_receipts r
                  WHERE r.company_id = cc.company_id AND r.customer_id = c.id
                ), 0) AS total_paid_fils
         FROM company_customers cc
         JOIN customers c ON c.id = cc.customer_id
         WHERE cc.company_id = ?
         ORDER BY c.name ASC`
      )
      .all(companyId) as Array<
      Record<string, unknown> & {
        opening_balance_fils: number;
        total_billed_fils: number;
        total_paid_fils: number;
      }
    >;

    const enriched = customers.map((c) => ({
      ...c,
      balance_fils: c.opening_balance_fils + c.total_billed_fils - c.total_paid_fils,
    }));

    return NextResponse.json({ customers: enriched });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (user.role === "INVOICE_STAFF") {
      throw new ForbiddenError("Only Owner or Accounts users can add customers");
    }
    const body = (await req.json()) as {
      companyId: string;
      name: string;
      contactPerson?: string;
      phone?: string;
      email?: string;
      address?: string;
      isHotel?: boolean;
      openingBalance?: string | number;
      defaultRateMethod?: string;
      defaultRate?: string | number;
    };
    assertCompanyAccess(user, body.companyId);

    const name = body.name?.trim();
    if (!name) {
      return NextResponse.json({ error: "Customer name is required" }, { status: 400 });
    }

    const openingFils = body.openingBalance ? parseMoneyToFils(body.openingBalance) : 0;
    const defaultRateFils = body.defaultRate ? parseMoneyToFils(body.defaultRate) : 0;

    const result = runInTransaction((db) => {
      const now = new Date().toISOString();
      // Reuse existing customer profile if exact name exists (so multi-company parties stay clean yet isolated)
      let existing = db
        .prepare("SELECT id FROM customers WHERE LOWER(name) = LOWER(?)")
        .get(name) as { id: string } | undefined;

      let customerId: string;
      if (!existing) {
        customerId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO customers (id, name, contact_person, phone, email, address, is_hotel, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          customerId,
          name,
          body.contactPerson?.trim() || "",
          body.phone?.trim() || "",
          body.email?.trim() || "",
          body.address?.trim() || "",
          body.isHotel ? 1 : 0,
          now
        );
      } else {
        customerId = existing.id;
      }

      const linkExists = db
        .prepare("SELECT id FROM company_customers WHERE company_id = ? AND customer_id = ?")
        .get(body.companyId, customerId);
      if (linkExists) {
        throw new Error("Customer already exists in this company");
      }

      db.prepare(
        `INSERT INTO company_customers (
          id, company_id, customer_id, opening_balance_fils, default_rate_method, default_rate_fils, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        body.companyId,
        customerId,
        openingFils,
        body.defaultRateMethod || null,
        defaultRateFils,
        now
      );

      return { id: customerId, name };
    });

    return NextResponse.json({ customer: result });
  } catch (err) {
    return handleApiError(err);
  }
}
