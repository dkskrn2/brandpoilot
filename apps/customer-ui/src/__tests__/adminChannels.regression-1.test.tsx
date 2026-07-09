import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  cleanup();
  vi.resetModules();
  vi.clearAllMocks();
});

describe("AdminChannelsPage regression", () => {
  it("rejects an empty Webflow credential form instead of showing a saved state", async () => {
    const saveChannelCredentials = vi.fn();
    vi.doMock("../lib/apiClient", () => ({
      DEMO_BRAND_ID: "brand-1",
      api: {
        saveChannelCredentials,
        saveWebflowMapping: vi.fn(),
        checkChannel: vi.fn()
      }
    }));
    const { AdminChannelsPage } = await import("../pages/AdminChannelsPage");
    render(<AdminChannelsPage />);

    await userEvent.click(screen.getByRole("button", { name: "연결 정보 저장" }));

    expect(await screen.findByText("Webflow API Token을 입력하세요.")).toBeVisible();
    expect(screen.queryByText("저장됨")).not.toBeInTheDocument();
    expect(saveChannelCredentials).not.toHaveBeenCalled();
  });
});
