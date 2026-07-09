import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BrandProfile } from "../types";

const apiProfile: BrandProfile = {
  name: "API 브랜드",
  industry: "여행 서비스",
  primaryCustomer: "처음 여행을 준비하는 고객",
  description: "API에서 내려온 브랜드 설명",
  tone: "담백한 전문가 톤",
  defaultCta: "상담 예약하기",
  mainLink: "https://example.com",
  autoApprovalEnabled: true
};

afterEach(() => {
  cleanup();
  vi.resetModules();
  vi.clearAllMocks();
});

async function renderBrandSettingsPage(apiOverrides: Partial<Record<string, ReturnType<typeof vi.fn>>> = {}) {
  const api = {
    getBrandProfile: vi.fn(async () => apiProfile),
    updateBrandProfile: vi.fn(async (_brandId: string, profile: BrandProfile) => profile),
    ...apiOverrides
  };
  vi.doMock("../lib/apiClient", () => ({
    DEMO_BRAND_ID: "brand-1",
    api
  }));
  const { BrandSettingsPage } = await import("../pages/BrandSettingsPage");
  render(<BrandSettingsPage />);
  return api;
}

describe("BrandSettingsPage", () => {
  it("loads brand profile from the API instead of sample data", async () => {
    await renderBrandSettingsPage();

    expect(await screen.findByDisplayValue("API 브랜드")).toBeVisible();
    expect(screen.queryByDisplayValue("제주 여행 상담 브랜드")).not.toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "브랜드 전체 자동 승인" })).toBeChecked();
    expect(screen.queryByText("채널별 자동 승인")).not.toBeInTheDocument();
  });

  it("shows API failure state without sample brand data", async () => {
    await renderBrandSettingsPage({
      getBrandProfile: vi.fn(async () => {
        throw new Error("api_down");
      })
    });

    expect(await screen.findByText(/API 서버가 응답하지 않아 브랜드 설정을 불러오지 못했습니다/)).toBeVisible();
    expect(screen.queryByDisplayValue("제주 여행 상담 브랜드")).not.toBeInTheDocument();
  });

  it("does not mark changes saved when the save API fails", async () => {
    await renderBrandSettingsPage({
      updateBrandProfile: vi.fn(async () => {
        throw new Error("save_failed");
      })
    });

    const nameInput = await screen.findByLabelText("브랜드명");
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, "저장 실패 브랜드");
    await userEvent.click(screen.getByRole("button", { name: "저장" }));

    expect(await screen.findByText(/API 저장에 실패했습니다/)).toBeVisible();
    expect(screen.queryByText("저장됨")).not.toBeInTheDocument();
    expect(screen.getByText("변경사항 있음")).toBeInTheDocument();
  });

  it("saves and cancels all visible brand profile fields", async () => {
    await renderBrandSettingsPage();

    const nameInput = await screen.findByLabelText("브랜드명");
    const toneInput = screen.getByLabelText("톤앤매너");
    const ctaInput = screen.getByLabelText("기본 CTA");

    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, "브랜드 파일럿 여행");
    await userEvent.clear(toneInput);
    await userEvent.type(toneInput, "담백하고 실무적인 톤");
    await userEvent.clear(ctaInput);
    await userEvent.type(ctaInput, "상담 예약하기");

    expect(screen.getByText("변경사항 있음")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "저장" }));
    expect(await screen.findByText("저장됨")).toBeInTheDocument();
    expect(screen.queryByText("변경사항 있음")).not.toBeInTheDocument();

    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, "취소될 브랜드명");
    await userEvent.click(screen.getByRole("button", { name: "변경 취소" }));

    expect(nameInput).toHaveValue("브랜드 파일럿 여행");
    expect(toneInput).toHaveValue("담백하고 실무적인 톤");
    expect(ctaInput).toHaveValue("상담 예약하기");
  });
});
