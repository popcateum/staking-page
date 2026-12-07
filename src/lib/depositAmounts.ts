import type { Deposit } from "./deposits";

export const GWEI_PER_POP = 1_000_000_000;
export const ACTIVATION_GWEI = 32 * GWEI_PER_POP;
const MAX_COMPOUNDING_GWEI = 2048 * GWEI_PER_POP;
export type DepositPurpose = "new" | "recorded";

export function validDepositAmount(
  amount: unknown,
  compounding: boolean,
  purpose: DepositPurpose = "new",
): amount is number {
  // Earlier versions accepted first deposits from 1 POP. Their receipts are still verifiable.
  const minimum = purpose === "recorded" ? GWEI_PER_POP : ACTIVATION_GWEI;
  return (
    typeof amount === "number" &&
    Number.isSafeInteger(amount) &&
    (compounding
      ? amount >= minimum && amount <= MAX_COMPOUNDING_GWEI
      : amount === ACTIVATION_GWEI)
  );
}

export const totalGwei = (rows: Deposit[]) =>
  rows.reduce((sum, row) => sum + BigInt(row.amount), 0n);

export const formatDepositAmount = (gwei: bigint | number, locale: string) =>
  (Number(gwei) / GWEI_PER_POP).toLocaleString(locale, {
    maximumFractionDigits: 9,
  });

// The deployed batch contract forwards exactly 32 POP to each public key.
export function depositGroups(rows: Deposit[], useV2 = false): Deposit[][] {
  if (useV2) return rows.length ? [rows] : [];
  const batch = rows.filter((row) => row.amount === ACTIVATION_GWEI);
  const singles = rows
    .filter((row) => row.amount !== ACTIVATION_GWEI)
    .map((row) => [row]);
  return batch.length ? [batch, ...singles] : singles;
}
