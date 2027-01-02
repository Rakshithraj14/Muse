import type {
  AiEventPoster,
  AiEventSummaryResult,
  AiScan,
  AiScoreLead,
  AnalyticsSummary,
  BillingHistory,
  Card,
  Checkout,
  CompanyProfile,
  CompanyProfileDraft,
  ContactFields,
  CrmFieldMapping,
  CrmFieldMappingMap,
  CrmProviderId,
  CrmPushResult,
  EnrichmentResult,
  Entitlements,
  FollowUpSequence,
  MessageMatrix,
  OwnedTeam,
  PaidPlan,
  PlanInfo,
  PublicCard,
  PushStatus,
  PushSubscriptionInfo,
  PushSubscriptionInput,
  Reminder,
  ScanQuota,
  ScoringCriteriaConfig,
  ScoringCriterion,
  Session,
  SubscriptionInfo,
  SyncedEvent,
  SyncedLead,
  SyncedReminder,
  SyncPage,
  WorkspaceDetail,
  WorkspaceInvitation,
  WorkspaceInvite,
  WorkspaceLead,
  WorkspaceLink,
} from "@leadlens/shared";
import type {
  GmailConnectionStatus,
  MailEnqueueResult,
  MailOverview,
  MailPreviewResult,
  MailProcessResult,
  MailQueueItem,
  MailScheduleSettings,
  MailSuppressionEntry,
  MailSuppressionReason,
  RatingMailTemplates,
} from "@leadlens/shared/mail";
import type { MessageRating } from "@leadlens/shared/messages";
import { companyProfileDraftSchema, leadScoreSchema, type WorkspaceMergeInput } from "@leadlens/shared/schemas";

export type SyncedRecord = SyncedLead | SyncedEvent;

/** The API answered with an error. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** The saved copy, sent with 409 and 410. */
    readonly current: SyncedRecord | null = null,
    readonly retryAfterMs = 0,
    /** Owned teams blocking account deletion on 409 `owns_teams`. */
    readonly teams: OwnedTeam[] = [],
    /** The AI quota after this request. Sent when it is used up, or when the failure counted. */
    readonly quota: ScanQuota | null = null,
  ) {
    super(message);
  }
}

/** No answer, or one that did not come from the API, such as a hotel Wi-Fi sign-in page. */
export class NetworkError extends Error {}

const TIMEOUT_MS = 90_000;

export class ApiClient {
  constructor(
    private readonly baseUrl: string,
    // Called through a function, because browsers refuse a detached `fetch`.
    private readonly fetcher: typeof fetch = (...args) => fetch(...args),
  ) {}

  async signIn(credential: string): Promise<Session> {
    const session = await this.#send("POST", "/auth/google", { body: { credential } });
    if (!isSession(session)) throw new NetworkError("Not a session.");
    return session;
  }

  async list(token: string, table: string, after: string | null, limit: number): Promise<SyncPage<SyncedRecord>> {
    const query = new URLSearchParams({ limit: String(limit), ...(after && { after }) });
    const page = (await this.#send("GET", `/${table}?${query}`, { token })) as SyncPage<SyncedRecord> | null;
    if (!Array.isArray(page?.items) || !page.items.every(isRecord)) throw new NetworkError("Not a page.");
    return page;
  }

  create(token: string, table: string, body: object): Promise<SyncedRecord> {
    return this.#write("POST", `/${table}`, { token, body });
  }

  update(token: string, table: string, id: string, body: object): Promise<SyncedRecord> {
    return this.#write("PATCH", `/${table}/${id}`, { token, body });
  }

  remove(token: string, table: string, id: string, version: number): Promise<SyncedRecord> {
    return this.#write("DELETE", `/${table}/${id}?version=${version}`, { token });
  }

  /** Somebody's visiting card. Needs no account. */
  async publicCard(slug: string): Promise<PublicCard> {
    const card = (await this.#send("GET", `/public/cards/${encodeURIComponent(slug)}`, {})) as PublicCard | null;
    if (typeof card?.name !== "string" || typeof card.slug !== "string") throw new NetworkError("Not a card.");
    return card;
  }

  /** Leaves a visitor's details with the owner of a card. */
  async leaveDetails(slug: string, details: object): Promise<void> {
    await this.#send("POST", `/public/cards/${encodeURIComponent(slug)}/leads`, { body: details });
  }

  async getPlans(): Promise<PlanInfo[]> {
    const data = (await this.#send("GET", "/plans", {})) as { plans: PlanInfo[] };
    return Array.isArray(data?.plans) ? data.plans : [];
  }

  async getEntitlements(token: string): Promise<Entitlements> {
    return this.#entitlements("GET", "/entitlements", token);
  }

  /** Counts a photo that was read on the device. Sending the same id again changes nothing. */
  async countOcrScan(token: string, id: string): Promise<Entitlements> {
    return this.#entitlements("POST", "/ocr-scans", token, { id });
  }

  async #entitlements(method: string, path: string, token: string, body?: object): Promise<Entitlements> {
    const data = (await this.#send(method, path, { token, body })) as { entitlements?: Entitlements };
    const ocr = data?.entitlements?.ocr;
    if (typeof ocr?.used !== "number" || (ocr.limit !== null && typeof ocr.limit !== "number")) {
      throw new NetworkError("Not the limits of a plan.");
    }
    return data.entitlements!;
  }

  async getSubscription(token: string): Promise<SubscriptionInfo> {
    return (await this.#send("GET", "/subscription", { token })) as SubscriptionInfo;
  }

  async getBillingHistory(token: string): Promise<BillingHistory> {
    const data = (await this.#send("GET", "/billing/history", { token })) as BillingHistory | null;
    if (!Array.isArray(data?.orders)) throw new NetworkError("Not a billing history.");
    return data;
  }

  async startCheckout(token: string, plan: PaidPlan): Promise<Checkout> {
    return (await this.#send("POST", "/subscription/checkout", { token, body: { plan } })) as Checkout;
  }

  async downgradeSubscription(token: string, plan: PaidPlan): Promise<SubscriptionInfo> {
    return (await this.#send("POST", "/subscription/downgrade", { token, body: { plan } })) as SubscriptionInfo;
  }

  async cancelSubscription(token: string): Promise<SubscriptionInfo> {
    return (await this.#send("POST", "/subscription/cancel", { token })) as SubscriptionInfo;
  }

  async resumeSubscription(token: string): Promise<SubscriptionInfo> {
    return (await this.#send("POST", "/subscription/resume", { token })) as SubscriptionInfo;
  }

  async getCompanyProfile(token: string): Promise<CompanyProfile | null> {
    const data = (await this.#send("GET", "/company-profile", { token })) as { profile: CompanyProfile | null };
    return data?.profile ?? null;
  }

  async saveCompanyProfile(token: string, profile: CompanyProfile): Promise<CompanyProfile> {
    const data = (await this.#send("PUT", "/company-profile", { token, body: profile })) as { profile: CompanyProfile };
    return data.profile;
  }

  async fetchCompanyProfile(
    token: string,
    company: string,
    website?: string,
  ): Promise<{ draft: CompanyProfileDraft; quota: ScanQuota }> {
    const body: { company: string; website?: string } = { company };
    if (website) body.website = website;
    const data = (await this.#send("POST", "/ai/company-profile", {
      token,
      body,
    })) as { draft?: unknown; quota?: ScanQuota };
    const parsed = companyProfileDraftSchema.safeParse(data?.draft);
    if (!parsed.success || !data?.quota || typeof data.quota.limit !== "number") {
      throw new NetworkError("Not a company profile draft.");
    }
    return { draft: parsed.data, quota: data.quota };
  }

  async getScanQuota(token: string): Promise<ScanQuota> {
    const data = (await this.#send("GET", "/ai/quota", { token })) as { quota: ScanQuota };
    return data.quota;
  }

  async aiScan(token: string, id: string, image: { mimeType: "image/jpeg" | "image/png" | "image/webp"; data: string }): Promise<AiScan> {
    return (await this.#send("POST", "/ai/scan", { token, body: { id, image } })) as AiScan;
  }

  async extractEventPoster(
    token: string,
    id: string,
    image: { mimeType: "image/jpeg" | "image/png" | "image/webp"; data: string },
  ): Promise<AiEventPoster> {
    const data = (await this.#send("POST", "/ai/event-poster", {
      token,
      body: { id, image },
    })) as AiEventPoster | null;
    if (!data?.event || typeof data.event.name !== "string" || !data.quota) {
      throw new NetworkError("Not an event poster result.");
    }
    return data;
  }

  async summarizeEvent(token: string, id: string, eventId: string): Promise<AiEventSummaryResult> {
    const data = (await this.#send("POST", "/ai/event-summary", {
      token,
      body: { id, eventId },
    })) as AiEventSummaryResult | null;
    if (!data?.summary || typeof data.summary.overview !== "string" || !data.quota) {
      throw new NetworkError("Not an event summary result.");
    }
    return data;
  }

  async scoreLead(token: string, id: string, contact: ContactFields): Promise<AiScoreLead> {
    const data = (await this.#send("POST", "/ai/score-lead", {
      token,
      body: { id, ...contact },
    })) as { id?: unknown; score?: unknown; profileHash?: unknown; quota?: ScanQuota };
    const parsedScore = leadScoreSchema.safeParse(data?.score);
    if (
      typeof data?.id !== "string" ||
      !parsedScore.success ||
      typeof data.profileHash !== "string" ||
      !data.quota ||
      typeof data.quota.limit !== "number"
    ) {
      throw new NetworkError("Not a lead score.");
    }
    return {
      id: data.id,
      score: parsedScore.data,
      profileHash: data.profileHash,
      quota: data.quota,
    };
  }

  async getMyCard(token: string): Promise<Card | null> {
    const data = (await this.#send("GET", "/card", { token })) as { card: Card | null };
    return data?.card ?? null;
  }

  async saveMyCard(token: string, card: Card): Promise<Card> {
    const data = (await this.#send("PUT", "/card", { token, body: card })) as { card: Card };
    return data.card;
  }

  async deleteMyCard(token: string): Promise<void> {
    await this.#send("DELETE", "/card", { token });
  }

  async getScoringCriteria(token: string): Promise<ScoringCriteriaConfig> {
    const data = (await this.#send("GET", "/scoring-criteria", { token })) as {
      config: ScoringCriteriaConfig;
    };
    return data.config;
  }

  async saveScoringCriteria(
    token: string,
    config: ScoringCriteriaConfig,
  ): Promise<ScoringCriteriaConfig> {
    const data = (await this.#send("PUT", "/scoring-criteria", {
      token,
      body: config,
    })) as { config: ScoringCriteriaConfig };
    return data.config;
  }

  async resetScoringCriteria(token: string): Promise<ScoringCriteriaConfig> {
    const data = (await this.#send("DELETE", "/scoring-criteria", { token })) as {
      config: ScoringCriteriaConfig;
    };
    return data.config;
  }

  async allocateScoringCriteria(
    token: string,
    criteria?: ScoringCriterion[],
  ): Promise<ScoringCriteriaConfig> {
    const data = (await this.#send("POST", "/ai/allocate-criteria", {
      token,
      ...(criteria ? { body: { criteria } } : {}),
    })) as { config: ScoringCriteriaConfig };
    return data.config;
  }

  async getMessageTemplates(
    token: string,
  ): Promise<{ matrix: MessageMatrix; isCustom: boolean }> {
    return (await this.#send("GET", "/message-templates", { token })) as {
      matrix: MessageMatrix;
      isCustom: boolean;
    };
  }

  async saveMessageTemplates(
    token: string,
    matrix: MessageMatrix,
  ): Promise<{ matrix: MessageMatrix; isCustom: boolean }> {
    return (await this.#send("PUT", "/message-templates", { token, body: matrix })) as {
      matrix: MessageMatrix;
      isCustom: boolean;
    };
  }

  async resetMessageTemplates(
    token: string,
  ): Promise<{ matrix: MessageMatrix; isCustom: boolean }> {
    return (await this.#send("DELETE", "/message-templates", { token })) as {
      matrix: MessageMatrix;
      isCustom: boolean;
    };
  }

  async exportAccount(token: string, format: "json" | "csv"): Promise<Blob> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let response: Response;
    let text: string;
    try {
      response = await this.fetcher(`${this.baseUrl}/account/export?format=${format}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        credentials: "omit",
        cache: "no-store",
        signal: controller.signal,
      });
      text = await response.text();
    } catch (cause) {
      throw new NetworkError("No answer.", { cause });
    } finally {
      clearTimeout(timer);
    }
    if (response.ok) {
      const mime = format === "csv" ? "text/csv;charset=utf-8" : "application/json;charset=utf-8";
      return new Blob([text], { type: mime });
    }
    const answer = parseJson(text) as { error?: { code?: string; message?: string } } | undefined;
    throw new ApiError(
      response.status,
      answer?.error?.code ?? "unknown",
      answer?.error?.message ?? `The server answered ${response.status}.`,
      null,
      (Number(response.headers.get("Retry-After")) || 0) * 1000,
    );
  }

  async deleteAccount(token: string, deleteTeams: string[] = []): Promise<{ deleted: true }> {
    const query = deleteTeams.length > 0 ? `?deleteTeams=${encodeURIComponent(deleteTeams.join(","))}` : "";
    const data = (await this.#send("DELETE", `/account${query}`, { token })) as { deleted?: boolean };
    if (data?.deleted !== true) throw new NetworkError("Unexpected delete response.");
    return { deleted: true };
  }

  async getAnalytics(token: string): Promise<AnalyticsSummary> {
    const data = (await this.#send("GET", "/analytics", { token })) as { analytics: AnalyticsSummary };
    return data.analytics;
  }

  async listSequences(token: string, leadId?: string): Promise<FollowUpSequence[]> {
    const query = leadId ? `?leadId=${encodeURIComponent(leadId)}` : "";
    const data = (await this.#send("GET", `/sequences${query}`, { token })) as { sequences: FollowUpSequence[] };
    return Array.isArray(data?.sequences) ? data.sequences : [];
  }

  async createSequence(token: string, leadId: string): Promise<FollowUpSequence> {
    const data = (await this.#send("POST", `/leads/${encodeURIComponent(leadId)}/sequence`, { token })) as {
      sequence: FollowUpSequence;
    };
    return data.sequence;
  }

  async markSequenceReplied(token: string, sequenceId: string): Promise<FollowUpSequence> {
    const data = (await this.#send("POST", `/sequences/${encodeURIComponent(sequenceId)}/reply`, { token })) as {
      sequence: FollowUpSequence;
    };
    return data.sequence;
  }

  async stopSequence(token: string, sequenceId: string): Promise<FollowUpSequence> {
    const data = (await this.#send("POST", `/sequences/${encodeURIComponent(sequenceId)}/stop`, { token })) as {
      sequence: FollowUpSequence;
    };
    return data.sequence;
  }

  async getCrmMappings(token: string): Promise<CrmFieldMapping[]> {
    const data = (await this.#send("GET", "/integrations/crm/mappings", { token })) as {
      mappings?: CrmFieldMapping[];
    };
    return Array.isArray(data?.mappings) ? data.mappings : [];
  }

  async saveCrmMapping(
    token: string,
    provider: CrmProviderId,
    mapping: CrmFieldMappingMap,
  ): Promise<CrmFieldMapping> {
    const data = (await this.#send("PUT", "/integrations/crm/mapping", {
      token,
      body: { provider, mapping },
    })) as { mapping: CrmFieldMapping };
    return data.mapping;
  }

  async resetCrmMapping(token: string, provider: CrmProviderId): Promise<CrmFieldMapping> {
    const data = (await this.#send("DELETE", `/integrations/crm/mapping/${encodeURIComponent(provider)}`, {
      token,
    })) as { mapping: CrmFieldMapping };
    return data.mapping;
  }

  async pushToCrm(
    token: string,
    provider: CrmProviderId,
    leadIds: string[],
    mapping?: CrmFieldMappingMap,
  ): Promise<CrmPushResult> {
    const data = (await this.#send("POST", "/integrations/crm/push", {
      token,
      body: { provider, leadIds, ...(mapping ? { mapping } : {}) },
    })) as { result: CrmPushResult };
    return data.result;
  }

  async enrichLead(token: string, query: { company?: string; website?: string; email?: string }): Promise<EnrichmentResult> {
    const data = (await this.#send("POST", "/integrations/enrich", { token, body: query })) as {
      enrichment: EnrichmentResult;
    };
    return data.enrichment;
  }

  async uploadLeadPhoto(token: string, leadId: string, bytes: Uint8Array, mimeType: string): Promise<{ lead: SyncedLead; photoKey: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let response: Response;
    let text: string;
    try {
      response = await this.fetcher(`${this.baseUrl}/leads/${encodeURIComponent(leadId)}/photo`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": mimeType },
        body: bytes as BodyInit,
        credentials: "omit",
        cache: "no-store",
        signal: controller.signal,
      });
      text = await response.text();
    } catch (cause) {
      throw new NetworkError("No answer.", { cause });
    } finally {
      clearTimeout(timer);
    }
    const answer = parseJson(text) as { lead?: SyncedLead; photoKey?: string; error?: { code?: string; message?: string } } | undefined;
    if (response.ok && answer?.lead && answer.photoKey) {
      return { lead: answer.lead, photoKey: answer.photoKey };
    }
    throw new ApiError(
      response.status,
      answer?.error?.code ?? "unknown",
      answer?.error?.message ?? `The server answered ${response.status}.`,
    );
  }

  async deleteLeadPhoto(token: string, leadId: string): Promise<void> {
    await this.#send("DELETE", `/leads/${encodeURIComponent(leadId)}/photo`, { token });
  }

  async listReminders(token: string, after: string | null = null, limit = 200): Promise<SyncPage<SyncedReminder>> {
    const query = new URLSearchParams({ limit: String(limit), ...(after && { after }) });
    const data = (await this.#send("GET", `/reminders?${query}`, { token })) as SyncPage<SyncedReminder>;
    return data;
  }

  async createReminder(token: string, reminder: Reminder): Promise<SyncedReminder> {
    return (await this.#send("POST", "/reminders", {
      token,
      body: {
        id: reminder.id,
        leadId: reminder.leadId,
        title: reminder.title,
        note: reminder.note,
        dueDate: reminder.dueDate,
        dueTime: reminder.dueTime,
        completedAt: reminder.completedAt,
        createdAt: reminder.createdAt,
        updatedAt: reminder.updatedAt,
      },
    })) as SyncedReminder;
  }

  async getPushStatus(token: string): Promise<PushStatus> {
    return (await this.#send("GET", "/push/status", { token })) as PushStatus;
  }

  async listPushSubscriptions(token: string): Promise<{ subscriptions: PushSubscriptionInfo[]; configured: boolean }> {
    return (await this.#send("GET", "/push/subscriptions", { token })) as {
      subscriptions: PushSubscriptionInfo[];
      configured: boolean;
    };
  }

  async savePushSubscription(
    token: string,
    subscription: PushSubscriptionInput,
  ): Promise<{ subscription: PushSubscriptionInfo; configured: boolean }> {
    return (await this.#send("POST", "/push/subscriptions", {
      token,
      body: subscription,
    })) as { subscription: PushSubscriptionInfo; configured: boolean };
  }

  async deletePushSubscription(token: string, endpoint: string): Promise<{ deleted: boolean }> {
    return (await this.#send("DELETE", "/push/subscriptions", {
      token,
      body: { endpoint },
    })) as { deleted: boolean };
  }

  async listWorkspaces(token: string): Promise<WorkspaceDetail[]> {
    const data = (await this.#send("GET", "/workspaces", { token })) as { workspaces?: WorkspaceDetail[] };
    if (!Array.isArray(data?.workspaces)) throw new NetworkError("Not a list of workspaces.");
    return data.workspaces;
  }

  createWorkspace(token: string, id: string, name: string): Promise<WorkspaceDetail> {
    return this.#workspace("POST", "/workspaces", token, { id, name });
  }

  /** Invites for the signed-in user. */
  async listInvitations(token: string): Promise<WorkspaceInvitation[]> {
    const data = (await this.#send("GET", "/workspace-invitations", { token })) as { invitations?: WorkspaceInvitation[] };
    if (!Array.isArray(data?.invitations)) throw new NetworkError("Not a list of invitations.");
    return data.invitations;
  }

  acceptInvitation(token: string, workspaceId: string): Promise<WorkspaceDetail> {
    return this.#workspace("POST", `/workspaces/${workspaceId}/join`, token);
  }

  async readJoinLink(token: string, code: string): Promise<WorkspaceInvitation> {
    const data = (await this.#send("GET", `/workspace-links/${encodeURIComponent(code)}`, { token })) as {
      invitation?: WorkspaceInvitation;
    };
    if (!data?.invitation) throw new NetworkError("Not an invitation.");
    return data.invitation;
  }

  joinByLink(token: string, code: string): Promise<WorkspaceDetail> {
    return this.#workspace("POST", `/workspace-links/${encodeURIComponent(code)}/join`, token);
  }

  /** What the owner sends out. */
  async listInvites(token: string, workspaceId: string): Promise<{ invites: WorkspaceInvite[]; link: WorkspaceLink | null }> {
    const data = (await this.#send("GET", `/workspaces/${workspaceId}/invites`, { token })) as {
      invites?: WorkspaceInvite[];
      link?: WorkspaceLink | null;
    };
    if (!Array.isArray(data?.invites)) throw new NetworkError("Not a list of invites.");
    return { invites: data.invites, link: data.link ?? null };
  }

  async inviteMember(token: string, workspaceId: string, email: string): Promise<void> {
    await this.#send("POST", `/workspaces/${workspaceId}/invites`, { token, body: { email } });
  }

  async revokeInvite(token: string, workspaceId: string, inviteId: string): Promise<void> {
    await this.#send("DELETE", `/workspaces/${workspaceId}/invites/${inviteId}`, { token });
  }

  async replaceJoinLink(token: string, workspaceId: string): Promise<void> {
    await this.#send("POST", `/workspaces/${workspaceId}/link`, { token });
  }

  async removeJoinLink(token: string, workspaceId: string): Promise<void> {
    await this.#send("DELETE", `/workspaces/${workspaceId}/link`, { token });
  }

  /** Nothing changes until the member accepts. */
  async offerTeam(token: string, workspaceId: string, userId: string): Promise<void> {
    await this.#send("POST", `/workspaces/${workspaceId}/transfer`, { token, body: { userId } });
  }

  /** The owner takes the offer back, or the member declines it. */
  async endTeamOffer(token: string, workspaceId: string): Promise<void> {
    await this.#send("DELETE", `/workspaces/${workspaceId}/transfer`, { token });
  }

  async acceptTeam(token: string, workspaceId: string): Promise<void> {
    await this.#send("POST", `/workspaces/${workspaceId}/transfer/accept`, { token });
  }

  async removeMember(token: string, workspaceId: string, userId: string): Promise<void> {
    await this.#send("DELETE", `/workspaces/${workspaceId}/members/${encodeURIComponent(userId)}`, { token });
  }

  async listWorkspaceLeads(token: string, workspaceId: string): Promise<WorkspaceLead[]> {
    const data = (await this.#send("GET", `/workspaces/${workspaceId}/leads`, { token })) as { leads?: WorkspaceLead[] };
    if (!Array.isArray(data?.leads) || !data.leads.every(isRecord)) throw new NetworkError("Not a list of leads.");
    return data.leads;
  }

  async shareLead(token: string, workspaceId: string, leadId: string): Promise<void> {
    await this.#send("POST", `/workspaces/${workspaceId}/leads/${leadId}/share`, { token });
  }

  async unshareLead(token: string, workspaceId: string, scannedBy: string, leadId: string): Promise<void> {
    await this.#send("DELETE", `/workspaces/${workspaceId}/leads/${encodeURIComponent(scannedBy)}/${leadId}`, { token });
  }

  async mergeLeads(token: string, workspaceId: string, merge: WorkspaceMergeInput): Promise<void> {
    await this.#send("POST", `/workspaces/${workspaceId}/merge`, { token, body: merge });
  }

  async getMailOverview(token: string): Promise<MailOverview> {
    return (await this.#send("GET", "/mail/overview", { token })) as MailOverview;
  }

  async startGmailOAuth(
    token: string,
    redirectUri: string,
  ): Promise<{ url: string; state: string; expiresAt: string }> {
    return (await this.#send(
      "GET",
      `/mail/oauth/url?redirectUri=${encodeURIComponent(redirectUri)}`,
      { token },
    )) as { url: string; state: string; expiresAt: string };
  }

  async completeGmailOAuth(
    token: string,
    input: { code: string; redirectUri: string; state?: string },
  ): Promise<GmailConnectionStatus> {
    const data = (await this.#send("POST", "/mail/oauth/callback", { token, body: input })) as {
      connection: GmailConnectionStatus;
    };
    return data.connection;
  }

  async disconnectGmail(token: string): Promise<void> {
    await this.#send("DELETE", "/mail/connection", { token });
  }

  async saveMailSettings(
    token: string,
    settings: MailScheduleSettings,
  ): Promise<MailScheduleSettings> {
    const data = (await this.#send("PUT", "/mail/settings", { token, body: settings })) as {
      settings: MailScheduleSettings;
    };
    return data.settings;
  }

  async saveRatingMailTemplates(
    token: string,
    templates: RatingMailTemplates,
  ): Promise<{ templates: RatingMailTemplates; templatesCustomized: boolean }> {
    return (await this.#send("PUT", "/mail/templates", { token, body: templates })) as {
      templates: RatingMailTemplates;
      templatesCustomized: boolean;
    };
  }

  async resetRatingMailTemplates(
    token: string,
  ): Promise<{ templates: RatingMailTemplates; templatesCustomized: boolean }> {
    return (await this.#send("DELETE", "/mail/templates", { token })) as {
      templates: RatingMailTemplates;
      templatesCustomized: boolean;
    };
  }

  async previewScheduledMail(
    token: string,
    input: { leadId?: string | null; rating?: MessageRating },
  ): Promise<MailPreviewResult> {
    return (await this.#send("POST", "/mail/preview", { token, body: input })) as MailPreviewResult;
  }

  async confirmMailPreview(token: string): Promise<MailScheduleSettings> {
    const data = (await this.#send("POST", "/mail/preview/confirm", { token })) as {
      settings: MailScheduleSettings;
    };
    return data.settings;
  }

  async enqueueScheduledMail(
    token: string,
    input: { leadIds?: string[]; rating?: MessageRating; sendNow?: boolean },
  ): Promise<MailEnqueueResult> {
    return (await this.#send("POST", "/mail/queue", { token, body: input })) as MailEnqueueResult;
  }

  async processMailQueueNow(token: string): Promise<MailProcessResult> {
    const data = (await this.#send("POST", "/mail/queue/process", { token })) as {
      result: MailProcessResult;
    };
    return data.result;
  }

  async cancelMailQueueItem(token: string, id: string): Promise<MailQueueItem> {
    const data = (await this.#send("POST", `/mail/queue/${encodeURIComponent(id)}/cancel`, { token })) as {
      item: MailQueueItem;
    };
    return data.item;
  }

  async retryMailQueueItem(token: string, id: string): Promise<MailQueueItem> {
    const data = (await this.#send("POST", `/mail/queue/${encodeURIComponent(id)}/retry`, { token })) as {
      item: MailQueueItem;
    };
    return data.item;
  }

  async markMailQueueItemReplied(token: string, id: string): Promise<MailQueueItem> {
    const data = (await this.#send("POST", `/mail/queue/${encodeURIComponent(id)}/replied`, { token })) as {
      item: MailQueueItem;
    };
    return data.item;
  }

  async addMailSuppression(
    token: string,
    input: { email: string; reason: MailSuppressionReason; source?: string },
  ): Promise<MailSuppressionEntry> {
    const data = (await this.#send("POST", "/mail/suppression", { token, body: input })) as {
      entry: MailSuppressionEntry;
    };
    return data.entry;
  }

  async removeMailSuppression(token: string, email: string): Promise<void> {
    await this.#send("DELETE", `/mail/suppression?email=${encodeURIComponent(email)}`, { token });
  }

  async #workspace(method: string, path: string, token: string, body?: object): Promise<WorkspaceDetail> {
    const data = (await this.#send(method, path, { token, body })) as { workspace?: WorkspaceDetail };
    if (typeof data?.workspace?.id !== "string") throw new NetworkError("Not a workspace.");
    return data.workspace;
  }

  async #write(method: string, path: string, options: { token: string; body?: object }): Promise<SyncedRecord> {
    const saved = await this.#send(method, path, options);
    if (!isRecord(saved)) throw new NetworkError("Not a record.");
    return saved;
  }

  async #send(method: string, path: string, { token, body }: { token?: string; body?: object | undefined }): Promise<unknown> {
    const controller = new AbortController();
    // Stays on while the body arrives, which can stall too.
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let response: Response;
    let text: string;
    try {
      response = await this.fetcher(`${this.baseUrl}${path}`, {
        method,
        headers: {
          ...(token && { Authorization: `Bearer ${token}` }),
          ...(body && { "Content-Type": "application/json" }),
        },
        ...(body && { body: JSON.stringify(body) }),
        credentials: "omit",
        cache: "no-store",
        signal: controller.signal,
      });
      text = await response.text();
    } catch (cause) {
      throw new NetworkError("No answer.", { cause });
    } finally {
      clearTimeout(timer);
    }
    const answer = parseJson(text) as
      | { error?: { code?: string; message?: string }; current?: unknown; teams?: unknown; quota?: Partial<ScanQuota> }
      | undefined;
    if (response.ok) {
      if (answer === undefined) throw new NetworkError("Not an answer of the API.");
      return answer;
    }
    const teams = Array.isArray(answer?.teams)
      ? answer.teams.filter(
          (item): item is OwnedTeam =>
            Boolean(item) &&
            typeof (item as OwnedTeam).id === "string" &&
            typeof (item as OwnedTeam).name === "string" &&
            typeof (item as OwnedTeam).memberCount === "number",
        )
      : [];
    throw new ApiError(
      response.status,
      answer?.error?.code ?? "unknown",
      answer?.error?.message ?? `The server answered ${response.status}.`,
      isRecord(answer?.current) ? answer.current : null,
      (Number(response.headers.get("Retry-After")) || 0) * 1000,
      teams,
      typeof answer?.quota?.used === "number" && typeof answer.quota.limit === "number"
        ? (answer.quota as ScanQuota)
        : null,
    );
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is SyncedRecord {
  const record = value as SyncedRecord | null | undefined;
  return typeof record?.id === "string" && Number.isInteger(record.version);
}

export function isSession(value: unknown): value is Session {
  const session = value as Session | null | undefined;
  return (
    typeof session?.token === "string" &&
    !Number.isNaN(Date.parse(session.expiresAt)) &&
    typeof session.user?.id === "string" &&
    typeof session.user.email === "string"
  );
}
