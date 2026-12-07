import { LocalizedError, errorText } from "../i18n/locale";
import { depositRoots } from "./depositRoots";
export { depositRoots } from "./depositRoots";
import { bls12_381 } from "@noble/curves/bls12-381.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, concatBytes } from "@noble/hashes/utils.js";
import { getAddress } from "ethers";
import { MAX_BATCH } from "./config";
import { validDepositAmount } from "./depositAmounts";
export const ETHEREUM_BLS_DST = "BLS_SIG_BLS12381G2_XMD:SHA-256_SSWU_RO_POP_";
export interface Deposit {
  pubkey: string;
  withdrawal_credentials: string;
  signature: string;
  deposit_data_root: string;
  deposit_message_root: string;
  amount: number;
  fork_version: string;
  source: string;
  withdrawalAddress: string | null;
}
export interface PublicFile {
  name: string;
  text: string;
}
const zero = (n: number) => new Uint8Array(n);
const hash = (...parts: Uint8Array[]) => sha256(concatBytes(...parts));
export function signingRoot(messageRoot: Uint8Array, forkVersion: string) {
  const forkDataRoot = hash(
    hexToBytes(forkVersion.replace(/^0x/, "")),
    zero(28),
    zero(32),
  );
  const domain = concatBytes(
    new Uint8Array([3, 0, 0, 0]),
    forkDataRoot.slice(0, 28),
  );
  return hash(messageRoot, domain);
}
function field(row: Record<string, unknown>, name: string, size: number) {
  const v = row[name];
  if (
    typeof v !== "string" ||
    !new RegExp(`^(0x)?[0-9a-fA-F]{${size * 2}}$`).test(v)
  )
    throw new LocalizedError(
      `${name} must be ${size} bytes.`,
      `${name}: ${size}바이트 값이 필요합니다.`,
    );
  return v.replace(/^0x/, "").toLowerCase();
}
export function validateDeposit(
  input: unknown,
  configuredFork: string,
  source: string,
): Deposit {
  if (!/^0x[0-9a-fA-F]{8}$/.test(configuredFork))
    throw new LocalizedError(
      "Deposits are available once the operator sets the beacon fork version.",
      "운영자의 비콘 포크 버전 설정 전에는 예치할 수 없습니다.",
    );
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new LocalizedError(
      "This is not a valid public deposit_data record.",
      "올바른 공개 deposit_data 레코드가 아닙니다.",
    );
  const row = input as Record<string, unknown>;
  if (
    "crypto" in row ||
    "mnemonic" in row ||
    "private_key" in row ||
    "secret" in row
  )
    throw new LocalizedError(
      "This file contains private key material. Select only a public deposit_data.json file.",
      "개인키 파일을 사용할 수 없습니다. 공개 deposit_data.json만 선택하세요.",
    );
  const pubkey = field(row, "pubkey", 48),
    credentials = field(row, "withdrawal_credentials", 32),
    signature = field(row, "signature", 96);
  const fork = field(row, "fork_version", 4);
  if (fork !== configuredFork.slice(2).toLowerCase())
    throw new LocalizedError(
      "The deposit data fork version does not match the Popcateum configuration.",
      "예치 데이터의 포크 버전이 Popcateum 설정과 다릅니다.",
    );
  const prefix = credentials.slice(0, 2);
  if (!["00", "01", "02"].includes(prefix))
    throw new LocalizedError(
      "Use 0x00, 0x01 or 0x02 withdrawal credentials.",
      "출금 자격은 0x00, 0x01 또는 0x02를 사용하세요.",
    );
  const amount =
    typeof row.amount === "string" && /^\d+$/.test(row.amount)
      ? Number(row.amount)
      : row.amount;
  if (!validDepositAmount(amount, prefix === "02"))
    throw new LocalizedError(
      "Use whole gwei for the initial deposit. Enter 32–2,048 POP for 0x02, or exactly 32 POP for 0x00 and 0x01.",
      "신규 예치액은 정수 gwei로 지정하세요. 0x02는 32~2,048 POP, 0x00과 0x01은 32 POP을 지원합니다.",
    );
  let withdrawalAddress: string | null = null;
  if (prefix !== "00") {
    if (
      credentials.slice(2, 24) !== "0".repeat(22) ||
      credentials.slice(24) === "0".repeat(40)
    )
      throw new LocalizedError(
        `The address or padding in the 0x${prefix} withdrawal credentials is invalid.`,
        `0x${prefix} 출금 자격의 주소 또는 패딩이 잘못되었습니다.`,
      );
    withdrawalAddress = getAddress("0x" + credentials.slice(24));
  } else if (credentials.slice(2) === "0".repeat(62))
    throw new LocalizedError(
      "The BLS withdrawal credentials are empty.",
      "BLS 출금 자격이 비어 있습니다.",
    );
  const roots = depositRoots(
    hexToBytes(pubkey),
    hexToBytes(credentials),
    hexToBytes(signature),
    BigInt(amount),
  );
  if (
    bytesToHex(roots.dataRoot) !== field(row, "deposit_data_root", 32) ||
    bytesToHex(roots.messageRoot) !== field(row, "deposit_message_root", 32)
  )
    throw new LocalizedError(
      "The SSZ roots do not match the deposit data.",
      "예치 데이터의 SSZ 루트가 일치하지 않습니다.",
    );
  let valid = false;
  try {
    const message = bls12_381.longSignatures.hash(
      signingRoot(roots.messageRoot, configuredFork),
      ETHEREUM_BLS_DST,
    );
    valid = bls12_381.longSignatures.verify(
      hexToBytes(signature),
      message,
      hexToBytes(pubkey),
    );
  } catch {
    valid = false;
  }
  if (!valid)
    throw new LocalizedError(
      "The BLS signature is invalid for the Popcateum signing domain.",
      "Popcateum 도메인에 대한 BLS 서명이 유효하지 않습니다.",
    );
  return {
    pubkey: "0x" + pubkey,
    withdrawal_credentials: "0x" + credentials,
    signature: "0x" + signature,
    deposit_data_root: "0x" + bytesToHex(roots.dataRoot),
    deposit_message_root: "0x" + bytesToHex(roots.messageRoot),
    amount,
    fork_version: "0x" + fork,
    source,
    withdrawalAddress,
  };
}
export function validateFiles(
  files: PublicFile[],
  fork: string,
  progress?: (n: number, total: number) => void,
): Deposit[] {
  if (files.length === 0 || files.length > 20)
    throw new LocalizedError(
      "Select between 1 and 20 public deposit data files.",
      "공개 예치 데이터 파일을 1~20개 선택하세요.",
    );
  const entries: { value: unknown; source: string; index: number }[] = [];
  for (const f of files) {
    if (new TextEncoder().encode(f.text).length > 2_000_000)
      throw new LocalizedError(
        `${f.name}: Files must be 2 MB or smaller.`,
        `${f.name}: 파일은 2 MB 이하여야 합니다.`,
      );
    let parsed: unknown;
    try {
      parsed = JSON.parse(f.text);
    } catch {
      throw new LocalizedError(
        `${f.name}: Invalid JSON.`,
        `${f.name}: JSON 형식이 잘못되었습니다.`,
      );
    }
    if (!Array.isArray(parsed))
      throw new LocalizedError(
        `${f.name}: Select a public deposit_data array. Do not select keystore or private key files.`,
        `${f.name}: 공개 deposit_data 배열만 지원합니다. 키스토어·개인키 파일을 선택하지 마세요.`,
      );
    parsed.forEach((value, index) =>
      entries.push({ value, index, source: f.name }),
    );
  }
  if (entries.length === 0 || entries.length > MAX_BATCH)
    throw new LocalizedError(
      `Load between 1 and ${MAX_BATCH} validators at a time.`,
      `한 번에 검증자 1~${MAX_BATCH}개를 불러올 수 있습니다.`,
    );
  const seen = new Set<string>();
  return entries.map(({ value, source, index }, i) => {
    let d: Deposit;
    try {
      d = validateDeposit(value, fork, source);
    } catch (error) {
      const detail = errorText(error);
      throw new LocalizedError(
        `${source} · row ${index + 1}: ${detail.en}`,
        `${source} · ${index + 1}번: ${detail.ko}`,
      );
    }
    if (seen.has(d.pubkey))
      throw new LocalizedError(
        `${source} · row ${index + 1}: Duplicate validator public key.`,
        `${source} · ${index + 1}번: 중복된 검증자 공개키입니다.`,
      );
    seen.add(d.pubkey);
    progress?.(i + 1, entries.length);
    return d;
  });
}
