export type Channel = "instagram" | "threads" | "webflow";
export type ChannelStatus =
  | "not_connected"
  | "connected"
  | "needs_attention"
  | "expired"
  | "insufficient_permissions"
  | "mapping_required"
  | "publish_failed";
export type SourceType = "owned" | "reference";

export interface BrandProfileDto {
  id: string;
  brandId: string;
  name: string;
  industry: string;
  primaryCustomer: string;
  description: string;
  tone: string;
  defaultCta: string;
  mainLink: string;
  autoApprovalEnabled: boolean;
}

export interface BrandProfileInput {
  name?: string;
  industry?: string;
  primaryCustomer?: string;
  description?: string;
  tone?: string;
  defaultCta?: string;
  mainLink?: string;
  autoApprovalEnabled?: boolean;
}

export type OnboardingStatus = "completed" | "needs_attention" | "pending";

export interface OnboardingStepDto {
  id: string;
  title: string;
  description: string;
  actionLabel: string;
  path?: string;
  status: OnboardingStatus;
}

export interface BrandUiStatusDto {
  brandId: string;
  brandName: string;
  lastGeneratedAt: string | null;
  navigation: {
    onboardingRemaining: number;
    contentReview: number;
    publishIssues: number;
    channelIssues: number;
  };
  onboarding: {
    completedCount: number;
    totalCount: number;
    remainingCount: number;
    steps: OnboardingStepDto[];
  };
}

export interface SourceDto {
  id: string;
  brandId: string;
  sourceType: SourceType;
  url: string;
  title: string | null;
  status: string;
  enabled: boolean;
  lastCrawledAt: string | null;
  lastError: string | null;
}

export interface SourceSnapshotDto {
  id: string;
  sourceUrlId: string;
  contentItemId?: string | null;
  sourceType: SourceType;
  url: string;
  title: string | null;
  status: string;
  fetchedAt: string;
  summary: string | null;
  errorMessage: string | null;
}

export interface SourceInput {
  sourceType: SourceType;
  url: string;
}

export interface SourceUpdateInput {
  sourceType?: SourceType;
  url?: string;
}

export interface ChannelDto {
  channel: Channel;
  status: string;
  accountLabel: string | null;
  lastHealthyAt: string | null;
  lastPublishedAt: string | null;
  lastError: string | null;
}

export interface ChannelConnectionRequestDto {
  id: string | null;
  brandId: string;
  status: string;
  instagramHandle: string | null;
  instagramProfileUrl: string | null;
  facebookPageUrl: string | null;
  metaBusinessName: string | null;
  threadsProfileUrl: string | null;
  webflowSiteUrl: string | null;
  contactName: string | null;
  contactEmail: string | null;
  hasAdminAccess: boolean;
  requestNote: string | null;
  submittedAt: string | null;
  updatedAt: string | null;
}

export interface ChannelConnectionRequestInput {
  instagramHandle?: string | null;
  instagramProfileUrl?: string | null;
  facebookPageUrl?: string | null;
  metaBusinessName?: string | null;
  threadsProfileUrl?: string | null;
  webflowSiteUrl?: string | null;
  contactName?: string | null;
  contactEmail?: string | null;
  hasAdminAccess?: boolean;
  requestNote?: string | null;
  submit?: boolean;
}

export interface CredentialInput {
  accountLabel?: string;
  connectionStatus?: ChannelStatus;
  externalAccountId?: string;
  secretValue: string;
  maskedDisplay?: string;
  provider?: "meta" | "webflow";
  credentialType?: "oauth" | "api_token";
  scopes?: string[];
  expiresAt?: string | null;
}

export interface WebflowMappingInput {
  siteId: string;
  collectionId: string;
  fieldMap: Record<string, string>;
}

export interface ContentOutputDto {
  id: string;
  contentId: string;
  title: string;
  channel: Channel;
  status: string;
  previewTitle: string | null;
  previewBody: string | null;
  sourceSummary: string | null;
  blockReasons: string[];
  generatedAt: string;
}

export interface PublishQueueDto {
  id: string;
  title: string;
  channel: Channel;
  status: string;
  approvalType: string;
  scheduledFor: string | null;
  lastError: string | null;
  sourceType: "topic_table" | "source_url" | "mixed" | "unknown";
  sourceLabel: string;
  sourceDetail: string | null;
  sourceUrls: string[];
  queuedAt: string;
}

export interface PublishResultChannelDto {
  queueId: string;
  channelOutputId: string;
  channel: Channel;
  status: string;
  publishedAt: string | null;
  failedAt: string | null;
  title: string;
  previewTitle: string | null;
  previewBody: string | null;
  outputJson: Record<string, unknown>;
  artifactPublicUrl: string | null;
  externalPostId: string | null;
  lastError: string | null;
  sourceSummary: string | null;
}

export interface PublishResultDto {
  contentId: string;
  title: string;
  generatedAt: string;
  sourceType: "topic_table" | "source_url" | "mixed" | "unknown";
  sourceLabel: string;
  sourceDetail: string | null;
  sourceUrls: string[];
  channels: PublishResultChannelDto[];
}

export interface DownloadPackageDto {
  fileName: string;
  mimeType: "application/zip";
  buffer: Buffer;
  itemCount: number;
}

export interface TopicUploadInput {
  fileName: string;
  csvText: string;
}

export interface TopicUploadDto {
  id: string;
  fileName: string;
  status: string;
  totalRows: number;
  validRows: number;
  duplicateRows: number;
  invalidRows: number;
}

export interface TopicRowDto {
  id: string;
  uploadId: string;
  rowNumber: number;
  status: string;
  topicTitle: string;
  topicAngle: string;
  targetCustomer: string | null;
  region: string | null;
  season: string | null;
  referenceUrl: string | null;
  priority: number;
  notes: string | null;
  validationErrors: string[];
  createdAt: string;
  usedAt: string | null;
}

export interface PipelineRunResult {
  processed: number;
  created: number;
  updated: number;
  failed: number;
}

export interface ApiRepository {
  health(): Promise<{ database: "ok" }>;
  getBrandUiStatus(brandId: string): Promise<BrandUiStatusDto>;
  getBrandProfile(brandId: string): Promise<BrandProfileDto>;
  updateBrandProfile(brandId: string, input: BrandProfileInput): Promise<BrandProfileDto>;
  listSources(brandId: string): Promise<SourceDto[]>;
  listSourceSnapshots(brandId: string): Promise<SourceSnapshotDto[]>;
  createSource(brandId: string, input: SourceInput): Promise<SourceDto>;
  updateSource(sourceId: string, input: SourceUpdateInput): Promise<SourceDto>;
  deleteSource(sourceId: string): Promise<{ id: string }>;
  listChannels(brandId: string): Promise<ChannelDto[]>;
  getChannelConnectionRequest(brandId: string): Promise<ChannelConnectionRequestDto>;
  updateChannelConnectionRequest(brandId: string, input: ChannelConnectionRequestInput): Promise<ChannelConnectionRequestDto>;
  saveChannelCredentials(brandId: string, channel: Channel, input: CredentialInput): Promise<ChannelDto>;
  checkChannel(brandId: string, channel: Channel): Promise<ChannelDto>;
  saveWebflowMapping(brandId: string, input: WebflowMappingInput): Promise<{
    siteId: string;
    collectionId: string;
    fieldMap: Record<string, string>;
    status: string;
    lastValidatedAt: string | null;
    lastError: string | null;
  }>;
  listContentOutputs(brandId: string): Promise<ContentOutputDto[]>;
  reviewContentOutput(outputId: string, action: "approve" | "reject" | "regenerate", reason?: string): Promise<{ id: string; status: string }>;
  listPublishQueue(brandId: string): Promise<PublishQueueDto[]>;
  listPublishResults(brandId: string): Promise<PublishResultDto[]>;
  downloadPublishedResults(brandId: string): Promise<DownloadPackageDto>;
  createTopicUpload(brandId: string, input: TopicUploadInput): Promise<TopicUploadDto>;
  listTopicRows(brandId: string, status?: string): Promise<TopicRowDto[]>;
  crawlSources(brandId: string): Promise<PipelineRunResult>;
  generateContent(brandId: string): Promise<PipelineRunResult>;
  schedulePublishQueue(brandId: string): Promise<PipelineRunResult>;
  publishQueueItem(queueId: string): Promise<{ id: string; status: string; publishedUrl: string | null }>;
}
