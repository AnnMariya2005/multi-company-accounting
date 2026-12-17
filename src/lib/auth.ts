import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cookies } from "next/headers";
import { getDb } from "@/db/connection";
import type { AuthUser, UserRole } from "./types";

export const SESSION_COOKIE_NAME = "acct_session";

let cachedSecret: string | null = null;

function getSessionSecret(): string {
  if (process.env.SESSION_SECRET) {
    if (process.env.SESSION_SECRET.length < 32 || process.env.SESSION_SECRET.toLowerCase().includes("replace-with")) {
      throw new Error("SESSION_SECRET must contain at least 32 characters.");
    }
    return process.env.SESSION_SECRET;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET must be configured in production.");
  }
  if (cachedSecret) {
    return cachedSecret;
  }
  const secretPath = path.join(process.cwd(), "data", ".session_secret");
  try {
    const dir = path.dirname(secretPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (fs.existsSync(secretPath)) {
      cachedSecret = fs.readFileSync(secretPath, "utf8").trim();
      if (cachedSecret) return cachedSecret;
    }
    cachedSecret = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(secretPath, cachedSecret, { mode: 0o600 });
    return cachedSecret;
  } catch {
    throw new Error("Unable to create the local session secret. Configure SESSION_SECRET and ensure the data directory is writable.");
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, "hex");
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function signSessionId(sessionId: string): string {
  const hmac = crypto.createHmac("sha256", getSessionSecret()).update(sessionId).digest("hex");
  return `${sessionId}.${hmac}`;
}

export function verifySignedSessionToken(token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [sessionId, sig] = parts;
  if (!sessionId || !sig) return null;
  const expected = crypto.createHmac("sha256", getSessionSecret()).update(sessionId).digest("hex");
  const a = Buffer.from(sig, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length) return null;
  return crypto.timingSafeEqual(a, b) ? sessionId : null;
}

export function createSession(userId: string): { token: string; expiresAt: string } {
  const db = getDb();
  const userRow = db
    .prepare("SELECT id, is_active, token_version FROM users WHERE id = ?")
    .get(userId) as { id: string; is_active: number; token_version: number } | undefined;
  if (!userRow || userRow.is_active !== 1) {
    throw new Error("Account is disabled or does not exist");
  }
  const sessionId = crypto.randomBytes(24).toString("hex");
  const now = new Date();
  const expires = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 7); // 7 days
  const expiresAt = expires.toISOString();

  db.prepare(
    `INSERT INTO sessions (id, user_id, token_version, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(sessionId, userId, userRow.token_version, expiresAt, now.toISOString());

  return { token: signSessionId(sessionId), expiresAt };
}

export function revokeSessionByToken(token: string): void {
  const sessionId = verifySignedSessionToken(token);
  if (!sessionId) return;
  const db = getDb();
  db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId);
}

export function revokeAllUserSessions(userId: string): void {
  const db = getDb();
  db.prepare("UPDATE users SET token_version = token_version + 1, updated_at = ? WHERE id = ?").run(
    new Date().toISOString(),
    userId
  );
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
}

export function getUserFromToken(token: string | undefined | null): AuthUser | null {
  if (!token) return null;
  const sessionId = verifySignedSessionToken(token);
  if (!sessionId) return null;
  const db = getDb();
  const row = db
    .prepare(
      `SELECT
        u.id, u.username, u.full_name, u.email, u.role, u.is_active, u.token_version,
        u.can_create_invoices, u.can_view_issued_invoices, u.can_view_sales_profit,
        u.can_record_purchases_expenses, u.can_manage_payroll, u.can_post_payments, u.can_view_balances,
        s.token_version AS session_token_version, s.expires_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.id = ?`
    )
    .get(sessionId) as
    | (Record<string, unknown> & {
        id: string;
        username: string;
        full_name: string;
        email: string;
        role: UserRole;
        is_active: number;
        token_version: number;
        session_token_version: number;
        expires_at: string;
        can_create_invoices: number;
        can_view_issued_invoices: number;
        can_view_sales_profit: number;
        can_record_purchases_expenses: number;
        can_manage_payroll: number;
        can_post_payments: number;
        can_view_balances: number;
      })
    | undefined;

  if (!row) return null;
  if (row.is_active !== 1) return null;
  if (row.token_version !== row.session_token_version) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId);
    return null;
  }

  let assignedCompanyIds: string[] = [];
  if (row.role === "OWNER") {
    const companies = db.prepare("SELECT id FROM companies ORDER BY rowid").all() as { id: string }[];
    assignedCompanyIds = companies.map((c) => c.id);
  } else {
    const assigned = db
      .prepare("SELECT company_id FROM user_company_assignments WHERE user_id = ?")
      .all(row.id) as { company_id: string }[];
    assignedCompanyIds = assigned.map((a) => a.company_id);
  }

  return {
    id: row.id,
    username: row.username,
    full_name: row.full_name,
    email: row.email,
    role: row.role,
    is_active: row.is_active === 1,
    token_version: row.token_version,
    can_create_invoices: row.can_create_invoices === 1,
    can_view_issued_invoices: row.can_view_issued_invoices === 1,
    can_view_sales_profit: row.can_view_sales_profit === 1,
    can_record_purchases_expenses: row.can_record_purchases_expenses === 1,
    can_manage_payroll: row.can_manage_payroll === 1,
    can_post_payments: row.can_post_payments === 1,
    can_view_balances: row.can_view_balances === 1,
    assigned_company_ids: assignedCompanyIds,
  };
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return getUserFromToken(token);
}

export class ForbiddenError extends Error {
  status = 403;
  constructor(message: string) {
    super(message);
  }
}

export class UnauthorizedError extends Error {
  status = 401;
  constructor(message = "Authentication required") {
    super(message);
  }
}

export function assertCompanyAccess(user: AuthUser, companyId: string): void {
  if (user.role === "OWNER") return;
  if (!user.assigned_company_ids.includes(companyId)) {
    throw new ForbiddenError("You do not have access to this company");
  }
}

export function canCreateInvoices(user: AuthUser): boolean {
  if (user.role === "INVOICE_STAFF") return user.can_create_invoices;
  if (user.role === "OWNER") return user.can_create_invoices;
  if (user.role === "ACCOUNTS_USER") return user.can_create_invoices;
  return false;
}

export function canViewInvoice(user: AuthUser, invoiceCreatedBy: string, companyId: string): boolean {
  if (!user.assigned_company_ids.includes(companyId) && user.role !== "OWNER") return false;
  if (user.role === "OWNER") return true;
  if (user.role === "INVOICE_STAFF") {
    return user.can_view_issued_invoices && invoiceCreatedBy === user.id;
  }
  if (user.role === "ACCOUNTS_USER") {
    return user.can_view_issued_invoices;
  }
  return false;
}

export function canViewFinancialTotals(user: AuthUser): boolean {
  if (user.role === "OWNER") return true;
  if (user.role === "ACCOUNTS_USER") return user.can_view_sales_profit;
  return false;
}

export function canViewBalances(user: AuthUser): boolean {
  if (user.role === "OWNER") return true;
  if (user.role === "ACCOUNTS_USER") return user.can_view_balances;
  return false;
}

export function canRecordPurchasesExpenses(user: AuthUser): boolean {
  if (user.role === "OWNER") return true;
  if (user.role === "ACCOUNTS_USER") return user.can_record_purchases_expenses;
  return false;
}

export function canManagePayroll(user: AuthUser): boolean {
  if (user.role === "OWNER") return true;
  if (user.role === "ACCOUNTS_USER") return user.can_manage_payroll;
  return false;
}

export function canPostPayments(user: AuthUser): boolean {
  if (user.role === "OWNER") return true;
  if (user.role === "ACCOUNTS_USER") return user.can_post_payments;
  return false;
}
