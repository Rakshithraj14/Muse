import { afterEach, expect, it, vi } from "vitest";
import { readSyncConfig } from "./config";

const complete = {
  VITE_SYNC_ENABLED: "true",
  VITE_API_URL: "https://api.example.com/",
  VITE_GOOGLE_CLIENT_ID: "123.apps.googleusercontent.com",
};

afterEach(() => void vi.restoreAllMocks());

it("is off unless it is switched on", () => {
  expect(readSyncConfig({})).toBeNull();
  expect(readSyncConfig({ ...complete, VITE_SYNC_ENABLED: "false" })).toBeNull();
});

it("gives the settings when all are there", () => {
  expect(readSyncConfig(complete)).toEqual({
    apiUrl: "https://api.example.com",
    googleClientId: complete.VITE_GOOGLE_CLIENT_ID,
  });
  expect(readSyncConfig({ ...complete, VITE_API_URL: "http://localhost:8787" })).not.toBeNull();
});

it.each([
  { VITE_API_URL: "" },
  { VITE_API_URL: "http://api.example.com" },
  { VITE_API_URL: "http://localhost.example.com" },
  { VITE_GOOGLE_CLIENT_ID: "" },
  { VITE_GOOGLE_CLIENT_ID: "REPLACE_WITH_GOOGLE_CLIENT_ID" },
])("stays off, and says so, with %o", (setting) => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(readSyncConfig({ ...complete, ...setting })).toBeNull();
  expect(error).toHaveBeenCalled();
});
