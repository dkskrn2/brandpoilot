import cors from "@fastify/cors";
import Fastify from "fastify";
import { resolveInstagramConnection } from "./metaGraph";
import type { ApiRepository, Channel, SourceType } from "./types";

const channels = new Set(["instagram", "threads", "webflow"]);
const sourceTypes = new Set(["owned", "reference"]);
const topicRowStatuses = new Set(["uploaded", "queued", "used", "skipped", "invalid", "failed", "disabled"]);
const defaultDevBrandId = "00000000-0000-4000-8000-000000000100";

interface CreateServerOptions {
  repository: ApiRepository;
}

function asChannel(value: string): Channel {
  if (!channels.has(value)) {
    throw new Error("invalid_channel");
  }
  return value as Channel;
}

function asSourceType(value: unknown): SourceType | null {
  return typeof value === "string" && sourceTypes.has(value) ? (value as SourceType) : null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown) {
  return typeof value === "string" ? value : null;
}

function tokenPreview(token: string) {
  if (token.length <= 10) {
    return `${token.slice(0, 2)}...${token.slice(-2)}`;
  }
  return `${token.slice(0, 6)}...${token.slice(-4)}`;
}

function expiresAtFromSeconds(value: unknown) {
  if (typeof value !== "string") return null;
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return new Date(Date.now() + seconds * 1000).toISOString();
}

function htmlEscape(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function hasRequiredTopicHeaders(csvText: string) {
  const headerLine = csvText.split(/\r?\n/).find((line) => line.trim().length > 0);
  if (!headerLine) return false;
  const headers = headerLine.split(",").map((header) => header.trim());
  return headers.includes("topic_title") && headers.includes("topic_angle");
}

function isSourceDuplicateError(error: unknown) {
  return isObject(error) &&
    error.code === "23505" &&
    error.constraint === "source_urls_brand_type_hash_active_unique";
}

export function createServer({ repository }: CreateServerOptions) {
  const app = Fastify({ logger: false });
  void app.register(cors, { origin: true, methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"] });

  app.setErrorHandler((error, _request, reply) => {
    const message = error instanceof Error ? error.message : "unknown_error";
    if (message === "invalid_channel") {
      reply.code(400).send({ error: "invalid_channel" });
      return;
    }
    if (message.endsWith("_not_found")) {
      reply.code(404).send({ error: message });
      return;
    }
    if (message === "topic_upload_invalid_csv") {
      reply.code(400).send({ error: message });
      return;
    }
    if (message === "source_update_required") {
      reply.code(400).send({ error: message });
      return;
    }
    if (message === "source_url_invalid") {
      reply.code(400).send({ error: message });
      return;
    }
    if (message === "source_reference_limit_exceeded") {
      reply.code(400).send({ error: message });
      return;
    }
    if (isSourceDuplicateError(error)) {
      reply.code(409).send({ error: "source_url_duplicate" });
      return;
    }
    reply.code(500).send({ error: "internal_error" });
  });

  app.get("/health", async () => {
    const health = await repository.health();
    return { ok: true, database: health.database };
  });

  app.get<{
    Querystring: {
      access_token?: string;
      brand_id?: string;
      channel?: string;
      error?: string;
      error_description?: string;
      expires_in?: string;
      status?: string;
      token_type?: string;
    }
  }>("/auth/meta/dev-complete", async (request, reply) => {
    if (request.query.status === "error" || request.query.error) {
      reply.code(400);
      return {
        error: request.query.error ?? "meta_oauth_error",
        errorDescription: request.query.error_description ?? null
      };
    }

    const accessToken = request.query.access_token;
    if (!accessToken) {
      reply.code(400);
      return { error: "missing_access_token" };
    }

    const channel: Channel = request.query.channel === "threads" ? "threads" : "instagram";
    const brandId = request.query.brand_id ?? process.env.BRAND_PILOT_DEV_BRAND_ID ?? defaultDevBrandId;
    let accountLabel = "Meta OAuth";
    let credentialToken = accessToken;
    let externalAccountId = "meta-oauth-dev";
    let scopes: string[] = [];
    let connectionStatus: "connected" | "needs_attention" = "needs_attention";

    if (channel === "instagram") {
      try {
        const connection = await resolveInstagramConnection({ accessToken });
        credentialToken = connection.accessToken;
        externalAccountId = connection.instagramBusinessAccountId;
        accountLabel = connection.instagramUsername
          ? `@${connection.instagramUsername}`
          : connection.pageName ?? "Instagram Business Account";
        scopes = connection.scopes;
        connectionStatus = "connected";
      } catch (error) {
        reply.code(400);
        return {
          error: "meta_instagram_connection_failed",
          errorDescription: error instanceof Error ? error.message : "unknown_error"
        };
      }
    }

    const maskedDisplay = tokenPreview(credentialToken);
    await repository.saveChannelCredentials(brandId, channel, {
      accountLabel,
      connectionStatus,
      credentialType: "oauth",
      externalAccountId,
      expiresAt: expiresAtFromSeconds(request.query.expires_in),
      maskedDisplay,
      provider: "meta",
      scopes,
      secretValue: credentialToken
    });

    reply.type("text/html; charset=utf-8");
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Brand Pilot Meta OAuth</title>
</head>
<body>
  <h1>Meta OAuth token received</h1>
  <p>Brand Pilot local API stored the ${htmlEscape(channel)} credential for ${htmlEscape(brandId)}.</p>
  <p>Connected account: ${htmlEscape(accountLabel)} (${htmlEscape(externalAccountId)})</p>
  <p>Token preview: ${htmlEscape(maskedDisplay)}</p>
  <p>You can close this tab and return to Brand Pilot.</p>
</body>
</html>`;
  });

  app.get<{ Params: { brandId: string } }>("/brands/:brandId/ui-status", async (request) => {
    return repository.getBrandUiStatus(request.params.brandId);
  });

  app.get<{ Params: { brandId: string } }>("/brands/:brandId/profile", async (request) => {
    return repository.getBrandProfile(request.params.brandId);
  });

  app.put<{ Params: { brandId: string }; Body: Record<string, unknown> }>("/brands/:brandId/profile", async (request, reply) => {
    if (!isObject(request.body)) {
      reply.code(400);
      return { error: "invalid_body" };
    }
    return repository.updateBrandProfile(request.params.brandId, request.body);
  });

  app.get<{ Params: { brandId: string } }>("/brands/:brandId/sources", async (request) => {
    return repository.listSources(request.params.brandId);
  });

  app.get<{ Params: { brandId: string } }>("/brands/:brandId/source-snapshots", async (request) => {
    return repository.listSourceSnapshots(request.params.brandId);
  });

  app.post<{ Params: { brandId: string } }>("/brands/:brandId/sources/crawl", async (request) => {
    return repository.crawlSources(request.params.brandId);
  });

  app.post<{ Params: { brandId: string }; Body: Record<string, unknown> }>("/brands/:brandId/sources", async (request, reply) => {
    const sourceType = asSourceType(request.body?.sourceType);
    if (!sourceType || typeof request.body?.url !== "string" || request.body.url.trim().length === 0) {
      reply.code(400);
      return { error: "source_type_and_url_required" };
    }
    const source = await repository.createSource(request.params.brandId, { sourceType, url: request.body.url });
    reply.code(201);
    return source;
  });

  app.put<{ Params: { sourceId: string }; Body: Record<string, unknown> }>("/sources/:sourceId", async (request, reply) => {
    if (!isObject(request.body)) {
      reply.code(400);
      return { error: "invalid_body" };
    }
    const sourceType = request.body.sourceType === undefined ? undefined : asSourceType(request.body.sourceType) ?? undefined;
    if (request.body.sourceType !== undefined && !sourceType) {
      reply.code(400);
      return { error: "invalid_source_type" };
    }
    if (request.body.url !== undefined && (typeof request.body.url !== "string" || request.body.url.trim().length === 0)) {
      reply.code(400);
      return { error: "invalid_url" };
    }
    return repository.updateSource(request.params.sourceId, {
      sourceType,
      url: typeof request.body.url === "string" ? request.body.url : undefined
    });
  });

  app.delete<{ Params: { sourceId: string } }>("/sources/:sourceId", async (request) => {
    return repository.deleteSource(request.params.sourceId);
  });

  app.get<{ Params: { brandId: string } }>("/brands/:brandId/channels", async (request) => {
    return repository.listChannels(request.params.brandId);
  });

  app.get<{ Params: { brandId: string } }>("/brands/:brandId/channel-connection-request", async (request) => {
    return repository.getChannelConnectionRequest(request.params.brandId);
  });

  app.put<{ Params: { brandId: string }; Body: Record<string, unknown> }>("/brands/:brandId/channel-connection-request", async (request, reply) => {
    if (!isObject(request.body)) {
      reply.code(400);
      return { error: "invalid_body" };
    }
    return repository.updateChannelConnectionRequest(request.params.brandId, {
      instagramHandle: optionalString(request.body.instagramHandle),
      instagramProfileUrl: optionalString(request.body.instagramProfileUrl),
      facebookPageUrl: optionalString(request.body.facebookPageUrl),
      metaBusinessName: optionalString(request.body.metaBusinessName),
      threadsProfileUrl: optionalString(request.body.threadsProfileUrl),
      webflowSiteUrl: optionalString(request.body.webflowSiteUrl),
      contactName: optionalString(request.body.contactName),
      contactEmail: optionalString(request.body.contactEmail),
      hasAdminAccess: request.body.hasAdminAccess === true,
      requestNote: optionalString(request.body.requestNote),
      submit: request.body.submit === true
    });
  });

  app.put<{ Params: { brandId: string; channel: string }; Body: Record<string, unknown> }>(
    "/brands/:brandId/channels/:channel/credentials",
    async (request, reply) => {
      const channel = asChannel(request.params.channel);
      if (typeof request.body?.secretValue !== "string" || request.body.secretValue.trim().length === 0) {
        reply.code(400);
        return { error: "secret_value_required" };
      }
      return repository.saveChannelCredentials(request.params.brandId, channel, {
        secretValue: request.body.secretValue,
        accountLabel: typeof request.body.accountLabel === "string" ? request.body.accountLabel : undefined,
        externalAccountId: typeof request.body.externalAccountId === "string" ? request.body.externalAccountId : undefined,
        maskedDisplay: typeof request.body.maskedDisplay === "string" ? request.body.maskedDisplay : undefined,
        provider: request.body.provider === "webflow" ? "webflow" : request.body.provider === "meta" ? "meta" : undefined,
        credentialType: request.body.credentialType === "api_token" ? "api_token" : request.body.credentialType === "oauth" ? "oauth" : undefined,
        scopes: Array.isArray(request.body.scopes) ? request.body.scopes.filter((item): item is string => typeof item === "string") : undefined,
        expiresAt: typeof request.body.expiresAt === "string" ? request.body.expiresAt : null
      });
    }
  );

  app.post<{ Params: { brandId: string; channel: string } }>("/brands/:brandId/channels/:channel/check", async (request) => {
    return repository.checkChannel(request.params.brandId, asChannel(request.params.channel));
  });

  app.put<{ Params: { brandId: string }; Body: Record<string, unknown> }>("/brands/:brandId/channels/webflow/mapping", async (request, reply) => {
    if (
      typeof request.body?.siteId !== "string" ||
      request.body.siteId.trim().length === 0 ||
      typeof request.body.collectionId !== "string" ||
      request.body.collectionId.trim().length === 0 ||
      !isObject(request.body.fieldMap)
    ) {
      reply.code(400);
      return { error: "webflow_mapping_required" };
    }
    return repository.saveWebflowMapping(request.params.brandId, {
      siteId: request.body.siteId,
      collectionId: request.body.collectionId,
      fieldMap: Object.fromEntries(Object.entries(request.body.fieldMap).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
    });
  });

  app.get<{ Params: { brandId: string } }>("/brands/:brandId/content-outputs", async (request) => {
    return repository.listContentOutputs(request.params.brandId);
  });

  app.post<{ Params: { brandId: string } }>("/brands/:brandId/content-generation/run", async (request) => {
    return repository.generateContent(request.params.brandId);
  });

  app.post<{ Params: { brandId: string }; Body: Record<string, unknown> }>("/brands/:brandId/topic-uploads", async (request, reply) => {
    if (
      typeof request.body?.fileName !== "string" ||
      request.body.fileName.trim().length === 0 ||
      typeof request.body.csvText !== "string" ||
      request.body.csvText.trim().length === 0
    ) {
      reply.code(400);
      return { error: "topic_upload_file_and_csv_required" };
    }
    if (!hasRequiredTopicHeaders(request.body.csvText)) {
      reply.code(400);
      return { error: "topic_upload_invalid_csv" };
    }
    const upload = await repository.createTopicUpload(request.params.brandId, {
      fileName: request.body.fileName,
      csvText: request.body.csvText
    });
    reply.code(201);
    return upload;
  });

  app.get<{ Params: { brandId: string }; Querystring: { status?: string } }>("/brands/:brandId/topic-rows", async (request, reply) => {
    const status = typeof request.query.status === "string" ? request.query.status : undefined;
    if (status && !topicRowStatuses.has(status)) {
      reply.code(400);
      return { error: "invalid_topic_row_status" };
    }
    return repository.listTopicRows(request.params.brandId, status);
  });

  app.post<{ Params: { outputId: string }; Body: Record<string, unknown> }>("/content-outputs/:outputId/review", async (request, reply) => {
    const action = request.body?.action;
    if (action !== "approve" && action !== "reject" && action !== "regenerate") {
      reply.code(400);
      return { error: "valid_review_action_required" };
    }
    return repository.reviewContentOutput(
      request.params.outputId,
      action,
      typeof request.body.reason === "string" ? request.body.reason : undefined
    );
  });

  app.get<{ Params: { brandId: string } }>("/brands/:brandId/publish-queue", async (request) => {
    return repository.listPublishQueue(request.params.brandId);
  });

  app.get<{ Params: { brandId: string } }>("/brands/:brandId/publish-results", async (request) => {
    return repository.listPublishResults(request.params.brandId);
  });

  app.get<{ Params: { brandId: string } }>("/brands/:brandId/publish-queue/download", async (request, reply) => {
    const packageResult = await repository.downloadPublishedResults(request.params.brandId);
    reply
      .header("content-type", packageResult.mimeType)
      .header("content-disposition", `attachment; filename="${packageResult.fileName}"`)
      .header("x-published-result-count", String(packageResult.itemCount));
    return reply.send(packageResult.buffer);
  });

  app.post<{ Params: { brandId: string } }>("/brands/:brandId/publish-queue/schedule", async (request) => {
    return repository.schedulePublishQueue(request.params.brandId);
  });

  app.post<{ Params: { queueId: string } }>("/publish-queue/:queueId/publish", async (request) => {
    return repository.publishQueueItem(request.params.queueId);
  });

  return app;
}
