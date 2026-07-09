export interface InstagramCarouselPublishResult {
  externalPostId: string;
  publishedUrl: string | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function extractMetaError(payload: unknown) {
  const record = asRecord(payload);
  const error = asRecord(record?.error);
  return typeof error?.message === "string" ? error.message : "unknown_error";
}

async function postMetaGraph({
  url,
  body,
  fetchImpl
}: {
  url: string;
  body: Record<string, string>;
  fetchImpl: typeof fetch;
}) {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString()
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(`instagram_publish_failed:${response.status}:${extractMetaError(payload)}`);
  }
  if (typeof payload.id !== "string" || payload.id.length === 0) {
    throw new Error("instagram_publish_missing_id");
  }
  return payload.id;
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForMetaContainer({
  containerId,
  accessToken,
  fetchImpl,
  maxAttempts,
  intervalMs
}: {
  containerId: string;
  accessToken: string;
  fetchImpl: typeof fetch;
  maxAttempts: number;
  intervalMs: number;
}) {
  const url = `https://graph.facebook.com/v20.0/${containerId}?fields=status_code&access_token=${encodeURIComponent(accessToken)}`;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const response = await fetchImpl(url, { method: "GET" });
    const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) {
      throw new Error(`instagram_media_status_failed:${response.status}:${extractMetaError(payload)}`);
    }
    const statusCode = typeof payload.status_code === "string" ? payload.status_code : "";
    if (statusCode === "FINISHED") return;
    if (statusCode === "ERROR" || statusCode === "EXPIRED") {
      throw new Error(`instagram_media_container_${statusCode.toLowerCase()}`);
    }
    if (attempt < maxAttempts) await sleep(intervalMs);
  }
  throw new Error("instagram_media_container_timeout");
}

export async function publishInstagramCarouselWithMeta({
  accessToken,
  instagramBusinessAccountId,
  imageUrls,
  caption,
  fetchImpl = fetch,
  statusPollAttempts = 60,
  statusPollIntervalMs = 5000
}: {
  accessToken: string;
  instagramBusinessAccountId: string;
  imageUrls: string[];
  caption: string;
  fetchImpl?: typeof fetch;
  statusPollAttempts?: number;
  statusPollIntervalMs?: number;
}): Promise<InstagramCarouselPublishResult> {
  if (imageUrls.length === 0) throw new Error("instagram_publish_requires_images");
  const baseUrl = `https://graph.facebook.com/v20.0/${instagramBusinessAccountId}`;
  const children: string[] = [];

  for (const imageUrl of imageUrls) {
    const childId = await postMetaGraph({
      url: `${baseUrl}/media`,
      body: {
        image_url: imageUrl,
        is_carousel_item: "true",
        access_token: accessToken
      },
      fetchImpl
    });
    await waitForMetaContainer({
      containerId: childId,
      accessToken,
      fetchImpl,
      maxAttempts: statusPollAttempts,
      intervalMs: statusPollIntervalMs
    });
    children.push(childId);
  }

  const carouselId = await postMetaGraph({
    url: `${baseUrl}/media`,
    body: {
      media_type: "CAROUSEL",
      children: children.join(","),
      caption,
      access_token: accessToken
    },
    fetchImpl
  });
  await waitForMetaContainer({
    containerId: carouselId,
    accessToken,
    fetchImpl,
    maxAttempts: statusPollAttempts,
    intervalMs: statusPollIntervalMs
  });

  const externalPostId = await postMetaGraph({
    url: `${baseUrl}/media_publish`,
    body: {
      creation_id: carouselId,
      access_token: accessToken
    },
    fetchImpl
  });

  return { externalPostId, publishedUrl: null };
}
