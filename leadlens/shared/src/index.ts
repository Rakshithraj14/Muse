/** ISO 8601 timestamp in UTC, e.g. "2026-12-31T09:30:00.000Z". */
export type IsoDateTime = string;

/** Contact fields read from a card. An empty string means "not found". */
export interface ContactFields {
  name: string;
  phone: string;
  email: string;
  company: string;
  website: string;
}

/** Where a lead stands after the first meeting. */
export type LeadStatus = "follow-up" | "contacted" | "connected";

/** AI-generated post-event summary built from an event's captured leads. */
export interface EventAiSummary {
  overview: string;
  highlights: string[];
  followUpFocus: string;
  generatedAt: IsoDateTime;
  leadCount: number;
  hotCount: number;
  warmCount: number;
  coldCount: number;
}

/** Event details read from a poster or banner photo. Empty string means not found or unclear. */
export interface EventPosterExtraction {
  name: string;
  /** Calendar day without a time zone, e.g. "2027-02-14", or "". */
  date: string;
  location: string;
}

/** The answer of `POST /ai/event-poster`. */
export interface AiEventPoster {
  id: string;
  event: EventPosterExtraction;
  unclear: Array<keyof EventPosterExtraction>;
  quota: ScanQuota;
}

/** The answer of `POST /ai/event-summary`. */
export interface AiEventSummaryResult {
  id: string;
  summary: EventAiSummary;
  quota: ScanQuota;
}

/** A trade show, conference or meeting where leads are collected. */
export interface LeadEvent {
  id: string;
  name: string;
  /** Calendar day without a time zone, e.g. "2026-12-31". */
  date: string;
  location: string;
  /** Small JPEG of the poster as a data URL. Missing when there is none. */
  poster?: string;
  /** Optional AI-generated post-event summary of leads from this event. */
  aiSummary?: EventAiSummary | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

/** A single saved voice note attached to a lead (transcript only; audio is never stored). */
export interface LeadVoiceNote {
  id: string;
  text: string;
  /** Optional short label, e.g. "Pricing", "Demo", or "Booth chat". */
  label?: string | undefined;
  createdAt: IsoDateTime;
}

/** Tone used when generating follow-up email and WhatsApp drafts. */
export type FollowUpTone = "formal" | "friendly" | "short";

export interface Lead extends ContactFields {
  id: string;
  notes: string;
  status: LeadStatus;
  /** The event where the lead was met, or null. */
  eventId: string | null;
  /** Small JPEG of the card as a data URL. Missing when there is no photo. */
  thumbnail?: string;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  /** Null while the lead exists only on the device (free tier). */
  workspaceId: string | null;
  /** User who scanned the card; null when there is no account (free tier). */
  scannedBy: string | null;
  /** Optional follow-up calendar day without a time zone, e.g. "2027-01-05". */
  followUpDate?: string | null;
  scoreRating?: LeadScore["rating"] | null;
  scorePoints?: number | null;
  scoreWhy?: string | null;
  scorePitch?: string | null;
  scoreBreakdown?: ScoringBreakdownItem[] | null;
  /** Deterministic fingerprint of the company profile used to compute the current score. */
  scoreProfileHash?: string | null;
  /** Multiple timestamped voice notes whose transcripts provide context for follow-ups. */
  voiceNotes?: LeadVoiceNote[] | null;
  /** Starred / favourite contact for quick triage. */
  isFavorite?: boolean;
  /** ISO UTC timestamp when archived; null or omitted while active. */
  archivedAt?: IsoDateTime | null;
}

export type Plan = "free" | "pro" | "team";
export type PaidPlan = Exclude<Plan, "free">;

export interface PlanInfo {
  id: Plan;
  name: string;
  /** AI scans per calendar month (UTC). */
  scansPerMonth: number;
  /** Card photos read on the device per monthly cycle (UTC). Null means no limit. */
  ocrScansPerMonth: number | null;
  /** For one month. Null while the plan is not for sale. */
  pricePaise: number | null;
}

/** What the user may do right now. */
export interface Entitlements {
  /** The user's own plan. */
  plan: Plan;
  /** In a team whose owner has the Team plan. Lifts Free limits and shares the owner's AI quota pool. */
  hasTeamAccess: boolean;
  /** Photos read on the device in the current monthly cycle anchored to account creation (UTC). Null means no limit. */
  ocr: { used: number; limit: number | null; resetsAt: IsoDateTime };
}

export interface User {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  /** What the user can use right now. */
  plan: Plan;
  createdAt: IsoDateTime;
}

export interface Workspace {
  id: string;
  name: string;
  ownerId: string;
  /** What the owner has right now. The team is read-only unless this is "team". */
  plan: Plan;
  createdAt: IsoDateTime;
}

/** What the API adds to every record that is synced between devices. */
interface SyncFields {
  /**
   * Changes on every write. Send back the last one seen with an edit, so the API can tell
   * whether the edit was made on the latest copy.
   */
  version: number;
  updatedAt: IsoDateTime;
  /** Set once the record is deleted; null otherwise. */
  deletedAt: IsoDateTime | null;
}

/** A lead as the API returns it. The photo is a reference to stored media, not the image. */
export type SyncedLead = Omit<Lead, "thumbnail"> & SyncFields & { photoKey: string | null };

/** An event as the API returns it. */
export type SyncedEvent = Omit<LeadEvent, "poster"> & SyncFields & { posterKey: string | null };

/** A follow-up reminder, either standalone or linked to a lead. */
export interface Reminder {
  id: string;
  /** Optional linked lead id. Null for custom reminders. */
  leadId: string | null;
  title: string;
  note: string;
  /** Calendar day without a time zone, e.g. "2027-01-05". */
  dueDate: string;
  /** Optional 24-hour local time, e.g. "09:30". Null for all-day reminders. */
  dueTime: string | null;
  /** When marked completed; null while open. */
  completedAt: IsoDateTime | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

/** A reminder as the API returns it. */
export type SyncedReminder = Reminder & SyncFields;

export interface PushSubscriptionInput {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  userAgent?: string | undefined;
}

export interface PushSubscriptionInfo {
  id: string;
  endpointHost: string;
  userAgent: string;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

export interface PushStatus {
  /** True only when both VAPID keys are configured on the server. */
  configured: boolean;
  vapidPublicKey: string | null;
  subscriptionCount: number;
}

/** One page of changes, oldest change first. Deleted records are included. */
export interface SyncPage<Item> {
  items: Item[];
  /** Pass as `after` to get what changed since. Null until there is anything. */
  cursor: string | null;
  hasMore: boolean;
}

export interface Session {
  /** Sent as `Authorization: Bearer <token>`. */
  token: string;
  expiresAt: IsoDateTime;
  user: User;
}

export interface SubscriptionInfo {
  /** What the user can use right now. */
  plan: Plan;
  status: "none" | "active" | "canceling" | "expired";
  periodEnd: IsoDateTime | null;
  /** The plan after this period. Already paid for if `nextPeriodEnd` is set. */
  nextPlan: PaidPlan | null;
  nextPeriodEnd: IsoDateTime | null;
}

/** What Razorpay's checkout needs to collect one payment. */
export interface Checkout {
  orderId: string;
  amountPaise: number;
  currency: string;
  /** Public half of the API key. */
  keyId: string;
}

/** Money that went back to the user. */
export interface BillingRefund {
  id: string;
  amountPaise: number;
  currency: string;
  /** When the refund was reported to the API. */
  createdAt: IsoDateTime;
}

/** What happened to an order, and to the money of the payment it relies on. */
export type BillingOrderState =
  /** No payment was applied: the user left the checkout, or the payment is not reported yet. */
  | "checkout_incomplete"
  /** Paid, and nothing was refunded. */
  | "paid"
  /** A part was refunded. The order keeps its month. */
  | "partially_refunded"
  /** The whole amount was refunded. The month is gone only once `refundedAt` is set, a moment later. */
  | "refunded";

/**
 * What happened to the money of a payment that bought nothing. This is about that payment alone: the
 * order's own payment may have been refunded already, so look at the order's state too.
 */
export type BillingExtraPaymentState =
  /** Charged again, and nothing of this payment was refunded yet. */
  | "duplicate_kept"
  /** Charged again, and only a part was refunded so far. */
  | "duplicate_partially_refunded"
  /** Charged again, and the whole amount was refunded. */
  | "duplicate_refunded";

/** Another payment for an order that was paid already. It bought nothing. */
export interface BillingExtraPayment {
  paymentId: string;
  /** As charged, which may differ from the price of the order. */
  amountPaise: number;
  currency: string;
  state: BillingExtraPaymentState;
  createdAt: IsoDateTime;
  /** Sum of the refunds in the currency of the payment. */
  refundedPaise: number;
  /** Newest first. */
  refunds: BillingRefund[];
}

/** One order for one month of a plan. */
export interface BillingOrder {
  orderId: string;
  plan: PaidPlan;
  amountPaise: number;
  currency: string;
  status: "created" | "paid";
  /** Worked out from the payment and its refunds, so the app does no sums. */
  state: BillingOrderState;
  /** The payment the order relies on. Null until it is paid. */
  paymentId: string | null;
  createdAt: IsoDateTime;
  /** When the order was first paid. */
  paidAt: IsoDateTime | null;
  /** When `paymentId` was charged. Later than `paidAt` if the first payment was refunded and another took its place. */
  chargedAt: IsoDateTime | null;
  /** When the month this order bought ends, or would have ended if it was taken back. */
  monthEnd: IsoDateTime | null;
  /** When the month was taken back after a full refund. */
  refundedAt: IsoDateTime | null;
  /** Sum of the refunds of `paymentId` in the currency of the order. Extra payments have their own. */
  refundedPaise: number;
  /** Newest first. */
  refunds: BillingRefund[];
  /** Newest first. Empty unless the user was charged more than once. */
  extraPayments: BillingExtraPayment[];
}

/** The answer of `GET /billing/history`. */
export interface BillingHistory {
  /** Newest first, at most 100. Unpaid orders are left out before paid ones. */
  orders: BillingOrder[];
}

/** What the user sells and to whom. AI scans score leads against it. */
export interface CompanyProfile {
  company: string;
  offering: string;
  idealCustomer: string;
  /** Optional hex brand colour (e.g. "#ff6a00") that adapts the e-visiting card. */
  brandColor?: string | undefined;
}

/** One scoring criterion whose points contribute to the total of 100. */
export interface ScoringCriterion {
  id: string;
  name: string;
  guidance: string;
  /** Integer 0 to 100. All criteria together must sum to 100. */
  points: number;
}

export interface ScoringCriteriaConfig {
  criteria: ScoringCriterion[];
  /** "default" means AI allocates weights per lead; "custom" / "ai" use the saved weights. */
  mode: "default" | "custom" | "ai";
}

/** Per-criterion result returned alongside an AI lead score. */
export interface ScoringBreakdownItem {
  id?: string;
  name: string;
  score: number;
  maxPoints: number;
  note: string;
}

export type MessageChannel = "email" | "whatsapp";

export interface MessageTemplate {
  subject: string;
  body: string;
}

export type MessageMatrix = Record<LeadScore["rating"], Record<MessageChannel, MessageTemplate>>;

export type CompanyProfileConfidence = "high" | "medium" | "low";

/** AI-drafted company profile returned by `POST /ai/company-profile`. Never auto-saved. */
export interface CompanyProfileDraft {
  company: string;
  what_they_sell: string;
  ideal_customer: string;
  industries: string[];
  confidence: CompanyProfileConfidence;
  notes: string;
}

/** AI scans in the current calendar month (UTC). */
export interface ScanQuota {
  used: number;
  limit: number;
  resetsAt: IsoDateTime;
  /** True when the quota comes from a running team owner's shared pool. */
  shared?: boolean;
  /** Name of the team supplying the shared pool, when `shared` is true. */
  teamName?: string;
}

export interface LeadScore {
  rating: "hot" | "warm" | "cold";
  /** 0 to 100. */
  points: number;
  why: string;
  pitch: string;
  /** Optional per-criterion scoring breakdown summing toward `points`. */
  breakdown?: ScoringBreakdownItem[];
}

/** The answer of `POST /ai/scan`. */
export interface AiScan {
  id: string;
  contact: ContactFields;
  /** Fields that were read but make no sense, so they were left empty. */
  unclear: Array<keyof ContactFields>;
  /** Null without a company profile, or when the photo shows no contact details. */
  score: LeadScore | null;
  quota: ScanQuota;
}

/** The answer of `POST /ai/score-lead`. */
export interface AiScoreLead {
  id: string;
  score: LeadScore;
  profileHash: string;
  quota: ScanQuota;
}

/** What an e-visiting card shows. An empty string means "not given". */
export interface CardFields {
  name: string;
  title: string;
  company: string;
  phone: string;
  email: string;
  website: string;
  location: string;
  bio: string;
  /** Optional LinkedIn URL or handle, shown as the IN chip on the visiting card. */
  linkedin?: string | undefined;
  /** Optional Calendly booking link, shown as a booking button and chip on the visiting card. */
  calendly?: string | undefined;
  /** Optional profile photo / headshot URL (https:// or small raster image data URL). */
  photoUrl?: string | undefined;
  /** Optional hex brand colour override (e.g. "#ff6a00"). Falls back to company brand colour. */
  brandColor?: string | undefined;
  /** Optional company logo URL (https:// or small raster image data URL). */
  logoUrl?: string | undefined;
}

/** Fields that can be kept off the public page. The name is always shown. */
export type HideableField = Exclude<keyof CardFields, "name" | "brandColor" | "logoUrl">;

/** The user's own view of their card. */
export interface Card extends CardFields {
  slug: string;
  /** "unlisted" is public, but asks search engines to stay away. */
  visibility: "public" | "unlisted" | "private";
  hiddenFields: HideableField[];
  /** Whether visitors can leave their details. */
  leadForm: boolean;
}

/** What anyone with the link gets. Hidden fields are empty, and nothing tells that they exist. */
export interface PublicCard extends CardFields {
  slug: string;
  isListed: boolean;
  leadForm: boolean;
}

export type FollowUpDay = 0 | 3 | 7;
export type FollowUpStepStatus = "draft" | "sending" | "sent" | "stopped" | "failed";
export type FollowUpSequenceStatus = "active" | "replied" | "stopped" | "completed";

export interface FollowUpStep {
  day: FollowUpDay;
  subject: string;
  body: string;
  status: FollowUpStepStatus;
  scheduledFor: IsoDateTime;
  sentAt: IsoDateTime | null;
  providerMessageId: string | null;
}

export interface FollowUpSequence {
  id: string;
  leadId: string;
  status: FollowUpSequenceStatus;
  repliedAt: IsoDateTime | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  steps: FollowUpStep[];
}

export interface WorkspaceMember {
  userId: string;
  email: string;
  name: string;
  role: "owner" | "member";
  joinedAt: IsoDateTime;
}

export interface WorkspaceDetail extends Workspace {
  seatLimit: number;
  memberCount: number;
  members: WorkspaceMember[];
  /** An open offer to take the team over. Only the owner and the member it is for get to see it. */
  transfer: { toUserId: string; expiresAt: IsoDateTime } | null;
}

/** A team with other people in it, which its owner has to decide about before deleting their account. */
export interface OwnedTeam {
  id: string;
  name: string;
  /** The owner included. */
  memberCount: number;
}

/** An invite for one email address. Only that person can accept it. */
export interface WorkspaceInvite {
  id: string;
  email: string;
  /** Always the same. Copies of the app from before there was only one still read it. */
  role: "member";
  createdAt: IsoDateTime;
  expiresAt: IsoDateTime;
  /** By the clock of the API, as the one of a device can be wrong. */
  expired: boolean;
}

/** An open link that lets anyone who has it join as a member. */
export interface WorkspaceLink {
  code: string;
  expiresAt: IsoDateTime;
  expired: boolean;
}

/** What someone who was invited gets to see before joining. */
export interface WorkspaceInvitation {
  workspaceId: string;
  workspaceName: string;
  invitedBy: string;
  /** As in `WorkspaceInvite`. */
  role: "member";
  expiresAt: IsoDateTime;
  expired: boolean;
}

/** A lead in the shared pool. `scannedBy` and `id` together identify it. */
export type WorkspaceLead = SyncedLead & {
  /** Also set for people who have left the workspace. */
  scannedByName: string;
  eventName: string | null;
  /** Leads of teammates that were merged into this one. */
  mergedFrom: Array<{ userId: string; name: string; leadId: string }>;
};

export interface AnalyticsEventRow {
  eventId: string | null;
  eventName: string;
  count: number;
  hotCount?: number;
  warmCount?: number;
  coldCount?: number;
  followUpCount?: number;
  connectedCount?: number;
  date?: string | null;
  location?: string;
}

export interface AnalyticsSummary {
  totalLeads: number;
  leadsLast7Days: number;
  leadsLast30Days: number;
  byStatus: Record<LeadStatus, number>;
  byRating: {
    hot: number;
    warm: number;
    cold: number;
    unrated: number;
  };
  /** Active (non-archived) leads that are hot, warm, or marked follow-up. */
  opportunities: number;
  /** Active leads marked follow-up, the part of the opportunities that `byRating` does not show. */
  openFollowUps: number;
  remindersDue: {
    overdue: number;
    today: number;
    upcoming: number;
    completed: number;
  };
  withPhone: number;
  withEmail: number;
  withBoth: number;
  missingContact: number;
  scansPerDay: Array<{ date: string; count: number }>;
  byEvent: AnalyticsEventRow[];
  aiScansThisMonth: number;
  sequencesActive: number;
  sequencesReplied: number;
  responseRate: number;
}

export type CrmProviderId = "hubspot" | "zoho" | "sheets" | "salesforce" | "pipedrive";

export type CrmLeadFieldKey =
  | "name"
  | "firstName"
  | "lastName"
  | "company"
  | "phone"
  | "email"
  | "website"
  | "status"
  | "rating"
  | "eventName"
  | "notes"
  | "voiceContext"
  | "createdAt";

export type CrmFieldMappingMap = Partial<Record<CrmLeadFieldKey, string>>;

export interface CrmFieldMapping {
  provider: CrmProviderId;
  mapping: CrmFieldMappingMap;
  isCustom: boolean;
  updatedAt: IsoDateTime | null;
}

export interface CrmPushResult {
  provider: CrmProviderId;
  pushed: number;
  skipped: number;
  mode: "mock" | "live";
  mappingApplied?: boolean;
  preview?: unknown;
  records: Array<{ leadId: string; externalId: string; status: "created" | "updated" | "skipped" }>;
}

export interface EnrichmentResult {
  domain: string | null;
  companyName: string | null;
  industry: string | null;
  sizeRange: string | null;
  location: string | null;
  summary: string | null;
  source: "stub" | "provider";
}
