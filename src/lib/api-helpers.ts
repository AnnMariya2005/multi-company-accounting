import { NextResponse } from "next/server";
import { ensureBaseConfig } from "@/db/bootstrap";
import { ForbiddenError, getCurrentUser, UnauthorizedError } from "./auth";
import { ConflictError, ValidationError } from "./accounting";
import type { AuthUser } from "./types";

export async function requireApiUser(): Promise<AuthUser> {
  ensureBaseConfig();
  const user = await getCurrentUser();
  if (!user) {
    throw new UnauthorizedError("Please sign in to continue");
  }
  return user;
}

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof UnauthorizedError) {
    return NextResponse.json({ error: err.message }, { status: 401 });
  }
  if (err instanceof ForbiddenError) {
    return NextResponse.json({ error: err.message }, { status: 403 });
  }
  if (err instanceof ConflictError) {
    return NextResponse.json({ error: err.message }, { status: 409 });
  }
  if (err instanceof ValidationError) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  if (err instanceof Error) {
    // Handle sqlite constraint errors gracefully
    if (err.message.includes("UNIQUE constraint failed")) {
      return NextResponse.json(
        { error: "A duplicate record already exists with those unique fields." },
        { status: 409 }
      );
    }
    console.error("Unhandled API error:", err);
    return NextResponse.json({ error: "An unexpected server error occurred." }, { status: 500 });
  }
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}
