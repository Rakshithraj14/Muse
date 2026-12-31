import type { Env } from "../router";

export interface MailMessage {
  from: string;
  to: string;
  replyTo: string;
  subject: string;
  text: string;
}

export interface MailSendResult {
  id: string;
}

export class MailError extends Error {
  constructor(
    readonly kind: "unavailable" | "rejected" | "timeout",
    message: string,
  ) {
    super(message);
  }
}

/** Provider-agnostic interface so Resend, SES, Postmark or a mock plug in cleanly. */
export interface MailProvider {
  readonly name: string;
  send(message: MailMessage): Promise<MailSendResult>;
}

/** In-memory provider for tests and local preview. Never sends real email. */
export class MockMailProvider implements MailProvider {
  readonly name = "mock";
  readonly sent: MailMessage[] = [];
  failure: MailError | null = null;
  #counter = 0;

  async send(message: MailMessage): Promise<MailSendResult> {
    if (this.failure) throw this.failure;
    this.#counter++;
    this.sent.push(message);
    return { id: `mock-mail-${this.#counter}` };
  }
}

let activeProviderFactory: ((env: Env) => MailProvider | null) | null = null;

/** Allows tests to inject a mock mail provider without touching globals. */
export function setMailProviderFactory(factory: ((env: Env) => MailProvider | null) | null): void {
  activeProviderFactory = factory;
}

/**
 * Returns a configured MailProvider, or null when no real sending provider is set up yet.
 * Real HTTP sending (e.g. Resend/Postmark) plugs in here once a sending domain is configured.
 */
export function mailProvider(env: Env): MailProvider | null {
  if (activeProviderFactory) return activeProviderFactory(env);
  if (!env.MAIL_API_KEY || !env.MAIL_FROM_EMAIL) return null;
  return new UnimplementedLiveMailProvider();
}

class UnimplementedLiveMailProvider implements MailProvider {
  readonly name = "live-pending";
  async send(): Promise<MailSendResult> {
    throw new MailError(
      "unavailable",
      "Real mail delivery requires connecting a verified sending domain provider.",
    );
  }
}
