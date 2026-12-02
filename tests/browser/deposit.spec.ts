import { test, expect, type Page } from "@playwright/test";
import { changeBrowserLanguages } from "./languages";
import { readFileSync } from "node:fs";
import mainnet from "../../public/network.json" with { type: "json" };
import { fixture } from "../fixture";
import { GENESIS } from "../../src/lib/config";
import { batchRuntime, depositABI, calldata } from "../../src/lib/network";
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
const included = activation + 1;
const head = included + 2;
const hash = "0x" + "aa".repeat(32),
  txhash = "0x" + "bb".repeat(32),
  zero = "0x" + "00".repeat(32);
const code =
  "0x" +
  readFileSync("../go-popcateum/contracts/deposit/runtime.hex", "utf8")
    .trim()
    .replace(/^0x/, "");
const rows = [fixture(1, fork), fixture(2, fork)],
  valid = rows.map((r) => validateDeposit(r, fork, "fixture"));
const config = {
  ...mainnet,
  rpcUrl: "http://127.0.0.1:4179/rpc",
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
function receipt() {
  const logs = valid.map((d, index) => {
    const event = depositABI.encodeEventLog(
      depositABI.getEvent("DepositEvent")!,
      [
        d.pubkey,
        d.withdrawal_credentials,
        "0x0040597307000000",
        d.signature,
        index ? "0x0100000000000000" : "0x0000000000000000",
      ],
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
    to: batch,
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
async function setup(page: Page, mode = "success") {
  await page.route("**/network.json", (route) =>
    route.fulfill({ json: config }),
  );
  let sent = false;
  const requests: any[] = [];
  await page.exposeFunction("mockSend", (params: any) => {
    requests.push(params);
    sent = true;
  });
  await page.addInitScript(
    ({ account, txhash, mode }) => {
      (window as any).ethereum = {
        request: async ({ method, params }: any) => {
          if (method === "eth_accounts" || method === "eth_requestAccounts")
            return [account];
          if (method === "eth_chainId") return "0x4bd";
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
    { account, txhash, mode },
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
          (mode === "wrong-wallet" || (mode === "wrong-anchor" && connected)) &&
          Number(params[0]) === activation
        )
          result.hash = hash;
        break;
      case "eth_getCode":
        result = params[0].toLowerCase() === addr ? code : batchRuntime(addr);
        if (mode === "badcode") result = "0x00";
        break;
      case "eth_getBalance":
        result = toQuantity(1000n * 10n ** 18n);
        break;
      case "eth_gasPrice":
        result = "0x77359400";
        break;
      case "eth_estimateGas":
        result = "0x100000";
        break;
      case "eth_call":
        result = depositABI.encodeFunctionResult("get_deposit_count", [
          mode === "duplicate" ? "0x0100000000000000" : "0x0000000000000000",
        ]);
        break;
      case "eth_getLogs":
        result = mode === "duplicate" ? [receipt().logs[0]] : [];
        break;
      case "eth_getTransactionReceipt":
        expect(params[0]).toBe(txhash);
        result = sent ? receipt() : null;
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
              to: batch,
              value: toQuantity(64n * 10n ** 18n),
              gasPrice: "0x77359400",
              gas: "0x133334",
              input: calldata(valid),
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
    buffer: Buffer.from(JSON.stringify(rows)),
  });
  await expect(
    page.getByText("검증자 2개의 SSZ 루트와 BLS 서명을 확인했습니다."),
  ).toBeVisible();
  return requests;
}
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
  const stored = await page.evaluate(() => JSON.stringify(localStorage));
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
  expect(await page.evaluate(() => JSON.stringify(localStorage))).toBe(stored);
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
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await expect(
    page.getByRole("heading", { name: "거래 확인 및 복구" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "거래 결과 확인" }).click();
  await expect(
    page.getByRole("heading", { name: "예치 완료", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/confirmed-desktop.png",
    fullPage: true,
  });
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
    page.getByRole("heading", { name: "예치 완료", exact: true }),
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
  await page.getByRole("button", { name: "Connect wallet" }).click();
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
test("mainnet deposits are available before beacon genesis, while validator actions wait", async ({
  page,
}) => {
  const beaconReads: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/beacon-api")) beaconReads.push(r.url());
  });
  await page.goto("/#validator-actions");
  await expect(page.getByRole("status")).toContainText("Electra");
  await page.getByRole("button", { name: "New Deposit" }).click();
  await expect(page.getByLabel("공개 예치 데이터 파일")).toBeEnabled();
  expect(beaconReads).toEqual([]);
});
