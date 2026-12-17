import { redirect } from "next/navigation";
import { ensureBaseConfig } from "@/db/bootstrap";
import { getCurrentUser } from "@/lib/auth";

export default async function HomePage() {
  ensureBaseConfig();
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }
  if (user.role === "INVOICE_STAFF") {
    redirect("/invoicing");
  }
  if (user.role === "OWNER" || user.can_view_sales_profit) {
    redirect("/dashboard");
  }
  redirect("/invoices");
}
