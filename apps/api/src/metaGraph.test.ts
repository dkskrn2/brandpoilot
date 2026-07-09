import { describe, expect, it, vi } from "vitest";
import { resolveInstagramConnection } from "./metaGraph";

describe("metaGraph", () => {
  it("resolves an Instagram business account from managed pages", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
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
      return new Response(JSON.stringify({
        data: [
          { permission: "instagram_basic", status: "granted" },
          { permission: "pages_show_list", status: "declined" }
        ]
      }), { status: 200, headers: { "content-type": "application/json" } });
    });

    await expect(resolveInstagramConnection({
      accessToken: "USER_TOKEN",
      fetchImpl: fetchImpl as unknown as typeof fetch
    })).resolves.toEqual({
      accessToken: "PAGE_TOKEN_123456",
      instagramBusinessAccountId: "17890000000000000",
      instagramUsername: "growthline352",
      pageId: "page-1",
      pageName: "Brand Pilot",
      scopes: ["instagram_basic"]
    });
  });

  it("fails clearly when no page has a connected Instagram business account", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      data: [{ id: "page-1", name: "Brand Pilot" }]
    }), { status: 200, headers: { "content-type": "application/json" } }));

    await expect(resolveInstagramConnection({
      accessToken: "USER_TOKEN",
      fetchImpl: fetchImpl as unknown as typeof fetch
    })).rejects.toThrow("meta_instagram_business_account_not_found");
  });
});
