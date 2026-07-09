import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { Sidebar } from "../components/layout/Sidebar";
import { Topbar } from "../components/layout/Topbar";
import { BrandStatusProvider } from "../lib/brandStatus";
import { renderWithRouter } from "../test/renderWithRouter";

describe("AppShell navigation", () => {
  it("renders customer IA without dashboard and includes admin channel setup", () => {
    renderWithRouter();

    expect(screen.getByRole("link", { name: /온보딩/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /게시 관리/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /소스/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^채널$/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /브랜드 설정/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /관리자 채널/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /대시보드/ })).not.toBeInTheDocument();
  });

  it("renders shell counters from brand UI status", () => {
    render(
      <MemoryRouter>
        <BrandStatusProvider initialStatus={{
          brandId: "brand-1",
          brandName: "API 브랜드",
          lastGeneratedAt: "2026-07-06T01:00:00.000Z",
          navigation: {
            onboardingRemaining: 2,
            contentReview: 4,
            publishIssues: 1,
            channelIssues: 3
          },
          onboarding: {
            completedCount: 7,
            totalCount: 9,
            remainingCount: 2,
            steps: []
          }
        }}>
          <Sidebar />
          <Topbar />
        </BrandStatusProvider>
      </MemoryRouter>
    );

    expect(screen.getByText("API 브랜드")).toBeInTheDocument();
    expect(screen.getByText("2개 항목 필요")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /온보딩\s*2/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /콘텐츠/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /게시 관리\s*5/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /채널\s*3/ })).toBeInTheDocument();
  });
});
