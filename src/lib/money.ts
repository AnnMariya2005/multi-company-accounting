/**
 * Exact integer minor-unit (fils) money arithmetic.
 * 1.00 major unit = 100 minor units (fils).
 * Never uses floating-point arithmetic for monetary totals.
 */

export function parseMoneyToFils(input: string | number): number {
  const raw = typeof input === "number" ? input.toFixed(2) : String(input).trim();
  if (!raw) {
    throw new Error("Amount is required");
  }
  const normalized = raw.replace(/,/g, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(normalized)) {
    throw new Error(`Invalid monetary amount: "${input}" (up to 2 decimal places allowed)`);
  }
  const negative = normalized.startsWith("-");
  const unsigned = negative ? normalized.slice(1) : normalized;
  const [wholePart, fracPart = ""] = unsigned.split(".");
  const paddedFrac = (fracPart + "00").slice(0, 2);
  const fils = Number(wholePart) * 100 + Number(paddedFrac);
  if (!Number.isSafeInteger(fils)) {
    throw new Error("Monetary amount exceeds safe integer range");
  }
  return negative ? -fils : fils;
}

export function parseQuantityToMilli(input: string | number): number {
  const raw = typeof input === "number" ? input.toString() : String(input).trim();
  if (!raw) {
    throw new Error("Quantity is required");
  }
  const normalized = raw.replace(/,/g, "");
  if (!/^\d+(\.\d{1,3})?$/.test(normalized)) {
    throw new Error(`Invalid quantity: "${input}" (positive number with up to 3 decimals)`);
  }
  const [wholePart, fracPart = ""] = normalized.split(".");
  const paddedFrac = (fracPart + "000").slice(0, 3);
  const milli = Number(wholePart) * 1000 + Number(paddedFrac);
  if (!Number.isSafeInteger(milli) || milli <= 0) {
    throw new Error("Quantity must be greater than zero");
  }
  return milli;
}

export function multiplyQtyMilliByUnitFils(qtyMilli: number, unitPriceFils: number): number {
  if (!Number.isInteger(qtyMilli) || !Number.isInteger(unitPriceFils)) {
    throw new Error("Line item values must be integer scaled units");
  }
  const product = BigInt(qtyMilli) * BigInt(unitPriceFils);
  const rounded = (product + (product >= 0n ? 500n : -500n)) / 1000n;
  const result = Number(rounded);
  if (!Number.isSafeInteger(result)) {
    throw new Error("Line total exceeds safe integer range");
  }
  return result;
}

export function formatFils(fils: number, currency?: string): string {
  const safeFils = Number.isFinite(fils) ? Math.trunc(fils) : 0;
  const negative = safeFils < 0;
  const abs = Math.abs(safeFils);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  const formattedWhole = whole.toLocaleString("en-US");
  const numStr = `${negative ? "-" : ""}${formattedWhole}.${frac}`;
  return currency ? `${numStr} ${currency}` : numStr;
}

export function formatMilli(milli: number): string {
  const safe = Math.trunc(milli);
  const whole = Math.floor(safe / 1000);
  const frac = safe % 1000;
  if (frac === 0) return String(whole);
  return `${whole}.${String(frac).padStart(3, "0").replace(/0+$/, "")}`;
}

export function filsToDecimalString(fils: number): string {
  const safe = Math.trunc(fils);
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${frac}`;
}

export function extractLast4(identifier: string): string {
  const cleaned = identifier.replace(/[^a-zA-Z0-9]/g, "");
  if (!cleaned) return "0000";
  return cleaned.slice(-4).padStart(4, "0");
}
