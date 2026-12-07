import { test, expect, type Page } from "@playwright/test";
import { changeBrowserLanguages } from "./languages";
import { readFileSync } from "node:fs";
import mainnet from "../../public/network.json" with { type: "json" };
import { fixture } from "../fixture";
import { GENESIS, PRAGUE_BLOCK } from "../../src/lib/config";
import {
  batchRuntime,
  depositABI,
  batchV2ABI,
  calldata,
} from "../../src/lib/network";
import { validateDeposit } from "../../src/lib/deposits";
import { toQuantity } from "ethers";
const {
  depositAddress: addr,
  batchAddress: batch,
  genesisForkVersion: fork,
  depositDeploymentBlock: activation,
  depositDeploymentBlockHash: anchor,
} = mainnet;
const account = "0x3333333333333333333333333333333333333333";
const hash = "0x" + "aa".repeat(32),
  txhash = "0x" + "bb".repeat(32),
  zero = "0x" + "00".repeat(32);
const code =
  "0x" +
  readFileSync("../go-popcateum/contracts/deposit/runtime.hex", "utf8")
    .trim()
    .replace(/^0x/, "");
const rows = [fixture(1, fork), fixture(2, fork, 2)],
  valid = rows.map((r) => validateDeposit(r, fork, "fixture"));
const config = {
  ...mainnet,
  // Keep legacy scenarios independent of the currently deployed V2.
  batchV2: undefined,
  rpcUrl: "http://127.0.0.1:4179/rpc",
};
const v2Deployment = {
  address: "0x4444444444444444444444444444444444444444",
  deploymentBlock: PRAGUE_BLOCK,
  deploymentBlockHash: hash,
  deploymentTxHash: "0x" + "dd".repeat(32),
};
const block = (n: number) => ({
  number: toQuantity(n),
  hash: n === 0 ? GENESIS : n === activation ? anchor : hash,
  parentHash: zero,
  nonce: "0x0000000000000000",
  sha3Uncles: zero,
  logsBloom: "0x" + "00".repeat(256),
  transactionsRoot: zero,
  stateRoot: zero,
  receiptsRoot: zero,
  miner: account,
  difficulty: "0x20000",
  totalDifficulty: "0x100000",
  extraData: "0x",
  size: "0x100",
  gasLimit: "0x1c9c380",
  gasUsed: "0x0",
  timestamp: "0x60000000",
  transactions: [],
  uncles: [],
  baseFeePerGas: "0x3b9aca00",
});
function receipt(
  included: number,
  entries = valid,
  to = batch,
  wrongAmount = false,
) {
  const logs = entries.map((d, index) => {
    const amount = Buffer.alloc(8);
    const depositIndex = Buffer.alloc(8);
    depositIndex.writeBigUInt64LE(BigInt(index));
    amount.writeBigUInt64LE(BigInt(wrongAmount ? 32_000_000_000 : d.amount));
    const event = depositABI.encodeEventLog(
      depositABI.getEvent("DepositEvent")!,
      [d.pubkey, d.withdrawal_credentials, amount, d.signature, depositIndex],
    );
    return {
      ...event,
      address: addr,
      blockHash: hash,
      blockNumber: toQuantity(included),
      transactionHash: txhash,
      transactionIndex: "0x0",
      logIndex: toQuantity(index),
      removed: false,
    };
  });
  return {
    transactionHash: txhash,
    transactionIndex: "0x0",
    blockHash: hash,
    blockNumber: toQuantity(included),
    from: account,
    to,
    cumulativeGasUsed: "0x10000",
    gasUsed: "0x10000",
    contractAddress: null,
    logs,
    logsBloom: "0x" + "00".repeat(256),
    status: "0x1",
    effectiveGasPrice: "0x77359400",
    type: "0x0",
  };
}
async function setup(
  page: Page,
  mode = "success",
  fileRows = rows,
  useV2 = false,
) {
  const fileDeposits = fileRows.map((r) => validateDeposit(r, fork, "test"));
  const included = mode === "historical" ? activation + 1 : PRAGUE_BLOCK + 1;
  const head = mode === "old-head" ? activation + 3 : PRAGUE_BLOCK + 3;
  await page.route("**/network.json", (route) =>
    route.fulfill({
      json: { ...config, ...(useV2 && { batchV2: v2Deployment }) },
    }),
  );
  let sent = mode === "historical";
  const requests: any[] = [];
  await page.exposeFunction("mockSend", (params: any) => {
    requests.push(params);
    sent = true;
  });
  await page.addInitScript(
    ({ account, txhash, mode, addr }) => {
      let rpcUnavailable = mode === "rpc-unavailable";
      (window as any).ethereum = {
        request: async ({ method, params }: any) => {
          if (method === "eth_requestAccounts") {
            sessionStorage.setItem("mockWalletApproved", "yes");
            return [account];
          }
          if (method === "eth_accounts")
            return sessionStorage.getItem("mockWalletApproved")
              ? [account]
              : [];
          if (method === "eth_chainId") return "0x4bd";
          if (
            rpcUnavailable &&
            method === "eth_getCode" &&
            params[0] === addr
          ) {
            rpcUnavailable = false;
            throw Object.assign(new Error("Failed to fetch"), {
              code: -32603,
              data: {
                cause: {
                  message: "Failed to fetch",
                  stack: "chrome-extension://test/service-worker.js",
                },
              },
            });
          }
          if (method === "eth_sendTransaction") {
            await (window as any).mockSend(params);
            if (mode === "unknown") throw new Error("connection lost");
            if (mode === "reject")
              throw Object.assign(new Error("user rejected"), { code: 4001 });
            return txhash;
          }
          return (window as any).mockWalletRead({ method, params });
        },
        on: () => {},
        removeListener: () => {},
      };
    },
    { account, txhash, mode, addr },
  );
  let connected = false;
  await page.exposeFunction("mockWalletRead", ({ method, params }: any) => {
    let result: any;
    switch (method) {
      case "eth_chainId":
        result = "0x4bd";
        break;
      case "eth_blockNumber":
        result = toQuantity(head);
        break;
      case "eth_getBlockByNumber":
        result = block(
          params[0] === "latest" ? head : Number(BigInt(params[0])),
        );
        if (
          mode !== "no-requests" &&
          (Number(result.number) >= PRAGUE_BLOCK ||
            (mode === "old-head" && params[0] === "latest"))
        )
          result.requestsHash = hash;
        if (
          (mode === "wrong-wallet" || (mode === "wrong-anchor" && connected)) &&
          Number(params[0]) === activation
        )
          result.hash = hash;
        break;
      case "eth_getCode":
        result =
          params[0].toLowerCase() === addr
            ? code
            : params[0].toLowerCase() === v2Deployment.address
              ? batchRuntime(addr, 2)
              : batchRuntime(addr);
        if (
          mode === "v2-badcode" &&
          params[0].toLowerCase() === v2Deployment.address
        )
          result = batchRuntime(addr);
        if (mode === "badcode") result = "0x00";
        break;
      case "eth_getBalance":
        result = toQuantity(
          (mode === "poor" ? 1000n : useV2 ? 1000000n : 10000n) * 10n ** 18n,
        );
        break;
      case "eth_gasPrice":
        result = "0x77359400";
        break;
      case "eth_estimateGas":
        result = mode === "v2-highgas" ? toQuantity(14_000_000) : "0x100000";
        break;
      case "eth_call":
        result = depositABI.encodeFunctionResult("get_deposit_count", [
          mode === "duplicate" ? "0x0100000000000000" : "0x0000000000000000",
        ]);
        break;
      case "eth_getLogs":
        result =
          mode === "duplicate" &&
          Number(params[0].fromBlock) <= activation + 1 &&
          Number(params[0].toBlock) >= activation + 1
            ? [receipt(activation + 1).logs[0]]
            : [];
        break;
      case "eth_getTransactionReceipt":
        if (params[0] === v2Deployment.deploymentTxHash) {
          result = {
            ...receipt(v2Deployment.deploymentBlock, []),
            transactionHash: v2Deployment.deploymentTxHash,
            to: null,
            contractAddress: v2Deployment.address,
            status: mode === "v2-badreceipt" ? "0x0" : "0x1",
          };
          break;
        }
        expect(params[0]).toBe(txhash);
        if (sent) {
          const submitted = requests.at(-1)?.[0];
          const keys = submitted
            ? fileDeposits.filter((d) =>
                submitted.data.includes(d.pubkey.slice(2)),
              )
            : valid;
          result = receipt(
            included,
            keys,
            submitted?.to ?? batch,
            mode === "wrong-amount",
          );
        } else result = null;
        break;
      case "eth_getTransactionByHash":
        result = sent
          ? {
              hash: txhash,
              nonce: "0x0",
              blockHash: hash,
              blockNumber: toQuantity(included),
              transactionIndex: "0x0",
              from: account,
              to: requests.at(-1)?.[0].to ?? batch,
              value: requests.at(-1)?.[0].value ?? toQuantity(64n * 10n ** 18n),
              gasPrice: "0x77359400",
              gas: "0x133334",
              input: requests.at(-1)?.[0].data ?? calldata(valid),
              chainId: "0x4bd",
              v: "0x99d",
              r: zero,
              s: zero,
              type: "0x0",
            }
          : null;
        break;
      default:
        throw new Error("Unhandled RPC " + method);
    }
    return result;
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Connect wallet" }).click();
  if (mode === "wrong-wallet") return requests;
  await expect(page.getByTitle(account, { exact: true })).toBeVisible();
  connected = true;
  await page.getByLabel("공개 예치 데이터 파일").setInputFiles({
    name: "deposit_data-test-only.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(fileRows)),
  });
  await expect(
    page.getByText(
      `검증자 ${fileRows.length}개의 SSZ 루트와 BLS 서명을 확인했습니다.`,
    ),
  ).toBeVisible();
  return requests;
}

test("V2 deposits 2048 POP to 100 validators in one transaction and recovers its receipt after reload", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const entries = Array.from({ length: 100 }, (_, i) =>
    fixture(i + 1, fork, 2, 2_048_000_000_000),
  );
  const requests = await setup(page, "success", entries, true);
  await expect(page.locator(".summary .total")).toContainText("204,800");
  await expect(page.locator(".summary")).toContainText("1건");
  await page.getByRole("button", { name: "예치 내용 확인" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("204,800 POP");
  await expect(dialog).toContainText(v2Deployment.address);
  await expect(dialog.locator(".review-addresses > div")).toHaveCount(100);
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "지갑에서 한 번에 예치" }).click();
  await expect(page.getByText(txhash, { exact: true })).toBeVisible();
  expect(requests).toHaveLength(1);
  const tx = requests[0][0];
  expect(tx.to.toLowerCase()).toBe(v2Deployment.address);
  expect(tx.value).toBe(toQuantity(204800n * 10n ** 18n));
  const decoded = batchV2ABI.decodeFunctionData("batchDeposit", tx.data)[0];
  expect(decoded).toHaveLength(100);
  for (let i = 0; i < 100; i++) {
    expect(decoded[i].amount).toBe(2_048_000_000_000n);
    expect(decoded[i].pubkey).toBe("0x" + entries[i].pubkey);
  }
  // The saved route must survive a later operator configuration change.
  await page.route("**/network.json", (route) =>
    route.fulfill({ json: config }),
  );
  await page.reload();
  await page.getByRole("button", { name: "거래 결과 확인" }).click();
  await expect(
    page.getByRole("heading", { name: "예치 거래 확인", exact: true }),
  ).toBeVisible();
  expect(requests).toHaveLength(1);
});

test("V2 combines mixed amounts and recovers a missing transaction hash", async ({
  page,
}) => {
  const entries = [
    fixture(1, fork),
    fixture(2, fork, 2, 64_000_000_001),
    fixture(3, fork, 2, 2_048_000_000_000),
  ];
  const requests = await setup(page, "unknown", entries, true);
  await page.getByRole("button", { name: "예치 내용 확인" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("2,144.000000001 POP");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "지갑에서 한 번에 예치" }).click();
  await expect(
    page.getByRole("heading", { name: "거래 확인 및 복구" }),
  ).toBeVisible();
  await page.reload();
  await page.getByLabel("복구할 거래 해시").fill(txhash);
  await page.getByRole("button", { name: "거래 결과 확인" }).click();
  await expect(
    page.getByRole("heading", { name: "예치 거래 확인", exact: true }),
  ).toBeVisible();
  expect(requests).toHaveLength(1);
});

test("V2 rejection clears the unsent intent and allows a fresh review", async ({
  page,
}) => {
  const requests = await setup(
    page,
    "reject",
    [fixture(1, fork, 2, 2_048_000_000_000)],
    true,
  );
  await page.getByRole("button", { name: "예치 내용 확인" }).click();
  await page.getByRole("dialog").getByRole("checkbox").check();
  await page.getByRole("button", { name: "지갑에서 한 번에 예치" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "거래 확인 및 복구" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "예치 내용 확인" }).click();
  await expect(page.getByRole("dialog")).toContainText("2,048 POP");
  expect(requests).toHaveLength(1);
});

test("V2 does not mark an incorrect per-validator receipt amount as confirmed", async ({
  page,
}) => {
  const requests = await setup(
    page,
    "wrong-amount",
    [fixture(1, fork, 2, 2_048_000_000_000)],
    true,
  );
  await page.getByRole("button", { name: "예치 내용 확인" }).click();
  await page.getByRole("dialog").getByRole("checkbox").check();
  await page.getByRole("button", { name: "지갑에서 한 번에 예치" }).click();
  await expect(page.getByText(txhash, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "거래 결과 확인" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "예치 이벤트 내용이 일치하지 않습니다",
  );
  await expect(
    page.getByRole("heading", { name: "예치 거래 확인", exact: true }),
  ).toHaveCount(0);
  expect(requests).toHaveLength(1);
});

for (const mode of [
  "v2-badcode",
  "v2-badreceipt",
  "v2-highgas",
  "duplicate",
  "poor",
]) {
  test(`V2 blocks before signing: ${mode}`, async ({ page }) => {
    const requests = await setup(
      page,
      mode,
      [fixture(1, fork, 2, 2_048_000_000_000)],
      true,
    );
    await page.getByRole("button", { name: "예치 내용 확인" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(requests).toHaveLength(0);
  });
}

test("a legacy receipt is still verified when V2 is configured on reload", async ({
  page,
}) => {
  const requests = await setup(page);
  await page.getByRole("button", { name: "예치 내용 확인" }).click();
  await page.getByRole("dialog").getByRole("checkbox").check();
  await page.getByRole("button", { name: "지갑에서 한 번에 예치" }).click();
  await expect(page.getByText(txhash, { exact: true })).toBeVisible();
  await page.route("**/network.json", (route) =>
    route.fulfill({ json: { ...config, batchV2: v2Deployment } }),
  );
  await page.reload();
  await page.getByRole("button", { name: "거래 결과 확인" }).click();
  await expect(
    page.getByRole("heading", { name: "예치 거래 확인", exact: true }),
  ).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(requests[0][0].to.toLowerCase()).toBe(batch);
});
test("shows a wallet RPC connection error on a failed contract read and allows checking again", async ({
  page,
}) => {
  const sent = await setup(page, "rpc-unavailable");
  const check = page.getByRole("button", { name: "예치 내용 확인" });
  await check.click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText(
    "지갑에서 Popcateum RPC에 연결할 수 없습니다",
  );
  await expect(alert).not.toContainText(/could not coalesce|chrome-extension/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await check.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(sent).toHaveLength(0);
});

test("unconfigured mainnet blocks deposits and renders mobile", async ({
  page,
}) => {
  await page.route("**/network.json", (route) =>
    route.fulfill({
      json: {
        ...config,
        depositAddress: "",
        batchAddress: "",
        depositDeploymentBlock: null,
        depositDeploymentBlockHash: "",
        depositDeploymentTxHash: "",
        genesisForkVersion: "",
      },
    }),
  );
  await page.goto("/");
  await expect(
    page.getByText("아직 실제 예치를 시작할 수 없습니다."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "예치 내용 확인" }),
  ).toBeDisabled();
  await page.screenshot({
    path: "test-results/setup-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("heading", { name: "검증자 등록" }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await page.screenshot({
    path: "test-results/setup-mobile.png",
    fullPage: true,
  });
});
test("wallet menu disconnects without losing pending transaction recovery", async ({
  page,
}) => {
  const requests = await setup(page);
  const walletButton = page.locator("button.wallet");
  await expect(walletButton).toHaveCSS("font-family", /PC Senior/);
  await walletButton.click();
  const disconnectButton = page.getByRole("button", {
    name: "Disconnect",
    exact: true,
  });
  await expect(disconnectButton).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(disconnectButton).toBeHidden();
  await expect(walletButton).toBeFocused();
  await walletButton.click();
  await page.getByRole("heading", { level: 1 }).click();
  await expect(disconnectButton).toBeHidden();

  await page.getByRole("button", { name: "예치 내용 확인" }).click();
  await page.getByRole("checkbox", { name: /모든 출금 대상/ }).check();
  await page.getByRole("button", { name: "지갑에서 한 번에 예치" }).click();
  await expect(page.getByText(txhash, { exact: true })).toBeVisible();
  const journalKey = ["pop-deposit-v1", GENESIS, addr, batch, account].join(
    ":",
  );
  const stored = await page.evaluate(
    (key) => localStorage.getItem(key),
    journalKey,
  );
  expect(stored).toBeTruthy();
  await page.setViewportSize({ width: 320, height: 740 });
  await walletButton.click();
  await expect(disconnectButton).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await disconnectButton.click();
  await expect(walletButton).toHaveText("Connect wallet");
  await expect(walletButton).toHaveCSS("font-family", /PC Senior/);
  const brandBounds = await page.locator(".brand").boundingBox();
  const walletBounds = await walletButton.boundingBox();
  expect(brandBounds!.y + brandBounds!.height).toBeLessThanOrEqual(
    walletBounds!.y,
  );
  await expect(walletButton).toBeFocused();
  await expect(page.getByText(txhash, { exact: true })).toBeHidden();
  await expect(
    page.getByRole("button", { name: "예치 내용 확인" }),
  ).toBeDisabled();
  expect(
    await page.evaluate((key) => localStorage.getItem(key), journalKey),
  ).toBe(stored);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await walletButton.click();
  await expect(page.getByText(txhash, { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "예치 내용 확인" }),
  ).toBeDisabled();
  expect(requests).toHaveLength(1);
});

test("two validators, one transaction, confirmation and reload recovery", async ({
  page,
}) => {
  const requests = await setup(page);
  await page.getByRole("button", { name: "예치 내용 확인" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.screenshot({
    path: "test-results/review-desktop.png",
    fullPage: true,
  });
  await page.getByRole("checkbox", { name: /모든 출금 대상/ }).check();
  await page.getByRole("button", { name: "지갑에서 한 번에 예치" }).click();
  await expect(page.getByText(txhash, { exact: true })).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(requests[0][0].value).toBe(toQuantity(64n * 10n ** 18n));
  expect(requests[0][0].to.toLowerCase()).toBe(batch);
  await page.reload();
  await expect(page.getByTitle(account, { exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "거래 확인 및 복구" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "거래 결과 확인" }).click();
  await expect(
    page.getByRole("heading", { name: "예치 거래 확인", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/등록과 활성화 상태는 비콘 체인/)).toBeVisible();
  await page.screenshot({
    path: "test-results/confirmed-desktop.png",
    fullPage: true,
  });
});
test("resumes mixed deposits and sends the signed amount and signature to the standard contract", async ({
  page,
}) => {
  const amount = 2_047_000_000_001;
  const variable = fixture(3, fork, 2, amount);
  const mixed = [variable, ...rows];
  const requests = await setup(page, "success", mixed);
  await expect(page.locator(".summary .total")).toContainText(
    "2,111.000000001",
  );
  await page.getByRole("button", { name: "예치 내용 확인" }).click();
  let dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("64 POP");
  await expect(dialog).toContainText("남은 1건");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "지갑에서 한 번에 예치" }).click();
  await expect(page.getByText(txhash, { exact: true })).toBeVisible();
  expect(requests[0][0].to.toLowerCase()).toBe(batch);
  expect(requests[0][0].value).toBe(toQuantity(64n * 10n ** 18n));
  await page.reload();
  await expect(page.getByTitle(account, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "거래 결과 확인" }).click();
  await expect(
    page.getByRole("heading", { name: "예치 거래 확인" }),
  ).toBeVisible();
  await page.getByLabel("공개 예치 데이터 파일").setInputFiles({
    name: "mixed.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(mixed)),
  });
  await expect(page.locator("tbody input:checked")).toHaveCount(1);
  await page.getByRole("button", { name: "예치 내용 확인" }).click();
  dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("2,047.000000001 POP");
  await expect(dialog).toContainText(addr);
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "지갑에서 예치 확인" }).click();
  await expect(page.getByText(txhash, { exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "거래 확인 및 복구" }),
  ).toBeVisible();
  expect(requests).toHaveLength(2);
  const tx = requests[1][0];
  expect(tx.to.toLowerCase()).toBe(addr);
  expect(tx.value).toBe(toQuantity(BigInt(amount) * 1_000_000_000n));
  expect(Array.from(depositABI.decodeFunctionData("deposit", tx.data))).toEqual(
    [
      variable.pubkey,
      variable.withdrawal_credentials,
      variable.signature,
      variable.deposit_data_root,
    ].map((x) => "0x" + x),
  );
  await page.reload();
  await expect(page.getByTitle(account, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "거래 결과 확인" }).click();
  await expect(
    page.getByRole("heading", { name: "예치 거래 확인" }),
  ).toBeVisible();
  await expect(page.locator(".history")).toContainText("2,047.000000001 POP");
});
test("checks the full selected principal before a variable deposit", async ({
  page,
}) => {
  const requests = await setup(page, "poor", [
    fixture(1, fork, 2, 2_048_000_000_000),
  ]);
  await page.getByRole("button", { name: "예치 내용 확인" }).click();
  await expect(page.getByRole("alert")).toContainText("잔액이 부족");
  expect(requests).toHaveLength(0);
});
test("blocks a signed first deposit one gwei below 32 POP before review", async ({
  page,
}) => {
  const requests = await setup(page);
  await page.getByLabel("공개 예치 데이터 파일").setInputFiles({
    name: "deposit_data.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify([rows[0], fixture(3, fork, 2, 31_999_999_999)]),
    ),
  });
  await expect(page.getByRole("alert")).toContainText("0x02는 32~2,048 POP");
  await expect(
    page.getByRole("button", { name: "예치 내용 확인" }),
  ).toBeDisabled();
  expect(requests).toHaveLength(0);
});
test("rejects a mismatched receipt amount for a variable deposit", async ({
  page,
}) => {
  await setup(page, "wrong-amount", [fixture(1, fork, 2, 32_000_000_001)]);
  await page.getByRole("button", { name: "예치 내용 확인" }).click();
  await expect(page.getByRole("dialog")).toContainText("32.000000001 POP");
  await page.getByRole("dialog").getByRole("checkbox").check();
  await page.getByRole("button", { name: "지갑에서 예치 확인" }).click();
  await page.getByRole("button", { name: "거래 결과 확인" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "예치 이벤트 내용이 일치하지 않습니다",
  );
  await expect(
    page.getByRole("button", { name: "예치 내용 확인" }),
  ).toBeDisabled();
});
for (const mode of ["duplicate", "badcode", "wrong-anchor"])
  test(`blocks ${mode} before signing`, async ({ page }) => {
    const requests = await setup(page, mode);
    await page.getByRole("button", { name: "예치 내용 확인" }).click();
    await expect(page.getByRole("alert")).toContainText(
      mode === "duplicate"
        ? "이미 예치된"
        : mode === "wrong-anchor"
          ? "운영 Popstar 블록"
          : "계약 코드",
    );
    expect(requests).toHaveLength(0);
  });
for (const mode of ["old-head", "no-requests"])
  test(`blocks a wallet without mainnet deposit requests (${mode})`, async ({
    page,
  }) => {
    const requests = await setup(page, mode);
    await page.getByRole("button", { name: "예치 내용 확인" }).click();
    await expect(page.getByRole("alert")).toContainText("Prague");
    expect(requests).toHaveLength(0);
  });
test("rechecks a legacy receipt without claiming beacon credit", async ({
  page,
}) => {
  const requests = await setup(page, "historical");
  const key = `pop-deposit-v1:${GENESIS}:${addr}:${batch}:${account}`;
  await page.evaluate(
    ({ key, record }) => localStorage.setItem(key, JSON.stringify(record)),
    {
      key,
      record: {
        account,
        rows: valid,
        hash: txhash,
        state: "confirmed",
        created: new Date().toISOString(),
      },
    },
  );
  await page.reload();
  await expect(page.getByTitle(account, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "거래 결과 확인" }).click();
  await expect(page.getByText(/Electra 이전에 처리된 거래/)).toBeVisible();
  expect(requests).toHaveLength(0);
});
test("unknown broadcast locks retry and recovers by hash", async ({ page }) => {
  const requests = await setup(page, "unknown");
  await page.getByRole("button", { name: "예치 내용 확인" }).click();
  await page.getByRole("checkbox", { name: /모든 출금 대상/ }).check();
  await page.getByRole("button", { name: "지갑에서 한 번에 예치" }).click();
  await expect(
    page.getByRole("button", { name: "예치 내용 확인" }),
  ).toBeDisabled();
  await page.getByLabel("복구할 거래 해시").fill(txhash);
  await page.getByRole("button", { name: "거래 결과 확인" }).click();
  await expect(
    page.getByRole("heading", { name: "예치 거래 확인", exact: true }),
  ).toBeVisible();
  expect(requests).toHaveLength(1);
});

test("keeps the connected wallet and reviewed deposit when the browser language changes", async ({
  page,
}) => {
  const requests = await setup(page);
  await page.getByRole("button", { name: "예치 내용 확인" }).click();
  await page.getByRole("checkbox", { name: /모든 출금 대상/ }).check();
  const url = page.url();
  await page.evaluate(changeBrowserLanguages, ["en-AU", "ko-KR"]);
  const dialog = page.getByRole("dialog", { name: "Review your deposit" });
  await expect(dialog.getByRole("checkbox")).toBeChecked();
  await expect(dialog).toContainText("2 validators · 64 POP");
  await expect(
    dialog.getByRole("button", { name: "Send batch deposit in wallet" }),
  ).toBeEnabled();
  await expect(page.getByTitle(account, { exact: true })).toBeVisible();
  await expect(page).toHaveURL(url);
  expect(requests).toHaveLength(0);
});

test("corrupt stored request blocks connection without crashing", async ({
  page,
}) => {
  await setup(page);
  await page.evaluate(
    (key) => localStorage.setItem(key, "{}"),
    ["pop-deposit-v1", GENESIS, addr, batch, account].join(":"),
  );
  await page.reload();
  await expect(page.getByRole("alert")).toContainText(
    "저장된 거래 기록을 읽을 수 없습니다",
  );
  await expect(
    page.getByRole("button", { name: "예치 내용 확인" }),
  ).toBeDisabled();
});

test("rejects a wallet on the rehearsal branch with the same chain ID", async ({
  page,
}) => {
  const requests = await setup(page, "wrong-wallet");
  await expect(page.getByRole("alert")).toContainText("운영 Popstar 블록");
  expect(requests).toHaveLength(0);
});
test("mainnet opens validator actions with the shipped configuration", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Validator Actions" }).click();
  await expect(page).toHaveURL(/#validator-actions$/);
  await expect(
    page.getByRole("button", { name: "추가 예치", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("status")).toHaveText(
    "출금 지갑을 연결하고 비콘 상태를 조회하세요.",
  );
});
test("new deposit files can be loaded without a configured beacon root or API", async ({
  page,
}) => {
  await page.route("**/network.json", (route) =>
    route.fulfill({ json: { ...mainnet, beaconGenesisValidatorsRoot: "" } }),
  );
  const beaconReads: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/beacon-api")) beaconReads.push(r.url());
  });
  await page.goto("/#validator-actions");
  await expect(page.getByRole("status")).toContainText("제네시스 검증자 루트");
  await page.getByRole("button", { name: "New Deposit" }).click();
  await expect(page.getByLabel("공개 예치 데이터 파일")).toBeEnabled();
  expect(beaconReads).toEqual([]);
});
