export const MAX_AMOUNT_MINOR = 999_999_999_999;

export function amountMinor(value: string | number): number {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) throw new RangeError("Invalid monetary precision.");
  const amount = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(amount) || amount > MAX_AMOUNT_MINOR) throw new RangeError("Amount out of range.");
  return amount;
}

export function rupees(minor: number): string {
  if (!Number.isSafeInteger(minor) || minor < 0 || minor > MAX_AMOUNT_MINOR) {
    throw new RangeError("Amount out of range.");
  }
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, "0")}`;
}
