
import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb, runInTransaction } from "@/db/connection";
import { ForbiddenError } from "@/lib/auth";
import {
  extractLast4,
  parseMoneyToFils,
  parseQuantityToMilli,
} from "@/lib/money";
import { ValidationError } from "@/lib/accounting";
import { writeAuditLog } from "@/lib/audit";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function GET() {
  try {
    const user = await requireApiUser();

    if (user.role !== "OWNER") {
      throw new ForbiddenError("Only the Owner can access system settings");
    }

    const db = getDb();

    const companies = db
      .prepare("SELECT * FROM companies ORDER BY rowid")
      .all();

    const bankAccounts = db
      .prepare(
        "SELECT * FROM bank_accounts ORDER BY company_id, is_default DESC"
      )
      .all();

    const expenseCategories = db
      .prepare(
        "SELECT * FROM expense_categories ORDER BY sort_order ASC, name ASC"
      )
      .all();

    const hotelContracts = db
      .prepare(
        `SELECT hc.*, c.name AS customer_name
         FROM hotel_contracts hc
         JOIN customers c ON c.id = hc.customer_id
         ORDER BY c.name`
      )
      .all();

    const hotelAttendance = db
      .prepare(
        `SELECT ha.*, c.name AS customer_name
         FROM hotel_attendance ha
         JOIN customers c ON c.id = ha.customer_id
         ORDER BY ha.service_month DESC, c.name`
      )
      .all();

    const recurringAgreements = db
      .prepare(
        `SELECT ra.*, ec.name AS category_name
         FROM recurring_agreements ra
         JOIN expense_categories ec ON ec.id = ra.category_id`
      )
      .all();

    return NextResponse.json({
      companies,
      bankAccounts,
      expenseCategories,
      hotelContracts,
      hotelAttendance,
      recurringAgreements,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await requireApiUser();

    if (user.role !== "OWNER") {
      throw new ForbiddenError("Only the Owner can modify settings");
    }

    const body = (await req.json()) as {
      action:
        | "update_company"
        | "upsert_bank"
        | "upsert_category"
        | "upsert_hotel_contract"
        | "upsert_hotel_attendance"
        | "upsert_recurring_agreement";
      payload: Record<string, unknown>;
    };

    const now = new Date().toISOString();

    runInTransaction((db) => {
      const p = body.payload;

      if (body.action === "update_company") {
        db.prepare(
          `UPDATE companies SET
            name = ?, activity = ?, billing_mode = ?, currency = ?,
            azim_rate_method = ?, print_bank_on_invoice = ?,
            stock_cost_policy = ?, invoice_correction_policy = ?,
            updated_at = ?
           WHERE id = ?`
        ).run(
          String(p.name).trim(),
          String(p.activity).trim(),
          String(p.billing_mode),
          String(p.currency || "QAR").trim().toUpperCase(),
          String(p.azim_rate_method || "headcount"),
          p.print_bank_on_invoice ? 1 : 0,
          String(p.stock_cost_policy || "linked_purchase_expense"),
          String(p.invoice_correction_policy || "owner_approval_edit"),
          now,
          String(p.id)
        );
      } else if (body.action === "upsert_bank") {
        const identifier = String(p.account_identifier || "").trim();
        const bankName = String(p.bank_name || "").trim();
        const accountHolder = String(p.account_holder || "").trim();

        if (!bankName || !accountHolder || !identifier) {
          throw new ValidationError(
            "Bank name, verified account holder and account identifier are required."
          );
        }

        if (!p.id) {
          const company = db
            .prepare("SELECT id FROM companies WHERE id = ?")
            .get(String(p.company_id || ""));

          if (!company) {
            throw new ValidationError(
              "Select a valid company for this bank account."
            );
          }
        }

        const existingBank = p.id
          ? (db
              .prepare("SELECT company_id FROM bank_accounts WHERE id = ?")
              .get(String(p.id)) as
              | { company_id: string }
              | undefined)
          : undefined;

        if (p.id && !existingBank) {
          throw new ValidationError("Bank account was not found.");
        }

        const companyId = existingBank?.company_id || String(p.company_id);

        const isActive = !(
          p.is_active === false || p.is_active === 0
        );

        if (p.is_default && !isActive) {
          throw new ValidationError(
            "An inactive bank account cannot be the default receiving account."
          );
        }

        if (p.is_default) {
          db.prepare(
            "UPDATE bank_accounts SET is_default = 0 WHERE company_id = ?"
          ).run(companyId);
        }

        const last4 = extractLast4(identifier);
        const openingFils = parseMoneyToFils(
          String(p.opening_balance ?? "0")
        );

        if (p.id) {
          db.prepare(
            `UPDATE bank_accounts SET
              bank_name = ?, account_holder = ?, account_identifier = ?,
              last4 = ?, opening_balance_fils = ?, is_default = ?,
              is_active = ?, updated_at = ?
             WHERE id = ?`
          ).run(
            bankName,
            accountHolder,
            identifier,
            last4,
            openingFils,
            p.is_default ? 1 : 0,
            isActive ? 1 : 0,
            now,
            String(p.id)
          );
        } else {
          db.prepare(
            `INSERT INTO bank_accounts (
              id, company_id, bank_name, account_holder,
              account_identifier, last4, opening_balance_fils,
              is_default, is_active, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
          ).run(
            crypto.randomUUID(),
            String(p.company_id),
            bankName,
            accountHolder,
            identifier,
            last4,
            openingFils,
            p.is_default ? 1 : 0,
            now,
            now
          );
        }
      } else if (body.action === "upsert_category") {
        if (p.id) {
          // Rename without losing past records!
          db.prepare(
            `UPDATE expense_categories
             SET group_name = ?, name = ?, requires_description = ?
             WHERE id = ?`
          ).run(
            String(p.group_name).trim(),
            String(p.name).trim(),
            p.requires_description ? 1 : 0,
            String(p.id)
          );
        } else {
          db.prepare(
            `INSERT INTO expense_categories (
              id, group_name, name, requires_description,
              is_active, sort_order
            ) VALUES (?, ?, ?, ?, 1, 99)`
          ).run(
            `cat_${crypto.randomUUID().slice(0, 8)}`,
            String(p.group_name).trim(),
            String(p.name).trim(),
            p.requires_description ? 1 : 0
          );
        }
      } else if (body.action === "upsert_hotel_contract") {
        const rateFils = parseMoneyToFils(String(p.rate));

        db.prepare(
          `INSERT INTO hotel_contracts (
            id, company_id, customer_id, rate_method,
            rate_fils, billing_day, is_active
          )
          VALUES (?, 'azim', ?, ?, ?, ?, 1)
          ON CONFLICT(company_id, customer_id) DO UPDATE SET
            rate_method = excluded.rate_method,
            rate_fils = excluded.rate_fils,
            billing_day = excluded.billing_day,
            is_active = 1`
        ).run(
          crypto.randomUUID(),
          String(p.customer_id),
          String(p.rate_method || "headcount"),
          rateFils,
          Number(p.billing_day || 1)
        );
      } else if (body.action === "upsert_hotel_attendance") {
        const unitsMilli = parseQuantityToMilli(
          String(p.approved_units)
        );

        db.prepare(
          `INSERT INTO hotel_attendance (
            id, company_id, customer_id, service_month,
            approved_units_milli, is_approved, confirmed_by
          )
          VALUES (?, 'azim', ?, ?, ?, 1, ?)
          ON CONFLICT(company_id, customer_id, service_month) DO UPDATE SET
            approved_units_milli = excluded.approved_units_milli,
            is_approved = 1,
            confirmed_by = excluded.confirmed_by`
        ).run(
          crypto.randomUUID(),
          String(p.customer_id),
          String(p.service_month),
          unitsMilli,
          user.full_name
        );
      } else if (body.action === "upsert_recurring_agreement") {
        const amountFils = parseMoneyToFils(
          String(p.amount || "0")
        );

        const agreementIsActive = !(
          p.is_active === false || p.is_active === 0
        );

        if (p.id) {
          db.prepare(
            `UPDATE recurring_agreements SET
              kind = ?, category_id = ?, payee_name = ?,
              amount_fils = ?, is_active = ?
             WHERE id = ?`
          ).run(
            String(p.kind),
            String(p.category_id),
            String(p.payee_name).trim(),
            amountFils,
            agreementIsActive ? 1 : 0,
            String(p.id)
          );
        } else {
          db.prepare(
            `INSERT INTO recurring_agreements (
              id, company_id, kind, category_id, payee_name,
              amount_fils, day_of_month, payment_source, is_active
            )
            VALUES (?, ?, ?, ?, ?, ?, 1, 'Bank', 1)`
          ).run(
            crypto.randomUUID(),
            String(p.company_id || "azim"),
            String(p.kind || "RENT"),
            String(p.category_id),
            String(p.payee_name).trim(),
            amountFils
          );
        }
      }

      writeAuditLog({
        userId: user.id,
        userName: user.full_name,
        action: `SETTINGS_${body.action.toUpperCase()}`,
        affectedRecord: String(
          p.id || p.customer_id || "settings"
        ),
        result: "SUCCESS",
        approverName: user.full_name,
      });
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
