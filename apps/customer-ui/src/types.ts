export type BadgeVariant = "neutral" | "info" | "ok" | "warn" | "bad" | "auto";

export type ChannelType = "instagram" | "threads" | "webflow";

export type ChannelStatus =
  | "connected"
  | "not_connected"
  | "needs_attention"
  | "expired"
  | "insufficient_permissions"
  | "mapping_required"
  | "publish_failed";

export type ReviewStatus =
  | "pending_review"
  | "approved"
  | "auto_approved"
  | "auto_approval_blocked"
  | "regenerating"
  | "rejected";

export type OnboardingStatus = "completed" | "needs_attention" | "pending";

export interface BrandOnboardingStep {
  id: string;
  title: string;
  description: string;
  actionLabel: string;
  path?: string;
  status: OnboardingStatus;
}

export interface BrandUiStatus {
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
    steps: BrandOnboardingStep[];
  };
}

export interface NavItem {
  label: string;
  path: string;
  badge?: string;
  status?: BadgeVariant;
}

export interface BrandProfile {
  name: string;
  industry: string;
  primaryCustomer: string;
  description: string;
  tone: string;
  defaultCta: string;
  mainLink: string;
  autoApprovalEnabled: boolean;
}

export interface ChannelConnection {
  type: ChannelType;
  label: string;
  status: ChannelStatus;
  accountLabel: string;
  lastHealthyAt: string;
  lastPublishedAt: string;
  alertTitle?: string;
  alertBody?: string;
}

export interface ChannelConnectionRequest {
  id: string | null;
  brandId: string;
  status: "draft" | "submitted" | "in_review" | "needs_attention" | "connected" | string;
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

export interface ContentOutput {
  id: string;
  contentId: string;
  title: string;
  channel: ChannelType;
  status: ReviewStatus;
  topicId: string;
  generatedAt: string;
  sourceSummary: string;
  previewTitle: string;
  previewBody: string;
  blockReasons?: string[];
}

export interface SourceUrl {
  id: string;
  brandId: string;
  sourceType: "owned" | "reference";
  url: string;
  title: string | null;
  status: string;
  enabled: boolean;
  lastCrawledAt: string | null;
  lastError: string | null;
}

export interface SourceSnapshot {
  id: string;
  sourceUrlId: string;
  contentItemId?: string | null;
  sourceType: "owned" | "reference";
  url: string;
  title: string | null;
  status: "succeeded" | "failed" | string;
  fetchedAt: string;
  summary: string | null;
  errorMessage: string | null;
}

export interface PublishSlot {
  id: string;
  channel: ChannelType;
  time: string;
  title: string;
  approvalType: "manual" | "auto" | "empty";
  status: "queued" | "scheduled" | "publishing" | "published" | "failed" | "deferred" | "cancelled" | "empty";
  sourceType: "topic_table" | "source_url" | "mixed" | "unknown";
  sourceLabel: string;
  sourceDetail: string | null;
  sourceUrls: string[];
  queuedAt: string;
  lastError: string | null;
}

export interface PublishResultChannel {
  queueId: string;
  channelOutputId: string;
  channel: ChannelType;
  status: "queued" | "scheduled" | "publishing" | "published" | "failed" | "deferred" | "cancelled";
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

export interface PublishResult {
  contentId: string;
  title: string;
  generatedAt: string;
  sourceType: "topic_table" | "source_url" | "mixed" | "unknown";
  sourceLabel: string;
  sourceDetail: string | null;
  sourceUrls: string[];
  channels: PublishResultChannel[];
}

export interface TopicUploadSummary {
  id: string;
  fileName: string;
  status: string;
  totalRows: number;
  validRows: number;
  duplicateRows: number;
  invalidRows: number;
}

export interface TopicRow {
  id: string;
  uploadId: string;
  rowNumber: number;
  status: "uploaded" | "queued" | "used" | "skipped" | "invalid" | "failed" | "disabled";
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
