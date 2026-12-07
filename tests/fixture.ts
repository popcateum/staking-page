import { bls12_381 as bls } from "@noble/curves/bls12-381.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  depositRoots,
  signingRoot,
  ETHEREUM_BLS_DST,
} from "../src/lib/deposits";
export const fork = "0xf00dba5e";
export function fixture(
  n = 1,
  forkVersion = fork,
  credentialPrefix = 1,
  amount = 32_000_000_000,
) {
  const secret = new Uint8Array(32);
  secret[31] = n;
  const pubkey = bls.longSignatures.getPublicKey(secret).toBytes();
  const credentials = new Uint8Array(32);
  credentials[0] = credentialPrefix;
  credentials[31] = 1;
  const msg = depositRoots(
    pubkey,
    credentials,
    new Uint8Array(96),
    BigInt(amount),
  ).messageRoot;
  const signature = bls.longSignatures
    .sign(
      bls.longSignatures.hash(signingRoot(msg, forkVersion), ETHEREUM_BLS_DST),
      secret,
    )
    .toBytes();
  const roots = depositRoots(pubkey, credentials, signature, BigInt(amount));
  return {
    pubkey: bytesToHex(pubkey),
    withdrawal_credentials: bytesToHex(credentials),
    signature: bytesToHex(signature),
    amount,
    deposit_data_root: bytesToHex(roots.dataRoot),
    deposit_message_root: bytesToHex(roots.messageRoot),
    fork_version: forkVersion.slice(2),
  };
}
