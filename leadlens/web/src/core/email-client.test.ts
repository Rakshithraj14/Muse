import { describe, expect, it, vi } from "vitest";
import { blockedStorage } from "../storage";
import {
  buildEmailUrl,
  createEmailClientStore,
  EMAIL_CLIENT_OPTIONS,
  EMAIL_CLIENT_STORAGE_KEY,
  isEmailClient,
} from "./email-client";
import { memoryStorage } from "./memory-storage";

describe("isEmailClient", () => {
  it("accepts only supported email client ids", () => {
    expect(isEmailClient("gmail")).toBe(true);
    expect(isEmailClient("outlook")).toBe(true);
    expect(isEmailClient("yahoo")).toBe(true);
    expect(isEmailClient("mailto")).toBe(true);
    expect(isEmailClient("thunderbird")).toBe(false);
    expect(isEmailClient("")).toBe(false);
    expect(isEmailClient(null)).toBe(false);
    expect(isEmailClient(42)).toBe(false);
  });

  it("exposes all four options in order", () => {
    expect(EMAIL_CLIENT_OPTIONS.map((o) => o.value)).toEqual(["gmail", "outlook", "yahoo", "mailto"]);
  });
});

describe("buildEmailUrl", () => {
  const draft = {
    to: "meera@northline.example",
    subject: "Great meeting you at R&D #1",
    body: "Hi Meera,\r\nIt was great meeting you!",
  };

  it("builds a prefilled Gmail compose URL", () => {
    const url = buildEmailUrl("gmail", draft)!;
    expect(url).toBe(
      "https://mail.google.com/mail/?view=cm&fs=1&to=meera%40northline.example&su=Great%20meeting%20you%20at%20R%26D%20%231&body=Hi%20Meera%2C%0AIt%20was%20great%20meeting%20you!",
    );
  });

  it("builds a prefilled Outlook compose URL", () => {
    const url = buildEmailUrl("outlook", draft)!;
    expect(url).toBe(
      "https://outlook.office.com/mail/deeplink/compose?to=meera%40northline.example&subject=Great%20meeting%20you%20at%20R%26D%20%231&body=Hi%20Meera%2C%0AIt%20was%20great%20meeting%20you!",
    );
  });

  it("builds a prefilled Yahoo compose URL", () => {
    const url = buildEmailUrl("yahoo", draft)!;
    expect(url).toBe(
      "https://compose.mail.yahoo.com/?to=meera%40northline.example&subject=Great%20meeting%20you%20at%20R%26D%20%231&body=Hi%20Meera%2C%0AIt%20was%20great%20meeting%20you!",
    );
  });

  it("builds a prefilled mailto URL without header injection", () => {
    expect(buildEmailUrl("mailto", draft)).toBe(
      "mailto:meera@northline.example?subject=Great%20meeting%20you%20at%20R%26D%20%231&body=Hi%20Meera%2C%0AIt%20was%20great%20meeting%20you!",
    );
    expect(
      buildEmailUrl("mailto", { to: "a@b.example?bcc=x@y.example", subject: "Hi" }),
    ).toBe("mailto:a@b.example%3Fbcc%3Dx@y.example?subject=Hi");
  });

  it("omits empty subject and body params", () => {
    expect(buildEmailUrl("gmail", { to: "meera@northline.example" })).toBe(
      "https://mail.google.com/mail/?view=cm&fs=1&to=meera%40northline.example",
    );
    expect(buildEmailUrl("outlook", { to: "meera@northline.example", subject: "  ", body: "" })).toBe(
      "https://outlook.office.com/mail/deeplink/compose?to=meera%40northline.example",
    );
    expect(buildEmailUrl("yahoo", { to: "meera@northline.example" })).toBe(
      "https://compose.mail.yahoo.com/?to=meera%40northline.example",
    );
    expect(buildEmailUrl("mailto", { to: "meera@northline.example" })).toBe(
      "mailto:meera@northline.example",
    );
  });

  it("returns null when recipient email is missing or blank", () => {
    expect(buildEmailUrl("gmail", { to: "" })).toBeNull();
    expect(buildEmailUrl("mailto", { to: "   ", subject: "Hello" })).toBeNull();
  });
});

describe("createEmailClientStore", () => {
  it("reads null initially, saves choice, notifies listeners, and clears", () => {
    const storage = memoryStorage();
    const store = createEmailClientStore(storage);
    const onChange = vi.fn();
    const unsubscribe = store.subscribe(onChange);

    expect(store.get()).toBeNull();
    expect(store.set("outlook")).toBe(true);
    expect(store.get()).toBe("outlook");
    expect(storage.getItem(EMAIL_CLIENT_STORAGE_KEY)).toBe("outlook");
    expect(onChange).toHaveBeenCalledTimes(1);

    expect(store.clear()).toBe(true);
    expect(store.get()).toBeNull();
    expect(storage.getItem(EMAIL_CLIENT_STORAGE_KEY)).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(2);

    unsubscribe();
    store.set("gmail");
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("ignores unknown or corrupted stored values", () => {
    const storage = memoryStorage();
    storage.setItem(EMAIL_CLIENT_STORAGE_KEY, "invalid-app");
    const store = createEmailClientStore(storage);
    expect(store.get()).toBeNull();
  });

  it("falls back to in-memory preference when storage is blocked", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = createEmailClientStore(blockedStorage());
    expect(store.get()).toBeNull();
    expect(store.set("gmail")).toBe(false);
    expect(store.get()).toBe("gmail");
    // blockedStorage().removeItem is a no-op, so clearing succeeds and drops the in-memory value.
    expect(store.clear()).toBe(true);
    expect(store.get()).toBeNull();
  });

  it("handles storage.removeItem throwing unexpectedly", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const storage = memoryStorage();
    storage.setItem(EMAIL_CLIENT_STORAGE_KEY, "gmail");
    const store = createEmailClientStore({
      ...storage,
      getItem: (k) => storage.getItem(k),
      setItem: (k, v) => storage.setItem(k, v),
      removeItem: () => {
        throw new Error("denied");
      },
    });
    expect(store.clear()).toBe(false);
  });

  it("handles storage.getItem throwing unexpectedly", () => {
    const throwing: Storage = {
      ...memoryStorage(),
      getItem: () => {
        throw new Error("denied");
      },
    };
    const store = createEmailClientStore(throwing);
    expect(store.get()).toBeNull();
  });
});
