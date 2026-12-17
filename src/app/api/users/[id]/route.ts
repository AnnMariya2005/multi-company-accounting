import { NextRequest, NextResponse } from "next/server";
import { runInTransaction } from "@/db/connection";
import { ForbiddenError, hashPassword, revokeAllUserSessions } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireApiUser();
    if (user.role !== "OWNER") {
      throw new ForbiddenError("Only the Owner can update user permissions or revoke access");
    }

    const { id } = await context.params;
    const body = (await req.json()) as {
      isActive?: boolean;
      newPassword?: string;
      assignedCompanyIds?: string[];
      canCreateInvoices?: boolean;
      canViewIssuedInvoices?: boolean;
      canViewSalesProfit?: boolean;
      canRecordPurchasesExpenses?: boolean;
      canManagePayroll?: boolean;
      canPostPayments?: boolean;
      canViewBalances?: boolean;
    };

    if (id === user.id && body.isActive === false) {
      return NextResponse.json({ error: "Cannot revoke your own Owner account" }, { status: 400 });
    }

    runInTransaction((db) => {
      const target = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as
        | { id: string; username: string; role: string }
        | undefined;
      if (!target) {
        throw new Error("User not found");
      }

      const updates: string[] = ["updated_at = ?"];
      const params: Array<string | number> = [new Date().toISOString()];

      if (typeof body.isActive === "boolean") {
        updates.push("is_active = ?");
        params.push(body.isActive ? 1 : 0);
      }
      if (body.newPassword && body.newPassword.length >= 6) {
        updates.push("password_hash = ?");
        params.push(hashPassword(body.newPassword));
      }
      if (typeof body.canCreateInvoices === "boolean") {
        updates.push("can_create_invoices = ?");
        params.push(body.canCreateInvoices ? 1 : 0);
      }
      if (typeof body.canViewIssuedInvoices === "boolean") {
        updates.push("can_view_issued_invoices = ?");
        params.push(body.canViewIssuedInvoices ? 1 : 0);
      }
      if (typeof body.canViewSalesProfit === "boolean") {
        updates.push("can_view_sales_profit = ?");
        params.push(body.canViewSalesProfit ? 1 : 0);
      }
      if (typeof body.canRecordPurchasesExpenses === "boolean") {
        updates.push("can_record_purchases_expenses = ?");
        params.push(body.canRecordPurchasesExpenses ? 1 : 0);
      }
      if (typeof body.canManagePayroll === "boolean") {
        updates.push("can_manage_payroll = ?");
        params.push(body.canManagePayroll ? 1 : 0);
      }
      if (typeof body.canPostPayments === "boolean") {
        updates.push("can_post_payments = ?");
        params.push(body.canPostPayments ? 1 : 0);
      }
      if (typeof body.canViewBalances === "boolean") {
        updates.push("can_view_balances = ?");
        params.push(body.canViewBalances ? 1 : 0);
      }

      // Bump token_version immediately so active sessions reflect permission/revocation changes right away
      updates.push("token_version = token_version + 1");
      params.push(id);

      db.prepare(`UPDATE users SET ${updates.join(", ")} WHERE id = ?`).run(...params);

      if (Array.isArray(body.assignedCompanyIds) && target.role !== "OWNER") {
        db.prepare("DELETE FROM user_company_assignments WHERE user_id = ?").run(id);
        const ins = db.prepare("INSERT INTO user_company_assignments (user_id, company_id) VALUES (?, ?)");
        for (const cid of body.assignedCompanyIds) {
          ins.run(id, cid);
        }
      }

      if (body.isActive === false) {
        revokeAllUserSessions(id);
      } else {
        db.prepare(
          "UPDATE sessions SET token_version = (SELECT token_version FROM users WHERE id = ?) WHERE user_id = ?"
        ).run(id, id);
      }

      writeAuditLog({
        userId: user.id,
        userName: user.full_name,
        action: body.isActive === false ? "REVOKE_USER_ACCESS" : "UPDATE_USER_PERMISSIONS",
        affectedRecord: `user:${target.username}`,
        result: "SUCCESS",
        approverName: user.full_name,
      });
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
