import {
  AbiCoder,
  Interface,
  concat,
  isError,
  toQuantity,
  type TransactionReceipt,
  type JsonRpcApiProvider,
} from "ethers";
import { LocalizedError } from "../i18n/locale";
import { contracts, reviewedCalls, type RequestInput } from "./actions";
import type { NetworkConfig } from "./config";
import { checkWallet, type Wallet } from "./network";

const executor = new Interface([
  "function supportsExecutionMode(bytes32 mode) view returns (bool)",
  "function execute(bytes32 mode, bytes executionData) payable",
]);
// ERC-7821 single batch, revert on failure, no optional operation data.
const singleBatchMode = "0x01" + "00".repeat(31);

export async function upgradeDelegate(p: JsonRpcApiProvider, account: string) {
  const code = await p.getCode(account);
  if (!/^0xef0100[0-9a-f]{40}$/i.test(code)) return;
  const delegate = "0x" + code.slice(8).toLowerCase();
  if ((await p.getCode(delegate)) === "0x") return;
  try {
    const result = await p.call({
      from: account,
      to: account,
      data: executor.encodeFunctionData("supportsExecutionMode", [
        singleBatchMode,
      ]),
    });
    if (
      result.toLowerCase() ===
      executor.encodeFunctionResult("supportsExecutionMode", [true])
    )
      return delegate;
  } catch (e) {
    if (!isError(e, "CALL_EXCEPTION") && !isError(e, "BAD_DATA")) throw e;
  }
}

export function singleUpgradeData(keys: string[], fee: bigint) {
  const calls = keys.map((key) => [
    contracts.consolidation.address,
    fee,
    concat([key, key]),
  ]);
  const encoded = AbiCoder.defaultAbiCoder().encode(
    ["tuple(address target,uint256 value,bytes data)[]"],
    [calls],
  );
  return executor.encodeFunctionData("execute", [singleBatchMode, encoded]);
}

export async function sendSingleUpgrade(
  c: NetworkConfig,
  p: JsonRpcApiProvider,
  w: Wallet,
  account: string,
  inputs: RequestInput[],
  fee: bigint,
  delegate: string,
  beforeSign: () => void,
) {
  validateUpgrades(inputs);
  await reviewedCalls(c, p, account, inputs, fee);
  if (!delegate || (await upgradeDelegate(p, account)) !== delegate)
    throw new LocalizedError(
      "The account’s batch executor changed. Review the request again.",
      "출금 계정의 일괄 실행 설정이 바뀌었습니다. 다시 검토하세요.",
    );
  const data = singleUpgradeData(
    inputs.map((i) => i.source),
    fee,
  );
  // Inner fees come from the account balance. The outer call is to the EOA itself.
  const tx = { from: account, to: account, data, value: "0x0" };
  await p.estimateGas(tx);
  await checkWallet(w, account, c);
  beforeSign();
  const hash = await w.request({
    method: "eth_sendTransaction",
    params: [{ ...tx, chainId: toQuantity(c.chainId) }],
  });
  if (typeof hash !== "string" || !/^0x[0-9a-f]{64}$/i.test(hash))
    throw new LocalizedError(
      "Check your wallet for the transaction hash.",
      "지갑에서 단일 거래의 해시를 확인하세요.",
    );
  return hash;
}

// "ready" may require changing the withdrawal account's delegation. Use its current capabilities.
export async function supportsUpgradeBatch(
  w: Wallet,
  account: string,
  chainId: number,
) {
  const chain = toQuantity(chainId);
  try {
    const capabilities = await w.request({
      method: "wallet_getCapabilities",
      params: [account, [chain]],
    });
    return capabilities?.[chain]?.atomic?.status === "supported";
  } catch {
    return false;
  }
}

function validateUpgrades(inputs: RequestInput[]) {
  if (
    inputs.length < 2 ||
    inputs.some((input) => input.kind !== "upgrade") ||
    new Set(inputs.map((input) => input.source)).size !== inputs.length
  )
    throw new LocalizedError(
      "Select distinct validators to switch.",
      "서로 다른 전환 대상 검증자를 선택하세요.",
    );
}
export async function sendUpgradeBatch(
  c: NetworkConfig,
  p: JsonRpcApiProvider,
  w: Wallet,
  account: string,
  inputs: RequestInput[],
  value: bigint,
  id: string,
  beforeSign: () => void,
) {
  validateUpgrades(inputs);
  const calls = await reviewedCalls(c, p, account, inputs, value);
  await checkWallet(w, account, c);
  beforeSign();
  const result = await w.request({
    method: "wallet_sendCalls",
    params: [
      {
        version: "2.0.0",
        chainId: toQuantity(c.chainId),
        from: account,
        id,
        atomicRequired: true,
        calls: calls.map((call) => ({ ...call, value: toQuantity(value) })),
      },
    ],
  });
  if (typeof result?.id !== "string" || !result.id || result.id.length > 8194)
    throw new LocalizedError(
      "Check the batch in your wallet before retrying.",
      "재시도하기 전에 지갑에서 일괄 요청 내역을 확인하세요.",
    );
  return result.id as string;
}

// The consolidation contract emits LOG0(caller || sourcePubkey || targetPubkey).
// Verify these logs even when the wallet uses a smart account or a relayer.
export async function confirmedUpgradeReceipts(
  p: JsonRpcApiProvider,
  confirmations: number,
  account: string,
  keys: string[],
  hashes: string[],
) {
  const receipts: TransactionReceipt[] = [];
  for (const hash of new Set(hashes)) {
    if (!/^0x[0-9a-f]{64}$/i.test(hash))
      throw new LocalizedError(
        "Invalid transaction hash.",
        "올바른 거래 해시를 입력하세요.",
      );
    const receipt = await p.getTransactionReceipt(hash);
    if (
      !receipt ||
      (await p.getBlock(receipt.blockNumber))?.hash !== receipt.blockHash ||
      (await receipt.confirmations()) < confirmations
    )
      return;
    receipts.push(receipt);
  }
  return matchUpgradeLogs(account, keys, receipts);
}
export function matchUpgradeLogs(
  account: string,
  keys: string[],
  receipts: TransactionReceipt[],
) {
  const expected = new Map(
    keys.map((key) => [concat([account, key, key]).toLowerCase(), key]),
  );
  const matches = new Map<string, string>();
  for (const receipt of receipts) {
    if (receipt.status !== 1) continue;
    for (const log of receipt.logs) {
      if (
        log.address.toLowerCase() !==
          contracts.consolidation.address.toLowerCase() ||
        log.topics.length
      )
        continue;
      const key = expected.get(log.data.toLowerCase());
      if (key) matches.set(key, receipt.hash);
    }
  }
  if (matches.size !== expected.size)
    throw new LocalizedError(
      "The receipts do not confirm all selected validator keys and the withdrawal address.",
      "영수증에서 선택한 검증자 키와 출금 주소의 전환 요청을 모두 확인할 수 없습니다.",
    );
  return matches;
}

export async function checkUpgradeBatch(
  c: NetworkConfig,
  p: JsonRpcApiProvider,
  w: Wallet,
  account: string,
  id: string,
  keys: string[],
) {
  await checkWallet(w, account, c);
  const result = await w.request({
    method: "wallet_getCallsStatus",
    params: [id],
  });
  if (result?.id !== id || result.chainId !== toQuantity(c.chainId))
    throw new LocalizedError(
      "The wallet returned a different batch or chain.",
      "지갑이 반환한 일괄 요청 ID 또는 체인이 일치하지 않습니다.",
    );
  if (result.status === 100) return "pending" as const;
  if (result.status === 400 || result.status === 500) return "reverted";
  if (
    result.status !== 200 ||
    result.atomic !== true ||
    !Array.isArray(result.receipts) ||
    !result.receipts.length
  )
    throw new LocalizedError(
      "Check the individual transaction receipts in your wallet.",
      "지갑에서 개별 거래 영수증을 확인하세요.",
    );
  const matches = await confirmedUpgradeReceipts(
    p,
    c.confirmations,
    account,
    keys,
    result.receipts.map(
      (receipt: { transactionHash: string }) => receipt.transactionHash,
    ),
  );
  return matches ?? ("pending" as const);
}
