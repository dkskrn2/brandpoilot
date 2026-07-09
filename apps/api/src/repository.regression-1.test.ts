import { describe, expect, it, vi } from "vitest";
import { createRepository } from "./repository";

function fakePoolWithClient(query: ReturnType<typeof vi.fn>) {
  return {
    query,
    connect: vi.fn(async () => ({
      query,
      release: vi.fn()
    }))
  };
}

function connectedInstagram() {
  return { rowCount: 1, rows: [{ channel: "instagram" }] };
}

describe("repository regressions", () => {
  it("counts regenerating outputs as content requiring review", async () => {
    let statusQuery = "";
    const query = vi.fn(async (sql: string) => {
      statusQuery = sql;
      return {
        rowCount: 1,
        rows: [{
          brand_id: "brand-1",
          brand_name: "Brand",
          auto_approval_enabled: false,
          owned_source_count: "0",
          reference_source_count: "0",
          topic_row_count: "0",
          instagram_status: "not_connected",
          threads_status: "not_connected",
          webflow_status: "not_connected",
          webflow_mapping_valid_count: "0",
          content_output_count: "0",
          content_review_count: "0",
          publish_issue_count: "0",
          channel_issue_count: "3",
          last_generated_at: null
        }]
      };
    });
    const repository = createRepository({ query } as any);

    await repository.getBrandUiStatus("brand-1");

    expect(statusQuery).toContain("'regenerating'");
    expect(statusQuery).not.toContain("'regenerated'");
  });

  it("normalizes nullable profile text fields for the customer form contract", async () => {
    const query = vi.fn(async () => ({
      rowCount: 1,
      rows: [{
        profile_id: "profile-1",
        brand_id: "brand-1",
        brand_name: "Brand",
        industry: null,
        primary_customer: null,
        description: null,
        tone: null,
        default_cta: null,
        main_link: null,
        auto_approval_enabled: false
      }]
    }));
    const repository = createRepository({ query } as any);

    await expect(repository.getBrandProfile("brand-1")).resolves.toMatchObject({
      industry: "",
      primaryCustomer: "",
      description: "",
      tone: "",
      defaultCta: "",
      mainLink: ""
    });
  });

  it("does not block Instagram automation on optional source types and channels", async () => {
    const query = vi.fn(async () => ({
      rowCount: 1,
      rows: [{
        brand_id: "brand-1",
        brand_name: "Brand",
        industry: "여행",
        primary_customer: "가족 여행자",
        description: "여행 상담",
        tone: "전문가",
        auto_approval_enabled: true,
        owned_source_count: "0",
        reference_source_count: "1",
        topic_row_count: "0",
        instagram_status: "connected",
        threads_status: "not_connected",
        webflow_status: "not_connected",
        webflow_mapping_valid_count: "0",
        content_output_count: "0",
        content_review_count: "0",
        publish_issue_count: "0",
        channel_issue_count: "2",
        last_generated_at: null
      }]
    }));
    const repository = createRepository({ query } as any);

    const status = await repository.getBrandUiStatus("brand-1");

    expect(status.onboarding.remainingCount).toBe(0);
    expect(status.onboarding.steps.find((step) => step.id === "owned-url")?.status).toBe("pending");
    expect(status.onboarding.steps.find((step) => step.id === "threads")?.status).toBe("pending");
    expect(status.onboarding.steps.find((step) => step.id === "webflow")?.status).toBe("pending");
  });

  it("blocks Instagram auto approval when image generation fails", async () => {
    const outputStatuses: string[] = [];
    const queueInserts: unknown[][] = [];
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.trim() === "begin" || sql.trim() === "commit" || sql.trim() === "rollback") {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("from brands b") && sql.includes("join brand_profiles")) {
        return {
          rowCount: 1,
          rows: [{
            workspace_id: "workspace-1",
            brand_name: "Brand",
            auto_approval_enabled: true,
            default_cta: null
          }]
        };
      }
      if (sql.includes("from brand_channels") && sql.includes("status = 'connected'")) {
        return connectedInstagram();
      }
      if (sql.includes("from content_topics ct") && sql.includes("for update")) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("from topic_rows") && sql.includes("for update skip locked")) {
        return {
          rowCount: 1,
          rows: [{
            id: "topic-row-1",
            topic_title: "여행 준비",
            topic_angle: "체크리스트",
            target_customer: "가족 여행자"
          }]
        };
      }
      if (sql.includes("insert into content_topics")) {
        return { rowCount: 1, rows: [{ id: "content-topic-1" }] };
      }
      if (sql.includes("insert into master_drafts")) {
        return { rowCount: 1, rows: [{ id: "master-draft-1" }] };
      }
      if (sql.includes("insert into llm_runs")) {
        return { rowCount: 1, rows: [{ id: "llm-run-1" }] };
      }
      if (sql.includes("insert into channel_outputs")) {
        outputStatuses.push(String(values?.[5]));
        return { rowCount: 1, rows: [{ id: "output-instagram" }] };
      }
      if (sql.includes("update channel_outputs") && sql.includes("auto_approval_blocked")) {
        outputStatuses.push("auto_approval_blocked");
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes("select id from brand_channels")) {
        return { rowCount: 1, rows: [{ id: "channel-instagram" }] };
      }
      if (sql.includes("insert into publish_queue")) {
        queueInserts.push(values ?? []);
        return { rowCount: 1, rows: [{ id: "queue-instagram" }] };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository(fakePoolWithClient(query) as any, {
      imageGeneration: {
        enabled: true,
        apiKey: "test-key",
        model: "test-image-model",
        size: "1024x1024",
        quality: "medium",
        outputFormat: "png",
        storageDir: "test-storage",
        publicBaseUrl: "https://cdn.example.com"
      },
      generateInstagramCardImages: async () => {
        throw new Error("image_generation_failed");
      }
    } as any);

    await repository.generateContent("brand-1");

    expect(outputStatuses).toContain("auto_approval_blocked");
    expect(queueInserts).toHaveLength(0);
  });
});
