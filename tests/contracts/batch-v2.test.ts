import {
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  test,
  expect,
  vi,
} from "vitest";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import {
  Contract,
  ContractFactory,
  JsonRpcProvider,
  keccak256,
  parseEther,
  toQuantity,
} from "ethers";
import artifact from "../../src/generated/batch-v2.json";
import v1Artifact from "../../src/generated/batch.json";
import { depositABI, batchRuntime } from "../../src/lib/network";
import { DEPOSIT_CODE_HASH, MAX_TRANSACTION_GAS } from "../../src/lib/config";
import { fixture } from "../fixture";
import { validateDeposit, type Deposit } from "../../src/lib/deposits";
import {
  prepareDeployment,
  sendDeployment,
  verifyDeployment,
  loadDeployment,
} from "../../src/lib/deployV2";

let child: ChildProcess, provider: JsonRpcProvider;
let wrapper: Contract, legacy: Contract, standard: Contract;
let target: string, sender: string, snapshot: string;
let rows: Deposit[], mixed: Deposit[];
const value = parseEther("204800");
const forkVersion = "0x909ca700";
const forkRpc = process.env.POP_FORK_RPC;

test.runIf(!!forkRpc)(
  "browser deployment flow creates the pinned V2 and exports a verified manifest on a mainnet fork",
  async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    });
    try {
      const quote = await prepareDeployment(provider, sender);
      const wallet = {
        request: ({
          method,
          params,
        }: {
          method: string;
          params?: unknown[] | object;
        }) => provider.send(method, (params ?? []) as unknown[]),
      };
      await sendDeployment(
        provider,
        wallet,
        quote,
        () => true,
        () => {},
      );
      const record = loadDeployment(sender)!;
      expect(record.hash).toMatch(/^0x[0-9a-f]{64}$/i);
      await provider.send("anvil_mine", ["0x2"]);
      const verified = await verifyDeployment(provider, record);
      expect(verified.state).toBe("verified");
      if (verified.state !== "verified")
        throw new Error("Expected verified deployment");
      expect(verified.manifest.batch_contract_address).toBe(quote.address);
      expect(verified.network.batchV2.deploymentTxHash).toBe(record.hash);
      expect(await provider.getCode(quote.address)).toBe(
        batchRuntime(target, 2),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

beforeAll(async () => {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((r, reject) =>
    server.close((e) => (e ? reject(e) : r())),
  );
  const args = [
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--chain-id",
    "1213",
    "--hardfork",
    "osaka",
    "--enable-tx-gas-limit",
    "--gas-limit",
    "60000000",
    "--quiet",
  ];
  if (forkRpc) {
    args.push("--fork-url", forkRpc);
    if (process.env.POP_FORK_BLOCK)
      args.push("--fork-block-number", process.env.POP_FORK_BLOCK);
  }
  child = spawn(resolve("../deposit-contracts/node_modules/.bin/anvil"), args, {
    stdio: ["ignore", "ignore", "pipe"],
  });
  let startupError = "";
  child.stderr?.on("data", (b) => {
    startupError += b.toString();
  });
  child.on("error", (e) => {
    startupError += e.message;
  });
  const url = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_chainId",
          params: [],
        }),
      });
      ready = true;
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  if (!ready) throw new Error(`Anvil startup failed: ${startupError}`);
  provider = new JsonRpcProvider(url, 1213, { cacheTimeout: -1 });
  provider.pollingInterval = 50;
  const signer = await provider.getSigner();
  sender = await signer.getAddress();
  await provider.send("anvil_setBalance", [
    sender,
    toQuantity(parseEther("1000000")),
  ]);
  if (forkRpc) {
    target = "0x909ca70000000000000000000000000000000001";
    legacy = new Contract(
      "0x909ca70000000000000000000000000000000002",
      v1Artifact.abi,
      signer,
    );
  } else {
    const original = JSON.parse(
      readFileSync(
        "../deposit-contracts/artifacts/deposit_contract.json",
        "utf8",
      ),
    );
    const deployed = await new ContractFactory(
      original.abi,
      original.bytecode,
      signer,
    ).deploy();
    await deployed.waitForDeployment();
    target = await deployed.getAddress();
    const old = await new ContractFactory(
      v1Artifact.abi,
      v1Artifact.bytecode,
      signer,
    ).deploy(target);
    await old.waitForDeployment();
    legacy = new Contract(await old.getAddress(), v1Artifact.abi, signer);
  }
  expect(keccak256(await provider.getCode(target))).toBe(DEPOSIT_CODE_HASH);
  standard = new Contract(target, depositABI, provider);
  const deployed = await new ContractFactory(
    artifact.abi,
    artifact.bytecode,
    signer,
  ).deploy(target);
  await deployed.waitForDeployment();
  wrapper = new Contract(await deployed.getAddress(), artifact.abi, signer);
  expect(
    (await provider.getCode(await wrapper.getAddress())).toLowerCase(),
  ).toBe(batchRuntime(target, 2).toLowerCase());
  rows = Array.from({ length: 100 }, (_, i) =>
    validateDeposit(
      fixture(i + 1, forkVersion, 2, 2_048_000_000_000),
      forkVersion,
      "test-only",
    ),
  );
  mixed = [
    validateDeposit(fixture(101, forkVersion, 0), forkVersion, "test-only"),
    validateDeposit(fixture(102, forkVersion, 1), forkVersion, "test-only"),
    validateDeposit(
      fixture(103, forkVersion, 2, 32_000_000_001),
      forkVersion,
      "test-only",
    ),
    rows[0],
  ];
});
beforeEach(async () => {
  snapshot = await provider.send("evm_snapshot", []);
});
afterEach(async () => {
  if (snapshot) await provider.send("evm_revert", [snapshot]);
});
afterAll(async () => {
  provider?.destroy();
  child?.kill("SIGTERM");
});

test("2048 POP x100 succeeds in one transaction with exact events, funds and gas headroom", async () => {
  const before = await provider.getBalance(target);
  const estimate = await wrapper.batchDeposit.estimateGas(rows, { value });
  const gasLimit = (estimate * 120n + 99n) / 100n;
  expect(gasLimit).toBeLessThan(MAX_TRANSACTION_GAS);
  expect(gasLimit).toBeLessThan(
    ((await provider.getBlock("latest"))!.gasLimit * 9n) / 10n,
  );
  const receipt = await (
    await wrapper.batchDeposit(rows, { value, gasLimit })
  ).wait();
  expect(receipt.status).toBe(1);
  const logs = receipt.logs.filter(
    (l: { address: string }) =>
      l.address.toLowerCase() === target.toLowerCase(),
  );
  expect(logs).toHaveLength(100);
  let previous: bigint | undefined;
  for (let i = 0; i < logs.length; i++) {
    const event = depositABI.parseLog(logs[i])!;
    expect(event.args.pubkey).toBe(rows[i].pubkey);
    expect(event.args.withdrawal_credentials).toBe(
      rows[i].withdrawal_credentials,
    );
    expect(event.args.signature).toBe(rows[i].signature);
    expect(
      Buffer.from(event.args.amount.slice(2), "hex").readBigUInt64LE(),
    ).toBe(2_048_000_000_000n);
    const index = Buffer.from(
      event.args.index.slice(2),
      "hex",
    ).readBigUInt64LE();
    if (previous !== undefined) expect(index).toBe(previous + 1n);
    previous = index;
  }
  expect(await provider.getBalance(target)).toBe(before + value);
  expect(await provider.getBalance(await wrapper.getAddress())).toBe(0n);
  console.log(
    JSON.stringify({
      environment: forkRpc ? "mainnet fork" : "local",
      gasUsed: String(receipt.gasUsed),
      estimate: String(estimate),
      gasLimit: String(gasLimit),
      events: logs.length,
      principalPOP: "204800",
    }),
  );
});

test("mixed legacy, compounding and fractional POP amounts retain their signed values", async () => {
  const total = mixed.reduce(
    (n, r) => n + BigInt(r.amount) * 1_000_000_000n,
    0n,
  );
  const receipt = await (
    await wrapper.batchDeposit(mixed, { value: total })
  ).wait();
  const logs = receipt.logs.filter(
    (l: { address: string }) =>
      l.address.toLowerCase() === target.toLowerCase(),
  );
  expect(logs).toHaveLength(mixed.length);
  logs.forEach((l: any, i: number) =>
    expect(
      Buffer.from(
        depositABI.parseLog(l)!.args.amount.slice(2),
        "hex",
      ).readBigUInt64LE(),
    ).toBe(BigInt(mixed[i].amount)),
  );
});

test.each([
  ["empty", []],
  ["101 validators", [...Array.from({ length: 101 }, () => 0)]],
] as const)("rejects batch size: %s", async (_, indexes) => {
  await expect(
    wrapper.batchDeposit.staticCall(
      indexes.map((i) => rows[i]),
      { value },
    ),
  ).rejects.toThrow(/Batch size/);
});
test.each([0n, -1n, 1n])("rejects wrong total offset %s", async (delta) => {
  const wrong = delta === 0n ? 0n : value + delta;
  await expect(
    wrapper.batchDeposit.staticCall(rows, { value: wrong }),
  ).rejects.toThrow(/Incorrect total value/);
});
test.each([
  ["below minimum", { amount: 31_999_999_999 }, /Amount must/],
  ["above maximum", { amount: 2_048_000_000_001 }, /Amount must/],
  [
    "0x01 variable",
    { withdrawal_credentials: "0x01" + "00".repeat(11) + "11".repeat(20) },
    /requires 0x02/,
  ],
  [
    "unknown prefix",
    { withdrawal_credentials: "0x03" + "00".repeat(31) },
    /prefix/,
  ],
  [
    "bad padding",
    { withdrawal_credentials: "0x02ff" + "00".repeat(10) + "11".repeat(20) },
    /padding/,
  ],
  [
    "zero address",
    { withdrawal_credentials: "0x02" + "00".repeat(31) },
    /Empty withdrawal/,
  ],
  [
    "empty BLS",
    { withdrawal_credentials: "0x" + "00".repeat(32) },
    /Empty BLS/,
  ],
  [
    "short credentials",
    { withdrawal_credentials: "0x02" },
    /credentials length/,
  ],
  ["short key", { pubkey: "0x11" }, /pubkey length/],
  ["short signature", { signature: "0x11" }, /signature length/],
] as const)("rejects invalid input: %s", async (_, change, reason) => {
  await expect(
    wrapper.batchDeposit.staticCall([{ ...rows[0], ...change }], {
      value: parseEther("2048"),
    }),
  ).rejects.toThrow(reason);
});

test("duplicate keys in one batch and repeat submissions both revert", async () => {
  await expect(
    wrapper.batchDeposit.staticCall([rows[0], rows[0]], {
      value: parseEther("4096"),
    }),
  ).rejects.toThrow(/already submitted/);
  expect(await wrapper.deposited(keccak256(rows[0].pubkey))).toBe(false);
  await (
    await wrapper.batchDeposit([rows[0]], { value: parseEther("2048") })
  ).wait();
  await expect(
    wrapper.batchDeposit.staticCall([rows[0]], { value: parseEther("2048") }),
  ).rejects.toThrow(/already submitted/);
});

test("invalid last root rolls back all 100 deposits, funds, events and duplicate flags", async () => {
  const beforeCount = await standard.get_deposit_count();
  const beforeBalance = await provider.getBalance(target);
  const invalid = rows.map((r, i) =>
    i === 99 ? { ...r, deposit_data_root: "0x" + "00".repeat(32) } : r,
  );
  let receipt;
  try {
    receipt = await (
      await wrapper.batchDeposit(invalid, { value, gasLimit: 10_000_000 })
    ).wait();
  } catch (e) {
    receipt = (e as any).receipt;
  }
  expect(receipt?.status).toBe(0);
  expect(receipt.logs).toHaveLength(0);
  expect(await standard.get_deposit_count()).toBe(beforeCount);
  expect(await provider.getBalance(target)).toBe(beforeBalance);
  expect(await provider.getBalance(await wrapper.getAddress())).toBe(0n);
  expect(await wrapper.deposited(keccak256(rows[0].pubkey))).toBe(false);
  expect(await wrapper.deposited(keccak256(rows[98].pubkey))).toBe(false);
});

test("pins the standard runtime both at construction and execution", async () => {
  const signer = await provider.getSigner();
  await expect(
    new ContractFactory(artifact.abi, artifact.bytecode, signer).deploy(sender),
  ).rejects.toThrow(/Wrong deposit contract/);
  await provider.send("anvil_setCode", [target, "0x00"]);
  await expect(
    wrapper.batchDeposit.staticCall(rows, { value }),
  ).rejects.toThrow(/Deposit code changed/);
});
test("V1 remains fixed at 32 POP and cannot accept V2 amounts", async () => {
  await expect(legacy.batchDeposit.staticCall(rows, { value })).rejects.toThrow(
    /Expected 32 POP/,
  );
});

test.runIf(!!forkRpc)(
  "deployment CLI emits a verified manifest and resumes without deploying twice",
  async () => {
    const dir = mkdtempSync(resolve(tmpdir(), "pop-v2-deploy-test-"));
    try {
      const command = resolve("../deposit-contracts/scripts/deploy.mjs");
      // Anvil's publicly known test wallet only. All signed transactions go to localhost.
      const env = {
        ...process.env,
        POP_RPC_URL: provider._getConnection().url,
        DEPLOYER_MNEMONIC:
          "test test test test test test test test test test test junk",
        EXPECTED_DEPLOYER: sender,
        ADDRESS_INDEX: "0",
        CONFIRMATIONS: "1",
        DEPOSIT_ADDRESS: target,
      };
      const deploy = () =>
        spawnSync(process.execPath, [command, "deploy-v2"], {
          cwd: dir,
          env,
          encoding: "utf8",
          timeout: 20_000,
        });
      const first = deploy();
      expect(first.stderr).toBe("");
      expect(first.status).toBe(0);
      const manifestFile = resolve(
        dir,
        "deployments",
        "1213",
        sender,
        "batch-v2.json",
      );
      const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
      expect(manifest.contract_kind).toBe("batch-v2");
      expect(manifest.phase).toBe("verified");
      expect(manifest.runtime_code_keccak256).toBe(
        keccak256(batchRuntime(target, 2)),
      );
      const nonce = await provider.getTransactionCount(sender);
      const second = deploy();
      expect(second.stderr).toBe("");
      expect(second.status).toBe(0);
      expect(JSON.parse(readFileSync(manifestFile, "utf8"))).toEqual(manifest);
      expect(await provider.getTransactionCount(sender)).toBe(nonce);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
