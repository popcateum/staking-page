import { expect, test, type Page } from "@playwright/test";
import { GENESIS } from "../../src/lib/config";
import mainnet from "../../public/network.json" with { type: "json" };

const address = "0x" + "33".repeat(20);
const otherAddress = "0x" + "44".repeat(20);

async function wallets(page: Page, multiple = false) {
  const calls: string[] = [];
  await page.exposeFunction("recordWalletCall", (call: string) =>
    calls.push(call),
  );
  await page.addInitScript(
    ({ address, otherAddress, multiple, genesis, anchor }) => {
      function wallet(name: string) {
        const uuid = crypto.randomUUID();
        const provider = {
          request: async ({
            method,
            params,
          }: {
            method: string;
            params?: string[];
          }) => {
            await (window as any).recordWalletCall(name + ":" + method);
            if (method === "eth_accounts" || method === "eth_requestAccounts")
              return sessionStorage.getItem("locked")
                ? []
                : [name === "First" && multiple ? otherAddress : address];
            if (method === "eth_chainId")
              return sessionStorage.getItem("chain") ?? "0x4bd";
            if (method === "eth_getBlockByNumber")
              return { hash: params?.[0] === "0x0" ? genesis : anchor };
            throw Error(method);
          },
        };
        const announce = () =>
          window.dispatchEvent(
            new CustomEvent("eip6963:announceProvider", {
              detail: {
                info: { uuid, name, rdns: "org.example." + name.toLowerCase() },
                provider,
              },
            }),
          );
        return { provider, announce };
      }
      const first = wallet("First");
      window.ethereum = first.provider;
      if (!multiple) return;
      const second = wallet("Second");
      window.addEventListener("eip6963:requestProvider", () => {
        first.announce();
        if (!sessionStorage.getItem("late")) second.announce();
      });
      window.addEventListener("announceSecond", second.announce);
    },
    {
      address,
      otherAddress,
      multiple,
      genesis: GENESIS,
      anchor: mainnet.depositDeploymentBlockHash,
    },
  );
  await page.goto("/");
  return calls;
}

test("restores existing approval silently, remembers Disconnect and re-enables restoration on explicit connect", async ({
  page,
}) => {
  const calls = await wallets(page);
  const connected = page.getByTitle(address, { exact: true });
  const connect = page.getByRole("button", { name: "Connect wallet" });
  await expect(connected).toBeVisible();
  expect(calls).not.toContain("First:eth_requestAccounts");
  await connected.click();
  await page.getByRole("button", { name: "Disconnect", exact: true }).click();
  calls.length = 0;
  await page.reload();
  await expect(connect).toBeEnabled();
  expect(calls).toEqual([]);
  await connect.click();
  await expect(connected).toBeVisible();
  expect(calls.filter((c) => c.endsWith("eth_requestAccounts"))).toHaveLength(
    1,
  );
  calls.length = 0;
  await page.reload();
  await expect(connected).toBeVisible();
  expect(calls).not.toContain("First:eth_requestAccounts");
});

test("waits for the previously selected extension when new provider IDs arrive out of order", async ({
  page,
}) => {
  const calls = await wallets(page, true);
  const select = page.getByRole("combobox", { name: "Choose a wallet" });
  await select.selectOption({ label: "Second" });
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await expect(page.getByTitle(address, { exact: true })).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem("late", "yes"));
  calls.length = 0;
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Connect wallet" }),
  ).toBeEnabled();
  await page.evaluate(() => window.dispatchEvent(new Event("announceSecond")));
  await expect(page.getByTitle(address, { exact: true })).toBeVisible();
  await expect(select.locator("option:checked")).toHaveText("Second");
  expect(calls).toContain("Second:eth_accounts");
  expect(
    calls.some(
      (c) => c.startsWith("First:") || c.endsWith("eth_requestAccounts"),
    ),
  ).toBe(false);
});

for (const state of ["locked", "chain"] as const)
  test(`leaves the wallet disconnected without prompting on reload (${state})`, async ({
    page,
  }) => {
    const calls = await wallets(page);
    await expect(page.getByTitle(address, { exact: true })).toBeVisible();
    await page.evaluate((key) => sessionStorage.setItem(key, "0x1"), state);
    calls.length = 0;
    await page.reload();
    await expect
      .poll(() =>
        calls.includes(
          "First:" + (state === "locked" ? "eth_accounts" : "eth_chainId"),
        ),
      )
      .toBe(true);
    await expect(
      page.getByRole("button", { name: "Connect wallet" }),
    ).toBeEnabled();
    expect(
      calls.some((c) =>
        /eth_requestAccounts|wallet_switchEthereumChain|wallet_addEthereumChain/.test(
          c,
        ),
      ),
    ).toBe(false);
  });
