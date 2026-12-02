import { expect, test } from "@playwright/test";
import { changeBrowserLanguages } from "./languages";
import config from "../fixtures/rehearsal-network.json" with { type: "json" };

for (const [browserLanguage, language] of [
  ["ko-KR", "ko"],
  ["en-GB", "en"],
  ["ja-JP", "en"],
] as const) {
  test.describe(browserLanguage, () => {
    test.use({ locale: browserLanguage });

    test("shows the matching language on the same deposit and validator URLs", async ({
      page,
      baseURL,
    }) => {
      // Isolate the UI from the deployment's beacon and execution nodes.
      await page.route("**/network.json", (route) =>
        route.fulfill({
          json: { ...config, beaconApiUrl: "/beacon-api?invalid=config" },
        }),
      );
      await page.goto("/?ref=wallet");
      const korean = language === "ko";
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await expect(page).toHaveTitle(
        korean
          ? "Popcateum · 검증자 스테이킹"
          : "Popcateum · Validator Staking",
      );
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        korean ? "검증자 예치" : "Validator Deposit",
      );
      const header = page.getByRole("banner");
      await expect(header).toHaveAttribute("lang", "en");
      await expect(
        header.getByRole("button", { name: "New Deposit" }),
      ).toHaveAttribute("aria-current", "page");
      await expect(
        header.getByRole("button", { name: "Connect wallet" }),
      ).toBeVisible();
      const footer = page.getByRole("contentinfo");
      await expect(footer).toHaveAttribute("lang", "en");
      await expect(
        footer.getByText("Powered by Popcateum", { exact: true }),
      ).toBeVisible();
      await expect(
        footer.getByText("Validator Staking", { exact: true }),
      ).toBeVisible();
      await expect(page).toHaveURL(baseURL + "/?ref=wallet");

      await header.getByRole("button", { name: "Validator Actions" }).click();
      await expect(
        page.getByRole("button", {
          name: korean ? "추가 예치" : "Top up",
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.getByRole("status")).toHaveText(
        korean
          ? "출금 지갑을 연결하고 비콘 상태를 조회하세요."
          : "Connect your withdrawal wallet and refresh the beacon state.",
      );
      await expect(page).toHaveURL(baseURL + "/?ref=wallet#validator-actions");
      await page.reload();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        korean ? "검증자 관리" : "Validator Actions",
      );
      await expect(page).toHaveURL(baseURL + "/?ref=wallet#validator-actions");
    });
  });
}

test("uses the first supported preference and retranslates a worker error in place", async ({
  page,
}) => {
  await page.addInitScript(changeBrowserLanguages, ["fr-FR", "en-US", "ko-KR"]);
  await page.goto("/#deposit");
  await expect(
    page.getByRole("button", { name: "Connect wallet" }),
  ).toBeEnabled();
  await page.getByLabel("Public deposit data files").setInputFiles({
    name: "validators.json",
    mimeType: "application/json",
    buffer: Buffer.from('[{"amount":1}]'),
  });
  await expect(page.getByRole("alert")).toHaveText(
    "validators.json · row 1: Each validator deposit must be exactly 32 POP.",
  );
  const url = page.url();
  await page.evaluate(changeBrowserLanguages, ["fr-FR", "ko-KR", "en-US"]);
  await expect(page.getByRole("alert")).toHaveText(
    "validators.json · 1번: 각 검증자의 예치량은 정확히 32 POP이어야 합니다.",
  );
  await expect(page.locator("html")).toHaveAttribute("lang", "ko");
  await expect(page).toHaveURL(url);
});
