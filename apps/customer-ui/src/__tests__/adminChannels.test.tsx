import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChannelConnection, ChannelType } from "../types";

function connectedChannel(type: ChannelType): ChannelConnection {
  const labels = {
    instagram: "Instagram",
    threads: "Threads",
    webflow: "Webflow"
  };
  return {
    type,
    label: labels[type],
    status: "connected",
    accountLabel: `${labels[type]} connected`,
    lastHealthyAt: "방금 전",
    lastPublishedAt: "-"
  };
}

afterEach(() => {
  cleanup();
  vi.resetModules();
  vi.clearAllMocks();
});

async function renderAdminChannelsPage(apiOverrides: Partial<Record<string, ReturnType<typeof vi.fn>>> = {}) {
  const api = {
    saveChannelCredentials: vi.fn(async (_brandId: string, type: ChannelType) => connectedChannel(type)),
    saveWebflowMapping: vi.fn(async () => undefined),
    checkChannel: vi.fn(async (_brandId: string, type: ChannelType) => connectedChannel(type)),
    ...apiOverrides
  };
  vi.doMock("../lib/apiClient", () => ({
    DEMO_BRAND_ID: "brand-1",
    api
  }));
  const { AdminChannelsPage } = await import("../pages/AdminChannelsPage");
  render(<AdminChannelsPage />);
  return api;
}

describe("AdminChannelsPage", () => {
  it("does not expose OAuth entry points in the admin channel page", async () => {
    await renderAdminChannelsPage();

    expect(screen.queryByRole("link", { name: /Meta OAuth/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Instagram Access Token")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Instagram Business Account ID")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Threads Access Token")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Threads User ID")).not.toBeInTheDocument();
  });

  it("collects Webflow credentials outside the customer channel page", async () => {
    const api = await renderAdminChannelsPage();

    await userEvent.type(screen.getByLabelText("Webflow API Token"), "wf-token");
    await userEvent.type(screen.getByLabelText("Webflow Site ID"), "site_123");
    await userEvent.type(screen.getByLabelText("Webflow Collection ID"), "collection_123");

    await userEvent.click(screen.getByRole("button", { name: "연결 정보 저장" }));
    expect(await screen.findByText("저장됨")).toBeVisible();
    expect(api.saveChannelCredentials).toHaveBeenCalledWith("brand-1", "webflow", expect.objectContaining({
      externalAccountId: "collection_123",
      secretValue: "wf-token",
      provider: "webflow"
    }));
  });

  it("saves Webflow field mappings from the admin channel page", async () => {
    const api = await renderAdminChannelsPage();

    await userEvent.type(screen.getByLabelText("Webflow Site ID"), "site_123");
    await userEvent.type(screen.getByLabelText("Webflow Collection ID"), "collection_123");
    await userEvent.click(screen.getByRole("tab", { name: "Webflow 매핑" }));
    await userEvent.clear(screen.getByLabelText("title 필드"));
    await userEvent.type(screen.getByLabelText("title 필드"), "blog-title");
    await userEvent.clear(screen.getByLabelText("body 필드"));
    await userEvent.type(screen.getByLabelText("body 필드"), "rich-body");

    await userEvent.click(screen.getByRole("button", { name: "매핑 저장" }));
    expect(await screen.findByText("매핑 저장됨")).toBeVisible();
    expect(api.saveWebflowMapping).toHaveBeenCalledWith("brand-1", {
      siteId: "site_123",
      collectionId: "collection_123",
      fieldMap: expect.objectContaining({
        title: "blog-title",
        body: "rich-body"
      })
    });
  });

  it("does not mark admin credentials saved when the save API fails", async () => {
    await renderAdminChannelsPage({
      saveChannelCredentials: vi.fn(async () => {
        throw new Error("save_failed");
      })
    });

    await userEvent.type(screen.getByLabelText("Webflow API Token"), "wf-token");
    await userEvent.click(screen.getByRole("button", { name: "연결 정보 저장" }));

    expect(await screen.findByText(/관리자 연결 정보 저장에 실패했습니다/)).toBeVisible();
    expect(screen.queryByText("저장됨")).not.toBeInTheDocument();
  });
});
