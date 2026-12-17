import crypto from "node:crypto";
import { getDb, runInTransaction } from "@/db/connection";
import {
  assertCompanyAccess,
  canCreateInvoices,
  canManagePayroll,
  canPostPayments,
  canRecordPurchasesExpenses,
  ForbiddenError,
} from "./auth";
import { writeAuditLog } from "./audit";
import { multiplyQtyMilliByUnitFils } from "./money";
import type { AuthUser, DashboardKpis, PaymentSource, RateMethod, StaffType } from "./types";

export class ValidationError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
  }
}

export class ConflictError extends Error {
  status = 409;
  constructor(message: string) {
    super(message);
  }
}

export interface InvoiceLineInput {
  description: string;
  quantityMilli: number;
  unitLabel?: string;
  unitPriceFils: number;
}

export interface CreateInvoiceInput {
  companyId: string;
  customerId: string;
  invoiceNumber?: string;
  invoiceType: "product" | "hotel_service";
  issueDate: string;
  dueDate?: string | null;
  serviceMonth?: string | null;
  rateMethod?: RateMethod | null;
  notes?: string;
  action: "draft" | "issue";
  idempotencyKey?: string;
  automationKey?: string;
  lines: InvoiceLineInput[];
}

export function createInvoice(user: AuthUser, input: CreateInvoiceInput) {
  if (!canCreateInvoices(user)) {
    writeAuditLog({
      userId: user.id,
      userName: user.full_name,
      companyId: input.companyId,
      action: "CREATE_INVOICE",
      affectedRecord: "invoice",
      result: "DENIED",
      details: "User lacks invoice creation permission",
    });
    throw new ForbiddenError("You are not authorized to create invoices");
  }
  assertCompanyAccess(user, input.companyId);

  if (!input.lines || input.lines.length === 0) {
    throw new ValidationError("At least one invoice line item is required");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.issueDate)) {
    throw new ValidationError("Valid issue date (YYYY-MM-DD) is required");
  }
  if (input.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)) {
    throw new ValidationError("Valid due date (YYYY-MM-DD) is required");
  }
  if (input.invoiceType === "hotel_service" && !input.serviceMonth) {
    throw new ValidationError("Service month (YYYY-MM) is required for hotel service invoices");
  }

  return runInTransaction((db) => {
    if (input.idempotencyKey) {
      const existing = db
        .prepare("SELECT * FROM invoices WHERE company_id = ? AND idempotency_key = ?")
        .get(input.companyId, input.idempotencyKey) as Record<string, unknown> | undefined;
      if (existing) {
        return { invoice: existing, duplicatePrevented: true };
      }
    }
    if (input.automationKey) {
      const existingAuto = db
        .prepare("SELECT * FROM invoices WHERE company_id = ? AND automation_key = ?")
        .get(input.companyId, input.automationKey) as Record<string, unknown> | undefined;
      if (existingAuto) {
        return { invoice: existingAuto, duplicatePrevented: true };
      }
    }

    const company = db
      .prepare("SELECT * FROM companies WHERE id = ?")
      .get(input.companyId) as { id: string; invoice_prefix: string; next_invoice_seq: number } | undefined;
    if (!company) {
      throw new ValidationError("Selected company does not exist");
    }

    const customerLink = db
      .prepare("SELECT id FROM company_customers WHERE company_id = ? AND customer_id = ?")
      .get(input.companyId, input.customerId) as { id: string } | undefined;
    if (!customerLink) {
      throw new ValidationError("Customer is not registered under the selected company");
    }

    const computedLines = input.lines.map((line, index) => {
      const desc = line.description?.trim();
      if (!desc) throw new ValidationError(`Line ${index + 1}: description is required`);
      if (!Number.isInteger(line.quantityMilli) || line.quantityMilli <= 0) {
        throw new ValidationError(`Line ${index + 1}: quantity must be greater than zero`);
      }
      if (!Number.isInteger(line.unitPriceFils) || line.unitPriceFils < 0) {
        throw new ValidationError(`Line ${index + 1}: unit price must be non-negative`);
      }
      const lineTotalFils = multiplyQtyMilliByUnitFils(line.quantityMilli, line.unitPriceFils);
      return {
        id: crypto.randomUUID(),
        description: desc,
        quantityMilli: line.quantityMilli,
        unitLabel: line.unitLabel || (input.rateMethod === "headcount" ? "cleaners" : input.rateMethod || "unit"),
        unitPriceFils: line.unitPriceFils,
        lineTotalFils,
        sortOrder: index,
      };
    });

    const totalFils = computedLines.reduce((sum, l) => sum + l.lineTotalFils, 0);
    if (input.action === "issue" && totalFils <= 0) {
      throw new ValidationError("Issued invoice total must be greater than zero");
    }

    let invoiceNumber = input.invoiceNumber?.trim();
    if (!invoiceNumber) {
      const seq = company.next_invoice_seq;
      invoiceNumber = `${company.invoice_prefix}-${String(seq).padStart(4, "0")}`;
      db.prepare("UPDATE companies SET next_invoice_seq = next_invoice_seq + 1, updated_at = ? WHERE id = ?").run(
        new Date().toISOString(),
        company.id
      );
    } else {
      const dupNo = db
        .prepare("SELECT id FROM invoices WHERE company_id = ? AND invoice_number = ?")
        .get(input.companyId, invoiceNumber);
      if (dupNo) {
        throw new ConflictError(`Invoice number "${invoiceNumber}" already exists in this company`);
      }
    }

    const now = new Date().toISOString();
    const invoiceId = crypto.randomUUID();
    const status = input.action === "issue" ? "Unpaid" : "Draft";

    db.prepare(
      `INSERT INTO invoices (
        id, company_id, customer_id, invoice_number, invoice_type, issue_date, due_date,
        service_month, rate_method, status, total_fils, paid_fils, notes,
        idempotency_key, automation_key, created_by, issued_by, issued_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      invoiceId,
      input.companyId,
      input.customerId,
      invoiceNumber,
      input.invoiceType,
      input.issueDate,
      input.dueDate || null,
      input.serviceMonth || null,
      input.rateMethod || null,
      status,
      totalFils,
      input.notes?.trim() || "",
      input.idempotencyKey || null,
      input.automationKey || null,
      user.id,
      input.action === "issue" ? user.id : null,
      input.action === "issue" ? now : null,
      now,
      now
    );

    const insertLine = db.prepare(
      `INSERT INTO invoice_lines (
        id, invoice_id, description, quantity_milli, unit_label, unit_price_fils, line_total_fils, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const l of computedLines) {
      insertLine.run(
        l.id,
        invoiceId,
        l.description,
        l.quantityMilli,
        l.unitLabel,
        l.unitPriceFils,
        l.lineTotalFils,
        l.sortOrder
      );
    }

    const created = db.prepare("SELECT * FROM invoices WHERE id = ?").get(invoiceId) as Record<string, unknown>;

    writeAuditLog({
      userId: user.id,
      userName: user.full_name,
      companyId: input.companyId,
      invoiceNumber,
      action: input.action === "issue" ? "ISSUE_INVOICE" : "CREATE_INVOICE_DRAFT",
      affectedRecord: `invoice:${invoiceId}`,
      result: "SUCCESS",
      details: `Total ${totalFils} fils, status ${status}`,
    });

    return { invoice: created, duplicatePrevented: false };
  });
}

export function issueDraftInvoice(user: AuthUser, invoiceId: string) {
  if (!canCreateInvoices(user)) {
    throw new ForbiddenError("You are not authorized to issue invoices");
  }
  return runInTransaction((db) => {
    const inv = db.prepare("SELECT * FROM invoices WHERE id = ?").get(invoiceId) as
      | {
          id: string;
          company_id: string;
          invoice_number: string;
          status: string;
          total_fils: number;
          created_by: string;
        }
      | undefined;
    if (!inv) {
      throw new ValidationError("Invoice not found");
    }
    assertCompanyAccess(user, inv.company_id);
    if (user.role === "INVOICE_STAFF" && inv.created_by !== user.id) {
      throw new ForbiddenError("You can only issue your own draft invoices");
    }
    if (inv.status === "Unpaid" || inv.status === "Partially Paid" || inv.status === "Paid") {
      return { invoice: inv, alreadyIssued: true };
    }
    if (inv.status === "Void") {
      throw new ValidationError("Cannot issue a voided invoice");
    }
    if (inv.total_fils <= 0) {
      throw new ValidationError("Invoice total must be greater than zero before issuing");
    }
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE invoices SET status = 'Unpaid', issued_by = ?, issued_at = ?, updated_at = ? WHERE id = ?`
    ).run(user.id, now, now, invoiceId);

    const updated = db.prepare("SELECT * FROM invoices WHERE id = ?").get(invoiceId) as Record<string, unknown>;
    writeAuditLog({
      userId: user.id,
      userName: user.full_name,
      companyId: inv.company_id,
      invoiceNumber: inv.invoice_number,
      action: "ISSUE_DRAFT_INVOICE",
      affectedRecord: `invoice:${invoiceId}`,
      result: "SUCCESS",
    });
    return { invoice: updated, alreadyIssued: false };
  });
}

export interface RecordReceiptInput {
  companyId: string;
  invoiceId: string;
  bankAccountId: string;
  paymentDate: string;
  amountFils: number;
  bankReference: string;
  notes?: string;
  idempotencyKey?: string;
  statementLineHash?: string;
}

export function recordCustomerReceipt(user: AuthUser, input: RecordReceiptInput) {
  if (!canPostPayments(user)) {
    writeAuditLog({
      userId: user.id,
      userName: user.full_name,
      companyId: input.companyId,
      action: "RECORD_CUSTOMER_RECEIPT",
      affectedRecord: `invoice:${input.invoiceId}`,
      result: "DENIED",
    });
    throw new ForbiddenError("You are not authorized to record customer receipts");
  }
  assertCompanyAccess(user, input.companyId);

  if (!Number.isInteger(input.amountFils) || input.amountFils <= 0) {
    throw new ValidationError("Receipt amount must be greater than zero");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paymentDate)) {
    throw new ValidationError("Valid payment date (YYYY-MM-DD) is required");
  }
  if (!input.bankReference?.trim()) {
    throw new ValidationError("Bank transaction reference is required");
  }

  return runInTransaction((db) => {
    if (input.idempotencyKey) {
      const existing = db
        .prepare("SELECT * FROM customer_receipts WHERE company_id = ? AND idempotency_key = ?")
        .get(input.companyId, input.idempotencyKey) as Record<string, unknown> | undefined;
      if (existing) {
        return { receipt: existing, duplicatePrevented: true };
      }
    }
    if (input.statementLineHash) {
      const existingStmt = db
        .prepare("SELECT * FROM customer_receipts WHERE company_id = ? AND statement_line_hash = ?")
        .get(input.companyId, input.statementLineHash) as Record<string, unknown> | undefined;
      if (existingStmt) {
        return { receipt: existingStmt, duplicatePrevented: true };
      }
    }

    const invoice = db
      .prepare("SELECT * FROM invoices WHERE id = ?")
      .get(input.invoiceId) as
      | {
          id: string;
          company_id: string;
          customer_id: string;
          invoice_number: string;
          status: string;
          total_fils: number;
          paid_fils: number;
        }
      | undefined;

    if (!invoice || invoice.company_id !== input.companyId) {
      throw new ValidationError("Invoice does not belong to the active company");
    }
    if (invoice.status === "Draft" || invoice.status === "Void") {
      throw new ValidationError(`Cannot record payment against a ${invoice.status} invoice`);
    }

    const remainingFils = invoice.total_fils - invoice.paid_fils;
    if (remainingFils <= 0) {
      throw new ValidationError("Invoice is already fully paid");
    }
    if (input.amountFils > remainingFils) {
      throw new ValidationError("Payment amount cannot exceed the remaining invoice balance");
    }

    // Strict bank isolation rule
    const bankAccount = db
      .prepare("SELECT * FROM bank_accounts WHERE id = ? AND is_active = 1")
      .get(input.bankAccountId) as { id: string; company_id: string; bank_name: string; last4: string } | undefined;

    if (!bankAccount) {
      throw new ValidationError("Selected bank account was not found");
    }
    if (bankAccount.company_id !== invoice.company_id) {
      writeAuditLog({
        userId: user.id,
        userName: user.full_name,
        companyId: input.companyId,
        invoiceNumber: invoice.invoice_number,
        action: "RECORD_CUSTOMER_RECEIPT",
        affectedRecord: `bank:${input.bankAccountId}`,
        result: "DENIED",
        details: "Cross-company bank receipt rejected",
      });
      throw new ForbiddenError("Receipts must post to the issuing company's own bank account only");
    }

    const now = new Date().toISOString();
    const receiptId = crypto.randomUUID();
    const newPaidFils = invoice.paid_fils + input.amountFils;
    const newStatus = newPaidFils >= invoice.total_fils ? "Paid" : "Partially Paid";

    db.prepare(
      `INSERT INTO customer_receipts (
        id, company_id, customer_id, invoice_id, bank_account_id, payment_date,
        amount_fils, bank_reference, notes, idempotency_key, statement_line_hash, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      receiptId,
      invoice.company_id,
      invoice.customer_id,
      invoice.id,
      bankAccount.id,
      input.paymentDate,
      input.amountFils,
      input.bankReference.trim(),
      input.notes?.trim() || "",
      input.idempotencyKey || null,
      input.statementLineHash || null,
      user.id,
      now
    );

    db.prepare("UPDATE invoices SET paid_fils = ?, status = ?, updated_at = ? WHERE id = ?").run(
      newPaidFils,
      newStatus,
      now,
      invoice.id
    );

    db.prepare(
      `INSERT INTO bank_ledger_entries (
        id, company_id, bank_account_id, payment_source, entry_date, direction,
        amount_fils, reference, source_type, source_id, description, created_by, created_at
      ) VALUES (?, ?, ?, 'Bank', ?, 'INFLOW', ?, ?, 'CUSTOMER_RECEIPT', ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      invoice.company_id,
      bankAccount.id,
      input.paymentDate,
      input.amountFils,
      input.bankReference.trim(),
      receiptId,
      `Receipt for Invoice ${invoice.invoice_number}`,
      user.id,
      now
    );

    if (newStatus === "Paid") {
      db.prepare(
        `UPDATE internal_reminders SET status = 'RESOLVED', remaining_fils = 0, resolved_at = ?
         WHERE item_type = 'INVOICE' AND item_id = ? AND status = 'ACTIVE'`
      ).run(now, invoice.id);
    } else {
      db.prepare(
        `UPDATE internal_reminders SET remaining_fils = ?
         WHERE item_type = 'INVOICE' AND item_id = ? AND status = 'ACTIVE'`
      ).run(invoice.total_fils - newPaidFils, invoice.id);
    }

    const receipt = db.prepare("SELECT * FROM customer_receipts WHERE id = ?").get(receiptId) as Record<
      string,
      unknown
    >;

    writeAuditLog({
      userId: user.id,
      userName: user.full_name,
      companyId: invoice.company_id,
      invoiceNumber: invoice.invoice_number,
      action: "RECORD_CUSTOMER_RECEIPT",
      affectedRecord: `receipt:${receiptId}`,
      result: "SUCCESS",
      details: `Received ${input.amountFils} fils to ${bankAccount.bank_name} (${bankAccount.last4})`,
    });

    return {
      receipt,
      invoiceStatus: newStatus,
      remainingFils: invoice.total_fils - newPaidFils,
      duplicatePrevented: false,
    };
  });
}

export interface PurchaseLineInput {
  description: string;
  quantityMilli: number;
  unitCostFils: number;
}

export interface CreatePurchaseBillInput {
  companyId: string;
  supplierId: string;
  supplierInvoiceNo: string;
  billDate: string;
  dueDate?: string | null;
  linkedExpenseCategoryId?: string | null;
  notes?: string;
  paymentMode: "credit" | "full" | "partial";
  immediatePaymentFils?: number;
  paymentSource?: PaymentSource;
  bankAccountId?: string | null;
  paymentReference?: string;
  idempotencyKey?: string;
  lines: PurchaseLineInput[];
}

export function createPurchaseBill(user: AuthUser, input: CreatePurchaseBillInput) {
  if (!canRecordPurchasesExpenses(user)) {
    throw new ForbiddenError("You are not authorized to record purchases");
  }
  assertCompanyAccess(user, input.companyId);

  if (!input.supplierInvoiceNo?.trim()) {
    throw new ValidationError("Supplier invoice number is required");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.billDate)) {
    throw new ValidationError("Valid bill date (YYYY-MM-DD) is required");
  }
  if (!input.lines || input.lines.length === 0) {
    throw new ValidationError("At least one purchase line item is required");
  }

  return runInTransaction((db) => {
    if (input.idempotencyKey) {
      const existing = db
        .prepare("SELECT * FROM purchase_bills WHERE company_id = ? AND idempotency_key = ?")
        .get(input.companyId, input.idempotencyKey) as Record<string, unknown> | undefined;
      if (existing) {
        return { bill: existing, duplicatePrevented: true };
      }
    }

    const supplierLink = db
      .prepare("SELECT id FROM company_suppliers WHERE company_id = ? AND supplier_id = ?")
      .get(input.companyId, input.supplierId);
    if (!supplierLink) {
      throw new ValidationError("Supplier is not registered under the active company");
    }

    const dupBill = db
      .prepare(
        `SELECT id FROM purchase_bills WHERE company_id = ? AND supplier_id = ? AND LOWER(supplier_invoice_no) = LOWER(?)`
      )
      .get(input.companyId, input.supplierId, input.supplierInvoiceNo.trim());
    if (dupBill) {
      throw new ConflictError(
        `Duplicate supplier invoice number "${input.supplierInvoiceNo.trim()}" already exists for this supplier`
      );
    }

    if (input.linkedExpenseCategoryId) {
      const cat = db.prepare("SELECT id FROM expense_categories WHERE id = ?").get(input.linkedExpenseCategoryId);
      if (!cat) {
        throw new ValidationError("Selected linked expense category does not exist");
      }
    }

    const computedLines = input.lines.map((line, index) => {
      const desc = line.description?.trim();
      if (!desc) throw new ValidationError(`Line ${index + 1}: description is required`);
      if (!Number.isInteger(line.quantityMilli) || line.quantityMilli <= 0) {
        throw new ValidationError(`Line ${index + 1}: quantity must be greater than zero`);
      }
      if (!Number.isInteger(line.unitCostFils) || line.unitCostFils < 0) {
        throw new ValidationError(`Line ${index + 1}: unit cost must be non-negative`);
      }
      return {
        id: crypto.randomUUID(),
        description: desc,
        quantityMilli: line.quantityMilli,
        unitCostFils: line.unitCostFils,
        lineTotalFils: multiplyQtyMilliByUnitFils(line.quantityMilli, line.unitCostFils),
        sortOrder: index,
      };
    });

    const totalFils = computedLines.reduce((sum, l) => sum + l.lineTotalFils, 0);
    if (totalFils <= 0) {
      throw new ValidationError("Purchase bill total must be greater than zero");
    }

    let paidFils = 0;
    if (input.paymentMode === "full") {
      paidFils = totalFils;
    } else if (input.paymentMode === "partial") {
      paidFils = input.immediatePaymentFils ?? 0;
      if (!Number.isInteger(paidFils) || paidFils <= 0 || paidFils >= totalFils) {
        throw new ValidationError("Partial payment amount must be between 0.01 and less than bill total");
      }
    }

    if (paidFils > 0 && !canPostPayments(user)) {
      throw new ForbiddenError("You are not authorized to post immediate supplier payments");
    }

    const paymentSource: PaymentSource = input.paymentSource || "Bank";
    let bankAccountId: string | null = null;
    if (paidFils > 0 && paymentSource === "Bank") {
      if (!input.bankAccountId) {
        throw new ValidationError("Bank account is required when paying by Bank");
      }
      const bankAcct = db
        .prepare("SELECT id, company_id FROM bank_accounts WHERE id = ? AND is_active = 1")
        .get(input.bankAccountId) as { id: string; company_id: string } | undefined;
      if (!bankAcct || bankAcct.company_id !== input.companyId) {
        throw new ForbiddenError("Bank account must belong to the active company");
      }
      bankAccountId = bankAcct.id;
    }

    const now = new Date().toISOString();
    const billId = crypto.randomUUID();
    const status = paidFils === 0 ? "Unpaid" : paidFils >= totalFils ? "Paid" : "Partially Paid";

    db.prepare(
      `INSERT INTO purchase_bills (
        id, company_id, supplier_id, supplier_invoice_no, bill_date, due_date,
        total_fils, paid_fils, status, linked_expense_category_id, notes, idempotency_key, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      billId,
      input.companyId,
      input.supplierId,
      input.supplierInvoiceNo.trim(),
      input.billDate,
      input.dueDate || null,
      totalFils,
      paidFils,
      status,
      input.linkedExpenseCategoryId || null,
      input.notes?.trim() || "",
      input.idempotencyKey || null,
      user.id,
      now
    );

    const insertLine = db.prepare(
      `INSERT INTO purchase_bill_lines (
        id, purchase_bill_id, description, quantity_milli, unit_cost_fils, line_total_fils, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const l of computedLines) {
      insertLine.run(l.id, billId, l.description, l.quantityMilli, l.unitCostFils, l.lineTotalFils, l.sortOrder);
    }

    if (paidFils > 0) {
      const paymentId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO supplier_payments (
          id, company_id, supplier_id, purchase_bill_id, payment_date, amount_fils,
          payment_source, bank_account_id, reference, notes, idempotency_key, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        paymentId,
        input.companyId,
        input.supplierId,
        billId,
        input.billDate,
        paidFils,
        paymentSource,
        bankAccountId,
        input.paymentReference?.trim() || `BILL-${input.supplierInvoiceNo.trim()}`,
        "Immediate payment with purchase bill",
        input.idempotencyKey ? `${input.idempotencyKey}:initpay` : null,
        user.id,
        now
      );

      db.prepare(
        `INSERT INTO bank_ledger_entries (
          id, company_id, bank_account_id, payment_source, entry_date, direction,
          amount_fils, reference, source_type, source_id, description, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, 'OUTFLOW', ?, ?, 'SUPPLIER_PAYMENT', ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        input.companyId,
        bankAccountId,
        paymentSource,
        input.billDate,
        paidFils,
        input.paymentReference?.trim() || `BILL-${input.supplierInvoiceNo.trim()}`,
        paymentId,
        `Supplier payment for ${input.supplierInvoiceNo.trim()}`,
        user.id,
        now
      );
    }

    const bill = db.prepare("SELECT * FROM purchase_bills WHERE id = ?").get(billId) as Record<string, unknown>;
    writeAuditLog({
      userId: user.id,
      userName: user.full_name,
      companyId: input.companyId,
      action: "CREATE_PURCHASE_BILL",
      affectedRecord: `purchase_bill:${billId}`,
      result: "SUCCESS",
      details: `Bill ${input.supplierInvoiceNo.trim()}, total ${totalFils} fils, paid ${paidFils} fils`,
    });

    return { bill, duplicatePrevented: false };
  });
}

export interface RecordSupplierPaymentInput {
  companyId: string;
  purchaseBillId: string;
  paymentDate: string;
  amountFils: number;
  paymentSource: PaymentSource;
  bankAccountId?: string | null;
  reference: string;
  notes?: string;
  idempotencyKey?: string;
}

export function recordSupplierPayment(user: AuthUser, input: RecordSupplierPaymentInput) {
  if (!canPostPayments(user)) {
    throw new ForbiddenError("You are not authorized to record supplier payments");
  }
  assertCompanyAccess(user, input.companyId);

  if (!Number.isInteger(input.amountFils) || input.amountFils <= 0) {
    throw new ValidationError("Payment amount must be greater than zero");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paymentDate)) {
    throw new ValidationError("Valid payment date (YYYY-MM-DD) is required");
  }

  return runInTransaction((db) => {
    if (input.idempotencyKey) {
      const existing = db
        .prepare("SELECT * FROM supplier_payments WHERE company_id = ? AND idempotency_key = ?")
        .get(input.companyId, input.idempotencyKey) as Record<string, unknown> | undefined;
      if (existing) {
        return { payment: existing, duplicatePrevented: true };
      }
    }

    const bill = db
      .prepare("SELECT * FROM purchase_bills WHERE id = ?")
      .get(input.purchaseBillId) as
      | {
          id: string;
          company_id: string;
          supplier_id: string;
          supplier_invoice_no: string;
          total_fils: number;
          paid_fils: number;
        }
      | undefined;

    if (!bill || bill.company_id !== input.companyId) {
      throw new ValidationError("Purchase bill does not belong to the active company");
    }

    const remainingFils = bill.total_fils - bill.paid_fils;
    if (remainingFils <= 0) {
      throw new ValidationError("Supplier bill is already fully paid");
    }
    if (input.amountFils > remainingFils) {
      throw new ValidationError("Payment amount cannot exceed remaining supplier due");
    }

    let bankAccountId: string | null = null;
    if (input.paymentSource === "Bank") {
      if (!input.bankAccountId) {
        throw new ValidationError("Bank account is required when paying by Bank");
      }
      const bankAcct = db
        .prepare("SELECT id, company_id FROM bank_accounts WHERE id = ? AND is_active = 1")
        .get(input.bankAccountId) as { id: string; company_id: string } | undefined;
      if (!bankAcct || bankAcct.company_id !== input.companyId) {
        throw new ForbiddenError("Bank account must belong to the active company");
      }
      bankAccountId = bankAcct.id;
    }

    const now = new Date().toISOString();
    const paymentId = crypto.randomUUID();
    const newPaidFils = bill.paid_fils + input.amountFils;
    const newStatus = newPaidFils >= bill.total_fils ? "Paid" : "Partially Paid";

    db.prepare(
      `INSERT INTO supplier_payments (
        id, company_id, supplier_id, purchase_bill_id, payment_date, amount_fils,
        payment_source, bank_account_id, reference, notes, idempotency_key, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      paymentId,
      bill.company_id,
      bill.supplier_id,
      bill.id,
      input.paymentDate,
      input.amountFils,
      input.paymentSource,
      bankAccountId,
      input.reference?.trim() || "",
      input.notes?.trim() || "",
      input.idempotencyKey || null,
      user.id,
      now
    );

    db.prepare("UPDATE purchase_bills SET paid_fils = ?, status = ? WHERE id = ?").run(
      newPaidFils,
      newStatus,
      bill.id
    );

    db.prepare(
      `INSERT INTO bank_ledger_entries (
        id, company_id, bank_account_id, payment_source, entry_date, direction,
        amount_fils, reference, source_type, source_id, description, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, 'OUTFLOW', ?, ?, 'SUPPLIER_PAYMENT', ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      bill.company_id,
      bankAccountId,
      input.paymentSource,
      input.paymentDate,
      input.amountFils,
      input.reference?.trim() || "",
      paymentId,
      `Supplier payment for ${bill.supplier_invoice_no}`,
      user.id,
      now
    );

    if (newStatus === "Paid") {
      db.prepare(
        `UPDATE internal_reminders SET status = 'RESOLVED', remaining_fils = 0, resolved_at = ?
         WHERE item_type = 'PURCHASE_BILL' AND item_id = ? AND status = 'ACTIVE'`
      ).run(now, bill.id);
    } else {
      db.prepare(
        `UPDATE internal_reminders SET remaining_fils = ?
         WHERE item_type = 'PURCHASE_BILL' AND item_id = ? AND status = 'ACTIVE'`
      ).run(bill.total_fils - newPaidFils, bill.id);
    }

    const payment = db.prepare("SELECT * FROM supplier_payments WHERE id = ?").get(paymentId) as Record<
      string,
      unknown
    >;

    writeAuditLog({
      userId: user.id,
      userName: user.full_name,
      companyId: bill.company_id,
      action: "RECORD_SUPPLIER_PAYMENT",
      affectedRecord: `supplier_payment:${paymentId}`,
      result: "SUCCESS",
      details: `Paid ${input.amountFils} fils via ${input.paymentSource}`,
    });

    return { payment, billStatus: newStatus, remainingFils: bill.total_fils - newPaidFils, duplicatePrevented: false };
  });
}

export interface CreateExpenseInput {
  companyId: string;
  expenseDate: string;
  expenseMonth?: string;
  categoryId: string;
  amountFils: number;
  supplierOrPayee: string;
  receiptReference?: string;
  notes?: string;
  paymentSource: PaymentSource;
  bankAccountId?: string | null;
  vehicleNumber?: string;
  status?: "Draft" | "Posted";
  automationKey?: string;
  idempotencyKey?: string;
}

export function createExpense(user: AuthUser, input: CreateExpenseInput) {
  if (!canRecordPurchasesExpenses(user)) {
    throw new ForbiddenError("You are not authorized to record expenses");
  }
  assertCompanyAccess(user, input.companyId);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.expenseDate)) {
    throw new ValidationError("Valid expense date (YYYY-MM-DD) is required");
  }
  if (!Number.isInteger(input.amountFils) || input.amountFils <= 0) {
    throw new ValidationError("Expense amount must be greater than zero");
  }
  if (!input.supplierOrPayee?.trim()) {
    throw new ValidationError("Supplier or payee is required");
  }

  return runInTransaction((db) => {
    if (input.idempotencyKey) {
      const existing = db
        .prepare("SELECT * FROM expenses WHERE company_id = ? AND idempotency_key = ?")
        .get(input.companyId, input.idempotencyKey) as Record<string, unknown> | undefined;
      if (existing) return { expense: existing, duplicatePrevented: true };
    }
    if (input.automationKey) {
      const existingAuto = db
        .prepare("SELECT * FROM expenses WHERE company_id = ? AND automation_key = ?")
        .get(input.companyId, input.automationKey) as Record<string, unknown> | undefined;
      if (existingAuto) return { expense: existingAuto, duplicatePrevented: true };
    }

    const cat = db
      .prepare("SELECT * FROM expense_categories WHERE id = ?")
      .get(input.categoryId) as { id: string; name: string; requires_description: number } | undefined;
    if (!cat) {
      throw new ValidationError("Expense category not found");
    }
    if (cat.requires_description === 1 && !input.notes?.trim()) {
      throw new ValidationError(`Description/notes are required for "${cat.name}"`);
    }

    const status = input.status || "Posted";
    let bankAccountId: string | null = null;
    if (input.paymentSource === "Bank") {
      if (!input.bankAccountId) {
        throw new ValidationError("Bank account is required when payment source is Bank");
      }
      const bankAcct = db
        .prepare("SELECT id, company_id FROM bank_accounts WHERE id = ? AND is_active = 1")
        .get(input.bankAccountId) as { id: string; company_id: string } | undefined;
      if (!bankAcct || bankAcct.company_id !== input.companyId) {
        throw new ForbiddenError("Bank account must belong to the active company");
      }
      bankAccountId = bankAcct.id;
    }

    const now = new Date().toISOString();
    const expenseId = crypto.randomUUID();
    const month = input.expenseMonth || input.expenseDate.slice(0, 7);

    db.prepare(
      `INSERT INTO expenses (
        id, company_id, expense_date, expense_month, category_id, amount_fils,
        supplier_or_payee, receipt_reference, notes, payment_source, bank_account_id,
        vehicle_number, status, automation_key, idempotency_key, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      expenseId,
      input.companyId,
      input.expenseDate,
      month,
      cat.id,
      input.amountFils,
      input.supplierOrPayee.trim(),
      input.receiptReference?.trim() || "",
      input.notes?.trim() || "",
      input.paymentSource,
      bankAccountId,
      input.vehicleNumber?.trim() || "",
      status,
      input.automationKey || null,
      input.idempotencyKey || null,
      user.id,
      now
    );

    if (status === "Posted") {
      db.prepare(
        `INSERT INTO bank_ledger_entries (
          id, company_id, bank_account_id, payment_source, entry_date, direction,
          amount_fils, reference, source_type, source_id, description, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, 'OUTFLOW', ?, ?, 'EXPENSE', ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        input.companyId,
        bankAccountId,
        input.paymentSource,
        input.expenseDate,
        input.amountFils,
        input.receiptReference?.trim() || "",
        expenseId,
        `${cat.name}: ${input.supplierOrPayee.trim()}`,
        user.id,
        now
      );
    }

    const expense = db.prepare("SELECT * FROM expenses WHERE id = ?").get(expenseId) as Record<string, unknown>;
    writeAuditLog({
      userId: user.id,
      userName: user.full_name,
      companyId: input.companyId,
      action: status === "Posted" ? "RECORD_EXPENSE" : "CREATE_EXPENSE_DRAFT",
      affectedRecord: `expense:${expenseId}`,
      result: "SUCCESS",
      details: `${cat.name} ${input.amountFils} fils (${input.paymentSource})`,
    });

    return { expense, duplicatePrevented: false };
  });
}

export interface CreateSalaryInput {
  companyId: string;
  salaryMonth: string;
  staffType: StaffType;
  workerName: string;
  workerCode?: string;
  agencyName?: string;
  hotelSite?: string;
  agreedPayFils: number;
  adjustmentsFils?: number;
  status?: "Draft" | "Approved";
  notes?: string;
  automationKey?: string;
  idempotencyKey?: string;
}

export function createSalarySheet(user: AuthUser, input: CreateSalaryInput) {
  if (!canManagePayroll(user)) {
    throw new ForbiddenError("You are not authorized to manage payroll");
  }
  assertCompanyAccess(user, input.companyId);

  if (!/^\d{4}-\d{2}$/.test(input.salaryMonth)) {
    throw new ValidationError("Valid salary month (YYYY-MM) is required");
  }
  if (!input.workerName?.trim()) {
    throw new ValidationError("Worker name is required");
  }
  if (!Number.isInteger(input.agreedPayFils) || input.agreedPayFils < 0) {
    throw new ValidationError("Agreed pay must be non-negative");
  }
  const adjustments = input.adjustmentsFils ?? 0;
  const netDueFils = input.agreedPayFils + adjustments;
  if (netDueFils < 0) {
    throw new ValidationError("Net amount due cannot be negative");
  }

  return runInTransaction((db) => {
    if (input.idempotencyKey) {
      const existing = db
        .prepare("SELECT * FROM salary_sheets WHERE company_id = ? AND idempotency_key = ?")
        .get(input.companyId, input.idempotencyKey) as Record<string, unknown> | undefined;
      if (existing) return { salary: existing, duplicatePrevented: true };
    }
    if (input.automationKey) {
      const existingAuto = db
        .prepare("SELECT * FROM salary_sheets WHERE company_id = ? AND automation_key = ?")
        .get(input.companyId, input.automationKey) as Record<string, unknown> | undefined;
      if (existingAuto) return { salary: existingAuto, duplicatePrevented: true };
    }

    const now = new Date().toISOString();
    const salaryId = crypto.randomUUID();
    const status = input.status || "Approved";

    db.prepare(
      `INSERT INTO salary_sheets (
        id, company_id, salary_month, staff_type, worker_name, worker_code, agency_name,
        hotel_site, agreed_pay_fils, adjustments_fils, net_due_fils, paid_fils, status,
        notes, automation_key, idempotency_key, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      salaryId,
      input.companyId,
      input.salaryMonth,
      input.staffType,
      input.workerName.trim(),
      input.workerCode?.trim() || "",
      input.agencyName?.trim() || "",
      input.hotelSite?.trim() || "",
      input.agreedPayFils,
      adjustments,
      netDueFils,
      status,
      input.notes?.trim() || "",
      input.automationKey || null,
      input.idempotencyKey || null,
      user.id,
      now,
      now
    );

    const salary = db.prepare("SELECT * FROM salary_sheets WHERE id = ?").get(salaryId) as Record<string, unknown>;
    writeAuditLog({
      userId: user.id,
      userName: user.full_name,
      companyId: input.companyId,
      action: "CREATE_SALARY_SHEET",
      affectedRecord: `salary:${salaryId}`,
      result: "SUCCESS",
      details: `${input.staffType} ${input.workerName.trim()} (${input.salaryMonth}): ${netDueFils} fils`,
    });

    return { salary, duplicatePrevented: false };
  });
}

export function approveSalarySheet(user: AuthUser, salaryId: string) {
  if (!canManagePayroll(user)) {
    throw new ForbiddenError("You are not authorized to approve payroll");
  }
  return runInTransaction((db) => {
    const sal = db.prepare("SELECT * FROM salary_sheets WHERE id = ?").get(salaryId) as
      | { id: string; company_id: string; status: string }
      | undefined;
    if (!sal) throw new ValidationError("Salary record not found");
    assertCompanyAccess(user, sal.company_id);
    if (sal.status !== "Draft") {
      return { salary: sal, alreadyApproved: true };
    }
    const now = new Date().toISOString();
    db.prepare("UPDATE salary_sheets SET status = 'Approved', updated_at = ? WHERE id = ?").run(now, salaryId);
    const updated = db.prepare("SELECT * FROM salary_sheets WHERE id = ?").get(salaryId) as Record<string, unknown>;
    writeAuditLog({
      userId: user.id,
      userName: user.full_name,
      companyId: sal.company_id,
      action: "APPROVE_SALARY_SHEET",
      affectedRecord: `salary:${salaryId}`,
      result: "SUCCESS",
    });
    return { salary: updated, alreadyApproved: false };
  });
}

export interface RecordSalaryPaymentInput {
  companyId: string;
  salarySheetId: string;
  paymentDate: string;
  amountFils: number;
  paymentSource: PaymentSource;
  bankAccountId?: string | null;
  reference: string;
  idempotencyKey?: string;
}

export function recordSalaryPayment(user: AuthUser, input: RecordSalaryPaymentInput) {
  if (!canManagePayroll(user) && !canPostPayments(user)) {
    throw new ForbiddenError("You are not authorized to pay salaries");
  }
  assertCompanyAccess(user, input.companyId);

  if (!Number.isInteger(input.amountFils) || input.amountFils <= 0) {
    throw new ValidationError("Salary payment amount must be greater than zero");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paymentDate)) {
    throw new ValidationError("Valid payment date (YYYY-MM-DD) is required");
  }

  return runInTransaction((db) => {
    if (input.idempotencyKey) {
      const existing = db
        .prepare("SELECT * FROM salary_payments WHERE company_id = ? AND idempotency_key = ?")
        .get(input.companyId, input.idempotencyKey) as Record<string, unknown> | undefined;
      if (existing) return { payment: existing, duplicatePrevented: true };
    }

    const sal = db
      .prepare("SELECT * FROM salary_sheets WHERE id = ?")
      .get(input.salarySheetId) as
      | {
          id: string;
          company_id: string;
          worker_name: string;
          salary_month: string;
          status: string;
          net_due_fils: number;
          paid_fils: number;
        }
      | undefined;
    if (!sal || sal.company_id !== input.companyId) {
      throw new ValidationError("Salary record does not belong to the active company");
    }
    if (sal.status === "Draft") {
      throw new ValidationError("Salary sheet must be approved before payment");
    }
    const remainingFils = sal.net_due_fils - sal.paid_fils;
    if (remainingFils <= 0) {
      throw new ValidationError("Salary record is already fully paid");
    }
    if (input.amountFils > remainingFils) {
      throw new ValidationError("Payment amount cannot exceed remaining salary balance");
    }

    let bankAccountId: string | null = null;
    if (input.paymentSource === "Bank") {
      if (!input.bankAccountId) {
        throw new ValidationError("Bank account is required when paying by Bank");
      }
      const bankAcct = db
        .prepare("SELECT id, company_id FROM bank_accounts WHERE id = ? AND is_active = 1")
        .get(input.bankAccountId) as { id: string; company_id: string } | undefined;
      if (!bankAcct || bankAcct.company_id !== input.companyId) {
        throw new ForbiddenError("Bank account must belong to the active company");
      }
      bankAccountId = bankAcct.id;
    }

    const now = new Date().toISOString();
    const paymentId = crypto.randomUUID();
    const newPaidFils = sal.paid_fils + input.amountFils;
    const newStatus = newPaidFils >= sal.net_due_fils ? "Paid" : "Partially Paid";

    db.prepare(
      `INSERT INTO salary_payments (
        id, company_id, salary_sheet_id, payment_date, amount_fils, payment_source,
        bank_account_id, reference, idempotency_key, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      paymentId,
      sal.company_id,
      sal.id,
      input.paymentDate,
      input.amountFils,
      input.paymentSource,
      bankAccountId,
      input.reference?.trim() || "",
      input.idempotencyKey || null,
      user.id,
      now
    );

    db.prepare("UPDATE salary_sheets SET paid_fils = ?, status = ?, updated_at = ? WHERE id = ?").run(
      newPaidFils,
      newStatus,
      now,
      sal.id
    );

    // Deducts from bank/cash without creating a second expense
    db.prepare(
      `INSERT INTO bank_ledger_entries (
        id, company_id, bank_account_id, payment_source, entry_date, direction,
        amount_fils, reference, source_type, source_id, description, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, 'OUTFLOW', ?, ?, 'SALARY_PAYMENT', ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      sal.company_id,
      bankAccountId,
      input.paymentSource,
      input.paymentDate,
      input.amountFils,
      input.reference?.trim() || "",
      paymentId,
      `Salary payment (${sal.salary_month}): ${sal.worker_name}`,
      user.id,
      now
    );

    const payment = db.prepare("SELECT * FROM salary_payments WHERE id = ?").get(paymentId) as Record<
      string,
      unknown
    >;

    writeAuditLog({
      userId: user.id,
      userName: user.full_name,
      companyId: sal.company_id,
      action: "RECORD_SALARY_PAYMENT",
      affectedRecord: `salary_payment:${paymentId}`,
      result: "SUCCESS",
      details: `Paid ${input.amountFils} fils for ${sal.worker_name}`,
    });

    return { payment, salaryStatus: newStatus, remainingFils: sal.net_due_fils - newPaidFils, duplicatePrevented: false };
  });
}

export function getDashboardKpis(companyId: string, startDate: string, endDate: string): DashboardKpis {
  const db = getDb();
  const company = db
    .prepare("SELECT id, name, currency FROM companies WHERE id = ?")
    .get(companyId) as { id: string; name: string; currency: string } | undefined;
  if (!company) {
    throw new ValidationError("Company not found");
  }

  const startMonth = startDate.slice(0, 7);
  const endMonth = endDate.slice(0, 7);

  const salesRow = db
    .prepare(
      `SELECT COALESCE(SUM(total_fils), 0) AS total
       FROM invoices
       WHERE company_id = ? AND status IN ('Unpaid', 'Partially Paid', 'Paid')
         AND issue_date >= ? AND issue_date <= ?`
    )
    .get(companyId, startDate, endDate) as { total: number };

  const purchasesRow = db
    .prepare(
      `SELECT COALESCE(SUM(total_fils), 0) AS total
       FROM purchase_bills
       WHERE company_id = ? AND bill_date >= ? AND bill_date <= ?`
    )
    .get(companyId, startDate, endDate) as { total: number };

  const linkedPurchasesRow = db
    .prepare(
      `SELECT COALESCE(SUM(total_fils), 0) AS total
       FROM purchase_bills
       WHERE company_id = ? AND linked_expense_category_id IS NOT NULL
         AND bill_date >= ? AND bill_date <= ?`
    )
    .get(companyId, startDate, endDate) as { total: number };

  const directExpensesRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount_fils), 0) AS total
       FROM expenses
       WHERE company_id = ? AND status = 'Posted'
         AND expense_date >= ? AND expense_date <= ?`
    )
    .get(companyId, startDate, endDate) as { total: number };

  const ownSalaryRow = db
    .prepare(
      `SELECT COALESCE(SUM(net_due_fils), 0) AS total
       FROM salary_sheets
       WHERE company_id = ? AND staff_type = 'OWN' AND status IN ('Approved', 'Partially Paid', 'Paid')
         AND salary_month >= ? AND salary_month <= ?`
    )
    .get(companyId, startMonth, endMonth) as { total: number };

  const extSalaryRow = db
    .prepare(
      `SELECT COALESCE(SUM(net_due_fils), 0) AS total
       FROM salary_sheets
       WHERE company_id = ? AND staff_type = 'EXTERNAL' AND status IN ('Approved', 'Partially Paid', 'Paid')
         AND salary_month >= ? AND salary_month <= ?`
    )
    .get(companyId, startMonth, endMonth) as { total: number };

  const receiptsRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount_fils), 0) AS total
       FROM customer_receipts
       WHERE company_id = ? AND payment_date >= ? AND payment_date <= ?`
    )
    .get(companyId, startDate, endDate) as { total: number };

  const supplierPayRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount_fils), 0) AS total
       FROM supplier_payments
       WHERE company_id = ? AND payment_date >= ? AND payment_date <= ?`
    )
    .get(companyId, startDate, endDate) as { total: number };

  // Balances as of endDate
  const custOpening = db
    .prepare(`SELECT COALESCE(SUM(opening_balance_fils), 0) AS total FROM company_customers WHERE company_id = ?`)
    .get(companyId) as { total: number };
  const custBilled = db
    .prepare(
      `SELECT COALESCE(SUM(total_fils), 0) AS total FROM invoices
       WHERE company_id = ? AND status IN ('Unpaid', 'Partially Paid', 'Paid') AND issue_date <= ?`
    )
    .get(companyId, endDate) as { total: number };
  const custPaid = db
    .prepare(
      `SELECT COALESCE(SUM(amount_fils), 0) AS total FROM customer_receipts
       WHERE company_id = ? AND payment_date <= ?`
    )
    .get(companyId, endDate) as { total: number };

  const suppOpening = db
    .prepare(`SELECT COALESCE(SUM(opening_balance_fils), 0) AS total FROM company_suppliers WHERE company_id = ?`)
    .get(companyId) as { total: number };
  const suppBilled = db
    .prepare(
      `SELECT COALESCE(SUM(total_fils), 0) AS total FROM purchase_bills
       WHERE company_id = ? AND bill_date <= ?`
    )
    .get(companyId, endDate) as { total: number };
  const suppPaid = db
    .prepare(
      `SELECT COALESCE(SUM(amount_fils), 0) AS total FROM supplier_payments
       WHERE company_id = ? AND payment_date <= ?`
    )
    .get(companyId, endDate) as { total: number };

  const bankOpening = db
    .prepare(`SELECT COALESCE(SUM(opening_balance_fils), 0) AS total FROM bank_accounts WHERE company_id = ? AND is_active = 1`)
    .get(companyId) as { total: number };
  const bankInflow = db
    .prepare(
      `SELECT COALESCE(SUM(amount_fils), 0) AS total FROM bank_ledger_entries
       WHERE company_id = ? AND payment_source = 'Bank' AND direction = 'INFLOW' AND entry_date <= ?`
    )
    .get(companyId, endDate) as { total: number };
  const bankOutflow = db
    .prepare(
      `SELECT COALESCE(SUM(amount_fils), 0) AS total FROM bank_ledger_entries
       WHERE company_id = ? AND payment_source = 'Bank' AND direction = 'OUTFLOW' AND entry_date <= ?`
    )
    .get(companyId, endDate) as { total: number };

  const otherExpensesInclSalaries = directExpensesRow.total + ownSalaryRow.total + extSalaryRow.total;
  const profit = salesRow.total - purchasesRow.total - otherExpensesInclSalaries;

  return {
    company_id: company.id,
    company_name: company.name,
    currency: company.currency,
    start_date: startDate,
    end_date: endDate,
    sales_fils: salesRow.total,
    purchases_fils: purchasesRow.total,
    other_expenses_incl_salaries_fils: otherExpensesInclSalaries,
    profit_fils: profit,
    customer_payments_received_fils: receiptsRow.total,
    supplier_payments_made_fils: supplierPayRow.total,
    customers_owe_us_fils: custOpening.total + custBilled.total - custPaid.total,
    we_owe_suppliers_fils: suppOpening.total + suppBilled.total - suppPaid.total,
    bank_ledger_balance_fils: bankOpening.total + bankInflow.total - bankOutflow.total,
    own_staff_salary_fils: ownSalaryRow.total,
    external_staff_salary_fils: extSalaryRow.total,
    direct_expenses_fils: directExpensesRow.total,
    linked_purchases_fils: linkedPurchasesRow.total,
  };
}
