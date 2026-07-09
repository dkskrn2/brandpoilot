import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChannelConnection, ChannelType } from "../types";

const apiChannels: ChannelConnection[] = [
  {
    type: "instagram",
    label: "Instagram",
    status: "connected",
    accountLabel: "Meta OAuth",
    lastHealthyAt: "2026-07-07T07:03:56.682Z",
    lastPublishedAt: "-"
  },
  {
    type: "threads",
    label: "Threads",
    status: "not_connected",
    accountLabel: "연결 전",
    lastHealthyAt: "-",
    lastPublishedAt: "-"
  },
  {
    type: "webflow",
    label: "Webflow",
    status: "not_connected",
    accountLabel: "연결 전",
    lastHealthyAt: "-",
    lastPublishedAt: "-"
  }
];

afterEach(() => {
  cleanup();
  vi.resetModules();
  vi.clearAllMocks();
});

async function renderChannelsPage(apiOverrides: Partial<Record<string, ReturnType<typeof vi.fn>>> = {}) {
  const api = {
    listChannels: vi.fn(async () => apiChannels),
    getChannelConnectionRequest: vi.fn(),
    updateChannelConnectionRequest: vi.fn(),
    checkChannel: vi.fn(async (_brandId: string, type: ChannelType) => apiChannels.find((channel) => channel.type === type)),
    ...apiOverrides
  };
  vi.doMock("../lib/apiClient", () => ({
    DEMO_BRAND_ID: "brand-1",
    api
  }));
  const { ChannelsPage } = await import("../pages/ChannelsPage");
  render(<ChannelsPage />);
  return api;
}

describe("ChannelsPage", () => {
  it("shows channel connection status from the API without the request tab", async () => {
    const api = await renderChannelsPage();

    expect(screen.getByRole("heading", { name: "채널 연결" })).toBeInTheDocument();
    expect(await screen.findByText("Meta OAuth")).toBeVisible();
    expect(screen.getAllByText("연결 전")).toHaveLength(2);
    expect(screen.getByText("2개 미연결")).toBeVisible();
    expect(screen.queryByRole("tab", { name: "연결 요청" })).not.toBeInTheDocument();
    expect(api.getChannelConnectionRequest).not.toHaveBeenCalled();
  });

  it("keeps credential and manual request fields out of the customer channel page", async () => {
    await renderChannelsPage();
    await screen.findByText("Meta OAuth");

    expect(screen.queryByLabelText("Instagram Access Token")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Instagram Business Account ID")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Webflow API Token")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Instagram 계정 핸들")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("담당자 이메일")).not.toBeInTheDocument();
  });

  it("shows the Meta OAuth start link on the customer channel page", async () => {
    await renderChannelsPage();

    const link = await screen.findByRole("link", { name: /Meta/ });
    expect(link).toHaveAttribute(
      "href",
      "https://www.danbammsg.co.kr/api/auth/meta/start?dev_redirect=http%3A%2F%2F127.0.0.1%3A4000%2Fauth%2Fmeta%2Fdev-complete"
    );
    expect(screen.queryByRole("button", { name: "연결 확인" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "전체 연결 확인" })).not.toBeInTheDocument();
  });

  it("shows an empty state when channels cannot be loaded", async () => {
    await renderChannelsPage({
      listChannels: vi.fn(async () => {
        throw new Error("api_down");
      })
    });

    expect(await screen.findByText("연결 상태를 불러올 수 없습니다")).toBeVisible();
    expect(screen.getByText(/API 서버가 응답하지 않아/)).toBeVisible();
  });
});
