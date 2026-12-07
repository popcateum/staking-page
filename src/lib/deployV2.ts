import {
  AbiCoder,
  concat,
  getAddress,
  getCreateAddress,
  keccak256,
  toQuantity,
  type JsonRpcApiProvider,
} from "ethers";
import artifact from "../generated/batch-v2.json" with { type: "json" };
import popstar from "./popstar.json" with { type: "json" };
import { CHAIN_ID, GENESIS, MAX_TRANSACTION_GAS, parseConfig } from "./config";
import {
  batchRuntime,
  checkNetwork,
  checkWallet,
  type Wallet,
} from "./network";

export const deploymentConfig = parseConfig({
  ...popstar,
  chainId: CHAIN_ID,
  deploymentMode: "popstar",
  chainName: "Popcateum Mainnet",
  confirmations: 3,
  explorerUrl: "",
});
export const deploymentData = concat([
  artifact.bytecode,
  AbiCoder.defaultAbiCoder().encode(["address"], [popstar.depositAddress]),
]);
export const deploymentDataHash = keccak256(deploymentData);
export const deploymentArtifact = {
  compiler: artifact.compiler,
  sourceSHA256: artifact.sourceSHA256,
};

export interface DeploymentQuote {
  account: string;
  nonce: number;
  address: string;
  gas: bigint;
  gasPrice: bigint;
  fee: bigint;
  balance: bigint;
}
export interface DeploymentIntent {
  schema: 1;
  account: string;
  nonce: number;
  dataHash: string;
  created: string;
  hash?: string;
  state: "pending" | "verified" | "reverted";
}
export const deploymentStorageKey = (account: string) =>
  `pop-deploy-batch-v2:${GENESIS}:${account.toLowerCase()}`;

export function loadDeployment(account: string): DeploymentIntent | null {
  const raw = localStorage.getItem(deploymentStorageKey(account));
  if (!raw) return null;
  try {
    const r = JSON.parse(raw) as DeploymentIntent;
    if (
      r.schema !== 1 ||
      typeof r.account !== "string" ||
      r.account.toLowerCase() !== account.toLowerCase() ||
      !Number.isSafeInteger(r.nonce) ||
      r.nonce < 0 ||
      r.dataHash !== deploymentDataHash ||
      typeof r.created !== "string" ||
      !["pending", "verified", "reverted"].includes(r.state) ||
      (r.hash !== undefined && !/^0x[0-9a-f]{64}$/i.test(r.hash)) ||
      (r.state !== "pending" && !r.hash)
    )
      throw new Error();
    return r;
  } catch {
    throw new Error(
      "저장된 배포 기록이 현재 계약과 일치하지 않습니다. 기록을 보존하고 기존 배포 거래를 확인하세요.",
    );
  }
}
export function saveDeployment(r: DeploymentIntent) {
  localStorage.setItem(deploymentStorageKey(r.account), JSON.stringify(r));
}

export async function prepareDeployment(
  p: JsonRpcApiProvider,
  account: string,
): Promise<DeploymentQuote> {
  await checkNetwork(p, deploymentConfig);
  const [nonce, latestNonce, gas, price, balance, block] = await Promise.all([
    p.getTransactionCount(account, "pending"),
    p.getTransactionCount(account, "latest"),
    p.estimateGas({ from: account, data: deploymentData, value: 0n }),
    p.send("eth_gasPrice", []),
    p.getBalance(account, "pending"),
    p.getBlock("latest"),
  ]);
  if (nonce !== latestNonce)
    throw new Error(
      "이 계정에 대기 중인 거래가 있습니다. MetaMask에서 확인 후 다시 검토하세요.",
    );
  const gasLimit = (gas * 120n + 99n) / 100n,
    gasPrice = BigInt(price);
  if (
    !block ||
    gasLimit > MAX_TRANSACTION_GAS ||
    gasLimit > (block.gasLimit * 9n) / 10n
  )
    throw new Error("배포 거래가 거래 또는 블록 가스 한도를 초과합니다.");
  const fee = gasLimit * gasPrice;
  if (balance < fee)
    throw new Error("배포 가스비를 지불할 POP 잔액이 부족합니다.");
  return {
    account: getAddress(account),
    nonce,
    address: getCreateAddress({ from: account, nonce }),
    gas: gasLimit,
    gasPrice,
    fee,
    balance,
  };
}

function rejected(e: unknown) {
  const error = e as {
    code?: unknown;
    error?: { code?: unknown };
    info?: { error?: { code?: unknown } };
  };
  return (
    error?.code === 4001 ||
    error?.code === "ACTION_REJECTED" ||
    error?.error?.code === 4001 ||
    error?.info?.error?.code === 4001
  );
}

// Caller holds a Web Lock for this account for the whole request.
export async function sendDeployment(
  p: JsonRpcApiProvider,
  wallet: Wallet,
  reviewed: DeploymentQuote,
  isCurrent: () => boolean,
  onRecord: (r: DeploymentIntent | null) => void,
) {
  const old = loadDeployment(reviewed.account);
  if (old)
    throw new Error("기존 배포 기록이 있습니다. 먼저 배포 상태를 확인하세요.");
  const fresh = await prepareDeployment(p, reviewed.account);
  await checkWallet(wallet, reviewed.account, deploymentConfig);
  if (!isCurrent())
    throw new Error("지갑 연결이 변경되었습니다. 배포 내용을 다시 검토하세요.");
  if (
    fresh.nonce !== reviewed.nonce ||
    fresh.address !== reviewed.address ||
    fresh.fee > reviewed.fee
  )
    throw new Error(
      "예상 계약 주소 또는 수수료가 변경되었습니다. 배포 내용을 다시 검토하세요.",
    );
  const intent: DeploymentIntent = {
    schema: 1,
    account: fresh.account,
    nonce: fresh.nonce,
    dataHash: deploymentDataHash,
    created: new Date().toISOString(),
    state: "pending",
  };
  // Fail closed if storage is unavailable, before asking the wallet to send.
  saveDeployment(intent);
  onRecord(intent);
  try {
    const hash = await wallet.request({
      method: "eth_sendTransaction",
      params: [
        {
          from: fresh.account,
          chainId: toQuantity(CHAIN_ID),
          nonce: toQuantity(fresh.nonce),
          data: deploymentData,
          value: "0x0",
          gas: toQuantity(fresh.gas),
          gasPrice: toQuantity(fresh.gasPrice),
        },
      ],
    });
    if (typeof hash !== "string" || !/^0x[0-9a-f]{64}$/i.test(hash))
      throw new Error(
        "MetaMask에서 배포 거래 해시를 확인한 뒤 복구란에 입력하세요.",
      );
    intent.hash = hash;
    saveDeployment(intent);
    onRecord({ ...intent });
  } catch (e) {
    if (rejected(e)) {
      localStorage.removeItem(deploymentStorageKey(reviewed.account));
      onRecord(null);
    }
    throw e;
  }
}

export async function verifyDeployment(
  p: JsonRpcApiProvider,
  r: DeploymentIntent,
) {
  if (!r.hash || !/^0x[0-9a-f]{64}$/i.test(r.hash))
    throw new Error("배포 거래 해시를 입력하세요.");
  if (r.dataHash !== deploymentDataHash)
    throw new Error("저장된 배포 코드가 현재 계약과 다릅니다.");
  await checkNetwork(p, deploymentConfig);
  const [tx, receipt] = await Promise.all([
    p.getTransaction(r.hash),
    p.getTransactionReceipt(r.hash),
  ]);
  if (!tx)
    return { state: "pending" as const, confirmations: 0, matched: false };
  if (
    tx.hash.toLowerCase() !== r.hash.toLowerCase() ||
    tx.chainId !== BigInt(CHAIN_ID) ||
    tx.from.toLowerCase() !== r.account.toLowerCase() ||
    tx.to !== null ||
    tx.value !== 0n ||
    tx.nonce !== r.nonce ||
    tx.data.toLowerCase() !== deploymentData.toLowerCase()
  )
    throw new Error(
      "이 거래는 저장된 BatchDepositV2 배포 요청과 일치하지 않습니다.",
    );
  if (!receipt)
    return { state: "pending" as const, confirmations: 0, matched: true };
  const [block, head] = await Promise.all([
    p.getBlock(receipt.blockNumber),
    p.getBlockNumber(),
  ]);
  if (
    receipt.hash.toLowerCase() !== r.hash.toLowerCase() ||
    block?.hash !== receipt.blockHash
  )
    throw new Error(
      "배포 영수증이 정규 체인과 일치하지 않습니다. 다시 확인하세요.",
    );
  const confirmations = head - receipt.blockNumber + 1;
  if (confirmations < deploymentConfig.confirmations)
    return { state: "pending" as const, confirmations, matched: true };
  if (receipt.status === 0)
    return { state: "reverted" as const, confirmations, matched: true };
  const address = getCreateAddress({ from: r.account, nonce: r.nonce });
  if (
    receipt.status !== 1 ||
    receipt.contractAddress?.toLowerCase() !== address.toLowerCase()
  )
    throw new Error("배포 주소 또는 거래 성공 상태가 일치하지 않습니다.");
  const expectedCode = batchRuntime(popstar.depositAddress, 2);
  if ((await p.getCode(address)).toLowerCase() !== expectedCode.toLowerCase())
    throw new Error(
      "배포된 V2 코드 또는 표준 예치 대상이 빌드된 계약과 다릅니다.",
    );
  const manifest = {
    schema: "popcateum-deposit-deployment-v1",
    phase: "verified",
    chain_id: String(CHAIN_ID),
    genesis_hash: GENESIS,
    confirmations,
    contract_kind: "batch-v2",
    deposit_contract_address: popstar.depositAddress,
    batch_contract_address: address,
    runtime_code_keccak256: keccak256(expectedCode),
    deployment_block: receipt.blockNumber,
    deployment_block_hash: receipt.blockHash,
    transaction_hash: r.hash,
  };
  const network = {
    ...deploymentConfig,
    batchV2: {
      address,
      deploymentBlock: receipt.blockNumber,
      deploymentBlockHash: receipt.blockHash,
      deploymentTxHash: r.hash,
    },
  };
  return {
    state: "verified" as const,
    confirmations,
    matched: true,
    manifest,
    network,
  };
}

export type VerifiedDeployment = Extract<
  Awaited<ReturnType<typeof verifyDeployment>>,
  { state: "verified" }
>;
