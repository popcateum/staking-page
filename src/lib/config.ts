import { LocalizedError, type Locale } from "../i18n/locale";
import popstar from "./popstar.json" with { type: "json" };
import { getAddress, isAddress } from "ethers";
export const CHAIN_ID = 1213;
// First Prague execution block on Popcateum mainnet.
export const PRAGUE_BLOCK = 9_005_834;
export const GENESIS =
  "0x07fd751edea3b3a2d790002e4712b14e2d0e43670f25952d4734ee31b526fa1b";
export const DEPOSIT_CODE_HASH =
  "0x6c029a231254fadb724d63be769f75eedd66362df034a3e663252b49d062a666";
export const MAX_BATCH = 100;
export const MAX_TRANSACTION_GAS = 16_777_216n;
export interface BatchV2Deployment {
  address: string;
  deploymentBlock: number;
  deploymentBlockHash: string;
  deploymentTxHash: string;
}
export function validBatchV2Deployment(v: unknown): v is BatchV2Deployment {
  if (!v || typeof v !== "object") return false;
  const b = v as BatchV2Deployment;
  return (
    typeof b.address === "string" &&
    isAddress(b.address) &&
    !/^0x0{40}$/i.test(b.address) &&
    Number.isSafeInteger(b.deploymentBlock) &&
    b.deploymentBlock >= 0 &&
    typeof b.deploymentBlockHash === "string" &&
    /^0x[0-9a-f]{64}$/i.test(b.deploymentBlockHash) &&
    typeof b.deploymentTxHash === "string" &&
    /^0x[0-9a-f]{64}$/i.test(b.deploymentTxHash)
  );
}
export interface NetworkConfig {
  chainId: number;
  chainName: string;
  deploymentMode: "popstar" | "transaction";
  rpcUrl: string;
  beaconApiUrl?: string;
  beaconGenesisValidatorsRoot?: string;
  explorerUrl: string;
  depositAddress: string;
  depositDeploymentBlock: number | null;
  depositDeploymentBlockHash: string;
  depositDeploymentTxHash: string;
  batchAddress: string;
  batchV2?: BatchV2Deployment;
  genesisForkVersion: string;
  confirmations: number;
}
export function parseConfig(input: unknown): NetworkConfig {
  if (!input || typeof input !== "object")
    throw new LocalizedError(
      "Unable to read the network configuration.",
      "네트워크 설정을 읽을 수 없습니다.",
    );
  const x = input as Record<string, unknown>;
  if (x.batchV2 !== undefined && !validBatchV2Deployment(x.batchV2))
    throw new LocalizedError(
      "Invalid BatchDepositV2 deployment record.",
      "BatchDepositV2 배포 기록이 잘못되었습니다.",
    );
  if (x.chainId !== CHAIN_ID)
    throw new LocalizedError(
      "The Popcateum chain ID must be 1213.",
      "Popcateum 체인 ID는 1213이어야 합니다.",
    );
  const text = (key: string) =>
    typeof x[key] === "string" ? (x[key] as string).trim() : "";
  const address = (key: string) => {
    const v = text(key);
    if (v && (!isAddress(v) || /^0x0{40}$/i.test(v)))
      throw new LocalizedError(
        `${key} is not a valid contract address.`,
        `${key}: 올바른 계약 주소가 아닙니다.`,
      );
    return v ? getAddress(v) : "";
  };
  const rpcUrl = text("rpcUrl");
  const rpc = rpcUrl ? new URL(rpcUrl) : undefined;
  if (
    rpc &&
    (!["http:", "https:"].includes(rpc.protocol) ||
      rpc.username ||
      rpc.password)
  )
    throw new LocalizedError(
      "Use an HTTP or HTTPS RPC URL without embedded credentials.",
      "RPC URL에는 HTTP(S) 주소를 사용하고 비밀 인증값을 넣지 마세요.",
    );
  const fork = text("genesisForkVersion").toLowerCase();
  if (fork && !/^0x[0-9a-f]{8}$/.test(fork))
    throw new LocalizedError(
      "The genesisForkVersion value is invalid.",
      "genesisForkVersion 형식이 잘못되었습니다.",
    );
  const deploymentMode =
    x.deploymentMode === undefined ? "transaction" : x.deploymentMode;
  if (deploymentMode !== "popstar" && deploymentMode !== "transaction")
    throw new LocalizedError(
      "Unknown contract installation method.",
      "계약 설치 방식을 확인할 수 없습니다.",
    );
  const beaconRoot = text("beaconGenesisValidatorsRoot").toLowerCase();
  if (
    beaconRoot &&
    (!/^0x[0-9a-f]{64}$/.test(beaconRoot) || /^0x0+$/.test(beaconRoot))
  )
    throw new LocalizedError(
      "Invalid beacon genesis validators root.",
      "비콘 genesis 검증자 루트 형식이 잘못되었습니다.",
    );
  const deploymentBlock = x.depositDeploymentBlock;
  if (
    deploymentBlock !== null &&
    (!Number.isSafeInteger(deploymentBlock) || Number(deploymentBlock) < 0)
  )
    throw new LocalizedError(
      "Set the contract deployment block.",
      "계약 배포 블록을 설정하세요.",
    );
  const txHash = text("depositDeploymentTxHash").toLowerCase();
  if (txHash && !/^0x[0-9a-f]{64}$/.test(txHash))
    throw new LocalizedError(
      "The deployment transaction hash is invalid.",
      "배포 거래 해시 형식이 잘못되었습니다.",
    );
  const hash = text("depositDeploymentBlockHash").toLowerCase();
  if (hash && !/^0x[0-9a-f]{64}$/.test(hash))
    throw new LocalizedError(
      "The deployment block hash is invalid.",
      "배포 블록 해시 형식이 잘못되었습니다.",
    );
  if (
    !Number.isSafeInteger(x.confirmations) ||
    Number(x.confirmations) < 1 ||
    Number(x.confirmations) > 64
  )
    throw new LocalizedError(
      "The number of block confirmations must be between 1 and 64.",
      "확인 블록 수는 1~64여야 합니다.",
    );
  const explorerUrl = text("explorerUrl");
  if (
    explorerUrl &&
    !["http:", "https:"].includes(new URL(explorerUrl).protocol)
  )
    throw new LocalizedError(
      "The block explorer URL is invalid.",
      "탐색기 URL이 잘못되었습니다.",
    );
  return {
    chainId: CHAIN_ID,
    deploymentMode,
    chainName: text("chainName") || "Popcateum",
    rpcUrl,
    beaconApiUrl: text("beaconApiUrl") || "/beacon-api",
    beaconGenesisValidatorsRoot: beaconRoot,
    explorerUrl,
    depositAddress: address("depositAddress"),
    batchAddress: address("batchAddress"),
    ...(x.batchV2 !== undefined && { batchV2: x.batchV2 as BatchV2Deployment }),
    depositDeploymentBlock: deploymentBlock as number | null,
    depositDeploymentBlockHash: hash,
    depositDeploymentTxHash: txHash,
    genesisForkVersion: fork,
    confirmations: Number(x.confirmations),
  };
}
export function configIssues(
  c: NetworkConfig,
  locale: Locale = "ko",
): string[] {
  const issues: string[] = [];
  if (
    c.deploymentMode === "popstar" &&
    (c.depositAddress.toLowerCase() !== popstar.depositAddress ||
      c.batchAddress.toLowerCase() !== popstar.batchAddress ||
      c.depositDeploymentBlock !== popstar.depositDeploymentBlock ||
      c.depositDeploymentBlockHash !== popstar.depositDeploymentBlockHash ||
      c.genesisForkVersion !== popstar.genesisForkVersion ||
      c.depositDeploymentTxHash)
  )
    issues.push(
      locale === "ko"
        ? "Popstar 메인넷 계약 또는 포크 설정 불일치"
        : "Contract or fork configuration does not match Popstar mainnet",
    );
  if (!c.depositAddress || !c.batchAddress)
    issues.push(
      locale === "ko"
        ? "예치 계약과 BatchDeposit 주소 설정 대기"
        : "Deposit and BatchDeposit contract addresses are pending",
    );
  if (
    c.depositDeploymentBlock === null ||
    !c.depositDeploymentBlockHash ||
    (c.deploymentMode !== "popstar" && !c.depositDeploymentTxHash)
  )
    issues.push(
      locale === "ko"
        ? "예치 계약 배포 블록 확인 대기"
        : "Deposit contract deployment verification is pending",
    );
  if (!c.genesisForkVersion)
    issues.push(
      locale === "ko"
        ? "비콘 제네시스 포크 버전 확정 대기"
        : "Beacon genesis fork version is pending",
    );
  return issues;
}
export const short = (v: string, n = 6) =>
  v.length > n * 2 + 2 ? `${v.slice(0, n + 2)}…${v.slice(-n)}` : v;
