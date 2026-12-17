import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb, runInTransaction } from "@/db/connection";
import { ForbiddenError, hashPassword } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";
import type { UserRole } from "@/lib/types";

export async function GET() {
  try {
    const user = await requireApiUser();
    if (user.role !== "OWNER") {
      throw new ForbiddenError("Only the Owner can manage users and permissions");
    }

    const db = getDb();
    const users = db
      .prepare(
        `SELECT id, username, full_name, email, role, is_active, token_version,
                can_create_invoices, can_view_issued_invoices, can_view_sales_profit,
                can_record_purchases_expenses, can_manage_payroll, can_post_payments, can_view_balances,
                created_at, updated_at
         FROM users ORDER BY role ASC, full_name ASC`
      )
      .all() as Array<Record<string, unknown> & { id: string }>;

    const assignments = db
      .prepare("SELECT user_id, company_id FROM user_company_assignments")
      .all() as Array<{ user_id: string; company_id: string }>;

    const enriched = users.map((u) => ({
      ...u,
      assigned_company_ids: assignments.filter((a) => a.user_id === u.id).map((a) => a.company_id),
    }));

    return NextResponse.json({ users: enriched });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (user.role !== "OWNER") {
      throw new ForbiddenError("Only the Owner can create users");
    }

    const body = (await req.json()) as {
      username: string;
      fullName: string;
      email?: string;
      password: string;
      role: UserRole;
      assignedCompanyIds: string[];
      canCreateInvoices?: boolean;
      canViewIssuedInvoices?: boolean;
      canViewSalesProfit?: boolean;
      canRecordPurchasesExpenses?: boolean;
      canManagePayroll?: boolean;
      canPostPayments?: boolean;
      canViewBalances?: boolean;
    };

    const username = body.username?.trim();
    const fullName = body.fullName?.trim();
    if (!username || !fullName || !body.password || body.password.length < 6) {
      return NextResponse.json(
        { error: "Username, full name, and password (min 6 chars) are required" },
        { status: 400 }
      );
    }

    const newId = crypto.randomUUID();
    const now = new Date().toISOString();

    runInTransaction((db) => {
      const dup = db.prepare("SELECT id FROM users WHERE LOWER(username) = LOWER(?)").get(username);
      if (dup) {
        throw new Error(`Username "${username}" already exists`);
      }

      const isStaff = body.role === "INVOICE_STAFF";
      const isOwner = body.role === "OWNER";

      db.prepare(
        `INSERT INTO users (
          id, username, full_name, email, password_hash, role, is_active, token_version,
          can_create_invoices, can_view_issued_invoices, can_view_sales_profit,
          can_record_purchases_expenses, can_manage_payroll, can_post_payments, can_view_balances,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        newId,
        username,
        fullName,
        body.email?.trim() || "",
        hashPassword(body.password),
        body.role,
        isStaff ? 1 : body.canCreateInvoices ? 1 : 0,
        isOwner || isStaff ? 1 : body.canViewIssuedInvoices ? 1 : 0,
        isOwner ? 1 : isStaff ? 0 : body.canViewSalesProfit ? 1 : 0,
        isOwner ? 1 : isStaff ? 0 : body.canRecordPurchasesExpenses ? 1 : 0,
        isOwner ? 1 : isStaff ? 0 : body.canManagePayroll ? 1 : 0,
        isOwner ? 1 : isStaff ? 0 : body.canPostPayments ? 1 : 0,
        isOwner ? 1 : isStaff ? 0 : body.canViewBalances ? 1 : 0,
        now,
        now
      );

      if (!isOwner && Array.isArray(body.assignedCompanyIds)) {
        const insAssign = db.prepare(
          "INSERT INTO user_company_assignments (user_id, company_id) VALUES (?, ?)"
        );
        for (const cid of body.assignedCompanyIds) {
          insAssign.run(newId, cid);
        }
      }

      writeAuditLog({
        userId: user.id,
        userName: user.full_name,
        action: "CREATE_USER",
        affectedRecord: `user:${username}`,
        result: "SUCCESS",
        approverName: user.full_name,
        details: `Role ${body.role}`,
      });
    });

    return NextResponse.json({ id: newId, username });
  } catch (err) {
    return handleApiError(err);
  }
}
