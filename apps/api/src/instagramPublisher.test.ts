import { describe, expect, it, vi } from "vitest";
import { publishInstagramCarouselWithMeta } from "./instagramPublisher";

describe("instagramPublisher", () => {
  it("publishes generated card images as an Instagram carousel", async () => {
    const requests: Array<{ url: string; body: Record<string, string> }> = [];
    const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
      if (!init || init.method === "GET") {
        return new Response(JSON.stringify({ status_code: "FINISHED" }), { status: 200, headers: { "content-type": "application/json" } });
      }
      const body = Object.fromEntries(new URLSearchParams(String(init?.body)));
      requests.push({ url, body });
      const responseId = `media-${requests.length}`;
      return new Response(JSON.stringify({ id: responseId }), { status: 200, headers: { "content-type": "application/json" } });
    });

    const result = await publishInstagramCarouselWithMeta({
      accessToken: "meta-token",
      instagramBusinessAccountId: "17890000000000000",
      imageUrls: ["https://cdn.example.com/slide-1.png", "https://cdn.example.com/slide-2.png"],
      caption: "제주 가족여행 숙소 선택법",
      fetchImpl: fetchSpy as any
    });

    expect(fetchSpy).toHaveBeenCalledTimes(7);
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://graph.facebook.com/v20.0/media-1?fields=status_code&access_token=meta-token",
      expect.objectContaining({ method: "GET" })
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://graph.facebook.com/v20.0/media-2?fields=status_code&access_token=meta-token",
      expect.objectContaining({ method: "GET" })
    );
    expect(requests[0]).toMatchObject({
      url: "https://graph.facebook.com/v20.0/17890000000000000/media",
      body: {
        image_url: "https://cdn.example.com/slide-1.png",
        is_carousel_item: "true",
        access_token: "meta-token"
      }
    });
    expect(requests[2].body).toMatchObject({
      media_type: "CAROUSEL",
      children: "media-1,media-2",
      caption: "제주 가족여행 숙소 선택법"
    });
    expect(requests[3]).toMatchObject({
      url: "https://graph.facebook.com/v20.0/17890000000000000/media_publish",
      body: {
        creation_id: "media-3",
        access_token: "meta-token"
      }
    });
    expect(result).toEqual({ externalPostId: "media-4", publishedUrl: null });
  });

  it("waits until Meta media containers finish processing before publishing", async () => {
    const statusByContainer = new Map<string, string[]>([
      ["media-1", ["IN_PROGRESS", "FINISHED"]],
      ["media-2", ["FINISHED"]],
      ["media-3", ["IN_PROGRESS", "IN_PROGRESS", "FINISHED"]]
    ]);
    const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
      if (!init || init.method === "GET") {
        const containerId = String(url).match(/\/v20\.0\/([^?]+)/)?.[1] ?? "";
        const statuses = statusByContainer.get(containerId) ?? ["FINISHED"];
        const status = statuses.shift() ?? "FINISHED";
        return new Response(JSON.stringify({ status_code: status }), { status: 200, headers: { "content-type": "application/json" } });
      }
      const body = Object.fromEntries(new URLSearchParams(String(init?.body)));
      const id = body.media_type === "CAROUSEL"
        ? "media-3"
        : String(url).endsWith("/media_publish")
          ? "published-1"
          : body.image_url?.includes("slide-1")
            ? "media-1"
            : "media-2";
      return new Response(JSON.stringify({ id }), { status: 200, headers: { "content-type": "application/json" } });
    });

    const result = await publishInstagramCarouselWithMeta({
      accessToken: "meta-token",
      instagramBusinessAccountId: "17890000000000000",
      imageUrls: ["https://cdn.example.com/slide-1.png", "https://cdn.example.com/slide-2.png"],
      caption: "제주 가족여행 숙소 선택법",
      fetchImpl: fetchSpy as any,
      statusPollIntervalMs: 1
    });

    expect(result.externalPostId).toBe("published-1");
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://graph.facebook.com/v20.0/media-3?fields=status_code&access_token=meta-token",
      expect.objectContaining({ method: "GET" })
    );
  });

  it("uses a five-minute default polling window for Meta media processing", async () => {
    const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
      if (!init || init.method === "GET") {
        return new Response(JSON.stringify({ status_code: "IN_PROGRESS" }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ id: "media-1" }), { status: 200, headers: { "content-type": "application/json" } });
    });

    await expect(publishInstagramCarouselWithMeta({
      accessToken: "meta-token",
      instagramBusinessAccountId: "17890000000000000",
      imageUrls: ["https://cdn.example.com/slide-1.png"],
      caption: "제주 가족여행 숙소 선택법",
      fetchImpl: fetchSpy as any,
      statusPollIntervalMs: 1
    })).rejects.toThrow("instagram_media_container_timeout");

    const statusCalls = fetchSpy.mock.calls.filter((call) => String(call[0]).includes("fields=status_code"));
    expect(statusCalls).toHaveLength(60);
  });
});
