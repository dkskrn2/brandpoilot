import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { put as putVercelBlob } from "@vercel/blob";

export const INSTAGRAM_CARD_IMAGE_PROMPT_VERSION = "instagram.card-image.v1";

export interface InstagramCardImagePrompt {
  index: number;
  role: string;
  prompt: string;
}

export interface GeneratedInstagramCardImage {
  index: number;
  prompt: string;
  b64Json: string;
  revisedPrompt?: string | null;
}

export interface GeneratedInstagramCardImages {
  images: GeneratedInstagramCardImage[];
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
  responseMetadata: Record<string, unknown>;
}

export interface InstagramImageArtifact {
  bucket: string;
  path: string;
  publicUrl: string | null;
  mimeType: string;
  byteSize: number;
  manifest: Record<string, unknown>;
}

type BlobPutOptions = {
  access: "public";
  token?: string;
  contentType: string;
  addRandomSuffix?: boolean;
  allowOverwrite?: boolean;
};

type BlobPut = (
  pathname: string,
  body: Buffer | string,
  options: BlobPutOptions
) => Promise<{ url: string }>;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function asStringArray(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function short(value: unknown, maxLength: number) {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function joinPublicUrl(baseUrl: string | null | undefined, artifactPath: string) {
  if (!baseUrl) return null;
  return `${baseUrl.replace(/\/+$/, "")}/${artifactPath.replace(/\\/g, "/").replace(/^\/+/, "")}`;
}

function extensionFor(format: string) {
  return format === "jpeg" ? "jpg" : format;
}

function imageMimeTypeFor(format: "png" | "webp" | "jpeg") {
  if (format === "jpeg") return "image/jpeg";
  if (format === "webp") return "image/webp";
  return "image/png";
}

function extractOpenAIImageError(payload: unknown) {
  const record = asRecord(payload);
  const error = asRecord(record?.error);
  return typeof error?.message === "string" ? error.message : "unknown_error";
}

export function buildInstagramCardImagePrompts({
  brandName,
  title,
  outputJson
}: {
  brandName: string;
  title: string;
  outputJson: Record<string, unknown>;
}): InstagramCardImagePrompt[] {
  const slides = Array.isArray(outputJson.slides) ? outputJson.slides : [];
  const hashtags = asStringArray(outputJson.hashtags).join(" ");
  return slides.map((slide, slideIndex) => {
    const record = asRecord(slide) ?? {};
    const index = Number(record.index ?? slideIndex + 1) || slideIndex + 1;
    const role = typeof record.role === "string" ? record.role : "slide";
    const headline = short(record.headline, 80);
    const body = short(record.body, 180);
    return {
      index,
      role,
      prompt: [
        "Instagram 카드뉴스 전체 이미지를 생성하세요.",
        "정방형 1080x1080 카드 한 장으로 완성된 디자인이어야 합니다.",
        "텍스트, 배경, 타이포그래피, 여백, 장식 요소까지 모두 이미지 안에 포함하세요.",
        "한국어 텍스트를 최대한 정확하게 이미지에 넣으세요.",
        "브랜드형 콘텐츠처럼 깔끔하고 읽기 쉬운 편집 디자인을 사용하세요.",
        "스톡사진 느낌보다 정보형 카드뉴스 디자인을 우선하세요.",
        "첫 장은 강한 훅이 보이는 카드로 구성하세요. 사용자가 스크롤을 멈추고 읽고 싶게 만드는 문장이어야 합니다.",
        "이후 카드는 공감, 정보성, 사례 정리, 문제 인식, 실용 인사이트 중 내용에 맞는 흐름으로 구성하세요.",
        "필요하면 놀라움, 공감, 불안, 욕망 같은 심리적 동기를 시각적으로 활용해도 됩니다.",
        "입력에 없는 사실, 숫자, 가격, 효능, 보장, 과장, 공포 조장, 클릭베이트는 만들지 마세요.",
        "로고나 브랜드명을 직접 삽입하지 마세요.",
        `Card news title: ${title}`,
        `Slide ${index} role: ${role}`,
        `Main headline text: ${headline}`,
        `Body text: ${body}`,
        hashtags ? `Optional hashtag context: ${hashtags}` : "",
        "Do not include watermarks, UI chrome, fake app screens, QR codes, or unreadable tiny text."
      ].filter(Boolean).join("\n")
    };
  });
}

export async function generateInstagramCardImagesWithOpenAI({
  apiKey,
  model,
  size,
  quality,
  outputFormat,
  moderation,
  slides,
  fetchImpl = fetch,
  timeoutMs = 30000
}: {
  apiKey: string;
  model: string;
  size: string;
  quality: string;
  outputFormat: "png" | "webp" | "jpeg";
  moderation?: "low" | "auto";
  slides: InstagramCardImagePrompt[];
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<GeneratedInstagramCardImages> {
  const images: GeneratedInstagramCardImage[] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;

  for (const slide of slides) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    const body: Record<string, unknown> = {
      model,
      prompt: slide.prompt,
      size,
      quality,
      output_format: outputFormat
    };
    if (moderation) {
      body.moderation = moderation;
    }
    try {
      response = await fetchImpl("https://api.openai.com/v1/images/generations", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error("openai_image_generation_timeout");
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
    const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) {
      throw new Error(`openai_image_generation_failed:${response.status}:${extractOpenAIImageError(payload)}`);
    }
    const firstImage = Array.isArray(payload.data) ? asRecord(payload.data[0]) : null;
    if (!firstImage || typeof firstImage.b64_json !== "string") {
      throw new Error("openai_image_generation_missing_b64_json");
    }
    const usage = asRecord(payload.usage) ?? {};
    inputTokens += Number(usage.input_tokens ?? usage.inputTokens ?? 0) || 0;
    outputTokens += Number(usage.output_tokens ?? usage.outputTokens ?? 0) || 0;
    totalTokens += Number(usage.total_tokens ?? usage.totalTokens ?? 0) || 0;
    images.push({
      index: slide.index,
      prompt: slide.prompt,
      b64Json: firstImage.b64_json,
      revisedPrompt: typeof firstImage.revised_prompt === "string" ? firstImage.revised_prompt : null
    });
  }

  return {
    images,
    usage: { inputTokens, outputTokens, totalTokens },
    responseMetadata: {
      imageCount: images.length,
      model,
      size,
      quality,
      outputFormat,
      moderation: moderation ?? null
    }
  };
}

export async function writeInstagramImageArtifact({
  storageDir,
  publicBaseUrl,
  brandId,
  outputId,
  outputFormat,
  images
}: {
  storageDir: string;
  publicBaseUrl?: string | null;
  brandId: string;
  outputId: string;
  outputFormat: "png" | "webp" | "jpeg";
  images: GeneratedInstagramCardImage[];
}): Promise<InstagramImageArtifact> {
  const bucket = "rendered-content";
  const artifactBasePath = `instagram/${brandId}/${outputId}`;
  const absoluteDir = path.join(storageDir, bucket, artifactBasePath);
  await mkdir(absoluteDir, { recursive: true });

  const extension = extensionFor(outputFormat);
  const writtenImages = [];
  for (const image of images) {
    const fileName = `slide-${String(image.index).padStart(2, "0")}.${extension}`;
    const artifactPath = `${artifactBasePath}/${fileName}`;
    const buffer = Buffer.from(image.b64Json, "base64");
    await writeFile(path.join(absoluteDir, fileName), buffer);
    writtenImages.push({
      index: image.index,
      path: `${bucket}/${artifactPath}`,
      publicUrl: joinPublicUrl(publicBaseUrl, `${bucket}/${artifactPath}`),
      prompt: image.prompt,
      revisedPrompt: image.revisedPrompt ?? null,
      byteSize: buffer.byteLength
    });
  }

  const manifest = {
    type: "instagram_card_news_image_generation",
    promptVersion: INSTAGRAM_CARD_IMAGE_PROMPT_VERSION,
    outputId,
    images: writtenImages
  };
  const manifestBuffer = Buffer.from(JSON.stringify(manifest, null, 2));
  const manifestArtifactPath = `${artifactBasePath}/manifest.json`;
  await writeFile(path.join(absoluteDir, "manifest.json"), manifestBuffer);

  return {
    bucket,
    path: manifestArtifactPath,
    publicUrl: joinPublicUrl(publicBaseUrl, `${bucket}/${manifestArtifactPath}`),
    mimeType: "application/json",
    byteSize: manifestBuffer.byteLength,
    manifest
  };
}

export async function writeInstagramBlobImageArtifact({
  token,
  brandId,
  outputId,
  outputFormat,
  images,
  putBlob = putVercelBlob as BlobPut
}: {
  token?: string;
  brandId: string;
  outputId: string;
  outputFormat: "png" | "webp" | "jpeg";
  images: GeneratedInstagramCardImage[];
  putBlob?: BlobPut;
}): Promise<InstagramImageArtifact> {
  const bucket = "rendered-content";
  const artifactBasePath = `instagram/${brandId}/${outputId}`;
  const blobBasePath = `${bucket}/${artifactBasePath}`;
  const extension = extensionFor(outputFormat);
  const contentType = imageMimeTypeFor(outputFormat);
  const writtenImages = [];

  for (const image of images) {
    const fileName = `slide-${String(image.index).padStart(2, "0")}.${extension}`;
    const blobPath = `${blobBasePath}/${fileName}`;
    const buffer = Buffer.from(image.b64Json, "base64");
    const uploaded = await putBlob(blobPath, buffer, {
      access: "public",
      token,
      contentType,
      addRandomSuffix: false,
      allowOverwrite: true
    });
    writtenImages.push({
      index: image.index,
      path: blobPath,
      publicUrl: uploaded.url,
      prompt: image.prompt,
      revisedPrompt: image.revisedPrompt ?? null,
      byteSize: buffer.byteLength
    });
  }

  const manifest = {
    type: "instagram_card_news_image_generation",
    promptVersion: INSTAGRAM_CARD_IMAGE_PROMPT_VERSION,
    outputId,
    images: writtenImages
  };
  const manifestBuffer = Buffer.from(JSON.stringify(manifest, null, 2));
  const manifestArtifactPath = `${artifactBasePath}/manifest.json`;
  const manifestBlobPath = `${bucket}/${manifestArtifactPath}`;
  const uploadedManifest = await putBlob(manifestBlobPath, manifestBuffer, {
    access: "public",
    token,
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite: true
  });

  return {
    bucket,
    path: manifestArtifactPath,
    publicUrl: uploadedManifest.url,
    mimeType: "application/json",
    byteSize: manifestBuffer.byteLength,
    manifest
  };
}
