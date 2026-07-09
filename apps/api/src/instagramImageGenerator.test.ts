import { describe, expect, it, vi } from "vitest";
import { buildInstagramCardImagePrompts, generateInstagramCardImagesWithOpenAI, writeInstagramBlobImageArtifact } from "./instagramImageGenerator";

const instagramOutputJson = {
  format: "card_news",
  template: "instagram-card-news-v1",
  dimensions: { width: 1080, height: 1080 },
  slides: [
    { index: 1, role: "hook", headline: "제주 가족여행 숙소 선택법", body: "숙소 위치가 여행 만족도를 바꿉니다" },
    { index: 2, role: "problem", headline: "고객이 막히는 지점", body: "숙소 후기는 많은데 우리 가족에게 맞는 기준은 찾기 어렵습니다" }
  ],
  caption: "제주 가족여행 숙소 선택법",
  hashtags: ["#제주여행", "#가족여행"]
};

describe("instagramImageGenerator", () => {
  it("builds one full-slide image prompt per Instagram card-news slide", () => {
    const prompts = buildInstagramCardImagePrompts({
      brandName: "Jeju Pilot",
      title: "제주 가족여행 숙소 선택법",
      outputJson: instagramOutputJson
    });

    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toMatchObject({
      index: 1,
      role: "hook"
    });
    expect(prompts[0].prompt).toContain("1080x1080");
    expect(prompts[0].prompt).toContain("제주 가족여행 숙소 선택법");
    expect(prompts[0].prompt).toContain("카드뉴스 전체 이미지를 생성");
    expect(prompts[0].prompt).toContain("첫 장은 강한 훅");
    expect(prompts[0].prompt).toContain("공감, 정보성, 사례 정리, 문제 인식, 실용 인사이트");
    expect(prompts[0].prompt).toContain("입력에 없는 사실");
    expect(prompts[0].prompt).not.toContain("Brand: Jeju Pilot");
  });

  it("calls OpenAI image generation once per slide and returns base64 images", async () => {
    const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({
        model: "gpt-image-2",
        size: "1024x1024",
        quality: "medium",
        output_format: "png",
        moderation: "auto"
      });
      expect(body.prompt).toContain("카드뉴스 전체 이미지를 생성");
      return new Response(JSON.stringify({
        data: [{ b64_json: Buffer.from(`image-${body.prompt.slice(0, 6)}`).toString("base64") }],
        usage: { input_tokens: 10, output_tokens: 20, total_tokens: 30 }
      }), { status: 200, headers: { "content-type": "application/json" } });
    });

    const result = await generateInstagramCardImagesWithOpenAI({
      apiKey: "sk-test",
      model: "gpt-image-2",
      size: "1024x1024",
      quality: "medium",
      outputFormat: "png",
      moderation: "auto",
      fetchImpl: fetchSpy as any,
      slides: buildInstagramCardImagePrompts({
        brandName: "Jeju Pilot",
        title: "제주 가족여행 숙소 선택법",
        outputJson: instagramOutputJson
      })
    });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy).toHaveBeenCalledWith("https://api.openai.com/v1/images/generations", expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({ Authorization: "Bearer sk-test" })
    }));
    expect(result.images).toHaveLength(2);
    expect(result.usage).toEqual({ inputTokens: 20, outputTokens: 40, totalTokens: 60 });
  });

  it("uploads generated Instagram images and manifest to Vercel Blob", async () => {
    const uploads: Array<{ path: string; body: unknown; options: Record<string, unknown> }> = [];
    const artifact = await writeInstagramBlobImageArtifact({
      token: "vercel-blob-token",
      brandId: "brand-1",
      outputId: "output-1",
      outputFormat: "png",
      images: [
        {
          index: 1,
          prompt: "slide prompt 1",
          b64Json: Buffer.from("slide-one").toString("base64")
        },
        {
          index: 2,
          prompt: "slide prompt 2",
          b64Json: Buffer.from("slide-two").toString("base64"),
          revisedPrompt: "revised slide prompt 2"
        }
      ],
      putBlob: async (path, body, options) => {
        uploads.push({ path, body, options });
        return { url: `https://blob.example.com/${path}` };
      }
    });

    expect(uploads.map((upload) => upload.path)).toEqual([
      "rendered-content/instagram/brand-1/output-1/slide-01.png",
      "rendered-content/instagram/brand-1/output-1/slide-02.png",
      "rendered-content/instagram/brand-1/output-1/manifest.json"
    ]);
    expect(uploads[0].body).toEqual(Buffer.from("slide-one"));
    expect(uploads[0].options).toMatchObject({
      access: "public",
      token: "vercel-blob-token",
      contentType: "image/png"
    });
    expect(uploads[2].options).toMatchObject({
      access: "public",
      token: "vercel-blob-token",
      contentType: "application/json"
    });
    expect(artifact).toMatchObject({
      bucket: "rendered-content",
      path: "instagram/brand-1/output-1/manifest.json",
      publicUrl: "https://blob.example.com/rendered-content/instagram/brand-1/output-1/manifest.json",
      mimeType: "application/json"
    });
    expect(artifact.manifest).toMatchObject({
      type: "instagram_card_news_image_generation",
      outputId: "output-1",
      images: [
        {
          index: 1,
          path: "rendered-content/instagram/brand-1/output-1/slide-01.png",
          publicUrl: "https://blob.example.com/rendered-content/instagram/brand-1/output-1/slide-01.png",
          byteSize: Buffer.byteLength("slide-one")
        },
        {
          index: 2,
          publicUrl: "https://blob.example.com/rendered-content/instagram/brand-1/output-1/slide-02.png",
          revisedPrompt: "revised slide prompt 2"
        }
      ]
    });
  });
});
