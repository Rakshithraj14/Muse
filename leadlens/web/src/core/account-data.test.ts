import { describe, expect, it, vi } from "vitest";
import { ACCOUNT_DATA_KEYS, clearLocalAccountStorage } from "./account-data";
import { memoryStorage } from "./memory-storage";
import { ApiClient, ApiError, NetworkError } from "./sync/api-client";

describe("clearLocalAccountStorage", () => {
  it("removes all account/data keys while keeping theme preference", () => {
    const storage = memoryStorage();
    for (const key of ACCOUNT_DATA_KEYS) storage.setItem(key, "x");
    storage.setItem("leadlens.theme", "light");

    clearLocalAccountStorage(storage);

    for (const key of ACCOUNT_DATA_KEYS) expect(storage.getItem(key)).toBeNull();
    expect(storage.getItem("leadlens.theme")).toBe("light");
  });

  it("does not throw if storage refuses removals", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken: Storage = {
      length: 0,
      key: () => null,
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {
        throw new Error("blocked");
      },
      clear: () => {},
    };
    expect(() => clearLocalAccountStorage(broken)).not.toThrow();
    vi.restoreAllMocks();
  });
});

describe("ApiClient account export and deletion", () => {
  it("exports JSON and CSV blobs with Authorization header", async () => {
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes("format=csv")) {
        return new Response("\uFEFFSection,Record,Field,Value\r\n", {
          status: 200,
          headers: { "Content-Type": "text/csv; charset=utf-8" },
        });
      }
      return Response.json({ format: "leadlens-account", version: 1 });
    });
    const client = new ApiClient("https://api.example.com", fetcher as unknown as typeof fetch);

    const jsonBlob = await client.exportAccount("tok", "json");
    expect(jsonBlob.type).toContain("application/json");
    expect(await jsonBlob.text()).toContain("leadlens-account");

    const csvBlob = await client.exportAccount("tok", "csv");
    expect(csvBlob.type).toContain("text/csv");
    expect(await csvBlob.text()).toContain("Section,Record,Field,Value");
  });

  it("surfaces 409 owns_teams with team list and handles 503 / network failures", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          {
            error: { code: "owns_teams", message: "Owns teams." },
            teams: [{ id: "t1", name: "Expo", memberCount: 3 }],
          },
          { status: 409 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json(
          { error: { code: "storage_unavailable", message: "Try again." } },
          { status: 503, headers: { "Retry-After": "5" } },
        ),
      )
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(Response.json({ deleted: true }, { status: 200 }));

    const client = new ApiClient("https://api.example.com", fetcher as unknown as typeof fetch);

    try {
      await client.deleteAccount("tok");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      const apiError = error as ApiError;
      expect(apiError.status).toBe(409);
      expect(apiError.code).toBe("owns_teams");
      expect(apiError.teams).toEqual([{ id: "t1", name: "Expo", memberCount: 3 }]);
    }

    await expect(client.deleteAccount("tok", ["t1"])).rejects.toMatchObject({
      status: 503,
      code: "storage_unavailable",
      retryAfterMs: 5000,
    });
    await expect(client.deleteAccount("tok", ["t1"])).rejects.toBeInstanceOf(NetworkError);

    expect(await client.deleteAccount("tok", ["t1"])).toEqual({ deleted: true });
    expect(fetcher.mock.calls[3]?.[0]).toBe("https://api.example.com/account?deleteTeams=t1");
  });
});
