import crypto from "node:crypto";
import { getDb } from "@/db/connection";

export interface AuditEntryInput {
  userId: string;
  userName: string;
  companyId?: string | null;
  invoiceNumber?: string | null;
  action: string;
  affectedRecord: string;
  result: "SUCCESS" | "DENIED" | "ERROR";
  approverName?: string | null;
  details?: string;
}

export function writeAuditLog(entry: AuditEntryInput): void {
  try {
    const db = getDb();
    db.prepare(
      `INSERT INTO audit_logs (
        id, user_id, user_name, company_id, invoice_number, timestamp,
        action, affected_record, result, approver_name, details
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      entry.userId,
      entry.userName,
      entry.companyId ?? null,
      entry.invoiceNumber ?? null,
      new Date().toISOString(),
      entry.action,
      entry.affectedRecord,
      entry.result,
      entry.approverName ?? null,
      entry.details ?? ""
    );
  } catch {
    // Audit logging must not crash callers if already in an error handler
  }
}
