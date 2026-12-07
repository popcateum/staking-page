import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { getCreateAddress, toQuantity } from "ethers";
import { GENESIS } from "../../src/lib/config";
import { batchRuntime } from "../../src/lib/network";
import { deploymentConfig as c, deploymentData } from "../../src/lib/deployV2";

const account = "0x3333333333333333333333333333333333333333",
  nonce = 7;
const address = getCreateAddress({ from: account, nonce });
const hash = "0x" + "ab".repeat(32),
  blockHash = "0x" + "cd".repeat(32),
  zero = "0x" + "00".repeat(32);
const code =
  "0x" +
  readFileSync("../go-popcateum/contracts/deposit/runtime.hex", "utf8")
    .trim()
    .replace(/^0x/, "");
function block(n: number) {
  return {
    number: toQuantity(n),
    hash:
      n === 0
        ? GENESIS
        : n === c.depositDeploymentBlock
          ? c.depositDeploymentBlockHash
          : blockHash,
    parentHash: zero,
    nonce: "0x0000000000000000",
    sha3Uncles: zero,
    logsBloom: "0x" + "00".repeat(256),
    transactionsRoot: zero,
    stateRoot: zero,
    receiptsRoot: zero,
    miner: account,
    difficulty: "0x0",
    extraData: "0x",
    size: "0x100",
    gasLimit: toQuantity(60_000_000),
    gasUsed: "0x0",
    timestamp: "0x6b16e454",
    transactions: [],
    uncles: [],
    baseFeePerGas: "0x3b9aca00",
  };
}
async function setup(page: Page, mode = "success") {
  const requests: any[] = [];
  let sent = false;
  await page.exposeFunction("deployRpc", ({ method, params }: any) => {
    switch (method) {
      case "eth_chainId":
        return "0x4bd";
      case "eth_blockNumber":
        return toQuantity(9_080_003);
      case "eth_getBlockByNumber": {
        const b = block(
          params[0] === "latest" ? 9_080_003 : Number(BigInt(params[0])),
        );
        if (mode === "wrong-chain" && Number(b.number) === 0) b.hash = zero;
        return b;
      }
      case "eth_getCode":
        if (params[0].toLowerCase() === c.depositAddress.toLowerCase())
          return mode === "bad-target" ? "0x00" : code;
        if (params[0].toLowerCase() === c.batchAddress.toLowerCase())
          return batchRuntime(c.depositAddress);
        return mode === "wrong-code"
          ? "0x00"
          : batchRuntime(c.depositAddress, 2);
      case "eth_getTransactionCount":
        return toQuantity(
          mode === "pending-nonce" && params[1] === "pending" ? 8 : 7,
        );
      case "eth_estimateGas":
        return toQuantity(800_000);
      case "eth_gasPrice":
        return "0x3b9aca00";
      case "eth_getBalance":
        return mode === "poor" ? "0x0" : toQuantity(10n ** 18n);
      case "eth_sendTransaction":
        requests.push(params[0]);
        sent = true;
        return hash;
      case "eth_getTransactionByHash":
        return sent
          ? {
              hash,
              nonce: "0x7",
              blockHash,
              blockNumber: toQuantity(9_080_001),
              transactionIndex: "0x0",
              from: account,
              to: null,
              value: "0x0",
              gasPrice: "0x3b9aca00",
              gas: toQuantity(960_000),
              input: mode === "wrong-tx" ? "0x1234" : deploymentData,
              chainId: "0x4bd",
              v: "0x99d",
              r: zero,
              s: zero,
              type: "0x0",
            }
          : null;
      case "eth_getTransactionReceipt":
        return sent
          ? {
              transactionHash: hash,
              transactionIndex: "0x0",
              blockHash,
              blockNumber: toQuantity(9_080_001),
              from: account,
              to: null,
              cumulativeGasUsed: toQuantity(800_000),
              gasUsed: toQuantity(800_000),
              contractAddress: address,
              logs: [],
              logsBloom: "0x" + "00".repeat(256),
              status: mode === "reverted" ? "0x0" : "0x1",
              effectiveGasPrice: "0x3b9aca00",
              type: "0x0",
            }
          : null;
      default:
        throw new Error("Unhandled RPC " + method);
    }
  });
  await page.addInitScript(
    ({ account, mode }) => {
      const listeners: Record<string, Array<(...args: any[]) => void>> = {};
      (window as any).deployListeners = listeners;
      const provider = {
        isMetaMask: true,
        request: async ({ method, params }: any) => {
          if (method === "eth_requestAccounts") {
            sessionStorage.setItem("deployConnected", "yes");
            return [account];
          }
          if (method === "eth_accounts")
            return sessionStorage.getItem("deployConnected") ? [account] : [];
          if (method === "eth_sendTransaction" && mode === "reject")
            throw Object.assign(new Error("rejected"), { code: 4001 });
          const result = await (window as any).deployRpc({ method, params });
          if (method === "eth_sendTransaction" && mode === "unknown")
            throw new Error("connection lost");
          return result;
        },
        on: (event: string, fn: (...args: any[]) => void) => {
          (listeners[event] ??= []).push(fn);
        },
        removeListener: (event: string, fn: (...args: any[]) => void) => {
          listeners[event] = (listeners[event] ?? []).filter((f) => f !== fn);
        },
      };
      // Test MetaMask discovery even when another extension owns window.ethereum.
      (window as any).ethereum = { isMetaMask: false };
      window.addEventListener("eip6963:requestProvider", () =>
        window.dispatchEvent(
          new CustomEvent("eip6963:announceProvider", {
            detail: {
              info: {
                uuid: "test-metamask",
                name: "MetaMask",
                rdns: "io.metamask",
              },
              provider,
            },
          }),
        ),
      );
    },
    { account, mode },
  );
  await page.goto("/deploy.html");
  await page
    .getByRole("button", { name: "MetaMask 연결", exact: true })
    .click();
  if (mode !== "wrong-chain")
    await expect(page.locator(".deploy-account").first()).toHaveText(account);
  return requests;
}
async function reviewAndSend(page: Page) {
  await page
    .getByRole("button", { name: "배포 내용 확인", exact: true })
    .click();
  await expect(page.locator(".deploy-review")).toContainText(address);
  await page.getByRole("button", { name: "MetaMask에서 배포 승인" }).click();
}

test("local MetaMask deployment sends one zero-value creation and exports verified configuration after reload", async ({
  page,
}) => {
  const requests = await setup(page);
  await page
    .getByRole("button", { name: "배포 내용 확인", exact: true })
    .click();
  await expect(page.locator(".deploy-review")).toContainText("0.00096 POP");
  await page.screenshot({
    path: "test-results/deploy-review.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "MetaMask에서 배포 승인" }).click();
  await expect(page.locator(".deploy-result")).toContainText(hash);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    from: account,
    value: "0x0",
    chainId: "0x4bd",
    nonce: "0x7",
    data: deploymentData,
  });
  expect(requests[0].to).toBeUndefined();
  await page.reload();
  await page.getByRole("button", { name: "배포 상태 확인" }).click();
  await expect(
    page.getByRole("heading", { name: "배포 완료", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "MetaMask에서 배포 승인" }),
  ).toHaveCount(0);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "배포 manifest 다운로드" }).click();
  const file = await download,
    path = await file.path();
  const manifest = JSON.parse(readFileSync(path!, "utf8"));
  expect(manifest).toMatchObject({
    phase: "verified",
    batch_contract_address: address,
    transaction_hash: hash,
    confirmations: 3,
  });
  const dir = mkdtempSync(join(tmpdir(), "browser-deploy-config-"));
  try {
    const result = spawnSync(
      process.execPath,
      [
        "scripts/configure.mjs",
        "--network",
        "popstar",
        "--batch-v2",
        path!,
        "--out",
        join(dir, "network.json"),
      ],
      { encoding: "utf8" },
    );
    expect(result.status, result.stderr).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const networkDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "network.json 다운로드" }).click();
  const configPath = await (await networkDownload).path();
  expect(JSON.parse(readFileSync(configPath!, "utf8")).batchV2.address).toBe(
    address,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: "test-results/deploy-complete-mobile.png",
    fullPage: true,
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  expect(requests).toHaveLength(1);
});

test("lost deployment response locks resubmission and recovers by the exact transaction hash", async ({
  page,
}) => {
  const requests = await setup(page, "unknown");
  await reviewAndSend(page);
  await expect(
    page.getByLabel("배포 거래 해시", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await page.getByLabel("배포 거래 해시", { exact: true }).fill(hash);
  await page.getByRole("button", { name: "배포 상태 확인" }).click();
  await expect(
    page.getByRole("heading", { name: "배포 완료", exact: true }),
  ).toBeVisible();
  expect(requests).toHaveLength(1);
});

test("rejecting MetaMask leaves no pending intent and permits a fresh review", async ({
  page,
}) => {
  const requests = await setup(page, "reject");
  await reviewAndSend(page);
  await expect(page.getByRole("alert")).toContainText("거절");
  await expect(page.locator(".deploy-result")).toHaveCount(0);
  await page
    .getByRole("button", { name: "배포 내용 확인", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "MetaMask에서 배포 승인" }),
  ).toBeEnabled();
  expect(requests).toHaveLength(0);
});

for (const mode of ["poor", "bad-target", "pending-nonce", "wrong-chain"]) {
  test(`deployment is blocked before approval: ${mode}`, async ({ page }) => {
    const requests = await setup(page, mode);
    if (mode !== "wrong-chain")
      await page
        .getByRole("button", { name: "배포 내용 확인", exact: true })
        .click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "MetaMask에서 배포 승인" }),
    ).toHaveCount(0);
    expect(requests).toHaveLength(0);
  });
}
for (const mode of ["wrong-code", "wrong-tx", "reverted"]) {
  test(`unverified deployment cannot export a configuration: ${mode}`, async ({
    page,
  }) => {
    await setup(page, mode);
    await reviewAndSend(page);
    await page.getByRole("button", { name: "배포 상태 확인" }).click();
    await expect(
      page.getByRole("button", { name: "network.json 다운로드" }),
    ).toHaveCount(0);
    if (mode === "reverted") {
      await expect(
        page.getByRole("heading", { name: "배포 실패", exact: true }),
      ).toBeVisible();
      await page.getByRole("button", { name: "실패 기록 해제" }).click();
      await expect(
        page.getByRole("button", { name: "배포 내용 확인", exact: true }),
      ).toBeEnabled();
    } else await expect(page.getByRole("alert")).toBeVisible();
  });
}

test("changing the MetaMask account invalidates the reviewed deployment", async ({
  page,
}) => {
  const requests = await setup(page);
  await page
    .getByRole("button", { name: "배포 내용 확인", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "MetaMask에서 배포 승인" }),
  ).toBeVisible();
  await page.evaluate(() => {
    for (const f of (window as any).deployListeners.accountsChanged) f([]);
  });
  await expect(
    page.getByRole("button", { name: "MetaMask에서 배포 승인" }),
  ).toHaveCount(0);
  expect(requests).toHaveLength(0);
});
