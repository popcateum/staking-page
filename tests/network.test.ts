import { it, expect, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keccak256, type JsonRpcProvider } from "ethers";
import mainnet from "../public/network.json" with { type: "json" };
import rehearsal from "./fixtures/rehearsal-network.json" with { type: "json" };
import {
  batchRuntime,
  checkNetwork,
  depositTransaction,
  loadIntent,
  depositABI,
} from "../src/lib/network";
import { fixture } from "./fixture";
import {
  parseConfig,
  configIssues,
  GENESIS,
  DEPOSIT_CODE_HASH,
} from "../src/lib/config";
it("can read and reconstruct an older sub-32 POP receipt while blocking a new payment", () => {
  const c = parseConfig(mainnet);
  const signed = fixture(1, c.genesisForkVersion, 2, 16_000_000_000);
  const account = "0x" + "11".repeat(20);
  const row = {
    ...signed,
    pubkey: "0x" + signed.pubkey,
    withdrawal_credentials: "0x" + signed.withdrawal_credentials,
    signature: "0x" + signed.signature,
    deposit_data_root: "0x" + signed.deposit_data_root,
  };
  const record = {
    account,
    rows: [row],
    state: "pending",
    created: "2026-12-03",
  };
  vi.stubGlobal("localStorage", { getItem: () => JSON.stringify(record) });
  try {
    const saved = loadIntent(c, account)!;
    expect(() => depositTransaction(c, saved.rows)).toThrow();
    expect(depositTransaction(c, saved.rows, "recorded")).toEqual({
      to: c.depositAddress,
      value: 16n * 10n ** 18n,
      data: depositABI.encodeFunctionData("deposit", [
        row.pubkey,
        row.withdrawal_credentials,
        row.signature,
        row.deposit_data_root,
      ]),
    });
  } finally {
    vi.unstubAllGlobals();
  }
});
it("generates matching verified config and preserves the unset fork", () => {
  const dir = mkdtempSync(join(tmpdir(), "pop-page-config-"));
  try {
    const target = "0x1111111111111111111111111111111111111111";
    const d = {
      schema: "popcateum-deposit-deployment-v1",
      phase: "verified",
      chain_id: "1213",
      genesis_hash: GENESIS,
      confirmations: 3,
      deposit_contract_address: target,
      deployment_block: 8905001,
      deployment_block_hash: "0x" + "ab".repeat(32),
      transaction_hash: "0x" + "cd".repeat(32),
      contract_kind: "deposit",
      runtime_code_keccak256: DEPOSIT_CODE_HASH,
    };
    const b = {
      ...d,
      contract_kind: "batch",
      batch_contract_address: "0x2222222222222222222222222222222222222222",
      runtime_code_keccak256: keccak256(batchRuntime(target)),
    };
    const dep = join(dir, "deposit.json"),
      bat = join(dir, "batch.json"),
      out = join(dir, "config.json");
    writeFileSync(dep, JSON.stringify(d));
    writeFileSync(bat, JSON.stringify(b));
    const args = [
      "scripts/configure.mjs",
      "--deposit",
      dep,
      "--batch",
      bat,
      "--rpc",
      "http://127.0.0.1:9506",
      "--out",
      out,
    ];
    const result = spawnSync(process.execPath, args, { encoding: "utf8" });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    const c = parseConfig(JSON.parse(readFileSync(out, "utf8")));
    expect(c.depositAddress).toBe(target);
    expect(c.genesisForkVersion).toBe("");
    expect(configIssues(c)).toEqual(["비콘 제네시스 포크 버전 확정 대기"]);
    writeFileSync(
      bat,
      JSON.stringify({
        ...b,
        deposit_contract_address: b.batch_contract_address,
      }),
    );
    expect(spawnSync(process.execPath, args).status).not.toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("pins the Popstar fork, both addresses and canonical history without a deployment receipt", () => {
  expect(configIssues(parseConfig(mainnet))).toEqual([]);
  for (const change of [
    { depositDeploymentBlock: 8904999 },
    { depositDeploymentBlockHash: rehearsal.depositDeploymentBlockHash },
    { depositAddress: rehearsal.depositAddress },
    { batchAddress: rehearsal.batchAddress },
    { genesisForkVersion: rehearsal.genesisForkVersion },
    { depositDeploymentTxHash: rehearsal.depositDeploymentTxHash },
    { deploymentMode: "transaction" },
  ])
    expect(configIssues(parseConfig({ ...mainnet, ...change }))).not.toEqual(
      [],
    );
  expect(() => parseConfig({ ...mainnet, deploymentMode: "other" })).toThrow();
});
it("still requires a successful canonical creation receipt for older deployment configurations", async () => {
  const c = parseConfig(rehearsal);
  const depositCode =
    "0x" +
    readFileSync("../go-popcateum/contracts/deposit/runtime.hex", "utf8")
      .trim()
      .replace(/^0x/, "");
  const receipt = {
    status: 1,
    contractAddress: c.depositAddress,
    blockNumber: c.depositDeploymentBlock,
    blockHash: c.depositDeploymentBlockHash,
  };
  const provider = {
    send: vi.fn().mockResolvedValue("0x4bd"),
    getBlock: async (n: number) => ({
      hash: n === 0 ? GENESIS : c.depositDeploymentBlockHash,
    }),
    getCode: async (a: string) =>
      a === c.depositAddress ? depositCode : batchRuntime(c.depositAddress),
    getTransactionReceipt: vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(receipt),
  };
  const p = provider as unknown as JsonRpcProvider;
  await expect(checkNetwork(p, c)).rejects.toThrow(/배포 기록/);
  await expect(checkNetwork(p, c)).resolves.toBeUndefined();
  expect(provider.getTransactionReceipt).toHaveBeenCalledWith(
    rehearsal.depositDeploymentTxHash,
  );
});
