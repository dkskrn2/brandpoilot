import { afterEach, describe, expect, it, vi } from "vitest";
import { createServer } from "./server";
import type { ApiRepository, PublishResultDto, SourceSnapshotDto } from "./types";

const brandId = "11111111-1111-1111-1111-111111111111";

afterEach(() => {
  vi.unstubAllGlobals();
});

function createRepository(): ApiRepository {
  return {
    health: vi.fn(async () => ({ database: "ok" as const })),
    getBrandUiStatus: vi.fn(async () => ({
      brandId,
      brandName: "제주 여행 상담 브랜드",
      lastGeneratedAt: null,
      navigation: {
        onboardingRemaining: 3,
        contentReview: 0,
        publishIssues: 0,
        channelIssues: 2
      },
      onboarding: {
        completedCount: 6,
        totalCount: 9,
        remainingCount: 3,
        steps: []
      }
    })),
    getBrandProfile: vi.fn(async () => ({
      id: "profile-1",
      brandId,
      name: "제주 여행 상담 브랜드",
      industry: "여행 서비스",
      primaryCustomer: "일본 여행을 처음 준비하는 20-40대",
      description: "여행 상담 브랜드",
      tone: "친절한 전문가",
      defaultCta: "무료 상담 신청하기",
      mainLink: "https://example.com",
      autoApprovalEnabled: false
    })),
    updateBrandProfile: vi.fn(async (_brandId, body) => ({
      id: "profile-1",
      brandId,
      name: body.name ?? "제주 여행 상담 브랜드",
      industry: body.industry ?? "여행 서비스",
      primaryCustomer: body.primaryCustomer ?? "일본 여행을 처음 준비하는 20-40대",
      description: body.description ?? "여행 상담 브랜드",
      tone: body.tone ?? "친절한 전문가",
      defaultCta: body.defaultCta ?? "무료 상담 신청하기",
      mainLink: body.mainLink ?? "https://example.com",
      autoApprovalEnabled: body.autoApprovalEnabled ?? false
    })),
    listSources: vi.fn(async () => []),
    listSourceSnapshots: vi.fn(async (): Promise<SourceSnapshotDto[]> => [{
      id: "snapshot-1",
      sourceUrlId: "source-1",
      sourceType: "owned",
      url: "https://example.com",
      title: "Example",
      status: "succeeded",
      fetchedAt: "2026-07-06T00:00:00.000Z",
      summary: "Example summary",
      errorMessage: null
    }]),
    createSource: vi.fn(async (_brandId, body) => ({
      id: "source-1",
      brandId,
      sourceType: body.sourceType,
      url: body.url,
      title: null,
      status: "active",
      enabled: true,
      lastCrawledAt: null,
      lastError: null
    })),
    updateSource: vi.fn(async (_sourceId, body) => ({
      id: "source-1",
      brandId,
      sourceType: body.sourceType ?? "owned",
      url: body.url ?? "https://example.com",
      title: null,
      status: "active",
      enabled: true,
      lastCrawledAt: null,
      lastError: null
    })),
    deleteSource: vi.fn(async (sourceId) => ({ id: sourceId })),
    listChannels: vi.fn(async () => []),
    getChannelConnectionRequest: vi.fn(async () => ({
      id: "request-1",
      brandId,
      status: "draft",
      instagramHandle: "@brand",
      instagramProfileUrl: "https://instagram.com/brand",
      facebookPageUrl: "https://facebook.com/brand",
      metaBusinessName: "Brand Inc",
      threadsProfileUrl: null,
      webflowSiteUrl: null,
      contactName: "Kim",
      contactEmail: "kim@example.com",
      hasAdminAccess: true,
      requestNote: null,
      submittedAt: null,
      updatedAt: "2026-07-07T00:00:00.000Z"
    })),
    updateChannelConnectionRequest: vi.fn(async (_brandId, body) => ({
      id: "request-1",
      brandId,
      status: body.submit ? "submitted" : "draft",
      instagramHandle: body.instagramHandle ?? null,
      instagramProfileUrl: body.instagramProfileUrl ?? null,
      facebookPageUrl: body.facebookPageUrl ?? null,
      metaBusinessName: body.metaBusinessName ?? null,
      threadsProfileUrl: body.threadsProfileUrl ?? null,
      webflowSiteUrl: body.webflowSiteUrl ?? null,
      contactName: body.contactName ?? null,
      contactEmail: body.contactEmail ?? null,
      hasAdminAccess: body.hasAdminAccess ?? false,
      requestNote: body.requestNote ?? null,
      submittedAt: body.submit ? "2026-07-07T00:00:00.000Z" : null,
      updatedAt: "2026-07-07T00:00:00.000Z"
    })),
    saveChannelCredentials: vi.fn(async (_brandId, channel, body) => ({
      channel,
      status: "needs_attention",
      accountLabel: body.accountLabel ?? "연결 전",
      lastHealthyAt: null,
      lastPublishedAt: null,
      lastError: null
    })),
    checkChannel: vi.fn(async (_brandId, channel) => ({
      channel,
      status: "connected",
      accountLabel: "연결 계정",
      lastHealthyAt: "2026-07-06T00:00:00.000Z",
      lastPublishedAt: null,
      lastError: null
    })),
    saveWebflowMapping: vi.fn(async (_brandId, body) => ({
      siteId: body.siteId,
      collectionId: body.collectionId,
      fieldMap: body.fieldMap,
      status: "not_checked",
      lastValidatedAt: null,
      lastError: null
    })),
    listContentOutputs: vi.fn(async () => []),
    reviewContentOutput: vi.fn(async (_outputId, action) => ({ id: _outputId, status: action === "approve" ? "approved" : "rejected" })),
    listPublishQueue: vi.fn(async () => []),
    listPublishResults: vi.fn(async (): Promise<PublishResultDto[]> => [{
      contentId: "master-1",
      title: "제주 가족 숙소 카드뉴스",
      generatedAt: "2026-07-08T01:00:00.000Z",
      sourceType: "mixed",
      sourceLabel: "가족 숙소 체크리스트",
      sourceDetail: "위치 중심 | 자사 FAQ 요약",
      sourceUrls: ["https://brand.example.com/faq"],
      channels: [{
        queueId: "queue-1",
        channelOutputId: "output-1",
        channel: "instagram",
        status: "published",
        publishedAt: "2026-07-08T02:30:00.000Z",
        failedAt: null,
        title: "인스타 카드뉴스",
        previewTitle: "제주 숙소 선택 기준",
        previewBody: "캡션 내용",
        outputJson: { caption: "캡션 내용" },
        artifactPublicUrl: "https://cdn.example.com/manifest.json",
        externalPostId: "ig-post-1",
        lastError: null,
        sourceSummary: "자사 FAQ 요약"
      }]
    }]),
    listTopicRows: vi.fn(async (_brandId, status) => [{
      id: "topic-row-1",
      uploadId: "upload-1",
      rowNumber: 2,
      status: status ?? "uploaded",
      topicTitle: "Jeju food",
      topicAngle: "local guide",
      targetCustomer: null,
      region: "Jeju",
      season: null,
      referenceUrl: null,
      priority: 10,
      notes: null,
      validationErrors: status === "skipped" ? ["duplicate_existing_topic"] : [],
      createdAt: "2026-07-06T00:00:00.000Z",
      usedAt: null
    }]),
    createTopicUpload: vi.fn(async (_brandId, body) => ({
      id: "upload-1",
      fileName: body.fileName,
      status: "validated",
      totalRows: 2,
      validRows: 1,
      duplicateRows: 0,
      invalidRows: 1
    })),
    crawlSources: vi.fn(async () => ({ processed: 2, created: 2, updated: 2, failed: 0 })),
    generateContent: vi.fn(async () => ({ processed: 1, created: 3, updated: 1, failed: 0 })),
    schedulePublishQueue: vi.fn(async () => ({ processed: 3, created: 0, updated: 3, failed: 0 })),
    downloadPublishedResults: vi.fn(async () => ({
      fileName: "published-results.zip",
      mimeType: "application/zip" as const,
      buffer: Buffer.from("PK"),
      itemCount: 1
    })),
    publishQueueItem: vi.fn(async (queueId) => ({ id: queueId, status: "published", publishedUrl: "mock://webflow/queue-1" }))
  };
}

describe("API server", () => {
  it("returns health state", async () => {
    const app = createServer({ repository: createRepository() });

    const response = await app.inject({ method: "GET", url: "/health" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, database: "ok" });
  });

  it("returns brand UI status for navigation and onboarding", async () => {
    const repository = createRepository() as ApiRepository & {
      getBrandUiStatus: ReturnType<typeof vi.fn>;
    };
    repository.getBrandUiStatus = vi.fn(async () => ({
      brandId,
      brandName: "동적 브랜드",
      lastGeneratedAt: "2026-07-06T01:00:00.000Z",
      navigation: {
        onboardingRemaining: 2,
        contentReview: 4,
        publishIssues: 1,
        channelIssues: 2
      },
      onboarding: {
        completedCount: 7,
        totalCount: 9,
        remainingCount: 2,
        steps: []
      }
    }));
    const app = createServer({ repository });

    const response = await app.inject({ method: "GET", url: `/brands/${brandId}/ui-status` });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ brandName: "동적 브랜드" });
    expect(repository.getBrandUiStatus).toHaveBeenCalledWith(brandId);
  });

  it("allows browser preflight requests for source updates and deletes", async () => {
    const app = createServer({ repository: createRepository() });

    const response = await app.inject({
      method: "OPTIONS",
      url: "/sources/source-1",
      headers: {
        origin: "http://127.0.0.1:5173",
        "access-control-request-method": "PUT"
      }
    });

    expect(response.statusCode).toBe(204);
    expect(response.headers["access-control-allow-methods"]).toContain("PUT");
    expect(response.headers["access-control-allow-methods"]).toContain("DELETE");
  });

  it("reads and updates a brand profile", async () => {
    const repository = createRepository();
    const app = createServer({ repository });

    const getResponse = await app.inject({ method: "GET", url: `/brands/${brandId}/profile` });
    expect(getResponse.statusCode).toBe(200);
    expect(getResponse.json().name).toBe("제주 여행 상담 브랜드");

    const putResponse = await app.inject({
      method: "PUT",
      url: `/brands/${brandId}/profile`,
      payload: { name: "새 브랜드", autoApprovalEnabled: true }
    });

    expect(putResponse.statusCode).toBe(200);
    expect(putResponse.json()).toMatchObject({ name: "새 브랜드", autoApprovalEnabled: true });
    expect(repository.updateBrandProfile).toHaveBeenCalledWith(brandId, { name: "새 브랜드", autoApprovalEnabled: true });
  });

  it("creates sources and validates required fields", async () => {
    const app = createServer({ repository: createRepository() });

    const invalid = await app.inject({ method: "POST", url: `/brands/${brandId}/sources`, payload: { sourceType: "owned" } });
    expect(invalid.statusCode).toBe(400);

    const valid = await app.inject({
      method: "POST",
      url: `/brands/${brandId}/sources`,
      payload: { sourceType: "owned", url: "https://example.com" }
    });

    expect(valid.statusCode).toBe(201);
    expect(valid.json()).toMatchObject({ sourceType: "owned", url: "https://example.com" });
  });

  it("updates and deletes source URLs", async () => {
    const repository = createRepository();
    const app = createServer({ repository });

    const update = await app.inject({
      method: "PUT",
      url: "/sources/source-1",
      payload: { sourceType: "reference", url: "https://example.com/report" }
    });
    const remove = await app.inject({ method: "DELETE", url: "/sources/source-1" });

    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({ sourceType: "reference", url: "https://example.com/report" });
    expect(repository.updateSource).toHaveBeenCalledWith("source-1", { sourceType: "reference", url: "https://example.com/report" });
    expect(remove.statusCode).toBe(200);
    expect(repository.deleteSource).toHaveBeenCalledWith("source-1");
  });

  it("lists source crawl snapshots for the source queue", async () => {
    const repository = createRepository();
    const app = createServer({ repository });

    const response = await app.inject({
      method: "GET",
      url: `/brands/${brandId}/source-snapshots`
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([expect.objectContaining({
      sourceType: "owned",
      url: "https://example.com",
      status: "succeeded",
      fetchedAt: "2026-07-06T00:00:00.000Z"
    })]);
    expect(repository.listSourceSnapshots).toHaveBeenCalledWith(brandId);
  });

  it("returns a conflict when a source URL duplicates an active source", async () => {
    const repository = createRepository();
    vi.mocked(repository.updateSource).mockRejectedValueOnce(Object.assign(new Error("duplicate"), {
      code: "23505",
      constraint: "source_urls_brand_type_hash_active_unique"
    }));
    const app = createServer({ repository });

    const response = await app.inject({
      method: "PUT",
      url: "/sources/source-1",
      payload: { sourceType: "owned", url: "https://example.com" }
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: "source_url_duplicate" });
  });

  it("returns a bad request when the reference source URL limit is exceeded", async () => {
    const repository = createRepository();
    vi.mocked(repository.createSource).mockRejectedValueOnce(new Error("source_reference_limit_exceeded"));
    const app = createServer({ repository });

    const response = await app.inject({
      method: "POST",
      url: `/brands/${brandId}/sources`,
      payload: { sourceType: "reference", url: "https://example.com/reference-11" }
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "source_reference_limit_exceeded" });
  });

  it("saves channel credentials and checks channel status", async () => {
    const app = createServer({ repository: createRepository() });

    const saveResponse = await app.inject({
      method: "PUT",
      url: `/brands/${brandId}/channels/instagram/credentials`,
      payload: { accountLabel: "@brand", secretValue: "raw-token" }
    });
    expect(saveResponse.statusCode).toBe(200);
    expect(saveResponse.json()).toMatchObject({ channel: "instagram", accountLabel: "@brand" });

    const checkResponse = await app.inject({
      method: "POST",
      url: `/brands/${brandId}/channels/instagram/check`
    });
    expect(checkResponse.statusCode).toBe(200);
    expect(checkResponse.json()).toMatchObject({ channel: "instagram", status: "connected" });
  });

  it("accepts the Vercel Meta OAuth dev completion redirect and stores the token", async () => {
    const repository = createRepository();
    const app = createServer({ repository });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/me/accounts")) {
        return new Response(JSON.stringify({
          data: [{
            id: "page-1",
            name: "Brand Pilot",
            access_token: "PAGE_TOKEN_123456",
            instagram_business_account: {
              id: "17890000000000000",
              username: "growthline352"
            }
          }]
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.includes("/me/permissions")) {
        return new Response(JSON.stringify({
          data: [
            { permission: "instagram_basic", status: "granted" },
            { permission: "instagram_content_publish", status: "granted" }
          ]
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ error: { message: "unexpected_url" } }), { status: 400, headers: { "content-type": "application/json" } });
    }));

    const response = await app.inject({
      method: "GET",
      url: "/auth/meta/dev-complete?access_token=EAAB1234567890&expires_in=3600&token_type=bearer"
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.body).toContain("Meta OAuth token received");
    expect(repository.saveChannelCredentials).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000100",
      "instagram",
      expect.objectContaining({
        accountLabel: "@growthline352",
        connectionStatus: "connected",
        credentialType: "oauth",
        externalAccountId: "17890000000000000",
        maskedDisplay: "PAGE_T...3456",
        provider: "meta",
        scopes: ["instagram_basic", "instagram_content_publish"],
        secretValue: "PAGE_TOKEN_123456"
      })
    );
  });

  it("rejects Meta OAuth dev completion without an access token", async () => {
    const app = createServer({ repository: createRepository() });

    const response = await app.inject({
      method: "GET",
      url: "/auth/meta/dev-complete?status=connected"
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "missing_access_token" });
  });

  it("reads and updates the customer channel connection request", async () => {
    const repository = createRepository();
    const app = createServer({ repository });

    const getResponse = await app.inject({
      method: "GET",
      url: `/brands/${brandId}/channel-connection-request`
    });
    expect(getResponse.statusCode).toBe(200);
    expect(getResponse.json()).toMatchObject({ instagramHandle: "@brand" });

    const putResponse = await app.inject({
      method: "PUT",
      url: `/brands/${brandId}/channel-connection-request`,
      payload: {
        instagramHandle: "@newbrand",
        instagramProfileUrl: "https://instagram.com/newbrand",
        facebookPageUrl: "https://facebook.com/newbrand",
        metaBusinessName: "New Brand",
        contactName: "Lee",
        contactEmail: "lee@example.com",
        hasAdminAccess: true,
        requestNote: "Please check the Instagram connection.",
        submit: true
      }
    });

    expect(putResponse.statusCode).toBe(200);
    expect(putResponse.json()).toMatchObject({ status: "submitted", instagramHandle: "@newbrand" });
    expect(repository.updateChannelConnectionRequest).toHaveBeenCalledWith(brandId, expect.objectContaining({
      instagramHandle: "@newbrand",
      contactEmail: "lee@example.com",
      submit: true
    }));
  });

  it("rejects unsupported channel values", async () => {
    const app = createServer({ repository: createRepository() });

    const response = await app.inject({
      method: "POST",
      url: `/brands/${brandId}/channels/youtube/check`
    });

    expect(response.statusCode).toBe(400);
  });

  it("creates a topic upload from csv text", async () => {
    const app = createServer({ repository: createRepository() });

    const response = await app.inject({
      method: "POST",
      url: `/brands/${brandId}/topic-uploads`,
      payload: {
        fileName: "topics.csv",
        csvText: "topic_title,topic_angle\nJeju food,local guide"
      }
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ fileName: "topics.csv", totalRows: 2, validRows: 1 });
  });

  it("rejects topic uploads without required csv headers", async () => {
    const app = createServer({ repository: createRepository() });

    const response = await app.inject({
      method: "POST",
      url: `/brands/${brandId}/topic-uploads`,
      payload: {
        fileName: "topics.csv",
        csvText: "title,angle\nA,B"
      }
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: "topic_upload_invalid_csv" });
  });

  it("lists topic rows with an optional status filter", async () => {
    const repository = createRepository();
    const app = createServer({ repository });

    const response = await app.inject({
      method: "GET",
      url: `/brands/${brandId}/topic-rows?status=skipped`
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([expect.objectContaining({
      id: "topic-row-1",
      status: "skipped",
      topicTitle: "Jeju food",
      validationErrors: ["duplicate_existing_topic"]
    })]);
    expect(repository.listTopicRows).toHaveBeenCalledWith(brandId, "skipped");
  });

  it("runs crawl, generation, scheduling, and mock publishing actions", async () => {
    const repository = createRepository();
    const app = createServer({ repository });

    const crawl = await app.inject({ method: "POST", url: `/brands/${brandId}/sources/crawl` });
    expect(crawl.statusCode).toBe(200);
    expect(crawl.json()).toMatchObject({ processed: 2, failed: 0 });
    expect(repository.crawlSources).toHaveBeenCalledWith(brandId);

    const generation = await app.inject({ method: "POST", url: `/brands/${brandId}/content-generation/run` });
    expect(generation.statusCode).toBe(200);
    expect(generation.json()).toMatchObject({ created: 3 });
    expect(repository.generateContent).toHaveBeenCalledWith(brandId);

    const schedule = await app.inject({ method: "POST", url: `/brands/${brandId}/publish-queue/schedule` });
    expect(schedule.statusCode).toBe(200);
    expect(schedule.json()).toMatchObject({ updated: 3 });
    expect(repository.schedulePublishQueue).toHaveBeenCalledWith(brandId);

    const publish = await app.inject({ method: "POST", url: "/publish-queue/queue-1/publish" });
    expect(publish.statusCode).toBe(200);
    expect(publish.json()).toMatchObject({ id: "queue-1", status: "published" });
    expect(repository.publishQueueItem).toHaveBeenCalledWith("queue-1");
  });

  it("lists publish results grouped by content for the completed tab", async () => {
    const repository = createRepository();
    const app = createServer({ repository });

    const response = await app.inject({
      method: "GET",
      url: `/brands/${brandId}/publish-results`
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([expect.objectContaining({
      contentId: "master-1",
      channels: [expect.objectContaining({
        channel: "instagram",
        status: "published",
        previewBody: "캡션 내용"
      })]
    })]);
    expect(repository.listPublishResults).toHaveBeenCalledWith(brandId);
  });

  it("downloads published results as a zip package", async () => {
    const repository = createRepository();
    const app = createServer({ repository });

    const response = await app.inject({
      method: "GET",
      url: `/brands/${brandId}/publish-queue/download`
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("application/zip");
    expect(response.headers["content-disposition"]).toContain("published-results.zip");
    expect(response.headers["x-published-result-count"]).toBe("1");
    expect(response.rawPayload).toEqual(Buffer.from("PK"));
    expect(repository.downloadPublishedResults).toHaveBeenCalledWith(brandId);
  });
});
