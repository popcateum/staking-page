import { it, expect, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keccak256, type JsonRpcProvider } from "ethers";
import mainnet from "../public/network.json";
import {
  parseConfig,
  GENESIS,
  PRAGUE_BLOCK,
  type BatchV2Deployment,
} from "../src/lib/config";
import { depositGroups } from "../src/lib/depositAmounts";
import {
  batchRuntime,
  batchV2ABI,
  checkBatchV2,
  depositTransaction,
  depositABI,
  loadIntent,
  prepare,
} from "../src/lib/network";
import { fixture } from "./fixture";
import { validateDeposit } from "../src/lib/deposits";

const deployment: BatchV2Deployment = {
  address: "0x4444444444444444444444444444444444444444",
  deploymentBlock: PRAGUE_BLOCK,
  deploymentBlockHash: "0x" + "aa".repeat(32),
  deploymentTxHash: "0x" + "bb".repeat(32),
};
const c = parseConfig({ ...mainnet, batchV2: deployment });
const signed = validateDeposit(
  fixture(1, c.genesisForkVersion, 2, 2_048_000_000_000),
  c.genesisForkVersion,
  "test",
);
const account = "0x3333333333333333333333333333333333333333";

it("encodes all 100 amounts in one V2 call and keeps the legacy route for recorded transactions", () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({
    ...signed,
    pubkey: "0x" + (i + 1).toString(16).padStart(96, "0"),
  }));
  expect(depositGroups(rows, true)).toEqual([rows]);
  expect(depositGroups(rows)).toHaveLength(100);
  const tx = depositTransaction(c, rows);
  expect(tx.to).toBe(deployment.address);
  expect(tx.value).toBe(204800n * 10n ** 18n);
  expect(
    batchV2ABI.decodeFunctionData("batchDeposit", tx.data)[0],
  ).toHaveLength(100);
  expect(depositTransaction(c, [signed], "recorded").to).toBe(c.depositAddress);
  expect(depositTransaction(c, rows, "recorded", deployment)).toEqual(tx);
  expect(() => depositTransaction(c, [...rows, signed])).toThrow();
  expect(() => depositTransaction(c, [signed, signed])).toThrow();
});

it("rejects malformed V2 config and malformed saved routes without discarding the record", () => {
  for (const batchV2 of [
    null,
    {},
    { ...deployment, address: "0x" + "00".repeat(20) },
    { ...deployment, deploymentTxHash: "" },
    { ...deployment, deploymentBlock: -1 },
  ])
    expect(() => parseConfig({ ...mainnet, batchV2 })).toThrow(/배포 기록/);
  vi.stubGlobal("localStorage", {
    getItem: () =>
      JSON.stringify({
        account,
        rows: [signed],
        batchV2: { address: deployment.address },
        created: "2026-12-08",
        state: "pending",
      }),
  });
  try {
    expect(() => loadIntent(c, account)).toThrow(/기록을 보존/);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("requires exact V2 runtime, pinned target and a confirmed canonical deployment receipt", async () => {
  const receipt = {
    status: 1,
    contractAddress: deployment.address,
    blockNumber: deployment.deploymentBlock,
    blockHash: deployment.deploymentBlockHash,
  };
  const provider = {
    getCode: vi.fn().mockResolvedValue(batchRuntime(c.depositAddress, 2)),
    getTransactionReceipt: vi.fn().mockResolvedValue(receipt),
    getBlock: vi
      .fn()
      .mockResolvedValue({ hash: deployment.deploymentBlockHash }),
    getBlockNumber: vi.fn().mockResolvedValue(deployment.deploymentBlock + 2),
  };
  const p = provider as unknown as JsonRpcProvider;
  await expect(checkBatchV2(p, c, deployment)).resolves.toBeUndefined();
  for (const code of [
    "0x",
    batchRuntime(c.depositAddress),
    batchRuntime(account, 2),
  ]) {
    provider.getCode.mockResolvedValueOnce(code);
    await expect(checkBatchV2(p, c, deployment)).rejects.toThrow(/배포 기록/);
  }
  for (const bad of [
    null,
    { ...receipt, status: 0 },
    { ...receipt, contractAddress: account },
    { ...receipt, blockNumber: 1 },
  ]) {
    provider.getTransactionReceipt.mockResolvedValueOnce(bad);
    await expect(checkBatchV2(p, c, deployment)).rejects.toThrow();
  }
  provider.getBlock.mockResolvedValueOnce({ hash: GENESIS });
  await expect(checkBatchV2(p, c, deployment)).rejects.toThrow();
  provider.getBlockNumber.mockResolvedValueOnce(deployment.deploymentBlock + 1);
  await expect(checkBatchV2(p, c, deployment)).rejects.toThrow();
});

it("checks the transaction gas cap even when the block has enough room", async () => {
  const code =
    "0x" +
    readFileSync("../go-popcateum/contracts/deposit/runtime.hex", "utf8")
      .trim()
      .replace(/^0x/, "");
  const head = PRAGUE_BLOCK + 3;
  const provider = {
    send: async (method: string) =>
      method === "eth_chainId"
        ? "0x4bd"
        : method === "eth_gasPrice"
          ? "0x1"
          : { number: head, requestsHash: GENESIS },
    getBlock: async (n: number | string) => ({
      number: typeof n === "number" ? n : head,
      hash:
        n === 0
          ? GENESIS
          : n === c.depositDeploymentBlock
            ? c.depositDeploymentBlockHash
            : deployment.deploymentBlockHash,
      gasLimit: 60_000_000n,
    }),
    getCode: async (address: string) =>
      address === c.depositAddress
        ? code
        : batchRuntime(
            c.depositAddress,
            address === deployment.address ? 2 : 1,
          ),
    getTransactionReceipt: async () => ({
      status: 1,
      contractAddress: deployment.address,
      blockNumber: deployment.deploymentBlock,
      blockHash: deployment.deploymentBlockHash,
    }),
    getBlockNumber: async () => head,
    getLogs: async () => [],
    call: async () =>
      depositABI.encodeFunctionResult("get_deposit_count", [
        "0x" + "00".repeat(8),
      ]),
    estimateGas: async () => 14_000_000n,
    getBalance: async () => 1_000_000n * 10n ** 18n,
  };
  await expect(
    prepare(provider as unknown as JsonRpcProvider, c, account, [signed]),
  ).rejects.toThrow(/거래 또는 블록 가스/);
});

it("configures V2 alongside the pinned Popstar contracts from a matching verified manifest", () => {
  const dir = mkdtempSync(join(tmpdir(), "pop-v2-config-"));
  try {
    const manifest = {
      schema: "popcateum-deposit-deployment-v1",
      phase: "verified",
      chain_id: "1213",
      genesis_hash: GENESIS,
      confirmations: 3,
      contract_kind: "batch-v2",
      deposit_contract_address: c.depositAddress,
      batch_contract_address: deployment.address,
      deployment_block: deployment.deploymentBlock,
      deployment_block_hash: deployment.deploymentBlockHash,
      transaction_hash: deployment.deploymentTxHash,
      runtime_code_keccak256: keccak256(batchRuntime(c.depositAddress, 2)),
    };
    const file = join(dir, "manifest.json"),
      out = join(dir, "network.json");
    const args = [
      "scripts/configure.mjs",
      "--network",
      "popstar",
      "--batch-v2",
      file,
      "--out",
      out,
    ];
    writeFileSync(file, JSON.stringify(manifest));
    const result = spawnSync(process.execPath, args, { encoding: "utf8" });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    const configured = parseConfig(JSON.parse(readFileSync(out, "utf8")));
    expect(configured.batchV2).toEqual(deployment);
    expect(configured.batchAddress).toBe(c.batchAddress);
    for (const change of [
      { phase: "pending" },
      { runtime_code_keccak256: GENESIS },
      { deposit_contract_address: account },
      { contract_kind: "batch" },
      { deployment_block: -1 },
      { genesis_hash: deployment.deploymentBlockHash },
    ]) {
      writeFileSync(file, JSON.stringify({ ...manifest, ...change }));
      expect(spawnSync(process.execPath, args).status).not.toBe(0);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
