import crypto from "node:crypto";
import { getDb, runInTransaction } from "@/db/connection";
import { createExpense, createInvoice, createSalarySheet, getDashboardKpis } from "./accounting";
import type { AuthUser, StaffType } from "./types";

export interface AutomationRunResult {
  automationId: string;
  status: "SUCCESS" | "WARNING" | "FAILED";
  summary: string;
  itemsCreated: number;
  itemsFlagged: number;
  details: string[];
}

function logAutomationRun(res: AutomationRunResult, errorMessage = ""): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO automation_runs (
      id, automation_id, started_at, finished_at, status, summary, items_created, items_flagged, error_message
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    res.automationId,
    now,
    now,
    res.status,
    res.summary,
    res.itemsCreated,
    res.itemsFlagged,
    errorMessage
  );
  db.prepare(
    `UPDATE automations_config SET last_run_at = ?, last_status = ?, last_message = ? WHERE id = ?`
  ).run(now, res.status, res.summary, res.automationId);
}

/**
 * 1. AZIM Monthly Hotel Invoice Drafts
 * Never copies last month's headcount without approved attendance.
 * Idempotent via automation_key (`azim_hotel_draft:${customer_id}:${serviceMonth}`).
 */
export function runAzimMonthlyBilling(
  actor: AuthUser,
  options?: { serviceMonth?: string; runDate?: string; force?: boolean }
): AutomationRunResult {
  const db = getDb();
  const config = db
    .prepare("SELECT * FROM automations_config WHERE id = 'azim_monthly_billing'")
    .get() as { is_enabled: number } | undefined;

  if (!config || (config.is_enabled !== 1 && !options?.force)) {
    return {
      automationId: "azim_monthly_billing",
      status: "WARNING",
      summary: "Automation is paused",
      itemsCreated: 0,
      itemsFlagged: 0,
      details: [],
    };
  }

  const today = options?.runDate || new Date().toISOString().slice(0, 10);
  const serviceMonth = options?.serviceMonth || today.slice(0, 7);
  const contracts = db
    .prepare(
      `SELECT hc.*, c.name AS customer_name
       FROM hotel_contracts hc
       JOIN customers c ON c.id = hc.customer_id
       WHERE hc.company_id = 'azim' AND hc.is_active = 1`
    )
    .all() as Array<{
    id: string;
    company_id: string;
    customer_id: string;
    customer_name: string;
    rate_method: "headcount" | "shifts" | "hours";
    rate_fils: number;
    billing_day: number;
  }>;

  let created = 0;
  let flagged = 0;
  const details: string[] = [];

  // Use a temporary system actor permission wrapper for draft creation only
  const draftActor: AuthUser = { ...actor, role: "OWNER", can_create_invoices: true };

  for (const contract of contracts) {
    const att = db
      .prepare(
        `SELECT * FROM hotel_attendance
         WHERE company_id = 'azim' AND customer_id = ? AND service_month = ?`
      )
      .get(contract.customer_id, serviceMonth) as
      | { approved_units_milli: number; is_approved: number }
      | undefined;

    if (!att || att.is_approved !== 1) {
      flagged++;
      details.push(`Flagged ${contract.customer_name} (${serviceMonth}): Missing or unapproved attendance`);
      continue;
    }

    const autoKey = `azim_hotel_draft:${contract.customer_id}:${serviceMonth}`;
    const res = createInvoice(draftActor, {
      companyId: "azim",
      customerId: contract.customer_id,
      invoiceType: "hotel_service",
      issueDate: today,
      serviceMonth,
      rateMethod: contract.rate_method,
      notes: `Auto-generated monthly hotel draft (${serviceMonth}). Requires authorized review before issuing.`,
      action: "draft",
      automationKey: autoKey,
      lines: [
        {
          description: `Monthly cleaning staff supply (${serviceMonth}) - ${contract.customer_name}`,
          quantityMilli: att.approved_units_milli,
          unitLabel: contract.rate_method === "headcount" ? "cleaners" : contract.rate_method,
          unitPriceFils: contract.rate_fils,
        },
      ],
    });

    if (!res.duplicatePrevented) {
      created++;
      details.push(`Created draft for ${contract.customer_name} (${serviceMonth})`);
    } else {
      details.push(`Skipped duplicate draft for ${contract.customer_name} (${serviceMonth})`);
    }
  }

  const result: AutomationRunResult = {
    automationId: "azim_monthly_billing",
    status: flagged > 0 ? "WARNING" : "SUCCESS",
    summary: `Month ${serviceMonth}: ${created} draft(s) created, ${flagged} missing-input flag(s)`,
    itemsCreated: created,
    itemsFlagged: flagged,
    details,
  };
  logAutomationRun(result);
  return result;
}

/**
 * 2. Collections & Supplier Reminders
 * Internal reminders at -3 days before due, on due date, and +7 days after.
 * Stops automatically when balance reaches 0; flags missing due dates.
 */
export function runCollectionsAndSupplierReminders(options?: {
  today?: string;
  force?: boolean;
}): AutomationRunResult {
  const db = getDb();
  const config = db
    .prepare("SELECT * FROM automations_config WHERE id = 'collections_reminders'")
    .get() as { is_enabled: number } | undefined;

  if (!config || (config.is_enabled !== 1 && !options?.force)) {
    return {
      automationId: "collections_reminders",
      status: "WARNING",
      summary: "Automation is paused",
      itemsCreated: 0,
      itemsFlagged: 0,
      details: [],
    };
  }

  const todayStr = options?.today || new Date().toISOString().slice(0, 10);
  const todayMs = new Date(`${todayStr}T00:00:00Z`).getTime();
  const now = new Date().toISOString();

  let created = 0;
  let flagged = 0;
  const details: string[] = [];

  runInTransaction((tx) => {
    const upsertReminder = tx.prepare(
      `INSERT INTO internal_reminders (
        id, company_id, item_type, item_id, item_number, party_name, due_date, milestone, remaining_fils, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)
      ON CONFLICT(item_type, item_id, milestone) DO UPDATE SET
        remaining_fils = excluded.remaining_fils,
        status = 'ACTIVE',
        resolved_at = NULL`
    );

    // Check invoices
    const invoices = tx
      .prepare(
        `SELECT i.id, i.company_id, i.invoice_number, i.due_date, i.total_fils, i.paid_fils, c.name AS party_name
         FROM invoices i
         JOIN customers c ON c.id = i.customer_id
         WHERE i.status IN ('Unpaid', 'Partially Paid')`
      )
      .all() as Array<{
      id: string;
      company_id: string;
      invoice_number: string;
      due_date: string | null;
      total_fils: number;
      paid_fils: number;
      party_name: string;
    }>;

    for (const inv of invoices) {
      const rem = inv.total_fils - inv.paid_fils;
      if (rem <= 0) {
        tx.prepare(
          `UPDATE internal_reminders SET status = 'RESOLVED', remaining_fils = 0, resolved_at = ?
           WHERE item_type = 'INVOICE' AND item_id = ?`
        ).run(now, inv.id);
        continue;
      }
      if (!inv.due_date) {
        flagged++;
        upsertReminder.run(
          crypto.randomUUID(),
          inv.company_id,
          "INVOICE",
          inv.id,
          inv.invoice_number,
          inv.party_name,
          null,
          "MISSING_DUE_DATE",
          rem,
          now
        );
        details.push(`Invoice ${inv.invoice_number} missing due date`);
        continue;
      }
      const dueMs = new Date(`${inv.due_date}T00:00:00Z`).getTime();
      const diffDays = Math.round((dueMs - todayMs) / (1000 * 60 * 60 * 24));
      let milestone: string | null = null;
      if (diffDays === 3) milestone = "BEFORE_3D";
      else if (diffDays === 0) milestone = "ON_DUE";
      else if (diffDays <= -7) milestone = "OVERDUE_7D";

      if (milestone) {
        const res = upsertReminder.run(
          crypto.randomUUID(),
          inv.company_id,
          "INVOICE",
          inv.id,
          inv.invoice_number,
          inv.party_name,
          inv.due_date,
          milestone,
          rem,
          now
        );
        if (res.changes > 0) created++;
        details.push(`Invoice ${inv.invoice_number} (${milestone}) remaining ${rem} fils`);
      }
    }

    // Check supplier bills
    const bills = tx
      .prepare(
        `SELECT b.id, b.company_id, b.supplier_invoice_no, b.due_date, b.total_fils, b.paid_fils, s.name AS party_name
         FROM purchase_bills b
         JOIN suppliers s ON s.id = b.supplier_id
         WHERE b.status IN ('Unpaid', 'Partially Paid')`
      )
      .all() as Array<{
      id: string;
      company_id: string;
      supplier_invoice_no: string;
      due_date: string | null;
      total_fils: number;
      paid_fils: number;
      party_name: string;
    }>;

    for (const bill of bills) {
      const rem = bill.total_fils - bill.paid_fils;
      if (rem <= 0) {
        tx.prepare(
          `UPDATE internal_reminders SET status = 'RESOLVED', remaining_fils = 0, resolved_at = ?
           WHERE item_type = 'PURCHASE_BILL' AND item_id = ?`
        ).run(now, bill.id);
        continue;
      }
      if (!bill.due_date) {
        flagged++;
        upsertReminder.run(
          crypto.randomUUID(),
          bill.company_id,
          "PURCHASE_BILL",
          bill.id,
          bill.supplier_invoice_no,
          bill.party_name,
          null,
          "MISSING_DUE_DATE",
          rem,
          now
        );
        details.push(`Supplier bill ${bill.supplier_invoice_no} missing due date`);
        continue;
      }
      const dueMs = new Date(`${bill.due_date}T00:00:00Z`).getTime();
      const diffDays = Math.round((dueMs - todayMs) / (1000 * 60 * 60 * 24));
      let milestone: string | null = null;
      if (diffDays === 3) milestone = "BEFORE_3D";
      else if (diffDays === 0) milestone = "ON_DUE";
      else if (diffDays <= -7) milestone = "OVERDUE_7D";

      if (milestone) {
        const res = upsertReminder.run(
          crypto.randomUUID(),
          bill.company_id,
          "PURCHASE_BILL",
          bill.id,
          bill.supplier_invoice_no,
          bill.party_name,
          bill.due_date,
          milestone,
          rem,
          now
        );
        if (res.changes > 0) created++;
        details.push(`Bill ${bill.supplier_invoice_no} (${milestone}) remaining ${rem} fils`);
      }
    }
  });

  const result: AutomationRunResult = {
    automationId: "collections_reminders",
    status: flagged > 0 ? "WARNING" : "SUCCESS",
    summary: `Checked receivables & payables: ${created} reminder update(s), ${flagged} missing due date(s)`,
    itemsCreated: created,
    itemsFlagged: flagged,
    details,
  };
  logAutomationRun(result);
  return result;
}

/**
 * 3. Recurring Costs & Payroll Drafts
 */
export function runRecurringCostsAndPayrollDrafts(
  actor: AuthUser,
  options?: { targetMonth?: string; force?: boolean }
): AutomationRunResult {
  const db = getDb();
  const config = db
    .prepare("SELECT * FROM automations_config WHERE id = 'recurring_costs_payroll'")
    .get() as { is_enabled: number } | undefined;

  if (!config || (config.is_enabled !== 1 && !options?.force)) {
    return {
      automationId: "recurring_costs_payroll",
      status: "WARNING",
      summary: "Automation is paused",
      itemsCreated: 0,
      itemsFlagged: 0,
      details: [],
    };
  }

  const targetMonth = options?.targetMonth || new Date().toISOString().slice(0, 7);
  const draftDate = `${targetMonth}-01`;
  let created = 0;
  let flagged = 0;
  const details: string[] = [];

  const adminActor: AuthUser = {
    ...actor,
    role: "OWNER",
    can_record_purchases_expenses: true,
    can_manage_payroll: true,
  };

  const agreements = db
    .prepare("SELECT * FROM recurring_agreements WHERE is_active = 1")
    .all() as Array<{
    id: string;
    company_id: string;
    kind: "RENT" | "VARIABLE_UTILITY";
    category_id: string;
    payee_name: string;
    amount_fils: number;
    payment_source: "Bank" | "Petty Cash" | "Other";
    bank_account_id: string | null;
  }>;

  for (const ag of agreements) {
    if (ag.kind === "RENT" && ag.amount_fils > 0) {
      const res = createExpense(adminActor, {
        companyId: ag.company_id,
        expenseDate: draftDate,
        expenseMonth: targetMonth,
        categoryId: ag.category_id,
        amountFils: ag.amount_fils,
        supplierOrPayee: ag.payee_name,
        receiptReference: `RENT-${targetMonth}`,
        notes: `Recurring rent draft for ${targetMonth} (requires approval before posting)`,
        paymentSource: ag.payment_source,
        bankAccountId: ag.bank_account_id,
        status: "Draft",
        automationKey: `recurring_rent:${ag.id}:${targetMonth}`,
      });
      if (!res.duplicatePrevented) {
        created++;
        details.push(`Created rent draft for ${ag.payee_name} (${targetMonth})`);
      }
    } else if (ag.kind === "VARIABLE_UTILITY") {
      // Check if already entered for period
      const existing = db
        .prepare(
          `SELECT id FROM expenses WHERE company_id = ? AND category_id = ? AND expense_month = ? AND LOWER(supplier_or_payee) = LOWER(?)`
        )
        .get(ag.company_id, ag.category_id, targetMonth, ag.payee_name);
      if (!existing) {
        flagged++;
        details.push(`Reminder: Enter variable cost for ${ag.payee_name} (${targetMonth})`);
      }
    }
  }

  // Prepare separate AZIM salary drafts from prior approved sheet templates if missing for targetMonth
  const priorStaff = db
    .prepare(
      `SELECT DISTINCT staff_type, worker_name, worker_code, agency_name, hotel_site, agreed_pay_fils
       FROM salary_sheets WHERE company_id = 'azim' AND salary_month < ?`
    )
    .all(targetMonth) as Array<{
    staff_type: StaffType;
    worker_name: string;
    worker_code: string;
    agency_name: string;
    hotel_site: string;
    agreed_pay_fils: number;
  }>;

  const seenWorker = new Set<string>();
  for (const w of priorStaff) {
    const dedupeKey = `${w.staff_type}:${w.worker_name.toLowerCase()}`;
    if (seenWorker.has(dedupeKey)) {
      flagged++;
      details.push(`Flagged duplicate worker in roster: ${w.worker_name}`);
      continue;
    }
    seenWorker.add(dedupeKey);

    const existingMonth = db
      .prepare(
        `SELECT id FROM salary_sheets WHERE company_id = 'azim' AND salary_month = ? AND staff_type = ? AND LOWER(worker_name) = LOWER(?)`
      )
      .get(targetMonth, w.staff_type, w.worker_name);
    if (!existingMonth) {
      const res = createSalarySheet(adminActor, {
        companyId: "azim",
        salaryMonth: targetMonth,
        staffType: w.staff_type,
        workerName: w.worker_name,
        workerCode: w.worker_code,
        agencyName: w.agency_name,
        hotelSite: w.hotel_site,
        agreedPayFils: w.agreed_pay_fils,
        adjustmentsFils: 0,
        status: "Draft",
        notes: `Draft salary prepared for ${targetMonth} - verify attendance before approval`,
        automationKey: `salary_draft:${w.staff_type}:${w.worker_name.toLowerCase()}:${targetMonth}`,
      });
      if (!res.duplicatePrevented) {
        created++;
      }
    }
  }

  const result: AutomationRunResult = {
    automationId: "recurring_costs_payroll",
    status: flagged > 0 ? "WARNING" : "SUCCESS",
    summary: `Month ${targetMonth}: ${created} draft(s) prepared, ${flagged} attention item(s)`,
    itemsCreated: created,
    itemsFlagged: flagged,
    details,
  };
  logAutomationRun(result);
  return result;
}

/**
 * 4. Owner's Daily Summary
 */
export function runOwnerDailySummary(options?: { summaryDate?: string; force?: boolean }): AutomationRunResult {
  const db = getDb();
  const config = db
    .prepare("SELECT * FROM automations_config WHERE id = 'owner_daily_summary'")
    .get() as { is_enabled: number } | undefined;

  if (!config || (config.is_enabled !== 1 && !options?.force)) {
    return {
      automationId: "owner_daily_summary",
      status: "WARNING",
      summary: "Automation is paused",
      itemsCreated: 0,
      itemsFlagged: 0,
      details: [],
    };
  }

  const summaryDate = options?.summaryDate || new Date().toISOString().slice(0, 10);
  const now = new Date().toISOString();
  const companies = db.prepare("SELECT id, name FROM companies ORDER BY rowid").all() as Array<{
    id: string;
    name: string;
  }>;

  let refreshed = 0;
  const details: string[] = [];

  for (const c of companies) {
    try {
      const kpis = getDashboardKpis(c.id, summaryDate, summaryDate);
      db.prepare(
        `INSERT INTO daily_summaries (
          company_id, summary_date, sales_fils, collections_fils, purchases_fils, expenses_fils,
          customers_owe_fils, suppliers_owe_fils, last_refreshed_at, last_error
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '')
        ON CONFLICT(company_id) DO UPDATE SET
          summary_date = excluded.summary_date,
          sales_fils = excluded.sales_fils,
          collections_fils = excluded.collections_fils,
          purchases_fils = excluded.purchases_fils,
          expenses_fils = excluded.expenses_fils,
          customers_owe_fils = excluded.customers_owe_fils,
          suppliers_owe_fils = excluded.suppliers_owe_fils,
          last_refreshed_at = excluded.last_refreshed_at,
          last_error = ''`
      ).run(
        c.id,
        summaryDate,
        kpis.sales_fils,
        kpis.customer_payments_received_fils,
        kpis.purchases_fils,
        kpis.other_expenses_incl_salaries_fils,
        kpis.customers_owe_us_fils,
        kpis.we_owe_suppliers_fils,
        now
      );
      refreshed++;
      details.push(`${c.name} summary refreshed for ${summaryDate}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unknown error";
      db.prepare(`UPDATE daily_summaries SET last_error = ? WHERE company_id = ?`).run(msg, c.id);
    }
  }

  const result: AutomationRunResult = {
    automationId: "owner_daily_summary",
    status: "SUCCESS",
    summary: `Refreshed daily summary cards for ${refreshed} companies (${summaryDate})`,
    itemsCreated: refreshed,
    itemsFlagged: 0,
    details,
  };
  logAutomationRun(result);
  return result;
}
