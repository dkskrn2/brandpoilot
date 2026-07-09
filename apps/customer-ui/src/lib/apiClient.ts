import type {
  BrandProfile,
  BrandUiStatus,
  ChannelConnection,
  ChannelConnectionRequest,
  ChannelType,
  ContentOutput,
  PipelineRunResult,
  PublishSlot,
  PublishResult,
  SourceSnapshot,
  SourceUrl,
  TopicRow,
  TopicUploadSummary
} from "../types";

export const DEMO_BRAND_ID = "00000000-0000-4000-8000-000000000100";
export const BRAND_STATUS_CHANGED_EVENT = "brand-pilot:status-changed";

interface ApiClientOptions {
  baseUrl?: string;
  fetcher?: typeof fetch;
}

interface ApiChannel {
  channel: ChannelType;
  status: ChannelConnection["status"];
  accountLabel: string | null;
  lastHealthyAt: string | null;
  lastPublishedAt: string | null;
  lastError: string | null;
}

interface ApiPublishQueueItem {
  id: string;
  title: string;
  channel: ChannelType;
  status: "queued" | "scheduled" | "publishing" | "published" | "failed" | "deferred" | "cancelled" | "empty";
  approvalType: "manual" | "auto" | "empty";
  scheduledFor: string | null;
  lastError: string | null;
  sourceType: PublishSlot["sourceType"];
  sourceLabel: string;
  sourceDetail: string | null;
  sourceUrls: string[];
  queuedAt: string;
}

function apiBaseUrl() {
  return import.meta.env.VITE_API_BASE_URL ?? "http://127.0.0.1:4000";
}

async function request<T>(fetcher: typeof fetch, url: string, init: RequestInit): Promise<T> {
  const hasBody = init.body !== undefined && init.body !== null;
  const headers = {
    ...(hasBody ? { "content-type": "application/json" } : {}),
    ...(init.headers ?? {})
  };
  const response = await fetcher(url, {
    ...init,
    headers
  });
  if (!response.ok) {
    let errorCode: string | null = null;
    try {
      const payload = await response.clone().json();
      errorCode = typeof payload?.error === "string" ? payload.error : null;
    } catch {
      errorCode = null;
    }
    throw new Error(errorCode ? `API request failed: ${response.status}:${errorCode}` : `API request failed: ${response.status}`);
  }
  const payload = await response.json() as T;
  if (init.method !== "GET" && typeof window !== "undefined") {
    window.dispatchEvent(new Event(BRAND_STATUS_CHANGED_EVENT));
  }
  return payload;
}

async function requestBlob(fetcher: typeof fetch, url: string, init: RequestInit): Promise<{ blob: Blob; fileName: string }> {
  const response = await fetcher(url, init);
  if (!response.ok) {
    throw new Error(`API request failed: ${response.status}`);
  }
  return {
    blob: await response.blob(),
    fileName: fileNameFromContentDisposition(response.headers.get("content-disposition")) ?? "brand-pilot-published-results.zip"
  };
}

function fileNameFromContentDisposition(value: string | null) {
  if (!value) return null;
  const encoded = value.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return encoded;
    }
  }
  return value.match(/filename="([^"]+)"/i)?.[1] ?? value.match(/filename=([^;]+)/i)?.[1]?.trim() ?? null;
}

function mapChannel(channel: ApiChannel): ChannelConnection {
  const labels: Record<ChannelType, string> = {
    instagram: "Instagram",
    threads: "Threads",
    webflow: "Webflow"
  };
  return {
    type: channel.channel,
    label: labels[channel.channel],
    status: channel.status,
    accountLabel: channel.accountLabel ?? "연결 전",
    lastHealthyAt: channel.lastHealthyAt ?? "-",
    lastPublishedAt: channel.lastPublishedAt ?? "-",
    alertTitle: channel.lastError ? "연결 확인 필요" : undefined,
    alertBody: channel.lastError ?? undefined
  };
}

function mapPublishQueueItem(item: ApiPublishQueueItem): PublishSlot {
  return {
    id: item.id,
    channel: item.channel,
    time: item.scheduledFor ? new Date(item.scheduledFor).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }) : "대기",
    title: item.title,
    approvalType: item.approvalType,
    status: item.status,
    sourceType: item.sourceType,
    sourceLabel: item.sourceLabel,
    sourceDetail: item.sourceDetail,
    sourceUrls: Array.isArray(item.sourceUrls) ? item.sourceUrls : [],
    queuedAt: item.queuedAt,
    lastError: item.lastError
  };
}

export function apiClient(options: ApiClientOptions = {}) {
  const baseUrl = options.baseUrl ?? apiBaseUrl();
  const fetcher =
    options.fetcher ??
    (import.meta.env.MODE === "test"
      ? (() => Promise.reject(new Error("API disabled in component tests"))) as typeof fetch
      : fetch);

  return {
    getBrandUiStatus(brandId: string) {
      return request<BrandUiStatus>(fetcher, `${baseUrl}/brands/${brandId}/ui-status`, { method: "GET" });
    },
    getBrandProfile(brandId: string) {
      return request<BrandProfile>(fetcher, `${baseUrl}/brands/${brandId}/profile`, { method: "GET" });
    },
    updateBrandProfile(brandId: string, profile: Partial<BrandProfile>) {
      return request<BrandProfile>(fetcher, `${baseUrl}/brands/${brandId}/profile`, {
        method: "PUT",
        body: JSON.stringify(profile)
      });
    },
    listSources(brandId: string) {
      return request<SourceUrl[]>(fetcher, `${baseUrl}/brands/${brandId}/sources`, { method: "GET" });
    },
    listSourceSnapshots(brandId: string) {
      return request<SourceSnapshot[]>(fetcher, `${baseUrl}/brands/${brandId}/source-snapshots`, { method: "GET" });
    },
    createSource(brandId: string, payload: { sourceType: SourceUrl["sourceType"]; url: string }) {
      return request<SourceUrl>(fetcher, `${baseUrl}/brands/${brandId}/sources`, {
        method: "POST",
        body: JSON.stringify(payload)
      });
    },
    updateSource(sourceId: string, payload: { sourceType?: SourceUrl["sourceType"]; url?: string }) {
      return request<SourceUrl>(fetcher, `${baseUrl}/sources/${sourceId}`, {
        method: "PUT",
        body: JSON.stringify(payload)
      });
    },
    deleteSource(sourceId: string) {
      return request<{ id: string }>(fetcher, `${baseUrl}/sources/${sourceId}`, { method: "DELETE" });
    },
    async listChannels(brandId: string) {
      const channels = await request<ApiChannel[]>(fetcher, `${baseUrl}/brands/${brandId}/channels`, { method: "GET" });
      return channels.map(mapChannel);
    },
    getChannelConnectionRequest(brandId: string) {
      return request<ChannelConnectionRequest>(fetcher, `${baseUrl}/brands/${brandId}/channel-connection-request`, { method: "GET" });
    },
    updateChannelConnectionRequest(
      brandId: string,
      payload: Partial<ChannelConnectionRequest> & { submit?: boolean }
    ) {
      return request<ChannelConnectionRequest>(fetcher, `${baseUrl}/brands/${brandId}/channel-connection-request`, {
        method: "PUT",
        body: JSON.stringify(payload)
      });
    },
    saveChannelCredentials(
      brandId: string,
      channel: ChannelType,
      payload: {
        accountLabel?: string;
        externalAccountId?: string;
        secretValue: string;
        maskedDisplay?: string;
        provider?: "meta" | "webflow";
        credentialType?: "oauth" | "api_token";
      }
    ) {
      return request<ApiChannel>(fetcher, `${baseUrl}/brands/${brandId}/channels/${channel}/credentials`, {
        method: "PUT",
        body: JSON.stringify(payload)
      }).then(mapChannel);
    },
    checkChannel(brandId: string, channel: ChannelType) {
      return request<ApiChannel>(fetcher, `${baseUrl}/brands/${brandId}/channels/${channel}/check`, { method: "POST" }).then(mapChannel);
    },
    saveWebflowMapping(
      brandId: string,
      payload: {
        siteId: string;
        collectionId: string;
        fieldMap: Record<string, string>;
      }
    ) {
      return request(fetcher, `${baseUrl}/brands/${brandId}/channels/webflow/mapping`, {
        method: "PUT",
        body: JSON.stringify(payload)
      });
    },
    listContentOutputs(brandId: string) {
      return request<ContentOutput[]>(fetcher, `${baseUrl}/brands/${brandId}/content-outputs`, { method: "GET" });
    },
    reviewContentOutput(outputId: string, action: "approve" | "reject" | "regenerate", reason?: string) {
      return request<{ id: string; status: ContentOutput["status"] }>(fetcher, `${baseUrl}/content-outputs/${outputId}/review`, {
        method: "POST",
        body: JSON.stringify({ action, reason })
      });
    },
    listPublishQueue(brandId: string) {
      return request<ApiPublishQueueItem[]>(fetcher, `${baseUrl}/brands/${brandId}/publish-queue`, { method: "GET" }).then((items) => items.map(mapPublishQueueItem));
    },
    listPublishResults(brandId: string) {
      return request<PublishResult[]>(fetcher, `${baseUrl}/brands/${brandId}/publish-results`, { method: "GET" });
    },
    downloadPublishedResults(brandId: string) {
      return requestBlob(fetcher, `${baseUrl}/brands/${brandId}/publish-queue/download`, { method: "GET" });
    },
    createTopicUpload(brandId: string, payload: { fileName: string; csvText: string }) {
      return request<TopicUploadSummary>(fetcher, `${baseUrl}/brands/${brandId}/topic-uploads`, {
        method: "POST",
        body: JSON.stringify(payload)
      });
    },
    listTopicRows(brandId: string, status?: TopicRow["status"]) {
      const query = status ? `?${new URLSearchParams({ status }).toString()}` : "";
      return request<TopicRow[]>(fetcher, `${baseUrl}/brands/${brandId}/topic-rows${query}`, { method: "GET" });
    },
    crawlSources(brandId: string) {
      return request<PipelineRunResult>(fetcher, `${baseUrl}/brands/${brandId}/sources/crawl`, { method: "POST" });
    },
    generateContent(brandId: string) {
      return request<PipelineRunResult>(fetcher, `${baseUrl}/brands/${brandId}/content-generation/run`, { method: "POST" });
    },
    schedulePublishQueue(brandId: string) {
      return request<PipelineRunResult>(fetcher, `${baseUrl}/brands/${brandId}/publish-queue/schedule`, { method: "POST" });
    },
    publishQueueItem(queueId: string) {
      return request<{ id: string; status: string; publishedUrl: string | null }>(fetcher, `${baseUrl}/publish-queue/${queueId}/publish`, { method: "POST" });
    }
  };
}

export const api = apiClient();
