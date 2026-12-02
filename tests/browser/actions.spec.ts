import { test, expect, type Page } from "@playwright/test";
import { changeBrowserLanguages } from "./languages";
import { readFileSync } from "node:fs";
import { GENESIS } from "../../src/lib/config";
import { depositABI } from "../../src/lib/network";
import { contracts } from "../../src/lib/actions";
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
async function setup(page: Page) {
  const sent: Record<string, string>[] = [];
  await page.exposeFunction("mockWalletSend", (arg: Record<string, string>) => {
    sent.push(arg);
    return hash;
  });
  await page.addInitScript(
    ({ owner }) => {
      window.ethereum = {
        request: async ({ method, params }) => {
          if (["eth_requestAccounts", "eth_accounts"].includes(method))
            return [owner];
          if (method === "eth_chainId") return "0x4bd";
          const [arg] = (params || []) as unknown[];
          if (method === "eth_sendTransaction")
            return (
              window as unknown as {
                mockWalletSend: (a: unknown) => Promise<string>;
              }
            ).mockWalletSend(arg);
          return (window as any).mockWalletRead({ method, params });
        },
      };
    },
    { owner },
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
        MIN_PER_EPOCH_CHURN_LIMIT_ELECTRA: "300000000000",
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
    else if (path.endsWith("/validators"))
      data = [validator(key, "0x01", "3"), validator(target, "0x02", "4")];
    else data = [];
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
      else if (method === "eth_getBlockByNumber")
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
  await expect(page.getByText("2개", { exact: true })).toBeVisible();
  return { sent, raiseFee: () => fee++ };
}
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
