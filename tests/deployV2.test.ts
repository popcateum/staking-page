import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { getCreateAddress, type JsonRpcApiProvider } from "ethers";
import { readFileSync } from "node:fs";
import { GENESIS } from "../src/lib/config";
import { batchRuntime, type Wallet } from "../src/lib/network";
import {
  deploymentConfig as c,
  deploymentData,
  deploymentDataHash,
  deploymentStorageKey,
  loadDeployment,
  prepareDeployment,
  saveDeployment,
  sendDeployment,
  verifyDeployment,
  type DeploymentIntent,
} from "../src/lib/deployV2";

const account = "0x3333333333333333333333333333333333333333";
const hash = "0x" + "ab".repeat(32),
  blockHash = "0x" + "cd".repeat(32);
const address = getCreateAddress({ from: account, nonce: 7 });
const intent: DeploymentIntent = {
  schema: 1,
  account,
  nonce: 7,
  dataHash: deploymentDataHash,
  created: "2026-12-08",
  hash,
  state: "pending",
};
const code =
  "0x" +
  readFileSync("../go-popcateum/contracts/deposit/runtime.hex", "utf8")
    .trim()
    .replace(/^0x/, "");
function mockProvider() {
  return {
    send: vi.fn(async (method: string): Promise<string> =>
      method === "eth_chainId" ? "0x4bd" : "0x3b9aca00",
    ),
    getBlock: vi.fn(async (n: number | string) => ({
      number: n === "latest" ? 9_080_003 : n,
      hash:
        n === 0
          ? GENESIS
          : n === c.depositDeploymentBlock
            ? c.depositDeploymentBlockHash
            : blockHash,
      gasLimit: 60_000_000n,
    })),
    getBlockNumber: vi.fn(async () => 9_080_003),
    getCode: vi.fn(async (a: string) =>
      a.toLowerCase() === c.depositAddress.toLowerCase()
        ? code
        : batchRuntime(
            c.depositAddress,
            a.toLowerCase() === c.batchAddress.toLowerCase() ? 1 : 2,
          ),
    ),
    getTransactionCount: vi.fn(async () => 7),
    estimateGas: vi.fn(async () => 800_000n),
    getBalance: vi.fn(async () => 10n ** 18n),
    getTransaction: vi.fn(async () => ({
      hash,
      chainId: 1213n,
      from: account,
      to: null,
      value: 0n,
      nonce: 7,
      data: deploymentData,
    })),
    getTransactionReceipt: vi.fn(async () => ({
      hash,
      status: 1,
      contractAddress: address,
      blockNumber: 9_080_001,
      blockHash,
    })),
  };
}
function mockWallet(send: () => Promise<unknown>): Wallet {
  return {
    request: async ({ method, params }) => {
      if (method === "eth_accounts") return [account];
      if (method === "eth_chainId") return "0x4bd";
      if (method === "eth_getBlockByNumber")
        return {
          hash:
            (params as string[])[0] === "0x0"
              ? GENESIS
              : c.depositDeploymentBlockHash,
        };
      if (method === "eth_sendTransaction") return send();
      throw new Error(method);
    },
  };
}
beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

it("reviews zero-value creation, includes gas headroom and rejects insufficient funds or pending nonces", async () => {
  const m = mockProvider(),
    p = m as unknown as JsonRpcApiProvider;
  const q = await prepareDeployment(p, account);
  expect(q.address).toBe(address);
  expect(q.gas).toBe(960_000n);
  expect(m.estimateGas).toHaveBeenCalledWith({
    from: account,
    data: deploymentData,
    value: 0n,
  });
  m.getBalance.mockResolvedValueOnce(0n);
  await expect(prepareDeployment(p, account)).rejects.toThrow(/잔액/);
  m.getTransactionCount.mockResolvedValueOnce(8);
  await expect(prepareDeployment(p, account)).rejects.toThrow(/대기 중인 거래/);
  m.estimateGas.mockResolvedValueOnce(14_000_000n);
  await expect(prepareDeployment(p, account)).rejects.toThrow(/가스 한도/);
});

it("persists intent before opening the wallet and blocks a second deployment after response loss", async () => {
  const p = mockProvider() as unknown as JsonRpcApiProvider,
    q = await prepareDeployment(p, account);
  const send = vi.fn(async () => {
    expect(loadDeployment(account)?.nonce).toBe(7);
    throw new Error("connection lost");
  });
  const w = mockWallet(send);
  await expect(
    sendDeployment(
      p,
      w,
      q,
      () => true,
      () => {},
    ),
  ).rejects.toThrow(/connection lost/);
  expect(loadDeployment(account)?.state).toBe("pending");
  await expect(
    sendDeployment(
      p,
      w,
      q,
      () => true,
      () => {},
    ),
  ).rejects.toThrow(/기존 배포/);
  expect(send).toHaveBeenCalledTimes(1);
});

it("clears only an explicitly rejected intent and refuses to sign after quote/account changes", async () => {
  const m = mockProvider(),
    p = m as unknown as JsonRpcApiProvider,
    q = await prepareDeployment(p, account);
  const send = vi.fn(async () => {
    throw Object.assign(new Error("rejected"), { code: 4001 });
  });
  await expect(
    sendDeployment(
      p,
      mockWallet(send),
      q,
      () => true,
      () => {},
    ),
  ).rejects.toThrow();
  expect(loadDeployment(account)).toBe(null);
  await expect(
    sendDeployment(
      p,
      mockWallet(send),
      q,
      () => false,
      () => {},
    ),
  ).rejects.toThrow(/연결이 변경/);
  m.send.mockImplementation(async (method) =>
    method === "eth_chainId" ? "0x4bd" : "0x77359400",
  );
  await expect(
    sendDeployment(
      p,
      mockWallet(send),
      q,
      () => true,
      () => {},
    ),
  ).rejects.toThrow(/수수료/);
  expect(send).toHaveBeenCalledTimes(1);
});

it("does not request a transaction when storage is unavailable or a record is corrupt", async () => {
  localStorage.setItem(deploymentStorageKey(account), "broken");
  expect(() => loadDeployment(account)).toThrow(/기록을 보존/);
  localStorage.removeItem(deploymentStorageKey(account));
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => {
      throw new Error("quota");
    },
  });
  const p = mockProvider() as unknown as JsonRpcApiProvider,
    q = await prepareDeployment(p, account);
  const send = vi.fn(async () => hash);
  await expect(
    sendDeployment(
      p,
      mockWallet(send),
      q,
      () => true,
      () => {},
    ),
  ).rejects.toThrow(/quota/);
  expect(send).not.toHaveBeenCalled();
});

it("exports the exact deployed runtime and canonical metadata after three confirmations", async () => {
  const m = mockProvider(),
    p = m as unknown as JsonRpcApiProvider;
  const result = await verifyDeployment(p, intent);
  expect(result.state).toBe("verified");
  if (result.state !== "verified") throw new Error();
  expect(result.manifest.batch_contract_address).toBe(address);
  expect(result.manifest.contract_kind).toBe("batch-v2");
  expect(result.network.batchV2.deploymentTxHash).toBe(hash);
  m.getBlockNumber.mockResolvedValueOnce(9_080_002);
  expect((await verifyDeployment(p, intent)).state).toBe("pending");
  m.getTransactionReceipt.mockResolvedValueOnce({
    hash,
    status: 0,
    contractAddress: address,
    blockNumber: 9_080_001,
    blockHash,
  });
  expect((await verifyDeployment(p, intent)).state).toBe("reverted");
});

it("rejects wrong transaction contents, a reorg and mismatched deployed code", async () => {
  const m = mockProvider(),
    p = m as unknown as JsonRpcApiProvider;
  const tx = await m.getTransaction();
  for (const change of [
    { data: "0x00" },
    { nonce: 8 },
    { value: 1n },
    { from: c.depositAddress },
    { chainId: 1n },
    { hash: blockHash },
  ]) {
    m.getTransaction.mockResolvedValueOnce({ ...tx, ...change });
    await expect(verifyDeployment(p, intent)).rejects.toThrow(/배포 요청/);
  }
  const block = m.getBlock.getMockImplementation()!;
  m.getBlock.mockImplementation(async (n) =>
    n === 9_080_001
      ? { number: n, hash: GENESIS, gasLimit: 60_000_000n }
      : block(n),
  );
  await expect(verifyDeployment(p, intent)).rejects.toThrow(/정규 체인/);
  m.getBlock.mockImplementation(block);
  m.getCode.mockImplementation(async (a) =>
    a.toLowerCase() === c.depositAddress.toLowerCase()
      ? code
      : batchRuntime(c.depositAddress),
  );
  await expect(verifyDeployment(p, intent)).rejects.toThrow(/배포된 V2 코드/);
});

it("preserves old records when the build fingerprint differs", () => {
  saveDeployment({ ...intent, dataHash: blockHash });
  expect(() => loadDeployment(account)).toThrow(/현재 계약/);
  expect(localStorage.getItem(deploymentStorageKey(account))).not.toBeNull();
});
