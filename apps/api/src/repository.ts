import crypto from "node:crypto";
import type { Pool } from "pg";
import { MASTER_DRAFT_PROMPT_SPEC, buildChannelOutputs, buildMasterDraft, buildMasterDraftPrompt, generateMasterDraftWithOpenAI } from "./contentGenerator";
import { decryptCredential, encryptCredential } from "./credentialCrypto";
import { buildPublishedResultsPackage } from "./downloadPackage";
import { INSTAGRAM_CARD_IMAGE_PROMPT_VERSION, buildInstagramCardImagePrompts, generateInstagramCardImagesWithOpenAI, writeInstagramBlobImageArtifact, writeInstagramImageArtifact } from "./instagramImageGenerator";
import { publishInstagramCarouselWithMeta } from "./instagramPublisher";
import { crawlSourceUrl, discoverContentUrls, isLikelyContentPage } from "./sourceCrawler";
import type {
  ApiRepository,
  BrandUiStatusDto,
  BrandProfileDto,
  BrandProfileInput,
  Channel,
  ChannelConnectionRequestDto,
  ChannelConnectionRequestInput,
  ChannelDto,
  ContentOutputDto,
  CredentialInput,
  PublishQueueDto,
  PublishResultDto,
  SourceDto,
  SourceSnapshotDto,
  SourceInput,
  SourceUpdateInput,
  TopicRowDto,
  TopicUploadDto,
  TopicUploadInput,
  WebflowMappingInput
} from "./types";

function toIso(value: Date | string | null): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function urlHash(url: string) {
  return crypto.createHash("sha256").update(url.trim().toLowerCase()).digest("hex");
}

function normalizeDomain(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

function normalizeSourceUrl(url: string) {
  const trimmed = url.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("unsupported_protocol");
    }
    return trimmed;
  } catch {
    throw new Error("source_url_invalid");
  }
}

const publishSlotHours = [11, 14, 17, 20];
const publishSlotMinutes = [30, 30, 30, 30];
const maxReferenceSourceUrls = 10;

type Queryable = {
  query(sql: string, values?: unknown[]): Promise<any>;
};

function mockPublishedUrl(channel: Channel, outputId: string) {
  return `mock://${channel}/${outputId}`;
}

function scheduledDateForSlot(index: number, now = new Date()) {
  const date = new Date(now);
  const slot = index % 4;
  const dayOffset = Math.floor(index / 4);
  date.setDate(date.getDate() + dayOffset);
  date.setHours(publishSlotHours[slot], publishSlotMinutes[slot], 0, 0);
  return date;
}

function parseCsvLine(line: string) {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    const next = line[index + 1];
    if (char === '"' && quoted && next === '"') {
      current += '"';
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      cells.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  return cells;
}

function normalizeTopicKey(title: string, angle: string) {
  const normalize = (value: string) => value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
  return `${normalize(title)}::${normalize(angle)}`;
}

function malformedTopicTextErrors(fields: Record<string, string | null | undefined>) {
  const errors: string[] = [];
  for (const [field, value] of Object.entries(fields)) {
    if (!value) continue;
    if (value.includes("\uFFFD") || /\?{2,}/.test(value)) {
      errors.push(`${field}_malformed_text`);
    }
  }
  return errors;
}

function parseTopicCsv(input: TopicUploadInput) {
  const lines = input.csvText.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length < 2) throw new Error("topic_upload_invalid_csv");
  const headers = parseCsvLine(lines[0]).map((header) => header.trim());
  if (!headers.includes("topic_title") || !headers.includes("topic_angle")) {
    throw new Error("topic_upload_invalid_csv");
  }
  return lines.slice(1).map((line, index) => {
    const cells = parseCsvLine(line);
    const row = Object.fromEntries(headers.map((header, cellIndex) => [header, cells[cellIndex] ?? ""]));
    const topicTitle = row.topic_title?.trim() ?? "";
    const topicAngle = row.topic_angle?.trim() ?? "";
    const targetCustomer = row.target_customer?.trim() || null;
    const region = row.region?.trim() || null;
    const season = row.season?.trim() || null;
    const notes = row.notes?.trim() || null;
    const validationErrors = [
      ...(topicTitle ? [] : ["topic_title_required"]),
      ...(topicAngle ? [] : ["topic_angle_required"]),
      ...malformedTopicTextErrors({
        topic_title: topicTitle,
        topic_angle: topicAngle,
        target_customer: targetCustomer,
        region,
        season,
        notes
      })
    ];
    return {
      rowNumber: index + 2,
      topicTitle,
      topicAngle,
      targetCustomer,
      region,
      season,
      referenceUrl: row.reference_url?.trim() || null,
      priority: Number.parseInt(row.priority ?? "0", 10) || 0,
      notes,
      topicKey: normalizeTopicKey(topicTitle, topicAngle),
      validationErrors
    };
  });
}

function mapProfile(row: any): BrandProfileDto {
  return {
    id: row.profile_id,
    brandId: row.brand_id,
    name: row.brand_name,
    industry: row.industry ?? "",
    primaryCustomer: row.primary_customer ?? "",
    description: row.description ?? "",
    tone: row.tone ?? "",
    defaultCta: row.default_cta ?? "",
    mainLink: row.main_link ?? "",
    autoApprovalEnabled: row.auto_approval_enabled ?? false
  };
}

function mapChannel(row: any): ChannelDto {
  return {
    channel: row.channel,
    status: row.status,
    accountLabel: row.account_label,
    lastHealthyAt: toIso(row.last_healthy_at),
    lastPublishedAt: toIso(row.last_published_at),
    lastError: row.last_error
  };
}

function mapChannelConnectionRequest(row: any | null, brandId: string): ChannelConnectionRequestDto {
  return {
    id: row?.id ?? null,
    brandId,
    status: row?.status ?? "draft",
    instagramHandle: row?.instagram_handle ?? null,
    instagramProfileUrl: row?.instagram_profile_url ?? null,
    facebookPageUrl: row?.facebook_page_url ?? null,
    metaBusinessName: row?.meta_business_name ?? null,
    threadsProfileUrl: row?.threads_profile_url ?? null,
    webflowSiteUrl: row?.webflow_site_url ?? null,
    contactName: row?.contact_name ?? null,
    contactEmail: row?.contact_email ?? null,
    hasAdminAccess: Boolean(row?.has_admin_access ?? false),
    requestNote: row?.request_note ?? null,
    submittedAt: toIso(row?.submitted_at ?? null),
    updatedAt: toIso(row?.updated_at ?? null)
  };
}

function mapSource(row: any): SourceDto {
  return {
    id: row.id,
    brandId: row.brand_id,
    sourceType: row.source_type,
    url: row.url,
    title: row.title,
    status: row.status,
    enabled: row.enabled,
    lastCrawledAt: toIso(row.last_crawled_at),
    lastError: row.last_error
  };
}

function mapSourceSnapshot(row: any): SourceSnapshotDto {
  const snapshot: SourceSnapshotDto = {
    id: row.id,
    sourceUrlId: row.source_url_id,
    sourceType: row.source_type,
    url: row.url,
    title: row.title,
    status: row.status,
    fetchedAt: toIso(row.fetched_at)!,
    summary: row.summary,
    errorMessage: row.error_message
  };
  if (row.source_content_item_id !== undefined) {
    snapshot.contentItemId = row.source_content_item_id;
  }
  return snapshot;
}

function publishQueueSourceType(row: any): PublishQueueDto["sourceType"] {
  const hasTopic = Boolean(row.topic_title);
  const hasSource = Boolean(row.reference_url || row.source_summary || publishQueueSourceUrls(row).length > 0);
  if (hasTopic && hasSource) return "mixed";
  if (hasTopic) return "topic_table";
  if (hasSource) return "source_url";
  return "unknown";
}

function publishQueueSourceLabel(row: any) {
  if (row.topic_title) return row.topic_title;
  if (row.reference_url) return row.reference_url;
  if (publishQueueSourceUrls(row).length > 0) return "크롤링 근거";
  if (row.source_summary) return "크롤링 근거";
  return "근거 없음";
}

function publishQueueSourceDetail(row: any) {
  const parts = [row.topic_angle, row.reference_url, row.source_summary].filter((part) => typeof part === "string" && part.trim().length > 0);
  return parts.length > 0 ? parts.join(" | ") : null;
}

function publishQueueSourceUrls(row: any): string[] {
  const sourceUrls: unknown[] = Array.isArray(row.source_urls) ? row.source_urls : [];
  return sourceUrls.filter((url): url is string => typeof url === "string" && url.trim().length > 0);
}

function sourceContextObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch {
      return {};
    }
  }
  return {};
}

async function enqueueSourceContentTopic(queryable: Queryable, input: {
  workspaceId: string;
  brandId: string;
  sourceContentItemId: string;
  sourceSnapshotId: string;
  contentUrl: string;
  contentHash: string;
  title: string | null;
}) {
  const sourceContext = {
    source: "source_url",
    sourceContentItemId: input.sourceContentItemId,
    sourceSnapshotId: input.sourceSnapshotId,
    contentUrl: input.contentUrl,
    contentHash: input.contentHash
  };
  await queryable.query(
    `insert into content_topics (workspace_id, brand_id, topic_row_id, title, angle, status, source_context)
     select $1, $2, null, $3, 'source_url', 'selected', $4::jsonb
     where not exists (
       select 1
       from content_topics ct
       where ct.brand_id = $2
         and ct.source_context ->> 'source' = 'source_url'
         and ct.source_context ->> 'sourceContentItemId' = $5
         and ct.source_context ->> 'contentHash' = $6
         and ct.status in ('selected', 'generating', 'generated')
     )
     on conflict do nothing`,
    [
      input.workspaceId,
      input.brandId,
      input.title?.trim() || "크롤링 소스 기반 콘텐츠",
      JSON.stringify(sourceContext),
      input.sourceContentItemId,
      input.contentHash
    ]
  );
}

async function enqueueLatestSourceContentTopics(queryable: Queryable, brandId: string) {
  await queryable.query(
    `with latest_source_snapshots as (
       select distinct on (ss.source_content_item_id)
              ss.workspace_id,
              ss.brand_id,
              ss.id as source_snapshot_id,
              ss.source_content_item_id,
              ss.content_hash,
              coalesce(nullif(ss.extracted_title, ''), nullif(sci.title, ''), '크롤링 소스 기반 콘텐츠') as title,
              coalesce(sci.content_url, su.url) as content_url
       from source_snapshots ss
       join source_urls su on su.id = ss.source_url_id
       join source_content_items sci on sci.id = ss.source_content_item_id and sci.deleted_at is null
       where ss.brand_id = $1
         and ss.status = 'succeeded'
         and ss.source_content_item_id is not null
         and ss.content_hash is not null
         and nullif(ss.extracted_text, '') is not null
         and su.deleted_at is null
         and su.enabled = true
       order by ss.source_content_item_id, ss.fetched_at desc
     )
     insert into content_topics (workspace_id, brand_id, topic_row_id, title, angle, status, source_context)
     select lss.workspace_id,
            lss.brand_id,
            null,
            lss.title,
            'source_url',
            'selected',
            jsonb_build_object(
              'source', 'source_url',
              'sourceContentItemId', lss.source_content_item_id::text,
              'sourceSnapshotId', lss.source_snapshot_id::text,
              'contentUrl', lss.content_url,
              'contentHash', lss.content_hash
            )
     from latest_source_snapshots lss
     where lss.content_url is not null
       and not exists (
         select 1
         from content_topics ct
         where ct.brand_id = lss.brand_id
           and ct.source_context ->> 'source' = 'source_url'
           and ct.source_context ->> 'sourceContentItemId' = lss.source_content_item_id::text
           and ct.source_context ->> 'contentHash' = lss.content_hash
           and ct.status in ('selected', 'generating', 'generated')
       )
     on conflict do nothing`,
    [brandId]
  );
}

function mapPublishResults(rows: any[]): PublishResultDto[] {
  const results = new Map<string, PublishResultDto>();

  for (const row of rows) {
    const contentId = row.content_id;
    const existing = results.get(contentId);
    const generatedAt = toIso(row.generated_at)!;
    const nextChannel = {
      queueId: row.queue_id,
      channelOutputId: row.channel_output_id,
      channel: row.channel,
      status: row.status,
      publishedAt: toIso(row.published_at),
      failedAt: toIso(row.failed_at),
      title: row.channel_title,
      previewTitle: row.preview_title,
      previewBody: row.preview_body,
      outputJson: row.output_json ?? {},
      artifactPublicUrl: row.artifact_public_url,
      externalPostId: row.external_post_id,
      lastError: row.attempt_error_message ?? row.last_error,
      sourceSummary: row.source_summary
    };

    if (!existing) {
      results.set(contentId, {
        contentId,
        title: row.content_title,
        generatedAt,
        sourceType: publishQueueSourceType(row),
        sourceLabel: publishQueueSourceLabel(row),
        sourceDetail: publishQueueSourceDetail(row),
        sourceUrls: publishQueueSourceUrls(row),
        channels: [nextChannel]
      });
      continue;
    }

    if (new Date(generatedAt).getTime() > new Date(existing.generatedAt).getTime()) {
      existing.generatedAt = generatedAt;
    }
    existing.channels.push(nextChannel);
  }

  const channelOrder = new Map([["instagram", 1], ["threads", 2], ["webflow", 3]]);
  return [...results.values()]
    .map((result) => ({
      ...result,
      channels: result.channels.sort((left, right) => (channelOrder.get(left.channel) ?? 99) - (channelOrder.get(right.channel) ?? 99))
    }))
    .sort((left, right) => new Date(right.generatedAt).getTime() - new Date(left.generatedAt).getTime());
}

function countFromDb(value: unknown) {
  return Number(value ?? 0);
}

async function ensureReferenceSourceCapacity(pool: Pool, brandId: string, excludedSourceId?: string) {
  const result = await pool.query(
    `select count(*) as count
     from source_urls
     where brand_id = $1
       and source_type = 'reference'
       and enabled = true
       and deleted_at is null
       and ($2::uuid is null or id <> $2::uuid)`,
    [brandId, excludedSourceId ?? null]
  );
  if (countFromDb(result.rows[0]?.count) >= maxReferenceSourceUrls) {
    throw new Error("source_reference_limit_exceeded");
  }
}

function optionalText(value: string | null | undefined) {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed.length > 0 ? trimmed : null;
}

function doneStatus(done: boolean, fallback: "needs_attention" | "pending" = "needs_attention") {
  return done ? "completed" : fallback;
}

function buildBrandUiStatus(row: any): BrandUiStatusDto {
  const brandProfileDone = Boolean(
    row.brand_name &&
    row.industry &&
    row.primary_customer &&
    row.description &&
    row.tone
  );
  const ownedSourceDone = countFromDb(row.owned_source_count) > 0;
  const referenceSourceDone = countFromDb(row.reference_source_count) > 0;
  const topicTableDone = countFromDb(row.topic_row_count) > 0;
  const contentInputDone = ownedSourceDone || referenceSourceDone || topicTableDone;
  const webflowDone = row.webflow_status === "connected" && countFromDb(row.webflow_mapping_valid_count) > 0;
  const autoApprovalPolicyDone = row.auto_approval_enabled !== null && row.auto_approval_enabled !== undefined;
  const instagramDone = row.instagram_status === "connected";
  const threadsDone = row.threads_status === "connected";
  const firstContentDone = countFromDb(row.content_output_count) > 0;

  const steps: BrandUiStatusDto["onboarding"]["steps"] = [
    {
      id: "brand-profile",
      title: "브랜드 정보",
      description: "브랜드명, 업종, 고객, 서비스 설명과 톤앤매너를 입력합니다.",
      actionLabel: "설정",
      path: "/brand-settings",
      status: doneStatus(brandProfileDone)
    },
    {
      id: "owned-url",
      title: "자사 URL",
      description: "홈페이지, 상품 페이지, FAQ 등 브랜드 근거 URL을 등록합니다.",
      actionLabel: "소스",
      path: "/sources",
      status: ownedSourceDone ? "completed" : contentInputDone ? "pending" : "needs_attention"
    },
    {
      id: "reference-url",
      title: "참고 URL",
      description: "외부 사례와 업종 참고 URL을 콘텐츠 참고 자료로 준비합니다.",
      actionLabel: "소스",
      path: "/sources",
      status: doneStatus(referenceSourceDone, "pending")
    },
    {
      id: "topic-table",
      title: "주제표",
      description: "CSV/Excel 주제표를 업로드해 생성 후보를 준비합니다.",
      actionLabel: "주제표",
      path: "/sources",
      status: doneStatus(topicTableDone, "pending")
    },
    {
      id: "webflow",
      title: "Webflow 연결",
      description: "사이트, 컬렉션, 필드 매핑 정보를 저장합니다.",
      actionLabel: "채널",
      path: "/channels",
      status: doneStatus(webflowDone, "pending")
    },
    {
      id: "auto-approval-policy",
      title: "자동 승인 정책",
      description: "브랜드 설정에서 전체 자동 승인 on/off 정책을 확인합니다.",
      actionLabel: "설정",
      path: "/brand-settings",
      status: doneStatus(autoApprovalPolicyDone)
    },
    {
      id: "instagram",
      title: "Instagram 연결",
      description: "정방형 카드뉴스 업로드 권한을 확인합니다.",
      actionLabel: "확인",
      path: "/channels",
      status: doneStatus(instagramDone)
    },
    {
      id: "threads",
      title: "Threads 연결",
      description: "계정 토큰과 텍스트 게시 권한을 확인합니다.",
      actionLabel: "연결",
      path: "/channels",
      status: doneStatus(threadsDone, "pending")
    },
    {
      id: "first-content",
      title: "첫 콘텐츠 생성",
      description: "주제표와 소스 URL을 바탕으로 첫 콘텐츠를 생성합니다.",
      actionLabel: "생성 요청",
      path: "/publish-queue",
      status: doneStatus(firstContentDone, "pending")
    }
  ];
  const completedCount = steps.filter((step) => step.status === "completed").length;
  const totalCount = steps.length;
  const remainingCount = steps.filter((step) => step.status === "needs_attention").length;

  return {
    brandId: row.brand_id,
    brandName: row.brand_name,
    lastGeneratedAt: toIso(row.last_generated_at),
    navigation: {
      onboardingRemaining: remainingCount,
      contentReview: countFromDb(row.content_review_count),
      publishIssues: countFromDb(row.publish_issue_count),
      channelIssues: countFromDb(row.channel_issue_count)
    },
    onboarding: {
      completedCount,
      totalCount,
      remainingCount,
      steps
    }
  };
}


interface RepositoryOpenAiOptions {
  enabled?: boolean;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
}

interface RepositoryImageGenerationOptions {
  enabled?: boolean;
  apiKey?: string;
  model?: string;
  size?: string;
  quality?: string;
  outputFormat?: "png" | "webp" | "jpeg";
  moderation?: "low" | "auto";
  storageDir?: string;
  publicBaseUrl?: string | null;
  blobReadWriteToken?: string;
  timeoutMs?: number;
}

interface RepositoryInstagramPublishOptions {
  enabled?: boolean;
}

interface RepositoryOptions {
  openAi?: RepositoryOpenAiOptions;
  imageGeneration?: RepositoryImageGenerationOptions;
  instagramPublish?: RepositoryInstagramPublishOptions;
  generateMasterDraft?: typeof generateMasterDraftWithOpenAI;
  generateInstagramCardImages?: typeof generateInstagramCardImagesWithOpenAI;
  writeInstagramImageArtifact?: typeof writeInstagramImageArtifact;
  writeInstagramBlobImageArtifact?: typeof writeInstagramBlobImageArtifact;
  fetchInstagramImageManifest?: typeof fetchInstagramImageManifest;
  publishInstagramCarousel?: typeof publishInstagramCarouselWithMeta;
}

function positiveMilliseconds(value: unknown, fallback: number) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function imageModeration(value: unknown): "low" | "auto" | undefined {
  return value === "low" || value === "auto" ? value : undefined;
}

function resolveOpenAiOptions(options?: RepositoryOptions) {
  const configuredTimeout = positiveMilliseconds(process.env.OPENAI_REQUEST_TIMEOUT_MS, 30000);
  return {
    enabled: options?.openAi?.enabled ?? process.env.OPENAI_LLM_ENABLED === "true",
    apiKey: options?.openAi?.apiKey ?? process.env.OPENAI_API_KEY ?? "",
    model: options?.openAi?.model ?? process.env.OPENAI_MODEL ?? "gpt-5.4-mini",
    timeoutMs: options?.openAi?.timeoutMs ?? configuredTimeout
  };
}

function resolveImageGenerationOptions(options?: RepositoryOptions) {
  const configuredTimeout = positiveMilliseconds(
    process.env.OPENAI_IMAGE_REQUEST_TIMEOUT_MS ?? process.env.OPENAI_REQUEST_TIMEOUT_MS,
    500000
  );
  return {
    enabled: options?.imageGeneration?.enabled ?? process.env.OPENAI_IMAGE_GENERATION_ENABLED === "true",
    apiKey: options?.imageGeneration?.apiKey ?? process.env.OPENAI_API_KEY ?? "",
    model: options?.imageGeneration?.model ?? process.env.OPENAI_IMAGE_MODEL ?? "gpt-image-2",
    size: options?.imageGeneration?.size ?? process.env.OPENAI_IMAGE_SIZE ?? "768x768",
    quality: options?.imageGeneration?.quality ?? process.env.OPENAI_IMAGE_QUALITY ?? "low",
    outputFormat: options?.imageGeneration?.outputFormat ?? (process.env.OPENAI_IMAGE_FORMAT as "png" | "webp" | "jpeg" | undefined) ?? "png",
    moderation: options?.imageGeneration?.moderation ?? imageModeration(process.env.OPENAI_IMAGE_MODERATION),
    storageDir: options?.imageGeneration?.storageDir ?? process.env.GENERATED_ASSET_DIR ?? "storage",
    publicBaseUrl: options?.imageGeneration?.publicBaseUrl ?? process.env.PUBLIC_ASSET_BASE_URL ?? null,
    blobReadWriteToken: options?.imageGeneration?.blobReadWriteToken ?? process.env.BLOB_READ_WRITE_TOKEN ?? "",
    timeoutMs: options?.imageGeneration?.timeoutMs ?? configuredTimeout
  };
}

function resolveInstagramPublishOptions(options?: RepositoryOptions) {
  return {
    enabled: options?.instagramPublish?.enabled ?? process.env.INSTAGRAM_PUBLISH_ENABLED === "true"
  };
}

function extractManifestImageUrls(manifest: unknown) {
  const record = typeof manifest === "object" && manifest !== null && !Array.isArray(manifest) ? manifest as Record<string, unknown> : {};
  const images = Array.isArray(record.images) ? record.images : [];
  return images
    .map((image) => typeof image === "object" && image !== null && !Array.isArray(image) ? (image as Record<string, unknown>).publicUrl : null)
    .filter((url): url is string => typeof url === "string" && url.length > 0);
}

async function fetchInstagramImageManifest(manifestUrl: string, fetchImpl = fetch) {
  const response = await fetchImpl(manifestUrl);
  if (!response.ok) throw new Error(`instagram_manifest_fetch_failed:${response.status}`);
  return response.json() as Promise<Record<string, unknown>>;
}

export function createRepository(pool: Pool, options: RepositoryOptions = {}): ApiRepository {
  const openAi = resolveOpenAiOptions(options);
  const imageGeneration = resolveImageGenerationOptions(options);
  const instagramPublish = resolveInstagramPublishOptions(options);
  const generateMasterDraft = options.generateMasterDraft ?? generateMasterDraftWithOpenAI;
  const generateInstagramCardImages = options.generateInstagramCardImages ?? generateInstagramCardImagesWithOpenAI;
  const writeInstagramArtifact = options.writeInstagramImageArtifact ?? writeInstagramImageArtifact;
  const writeInstagramBlobArtifact = options.writeInstagramBlobImageArtifact ?? writeInstagramBlobImageArtifact;
  const fetchInstagramManifest = options.fetchInstagramImageManifest ?? fetchInstagramImageManifest;
  const publishInstagramCarousel = options.publishInstagramCarousel ?? publishInstagramCarouselWithMeta;

  async function schedulePublishQueueItemNow(queueId: string) {
    const scheduledFor = new Date();
    return pool.query(
      `update publish_queue
       set status = 'scheduled',
           slot_date = $2::timestamptz::date,
           slot_number = null,
           scheduled_for = $2,
           updated_at = now()
       where id = $1 and status = 'queued'
       returning id`,
      [queueId, scheduledFor]
    );
  }

  async function markPublishQueueFailed(queueId: string, message: string) {
    await pool.query(
      `update publish_queue
       set status = 'failed',
           failed_at = now(),
           last_error = $2,
           updated_at = now()
       where id = $1 and status not in ('published', 'cancelled')`,
      [queueId, message]
    );
  }

  async function publishQueueItemInternal(queueId: string) {
    const result = await pool.query(
      `select pq.id, pq.workspace_id, pq.brand_id, pq.channel, pq.channel_output_id, co.output_json,
              sa.public_url as rendered_manifest_url,
              bc.external_account_id,
              cc.encrypted_payload,
              count(pa.id) as attempt_count
       from publish_queue pq
       join channel_outputs co on co.id = pq.channel_output_id
       left join storage_artifacts sa on sa.id = co.rendered_artifact_id
       left join brand_channels bc on bc.brand_id = pq.brand_id and bc.channel = pq.channel and bc.deleted_at is null
       left join channel_credentials cc on cc.brand_channel_id = bc.id and cc.status = 'active' and cc.revoked_at is null
       left join publish_attempts pa on pa.publish_queue_id = pq.id
       where pq.id = $1 and pq.status = 'scheduled'
       group by pq.id, pq.workspace_id, pq.brand_id, pq.channel, pq.channel_output_id, co.output_json,
                sa.public_url, bc.external_account_id, cc.encrypted_payload`,
      [queueId]
    );
    if (!result.rowCount) throw new Error("publish_queue_not_publishable");
    const queue = result.rows[0];
    const attemptNumber = Number(queue.attempt_count) + 1;
    let externalPostId = `mock_${queue.channel_output_id}`;
    let publishedUrl: string | null = mockPublishedUrl(queue.channel, queue.channel_output_id);
    let requestMetadata: Record<string, unknown> = { mode: "mock", channel: queue.channel };
    let responseMetadata: Record<string, unknown> = { publishedUrl };

    if (queue.channel === "instagram" && instagramPublish.enabled) {
      if (!queue.rendered_manifest_url) throw new Error("instagram_rendered_manifest_required");
      if (!queue.external_account_id) throw new Error("instagram_business_account_id_required");
      if (!queue.encrypted_payload) throw new Error("instagram_access_token_required");
      const manifest = await fetchInstagramManifest(queue.rendered_manifest_url);
      const imageUrls = extractManifestImageUrls(manifest);
      if (imageUrls.length === 0) throw new Error("instagram_rendered_images_required");
      const caption = typeof queue.output_json?.caption === "string" ? queue.output_json.caption : "";
      const publishResult = await publishInstagramCarousel({
        accessToken: decryptCredential(queue.encrypted_payload),
        instagramBusinessAccountId: queue.external_account_id,
        imageUrls,
        caption
      });
      externalPostId = publishResult.externalPostId;
      publishedUrl = publishResult.publishedUrl;
      requestMetadata = {
        mode: "meta_graph",
        channel: queue.channel,
        manifestUrl: queue.rendered_manifest_url,
        imageCount: imageUrls.length
      };
      responseMetadata = { publishedUrl, externalPostId };
    }

    await pool.query(
      `insert into publish_attempts (
         workspace_id, brand_id, publish_queue_id, attempt_number, status,
         request_metadata, response_metadata, external_post_id, external_url, finished_at
       )
       values ($1, $2, $3, $4, 'succeeded', $5, $6, $7, $8, now())`,
      [
        queue.workspace_id,
        queue.brand_id,
        queue.id,
        attemptNumber,
        JSON.stringify(requestMetadata),
        JSON.stringify(responseMetadata),
        externalPostId,
        publishedUrl
      ]
    );
    const updated = await pool.query(
      `update publish_queue
       set status = 'published',
           published_at = now(),
           last_error = null
       where id = $1
       returning id, status`,
      [queueId]
    );
    await pool.query(
      `update brand_channels
       set last_published_at = now(), status = 'connected', last_error = null
       where brand_id = $1 and channel = $2`,
      [queue.brand_id, queue.channel]
    );
    return { id: updated.rows[0].id, status: updated.rows[0].status, publishedUrl };
  }

  async function scheduleAndPublishAutoQueue(queueId: string) {
    try {
      await schedulePublishQueueItemNow(queueId);
      await publishQueueItemInternal(queueId);
    } catch (error) {
      const message = error instanceof Error ? error.message : "auto_publish_failed";
      await markPublishQueueFailed(queueId, message).catch(() => undefined);
    }
  }

  return {
    async health() {
      await pool.query("select 1");
      return { database: "ok" };
    },

    async getBrandUiStatus(brandId) {
      const result = await pool.query(
        `select b.id as brand_id,
                b.name as brand_name,
                bp.industry,
                bp.primary_customer,
                bp.description,
                bp.tone,
                bp.default_cta,
                bp.main_link,
                bp.auto_approval_enabled,
                (select count(*) from source_urls su where su.brand_id = b.id and su.source_type = 'owned' and su.enabled = true and su.deleted_at is null) as owned_source_count,
                (select count(*) from source_urls su where su.brand_id = b.id and su.source_type = 'reference' and su.enabled = true and su.deleted_at is null) as reference_source_count,
                (select count(*) from topic_rows tr where tr.brand_id = b.id and tr.status in ('uploaded', 'queued', 'used')) as topic_row_count,
                coalesce((select bc.status from brand_channels bc where bc.brand_id = b.id and bc.channel = 'instagram' and bc.deleted_at is null limit 1), 'not_connected') as instagram_status,
                coalesce((select bc.status from brand_channels bc where bc.brand_id = b.id and bc.channel = 'threads' and bc.deleted_at is null limit 1), 'not_connected') as threads_status,
                coalesce((select bc.status from brand_channels bc where bc.brand_id = b.id and bc.channel = 'webflow' and bc.deleted_at is null limit 1), 'not_connected') as webflow_status,
                (select count(*)
                 from webflow_mappings wm
                 join brand_channels bc on bc.id = wm.brand_channel_id and bc.deleted_at is null
                 where wm.brand_id = b.id and bc.channel = 'webflow' and wm.status = 'valid') as webflow_mapping_valid_count,
                (select count(*) from channel_outputs co where co.brand_id = b.id) as content_output_count,
                (select count(*) from channel_outputs co where co.brand_id = b.id and co.status in ('pending_review', 'auto_approval_blocked', 'regenerating')) as content_review_count,
                (select count(*) from publish_queue pq where pq.brand_id = b.id and pq.status = 'failed') as publish_issue_count,
                (select count(*) from brand_channels bc where bc.brand_id = b.id and bc.deleted_at is null and bc.status != 'connected') as channel_issue_count,
                (select max(co.generated_at) from channel_outputs co where co.brand_id = b.id) as last_generated_at
         from brands b
         left join brand_profiles bp on bp.brand_id = b.id
         where b.id = $1 and b.deleted_at is null`,
        [brandId]
      );
      if (!result.rowCount) throw new Error("brand_ui_status_not_found");
      return buildBrandUiStatus(result.rows[0]);
    },

    async getBrandProfile(brandId) {
      const result = await pool.query(
        `select bp.id as profile_id, b.id as brand_id, b.name as brand_name, bp.industry, bp.primary_customer,
                bp.description, bp.tone, bp.default_cta, bp.main_link, bp.auto_approval_enabled
         from brands b
         join brand_profiles bp on bp.brand_id = b.id
         where b.id = $1 and b.deleted_at is null`,
        [brandId]
      );
      if (!result.rowCount) throw new Error("brand_profile_not_found");
      return mapProfile(result.rows[0]);
    },

    async updateBrandProfile(brandId, input: BrandProfileInput) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        if (input.name !== undefined) {
          await client.query("update brands set name = $2 where id = $1", [brandId, input.name]);
        }
        await client.query(
          `update brand_profiles
           set industry = coalesce($2, industry),
               primary_customer = coalesce($3, primary_customer),
               description = coalesce($4, description),
               tone = coalesce($5, tone),
               default_cta = coalesce($6, default_cta),
               main_link = coalesce($7, main_link),
               auto_approval_enabled = coalesce($8, auto_approval_enabled)
           where brand_id = $1`,
          [
            brandId,
            input.industry,
            input.primaryCustomer,
            input.description,
            input.tone,
            input.defaultCta,
            input.mainLink,
            input.autoApprovalEnabled
          ]
        );
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
      return this.getBrandProfile(brandId);
    },

    async listSources(brandId) {
      const result = await pool.query(
        `select id, brand_id, source_type, url, title, status, enabled, last_crawled_at, last_error
         from source_urls
         where brand_id = $1 and deleted_at is null
         order by created_at desc`,
        [brandId]
      );
      return result.rows.map(mapSource);
    },

    async listSourceSnapshots(brandId) {
      const result = await pool.query(
        `select ss.id,
                ss.source_url_id,
                ss.source_content_item_id,
                su.source_type,
                coalesce(sci.content_url, su.url) as url,
                coalesce(ss.extracted_title, sci.title, su.title) as title,
                ss.status,
                ss.fetched_at,
                ss.summary,
                ss.error_message
         from source_snapshots ss
         join source_urls su on su.id = ss.source_url_id
         left join source_content_items sci on sci.id = ss.source_content_item_id and sci.deleted_at is null
         where ss.brand_id = $1
           and su.deleted_at is null
           and ss.source_content_item_id is not null
           and sci.id is not null
         order by ss.fetched_at desc
         limit 100`,
        [brandId]
      );
      return result.rows.map(mapSourceSnapshot);
    },

    async createSource(brandId, input: SourceInput) {
      const normalizedUrl = normalizeSourceUrl(input.url);
      const brand = await pool.query("select workspace_id from brands where id = $1", [brandId]);
      if (!brand.rowCount) throw new Error("brand_not_found");
      if (input.sourceType === "reference") {
        await ensureReferenceSourceCapacity(pool, brandId);
      }

      const result = await pool.query(
        `insert into source_urls (workspace_id, brand_id, source_type, url, url_hash, domain, status)
         values ($1, $2, $3, $4, $5, $6, 'active')
         returning id, brand_id, source_type, url, title, status, enabled, last_crawled_at, last_error`,
        [brand.rows[0].workspace_id, brandId, input.sourceType, normalizedUrl, urlHash(normalizedUrl), normalizeDomain(normalizedUrl)]
      );
      return mapSource(result.rows[0]);
    },

    async updateSource(sourceId, input: SourceUpdateInput) {
      if (!input.sourceType && !input.url?.trim()) throw new Error("source_update_required");
      const trimmedUrl = input.url?.trim();
      const normalizedUrl = trimmedUrl ? normalizeSourceUrl(trimmedUrl) : null;
      if (input.sourceType === "reference") {
        const source = await pool.query("select brand_id from source_urls where id = $1", [sourceId]);
        if (!source.rowCount) throw new Error("source_not_found");
        await ensureReferenceSourceCapacity(pool, source.rows[0].brand_id, sourceId);
      }
      const result = await pool.query(
        `update source_urls
         set source_type = coalesce($2, source_type),
             url = coalesce($3, url),
             url_hash = case when $3 is null then url_hash else $4 end,
             domain = case when $3 is null then domain else $5 end,
             status = 'active',
             last_crawled_at = case when $3 is null then last_crawled_at else null end,
             last_error = null,
             deleted_at = null
         where id = $1
         returning id, brand_id, source_type, url, title, status, enabled, last_crawled_at, last_error`,
        [sourceId, input.sourceType ?? null, normalizedUrl, normalizedUrl ? urlHash(normalizedUrl) : null, normalizedUrl ? normalizeDomain(normalizedUrl) : null]
      );
      if (!result.rowCount) throw new Error("source_not_found");
      return mapSource(result.rows[0]);
    },

    async deleteSource(sourceId) {
      const result = await pool.query(
        `update source_urls
         set deleted_at = now(),
             enabled = false,
             status = 'disabled'
         where id = $1 and deleted_at is null
         returning id`,
        [sourceId]
      );
      if (!result.rowCount) throw new Error("source_not_found");
      return { id: result.rows[0].id };
    },

    async listChannels(brandId) {
      const result = await pool.query(
        `select channel, status, account_label, last_healthy_at, last_published_at, last_error
         from brand_channels
         where brand_id = $1 and deleted_at is null
         order by case channel when 'instagram' then 1 when 'threads' then 2 when 'webflow' then 3 else 4 end`,
        [brandId]
      );
      return result.rows.map(mapChannel);
    },

    async getChannelConnectionRequest(brandId) {
      const result = await pool.query(
        `select id,
                brand_id,
                status,
                instagram_handle,
                instagram_profile_url,
                facebook_page_url,
                meta_business_name,
                threads_profile_url,
                webflow_site_url,
                contact_name,
                contact_email,
                has_admin_access,
                request_note,
                submitted_at,
                updated_at
         from channel_connection_requests
         where brand_id = $1`,
        [brandId]
      );
      return mapChannelConnectionRequest(result.rows[0] ?? null, brandId);
    },

    async updateChannelConnectionRequest(brandId, input: ChannelConnectionRequestInput) {
      const brand = await pool.query("select workspace_id from brands where id = $1 and deleted_at is null", [brandId]);
      if (!brand.rowCount) throw new Error("brand_not_found");

      const status = input.submit ? "submitted" : "draft";
      const result = await pool.query(
        `insert into channel_connection_requests (
           workspace_id,
           brand_id,
           instagram_handle,
           instagram_profile_url,
           facebook_page_url,
           meta_business_name,
           threads_profile_url,
           webflow_site_url,
           contact_name,
           contact_email,
           has_admin_access,
           request_note,
           status,
           submitted_at
         )
         values (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
           case when $13 = 'submitted' then now() else null end
         )
         on conflict (brand_id)
         do update set
           instagram_handle = excluded.instagram_handle,
           instagram_profile_url = excluded.instagram_profile_url,
           facebook_page_url = excluded.facebook_page_url,
           meta_business_name = excluded.meta_business_name,
           threads_profile_url = excluded.threads_profile_url,
           webflow_site_url = excluded.webflow_site_url,
           contact_name = excluded.contact_name,
           contact_email = excluded.contact_email,
           has_admin_access = excluded.has_admin_access,
           request_note = excluded.request_note,
           status = excluded.status,
           submitted_at = case
             when excluded.status = 'submitted' then coalesce(channel_connection_requests.submitted_at, now())
             else channel_connection_requests.submitted_at
           end
         returning id,
                   brand_id,
                   status,
                   instagram_handle,
                   instagram_profile_url,
                   facebook_page_url,
                   meta_business_name,
                   threads_profile_url,
                   webflow_site_url,
                   contact_name,
                   contact_email,
                   has_admin_access,
                   request_note,
                   submitted_at,
                   updated_at`,
        [
          brand.rows[0].workspace_id,
          brandId,
          optionalText(input.instagramHandle),
          optionalText(input.instagramProfileUrl),
          optionalText(input.facebookPageUrl),
          optionalText(input.metaBusinessName),
          optionalText(input.threadsProfileUrl),
          optionalText(input.webflowSiteUrl),
          optionalText(input.contactName),
          optionalText(input.contactEmail),
          input.hasAdminAccess ?? false,
          optionalText(input.requestNote),
          status
        ]
      );
      return mapChannelConnectionRequest(result.rows[0], brandId);
    },

    async saveChannelCredentials(brandId, channel: Channel, input: CredentialInput) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const connectionStatus = input.connectionStatus ?? "needs_attention";
        const lastError = connectionStatus === "connected" ? null : "연결 확인이 필요합니다.";
        const channelResult = await client.query(
          `select id, workspace_id from brand_channels where brand_id = $1 and channel = $2 and deleted_at is null`,
          [brandId, channel]
        );
        if (!channelResult.rowCount) throw new Error("channel_not_found");

        const brandChannel = channelResult.rows[0];
        await client.query(
          `update channel_credentials
           set status = 'revoked', revoked_at = now()
           where brand_channel_id = $1 and revoked_at is null`,
          [brandChannel.id]
        );
        await client.query(
          `insert into channel_credentials (
             workspace_id, brand_id, brand_channel_id, provider, credential_type, encrypted_payload,
             masked_display, scopes, expires_at, status
           )
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active')`,
          [
            brandChannel.workspace_id,
            brandId,
            brandChannel.id,
            input.provider ?? (channel === "webflow" ? "webflow" : "meta"),
            input.credentialType ?? (channel === "webflow" ? "api_token" : "oauth"),
            encryptCredential(input.secretValue),
            input.maskedDisplay ?? null,
            input.scopes ?? [],
            input.expiresAt ?? null
          ]
        );
        await client.query(
          `update brand_channels
           set status = $5,
               account_label = coalesce($3, account_label),
               external_account_id = coalesce($4, external_account_id),
               last_error = $6,
               last_healthy_at = case when $5 = 'connected' then now() else last_healthy_at end
           where brand_id = $1 and channel = $2`,
          [brandId, channel, input.accountLabel ?? null, input.externalAccountId ?? null, connectionStatus, lastError]
        );
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
      const channels = await this.listChannels(brandId);
      return channels.find((item) => item.channel === channel)!;
    },

    async checkChannel(brandId, channel: Channel) {
      let status = "connected";
      let lastError: string | null = null;
      if (channel === "webflow") {
        const mapping = await pool.query(
          `select wm.status
           from webflow_mappings wm
           join brand_channels bc on bc.id = wm.brand_channel_id
           where bc.brand_id = $1 and bc.channel = 'webflow'`,
          [brandId]
        );
        status = mapping.rowCount && mapping.rows[0].status === "valid" ? "connected" : "mapping_required";
        lastError = status === "connected" ? null : "Webflow 필드 매핑 검증이 필요합니다.";
      }
      const result = await pool.query(
        `update brand_channels
         set status = $3, last_healthy_at = now(), last_error = $4
         where brand_id = $1 and channel = $2
         returning channel, status, account_label, last_healthy_at, last_published_at, last_error`,
        [brandId, channel, status, lastError]
      );
      if (!result.rowCount) throw new Error("channel_not_found");
      return mapChannel(result.rows[0]);
    },

    async saveWebflowMapping(brandId, input: WebflowMappingInput) {
      const channel = await pool.query(
        `select id, workspace_id from brand_channels where brand_id = $1 and channel = 'webflow' and deleted_at is null`,
        [brandId]
      );
      if (!channel.rowCount) throw new Error("channel_not_found");
      const result = await pool.query(
        `insert into webflow_mappings (workspace_id, brand_id, brand_channel_id, site_id, collection_id, field_map, status)
         values ($1, $2, $3, $4, $5, $6, 'not_checked')
         on conflict (brand_channel_id)
         do update set site_id = excluded.site_id, collection_id = excluded.collection_id, field_map = excluded.field_map, status = 'not_checked'
         returning site_id, collection_id, field_map, status, last_validated_at, last_error`,
        [channel.rows[0].workspace_id, brandId, channel.rows[0].id, input.siteId, input.collectionId, JSON.stringify(input.fieldMap)]
      );
      return {
        siteId: result.rows[0].site_id,
        collectionId: result.rows[0].collection_id,
        fieldMap: result.rows[0].field_map,
        status: result.rows[0].status,
        lastValidatedAt: toIso(result.rows[0].last_validated_at),
        lastError: result.rows[0].last_error
      };
    },

    async listContentOutputs(brandId) {
      const result = await pool.query(
        `select id, master_draft_id as content_id, title, channel, status, preview_title, preview_body, source_summary, block_reasons, generated_at
         from channel_outputs
         where brand_id = $1
         order by generated_at desc`,
        [brandId]
      );
      return result.rows.map((row): ContentOutputDto => ({
        id: row.id,
        contentId: row.content_id,
        title: row.title,
        channel: row.channel,
        status: row.status,
        previewTitle: row.preview_title,
        previewBody: row.preview_body,
        sourceSummary: row.source_summary,
        blockReasons: row.block_reasons ?? [],
        generatedAt: toIso(row.generated_at)!
      }));
    },

    async reviewContentOutput(outputId, action, reason) {
      const status = action === "approve" ? "approved" : action === "reject" ? "rejected" : "regenerating";
      const client = await pool.connect();
      try {
        await client.query("begin");
        const result = await client.query(
          `with updated as (
             update channel_outputs
             set status = $2,
                 approved_at = case when $2 = 'approved' then now() else approved_at end,
                 rejected_at = case when $2 = 'rejected' then now() else rejected_at end
             where id = $1
             returning id, status, workspace_id, brand_id, channel
           )
           select updated.*, bc.id as brand_channel_id
           from updated
           join brand_channels bc on bc.brand_id = updated.brand_id and bc.channel = updated.channel and bc.deleted_at is null`,
          [outputId, status]
        );
        if (!result.rowCount) throw new Error("content_output_not_found");
        const output = result.rows[0];
        await client.query(
          `insert into review_events (workspace_id, brand_id, channel_output_id, actor_type, event_type, reason)
           values ($1, $2, $3, 'user', $4, $5)`,
          [output.workspace_id, output.brand_id, outputId, action === "approve" ? "approved" : action === "reject" ? "rejected" : "regenerate_requested", reason ?? null]
        );
        if (action === "approve") {
          await client.query(
            `insert into publish_queue (
               workspace_id, brand_id, channel_output_id, brand_channel_id, channel, approval_type, idempotency_key
             )
             values ($1, $2, $3, $4, $5, 'manual', $6)
             on conflict (channel_output_id) do nothing`,
            [output.workspace_id, output.brand_id, outputId, output.brand_channel_id, output.channel, `manual:${outputId}`]
          );
        }
        await client.query("commit");
        return { id: output.id, status: output.status };
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },

    async listPublishQueue(brandId) {
      const result = await pool.query(
        `select pq.id,
                co.title,
                pq.channel,
                pq.status,
                pq.approval_type,
                pq.scheduled_for,
                pq.last_error,
                pq.queued_at,
                tr.topic_title,
                tr.topic_angle,
                tr.reference_url,
                co.source_summary,
                source_refs.source_urls
         from publish_queue pq
         join channel_outputs co on co.id = pq.channel_output_id
         left join content_topics ct on ct.id = co.content_topic_id
         left join topic_rows tr on tr.id = ct.topic_row_id
         left join lateral (
           select coalesce(array_agg(distinct coalesce(sci.content_url, su.url) order by coalesce(sci.content_url, su.url)), '{}'::text[]) as source_urls
           from jsonb_array_elements_text(
             case
               when ct.source_context ? 'sourceSnapshotId' then jsonb_build_array(ct.source_context ->> 'sourceSnapshotId')
               else coalesce(ct.source_context -> 'sourceSnapshotIds', '[]'::jsonb)
             end
           ) snapshot_ref(id)
           join source_snapshots ss on ss.id = snapshot_ref.id::uuid
           join source_urls su on su.id = ss.source_url_id
           left join source_content_items sci on sci.id = ss.source_content_item_id and sci.deleted_at is null
           where ss.source_content_item_id is null or sci.id is not null
         ) source_refs on true
         where pq.brand_id = $1
         order by pq.scheduled_for nulls last, pq.queued_at desc`,
        [brandId]
      );
      const waitingResult = await pool.query(
        `select ('topic:' || ct.id::text) as id,
                ct.title,
                'instagram'::text as channel,
                'empty'::text as status,
                'empty'::text as approval_type,
                null::timestamptz as scheduled_for,
                ct.error_message as last_error,
                ct.selected_at as queued_at,
                tr.topic_title,
                tr.topic_angle,
                tr.reference_url,
                null::text as source_summary,
                source_refs.source_urls
         from content_topics ct
         left join topic_rows tr on tr.id = ct.topic_row_id
         left join lateral (
           select coalesce(array_agg(distinct coalesce(sci.content_url, su.url) order by coalesce(sci.content_url, su.url)), '{}'::text[]) as source_urls
           from jsonb_array_elements_text(
             case
               when ct.source_context ? 'sourceSnapshotId' then jsonb_build_array(ct.source_context ->> 'sourceSnapshotId')
               else coalesce(ct.source_context -> 'sourceSnapshotIds', '[]'::jsonb)
             end
           ) snapshot_ref(id)
           join source_snapshots ss on ss.id = snapshot_ref.id::uuid
           join source_urls su on su.id = ss.source_url_id
           left join source_content_items sci on sci.id = ss.source_content_item_id and sci.deleted_at is null
           where ss.source_content_item_id is null or sci.id is not null
         ) source_refs on true
         where ct.brand_id = $1
           and ct.status = 'selected'
         order by ct.selected_at asc, ct.created_at asc`,
        [brandId]
      );
      return [...waitingResult.rows, ...result.rows].map((row): PublishQueueDto => ({
        id: row.id,
        title: row.title,
        channel: row.channel,
        status: row.status,
        approvalType: row.approval_type,
        scheduledFor: toIso(row.scheduled_for),
        lastError: row.last_error,
        sourceType: publishQueueSourceType(row),
        sourceLabel: publishQueueSourceLabel(row),
        sourceDetail: publishQueueSourceDetail(row),
        sourceUrls: publishQueueSourceUrls(row),
        queuedAt: toIso(row.queued_at)!
      }));
    },

    async listPublishResults(brandId) {
      const result = await pool.query(
        `select co.master_draft_id as content_id,
                co.title as content_title,
                co.generated_at,
                pq.id as queue_id,
                co.id as channel_output_id,
                pq.channel,
                pq.status,
                pq.published_at,
                pq.failed_at,
                pq.last_error,
                co.title as channel_title,
                co.preview_title,
                co.preview_body,
                co.output_json,
                co.source_summary,
                sa.public_url as artifact_public_url,
                tr.topic_title,
                tr.topic_angle,
                tr.reference_url,
                source_refs.source_urls,
                latest_attempt.external_post_id,
                latest_attempt.error_message as attempt_error_message
         from publish_queue pq
         join channel_outputs co on co.id = pq.channel_output_id
         left join storage_artifacts sa on sa.id = co.rendered_artifact_id
         left join content_topics ct on ct.id = co.content_topic_id
         left join topic_rows tr on tr.id = ct.topic_row_id
         left join lateral (
           select coalesce(array_agg(distinct coalesce(sci.content_url, su.url) order by coalesce(sci.content_url, su.url)), '{}'::text[]) as source_urls
           from jsonb_array_elements_text(
             case
               when ct.source_context ? 'sourceSnapshotId' then jsonb_build_array(ct.source_context ->> 'sourceSnapshotId')
               else coalesce(ct.source_context -> 'sourceSnapshotIds', '[]'::jsonb)
             end
           ) snapshot_ref(id)
           join source_snapshots ss on ss.id = snapshot_ref.id::uuid
           join source_urls su on su.id = ss.source_url_id
           left join source_content_items sci on sci.id = ss.source_content_item_id and sci.deleted_at is null
           where ss.source_content_item_id is null or sci.id is not null
         ) source_refs on true
         left join lateral (
           select pa.external_post_id, pa.error_message
           from publish_attempts pa
           where pa.publish_queue_id = pq.id
           order by pa.finished_at desc nulls last, pa.created_at desc
           limit 1
         ) latest_attempt on true
         where pq.brand_id = $1
         order by co.generated_at desc, co.master_draft_id, pq.channel`,
        [brandId]
      );
      return mapPublishResults(result.rows);
    },

    async downloadPublishedResults(brandId) {
      const result = await pool.query(
        `select pq.id,
                pq.channel,
                pq.published_at,
                co.title,
                co.preview_title,
                co.preview_body,
                co.source_summary,
                co.output_json,
                sa.public_url as artifact_public_url,
                sa.bucket as artifact_bucket,
                sa.path as artifact_path,
                latest_attempt.external_url
         from publish_queue pq
         join channel_outputs co on co.id = pq.channel_output_id
         left join storage_artifacts sa on sa.id = co.rendered_artifact_id
         left join lateral (
           select pa.external_url
           from publish_attempts pa
           where pa.publish_queue_id = pq.id and pa.status = 'succeeded'
           order by pa.finished_at desc nulls last, pa.created_at desc
           limit 1
         ) latest_attempt on true
         where pq.brand_id = $1 and pq.status = 'published'
         order by pq.published_at desc nulls last, pq.queued_at desc`,
        [brandId]
      );
      return buildPublishedResultsPackage(result.rows.map((row) => ({
        id: row.id,
        channel: row.channel,
        publishedAt: row.published_at,
        title: row.title,
        previewTitle: row.preview_title,
        previewBody: row.preview_body,
        sourceSummary: row.source_summary,
        outputJson: row.output_json,
        artifactPublicUrl: row.artifact_public_url,
        artifactBucket: row.artifact_bucket,
        artifactPath: row.artifact_path,
        externalUrl: row.external_url
      })), { storageDir: imageGeneration.storageDir });
    },

    async listTopicRows(brandId, status) {
      const result = await pool.query(
        `select id, topic_upload_id, row_number, status, topic_title, topic_angle,
                target_customer, region, season, reference_url, priority, notes,
                validation_errors, created_at, used_at
         from topic_rows
         where brand_id = $1
           and ($2::text is null or status = $2)
         order by
           case status
             when 'uploaded' then 1
             when 'queued' then 2
             when 'invalid' then 3
             when 'skipped' then 4
             when 'failed' then 5
             when 'used' then 6
             else 7
           end,
           priority desc,
           created_at asc,
           row_number asc`,
        [brandId, status ?? null]
      );
      return result.rows.map((row): TopicRowDto => ({
        id: row.id,
        uploadId: row.topic_upload_id,
        rowNumber: row.row_number,
        status: row.status,
        topicTitle: row.topic_title,
        topicAngle: row.topic_angle,
        targetCustomer: row.target_customer,
        region: row.region,
        season: row.season,
        referenceUrl: row.reference_url,
        priority: row.priority,
        notes: row.notes,
        validationErrors: row.validation_errors ?? [],
        createdAt: toIso(row.created_at)!,
        usedAt: toIso(row.used_at)
      }));
    },

    async crawlSources(brandId) {
      const sources = await pool.query(
        `select id, workspace_id, brand_id, url
         from source_urls
         where brand_id = $1
           and enabled = true
           and deleted_at is null
           and status != 'disabled'
         order by created_at asc`,
        [brandId]
      );
      let created = 0;
      let updated = 0;
      let failed = 0;
      for (const source of sources.rows) {
        await pool.query("update source_urls set status = 'crawling', last_error = null where id = $1", [source.id]);
        try {
          const seedSnapshot = await crawlSourceUrl(source.url);
          const discoveredUrls = discoverContentUrls(source.url, seedSnapshot.rawText);
          let sourceSuccessCount = 0;
          let sourceFailureCount = 0;

          for (const discoveredUrl of discoveredUrls) {
            let contentItemId: string | null = null;
            try {
              const snapshot = await crawlSourceUrl(discoveredUrl.url);
              if (!isLikelyContentPage(discoveredUrl.url, snapshot.rawText, snapshot)) {
                continue;
              }
              const contentItem = await pool.query(
                `insert into source_content_items (
                   workspace_id, brand_id, source_url_id, url_hash, content_url, canonical_url,
                   domain, discovery_method, link_text, status, first_discovered_at, last_seen_at
                 )
                 values ($1, $2, $3, $4, $5, null, $6, $7, $8, 'discovered', now(), now())
                 on conflict (brand_id, url_hash) where deleted_at is null
                 do update set source_url_id = excluded.source_url_id,
                               discovery_method = excluded.discovery_method,
                               link_text = coalesce(excluded.link_text, source_content_items.link_text),
                               last_seen_at = now(),
                               deleted_at = null,
                               updated_at = now()
                 returning id, content_url, latest_content_hash`,
                [
                  source.workspace_id,
                  source.brand_id,
                  source.id,
                  urlHash(discoveredUrl.url),
                  discoveredUrl.url,
                  normalizeDomain(discoveredUrl.url),
                  discoveredUrl.discoveryMethod,
                  discoveredUrl.linkText
                ]
              );
              contentItemId = contentItem.rows[0].id;
              if (!contentItemId) throw new Error("source_content_item_missing");
              const existingSnapshot = await pool.query(
                `select id
                 from source_snapshots
                 where source_content_item_id = $1
                   and content_hash = $2
                   and status = 'succeeded'
                   and nullif(extracted_text, '') is not null
                 limit 1`,
                [contentItemId, snapshot.contentHash]
              );
              const itemStatus = existingSnapshot.rowCount ? "unchanged" : "crawled";
              if (!existingSnapshot.rowCount) {
                const insertedSnapshot = await pool.query(
                  `insert into source_snapshots (
                     workspace_id, brand_id, source_url_id, source_content_item_id, status, http_status, content_hash,
                     raw_text, extracted_title, extracted_text, summary, metadata
                   )
                   values ($1, $2, $3, $4, 'succeeded', $5, $6, $7, $8, $9, $10, $11)
                   returning id`,
                  [
                    source.workspace_id,
                    source.brand_id,
                    source.id,
                    contentItemId,
                    snapshot.httpStatus,
                    snapshot.contentHash,
                    null,
                    snapshot.title,
                    snapshot.text,
                    snapshot.metaDescription || snapshot.text.slice(0, 500),
                    JSON.stringify({
                      crawler: "brand-pilot-api",
                      seedUrl: source.url,
                      contentUrl: discoveredUrl.url,
                      discoveryMethod: discoveredUrl.discoveryMethod,
                      metaDescription: snapshot.metaDescription,
                      canonicalUrl: snapshot.canonicalUrl
                    })
                  ]
                );
                const sourceSnapshotId = insertedSnapshot.rows[0]?.id;
                if (sourceSnapshotId) {
                  await enqueueSourceContentTopic(pool, {
                    workspaceId: source.workspace_id,
                    brandId: source.brand_id,
                    sourceContentItemId: contentItemId,
                    sourceSnapshotId,
                    contentUrl: discoveredUrl.url,
                    contentHash: snapshot.contentHash,
                    title: snapshot.title
                  });
                }
                created += 1;
              } else {
                await enqueueSourceContentTopic(pool, {
                  workspaceId: source.workspace_id,
                  brandId: source.brand_id,
                  sourceContentItemId: contentItemId,
                  sourceSnapshotId: existingSnapshot.rows[0].id,
                  contentUrl: discoveredUrl.url,
                  contentHash: snapshot.contentHash,
                  title: snapshot.title
                });
              }
              await pool.query(
                `update source_content_items
                 set canonical_url = coalesce($2, canonical_url),
                     title = coalesce($3, title),
                     status = $4,
                     last_crawled_at = now(),
                     last_error = null,
                     latest_content_hash = $5,
                     updated_at = now()
                 where id = $1`,
                [contentItemId, snapshot.canonicalUrl, snapshot.title, itemStatus, snapshot.contentHash]
              );
              sourceSuccessCount += 1;
              updated += 1;
            } catch (error) {
              const message = error instanceof Error ? error.message : "content_crawl_failed";
              await pool.query(
                `insert into source_snapshots (
                   workspace_id, brand_id, source_url_id, source_content_item_id, status, error_message, metadata
                 )
                 values ($1, $2, $3, $4, 'failed', $5, $6)`,
                [
                  source.workspace_id,
                  source.brand_id,
                  source.id,
                  contentItemId,
                  message,
                  JSON.stringify({
                    crawler: "brand-pilot-api",
                    seedUrl: source.url,
                    contentUrl: discoveredUrl.url,
                    discoveryMethod: discoveredUrl.discoveryMethod
                  })
                ]
              );
              if (contentItemId) {
                await pool.query(
                  `update source_content_items
                   set status = 'crawl_failed',
                       last_crawled_at = now(),
                       last_error = $2,
                       updated_at = now()
                   where id = $1`,
                  [contentItemId, message]
                );
              }
              sourceFailureCount += 1;
              failed += 1;
            }
          }

          if (sourceSuccessCount === 0 && sourceFailureCount === 0) {
            throw new Error("no_content_urls_discovered");
          }
          await pool.query(
            `update source_urls
             set title = coalesce($2, title),
                 meta_description = coalesce($3, meta_description),
                 status = case when $4::int > 0 and $5::int = 0 then 'crawl_failed' else 'crawled' end,
                 last_crawled_at = now(),
                 last_error = case when $4::int > 0 and $5::int = 0 then 'all_content_crawls_failed' else null end
             where id = $1`,
            [source.id, seedSnapshot.title, seedSnapshot.metaDescription, sourceFailureCount, sourceSuccessCount]
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : "crawl_failed";
          await pool.query(
            `insert into source_snapshots (workspace_id, brand_id, source_url_id, status, error_message, metadata)
             values ($1, $2, $3, 'failed', $4, $5)`,
            [source.workspace_id, source.brand_id, source.id, message, JSON.stringify({ crawler: "brand-pilot-api", seedUrl: source.url })]
          );
          await pool.query(
            `update source_urls
             set status = 'crawl_failed', last_crawled_at = now(), last_error = $2
             where id = $1`,
            [source.id, message]
          );
          failed += 1;
        }
      }
      await enqueueLatestSourceContentTopics(pool, brandId);
      return { processed: sources.rows.length, created, updated, failed };
    },

    async generateContent(brandId) {
      const client = await pool.connect();
      const autoQueueIds: string[] = [];
      try {
        await client.query("begin");
        const brandResult = await client.query(
          `select b.workspace_id, b.name as brand_name, bp.industry, bp.primary_customer,
                  bp.description, bp.tone, bp.default_cta, bp.auto_approval_enabled
           from brands b
           join brand_profiles bp on bp.brand_id = b.id
           where b.id = $1 and b.deleted_at is null`,
          [brandId]
        );
        if (!brandResult.rowCount) throw new Error("brand_not_found");
        const brand = brandResult.rows[0];
        const connectedChannelResult = await client.query(
          `select channel
           from brand_channels
           where brand_id = $1
             and status = 'connected'
             and enabled = true
             and deleted_at is null`,
          [brandId]
        );
        const connectedChannels = new Set<Channel>(
          connectedChannelResult.rows
            .map((row) => row.channel)
            .filter((channel): channel is Channel => channel === "instagram" || channel === "threads" || channel === "webflow")
        );
        if (connectedChannels.size === 0) {
          await client.query("commit");
          return { processed: 0, created: 0, updated: 0, failed: 0 };
        }
        const selectedTopicResult = await client.query(
          `select ct.id,
                  ct.topic_row_id,
                  ct.title,
                  ct.angle,
                  ct.source_context,
                  tr.topic_title,
                  tr.topic_angle,
                  tr.target_customer,
                  tr.region,
                  tr.season,
                  tr.reference_url,
                  tr.notes
           from content_topics ct
           left join topic_rows tr on tr.id = ct.topic_row_id
           where ct.brand_id = $1
             and ct.status = 'selected'
           order by ct.selected_at asc, ct.created_at asc
           limit 1
           for update of ct skip locked`,
          [brandId]
        );
        const selectedTopic = selectedTopicResult.rowCount ? selectedTopicResult.rows[0] : null;
        let topic: any | null = null;
        let sourceMaterials: { sourceType: "owned" | "reference"; contentUrl: string; content: string }[] = [];
        let sourceSnapshotIds: string[] = [];
        let sourceContext: Record<string, unknown>;
        let contentTopicId: string | null = selectedTopic?.id ?? null;
        if (selectedTopic) {
          sourceContext = sourceContextObject(selectedTopic.source_context);
          if (sourceContext.source === "topic_table") {
            topic = {
              id: selectedTopic.topic_row_id,
              topic_title: selectedTopic.topic_title ?? selectedTopic.title,
              topic_angle: selectedTopic.topic_angle ?? selectedTopic.angle,
              target_customer: selectedTopic.target_customer,
              region: selectedTopic.region,
              season: selectedTopic.season,
              reference_url: selectedTopic.reference_url,
              notes: selectedTopic.notes
            };
          } else if (sourceContext.source === "source_url") {
            const sourceSnapshotId = typeof sourceContext.sourceSnapshotId === "string" ? sourceContext.sourceSnapshotId : null;
            if (!sourceSnapshotId) {
              await client.query("update content_topics set status = 'failed', error_message = 'source_snapshot_missing', updated_at = now() where id = $1", [selectedTopic.id]);
              await client.query("commit");
              return { processed: 1, created: 0, updated: 0, failed: 1 };
            }
            const snapshotResult = await client.query(
              `select ss.id,
                      ss.source_content_item_id,
                      ss.content_hash,
                      ss.extracted_text as content,
                      su.source_type,
                      coalesce(sci.content_url, su.url) as content_url
               from source_snapshots ss
               join source_urls su on su.id = ss.source_url_id
               join source_content_items sci on sci.id = ss.source_content_item_id and sci.deleted_at is null
               where ss.id = $1
                 and ss.brand_id = $2
                 and ss.status = 'succeeded'
                 and nullif(ss.extracted_text, '') is not null
                 and su.deleted_at is null
                 and su.enabled = true
               limit 1`,
              [sourceSnapshotId, brandId]
            );
            const source = snapshotResult.rows[0];
            sourceMaterials = source ? [{
              sourceType: source.source_type,
              contentUrl: source.content_url,
              content: source.content
            }].filter((material) => (material.sourceType === "owned" || material.sourceType === "reference") && material.contentUrl) : [];
            if (sourceMaterials.length === 0) {
              await client.query("update content_topics set status = 'failed', error_message = 'source_snapshot_unavailable', updated_at = now() where id = $1", [selectedTopic.id]);
              await client.query("commit");
              return { processed: 1, created: 0, updated: 0, failed: 1 };
            }
            sourceSnapshotIds = [source.id];
            sourceContext = {
              source: "source_url",
              sourceContentItemId: source.source_content_item_id,
              sourceSnapshotId: source.id,
              contentUrl: source.content_url,
              contentHash: source.content_hash
            };
          }
          await client.query("update content_topics set status = 'generating', error_message = null, updated_at = now() where id = $1", [selectedTopic.id]);
        } else {
          const topicResult = await client.query(
            `select id, topic_title, topic_angle, target_customer, region, season, reference_url, notes
             from topic_rows
             where brand_id = $1 and status = 'uploaded'
             order by priority desc, created_at asc, row_number asc
             limit 1
             for update skip locked`,
            [brandId]
          );
          topic = topicResult.rowCount ? topicResult.rows[0] : null;
          if (topic) {
          sourceContext = {
            source: "topic_table",
            topicRowId: topic.id
          };
          } else {
          const snapshotResult = await client.query(
            `with latest_snapshots as (
             select distinct on (ss.source_content_item_id)
                    ss.id,
                    ss.source_content_item_id,
                    ss.content_hash,
                    ss.extracted_text as content,
                    ss.fetched_at,
                    su.source_type,
                    coalesce(sci.content_url, su.url) as content_url
             from source_snapshots ss
             join source_urls su on su.id = ss.source_url_id
             join source_content_items sci on sci.id = ss.source_content_item_id and sci.deleted_at is null
             where ss.brand_id = $1 and ss.status = 'succeeded'
               and ss.source_content_item_id is not null
               and nullif(ss.extracted_text, '') is not null
               and su.deleted_at is null
               and su.enabled = true
             order by ss.source_content_item_id, ss.fetched_at desc
           )
           select id, source_content_item_id, content_hash, source_type, content_url, content
           from latest_snapshots
           where content_url is not null
             and source_type in ('owned', 'reference')
             and not exists (
               select 1
               from content_topics ct
               where ct.brand_id = $1
                 and ct.status in ('generating', 'generated')
                 and (
                   (
                     ct.source_context ->> 'sourceContentItemId' = latest_snapshots.source_content_item_id::text
                     and ct.source_context ->> 'contentHash' = latest_snapshots.content_hash
                   )
                   or ct.source_context ->> 'sourceSnapshotId' = latest_snapshots.id::text
                   or (ct.source_context -> 'sourceSnapshotIds') ? latest_snapshots.id::text
                 )
             )
           order by fetched_at desc
           limit 1`,
            [brandId]
          );
          const source = snapshotResult.rows[0];
          if (!source) {
            await client.query("commit");
            return { processed: 0, created: 0, updated: 0, failed: 0 };
          }
          sourceMaterials = [{
            sourceType: source.source_type,
            contentUrl: source.content_url,
            content: source.content
          }].filter((material) => (material.sourceType === "owned" || material.sourceType === "reference") && material.contentUrl);
          if (sourceMaterials.length === 0) {
            await client.query("commit");
            return { processed: 0, created: 0, updated: 0, failed: 0 };
          }
          sourceSnapshotIds = [source.id];
          sourceContext = {
            source: "source_url",
            sourceContentItemId: source.source_content_item_id,
            sourceSnapshotId: source.id,
            contentUrl: source.content_url,
            contentHash: source.content_hash
          };
          }
        }
        const draftInput = {
          brandProfile: {
            name: brand.brand_name,
            industry: brand.industry,
            primaryCustomer: brand.primary_customer,
            serviceDescription: brand.description,
            tone: brand.tone
          },
          ...(topic
            ? {
                topicMaterial: {
                  topicTitle: topic.topic_title,
                  topicAngle: topic.topic_angle,
                  targetCustomer: topic.target_customer ?? null,
                  region: topic.region ?? null,
                  season: topic.season ?? null,
                  referenceUrl: topic.reference_url ?? null,
                  notes: topic.notes ?? null
                }
              }
            : {}),
          sourceMaterials
        };
        const draftPrompt = buildMasterDraftPrompt(draftInput);
        if (!contentTopicId) {
          const contentTopic = await client.query(
            `insert into content_topics (workspace_id, brand_id, topic_row_id, title, angle, status, source_context, generated_at)
             values ($1, $2, $3, $4, $5, 'generating', $6, now())
             returning id`,
            [
              brand.workspace_id,
              brandId,
              topic?.id ?? null,
              topic?.topic_title ?? "크롤링 소스 기반 콘텐츠",
              topic?.topic_angle ?? "source_url",
              JSON.stringify(sourceContext)
            ]
          );
          contentTopicId = contentTopic.rows[0].id;
        }
        if (!contentTopicId) throw new Error("content_topic_not_selected");
        const localRequestMetadata = {
          api: MASTER_DRAFT_PROMPT_SPEC.api,
          responseName: MASTER_DRAFT_PROMPT_SPEC.responseName,
          prompt: draftPrompt,
          schema: MASTER_DRAFT_PROMPT_SPEC.schema
        };
        let provider = "local";
        let model = "rule-based";
        let draft = buildMasterDraft(draftInput);
        let inputTokens = 0;
        let outputTokens = 0;
        let requestMetadata: Record<string, unknown> = localRequestMetadata;
        let responseMetadata: Record<string, unknown> = { draft };
        if (openAi.enabled && openAi.apiKey) {
          provider = "openai";
          model = openAi.model;
          try {
            const generated = await generateMasterDraft({
              apiKey: openAi.apiKey,
              model: openAi.model,
              timeoutMs: openAi.timeoutMs,
              input: draftInput
            });
            draft = generated.draft;
            inputTokens = generated.usage.inputTokens;
            outputTokens = generated.usage.outputTokens;
            requestMetadata = generated.requestMetadata;
            responseMetadata = generated.responseMetadata;
          } catch (error) {
            const message = error instanceof Error ? error.message : "openai_generation_failed";
            await client.query(
              `insert into llm_runs (
                 workspace_id, brand_id, content_topic_id, purpose, provider, model,
                 prompt_version, status, input_tokens, output_tokens, request_metadata, response_metadata, error_message, finished_at
               )
               values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now())`,
              [
                brand.workspace_id,
                brandId,
                contentTopicId,
                "master_draft",
                provider,
                model,
                MASTER_DRAFT_PROMPT_SPEC.id,
                "failed",
                0,
                0,
                JSON.stringify(localRequestMetadata),
                JSON.stringify({}),
                message
              ]
            );
            provider = "local";
            model = "rule-based";
            inputTokens = 0;
            outputTokens = 0;
            requestMetadata = localRequestMetadata;
            responseMetadata = { draft, fallbackFrom: "openai_failure", errorMessage: message };
          }
        }
        if (topic) {
          await client.query("update topic_rows set status = 'used', used_at = now() where id = $1", [topic.id]);
        }
        await client.query("update content_topics set status = 'generated', generated_at = now(), error_message = null, updated_at = now() where id = $1", [contentTopicId]);
        const masterDraft = await client.query(
          `insert into master_drafts (workspace_id, brand_id, content_topic_id, status, prompt_version, draft_json, source_snapshot_refs)
           values ($1, $2, $3, 'generated', $4, $5, $6)
           returning id`,
          [
            brand.workspace_id,
            brandId,
            contentTopicId,
            MASTER_DRAFT_PROMPT_SPEC.id,
            JSON.stringify(draft),
            JSON.stringify(sourceSnapshotIds)
          ]
        );
        await client.query(
          `insert into llm_runs (
             workspace_id, brand_id, content_topic_id, purpose, provider, model,
             prompt_version, status, input_tokens, output_tokens, request_metadata, response_metadata, error_message, finished_at
           )
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, null, now())`,
          [
            brand.workspace_id,
            brandId,
            contentTopicId,
            "master_draft",
            provider,
            model,
            MASTER_DRAFT_PROMPT_SPEC.id,
            "succeeded",
            inputTokens,
            outputTokens,
            JSON.stringify(requestMetadata),
            JSON.stringify(responseMetadata)
          ]
        );
        const outputs = buildChannelOutputs({
          brandName: brand.brand_name,
          defaultCta: brand.default_cta,
          masterDraft: draft
        }).filter((output) => connectedChannels.has(output.channel));
        for (const output of outputs) {
          let status = brand.auto_approval_enabled ? "auto_approved" : "pending_review";
          const inserted = await client.query(
            `insert into channel_outputs (
               workspace_id, brand_id, content_topic_id, master_draft_id, channel, status,
               title, preview_title, preview_body, output_json, source_summary, block_reasons,
               approved_at
             )
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, case when $6 = 'auto_approved' then now() else null end)
             returning id`,
            [
              brand.workspace_id,
              brandId,
              contentTopicId,
              masterDraft.rows[0].id,
              output.channel,
              status,
              output.title,
              output.previewTitle,
              output.previewBody,
              JSON.stringify(output.outputJson),
              output.sourceSummary,
              JSON.stringify(output.blockReasons)
            ]
          );
          if (output.channel === "instagram" && imageGeneration.enabled && imageGeneration.apiKey) {
            const channelOutputId = inserted.rows[0].id;
            const imagePrompts = buildInstagramCardImagePrompts({
              brandName: brand.brand_name,
              title: output.title,
              outputJson: output.outputJson
            });
            const imageRequestMetadata = {
              api: "openai.images",
              promptVersion: INSTAGRAM_CARD_IMAGE_PROMPT_VERSION,
              imageCount: imagePrompts.length,
              prompts: imagePrompts.map((prompt) => ({
                index: prompt.index,
                role: prompt.role,
                prompt: prompt.prompt
              })),
              size: imageGeneration.size,
              quality: imageGeneration.quality,
              outputFormat: imageGeneration.outputFormat,
              moderation: imageGeneration.moderation ?? null
            };
            try {
              const generatedImages = await generateInstagramCardImages({
                apiKey: imageGeneration.apiKey,
                model: imageGeneration.model,
                size: imageGeneration.size,
                quality: imageGeneration.quality,
                outputFormat: imageGeneration.outputFormat,
                moderation: imageGeneration.moderation,
                timeoutMs: imageGeneration.timeoutMs,
                slides: imagePrompts
              });
              const artifact = options.writeInstagramImageArtifact
                ? await writeInstagramArtifact({
                    storageDir: imageGeneration.storageDir,
                    publicBaseUrl: imageGeneration.publicBaseUrl,
                    brandId,
                    outputId: channelOutputId,
                    outputFormat: imageGeneration.outputFormat,
                    images: generatedImages.images
                  })
                : imageGeneration.blobReadWriteToken
                  ? await writeInstagramBlobArtifact({
                      token: imageGeneration.blobReadWriteToken,
                      brandId,
                      outputId: channelOutputId,
                      outputFormat: imageGeneration.outputFormat,
                      images: generatedImages.images
                    })
                  : await writeInstagramArtifact({
                      storageDir: imageGeneration.storageDir,
                      publicBaseUrl: imageGeneration.publicBaseUrl,
                      brandId,
                      outputId: channelOutputId,
                      outputFormat: imageGeneration.outputFormat,
                      images: generatedImages.images
                    });
              const insertedArtifact = await client.query(
                `insert into storage_artifacts (
                   workspace_id, brand_id, artifact_type, bucket, path, public_url, mime_type, byte_size
                 )
                 values ($1, $2, $3, $4, $5, $6, $7, $8)
                 returning id`,
                [
                  brand.workspace_id,
                  brandId,
                  "generated_manifest",
                  artifact.bucket,
                  artifact.path,
                  artifact.publicUrl,
                  artifact.mimeType,
                  artifact.byteSize
                ]
              );
              await client.query(
                `update channel_outputs
                 set rendered_artifact_id = $1,
                     updated_at = now()
                 where id = $2`,
                [insertedArtifact.rows[0].id, channelOutputId]
              );
              await client.query(
                `insert into llm_runs (
                   workspace_id, brand_id, content_topic_id, channel_output_id, purpose, provider, model,
                   prompt_version, status, input_tokens, output_tokens, request_metadata, response_metadata, error_message, finished_at
                 )
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, null, now())`,
                [
                  brand.workspace_id,
                  brandId,
                  contentTopicId,
                  channelOutputId,
                  "channel_output",
                  "openai",
                  imageGeneration.model,
                  INSTAGRAM_CARD_IMAGE_PROMPT_VERSION,
                  "succeeded",
                  generatedImages.usage.inputTokens,
                  generatedImages.usage.outputTokens,
                  JSON.stringify(imageRequestMetadata),
                  JSON.stringify({
                    ...generatedImages.responseMetadata,
                    artifact: {
                      bucket: artifact.bucket,
                      path: artifact.path,
                      publicUrl: artifact.publicUrl,
                      manifest: artifact.manifest
                    }
                  })
                ]
              );
            } catch (error) {
              const message = error instanceof Error ? error.message : "instagram_image_generation_failed";
              await client.query(
                `insert into llm_runs (
                   workspace_id, brand_id, content_topic_id, channel_output_id, purpose, provider, model,
                   prompt_version, status, input_tokens, output_tokens, request_metadata, response_metadata, error_message, finished_at
                 )
                 values ($1, $2, $3, $4, $5, $6, $7, $8, 'failed', 0, 0, $9, $10, $11, now())`,
                [
                  brand.workspace_id,
                  brandId,
                  contentTopicId,
                  channelOutputId,
                  "channel_output",
                  "openai",
                  imageGeneration.model,
                  INSTAGRAM_CARD_IMAGE_PROMPT_VERSION,
                  JSON.stringify(imageRequestMetadata),
                  JSON.stringify({}),
                  message
                ]
              );
              const blockReasons = [...output.blockReasons, `Instagram 이미지 생성 실패: ${message}`];
              if (status === "auto_approved") {
                status = "auto_approval_blocked";
                await client.query(
                  `update channel_outputs
                   set status = 'auto_approval_blocked',
                       approved_at = null,
                       block_reasons = $2,
                       updated_at = now()
                   where id = $1`,
                  [inserted.rows[0].id, JSON.stringify(blockReasons)]
                );
              } else {
                await client.query(
                  `update channel_outputs
                   set block_reasons = $2,
                       updated_at = now()
                   where id = $1`,
                  [inserted.rows[0].id, JSON.stringify(blockReasons)]
                );
              }
            }
          }
          if (status === "auto_approved") {
            const channelResult = await client.query(
              "select id from brand_channels where brand_id = $1 and channel = $2 and deleted_at is null",
              [brandId, output.channel]
            );
            if (channelResult.rowCount) {
              const queued = await client.query(
                `insert into publish_queue (
                   workspace_id, brand_id, channel_output_id, brand_channel_id, channel, approval_type, idempotency_key
                 )
                 values ($1, $2, $3, $4, $5, 'auto', $6)
                 on conflict (channel_output_id) do nothing
                 returning id`,
                [brand.workspace_id, brandId, inserted.rows[0].id, channelResult.rows[0].id, output.channel, `auto:${inserted.rows[0].id}`]
              );
              const queueId = queued.rows[0]?.id;
              if (queueId) {
                autoQueueIds.push(queueId);
              }
            }
          }
        }
        await client.query("commit");
        await Promise.all(autoQueueIds.map((queueId) => scheduleAndPublishAutoQueue(queueId)));
        return { processed: 1, created: outputs.length, updated: 1, failed: 0 };
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },

    async schedulePublishQueue(brandId) {
      const result = await pool.query(
        `select id, channel
         from publish_queue
         where brand_id = $1 and status = 'queued'
         order by queued_at asc, priority desc`,
        [brandId]
      );
      let updated = 0;
      for (const [index, row] of result.rows.entries()) {
        await pool.query(
          `update publish_queue
           set status = 'scheduled',
               slot_date = $2::timestamptz::date,
               slot_number = $3,
               scheduled_for = $2
           where id = $1`,
          [row.id, scheduledDateForSlot(index), (index % 4) + 1]
        );
        updated += 1;
      }
      return { processed: result.rows.length, created: 0, updated, failed: 0 };
    },

    async publishQueueItem(queueId) {
      return publishQueueItemInternal(queueId);
    },

    async createTopicUpload(brandId, input: TopicUploadInput) {
      const rows = parseTopicCsv(input);
      const topicKeys = [...new Set(rows.map((row) => row.topicKey).filter((key) => key !== "::"))];
      const preparedRows = rows.map((row) => {
        return {
          ...row,
          status: row.validationErrors.length > 0 ? "invalid" : "uploaded",
          validationErrors: row.validationErrors
        };
      });
      const client = await pool.connect();
      try {
        await client.query("begin");
        const brand = await client.query("select workspace_id from brands where id = $1 and deleted_at is null", [brandId]);
        if (!brand.rowCount) throw new Error("brand_not_found");
        const workspaceId = brand.rows[0].workspace_id;
        const existing = topicKeys.length > 0
          ? await client.query(
            `select topic_key
             from topic_rows
             where brand_id = $1
               and topic_key = any($2::text[])
               and status not in ('invalid', 'disabled', 'skipped')`,
            [brandId, topicKeys]
          )
          : { rows: [] };
        const existingKeys = new Set(existing.rows.map((row) => row.topic_key));
        const rowsToInsert = preparedRows.map((row) => {
          if (row.status === "uploaded" && existingKeys.has(row.topicKey)) {
            return {
              ...row,
              status: "skipped",
              validationErrors: ["duplicate_existing_topic"]
            };
          }
          return row;
        });
        const validRows = rowsToInsert.filter((row) => row.status === "uploaded").length;
        const duplicateRows = rowsToInsert.filter((row) => row.status === "skipped").length;
        const invalidRows = rowsToInsert.filter((row) => row.status === "invalid").length;
        const upload = await client.query(
          `insert into topic_uploads (workspace_id, brand_id, file_name, file_mime_type, status, total_rows, valid_rows, duplicate_rows, invalid_rows)
           values ($1, $2, $3, 'text/csv', 'validated', $4, $5, $6, $7)
           returning id, file_name, status, total_rows, valid_rows, duplicate_rows, invalid_rows`,
          [workspaceId, brandId, input.fileName, rowsToInsert.length, validRows, duplicateRows, invalidRows]
        );
        for (const row of rowsToInsert) {
          await client.query(
            `insert into topic_rows (
               workspace_id, brand_id, topic_upload_id, row_number, status, topic_title, topic_angle,
               target_customer, region, season, reference_url, priority, notes, topic_key, validation_errors
             )
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
            [
              workspaceId,
              brandId,
              upload.rows[0].id,
              row.rowNumber,
              row.status,
              row.topicTitle,
              row.topicAngle,
              row.targetCustomer,
              row.region,
              row.season,
              row.referenceUrl,
              row.priority,
              row.notes,
              row.topicKey,
              JSON.stringify(row.validationErrors)
            ]
          );
        }
        await client.query("commit");
        const created = upload.rows[0];
        return {
          id: created.id,
          fileName: created.file_name,
          status: created.status,
          totalRows: created.total_rows,
          validRows: created.valid_rows,
          duplicateRows: created.duplicate_rows,
          invalidRows: created.invalid_rows
        } satisfies TopicUploadDto;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    }
  };
}



