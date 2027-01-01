import { Icon, type IconName } from "../components/Icon";

const LAST_UPDATED = "1 January 2027";

interface RetentionRow {
  category: string;
  where: string;
  retention: string;
}

const RETENTION_ROWS: ReadonlyArray<RetentionRow> = [
  {
    category: "Local leads, events & thumbnails",
    where: "Your browser (localStorage)",
    retention: "Until you delete them or clear browser site data",
  },
  {
    category: "Preferences & consent stamps",
    where: "Your browser (localStorage)",
    retention: "Until you revoke consent, clear site data, or delete your account",
  },
  {
    category: "Synced leads & events",
    where: "Cloudflare D1 database",
    retention: "While account exists; deleted rows keep a soft-delete marker until full account deletion",
  },
  {
    category: "Uploaded lead photos",
    where: "Cloudflare R2 storage",
    retention: "Removed when the lead is deleted (retried on later deletes) and wiped on account deletion",
  },
  {
    category: "AI scan results & quota rows",
    where: "Cloudflare D1 (scans)",
    retention: "Pending rows expire after 90 seconds; completed rows kept for quota & retries until account deletion",
  },
  {
    category: "On-device scan & lookup counters",
    where: "Cloudflare D1 (ocr_scans, company_profile_lookups)",
    retention: "Checked by calendar month / 1-hour window; wiped on account deletion",
  },
  {
    category: "Sign-in session token",
    where: "Your browser (JWT)",
    retention: "Expires automatically after 7 days, or immediately on sign-out",
  },
  {
    category: "Team invites, links & transfer offers",
    where: "Cloudflare D1",
    retention: "Expire automatically after 7 days; wiped when revoked or on account deletion",
  },
  {
    category: "Public card visitor rate-limit hashes",
    where: "Cloudflare D1 (card_leads)",
    retention: "Keyed HMAC-SHA256 IP hash (never raw IP), checked over 1-hour / 24-hour windows; wiped on account deletion",
  },
  {
    category: "KV business lookup cache",
    where: "Cloudflare KV (CACHE)",
    retention: "7 days for fetched public website text; 30 days for high/medium confidence company profile drafts",
  },
  {
    category: "Payments & refund records",
    where: "Cloudflare D1",
    retention: "While account exists; wiped on account deletion (late payment webhooks are logged for refund review only)",
  },
];

const PRIVACY_PILLARS: ReadonlyArray<{ icon: IconName; title: string; body: string }> = [
  {
    icon: "lock",
    title: "On-device OCR",
    body: "Free scanning reads cards, badges, and QR codes right inside your browser.",
  },
  {
    icon: "sparkles",
    title: "Opt-in AI send",
    body: "Card photos leave your device only when you explicitly confirm AI review.",
  },
  {
    icon: "trash",
    title: "Hard delete",
    body: "Export JSON/CSV anytime, or wipe your account, photos, and chosen teams.",
  },
];

function LegalHeader({ active }: { active: "privacy" | "terms" }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <a
          href="#/settings"
          className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-hairline bg-panel px-3.5 text-[0.8125rem] font-semibold text-body transition-colors hover:border-border hover:text-text"
        >
          <Icon name="arrowRight" className="size-3.5 rotate-180" strokeWidth={2.2} />
          Back to Settings
        </a>
        <div role="navigation" aria-label="Legal pages" className="flex items-center gap-1 rounded-full border border-hairline bg-input p-1">
          <a
            href="#/privacy"
            aria-current={active === "privacy" ? "page" : undefined}
            className="inline-flex min-h-9 items-center rounded-full px-3.5 text-[0.8125rem] font-semibold text-muted transition-colors hover:text-text aria-[current=page]:bg-thumb aria-[current=page]:font-bold aria-[current=page]:text-text aria-[current=page]:shadow-(--thumb-shadow)"
          >
            Privacy
          </a>
          <a
            href="#/terms"
            aria-current={active === "terms" ? "page" : undefined}
            className="inline-flex min-h-9 items-center rounded-full px-3.5 text-[0.8125rem] font-semibold text-muted transition-colors hover:text-text aria-[current=page]:bg-thumb aria-[current=page]:font-bold aria-[current=page]:text-text aria-[current=page]:shadow-(--thumb-shadow)"
          >
            Terms
          </a>
        </div>
      </div>

      <div className="space-y-1.5">
        <p className="inline-flex items-center gap-2 text-[0.75rem] font-bold tracking-[0.06em] text-muted uppercase">
          <span aria-hidden="true" className="size-2 rounded-full bg-accent" />
          Updated {LAST_UPDATED}
        </p>
        <h1>{active === "privacy" ? "Privacy Policy" : "Terms of Service"}</h1>
      </div>
    </div>
  );
}

function LegalSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="panel space-y-3">
      <h2 className="text-[1.125rem]">{title}</h2>
      <div className="space-y-2.5 text-[0.9375rem] leading-relaxed text-body">{children}</div>
    </section>
  );
}

export function PrivacyView() {
  return (
    <div className="fade space-y-5">
      <LegalHeader active="privacy" />

      <div className="grid gap-3 sm:grid-cols-3">
        {PRIVACY_PILLARS.map(({ icon, title, body }) => (
          <div key={title} className="panel space-y-2 p-4">
            <span className="avatar-tile size-9">
              <Icon name={icon} className="size-4.5" strokeWidth={2} />
            </span>
            <p className="font-heading text-[0.9375rem] font-extrabold text-text">{title}</p>
            <p className="text-[0.8125rem] leading-snug text-muted">{body}</p>
          </div>
        ))}
      </div>

      <LegalSection title="1. Scope and operator contact">
        <p>
          This policy explains how LeadLens handles data when you scan business cards, event badges,
          and QR codes, save leads, optionally sign in with Google, use AI features, collaborate in
          a team, or view a public visiting card.
        </p>
        <p className="text-[0.875rem] text-muted">
          Note: Official legal entity details and a dedicated privacy contact email will be
          published here before general public launch.
        </p>
      </LegalSection>

      <LegalSection title="2. On-device OCR, QR codes, and voice notes">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong className="text-text">On-device OCR:</strong> Free card and badge scanning runs
            inside your browser using Tesseract.js. Your photos are read locally and are not
            uploaded to LeadLens servers for OCR. On your first scan, your browser downloads the
            Tesseract worker, engine, and English language data (about 4 MB) from the jsDelivr CDN
            at pinned versions.
          </li>
          <li>
            <strong className="text-text">QR codes:</strong> Contact QR codes are decoded inside
            your browser. Links inside QR codes are never opened automatically.
          </li>
          <li>
            <strong className="text-text">Voice notes:</strong> Dictation uses your browser&apos;s
            built-in speech recognition, which may send audio to your browser vendor&apos;s own
            speech service. LeadLens never records or stores voice audio.
          </li>
          <li>
            <strong className="text-text">Local browser storage:</strong> Without an account, leads,
            events, small JPEG thumbnails/posters, theme, email client preference, install
            dismissal, consent timestamps, and your monthly scan counter live only in your
            browser&apos;s localStorage.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="3. Cloud sync and Google sign-in">
        <p>
          Accounts are optional. If you sign in with Google, our API verifies your Google ID token
          and stores your Google account ID (subject), email address, display name, and avatar URL
          in our Cloudflare D1 database. Sessions use a signed HMAC-SHA256 JWT stored on your
          device for up to 7 days.
        </p>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong className="text-text">Synced records:</strong> Leads (including notes, status,
            and AI scores), events, your company profile, digital visiting card settings, follow-up
            sequences, team memberships/invites, scan counters, and billing/refund records sync to
            Cloudflare D1.
          </li>
          <li>
            <strong className="text-text">Lead photos (Cloudflare R2):</strong> Sync uploads lead
            text fields; card thumbnails stay in your browser by default. When a lead photo is
            uploaded via the API (JPEG, PNG, or WebP, max 4 MB), it is stored in Cloudflare R2 under
            your account prefix and removed when the lead or account is deleted.
          </li>
          <li>
            <strong className="text-text">Public visiting card forms:</strong> When a visitor
            submits details on a public card (<code>/c/&lt;slug&gt;</code>), those details are
            saved as a lead for the card owner. To prevent spam (60/hour per sender, 500/day per
            card), we store a keyed HMAC-SHA256 hash of the visitor&apos;s IP address (or IPv6 /64
            prefix), never the raw IP.
          </li>
          <li>
            <strong className="text-text">Payments:</strong> When checkout is enabled, Razorpay
            processes payments and refunds. LeadLens stores order IDs, payment IDs, plan, amount,
            currency, billing period dates, and refund records. We never receive or store full card
            numbers or UPI PINs.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="4. AI photo send and third-party AI processing">
        <p>
          AI features are strictly opt-in and only run when you have an eligible paid plan or belong
          to a running team sharing its owner&apos;s AI quota pool.
        </p>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong className="text-text">AI card review:</strong> Only after you confirm AI photo
            consent and press Review with AI, a compressed preview of the cropped card photo (up to
            1200 px JPEG) is sent to our API and forwarded to the configured AI provider to extract
            contact details and, if you saved a company profile, score fit and draft a pitch. The
            image is not permanently saved by the AI scan pipeline; only the structured JSON result
            is kept in the scans table for quota counting and idempotent retries.
          </li>
          <li>
            <strong className="text-text">AI lead scoring &amp; company profile drafting:</strong>{" "}
            Lead scoring sends contact text fields and your saved company profile. Company profile
            lookup sends the company name and, if you enter an https:// URL, fetches the public
            homepage text (blocking private/local addresses) to ground the draft.
          </li>
          <li>
            <strong className="text-text">Third-party AI providers:</strong> Our default provider
            is <strong className="text-text">GPUNET</strong> (<code>ai.gpunet.dev</code>) using
            vision model <code>z.ai/glm-5v-turbo</code> and scoring/profile model{" "}
            <code>z.ai/glm-5.3</code>. We may also fall back to{" "}
            <strong className="text-text">Google Gemini</strong>{" "}
            (<code>generativelanguage.googleapis.com</code>) when configured. These providers
            process prompts and images under their own privacy terms.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="5. KV cache (non-personal business data only)">
        <p>
          Our API uses a Cloudflare KV namespace (<code>CACHE</code>) only to avoid repeat public
          company lookups:
        </p>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            High or medium confidence company profile drafts (keyed by SHA-256 hash of normalized
            company name and optional URL) with a <strong className="text-text">30-day TTL</strong>.
            Low-confidence drafts and website-fetch fallbacks are never cached.
          </li>
          <li>
            Fetched public company homepage text (keyed by SHA-256 hash of the normalized URL) with
            a <strong className="text-text">7-day TTL</strong>.
          </li>
        </ul>
        <p>
          No scanned business card photos, no personal lead contacts, and no user account IDs are
          stored in KV.
        </p>
      </LegalSection>

      <LegalSection title="6. Consent for scanned personal information">
        <p>
          Business cards and badges contain other people&apos;s personal details. Before saving,
          syncing, or sending a card photo to AI review, make sure you have a lawful basis or their
          permission (for example, they handed you their card at an event). You can withdraw AI
          photo send consent anytime under{" "}
          <a href="#/settings?tab=scanning" className="font-bold text-accent-text underline underline-offset-2">
            Settings &rarr; Scanning
          </a>
          .
        </p>
      </LegalSection>

      <LegalSection title="7. Data retention policy">
        <div className="overflow-x-auto -mx-2 px-2">
          <table className="w-full min-w-[30rem] border-collapse text-left text-[0.875rem]">
            <thead>
              <tr className="border-b border-hairline text-[0.75rem] tracking-[0.04em] text-muted uppercase">
                <th className="py-2 pr-3 font-bold">Data</th>
                <th className="py-2 pr-3 font-bold">Location</th>
                <th className="py-2 font-bold">Retention</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {RETENTION_ROWS.map((row) => (
                <tr key={row.category}>
                  <td className="py-2.5 pr-3 font-semibold text-text align-top">{row.category}</td>
                  <td className="py-2.5 pr-3 text-muted align-top">{row.where}</td>
                  <td className="py-2.5 text-body align-top">{row.retention}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </LegalSection>

      <LegalSection title="8. Your rights: export and deletion">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong className="text-text">Download your data (JSON / CSV):</strong> Signed-in users
            can download a full personal data archive in JSON or spreadsheet-safe CSV format from{" "}
            <a href="#/settings" className="font-bold text-accent-text underline underline-offset-2">
              Settings &rarr; General
            </a>
            . Exports exclude other people&apos;s contact details, team owner internal IDs, and
            card visitor IP hashes.
          </li>
          <li>
            <strong className="text-text">Delete your account:</strong> From{" "}
            <a href="#/settings" className="font-bold text-accent-text underline underline-offset-2">
              Settings &rarr; General &rarr; Danger zone
            </a>
            , you can permanently delete your account, all synced records, scan history, uploaded
            R2 photos, and local browser data. If you own a team with other members, you must hand
            it over first or explicitly choose to delete that team for everyone. Teammates&apos;
            leads merged into yours return to the team pool.
          </li>
          <li>
            <strong className="text-text">Correct or stop processing:</strong> Edit or delete any
            lead or event directly in the app, sign out to stop cloud sync, or revoke AI photo
            consent in Settings.
          </li>
        </ul>
      </LegalSection>
    </div>
  );
}

export function TermsView() {
  return (
    <div className="fade space-y-5">
      <LegalHeader active="terms" />

      <LegalSection title="1. Service overview">
        <p>
          LeadLens is a business card, event badge, and QR code scanner. The free tier runs OCR
          locally on your device without an account (up to 10 card scans per month, resetting on your signup date UTC;
          unlimited QR codes, pasted text, and manual entry). Optional signed-in plans add cloud
          sync, messaging shortcuts, AI review and scoring, a digital visiting card, and team
          workspaces.
        </p>
      </LegalSection>

      <LegalSection title="2. Your responsibility for scanned personal data">
        <p>
          You may only scan, store, sync, or submit to AI contact cards and badges that you have
          permission or a lawful basis to collect under applicable privacy laws (including
          India&apos;s Digital Personal Data Protection Act where it applies). You are responsible
          for how you contact leads and for honoring opt-out or deletion requests from people you
          scan.
        </p>
      </LegalSection>

      <LegalSection title="3. Acceptable use">
        <ul className="list-disc space-y-2 pl-5">
          <li>Do not bypass scan limits, rate limits, authentication, or access controls.</li>
          <li>
            Do not upload unlawful content, malware, or photos unrelated to legitimate contact
            capture to AI endpoints or lead photo storage.
          </li>
          <li>
            Do not abuse public visiting card forms, team invite links, or automated scraping.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="4. AI accuracy disclaimer">
        <p>
          OCR readings, AI extractions, lead fit scores, suggested pitches, and AI-drafted company
          profiles are assistive estimates and may contain mistakes or omissions. Always review
          contact details, phone numbers, and messages before calling, emailing, or relying on them.
        </p>
      </LegalSection>

      <LegalSection title="5. Accounts, plans, and billing">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong className="text-text">Google sign-in:</strong> Keep access to your Google
            account secure. You may sign out at any time or permanently delete your LeadLens account
            in Settings.
          </li>
          <li>
            <strong className="text-text">Monthly orders:</strong> While online checkout is enabled,
            paid plans are bought one month at a time via Razorpay and do not auto-renew. Full
            refunds processed by Razorpay revoke the month purchased by that order; partial refunds
            are flagged for review.
          </li>
          <li>
            <strong className="text-text">Plan limits:</strong> When a paid plan ends, the account
            reverts to Free limits. Existing leads remain readable and exportable.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="6. Team workspaces and shared AI quota">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            Each team has one owner whose active Team plan keeps the team running. If the owner&apos;s
            Team plan ends, the team becomes read-only (leads remain viewable and exportable).
          </li>
          <li>
            While a team is running, members without their own paid plan share the owner&apos;s
            monthly AI quota pool, and scans run by members count toward that shared pool.
          </li>
          <li>
            The owner manages invites, join links, duplicate merges, member removal, and ownership
            handover. Deleting an owner&apos;s account while other members are in a team requires
            handing the team over first or explicitly confirming deletion of that team for everyone.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="7. Backups, availability, and liability">
        <p>
          LeadLens is provided as-is without warranties of uninterrupted availability or zero data
          loss. On the free tier, clearing browser site data permanently erases local leads; export
          regular CSV or JSON backups. To the extent permitted by law, LeadLens is not liable for
          indirect damages, missed leads, or third-party provider outages (including AI, cloud, or
          payment services).
        </p>
      </LegalSection>

      <LegalSection title="8. Changes and governing law">
        <p>
          We may update these terms as features launch, and we will update the date at the top of
          this page. These terms are intended to be governed by the laws of India. Official legal
          entity, jurisdiction, and contact details will be added here before general public launch.
        </p>
      </LegalSection>
    </div>
  );
}
