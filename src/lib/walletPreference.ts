export const walletPreferenceKey = "popcateum-staking:wallet:v1";
export type WalletPreference =
  { provider: string; account: string } | "disconnected";

export function readWalletPreference(): WalletPreference | null {
  try {
    const raw = localStorage.getItem(walletPreferenceKey);
    if (raw === null) return null;
    const value = JSON.parse(raw);
    if (
      typeof value?.provider === "string" &&
      typeof value.account === "string" &&
      /^0x[0-9a-f]{40}$/i.test(value.account)
    )
      return value;
  } catch {
    // An unreadable preference cannot identify a previous wallet.
  }
  return "disconnected";
}

export function saveWalletPreference(preference: WalletPreference) {
  try {
    localStorage.setItem(walletPreferenceKey, JSON.stringify(preference));
  } catch {
    // A wallet can still be used for this visit when storage is unavailable.
  }
}
