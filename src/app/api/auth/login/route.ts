import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db/connection";
import { ensureBaseConfig } from "@/db/bootstrap";
import { createSession, SESSION_COOKIE_NAME, verifyPassword } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { handleApiError } from "@/lib/api-helpers";

export async function POST(req: NextRequest) {
  try {
    ensureBaseConfig();
    const body = (await req.json()) as { username?: string; password?: string };
    const username = body.username?.trim();
    const password = body.password;

    if (!username || !password) {
      return NextResponse.json({ error: "Username and password are required" }, { status: 400 });
    }

    const db = getDb();
    const user = db
      .prepare("SELECT * FROM users WHERE LOWER(username) = LOWER(?)")
      .get(username) as
      | {
          id: string;
          username: string;
          full_name: string;
          role: string;
          password_hash: string;
          is_active: number;
        }
      | undefined;

    if (!user || !verifyPassword(password, user.password_hash)) {
      writeAuditLog({
        userId: user?.id || "anonymous",
        userName: username,
        action: "LOGIN",
        affectedRecord: `user:${username}`,
        result: "DENIED",
        details: "Invalid credentials",
      });
      return NextResponse.json({ error: "Invalid username or password" }, { status: 401 });
    }

    if (user.is_active !== 1) {
      writeAuditLog({
        userId: user.id,
        userName: user.full_name,
        action: "LOGIN",
        affectedRecord: `user:${user.username}`,
        result: "DENIED",
        details: "Account access has been revoked",
      });
      return NextResponse.json({ error: "Your account access has been revoked by the owner" }, { status: 403 });
    }

    const { token, expiresAt } = createSession(user.id);
    writeAuditLog({
      userId: user.id,
      userName: user.full_name,
      action: "LOGIN",
      affectedRecord: `user:${user.username}`,
      result: "SUCCESS",
    });

    const res = NextResponse.json({
      ok: true,
      user: {
        id: user.id,
        username: user.username,
        full_name: user.full_name,
        role: user.role,
      },
    });
    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      expires: new Date(expiresAt),
    });
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
