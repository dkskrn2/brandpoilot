import { describe, expect, it, vi } from "vitest";
import { encryptCredential } from "./credentialCrypto";
import { createRepository } from "./repository";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

function fakePoolWithClient(query: ReturnType<typeof vi.fn>) {
  return {
    query,
    connect: vi.fn(async () => ({
      query,
      release: vi.fn()
    }))
  };
}

function isConnectedChannelQuery(sql: string) {
  return sql.includes("from brand_channels") && sql.includes("status = 'connected'");
}

function connectedChannelRows(...channels: Array<"instagram" | "threads" | "webflow">) {
  return { rowCount: channels.length, rows: channels.map((channel) => ({ channel })) };
}

describe("repository", () => {
  it("builds brand UI status from persisted brand state", async () => {
    const query = vi.fn(async () => ({
      rowCount: 1,
      rows: [{
        brand_id: "brand-1",
        brand_name: "Learning Brand",
        industry: "education",
        primary_customer: "small business owners",
        description: "Content operations brand",
        tone: "professional",
        default_cta: "Request consultation",
        main_link: "https://example.com",
        auto_approval_enabled: true,
        owned_source_count: "1",
        reference_source_count: "1",
        topic_row_count: "3",
        instagram_status: "needs_attention",
        threads_status: "connected",
        webflow_status: "connected",
        webflow_mapping_valid_count: "1",
        content_output_count: "2",
        content_review_count: "4",
        publish_issue_count: "1",
        channel_issue_count: "1",
        last_generated_at: "2026-07-06T01:00:00.000Z"
      }]
    }));
    const repository = createRepository({ query } as any) as any;

    const status = await repository.getBrandUiStatus("brand-1");

    expect(status.brandName).toBe("Learning Brand");
    expect(status.navigation).toEqual({
      onboardingRemaining: 1,
      contentReview: 4,
      publishIssues: 1,
      channelIssues: 1
    });
    expect(status.onboarding).toMatchObject({
      completedCount: 8,
      totalCount: 9,
      remainingCount: 1
    });
    expect(status.onboarding.steps.find((step: any) => step.id === "instagram")).toMatchObject({
      status: "needs_attention"
    });
  });

  it("encrypts channel credentials before inserting them", async () => {
    let insertedValues: unknown[] | undefined;
    const clientQuery = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.includes("insert into channel_credentials")) {
        insertedValues = values;
      }
      if (sql.includes("select id, workspace_id from brand_channels")) {
        return { rowCount: 1, rows: [{ id: "channel-1", workspace_id: "workspace-1" }] };
      }
      return { rowCount: 1, rows: [] };
    });
    const poolQuery = vi.fn(async () => ({
      rowCount: 1,
      rows: [{
        channel: "instagram",
        status: "needs_attention",
        account_label: "@brand",
        last_healthy_at: null,
        last_published_at: null,
        last_error: null
      }]
    }));
    const pool = {
      connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
      query: poolQuery
    };
    const repository = createRepository(pool as any);

    await repository.saveChannelCredentials("brand-1", "instagram", {
      secretValue: "raw-token-value",
      accountLabel: "@brand"
    });

    expect(insertedValues?.[5]).not.toBe("raw-token-value");
    expect(String(insertedValues?.[5])).toMatch(/^v1:/);
  });

  it("upserts a customer channel connection request without credential secrets", async () => {
    let upsertValues: unknown[] | undefined;
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.includes("select workspace_id from brands")) {
        return { rowCount: 1, rows: [{ workspace_id: "workspace-1" }] };
      }
      if (sql.includes("insert into channel_connection_requests")) {
        upsertValues = values;
        return {
          rowCount: 1,
          rows: [{
            id: "request-1",
            brand_id: "brand-1",
            status: "submitted",
            instagram_handle: "@brand",
            instagram_profile_url: "https://instagram.com/brand",
            facebook_page_url: "https://facebook.com/brand",
            meta_business_name: "Brand Inc",
            threads_profile_url: "https://threads.net/@brand",
            webflow_site_url: "https://brand.webflow.io",
            contact_name: "Kim",
            contact_email: "kim@example.com",
            has_admin_access: true,
            request_note: "Please connect Instagram first.",
            submitted_at: "2026-07-07T00:00:00.000Z",
            updated_at: "2026-07-07T00:00:00.000Z"
          }]
        };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository({ query } as any);

    const request = await repository.updateChannelConnectionRequest("brand-1", {
      instagramHandle: "@brand",
      instagramProfileUrl: "https://instagram.com/brand",
      facebookPageUrl: "https://facebook.com/brand",
      metaBusinessName: "Brand Inc",
      threadsProfileUrl: "https://threads.net/@brand",
      webflowSiteUrl: "https://brand.webflow.io",
      contactName: "Kim",
      contactEmail: "kim@example.com",
      hasAdminAccess: true,
      requestNote: "Please connect Instagram first.",
      submit: true
    });

    expect(request).toMatchObject({
      id: "request-1",
      status: "submitted",
      instagramHandle: "@brand",
      hasAdminAccess: true
    });
    expect(upsertValues).toEqual(expect.arrayContaining([
      "workspace-1",
      "brand-1",
      "@brand",
      "https://instagram.com/brand",
      "kim@example.com",
      true,
      "submitted"
    ]));
    expect(upsertValues).not.toContain("Instagram Access Token");
  });

  it("returns a readable Webflow mapping-required error", async () => {
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.includes("from webflow_mappings")) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("update brand_channels")) {
        return {
          rowCount: 1,
          rows: [{
            channel: values?.[1],
            status: values?.[2],
            account_label: "Webflow",
            last_healthy_at: new Date("2026-07-08T00:00:00.000Z"),
            last_published_at: null,
            last_error: values?.[3]
          }]
        };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository({ query } as any);

    const result = await repository.checkChannel("brand-1", "webflow");

    expect(result.status).toBe("mapping_required");
    expect(result.lastError).toBe("Webflow 필드 매핑 검증이 필요합니다.");
  });

  it("creates a publish queue row when a content output is approved", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.trimStart().startsWith("with updated as")) {
        return {
          rowCount: 1,
          rows: [{
            id: "output-1",
            status: "approved",
            workspace_id: "workspace-1",
            brand_id: "brand-1",
            channel: "instagram",
            brand_channel_id: "brand-channel-1"
          }]
        };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository(fakePoolWithClient(query) as any);

    await repository.reviewContentOutput("output-1", "approve");

    expect(query).toHaveBeenCalledWith(expect.stringContaining("insert into publish_queue"), expect.any(Array));
  });

  it("skips topic rows that duplicate existing brand topic rows", async () => {
    const insertedRows: Array<{ status: string; topicKey: string }> = [];
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.includes("select workspace_id from brands")) {
        return { rowCount: 1, rows: [{ workspace_id: "workspace-1" }] };
      }
      if (sql.includes("select topic_key") && sql.includes("from topic_rows")) {
        return { rowCount: 1, rows: [{ topic_key: "existing topic::same angle" }] };
      }
      if (sql.includes("insert into topic_uploads")) {
        return {
          rowCount: 1,
          rows: [{
            id: "upload-1",
            file_name: values?.[2],
            status: "validated",
            total_rows: values?.[3],
            valid_rows: values?.[4],
            duplicate_rows: values?.[5],
            invalid_rows: values?.[6]
          }]
        };
      }
      if (sql.includes("insert into topic_rows")) {
        insertedRows.push({ status: String(values?.[4]), topicKey: String(values?.[13]) });
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository(fakePoolWithClient(query) as any);

    const result = await repository.createTopicUpload("brand-1", {
      fileName: "topics.csv",
      csvText: [
        "topic_title,topic_angle",
        "Existing   Topic,Same Angle",
        "New Topic,Fresh Angle"
      ].join("\n")
    });

    expect(result).toMatchObject({ totalRows: 2, validRows: 1, duplicateRows: 1, invalidRows: 0 });
    expect(insertedRows).toEqual([
      { status: "skipped", topicKey: "existing topic::same angle" },
      { status: "uploaded", topicKey: "new topic::fresh angle" }
    ]);
  });

  it("marks topic rows with mojibake replacement text as invalid", async () => {
    const insertedRows: Array<{ status: string; validationErrors: string[] }> = [];
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.includes("select workspace_id from brands")) {
        return { rowCount: 1, rows: [{ workspace_id: "workspace-1" }] };
      }
      if (sql.includes("select topic_key") && sql.includes("from topic_rows")) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("insert into topic_uploads")) {
        return {
          rowCount: 1,
          rows: [{
            id: "upload-1",
            file_name: values?.[2],
            status: "validated",
            total_rows: values?.[3],
            valid_rows: values?.[4],
            duplicate_rows: values?.[5],
            invalid_rows: values?.[6]
          }]
        };
      }
      if (sql.includes("insert into topic_rows")) {
        insertedRows.push({
          status: String(values?.[4]),
          validationErrors: JSON.parse(String(values?.[14]))
        });
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository(fakePoolWithClient(query) as any);

    const result = await repository.createTopicUpload("brand-1", {
      fileName: "topics.csv",
      csvText: [
        "topic_title,topic_angle,target_customer,notes",
        "??? ???,Normal angle,Normal customer,Normal notes",
        "Valid title,Angle with \uFFFD replacement,Customer,Normal notes",
        "Valid title,Valid angle,Customer,notes with ???",
        "Valid title,Angle with ?? pair,Customer,Normal notes"
      ].join("\n")
    });

    expect(result).toMatchObject({ totalRows: 4, validRows: 0, duplicateRows: 0, invalidRows: 4 });
    expect(insertedRows).toEqual([
      { status: "invalid", validationErrors: ["topic_title_malformed_text"] },
      { status: "invalid", validationErrors: ["topic_angle_malformed_text"] },
      { status: "invalid", validationErrors: ["notes_malformed_text"] },
      { status: "invalid", validationErrors: ["topic_angle_malformed_text"] }
    ]);
  });

  it("fails topic upload when required csv headers are missing", async () => {
    const repository = createRepository(fakePoolWithClient(vi.fn()) as any);

    await expect(repository.createTopicUpload("brand-1", {
      fileName: "topics.csv",
      csvText: "title,angle\nA,B"
    })).rejects.toThrow("topic_upload_invalid_csv");
  });

  it("lists topic rows and maps database fields", async () => {
    const query = vi.fn(async () => ({
      rowCount: 1,
      rows: [{
        id: "topic-row-1",
        topic_upload_id: "upload-1",
        row_number: 2,
        status: "skipped",
        topic_title: "Jeju food",
        topic_angle: "local guide",
        target_customer: "first-time travelers",
        region: "Jeju",
        season: null,
        reference_url: "https://example.com/jeju",
        priority: 10,
        notes: "avoid generic tips",
        validation_errors: ["duplicate_existing_topic"],
        created_at: new Date("2026-07-06T00:00:00.000Z"),
        used_at: null
      }]
    }));
    const repository = createRepository({ query } as any);

    const rows = await repository.listTopicRows("brand-1", "skipped");

    expect(query).toHaveBeenCalledWith(expect.stringContaining("from topic_rows"), ["brand-1", "skipped"]);
    expect(rows).toEqual([{
      id: "topic-row-1",
      uploadId: "upload-1",
      rowNumber: 2,
      status: "skipped",
      topicTitle: "Jeju food",
      topicAngle: "local guide",
      targetCustomer: "first-time travelers",
      region: "Jeju",
      season: null,
      referenceUrl: "https://example.com/jeju",
      priority: 10,
      notes: "avoid generic tips",
      validationErrors: ["duplicate_existing_topic"],
      createdAt: "2026-07-06T00:00:00.000Z",
      usedAt: null
    }]);
  });

  it("crawls enabled sources into snapshots", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url: string | URL | Request) => {
      const href = String(url);
      if (href === "https://example.com/blog") {
        return new Response(`
          <html><body><main><a href="/blog/owned-page">Owned page</a></main></body></html>
        `, { status: 200, headers: { "content-type": "text/html" } });
      }
      if (href === "https://example.com/blog/owned-page") {
        return new Response(`
          <html>
            <head><meta property="og:type" content="article"><title>Owned page</title></head>
            <body><article><p>${"Useful brand copy. ".repeat(20)}</p></article></body>
          </html>
        `, { status: 200, headers: { "content-type": "text/html" } });
      }
      throw new Error(`unexpected fetch: ${href}`);
    });
    const contentTopicInserts: unknown[][] = [];
    let snapshotInsertValues: unknown[] | undefined;
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.includes("from source_urls") && sql.includes("enabled = true")) {
        return {
          rowCount: 1,
          rows: [{ id: "source-1", workspace_id: "workspace-1", brand_id: "brand-1", url: "https://example.com/blog" }]
        };
      }
      if (sql.includes("insert into source_content_items")) {
        return { rowCount: 1, rows: [{ id: "content-item-1", content_url: "https://example.com/blog/owned-page", latest_content_hash: null }] };
      }
      if (sql.includes("from source_snapshots") && sql.includes("content_hash")) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("insert into source_snapshots")) {
        snapshotInsertValues = values;
        return { rowCount: 1, rows: [{ id: "snapshot-1" }] };
      }
      if (sql.includes("insert into content_topics")) {
        contentTopicInserts.push(values ?? []);
        return { rowCount: 1, rows: [{ id: "content-topic-1" }] };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository({ query } as any);

    const result = await repository.crawlSources("brand-1");

    expect(result).toMatchObject({ processed: 1, created: 1, updated: 1, failed: 0 });
    expect(query).toHaveBeenCalledWith(expect.stringContaining("insert into source_snapshots"), expect.any(Array));
    expect(snapshotInsertValues?.[6]).toBeNull();
    expect(snapshotInsertValues?.[8]).toContain("Useful brand copy.");
    expect(snapshotInsertValues?.[9]).toContain("Useful brand copy.");
    expect(contentTopicInserts).toHaveLength(1);
    expect(JSON.parse(String(contentTopicInserts[0][3]))).toMatchObject({
      source: "source_url",
      sourceContentItemId: "content-item-1",
      sourceSnapshotId: "snapshot-1",
      contentUrl: "https://example.com/blog/owned-page"
    });
    expect(fetchSpy).toHaveBeenCalledWith("https://example.com/blog", expect.any(Object));
    expect(fetchSpy).toHaveBeenCalledWith("https://example.com/blog/owned-page", expect.any(Object));
    fetchSpy.mockRestore();
  });

  it("backfills one selected content topic per crawled source queue row after crawling completes", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url: string | URL | Request) => {
      const href = String(url);
      if (href === "https://example.com/blog") {
        return new Response(`
          <html><body><main><a href="/blog/owned-page">Owned page</a></main></body></html>
        `, { status: 200, headers: { "content-type": "text/html" } });
      }
      if (href === "https://example.com/blog/owned-page") {
        return new Response(`
          <html>
            <head><meta property="og:type" content="article"><title>Owned page</title></head>
            <body><article><p>${"Useful brand copy. ".repeat(20)}</p></article></body>
          </html>
        `, { status: 200, headers: { "content-type": "text/html" } });
      }
      throw new Error(`unexpected fetch: ${href}`);
    });
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.includes("from source_urls") && sql.includes("enabled = true")) {
        return {
          rowCount: 1,
          rows: [{ id: "source-1", workspace_id: "workspace-1", brand_id: "brand-1", url: "https://example.com/blog" }]
        };
      }
      if (sql.includes("insert into source_content_items")) {
        return { rowCount: 1, rows: [{ id: "content-item-1", content_url: "https://example.com/blog/owned-page", latest_content_hash: null }] };
      }
      if (sql.includes("from source_snapshots") && sql.includes("content_hash")) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("insert into source_snapshots")) {
        return { rowCount: 1, rows: [{ id: "snapshot-1" }] };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository({ query } as any);

    await repository.crawlSources("brand-1");

    expect(query).toHaveBeenCalledWith(expect.stringContaining("latest_source_snapshots"), ["brand-1"]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("jsonb_build_object"), ["brand-1"]);
    fetchSpy.mockRestore();
  });

  it("stores all discovered article URLs while skipping seed and category pages", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url: string | URL | Request) => {
      const href = String(url);
      if (href === "https://example.com/blog") {
        return new Response(`
          <html>
            <body>
              <main>
                <a href="/category/featured">Featured category</a>
                <a href="/blog/jeju-route?utm_source=newsletter#comments">Jeju route guide</a>
                <a href="/blog/jeju-food">Jeju food guide</a>
              </main>
            </body>
          </html>
        `, { status: 200, headers: { "content-type": "text/html" } });
      }
      if (href === "https://example.com/category/featured") {
        return new Response(`
          <html>
            <head><title>Featured category</title></head>
            <body><main><a href="/blog/jeju-route">Jeju route guide</a></main></body>
          </html>
        `, { status: 200, headers: { "content-type": "text/html" } });
      }
      if (href === "https://example.com/blog/jeju-route") {
        return new Response(`
          <html>
            <head><meta property="og:type" content="article"><title>Jeju Route Guide</title></head>
            <body><article><p>${"Useful individual article body for Jeju family routes. ".repeat(10)}</p></article></body>
          </html>
        `, { status: 200, headers: { "content-type": "text/html" } });
      }
      if (href === "https://example.com/blog/jeju-food") {
        return new Response(`
          <html>
            <head><meta property="og:type" content="article"><title>Jeju Food Guide</title></head>
            <body><article><p>${"Useful individual article body for Jeju food routes. ".repeat(10)}</p></article></body>
          </html>
        `, { status: 200, headers: { "content-type": "text/html" } });
      }
      throw new Error(`unexpected fetch: ${href}`);
    });
    const contentItemValues: unknown[][] = [];
    const snapshotValues: unknown[][] = [];
    let contentItemIndex = 0;
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.includes("from source_urls") && sql.includes("enabled = true")) {
        return {
          rowCount: 1,
          rows: [{ id: "source-1", workspace_id: "workspace-1", brand_id: "brand-1", url: "https://example.com/blog" }]
        };
      }
      if (sql.includes("insert into source_content_items")) {
        contentItemIndex += 1;
        contentItemValues.push(values ?? []);
        return {
          rowCount: 1,
          rows: [{
            id: `content-item-${contentItemIndex}`,
            content_url: values?.[4],
            canonical_url: null
          }]
        };
      }
      if (sql.includes("from source_snapshots") && sql.includes("content_hash")) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("insert into source_snapshots")) {
        snapshotValues.push(values ?? []);
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository({ query } as any);

    const result = await repository.crawlSources("brand-1");

    expect(result).toMatchObject({ processed: 1, created: 2, updated: 2, failed: 0 });
    expect(fetchSpy).toHaveBeenCalledWith("https://example.com/blog", expect.any(Object));
    expect(fetchSpy).toHaveBeenCalledWith("https://example.com/category/featured", expect.any(Object));
    expect(fetchSpy).toHaveBeenCalledWith("https://example.com/blog/jeju-route", expect.any(Object));
    expect(fetchSpy).toHaveBeenCalledWith("https://example.com/blog/jeju-food", expect.any(Object));
    expect(contentItemValues.map((values) => values[4])).toEqual([
      "https://example.com/blog/jeju-route",
      "https://example.com/blog/jeju-food"
    ]);
    expect(snapshotValues).toHaveLength(2);
    fetchSpy.mockRestore();
  });

  it("discovers content URLs from seeds and crawls each content URL into snapshots", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url: string | URL | Request) => {
      const href = String(url);
      if (href === "https://example.com/blog") {
        return new Response(`
          <html>
            <body>
              <main>
                <a href="/blog/jeju-route?utm_source=newsletter#comments">Jeju route guide</a>
              </main>
            </body>
          </html>
        `, { status: 200, headers: { "content-type": "text/html" } });
      }
      if (href === "https://example.com/blog/jeju-route") {
        return new Response(`
          <html>
            <head><meta property="og:type" content="article"><title>Jeju Route Guide</title></head>
            <body><article><p>${"Useful individual article body for Jeju family routes. ".repeat(10)}</p></article></body>
          </html>
        `, { status: 200, headers: { "content-type": "text/html" } });
      }
      throw new Error(`unexpected fetch: ${href}`);
    });
    const contentItemValues: unknown[][] = [];
    const snapshotValues: unknown[][] = [];
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.includes("from source_urls") && sql.includes("enabled = true")) {
        return {
          rowCount: 1,
          rows: [{ id: "source-1", workspace_id: "workspace-1", brand_id: "brand-1", url: "https://example.com/blog" }]
        };
      }
      if (sql.includes("insert into source_content_items")) {
        contentItemValues.push(values ?? []);
        return {
          rowCount: 1,
          rows: [{
            id: "content-item-1",
            content_url: values?.[4],
            canonical_url: null
          }]
        };
      }
      if (sql.includes("from source_snapshots") && sql.includes("content_hash")) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("insert into source_snapshots")) {
        snapshotValues.push(values ?? []);
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository({ query } as any);

    const result = await repository.crawlSources("brand-1");

    expect(result).toMatchObject({ processed: 1, created: 1, updated: 1, failed: 0 });
    expect(fetchSpy).toHaveBeenCalledWith("https://example.com/blog", expect.any(Object));
    expect(fetchSpy).toHaveBeenCalledWith("https://example.com/blog/jeju-route", expect.any(Object));
    expect(contentItemValues).toEqual(expect.arrayContaining([
      expect.arrayContaining(["https://example.com/blog/jeju-route", "anchor", "Jeju route guide"])
    ]));
    expect(snapshotValues.some((values) => values.includes("content-item-1"))).toBe(true);
    fetchSpy.mockRestore();
  });

  it("does not insert a duplicate succeeded snapshot for the same source content hash", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url: string | URL | Request) => {
      const href = String(url);
      if (href === "https://example.com/blog") {
        return new Response(`
          <html><body><main><a href="/blog/owned-page">Owned page</a></main></body></html>
        `, { status: 200, headers: { "content-type": "text/html" } });
      }
      if (href === "https://example.com/blog/owned-page") {
        return new Response(`
          <html>
            <head><meta property="og:type" content="article"><title>Owned page</title></head>
            <body><article><p>${"Useful brand copy. ".repeat(20)}</p></article></body>
          </html>
        `, { status: 200, headers: { "content-type": "text/html" } });
      }
      throw new Error(`unexpected fetch: ${href}`);
    });
    const snapshotInserts: unknown[][] = [];
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.includes("from source_urls") && sql.includes("enabled = true")) {
        return {
          rowCount: 1,
          rows: [{ id: "source-1", workspace_id: "workspace-1", brand_id: "brand-1", url: "https://example.com/blog" }]
        };
      }
      if (sql.includes("insert into source_content_items")) {
        return { rowCount: 1, rows: [{ id: "content-item-1", content_url: "https://example.com/blog/owned-page", latest_content_hash: null }] };
      }
      if (sql.includes("from source_snapshots") && sql.includes("content_hash")) {
        return { rowCount: 1, rows: [{ id: "snapshot-existing" }] };
      }
      if (sql.includes("insert into source_snapshots")) {
        snapshotInserts.push(values ?? []);
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository({ query } as any);

    const result = await repository.crawlSources("brand-1");

    expect(result).toMatchObject({ processed: 1, created: 0, updated: 1, failed: 0 });
    expect(snapshotInserts).toHaveLength(0);
    fetchSpy.mockRestore();
  });

  it("lists only crawled content snapshots with URL and source type for the source queue", async () => {
    const query = vi.fn(async () => ({
      rowCount: 1,
      rows: [
        {
          id: "snapshot-1",
          source_url_id: "source-owned",
          source_content_item_id: "content-item-1",
          source_type: "owned",
          url: "https://brand.example.com/service",
          title: "Service page",
          status: "succeeded",
          fetched_at: new Date("2026-07-06T01:00:00.000Z"),
          summary: "Owned page summary",
          error_message: null
        }
      ]
    }));
    const repository = createRepository({ query } as any);

    const snapshots = await repository.listSourceSnapshots("brand-1");

    expect(query).toHaveBeenCalledWith(expect.stringContaining("from source_snapshots"), ["brand-1"]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("sci.deleted_at is null"), ["brand-1"]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("ss.source_content_item_id is not null"), ["brand-1"]);
    expect(snapshots).toEqual([
      {
        id: "snapshot-1",
        sourceUrlId: "source-owned",
        contentItemId: "content-item-1",
        sourceType: "owned",
        url: "https://brand.example.com/service",
        title: "Service page",
        status: "succeeded",
        fetchedAt: "2026-07-06T01:00:00.000Z",
        summary: "Owned page summary",
        errorMessage: null
      }
    ]);
  });

  it("updates and soft deletes source URLs", async () => {
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.includes("select brand_id from source_urls")) {
        return { rowCount: 1, rows: [{ brand_id: "brand-1" }] };
      }
      if (sql.includes("count(*)") && sql.includes("source_type = 'reference'")) {
        return { rowCount: 1, rows: [{ count: "0" }] };
      }
      if (sql.includes("update source_urls") && sql.includes("deleted_at = null")) {
        return {
          rowCount: 1,
          rows: [{
            id: "source-1",
            brand_id: "brand-1",
            source_type: values?.[1],
            url: values?.[2],
            title: null,
            status: "active",
            enabled: true,
            last_crawled_at: null,
            last_error: null
          }]
        };
      }
      if (sql.includes("update source_urls") && sql.includes("deleted_at = now()")) {
        return { rowCount: 1, rows: [{ id: "source-1" }] };
      }
      return { rowCount: 0, rows: [] };
    });
    const repository = createRepository({ query } as any);

    await expect(repository.updateSource("source-1", { sourceType: "reference", url: "https://example.com/report" }))
      .resolves.toMatchObject({ id: "source-1", sourceType: "reference", url: "https://example.com/report" });
    await expect(repository.deleteSource("source-1")).resolves.toEqual({ id: "source-1" });
  });

  it("rejects source URLs that are not http or https URLs", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("select workspace_id from brands")) {
        return { rowCount: 1, rows: [{ workspace_id: "workspace-1" }] };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository({ query } as any);

    await expect(repository.createSource("brand-1", { sourceType: "owned", url: "dans" }))
      .rejects.toThrow("source_url_invalid");
    await expect(repository.updateSource("source-1", { url: "ftp://example.com/report" }))
      .rejects.toThrow("source_url_invalid");
    expect(query).not.toHaveBeenCalledWith(expect.stringContaining("insert into source_urls"), expect.any(Array));
    expect(query).not.toHaveBeenCalledWith(expect.stringContaining("update source_urls"), expect.any(Array));
  });

  it("rejects creating more than ten active reference source URLs", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("select workspace_id from brands")) {
        return { rowCount: 1, rows: [{ workspace_id: "workspace-1" }] };
      }
      if (sql.includes("count(*)") && sql.includes("source_type = 'reference'")) {
        return { rowCount: 1, rows: [{ count: "10" }] };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository({ query } as any);

    await expect(repository.createSource("brand-1", { sourceType: "reference", url: "https://example.com/reference-11" }))
      .rejects.toThrow("source_reference_limit_exceeded");
    expect(query).not.toHaveBeenCalledWith(expect.stringContaining("insert into source_urls"), expect.any(Array));
  });

  it("rejects changing an owned source to reference when ten other reference URLs already exist", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("select brand_id from source_urls")) {
        return { rowCount: 1, rows: [{ brand_id: "brand-1" }] };
      }
      if (sql.includes("count(*)") && sql.includes("id <> $2")) {
        return { rowCount: 1, rows: [{ count: "10" }] };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository({ query } as any);

    await expect(repository.updateSource("source-owned", { sourceType: "reference", url: "https://example.com/owned-now-reference" }))
      .rejects.toThrow("source_reference_limit_exceeded");
    expect(query).not.toHaveBeenCalledWith(expect.stringContaining("update source_urls"), expect.any(Array));
  });

  it("generates one topic into three channel outputs", async () => {
    const insertedChannels: string[] = [];
    let masterDraftValues: unknown[] | undefined;
    let contentTopicValues: unknown[] | undefined;
    const llmRunValues: unknown[][] = [];
    const sourceSnapshotQueries: string[] = [];
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.trim() === "begin" || sql.trim() === "commit" || sql.trim() === "rollback") {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("from brands b") && sql.includes("join brand_profiles")) {
        return {
          rowCount: 1,
          rows: [{
            workspace_id: "workspace-1",
            brand_name: "Learning Brand",
            default_cta: "Request consultation",
            auto_approval_enabled: true
          }]
        };
      }
      if (isConnectedChannelQuery(sql)) return connectedChannelRows("instagram", "threads", "webflow");
      if (sql.includes("from topic_rows") && sql.includes("for update skip locked")) {
        return {
          rowCount: 1,
          rows: [{
            id: "topic-row-1",
            topic_title: "Jeju food route",
            topic_angle: "local-first itinerary",
            target_customer: "first-time travelers",
            region: "Jeju",
            season: "spring",
            reference_url: "https://example.com/topic-reference",
            notes: "Keep route compact."
          }]
        };
      }
      if (sql.includes("from source_snapshots")) {
        sourceSnapshotQueries.push(sql);
        return { rowCount: 1, rows: [{ id: "snapshot-1", source_type: "owned", content_url: "https://brand.example.com/faq", content: "Owned FAQ says visitors need short routes." }] };
      }
      if (sql.includes("insert into content_topics")) {
        contentTopicValues = values;
        return { rowCount: 1, rows: [{ id: "content-topic-1" }] };
      }
      if (sql.includes("insert into master_drafts")) {
        masterDraftValues = values;
        return { rowCount: 1, rows: [{ id: "master-draft-1" }] };
      }
      if (sql.includes("insert into llm_runs")) {
        llmRunValues.push(values ?? []);
        return { rowCount: 1, rows: [{ id: "llm-run-1" }] };
      }
      if (sql.includes("insert into channel_outputs")) {
        insertedChannels.push(String(values?.[4]));
        return { rowCount: 1, rows: [{ id: `output-${values?.[4]}` }] };
      }
      if (sql.includes("select id from brand_channels")) {
        return { rowCount: 1, rows: [{ id: `channel-${values?.[1]}` }] };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository(fakePoolWithClient(query) as any);

    const result = await repository.generateContent("brand-1");

    expect(result).toMatchObject({ processed: 1, created: 3, failed: 0 });
    expect(insertedChannels).toEqual(["instagram", "threads", "webflow"]);
    expect(masterDraftValues).toContain("draft.master.v1");
    expect(JSON.parse(String(contentTopicValues?.[5]))).toEqual({ source: "topic_table", topicRowId: "topic-row-1" });
    expect(sourceSnapshotQueries).toHaveLength(0);
    expect(llmRunValues.some((values) => values.includes("master_draft") && values.includes("local") && values.includes("rule-based") && values.includes("draft.master.v1") && values.includes("succeeded"))).toBe(true);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("insert into publish_queue"), expect.any(Array));
  });

  it("schedules and publishes auto-approved generated outputs immediately", async () => {
    const queueUpdates: string[] = [];
    const publishAttempts: unknown[][] = [];
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.trim() === "begin" || sql.trim() === "commit" || sql.trim() === "rollback") {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("from brands b") && sql.includes("join brand_profiles")) {
        return {
          rowCount: 1,
          rows: [{
            workspace_id: "workspace-1",
            brand_name: "Learning Brand",
            default_cta: "Request consultation",
            auto_approval_enabled: true
          }]
        };
      }
      if (isConnectedChannelQuery(sql)) return connectedChannelRows("instagram");
      if (sql.includes("from content_topics ct") && sql.includes("for update")) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("from topic_rows") && sql.includes("for update skip locked")) {
        return {
          rowCount: 1,
          rows: [{
            id: "topic-row-1",
            topic_title: "Jeju route",
            topic_angle: "compact trip",
            target_customer: "family travelers",
            region: "Jeju",
            season: "spring",
            reference_url: null,
            notes: null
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
        return { rowCount: 1, rows: [{ id: "output-instagram" }] };
      }
      if (sql.includes("select id from brand_channels")) {
        return { rowCount: 1, rows: [{ id: "channel-instagram" }] };
      }
      if (sql.includes("insert into publish_queue")) {
        expect(sql).toContain("returning id");
        return { rowCount: 1, rows: [{ id: "queue-instagram" }] };
      }
      if (sql.includes("update publish_queue") && sql.includes("set status = 'scheduled'")) {
        queueUpdates.push("scheduled");
        expect(values?.[0]).toBe("queue-instagram");
        return { rowCount: 1, rows: [{ id: "queue-instagram" }] };
      }
      if (sql.includes("from publish_queue pq") && sql.includes("join channel_outputs")) {
        return {
          rowCount: 1,
          rows: [{
            id: "queue-instagram",
            workspace_id: "workspace-1",
            brand_id: "brand-1",
            channel: "instagram",
            channel_output_id: "output-instagram",
            output_json: { caption: "caption" },
            rendered_manifest_url: null,
            external_account_id: null,
            encrypted_payload: null,
            attempt_count: "0"
          }]
        };
      }
      if (sql.includes("insert into publish_attempts")) {
        publishAttempts.push(values ?? []);
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes("update publish_queue") && sql.includes("set status = 'published'")) {
        queueUpdates.push("published");
        return { rowCount: 1, rows: [{ id: "queue-instagram", status: "published" }] };
      }
      if (sql.includes("update brand_channels")) {
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository(fakePoolWithClient(query) as any, { instagramPublish: { enabled: false } });

    await expect(repository.generateContent("brand-1")).resolves.toMatchObject({ processed: 1, created: 1, failed: 0 });
    expect(queueUpdates).toEqual(["scheduled", "published"]);
    expect(publishAttempts).toHaveLength(1);
  });

  it("generates content from crawled source snapshots when no topic rows are uploaded", async () => {
    const insertedChannels: string[] = [];
    let contentTopicValues: unknown[] | undefined;
    let draftInput: unknown;
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.trim() === "begin" || sql.trim() === "commit" || sql.trim() === "rollback") {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("from brands b") && sql.includes("join brand_profiles")) {
        return {
          rowCount: 1,
          rows: [{
            workspace_id: "workspace-1",
            brand_name: "Jeju Pilot",
            industry: "travel consulting",
            primary_customer: "family travelers",
            description: "Jeju route consulting",
            tone: "expert",
            default_cta: "Request consultation",
            auto_approval_enabled: true
          }]
        };
      }
      if (isConnectedChannelQuery(sql)) return connectedChannelRows("instagram");
      if (sql.includes("from topic_rows") && sql.includes("for update skip locked")) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("from source_snapshots")) {
        return {
          rowCount: 2,
          rows: [
            {
              id: "snapshot-1",
              source_content_item_id: "content-item-1",
              content_hash: "hash-1",
              source_type: "owned",
              content_url: "https://brand.example.com/service",
              content: "Owned service page says family travelers need compact Jeju routes."
            },
            {
              id: "snapshot-2",
              source_content_item_id: "content-item-2",
              content_hash: "hash-2",
              source_type: "reference",
              content_url: "https://news.example.com/trend",
              content: "Reference article says short travel routes reduce friction."
            }
          ]
        };
      }
      if (sql.includes("insert into content_topics")) {
        contentTopicValues = values;
        return { rowCount: 1, rows: [{ id: "content-topic-1" }] };
      }
      if (sql.includes("insert into master_drafts")) return { rowCount: 1, rows: [{ id: "master-draft-1" }] };
      if (sql.includes("insert into llm_runs")) return { rowCount: 1, rows: [{ id: "llm-run-1" }] };
      if (sql.includes("insert into channel_outputs")) {
        insertedChannels.push(String(values?.[4]));
        return { rowCount: 1, rows: [{ id: `output-${values?.[4]}` }] };
      }
      if (sql.includes("select id from brand_channels")) {
        return { rowCount: 1, rows: [{ id: `channel-${values?.[1]}` }] };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository(fakePoolWithClient(query) as any, {
      openAi: { enabled: true, apiKey: "sk-test", model: "gpt-test" },
      generateMasterDraft: async ({ input }: { input: unknown }) => {
        draftInput = input;
        return {
          draft: {
            title: "제주 가족 동선 설계",
            contentTheme: "제주 가족 여행 동선",
            coreMessage: "가족 여행은 이동 동선을 짧게 잡아야 한다.",
            targetAudience: "가족 여행자",
            customerProblem: "아이와 함께 이동할 때 긴 동선이 부담스럽다.",
            keyPoints: ["숙소 권역을 기준으로 일정을 묶는다."],
            supportingEvidence: ["Owned service page says family travelers need compact Jeju routes."]
          },
          usage: { inputTokens: 1, outputTokens: 1 },
          requestMetadata: {},
          responseMetadata: {}
        };
      }
    } as any);

    const result = await repository.generateContent("brand-1");

    expect(result).toMatchObject({ processed: 1, created: 1, failed: 0 });
    expect(insertedChannels).toEqual(["instagram"]);
    expect(contentTopicValues?.[2]).toBeNull();
    expect(contentTopicValues?.[3]).toBe("크롤링 소스 기반 콘텐츠");
    expect(JSON.parse(String(contentTopicValues?.[5]))).toEqual({
      source: "source_url",
      sourceContentItemId: "content-item-1",
      sourceSnapshotId: "snapshot-1",
      contentUrl: "https://brand.example.com/service",
      contentHash: "hash-1"
    });
    expect(draftInput).toMatchObject({
      sourceMaterials: [{
        sourceType: "owned",
        contentUrl: "https://brand.example.com/service",
        content: "Owned service page says family travelers need compact Jeju routes."
      }]
    });
    expect((draftInput as any).sourceMaterials).toHaveLength(1);
    expect(query).not.toHaveBeenCalledWith(expect.stringContaining("update topic_rows"), expect.any(Array));
  });

  it("generates the oldest selected source content topic before looking for new snapshots", async () => {
    const statusUpdates: unknown[][] = [];
    let draftInput: unknown;
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.trim() === "begin" || sql.trim() === "commit" || sql.trim() === "rollback") {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("from brands b") && sql.includes("join brand_profiles")) {
        return {
          rowCount: 1,
          rows: [{
            workspace_id: "workspace-1",
            brand_name: "Jeju Pilot",
            industry: "travel consulting",
            primary_customer: "family travelers",
            description: "Jeju route consulting",
            tone: "expert",
            default_cta: "Request consultation",
            auto_approval_enabled: true
          }]
        };
      }
      if (isConnectedChannelQuery(sql)) return connectedChannelRows("instagram");
      if (sql.includes("from content_topics ct") && sql.includes("for update") && sql.includes("skip locked")) {
        return {
          rowCount: 1,
          rows: [{
            id: "content-topic-1",
            topic_row_id: null,
            title: "크롤링 기사 제목",
            angle: "source_url",
            source_context: {
              source: "source_url",
              sourceContentItemId: "content-item-1",
              sourceSnapshotId: "snapshot-1",
              contentUrl: "https://brand.example.com/service",
              contentHash: "hash-1"
            },
            topic_title: null,
            topic_angle: null,
            target_customer: null,
            region: null,
            season: null,
            reference_url: null,
            notes: null
          }]
        };
      }
      if (sql.includes("from source_snapshots ss") && sql.includes("ss.id = $1")) {
        return {
          rowCount: 1,
          rows: [{
            id: "snapshot-1",
            source_content_item_id: "content-item-1",
            content_hash: "hash-1",
            source_type: "owned",
            content_url: "https://brand.example.com/service",
            content: "Owned service page says family travelers need compact Jeju routes."
          }]
        };
      }
      if (sql.includes("update content_topics") && sql.includes("set status = 'generating'")) {
        statusUpdates.push(values ?? []);
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes("update content_topics") && sql.includes("set status = 'generated'")) {
        statusUpdates.push(values ?? []);
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes("insert into master_drafts")) return { rowCount: 1, rows: [{ id: "master-draft-1" }] };
      if (sql.includes("insert into llm_runs")) return { rowCount: 1, rows: [{ id: "llm-run-1" }] };
      if (sql.includes("insert into channel_outputs")) return { rowCount: 1, rows: [{ id: "output-instagram" }] };
      if (sql.includes("select id from brand_channels")) return { rowCount: 1, rows: [{ id: "channel-instagram" }] };
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository(fakePoolWithClient(query) as any, {
      openAi: { enabled: true, apiKey: "sk-test", model: "gpt-test" },
      generateMasterDraft: async ({ input }: { input: unknown }) => {
        draftInput = input;
        return {
          draft: {
            title: "제주 가족 동선 설계",
            contentTheme: "제주 가족 여행 동선",
            coreMessage: "가족 여행은 이동 동선을 짧게 잡아야 한다.",
            targetAudience: "가족 여행자",
            customerProblem: "아이와 함께 이동할 때 긴 동선이 부담스럽다.",
            keyPoints: ["숙소 권역을 기준으로 일정을 묶는다."],
            supportingEvidence: ["Owned service page says family travelers need compact Jeju routes."]
          },
          usage: { inputTokens: 1, outputTokens: 1 },
          requestMetadata: {},
          responseMetadata: {}
        };
      }
    } as any);

    const result = await repository.generateContent("brand-1");

    expect(result).toMatchObject({ processed: 1, created: 1, failed: 0 });
    expect(query).toHaveBeenCalledWith(expect.stringContaining("from content_topics ct"), ["brand-1"]);
    expect(statusUpdates).toEqual([["content-topic-1"], ["content-topic-1"]]);
    expect(draftInput).toMatchObject({
      sourceMaterials: [{
        sourceType: "owned",
        contentUrl: "https://brand.example.com/service",
        content: "Owned service page says family travelers need compact Jeju routes."
      }]
    });
    expect(query).not.toHaveBeenCalledWith(expect.stringContaining("insert into content_topics"), expect.any(Array));
  });


  it("stores OpenAI master draft metadata when LLM generation is enabled", async () => {
    let masterDraftValues: unknown[] | undefined;
    const llmRunValues: unknown[][] = [];
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.trim() === "begin" || sql.trim() === "commit" || sql.trim() === "rollback") return { rowCount: 0, rows: [] };
      if (sql.includes("from brands b") && sql.includes("join brand_profiles")) {
        return { rowCount: 1, rows: [{ workspace_id: "workspace-1", brand_name: "Jeju Pilot", default_cta: "Book now", auto_approval_enabled: false }] };
      }
      if (isConnectedChannelQuery(sql)) return connectedChannelRows("instagram", "threads", "webflow");
      if (sql.includes("from topic_rows") && sql.includes("for update skip locked")) {
        return { rowCount: 1, rows: [{ id: "topic-row-1", topic_title: "Jeju food route", topic_angle: "local-first itinerary", target_customer: "first-time travelers" }] };
      }
      if (sql.includes("from source_snapshots")) return { rowCount: 1, rows: [{ id: "snapshot-1", summary: "Owned FAQ says visitors need short routes." }] };
      if (sql.includes("insert into content_topics")) return { rowCount: 1, rows: [{ id: "content-topic-1" }] };
      if (sql.includes("insert into master_drafts")) {
        masterDraftValues = values;
        return { rowCount: 1, rows: [{ id: "master-draft-1" }] };
      }
      if (sql.includes("insert into llm_runs")) {
        llmRunValues.push(values ?? []);
        return { rowCount: 1, rows: [{ id: "llm-run-1" }] };
      }
      if (sql.includes("insert into channel_outputs")) return { rowCount: 1, rows: [{ id: `output-${values?.[4]}` }] };
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository(fakePoolWithClient(query) as any, {
      openAi: { apiKey: "sk-test", model: "gpt-5.5", enabled: true },
      generateMasterDraft: async () => ({
        draft: {
          coreMessage: "제주 식도락 동선은 짧고 명확해야 한다.",
          title: "제주 식도락 동선 설계",
          contentTheme: "제주 식도락 여행 동선",
          targetAudience: "first-time travelers",
          customerProblem: "초행 여행자는 이동 시간을 예측하기 어렵다.",
          keyPoints: ["숙소 주변 권역을 중심으로 일정을 압축한다."],
          supportingEvidence: ["Owned FAQ says visitors need short routes."]
        },
        responseId: "resp_123",
        usage: { inputTokens: 120, outputTokens: 80 },
        requestMetadata: { api: "openai.responses" },
        responseMetadata: { responseId: "resp_123" }
      })
    } as any);

    const result = await repository.generateContent("brand-1");

    expect(result).toMatchObject({ processed: 1, created: 3, failed: 0 });
    expect(masterDraftValues).toContain("draft.master.v1");
    expect(JSON.parse(String(masterDraftValues?.[4]))).toMatchObject({ coreMessage: "제주 식도락 동선은 짧고 명확해야 한다." });
    expect(llmRunValues.some((values) => values.includes("master_draft") && values.includes("openai") && values.includes("gpt-5.5") && values.includes("draft.master.v1") && values.includes("succeeded") && values.includes(120) && values.includes(80))).toBe(true);
  });

  it("generates channel outputs only for connected channels", async () => {
    const insertedChannels: string[] = [];
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.trim() === "begin" || sql.trim() === "commit" || sql.trim() === "rollback") return { rowCount: 0, rows: [] };
      if (sql.includes("from brands b") && sql.includes("join brand_profiles")) {
        return { rowCount: 1, rows: [{ workspace_id: "workspace-1", brand_name: "Jeju Pilot", default_cta: "Book now", auto_approval_enabled: false }] };
      }
      if (isConnectedChannelQuery(sql)) return connectedChannelRows("instagram");
      if (sql.includes("from topic_rows") && sql.includes("for update skip locked")) {
        return { rowCount: 1, rows: [{ id: "topic-row-1", topic_title: "Jeju food route", topic_angle: "local-first itinerary", target_customer: "first-time travelers" }] };
      }
      if (sql.includes("from source_snapshots")) return { rowCount: 1, rows: [{ id: "snapshot-1", source_type: "owned", content_url: "https://brand.example.com/faq", content: "Owned FAQ says visitors need short routes." }] };
      if (sql.includes("insert into content_topics")) return { rowCount: 1, rows: [{ id: "content-topic-1" }] };
      if (sql.includes("insert into master_drafts")) return { rowCount: 1, rows: [{ id: "master-draft-1" }] };
      if (sql.includes("insert into llm_runs")) return { rowCount: 1, rows: [{ id: "llm-run-1" }] };
      if (sql.includes("insert into channel_outputs")) {
        insertedChannels.push(String(values?.[4]));
        return { rowCount: 1, rows: [{ id: `output-${values?.[4]}` }] };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository(fakePoolWithClient(query) as any);

    const result = await repository.generateContent("brand-1");

    expect(result).toMatchObject({ processed: 1, created: 1, failed: 0 });
    expect(insertedChannels).toEqual(["instagram"]);
  });

  it("generates full Instagram card-news images and links the manifest artifact", async () => {
    let storageArtifactValues: unknown[] | undefined;
    let renderedOutputValues: unknown[] | undefined;
    const llmRunValues: unknown[][] = [];
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.trim() === "begin" || sql.trim() === "commit" || sql.trim() === "rollback") return { rowCount: 0, rows: [] };
      if (sql.includes("from brands b") && sql.includes("join brand_profiles")) {
        return { rowCount: 1, rows: [{ workspace_id: "workspace-1", brand_name: "Jeju Pilot", default_cta: "Book now", auto_approval_enabled: false }] };
      }
      if (isConnectedChannelQuery(sql)) return connectedChannelRows("instagram", "threads", "webflow");
      if (sql.includes("from topic_rows") && sql.includes("for update skip locked")) {
        return { rowCount: 1, rows: [{ id: "topic-row-1", topic_title: "Jeju family stay", topic_angle: "location-first checklist", target_customer: "family travelers" }] };
      }
      if (sql.includes("from source_snapshots")) return { rowCount: 1, rows: [{ id: "snapshot-1", source_type: "owned", content_url: "https://brand.example.com/faq", content: "Owned FAQ says visitors need short routes." }] };
      if (sql.includes("insert into content_topics")) return { rowCount: 1, rows: [{ id: "content-topic-1" }] };
      if (sql.includes("insert into master_drafts")) return { rowCount: 1, rows: [{ id: "master-draft-1" }] };
      if (sql.includes("insert into llm_runs")) {
        llmRunValues.push(values ?? []);
        return { rowCount: 1, rows: [{ id: "llm-run-1" }] };
      }
      if (sql.includes("insert into channel_outputs")) return { rowCount: 1, rows: [{ id: `output-${values?.[4]}` }] };
      if (sql.includes("insert into storage_artifacts")) {
        storageArtifactValues = values;
        return { rowCount: 1, rows: [{ id: "artifact-1" }] };
      }
      if (sql.includes("update channel_outputs") && sql.includes("rendered_artifact_id")) {
        renderedOutputValues = values;
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository(fakePoolWithClient(query) as any, {
      imageGeneration: {
        enabled: true,
        apiKey: "sk-image",
        model: "gpt-image-2",
        size: "1024x1024",
        quality: "medium",
        outputFormat: "png",
        storageDir: "tmp-test-generated",
        publicBaseUrl: "https://cdn.example.com/generated"
      },
      generateInstagramCardImages: async ({ slides }: { slides: Array<{ index: number; prompt: string }> }) => ({
        images: slides.map((slide) => ({
          index: slide.index,
          prompt: slide.prompt,
          b64Json: Buffer.from(`slide-${slide.index}`).toString("base64")
        })),
        usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
        responseMetadata: { provider: "openai", imageCount: slides.length }
      }),
      writeInstagramImageArtifact: async () => ({
        bucket: "rendered-content",
        path: "instagram/brand-1/output-instagram/manifest.json",
        publicUrl: "https://cdn.example.com/generated/instagram/brand-1/output-instagram/manifest.json",
        mimeType: "application/json",
        byteSize: 512,
        manifest: { images: [{ index: 1, publicUrl: "https://cdn.example.com/generated/slide-1.png" }] }
      })
    } as any);

    const result = await repository.generateContent("brand-1");

    expect(result).toMatchObject({ processed: 1, created: 3, updated: 1, failed: 0 });
    expect(storageArtifactValues).toEqual(expect.arrayContaining([
      "workspace-1",
      "brand-1",
      "generated_manifest",
      "rendered-content",
      "instagram/brand-1/output-instagram/manifest.json",
      "https://cdn.example.com/generated/instagram/brand-1/output-instagram/manifest.json",
      "application/json"
    ]));
    expect(renderedOutputValues).toEqual(["artifact-1", "output-instagram"]);
    expect(llmRunValues.some((values) => values.includes("channel_output") && values.includes("openai") && values.includes("gpt-image-2") && values.includes("instagram.card-image.v1") && values.includes("succeeded"))).toBe(true);
  });

  it("stores generated Instagram image artifacts in Blob when a Blob token is configured", async () => {
    let storageArtifactValues: unknown[] | undefined;
    let blobWriterCalls = 0;
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.trim() === "begin" || sql.trim() === "commit" || sql.trim() === "rollback") return { rowCount: 0, rows: [] };
      if (sql.includes("from brands b") && sql.includes("join brand_profiles")) {
        return { rowCount: 1, rows: [{ workspace_id: "workspace-1", brand_name: "Jeju Pilot", default_cta: "Book now", auto_approval_enabled: false }] };
      }
      if (isConnectedChannelQuery(sql)) return connectedChannelRows("instagram");
      if (sql.includes("from topic_rows") && sql.includes("for update skip locked")) {
        return { rowCount: 1, rows: [{ id: "topic-row-1", topic_title: "Jeju family stay", topic_angle: "location-first checklist", target_customer: "family travelers" }] };
      }
      if (sql.includes("from source_snapshots")) return { rowCount: 1, rows: [{ id: "snapshot-1", source_type: "owned", content_url: "https://brand.example.com/faq", content: "Owned FAQ says visitors need short routes." }] };
      if (sql.includes("insert into content_topics")) return { rowCount: 1, rows: [{ id: "content-topic-1" }] };
      if (sql.includes("insert into master_drafts")) return { rowCount: 1, rows: [{ id: "master-draft-1" }] };
      if (sql.includes("insert into llm_runs")) return { rowCount: 1, rows: [{ id: "llm-run-1" }] };
      if (sql.includes("insert into channel_outputs")) return { rowCount: 1, rows: [{ id: `output-${values?.[4]}` }] };
      if (sql.includes("insert into storage_artifacts")) {
        storageArtifactValues = values;
        return { rowCount: 1, rows: [{ id: "artifact-1" }] };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository(fakePoolWithClient(query) as any, {
      imageGeneration: {
        enabled: true,
        apiKey: "sk-image",
        model: "gpt-image-2",
        size: "1024x1024",
        quality: "medium",
        outputFormat: "png",
        blobReadWriteToken: "vercel-blob-token"
      },
      generateInstagramCardImages: async ({ slides }: { slides: Array<{ index: number; prompt: string }> }) => ({
        images: slides.map((slide) => ({
          index: slide.index,
          prompt: slide.prompt,
          b64Json: Buffer.from(`slide-${slide.index}`).toString("base64")
        })),
        usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
        responseMetadata: { provider: "openai", imageCount: slides.length }
      }),
      writeInstagramBlobImageArtifact: async ({ token }: { token?: string }) => {
        blobWriterCalls += 1;
        expect(token).toBe("vercel-blob-token");
        return {
          bucket: "rendered-content",
          path: "instagram/brand-1/output-instagram/manifest.json",
          publicUrl: "https://blob.example.com/rendered-content/instagram/brand-1/output-instagram/manifest.json",
          mimeType: "application/json",
          byteSize: 512,
          manifest: { images: [{ index: 1, publicUrl: "https://blob.example.com/rendered-content/instagram/brand-1/output-instagram/slide-01.png" }] }
        };
      }
    } as any);

    const result = await repository.generateContent("brand-1");

    expect(result).toMatchObject({ processed: 1, created: 1, updated: 1, failed: 0 });
    expect(blobWriterCalls).toBe(1);
    expect(storageArtifactValues).toEqual(expect.arrayContaining([
      "https://blob.example.com/rendered-content/instagram/brand-1/output-instagram/manifest.json"
    ]));
  });

  it("logs a failed llm_run and continues with local fallback when OpenAI master draft generation fails", async () => {
    const llmRunValues: unknown[][] = [];
    const topicUpdates: unknown[][] = [];
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.trim() === "begin" || sql.trim() === "commit" || sql.trim() === "rollback") return { rowCount: 0, rows: [] };
      if (sql.includes("from brands b") && sql.includes("join brand_profiles")) {
        return { rowCount: 1, rows: [{ workspace_id: "workspace-1", brand_name: "Jeju Pilot", default_cta: "Book now", auto_approval_enabled: false }] };
      }
      if (isConnectedChannelQuery(sql)) return connectedChannelRows("instagram", "threads", "webflow");
      if (sql.includes("from topic_rows") && sql.includes("for update skip locked")) {
        return { rowCount: 1, rows: [{ id: "topic-row-1", topic_title: "Jeju food route", topic_angle: "local-first itinerary", target_customer: "first-time travelers" }] };
      }
      if (sql.includes("from source_snapshots")) return { rowCount: 1, rows: [{ id: "snapshot-1", source_type: "owned", content_url: "https://brand.example.com/faq", content: "Owned FAQ says visitors need short routes." }] };
      if (sql.includes("insert into content_topics")) return { rowCount: 1, rows: [{ id: "content-topic-1" }] };
      if (sql.includes("insert into master_drafts")) return { rowCount: 1, rows: [{ id: "master-draft-1" }] };
      if (sql.includes("insert into llm_runs")) {
        llmRunValues.push(values ?? []);
        return { rowCount: 1, rows: [{ id: "llm-run-1" }] };
      }
      if (sql.includes("update topic_rows")) topicUpdates.push(values ?? []);
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository(fakePoolWithClient(query) as any, {
      openAi: { apiKey: "sk-test", model: "gpt-5.5", enabled: true },
      generateMasterDraft: async () => {
        throw new Error("openai_response_failed:404:model_not_found");
      }
    } as any);

    const result = await repository.generateContent("brand-1");

    expect(result).toMatchObject({ processed: 1, created: 3, failed: 0 });
    expect(llmRunValues.some((values) => values.includes("failed") && values.includes("openai_response_failed:404:model_not_found"))).toBe(true);
    expect(llmRunValues.some((values) => values.includes("succeeded") && values.includes("local") && values.includes("rule-based"))).toBe(true);
    expect(topicUpdates.some((values) => values.includes("topic-row-1"))).toBe(true);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("insert into master_drafts"), expect.any(Array));
  });

  it("schedules queued publish items and publishes one mock item", async () => {
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.includes("from publish_queue") && sql.includes("status = 'queued'")) {
        return { rowCount: 1, rows: [{ id: "queue-1", channel: "instagram" }] };
      }
      if (sql.includes("from publish_queue pq") && sql.includes("join channel_outputs")) {
        return {
          rowCount: 1,
          rows: [{
            id: "queue-1",
            workspace_id: "workspace-1",
            brand_id: "brand-1",
            channel: "instagram",
            channel_output_id: "output-1",
            output_json: { caption: "hello" },
            attempt_count: "0"
          }]
        };
      }
      if (sql.includes("update publish_queue") && sql.includes("returning id, status")) {
        return { rowCount: 1, rows: [{ id: values?.[0] ?? "queue-1", status: "published" }] };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository({ query } as any);

    expect(await repository.schedulePublishQueue("brand-1")).toMatchObject({ processed: 1, updated: 1 });
    expect(await repository.publishQueueItem("queue-1")).toMatchObject({ id: "queue-1", status: "published", publishedUrl: "mock://instagram/output-1" });
  });

  it("publishes Instagram queue items through Meta when generated image manifest is available", async () => {
    const publishAttempts: unknown[][] = [];
    const queueUpdates: unknown[][] = [];
    const channelUpdates: unknown[][] = [];
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.includes("from publish_queue pq") && sql.includes("join channel_outputs")) {
        return {
          rowCount: 1,
          rows: [{
            id: "queue-1",
            workspace_id: "workspace-1",
            brand_id: "brand-1",
            channel: "instagram",
            channel_output_id: "output-1",
            output_json: { caption: "제주 가족여행 숙소 선택법" },
            attempt_count: "0",
            rendered_manifest_url: "https://cdn.example.com/rendered-content/instagram/brand-1/output-1/manifest.json",
            external_account_id: "17890000000000000",
            encrypted_payload: encryptCredential("meta-token")
          }]
        };
      }
      if (sql.includes("insert into publish_attempts")) {
        publishAttempts.push(values ?? []);
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes("update publish_queue") && sql.includes("returning id, status")) {
        queueUpdates.push(values ?? []);
        return { rowCount: 1, rows: [{ id: values?.[0] ?? "queue-1", status: "published" }] };
      }
      if (sql.includes("update brand_channels")) channelUpdates.push(values ?? []);
      return { rowCount: 1, rows: [] };
    });
    const repository = createRepository({ query } as any, {
      instagramPublish: { enabled: true },
      fetchInstagramImageManifest: async () => ({
        images: [
          { publicUrl: "https://cdn.example.com/slide-1.png" },
          { publicUrl: "https://cdn.example.com/slide-2.png" }
        ]
      }),
      publishInstagramCarousel: async (input: {
        accessToken: string;
        instagramBusinessAccountId: string;
        imageUrls: string[];
        caption: string;
      }) => {
        expect(input).toMatchObject({
          accessToken: "meta-token",
          instagramBusinessAccountId: "17890000000000000",
          imageUrls: ["https://cdn.example.com/slide-1.png", "https://cdn.example.com/slide-2.png"],
          caption: "제주 가족여행 숙소 선택법"
        });
        return { externalPostId: "ig-post-1", publishedUrl: null };
      }
    } as any);

    await expect(repository.publishQueueItem("queue-1")).resolves.toMatchObject({ id: "queue-1", status: "published", publishedUrl: null });
    expect(publishAttempts.some((values) => values.includes("ig-post-1"))).toBe(true);
    expect(queueUpdates.length).toBe(1);
    expect(channelUpdates.length).toBe(1);
  });

  it("lists publish queue rows with topic and source context in one table model", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("from publish_queue pq")) {
        return {
          rowCount: 1,
          rows: [{
            id: "queue-1",
            title: "Jeju family stay",
            channel: "instagram",
            status: "scheduled",
            approval_type: "manual",
            scheduled_for: new Date("2026-07-07T02:30:00.000Z"),
            last_error: null,
            topic_title: "Family stay checklist",
            topic_angle: "location-first",
            reference_url: "https://example.com/reference",
            source_summary: "Owned FAQ says family travelers need short routes.",
            source_urls: ["https://brand.example.com/faq", "https://news.example.com/trends"],
            queued_at: new Date("2026-07-07T01:10:00.000Z")
          }]
        };
      }
      return { rowCount: 0, rows: [] };
    });
    const repository = createRepository({ query } as any);

    const rows = await repository.listPublishQueue("brand-1");

    expect(query).toHaveBeenCalledWith(expect.stringContaining("left join topic_rows"), ["brand-1"]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("source_urls"), ["brand-1"]);
    expect(rows).toEqual([{
      id: "queue-1",
      title: "Jeju family stay",
      channel: "instagram",
      status: "scheduled",
      approvalType: "manual",
      scheduledFor: "2026-07-07T02:30:00.000Z",
      lastError: null,
      sourceType: "mixed",
      sourceLabel: "Family stay checklist",
      sourceDetail: "location-first | https://example.com/reference | Owned FAQ says family travelers need short routes.",
      sourceUrls: ["https://brand.example.com/faq", "https://news.example.com/trends"],
      queuedAt: "2026-07-07T01:10:00.000Z"
    }]);
  });

  it("lists selected source content topics as pre-LLM queued publish management rows", async () => {
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      expect(values).toEqual(["brand-1"]);
      if (sql.includes("from publish_queue pq")) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("from content_topics ct")) {
        return {
          rowCount: 1,
          rows: [{
            id: "topic:content-topic-1",
            title: "부동산 지고 주식 뜬다?",
            channel: "instagram",
            status: "queued",
            approval_type: "empty",
            scheduled_for: null,
            last_error: null,
            topic_title: null,
            topic_angle: null,
            reference_url: null,
            source_summary: null,
            source_urls: ["https://blog.opensurvey.co.kr/article/finance-2026-2/"],
            queued_at: new Date("2026-07-08T01:10:00.000Z")
          }]
        };
      }
      return { rowCount: 0, rows: [] };
    });
    const repository = createRepository({ query } as any);

    const rows = await repository.listPublishQueue("brand-1");

    expect(query).toHaveBeenCalledWith(expect.stringContaining("from content_topics ct"), ["brand-1"]);
    expect(rows).toEqual([{
      id: "topic:content-topic-1",
      title: "부동산 지고 주식 뜬다?",
      channel: "instagram",
      status: "queued",
      approvalType: "empty",
      scheduledFor: null,
      lastError: null,
      sourceType: "source_url",
      sourceLabel: "크롤링 근거",
      sourceDetail: null,
      sourceUrls: ["https://blog.opensurvey.co.kr/article/finance-2026-2/"],
      queuedAt: "2026-07-08T01:10:00.000Z"
    }]);
  });

  it("does not list generating source content topics as pre-LLM waiting rows", async () => {
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      expect(values).toEqual(["brand-1"]);
      if (sql.includes("from publish_queue pq")) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("from content_topics ct")) {
        expect(sql).toContain("ct.status = 'selected'");
        expect(sql).not.toContain("'generating'");
        return { rowCount: 0, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    });
    const repository = createRepository({ query } as any);

    await expect(repository.listPublishQueue("brand-1")).resolves.toEqual([]);
  });

  it("packages published queue results for bulk download", async () => {
    const storageDir = await mkdtemp(path.join(os.tmpdir(), "brand-pilot-download-"));
    const artifactDir = path.join(storageDir, "rendered-content", "instagram", "brand-1", "output-1");
    await mkdir(artifactDir, { recursive: true });
    await writeFile(path.join(artifactDir, "slide-01.png"), Buffer.from("image-one"));
    await writeFile(path.join(artifactDir, "manifest.json"), JSON.stringify({
      images: [{ path: "rendered-content/instagram/brand-1/output-1/slide-01.png" }]
    }));
    const query = vi.fn(async () => ({
      rowCount: 1,
      rows: [{
        id: "queue-1",
        channel: "instagram",
        published_at: new Date("2026-07-07T11:30:00.000Z"),
        title: "Jeju family stay",
        preview_title: "제주 가족 숙소 카드뉴스",
        preview_body: "위치 먼저 확인하세요.",
        source_summary: "Owned FAQ says family travelers need short routes.",
        output_json: {
          caption: "제주 가족 숙소는 위치부터 확인하세요.",
          hashtags: ["#제주여행", "#가족여행"],
          slides: [{ title: "위치 먼저" }]
        },
        artifact_public_url: "https://cdn.example.com/rendered-content/instagram/brand-1/output-1/manifest.json",
        artifact_bucket: "rendered-content",
        artifact_path: "instagram/brand-1/output-1/manifest.json",
        external_url: "https://instagram.com/p/mock"
      }]
    }));
    const repository = createRepository({ query } as any, {
      imageGeneration: { storageDir }
    } as any);

    try {
      const packageResult = await repository.downloadPublishedResults("brand-1");

      expect(query).toHaveBeenCalledWith(expect.stringContaining("pq.status = 'published'"), ["brand-1"]);
      expect(packageResult).toMatchObject({
        fileName: expect.stringMatching(/^brand-pilot-published-results-\d{4}-\d{2}-\d{2}\.zip$/),
        mimeType: "application/zip",
        itemCount: 1
      });
      expect(packageResult.buffer.subarray(0, 2).toString("utf8")).toBe("PK");
      expect(packageResult.buffer.includes(Buffer.from("published-summary.csv"))).toBe(true);
      expect(packageResult.buffer.includes(Buffer.from("instagram/jeju-family-stay-queue-1/caption.txt"))).toBe(true);
      expect(packageResult.buffer.includes(Buffer.from("instagram/jeju-family-stay-queue-1/images/slide-01.png"))).toBe(true);
      expect(packageResult.buffer.includes(Buffer.from("제주 가족 숙소는 위치부터 확인하세요."))).toBe(true);
      expect(packageResult.buffer.includes(Buffer.from("image-one"))).toBe(true);
    } finally {
      await rm(storageDir, { recursive: true, force: true });
    }
  });

  it("groups publish results by content and preserves per-channel success and failure details", async () => {
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      expect(values).toEqual(["brand-1"]);
      expect(sql).toContain("from publish_queue pq");
      expect(sql).toContain("latest_attempt");
      return {
        rowCount: 3,
        rows: [
          {
            content_id: "master-1",
            content_title: "제주 가족 숙소 카드뉴스",
            generated_at: new Date("2026-07-08T01:00:00.000Z"),
            queue_id: "queue-instagram",
            channel_output_id: "output-instagram",
            channel: "instagram",
            status: "published",
            published_at: new Date("2026-07-08T02:30:00.000Z"),
            failed_at: null,
            channel_title: "인스타 카드뉴스",
            preview_title: "제주 숙소 선택 기준",
            preview_body: "캡션 내용",
            output_json: { caption: "캡션 내용", slides: [{ title: "숙소 기준" }] },
            artifact_public_url: "https://cdn.example.com/instagram/manifest.json",
            external_post_id: "ig-post-1",
            attempt_error_message: null,
            last_error: null,
            source_summary: "자사 FAQ 요약",
            topic_title: "가족 숙소 체크리스트",
            topic_angle: "위치 중심",
            reference_url: "https://example.com/reference",
            source_urls: ["https://brand.example.com/faq"]
          },
          {
            content_id: "master-1",
            content_title: "제주 가족 숙소 카드뉴스",
            generated_at: new Date("2026-07-08T01:01:00.000Z"),
            queue_id: "queue-threads",
            channel_output_id: "output-threads",
            channel: "threads",
            status: "failed",
            published_at: null,
            failed_at: new Date("2026-07-08T02:31:00.000Z"),
            channel_title: "Threads 게시글",
            preview_title: "제주 숙소 선택 기준",
            preview_body: "Threads 본문",
            output_json: { text: "Threads 본문" },
            artifact_public_url: null,
            external_post_id: null,
            attempt_error_message: "token expired",
            last_error: "publish failed",
            source_summary: "자사 FAQ 요약",
            topic_title: "가족 숙소 체크리스트",
            topic_angle: "위치 중심",
            reference_url: "https://example.com/reference",
            source_urls: ["https://brand.example.com/faq"]
          },
          {
            content_id: "master-1",
            content_title: "제주 가족 숙소 카드뉴스",
            generated_at: new Date("2026-07-08T01:02:00.000Z"),
            queue_id: "queue-webflow",
            channel_output_id: "output-webflow",
            channel: "webflow",
            status: "scheduled",
            published_at: null,
            failed_at: null,
            channel_title: "Webflow 글",
            preview_title: "제주 숙소 선택 기준",
            preview_body: "본문 미리보기",
            output_json: { body: "본문 미리보기" },
            artifact_public_url: null,
            external_post_id: null,
            attempt_error_message: null,
            last_error: null,
            source_summary: "자사 FAQ 요약",
            topic_title: "가족 숙소 체크리스트",
            topic_angle: "위치 중심",
            reference_url: "https://example.com/reference",
            source_urls: ["https://brand.example.com/faq"]
          }
        ]
      };
    });
    const repository = createRepository({ query } as any);

    const results = await repository.listPublishResults("brand-1");

    expect(results).toEqual([{
      contentId: "master-1",
      title: "제주 가족 숙소 카드뉴스",
      generatedAt: "2026-07-08T01:02:00.000Z",
      sourceType: "mixed",
      sourceLabel: "가족 숙소 체크리스트",
      sourceDetail: "위치 중심 | https://example.com/reference | 자사 FAQ 요약",
      sourceUrls: ["https://brand.example.com/faq"],
      channels: [
        expect.objectContaining({
          queueId: "queue-instagram",
          channel: "instagram",
          status: "published",
          publishedAt: "2026-07-08T02:30:00.000Z",
          previewBody: "캡션 내용",
          artifactPublicUrl: "https://cdn.example.com/instagram/manifest.json",
          externalPostId: "ig-post-1",
          lastError: null
        }),
        expect.objectContaining({
          queueId: "queue-threads",
          channel: "threads",
          status: "failed",
          failedAt: "2026-07-08T02:31:00.000Z",
          previewBody: "Threads 본문",
          lastError: "token expired"
        }),
        expect.objectContaining({
          queueId: "queue-webflow",
          channel: "webflow",
          status: "scheduled",
          previewBody: "본문 미리보기",
          lastError: null
        })
      ]
    }]);
  });

  it("does not publish queue items before they are scheduled", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("from publish_queue pq") && sql.includes("join channel_outputs")) {
        return { rowCount: 0, rows: [] };
      }
      throw new Error(`unexpected query: ${sql}`);
    });
    const repository = createRepository({ query } as any);

    await expect(repository.publishQueueItem("queue-1")).rejects.toThrow("publish_queue_not_publishable");
    expect(query).toHaveBeenCalledWith(expect.stringContaining("pq.status = 'scheduled'"), ["queue-1"]);
  });
});





