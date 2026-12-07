import { test, expect, type Page } from "@playwright/test";
import { changeBrowserLanguages } from "./languages";
import { readFileSync } from "node:fs";
import { GENESIS } from "../../src/lib/config";
import { depositABI } from "../../src/lib/network";
import { contracts } from "../../src/lib/actions";
import { AbiCoder, Interface } from "ethers";
const executor = new Interface([
  "function execute(bytes32 mode, bytes calls) payable",
]);
function decodeUpgradeCalls(data: string) {
  const [mode, payload] = executor.decodeFunctionData("execute", data);
  expect(mode).toBe("0x01" + "00".repeat(31));
  const [rows] = AbiCoder.defaultAbiCoder().decode(
    ["(address,uint256,bytes)[]"],
    payload,
  );
  return Array.from(rows, ([to, value, data]: [string, bigint, string]) => ({
    to,
    value,
    data,
  }));
}
const config = JSON.parse(
  readFileSync("tests/fixtures/rehearsal-network.json", "utf8"),
);
const artifacts = JSON.parse(
  readFileSync("../upgrade-contracts/standard/contracts.json", "utf8"),
) as { address: string; runtime: string }[];
const owner = "0x" + "11".repeat(20),
  hash = "0x" + "aa".repeat(32),
  key = "0x" + "ab".repeat(48),
  target = "0x" + "cd".repeat(48);
const secondKey = "0x" + "ae".repeat(48);
type Batch = {
  id: string;
  from: string;
  chainId: string;
  atomicRequired: boolean;
  calls: { to: string; data: string; value: string }[];
};
async function setup(
  page: Page,
  opts: {
    upgradeCount?: number;
    unsupportedAtSubmit?: boolean;
    atomic?: boolean;
    delegated?: boolean;
    rejectAt?: number;
    loseReply?: boolean;
  } = {},
) {
  const sent: Record<string, string>[] = [];
  const batches: Batch[] = [];
  let mismatched = false;
  let delegated = !!opts.delegated;
  const delegateAddress = "0x" + "44".repeat(20);
  await page.exposeFunction("mockBatchSend", (batch: Batch) => {
    batches.push(batch);
    if (opts.loseReply) throw new Error("Wallet connection lost");
    return { id: batch.id };
  });
  await page.exposeFunction("mockWalletSend", (arg: Record<string, string>) => {
    sent.push(arg);
    return hash;
  });
  await page.addInitScript(
    ({ owner, rejectAt, unsupportedAtSubmit }) => {
      let signatures = 0;
      window.ethereum = {
        request: async ({ method, params }) => {
          if (method === "eth_requestAccounts") {
            sessionStorage.setItem("mockWalletApproved", "yes");
            return [owner];
          }
          if (method === "eth_accounts")
            return sessionStorage.getItem("mockWalletApproved") ? [owner] : [];
          if (method === "eth_chainId") return "0x4bd";
          const [arg] = (params || []) as unknown[];
          if (method === "wallet_sendCalls") {
            if (unsupportedAtSubmit)
              throw Object.assign(new Error("Unsupported"), { code: 5760 });
            return (window as any).mockBatchSend(arg);
          }
          if (method === "eth_sendTransaction") {
            if (++signatures === rejectAt)
              throw Object.assign(new Error("Rejected"), { code: 4001 });
            return (
              window as unknown as {
                mockWalletSend: (a: unknown) => Promise<string>;
              }
            ).mockWalletSend(arg);
          }
          return (window as any).mockWalletRead({ method, params });
        },
      };
    },
    {
      owner,
      rejectAt: opts.rejectAt,
      unsupportedAtSubmit: opts.unsupportedAtSubmit,
    },
  );
  await page.route("**/network.json", (r) =>
    r.fulfill({
      json: { ...config, rpcUrl: "http://127.0.0.1:4179/test-rpc" },
    }),
  );
  const validator = (k: string, prefix: string, index: string) => ({
    index,
    status: "active_ongoing",
    balance: "40000000000",
    validator: {
      pubkey: k,
      withdrawal_credentials: prefix + "00".repeat(11) + owner.slice(2),
      effective_balance: "32000000000",
      activation_epoch: "0",
      exit_epoch: "18446744073709551615",
    },
  });
  await page.route("**/beacon-api/**", (r) => {
    const path = new URL(r.request().url()).pathname;
    let data;
    if (path.endsWith("/genesis"))
      data = {
        genesis_validators_root: config.beaconGenesisValidatorsRoot,
        genesis_fork_version: config.genesisForkVersion,
      };
    else if (path.endsWith("/deposit_contract"))
      data = { chain_id: "1213", address: config.depositAddress };
    else if (path.endsWith("/syncing"))
      data = { is_syncing: false, is_optimistic: false, el_offline: false };
    else if (path.endsWith("/spec"))
      data = {
        SLOTS_PER_EPOCH: "32",
        ELECTRA_FORK_EPOCH: "37",
        MIN_ACTIVATION_BALANCE: "32000000000",
        SHARD_COMMITTEE_PERIOD: "256",
        MIN_VALIDATOR_WITHDRAWABILITY_DELAY: "256",
        CHURN_LIMIT_QUOTIENT: "65536",
        MIN_PER_EPOCH_CHURN_LIMIT_ELECTRA: opts.upgradeCount
          ? "128000000000"
          : "300000000000",
        MAX_PER_EPOCH_ACTIVATION_EXIT_CHURN_LIMIT: "256000000000",
        EFFECTIVE_BALANCE_INCREMENT: "1000000000",
        PENDING_PARTIAL_WITHDRAWALS_LIMIT: "123",
        PENDING_CONSOLIDATIONS_LIMIT: "123",
      };
    else if (path.endsWith("/head"))
      data = {
        root: hash,
        header: { message: { slot: "8192", state_root: hash } },
      };
    else if (path.endsWith("/root")) data = { root: hash };
    else if (path.includes("/blinded_blocks/"))
      data = {
        message: {
          body: {
            execution_payload_header: { block_number: "10", block_hash: hash },
          },
        },
      };
    else if (path.endsWith("/finalized/validators/" + target))
      data = validator(target, "0x02", "4");
    else if (path.endsWith("/validators")) {
      data = [validator(key, "0x01", "3"), validator(target, "0x02", "4")];
      if (opts.upgradeCount) {
        const foreign = validator("0x" + "af".repeat(48), "0x01", "6");
        foreign.validator.withdrawal_credentials =
          "0x01" + "00".repeat(11) + "22".repeat(20);
        data.push(validator(secondKey, "0x01", "5"), foreign, {
          ...validator("0x" + "bc".repeat(48), "0x01", "7"),
          status: "active_exiting",
        });
        for (let i = 2; i < opts.upgradeCount; i++) {
          data.push(
            validator(
              "0x" + i.toString(16).padStart(96, "0"),
              "0x01",
              String(8 + i),
            ),
          );
        }
      }
    } else data = [];
    return r.fulfill({
      json: {
        data,
        finalized: path.includes("/finalized/"),
        version: "fulu",
        execution_optimistic: false,
      },
    });
  });
  let fee = 1;
  await page.exposeFunction(
    "mockWalletRead",
    ({ method, params }: { method: string; params: string[] }) => {
      let result;
      if (method === "eth_chainId") result = "0x4bd";
      else if (method === "wallet_getCapabilities") {
        expect(params).toEqual([owner, ["0x4bd"]]);
        result = {
          "0x4bd": {
            atomic: { status: opts.atomic ? "supported" : "unsupported" },
          },
        };
      } else if (method === "wallet_getCallsStatus") {
        expect(params[0]).toBe(batches[0].id);
        result = {
          id: params[0],
          chainId: "0x4bd",
          status: 200,
          atomic: true,
          receipts: [{ transactionHash: hash }],
        };
      } else if (method === "eth_blockNumber") result = "0x10";
      else if (method === "eth_getTransactionByHash") {
        const tx = sent.at(-1);
        result = tx
          ? {
              hash,
              nonce: "0x0",
              blockHash: hash,
              blockNumber: "0xa",
              transactionIndex: "0x0",
              from: tx.from,
              to: tx.to,
              value: tx.value,
              gasPrice: "0x1",
              gas: "0x10000",
              input: tx.data,
              chainId: "0x4bd",
              v: "0x99d",
              r: hash,
              s: hash,
              type: "0x0",
            }
          : null;
      } else if (method === "eth_getTransactionReceipt") {
        const calls = batches[0]?.calls ?? decodeUpgradeCalls(sent[0].data);
        result = {
          transactionHash: hash,
          transactionIndex: "0x0",
          blockHash: hash,
          blockNumber: "0xa",
          from: owner,
          to: owner,
          gasUsed: "0x10000",
          cumulativeGasUsed: "0x10000",
          effectiveGasPrice: "0x1",
          logsBloom: "0x" + "00".repeat(256),
          status: "0x1",
          type: "0x2",
          logs: calls.map((call, index) => ({
            address: call.to,
            data:
              (mismatched ? "0x" + "22".repeat(20) : owner) +
              call.data.slice(2),
            topics: [],
            blockHash: hash,
            blockNumber: "0xa",
            transactionHash: hash,
            transactionIndex: "0x0",
            logIndex: "0x" + index.toString(16),
            removed: false,
          })),
        };
      } else if (method === "eth_getBlockByNumber")
        result = {
          number: params[0] === "0x0" ? "0x0" : "0xa",
          hash: params[0] === "0x0" ? GENESIS : hash,
          parentHash: hash,
          timestamp: "0x60000000",
          difficulty: "0x0",
          gasLimit: "0xffffff",
          gasUsed: "0x0",
          extraData: "0x",
          transactions: [],
          miner: owner,
          nonce: "0x0000000000000000",
        };
      else if (
        method === "eth_getCode" &&
        params[0].toLowerCase() === config.depositAddress.toLowerCase()
      )
        result =
          "0x" +
          readFileSync("../go-popcateum/contracts/deposit/runtime.hex", "utf8")
            .trim()
            .replace(/^0x/, "");
      else if (method === "eth_getBalance") result = "0x56bc75e2d63100000";
      else if (method === "eth_gasPrice") result = "0x3b9aca00";
      else if (method === "eth_getCode" && params[0].toLowerCase() === owner)
        result = delegated ? "0xef0100" + delegateAddress.slice(2) : "0x";
      else if (
        method === "eth_getCode" &&
        params[0].toLowerCase() === delegateAddress
      )
        result = "0x6000";
      else if (method === "eth_getCode")
        result = artifacts.find(
          (c) => c.address.toLowerCase() === params[0].toLowerCase(),
        )!.runtime;
      else if (method === "eth_call")
        result = "0x" + fee.toString(16).padStart(64, "0");
      else if (method === "eth_estimateGas") result = "0x10000";
      else throw Error(method);
      return result;
    },
  );
  await page.goto("/#validator-actions");
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await expect(
    page.getByText((opts.upgradeCount ? opts.upgradeCount + 2 : 2) + "개", {
      exact: true,
    }),
  ).toBeVisible();
  return {
    sent,
    batches,
    removeDelegation: () => {
      delegated = false;
    },
    raiseFee: () => fee++,
    mismatch: (flag: boolean) => {
      mismatched = flag;
    },
  };
}
test("a rate-limited pending consolidations read recovers on the same refresh", async ({
  page,
}) => {
  let initialHeads = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/beacon/headers/head")) initialHeads++;
  });
  const { sent, batches } = await setup(page);
  expect(initialHeads).toBe(1);
  let reads = 0;
  await page.route("**/pending_consolidations", (route) => {
    if (++reads === 1)
      return route.fulfill({
        status: 429,
        headers: { "Retry-After": "1" },
        body: "Too Many Requests",
      });
    return route.fallback();
  });
  const refresh = page.getByRole("button", { name: "상태 새로고침" });
  await refresh.click();
  await expect(refresh).toBeEnabled();
  await expect(page.getByText("2개", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(reads).toBe(2);
  expect(sent).toHaveLength(0);
  expect(batches).toHaveLength(0);
});

for (const kind of [
  "upgrade",
  "partial",
  "exit",
  "consolidate",
  "changed fee",
] as const)
  test("wallet request " + kind, async ({ page }) => {
    const { sent, raiseFee } = await setup(page);
    if (kind === "consolidate") {
      await page.getByRole("button", { name: "검증자 통합" }).click();
      await page.getByLabel("받는 검증자 (0x02)").selectOption(target);
      await page.getByRole("checkbox", { name: /#3/ }).check();
    } else if (kind === "upgrade" || kind === "changed fee") {
      await page.getByRole("checkbox", { name: /#3/ }).check();
    } else {
      if (kind === "partial" || kind === "exit")
        await page.getByRole("button", { name: "자금 출금" }).click();
      if (kind === "exit")
        await page.getByRole("radio", { name: "전액 출금" }).check();
      await page
        .getByLabel("보내는 검증자", { exact: true })
        .selectOption(kind === "partial" ? target : key);
      if (kind === "partial")
        await page.getByLabel("부분 출금액", { exact: false }).fill("1");
    }
    await page.getByRole("button", { name: "요청 검토" }).click();
    await page.locator(".action-review input[type=checkbox]").check();
    if (kind === "changed fee") raiseFee();
    await page.getByRole("button", { name: "지갑에서 요청 서명" }).click();
    if (kind === "changed fee") {
      await expect(page.getByRole("alert")).toContainText("수수료가 변경");
      expect(sent).toHaveLength(0);
      return;
    }
    await expect(page.getByText(hash, { exact: true })).toBeVisible();
    expect(sent).toHaveLength(1);
    const withdrawal = kind === "partial" || kind === "exit";
    expect(sent[0]).toEqual({
      from: owner,
      chainId: "0x4bd",
      value: "0x1",
      to: withdrawal
        ? contracts.withdrawal.address
        : contracts.consolidation.address,
      data:
        kind === "exit"
          ? key + "0000000000000000"
          : kind === "partial"
            ? target + "000000003b9aca00"
            : key + (kind === "consolidate" ? target : key).slice(2),
    });
  });

test("tops up a registered 0x02 public key with the reviewed POP principal", async ({
  page,
}) => {
  const { sent } = await setup(page);
  await page.getByRole("button", { name: "추가 예치", exact: true }).click();
  const select = page.getByRole("combobox", { name: "추가 예치할 검증자" });
  await expect(select.locator("option")).toHaveCount(2);
  await select.selectOption(target);
  await page.getByLabel("추가 예치액 (POP)", { exact: true }).fill("0.99");
  await expect(page.getByRole("button", { name: "요청 검토" })).toBeDisabled();
  await page.getByLabel("추가 예치액 (POP)", { exact: true }).fill("1.125");
  await page.getByRole("button", { name: "요청 검토" }).click();
  await expect(page.locator(".action-review")).toContainText(
    "1.125 POP · 추가 예치 원금",
  );
  await page.locator(".action-review input[type=checkbox]").check();
  await page.evaluate(changeBrowserLanguages, ["en-GB"]);
  await expect(
    page.getByRole("combobox", { name: "Validator to top up" }),
  ).toHaveValue(target);
  await expect(page.getByLabel("Top-up amount (POP)")).toHaveValue("1.125");
  await expect(page.locator(".action-review")).toContainText(
    "1.125 POP deposit, plus network gas",
  );
  await page.getByRole("button", { name: "Sign request in wallet" }).click();
  await expect(page.getByText(hash, { exact: true })).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0].to.toLowerCase()).toBe(config.depositAddress.toLowerCase());
  expect(BigInt(sent[0].value)).toBe(1_125_000_000_000_000_000n);
  const [pk, credentials, sig, root] = depositABI.decodeFunctionData(
    "deposit",
    sent[0].data,
  );
  expect([pk, credentials, sig, root]).toEqual([
    target,
    "0x02" + "00".repeat(11) + owner.slice(2),
    "0xc0" + "00".repeat(95),
    "0x63100922b955622672319ccba9f316efa9f0b9e136b311ad36e43abe6a079229",
  ]);
});

async function reviewUpgrades(page: Page, count = 2, mode = "지갑 일괄 승인") {
  const list = page.locator(".source-list");
  await expect(list.getByRole("checkbox")).toHaveCount(count);
  const select = list.getByRole("button", {
    name: "전환 가능한 검증자 전체 선택",
  });
  await select.click();
  await list.getByRole("button", { name: "선택 해제" }).click();
  await expect(list.locator("input:checked")).toHaveCount(0);
  await select.click();
  await page.getByRole("button", { name: "요청 검토" }).click();
  const review = page.locator(".action-review");
  await expect(review).toContainText(key);
  await expect(review).toContainText(secondKey);
  await expect(review).toContainText(count + " wei");
  await review.getByRole("radio", { name: mode }).check();
  const ack = review.getByRole("checkbox");
  if (await ack.isEnabled()) await ack.check();
  return review;
}

test("submits one atomic wallet request and recovers a lost response using canonical per-key logs", async ({
  page,
}) => {
  const { batches, sent, mismatch } = await setup(page, {
    upgradeCount: 2,
    atomic: true,
    loseReply: true,
  });
  const review = await reviewUpgrades(page);
  await expect(review).toContainText("일괄 승인");
  await review.getByRole("button", { name: "지갑에서 요청 서명" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  expect(sent).toHaveLength(0);
  expect(batches).toHaveLength(1);
  expect(batches[0]).toEqual({
    version: "2.0.0",
    id: expect.stringMatching(/^0x[0-9a-f]{64}$/),
    from: owner,
    chainId: "0x4bd",
    atomicRequired: true,
    calls: [key, secondKey].map((pk) => ({
      to: contracts.consolidation.address,
      data: pk + pk.slice(2),
      value: "0x1",
    })),
  });
  await page.reload();
  await expect(page.getByTitle(owner, { exact: true })).toBeVisible();
  const check = page.getByRole("button", { name: "거래 상태 확인" });
  mismatch(true);
  await check.click();
  await expect(page.getByRole("alert")).toContainText("영수증");
  mismatch(false);
  await check.click();
  await expect(
    page.locator(".action-history p").filter({ hasText: "실행 거래 확인" }),
  ).toHaveCount(2);
  await expect(page.locator(".source-list input:disabled")).toHaveCount(2);
  expect(batches).toHaveLength(1);
});

test("submits and verifies 64 upgrades in one wallet call", async ({
  page,
}) => {
  const { batches, sent } = await setup(page, {
    upgradeCount: 64,
    atomic: true,
  });
  const review = await reviewUpgrades(page, 64);
  await review.getByRole("button", { name: "지갑에서 요청 서명" }).click();
  await expect(
    page.locator(".action-history p").filter({ hasText: "거래 확인 대기" }),
  ).toHaveCount(64);
  expect(batches).toHaveLength(1);
  expect(new Set(batches[0].calls.map((call) => call.data)).size).toBe(64);
  expect(sent).toHaveLength(0);
  await page.getByRole("button", { name: "거래 상태 확인" }).click();
  await expect(
    page.locator(".action-history p").filter({ hasText: "실행 거래 확인" }),
  ).toHaveCount(64);
});

test("requires explicit mode selection for an undelegated account even if its wallet supports atomic calls", async ({
  page,
}) => {
  const { sent, batches } = await setup(page, {
    upgradeCount: 2,
    atomic: true,
  });
  const review = await reviewUpgrades(page, 2, "온체인 거래 한 건");
  await expect(review).toContainText("호환 위임이 없습니다");
  await expect(
    review.getByRole("button", { name: "지갑에서 요청 서명" }),
  ).toBeDisabled();
  expect(sent).toHaveLength(0);
  expect(batches).toHaveLength(0);
});

test("sends 64 upgrades as one self-transaction and verifies all request logs after reload", async ({
  page,
}) => {
  const { sent, batches, mismatch } = await setup(page, {
    upgradeCount: 64,
    delegated: true,
  });
  const review = await reviewUpgrades(page, 64, "온체인 거래 한 건");
  await review.getByRole("button", { name: "지갑에서 요청 서명" }).click();
  const history = page
    .locator(".action-history p")
    .filter({ hasText: "검증자 64개" });
  await expect(history).toHaveCount(1);
  await expect(history).toContainText(hash);
  expect(sent).toHaveLength(1);
  expect(batches).toHaveLength(0);
  expect(sent[0]).toMatchObject({
    from: owner,
    to: owner,
    value: "0x0",
    chainId: "0x4bd",
  });
  const keys = [
    key,
    secondKey,
    ...Array.from(
      { length: 62 },
      (_, i) => "0x" + (i + 2).toString(16).padStart(96, "0"),
    ),
  ];
  expect(decodeUpgradeCalls(sent[0].data)).toEqual(
    keys.map((k) => ({
      to: contracts.consolidation.address,
      value: 1n,
      data: k + k.slice(2),
    })),
  );
  await page.reload();
  await expect(page.getByTitle(owner, { exact: true })).toBeVisible();
  const check = page.getByRole("button", { name: "거래 상태 확인" });
  mismatch(true);
  await check.click();
  await expect(page.getByRole("alert")).toContainText("영수증");
  mismatch(false);
  await check.click();
  await expect(history).toContainText("실행 거래 확인");
  await expect(page.locator(".source-list input:disabled")).toHaveCount(64);
});

test("stops before signing if the reviewed delegation disappears", async ({
  page,
}) => {
  const { sent, batches, removeDelegation } = await setup(page, {
    upgradeCount: 2,
    delegated: true,
  });
  const review = await reviewUpgrades(page, 2, "온체인 거래 한 건");
  removeDelegation();
  await review.getByRole("button", { name: "지갑에서 요청 서명" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "실행 설정이 바뀌었습니다",
  );
  expect(sent).toHaveLength(0);
  expect(batches).toHaveLength(0);
});

test("stops sequential approval on rejection and resumes only the remaining key", async ({
  page,
}) => {
  const { batches, sent } = await setup(page, { upgradeCount: 2, rejectAt: 2 });
  const review = await reviewUpgrades(page, 2, "검증자별 개별 거래");
  await expect(review).toContainText("검증자마다 서명");
  await review.getByRole("button", { name: "지갑에서 요청 서명" }).click();
  await expect(page.getByRole("alert")).toContainText("거절");
  expect(sent.map((tx) => tx.data)).toEqual([key + key.slice(2)]);
  await expect(page.getByRole("checkbox", { name: /#3/ })).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: /#5/ })).toBeChecked();
  await page.getByRole("button", { name: "요청 검토" }).click();
  await review.getByRole("checkbox").check();
  await review.getByRole("button", { name: "지갑에서 요청 서명" }).click();
  await expect(
    page.locator(".action-history p").filter({ hasText: "거래 확인 대기" }),
  ).toHaveCount(2);
  expect(sent.map((tx) => tx.data)).toEqual([
    key + key.slice(2),
    secondKey + secondKey.slice(2),
  ]);
  expect(batches).toHaveLength(0);
});

test("re-reviews as individual signatures if a wallet explicitly rejects atomic execution", async ({
  page,
}) => {
  const { sent } = await setup(page, {
    upgradeCount: 2,
    atomic: true,
    unsupportedAtSubmit: true,
  });
  const review = await reviewUpgrades(page);
  await review.getByRole("button", { name: "지갑에서 요청 서명" }).click();
  await expect(page.getByRole("alert")).toContainText("다시 검토");
  expect(sent).toHaveLength(0);
  await expect(page.locator(".action-history")).toHaveCount(0);
  await page.getByRole("button", { name: "요청 검토" }).click();
  await review.getByRole("radio", { name: "검증자별 개별 거래" }).check();
  await expect(review).toContainText("검증자마다 서명");
  await review.getByRole("checkbox").check();
  await review.getByRole("button", { name: "지갑에서 요청 서명" }).click();
  await expect(
    page.locator(".action-history p").filter({ hasText: "거래 확인 대기" }),
  ).toHaveCount(2);
  expect(sent).toHaveLength(2);
});
