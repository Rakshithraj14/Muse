import { useState } from "react";
import { EMAIL_CLIENT_OPTIONS, type EmailClient } from "../core/email-client";
import { clearEmailClient, setEmailClient, useEmailClient } from "../email-client";
import { EmailClientBadge } from "./EmailChooserSheet";
import { Icon } from "./Icon";

/** Preferred email app selector rendered inside Settings > General. */
export function EmailClientSetting() {
  const selected = useEmailClient();
  const [storageWarning, setStorageWarning] = useState(false);

  function choose(next: EmailClient | null) {
    const ok = next === null ? clearEmailClient() : setEmailClient(next);
    setStorageWarning(!ok);
  }

  return (
    <section className="space-y-3">
      <div className="space-y-1">
        <h2>Preferred email app</h2>
        <p className="text-[0.875rem] text-muted">
          Used when you tap Email on a lead or visiting card.
        </p>
      </div>

      <div className="panel space-y-2 p-2.5 sm:p-3">
        <fieldset className="space-y-1.5">
          <legend className="sr-only">Preferred email app</legend>

          {EMAIL_CLIENT_OPTIONS.map((option) => {
            const active = selected === option.value;
            return (
              <label
                key={option.value}
                className={`flex min-h-15 cursor-pointer items-center gap-3 rounded-[18px] border px-3 py-2.5 transition-[background-color,border-color] duration-150 has-focus-visible:outline-2 has-focus-visible:outline-accent-text ${
                  active
                    ? "border-accent-text/55 bg-accent-soft"
                    : "border-transparent bg-panel-subtle/70 hover:border-hairline hover:bg-pill"
                }`}
              >
                <input
                  type="radio"
                  name="preferred-email-app"
                  value={option.value}
                  checked={active}
                  onChange={() => choose(option.value)}
                  className="sr-only"
                />
                <EmailClientBadge client={option.value} className="size-10" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[0.9375rem] leading-tight font-bold text-text">
                    {option.label}
                  </span>
                  <span className="mt-0.5 block text-[0.8125rem] font-medium text-muted">
                    {option.description}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className={`flex size-6 shrink-0 items-center justify-center rounded-full border transition-colors ${
                    active
                      ? "border-accent bg-accent text-on-accent"
                      : "border-border bg-input text-transparent"
                  }`}
                >
                  <Icon name="check" className="size-3.5" strokeWidth={2.8} />
                </span>
              </label>
            );
          })}

          <label
            className={`flex min-h-13 cursor-pointer items-center gap-3 rounded-[18px] border px-3 py-2 transition-[background-color,border-color] duration-150 has-focus-visible:outline-2 has-focus-visible:outline-accent-text ${
              selected === null
                ? "border-accent-text/55 bg-accent-soft"
                : "border-transparent bg-transparent hover:border-hairline hover:bg-pill/70"
            }`}
          >
            <input
              type="radio"
              name="preferred-email-app"
              value="ask"
              checked={selected === null}
              onChange={() => choose(null)}
              className="sr-only"
            />
            <span
              aria-hidden="true"
              className="flex size-10 shrink-0 items-center justify-center rounded-[14px] border border-hairline bg-input text-muted"
            >
              <Icon name="list" className="size-4.5" strokeWidth={2} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[0.9375rem] leading-tight font-bold text-text">
                Ask every time
              </span>
              <span className="mt-0.5 block text-[0.8125rem] font-medium text-muted">
                Show the email chooser sheet on tap
              </span>
            </span>
            <span
              aria-hidden="true"
              className={`flex size-6 shrink-0 items-center justify-center rounded-full border transition-colors ${
                selected === null
                  ? "border-accent bg-accent text-on-accent"
                  : "border-border bg-input text-transparent"
              }`}
            >
              <Icon name="check" className="size-3.5" strokeWidth={2.8} />
            </span>
          </label>
        </fieldset>

        {storageWarning && (
          <p role="status" className="px-2 pb-1 text-[0.8125rem] font-semibold text-warning">
            Saved for this visit only. Browser storage may be blocked.
          </p>
        )}
      </div>
    </section>
  );
}
