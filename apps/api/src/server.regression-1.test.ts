import { describe, expect, it, vi } from "vitest";
import { createServer } from "./server";

describe("server regressions", () => {
  it("rejects blank Webflow mapping identifiers before calling the repository", async () => {
    const saveWebflowMapping = vi.fn();
    const app = createServer({ repository: { saveWebflowMapping } as any });

    const response = await app.inject({
      method: "PUT",
      url: "/brands/brand-1/channels/webflow/mapping",
      payload: {
        siteId: " ",
        collectionId: "",
        fieldMap: { title: "name", body: "post-body" }
      }
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "webflow_mapping_required" });
    expect(saveWebflowMapping).not.toHaveBeenCalled();
  });
});
