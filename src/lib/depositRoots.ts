import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes } from "@noble/hashes/utils.js";
const zero = (n: number) => new Uint8Array(n);
const hash = (...parts: Uint8Array[]) => sha256(concatBytes(...parts));
export function depositRoots(
  pubkey: Uint8Array,
  credentials: Uint8Array,
  signature: Uint8Array,
  amountGwei = 32_000_000_000n,
) {
  const pubRoot = hash(pubkey, zero(16));
  const amount = zero(32);
  new DataView(amount.buffer).setBigUint64(0, amountGwei, true);
  const left = hash(pubRoot, credentials);
  const messageRoot = hash(left, hash(amount, zero(32)));
  const sigRoot = hash(
    hash(signature.slice(0, 64)),
    hash(signature.slice(64), zero(32)),
  );
  return { messageRoot, dataRoot: hash(left, hash(amount, sigRoot)) };
}
