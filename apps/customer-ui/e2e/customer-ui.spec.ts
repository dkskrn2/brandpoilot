import { expect, test } from "@playwright/test";

test("customer IA routes are reachable", async ({ page }) => {
  await page.goto("/onboarding");
  const menu = page.getByRole("navigation", { name: "고객 메뉴" });
  await expect(page.getByRole("heading", { level: 1, name: /게시 자동화/ })).toBeVisible();

  await menu.getByRole("link", { name: /게시 관리/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "게시 관리" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "게시 목록" })).toBeVisible();
  await expect(page.getByRole("button", { name: "대기", exact: true })).toBeVisible();

  await menu.getByRole("link", { name: /소스/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "소스" })).toBeVisible();

  await menu.getByRole("link", { name: /^채널/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "채널 연결" })).toBeVisible();
  await expect(page.getByRole("tab", { name: /자동 승인/ })).toHaveCount(0);

  await menu.getByRole("link", { name: /브랜드 설정/ }).click();
  await expect(page.getByRole("switch", { name: "브랜드 전체 자동 승인" })).toBeVisible();

  await menu.getByRole("link", { name: /관리자 채널/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "관리자 채널" })).toBeVisible();
});

test("mobile layout has no horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });

  for (const path of ["/onboarding", "/publish-queue", "/sources", "/channels", "/brand-settings", "/admin/channels"]) {
    await page.goto(path);
    const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(hasOverflow, `${path} should not overflow horizontally`).toBe(false);
  }
});
