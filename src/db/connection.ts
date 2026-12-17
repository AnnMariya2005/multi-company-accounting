import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { initializeSchema } from "./schema";

let globalDb: DatabaseSync | null = null;
let currentDbPath: string | null = null;

export function getDbPath(): string {
  if (process.env.ACCOUNTING_DB_PATH) {
    return process.env.ACCOUNTING_DB_PATH;
  }
  return path.join(process.cwd(), "data", "accounting.db");
}

export function getDb(): DatabaseSync {
  const targetPath = getDbPath();
  if (globalDb && currentDbPath === targetPath) {
    return globalDb;
  }
  if (globalDb) {
    try {
      globalDb.close();
    } catch {
      // ignore close errors during db path switch
    }
  }
  if (targetPath !== ":memory:") {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
  const db = new DatabaseSync(targetPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  initializeSchema(db);
  globalDb = db;
  currentDbPath = targetPath;
  return db;
}

export function resetDbConnectionForTests(): void {
  if (globalDb) {
    try {
      globalDb.close();
    } catch {
      // ignore
    }
  }
  globalDb = null;
  currentDbPath = null;
}

export function runInTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE;");
  try {
    const result = fn(db);
    db.exec("COMMIT;");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}
