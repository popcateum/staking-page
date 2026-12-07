import { LocalizedError } from "../i18n/locale";
import {
  BrowserProvider,
  type JsonRpcApiProvider,
  Interface,
  keccak256,
  getBytes,
  hexlify,
  zeroPadValue,
  toQuantity,
  formatEther,
} from "ethers";
import popstar from "./popstar.json" with { type: "json" };
import batch from "../generated/batch.json" with { type: "json" };
import batchV2 from "../generated/batch-v2.json" with { type: "json" };
import deposit from "../generated/deposit.json" with { type: "json" };
import {
  GENESIS,
  PRAGUE_BLOCK,
  DEPOSIT_CODE_HASH,
  type NetworkConfig,
  configIssues,
  MAX_BATCH,
  MAX_TRANSACTION_GAS,
  validBatchV2Deployment,
  type BatchV2Deployment,
} from "./config";
import type { Deposit } from "./deposits";
import {
  ACTIVATION_GWEI,
  GWEI_PER_POP,
  depositGroups,
  totalGwei,
  validDepositAmount,
  type DepositPurpose,
} from "./depositAmounts";
export const batchABI = new Interface(batch.abi);
export const batchV2ABI = new Interface(batchV2.abi);
export const depositABI = new Interface(deposit.abi);
export interface Wallet {
  request(args: { method: string; params?: unknown[] | object }): Promise<any>;
  on?(event: string, fn: (...args: any[]) => void): void;
  removeListener?(event: string, fn: (...args: any[]) => void): void;
}
export const walletRpc = (wallet: Wallet) =>
  new BrowserProvider(wallet, undefined, { cacheTimeout: -1 });
export const calldata = (rows: Deposit[]) =>
  batchABI.encodeFunctionData("batchDeposit", [rows]);
export function depositTransaction(
  c: NetworkConfig,
  rows: Deposit[],
  purpose: DepositPurpose = "new",
  recordedV2?: BatchV2Deployment,
) {
  const v2 = purpose === "new" ? c.batchV2 : recordedV2;
  if (
    !rows.length ||
    rows.length > MAX_BATCH ||
    new Set(rows.map((d) => d.pubkey.toLowerCase())).size !== rows.length ||
    rows.some(
      (d) =>
        !validDepositAmount(
          d.amount,
          d.withdrawal_credentials.startsWith("0x02"),
          v2 ? "new" : purpose,
        ),
    )
  )
    throw new LocalizedError(
      "Invalid deposit amount.",
      "예치 금액이 잘못되었습니다.",
    );
  const value = totalGwei(rows) * BigInt(GWEI_PER_POP);
  if (v2)
    return {
      to: v2.address,
      value,
      data: batchV2ABI.encodeFunctionData("batchDeposit", [rows]),
    };
  if (rows.every((d) => d.amount === ACTIVATION_GWEI))
    return { to: c.batchAddress, value, data: calldata(rows) };
  if (rows.length !== 1)
    throw new LocalizedError(
      "The standard deposit contract accepts one validator per transaction.",
      "표준 예치 계약은 거래당 한 검증자의 예치를 받습니다.",
    );
  const [d] = rows;
  return {
    to: c.depositAddress,
    value,
    data: depositABI.encodeFunctionData("deposit", [
      d.pubkey,
      d.withdrawal_credentials,
      d.signature,
      d.deposit_data_root,
    ]),
  };
}
export function batchRuntime(target: string, version: 1 | 2 = 1) {
  const artifact = version === 2 ? batchV2 : batch;
  const bytes = getBytes(artifact.deployedBytecode);
  for (const refs of Object.values(artifact.immutableReferences))
    for (const ref of refs)
      bytes.set(getBytes(zeroPadValue(target, 32)), ref.start);
  return hexlify(bytes);
}
export async function checkBatchV2(
  p: JsonRpcApiProvider,
  c: NetworkConfig,
  v2: BatchV2Deployment,
) {
  if (!validBatchV2Deployment(v2))
    throw new LocalizedError(
      "Invalid BatchDepositV2 deployment record.",
      "BatchDepositV2 배포 기록이 잘못되었습니다.",
    );
  const [code, receipt, block, head] = await Promise.all([
    p.getCode(v2.address),
    p.getTransactionReceipt(v2.deploymentTxHash),
    p.getBlock(v2.deploymentBlock),
    p.getBlockNumber(),
  ]);
  if (
    code.toLowerCase() !== batchRuntime(c.depositAddress, 2).toLowerCase() ||
    !receipt ||
    receipt.status !== 1 ||
    receipt.contractAddress?.toLowerCase() !== v2.address.toLowerCase() ||
    receipt.blockNumber !== v2.deploymentBlock ||
    receipt.blockHash.toLowerCase() !== v2.deploymentBlockHash.toLowerCase() ||
    block?.hash?.toLowerCase() !== v2.deploymentBlockHash.toLowerCase() ||
    head - v2.deploymentBlock + 1 < c.confirmations
  )
    throw new LocalizedError(
      "BatchDepositV2 code, target or confirmed deployment does not match.",
      "BatchDepositV2 코드·예치 대상 또는 확정된 배포 기록이 일치하지 않습니다.",
    );
}
export async function checkNetwork(p: JsonRpcApiProvider, c: NetworkConfig) {
  const issues = configIssues(c, "ko");
  if (issues.length)
    throw new LocalizedError(
      configIssues(c, "en").join(" · "),
      issues.join(" · "),
    );
  const [id, genesis, code, wrapper, activation] = await Promise.all([
    p.send("eth_chainId", []),
    p.getBlock(0),
    p.getCode(c.depositAddress),
    p.getCode(c.batchAddress),
    p.getBlock(c.depositDeploymentBlock!),
  ]);
  if (BigInt(id) !== 1213n || genesis?.hash?.toLowerCase() !== GENESIS)
    throw new LocalizedError(
      "The RPC endpoint is on a different chain from the original Popcateum network.",
      "RPC가 Popcateum 원본 체인이 아닙니다.",
    );
  if (activation?.hash !== c.depositDeploymentBlockHash)
    throw new LocalizedError(
      "The configured contract activation block is missing from the canonical chain.",
      "설정된 계약 설치 블록이 정규 체인과 일치하지 않습니다.",
    );
  if (
    keccak256(code) !== DEPOSIT_CODE_HASH ||
    wrapper.toLowerCase() !== batchRuntime(c.depositAddress).toLowerCase()
  )
    throw new LocalizedError(
      "The contract code or deposit target does not match the configuration.",
      "설정된 계약 코드 또는 예치 대상이 일치하지 않습니다.",
    );
  // Popstar installs both runtimes during the state transition at this block.
  if (c.deploymentMode === "popstar") return;
  const receipt = await p.getTransactionReceipt(c.depositDeploymentTxHash);
  if (
    !receipt ||
    receipt.status !== 1 ||
    receipt.contractAddress?.toLowerCase() !== c.depositAddress.toLowerCase() ||
    receipt.blockNumber !== c.depositDeploymentBlock ||
    receipt.blockHash.toLowerCase() !== c.depositDeploymentBlockHash
  )
    throw new LocalizedError(
      "The deployment record does not match the standard deposit contract.",
      "표준 예치 계약의 배포 기록이 일치하지 않습니다.",
    );
}
export async function depositedKeys(
  p: JsonRpcApiProvider,
  c: NetworkConfig,
  progress?: (n: number, total: number) => void,
) {
  const head = await p.getBlockNumber(),
    keys = new Set<string>();
  const snapshot = await p.getBlock(head);
  let eventCount = 0;
  for (let start = c.depositDeploymentBlock!; start <= head; start += 1000) {
    const end = Math.min(start + 999, head);
    const logs = await p.getLogs({
      address: c.depositAddress,
      topics: [depositABI.getEvent("DepositEvent")!.topicHash],
      fromBlock: start,
      toBlock: end,
    });
    eventCount += logs.length;
    for (const log of logs)
      keys.add(String(depositABI.parseLog(log)!.args.pubkey).toLowerCase());
    progress?.(
      end - c.depositDeploymentBlock! + 1,
      head - c.depositDeploymentBlock! + 1,
    );
  }
  const result = await p.call({
    to: c.depositAddress,
    data: depositABI.encodeFunctionData("get_deposit_count"),
    blockTag: head,
  });
  const countBytes = getBytes(
    depositABI.decodeFunctionResult("get_deposit_count", result)[0],
  );
  const count = new DataView(
    countBytes.buffer,
    countBytes.byteOffset,
    8,
  ).getBigUint64(0, true);
  if (
    count !== BigInt(eventCount) ||
    (await p.getBlock(head))?.hash !== snapshot?.hash
  )
    throw new LocalizedError(
      "The deposit history is incomplete or the chain has reorganized. Check again.",
      "예치 이력이 누락되었거나 체인이 재구성되었습니다. 다시 확인하세요.",
    );
  return keys;
}
export interface Quote {
  transaction: ReturnType<typeof depositTransaction>;
  batchV2?: BatchV2Deployment;
  gas: bigint;
  gasPrice: bigint;
  fee: bigint;
  balance: bigint;
  block: number;
}
export async function prepare(
  p: JsonRpcApiProvider,
  c: NetworkConfig,
  account: string,
  rows: Deposit[],
  progress?: (n: number, total: number) => void,
): Promise<Quote> {
  if (!rows.length)
    throw new LocalizedError(
      "Select at least one validator to deposit to.",
      "예치할 검증자를 선택하세요.",
    );
  await checkNetwork(p, c);
  if (c.batchV2) await checkBatchV2(p, c, c.batchV2);
  if (
    c.deploymentMode === "popstar" ||
    rows.some((d) => d.withdrawal_credentials.startsWith("0x02"))
  ) {
    // ethers' formatted Block omits the EIP-7685 requestsHash.
    const head = await p.send("eth_getBlockByNumber", ["latest", false]);
    const blockNumber = Number(head?.number);
    if (
      !/^0x[0-9a-f]{64}$/i.test(head?.requestsHash ?? "") ||
      (c.deploymentMode === "popstar" &&
        (!Number.isSafeInteger(blockNumber) || blockNumber < PRAGUE_BLOCK))
    )
      throw new LocalizedError(
        "Your wallet RPC has not returned a Prague or later block with execution requests. Check the RPC and its sync status before depositing.",
        "지갑 RPC에서 실행 요청을 지원하는 Prague 이후 블록을 확인할 수 없습니다. 예치하기 전에 RPC의 네트워크와 동기화 상태를 확인하세요.",
      );
  }
  const existing = await depositedKeys(p, c, progress);
  if (rows.some((d) => existing.has(d.pubkey)))
    throw new LocalizedError(
      "A selected public key already has a deposit. Sending more POP cannot recover an earlier deposit. Remove that key to continue.",
      "이미 예치된 공개키가 있습니다. 추가 송금으로 이전 예치금을 복구할 수 없습니다. 해당 키를 선택에서 제외하세요.",
    );
  const transaction = depositTransaction(
    c,
    depositGroups(rows, !!c.batchV2)[0],
  );
  const [gas, price, balance, block] = await Promise.all([
    p.estimateGas({
      from: account,
      ...transaction,
    }),
    p.send("eth_gasPrice", []),
    p.getBalance(account, "pending"),
    p.getBlock("latest"),
  ]);
  const limit = (gas * 120n + 99n) / 100n,
    gasPrice = BigInt(price);
  if (
    !block ||
    limit > (block.gasLimit * 9n) / 10n ||
    limit > MAX_TRANSACTION_GAS
  )
    throw new LocalizedError(
      "This batch exceeds the transaction or block gas limit. Select fewer validators.",
      "거래 또는 블록 가스 한도를 초과합니다. 선택한 검증자 수를 줄이세요.",
    );
  if (balance < totalGwei(rows) * BigInt(GWEI_PER_POP) + limit * gasPrice)
    throw new LocalizedError(
      "Your POP balance does not cover the deposit and the maximum gas fee.",
      "예치금과 최대 수수료를 지불할 POP 잔액이 부족합니다.",
    );
  return {
    transaction,
    batchV2: c.batchV2,
    gas: limit,
    gasPrice,
    fee: limit * gasPrice,
    balance,
    block: block.number,
  };
}
export interface Intent {
  account: string;
  rows: Deposit[];
  // Absent in old records: reconstruct the original V1/direct transaction.
  batchV2?: BatchV2Deployment;
  remainingKeys?: string[];
  created: string;
  hash?: string;
  blockNumber?: number;
  state: "pending" | "confirmed" | "reverted";
}
export const storageKey = (c: NetworkConfig, a: string) =>
  `pop-deposit-v1:${GENESIS}:${c.depositAddress.toLowerCase()}:${c.batchAddress.toLowerCase()}:${a.toLowerCase()}`;
export function saveIntent(c: NetworkConfig, i: Intent) {
  localStorage.setItem(storageKey(c, i.account), JSON.stringify(i));
}
export function loadIntent(c: NetworkConfig, a: string): Intent | null {
  const value = localStorage.getItem(storageKey(c, a));
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Intent;
    if (
      !parsed ||
      typeof parsed.account !== "string" ||
      parsed.account.toLowerCase() !== a.toLowerCase() ||
      !["pending", "confirmed", "reverted"].includes(parsed.state) ||
      typeof parsed.created !== "string" ||
      !Array.isArray(parsed.rows) ||
      !parsed.rows.length ||
      parsed.rows.length > 100 ||
      (parsed.batchV2 !== undefined &&
        !validBatchV2Deployment(parsed.batchV2)) ||
      (parsed.remainingKeys !== undefined &&
        (!Array.isArray(parsed.remainingKeys) ||
          parsed.remainingKeys.length + parsed.rows.length > 100 ||
          !parsed.remainingKeys.every(
            (key) => typeof key === "string" && /^0x[0-9a-f]{96}$/.test(key),
          ))) ||
      (parsed.blockNumber !== undefined &&
        (!Number.isSafeInteger(parsed.blockNumber) ||
          parsed.blockNumber < 0)) ||
      (parsed.hash !== undefined && !/^0x[0-9a-fA-F]{64}$/.test(parsed.hash))
    )
      throw new Error("invalid journal");
    for (const row of parsed.rows) {
      if (
        !row ||
        typeof row.withdrawal_credentials !== "string" ||
        !validDepositAmount(
          row.amount,
          row.withdrawal_credentials.startsWith("0x02"),
          "recorded",
        )
      )
        throw new Error("invalid journal deposit");
      for (const [key, bytes] of [
        ["pubkey", 48],
        ["withdrawal_credentials", 32],
        ["signature", 96],
        ["deposit_data_root", 32],
      ] as const)
        if (
          typeof row[key] !== "string" ||
          !new RegExp(`^0x[0-9a-fA-F]{${bytes * 2}}$`).test(row[key])
        )
          throw new Error("invalid journal encoding");
    }
    return parsed;
  } catch {
    throw new LocalizedError(
      "The saved transaction record could not be read. Keep the record and check the transaction.",
      "저장된 거래 기록을 읽을 수 없습니다. 기록을 보존하고 거래를 확인하세요.",
    );
  }
}
export async function walletAccount(w: Wallet) {
  const accounts = await w.request({ method: "eth_accounts" });
  return String(accounts[0] || "");
}
export async function checkWalletActivation(w: Wallet, c: NetworkConfig) {
  if (c.deploymentMode !== "popstar") return;
  const activation = await w.request({
    method: "eth_getBlockByNumber",
    params: [toQuantity(popstar.depositDeploymentBlock), false],
  });
  if (activation?.hash?.toLowerCase() !== popstar.depositDeploymentBlockHash)
    throw new LocalizedError(
      "Your wallet does not see the Popstar mainnet block. Check its Popcateum RPC and sync status.",
      "지갑에서 운영 Popstar 블록을 확인할 수 없습니다. 지갑의 Popcateum RPC와 동기화 상태를 확인하세요.",
    );
}
export async function checkWallet(
  w: Wallet,
  account: string,
  c: NetworkConfig,
) {
  await checkWalletActivation(w, c);
  const [id, a, g] = await Promise.all([
    w.request({ method: "eth_chainId" }),
    walletAccount(w),
    w.request({ method: "eth_getBlockByNumber", params: ["0x0", false] }),
  ]);
  if (
    BigInt(id) !== 1213n ||
    a.toLowerCase() !== account.toLowerCase() ||
    g?.hash?.toLowerCase() !== GENESIS
  )
    throw new LocalizedError(
      "Your wallet account or Popcateum network changed. Reconnect your wallet.",
      "지갑 계정 또는 Popcateum 네트워크가 변경되었습니다. 다시 연결하세요.",
    );
}
export async function verifyIntent(
  p: JsonRpcApiProvider,
  c: NetworkConfig,
  i: Intent,
) {
  if (!i.hash || !/^0x[0-9a-fA-F]{64}$/.test(i.hash))
    throw new LocalizedError(
      "Enter a transaction hash to check.",
      "확인할 거래 해시가 필요합니다.",
    );
  await checkNetwork(p, c);
  if (i.batchV2) await checkBatchV2(p, c, i.batchV2);
  const [tx, r] = await Promise.all([
    p.getTransaction(i.hash),
    p.getTransactionReceipt(i.hash),
  ]);
  if (!tx)
    return { state: "pending" as const, confirmations: 0, matched: false };
  const expected = depositTransaction(c, i.rows, "recorded", i.batchV2);
  if (
    tx.chainId !== 1213n ||
    tx.from.toLowerCase() !== i.account.toLowerCase() ||
    tx.to?.toLowerCase() !== expected.to.toLowerCase() ||
    tx.value !== expected.value ||
    tx.data.toLowerCase() !== expected.data.toLowerCase()
  )
    throw new LocalizedError(
      "The transaction does not match the saved deposit request.",
      "거래가 저장된 예치 요청과 일치하지 않습니다.",
    );
  if (!r) return { state: "pending" as const, confirmations: 0 };
  const block = await p.getBlock(r.blockNumber);
  if (block?.hash !== r.blockHash)
    throw new LocalizedError(
      "The chain has reorganized. Check again.",
      "체인 재구성이 감지되었습니다. 다시 확인하세요.",
    );
  const confirmations = (await p.getBlockNumber()) - r.blockNumber + 1;
  if (confirmations < c.confirmations)
    return { state: "pending" as const, confirmations };
  if (r.status === 0) return { state: "reverted" as const, confirmations };
  if (r.status !== 1)
    throw new LocalizedError(
      "Unable to verify that the transaction succeeded.",
      "거래 성공 상태를 확인할 수 없습니다.",
    );
  const logs = r.logs.filter(
    (l) =>
      l.address.toLowerCase() === c.depositAddress.toLowerCase() &&
      l.topics[0] === depositABI.getEvent("DepositEvent")!.topicHash,
  );
  if (logs.length !== i.rows.length)
    throw new LocalizedError(
      "The number of deposit events does not match the request.",
      "예치 이벤트 수가 일치하지 않습니다.",
    );
  let previousIndex: bigint | null = null;
  for (let n = 0; n < logs.length; n++) {
    const args = depositABI.parseLog(logs[n])!.args,
      d = i.rows[n];
    const indexBytes = getBytes(args.index);
    if (indexBytes.length !== 8)
      throw new LocalizedError(
        "The deposit index is invalid.",
        "예치 인덱스가 잘못되었습니다.",
      );
    const index = new DataView(
      indexBytes.buffer,
      indexBytes.byteOffset,
      8,
    ).getBigUint64(0, true);
    if (previousIndex !== null && index !== previousIndex + 1n)
      throw new LocalizedError(
        "The deposit indices are not consecutive.",
        "예치 인덱스가 연속적이지 않습니다.",
      );
    previousIndex = index;
    const amount = getBytes(args.amount);
    if (
      args.pubkey.toLowerCase() !== d.pubkey ||
      args.withdrawal_credentials.toLowerCase() !== d.withdrawal_credentials ||
      args.signature.toLowerCase() !== d.signature ||
      amount.length !== 8 ||
      new DataView(amount.buffer, amount.byteOffset, 8).getBigUint64(
        0,
        true,
      ) !== BigInt(d.amount)
    )
      throw new LocalizedError(
        "The deposit event data does not match the request.",
        "예치 이벤트 내용이 일치하지 않습니다.",
      );
  }
  return {
    state: "confirmed" as const,
    confirmations,
    blockNumber: r.blockNumber,
  };
}
export const pop = (wei: bigint, languageTag = "ko") =>
  Number(formatEther(wei)).toLocaleString(languageTag, {
    maximumFractionDigits: 8,
  });
