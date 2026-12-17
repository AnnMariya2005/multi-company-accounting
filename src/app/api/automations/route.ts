import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db/connection";
import { ForbiddenError } from "@/lib/auth";
import { handleApiError, requireApiUser } from "@/lib/api-helpers";

export async function GET() {
  try {
    const user = await requireApiUser();
    if (user.role !== "OWNER") {
      throw new ForbiddenError("Only the Owner can manage automations");
    }

    const db = getDb();
    const configs = db.prepare("SELECT * FROM automations_config ORDER BY rowid").all();
    const runs = db
      .prepare("SELECT * FROM automation_runs ORDER BY finished_at DESC LIMIT 30")
      .all();
    const reminders = db
      .prepare(
        `SELECT r.*, c.name AS company_name, c.currency
         FROM internal_reminders r
         JOIN companies c ON c.id = r.company_id
         WHERE r.status = 'ACTIVE'
         ORDER BY r.due_date ASC`
      )
      .all();

    return NextResponse.json({ configs, runs, reminders });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await requireApiUser();
    if (user.role !== "OWNER") {
      throw new ForbiddenError("Only the Owner can toggle or configure automations");
    }

    const body = (await req.json()) as {
      id: string;
      isEnabled?: boolean;
      scheduleConfig?: Record<string, unknown>;
    };

    const db = getDb();
    if (typeof body.isEnabled === "boolean") {
      db.prepare("UPDATE automations_config SET is_enabled = ? WHERE id = ?").run(
        body.isEnabled ? 1 : 0,
        body.id
      );
    }
    if (body.scheduleConfig) {
      db.prepare("UPDATE automations_config SET schedule_config = ? WHERE id = ?").run(
        JSON.stringify(body.scheduleConfig),
        body.id
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
