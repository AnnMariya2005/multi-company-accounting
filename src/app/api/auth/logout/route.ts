import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, revokeSessionByToken, SESSION_COOKIE_NAME } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (token) {
    revokeSessionByToken(token);
  }
  if (user) {
    writeAuditLog({
      userId: user.id,
      userName: user.full_name,
      action: "LOGOUT",
      affectedRecord: `user:${user.username}`,
      result: "SUCCESS",
    });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return res;
}
