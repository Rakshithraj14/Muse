import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EmailAction } from "./components/EmailAction";
import { EmailChooserOptions } from "./components/EmailChooserSheet";
import { EmailClientSetting } from "./components/EmailClientSetting";
import { clearEmailClient, setEmailClient } from "./email-client";

afterEach(() => {
  clearEmailClient();
  vi.restoreAllMocks();
});

describe("EmailChooserOptions markup", () => {
  it("renders Gmail, Outlook, Yahoo Mail, and Device default with prefilled links", () => {
    const html = renderToStaticMarkup(
      createElement(EmailChooserOptions, {
        draft: {
          to: "meera@northline.example",
          subject: "Great meeting you at Expo",
          body: "Hi Meera",
        },
        onSelect: vi.fn(),
      }),
    );

    expect(html).toContain("https://mail.google.com/mail/?view=cm&amp;fs=1&amp;to=meera%40northline.example&amp;su=Great%20meeting%20you%20at%20Expo&amp;body=Hi%20Meera");
    expect(html).toContain("https://outlook.office.com/mail/deeplink/compose?to=meera%40northline.example&amp;subject=Great%20meeting%20you%20at%20Expo&amp;body=Hi%20Meera");
    expect(html).toContain("https://compose.mail.yahoo.com/?to=meera%40northline.example&amp;subject=Great%20meeting%20you%20at%20Expo&amp;body=Hi%20Meera");
    expect(html).toContain("mailto:meera@northline.example?subject=Great%20meeting%20you%20at%20Expo&amp;body=Hi%20Meera");
    expect(html).toContain("Gmail");
    expect(html).toContain("Outlook");
    expect(html).toContain("Yahoo Mail");
    expect(html).toContain("Device default");
    expect(html).not.toContain("—");
  });
});

describe("EmailAction markup", () => {
  it("renders a button that opens the chooser when no preference is saved", () => {
    const html = renderToStaticMarkup(
      createElement(
        EmailAction,
        { draft: { to: "meera@northline.example" }, className: "action-tile", children: "Email" },
      ),
    );
    expect(html).toContain("<button");
    expect(html).toContain('aria-haspopup="dialog"');
  });

  it("renders nothing when email is blank", () => {
    const html = renderToStaticMarkup(
      createElement(
        EmailAction,
        { draft: { to: "  " }, className: "action-tile", children: "Email" },
      ),
    );
    expect(html).toBe("");
  });

  it("sets up the saved client store for direct links", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(() => setEmailClient("gmail")).not.toThrow();
  });
});

describe("EmailClientSetting markup", () => {
  it("renders all email providers and Ask every time radio option", () => {
    const html = renderToStaticMarkup(createElement(EmailClientSetting));
    expect(html).toContain("Preferred email app");
    expect(html).toContain("Gmail");
    expect(html).toContain("Outlook");
    expect(html).toContain("Yahoo Mail");
    expect(html).toContain("Device default");
    expect(html).toContain("Ask every time");
    expect(html).toContain('type="radio"');
    expect(html).not.toContain("—");
  });
});
