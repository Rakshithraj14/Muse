import type { CompanyProfile, Lead, LeadEvent, LeadStatus, ScanQuota } from "@leadlens/shared";
import { useEffect, useRef, useState } from "react";
import { EmailAction } from "../components/EmailAction";
import { FollowUpComposerSheet } from "../components/FollowUpComposerSheet";
import { Icon, type IconName } from "../components/Icon";
import { InstallBanner } from "../components/InstallBanner";
import { LeadForm } from "../components/LeadForm";
import { LeadScoreSection } from "../components/LeadScoreSection";
import { LockedAction } from "../components/LockedAction";
import { PillSelect } from "../components/PillSelect";
import { SectionTabs } from "../components/SectionTabs";
import { ShareBar } from "../components/ShareBar";
import { VoiceNotesPanel } from "../components/VoiceNotesPanel";
import { WebsiteLink } from "../components/WebsiteLink";
import {
  accountCacheKey,
  beginAccountRead,
  commitAccountRead,
  getCachedAccount,
  invalidateAccountCache,
  setAccountCache,
} from "../core/account-cache";
import { AutoScoreVisit } from "../core/auto-score";
import { sortEvents } from "../core/events";
import { contactLinks, greetingName, introMessage, introSubject } from "../core/lead-actions";
import { changedFields, type LeadFields } from "../core/lead-fields";
import {
  filterLeadsByScope,
  isArchived,
  isFavorite,
  missingContact,
  type LeadFilter,
  type LeadScope,
} from "../core/lead-filter";
import { buildFollowUpDraft, formatVoiceNotesContext } from "@leadlens/shared/messages";
import { STATUS_LABELS, STATUS_OPTIONS, STATUSES } from "../core/lead-status";
import { whatsappNumber } from "../core/phone";
import { formatDueLabel, leadFollowUpBucket } from "../core/reminders";
import { leadShareText } from "../core/social";
import { ApiError } from "../core/sync/api-client";
import { downloadVcard, leadStore, titleOf, useEvents, useLeads } from "../leads";
import { useMessageTemplates } from "../messages";
import { usePlan } from "../plan";
import { leadsLink, useRoute } from "../route";
import { sync, useSyncStatus } from "../sync";

type SubFilter = Exclude<LeadFilter, "favorites" | "archived">;

const FILTERS: ReadonlyArray<{ value: SubFilter; label: string }> = [
  { value: "all", label: "All" },
  ...STATUSES.map((status) => ({ value: status, label: STATUS_LABELS[status] })),
  { value: "phone", label: "Has phone" },
  { value: "email", label: "Has email" },
];

const SCOPES: ReadonlyArray<{ value: LeadScope; label: string }> = [
  { value: "active", label: "Active" },
  { value: "favorites", label: "Starred" },
  { value: "archived", label: "Archived" },
];

const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

const STATUS_COLORS: Record<LeadStatus, string> = {
  "follow-up": "border-warning/40 bg-warning/12 text-warning",
  contacted: "border-border bg-pill text-text",
  connected: "border-success/40 bg-success/12 text-success",
};

function initialsOf(text: string): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toUpperCase();
  return text.trim().slice(0, 2).toUpperCase() || "?";
}

function breakableText(text: string) {
  if (!/[.@_-]/.test(text) || /\s/.test(text)) return text;
  const parts = text.split(/([.@_-])/);
  return parts.map((part, index) => (
    <span key={index}>
      {part}
      {(part === "@" || part === "." || part === "-") && <wbr />}
    </span>
  ));
}

export function LeadsView() {
  const allLeads = useLeads();
  const events = useEvents();
  const account = useSyncStatus();
  const user = account?.user ?? null;
  const token = user && sync ? sync.getToken() : null;
  const cacheKey = accountCacheKey(user?.id, token);
  const [quota, setQuota] = useState<ScanQuota | null>(
    () => getCachedAccount(cacheKey, "quota") ?? null,
  );
  const [companyProfile, setCompanyProfile] = useState<CompanyProfile | null | undefined>(() =>
    getCachedAccount(cacheKey, "companyProfile"),
  );
  // In the address, so an event can link here and "back" returns to it.
  const eventId = useRoute().options.get("event");
  const event = events.find(({ id }) => id === eventId);
  const [search, setSearch] = useState("");
  const [scope, setScope] = useState<LeadScope>("active");
  const [filter, setFilter] = useState<SubFilter>("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  /** As it was when opened. The form stays open even if the lead is deleted elsewhere. */
  const [editing, setEditing] = useState<Lead | null>(null);
  const editingId = editing?.id ?? null;
  const lastEdited = useRef<string | null>(null);

  useEffect(() => {
    if (!user || !sync || !token) {
      setQuota(null);
      setCompanyProfile(undefined);
      return;
    }
    setQuota(getCachedAccount(cacheKey, "quota") ?? null);
    setCompanyProfile(getCachedAccount(cacheKey, "companyProfile"));
    let active = true;
    const api = sync.getApi();
    const quotaSeq = beginAccountRead();
    const profileSeq = beginAccountRead();
    api
      .getScanQuota(token)
      .then((loaded) => {
        const committed = commitAccountRead(cacheKey, "quota", loaded, quotaSeq);
        if (active && committed) setQuota(loaded);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401) {
          invalidateAccountCache(cacheKey, "quota");
          setQuota(null);
        }
      });
    api
      .getCompanyProfile(token)
      .then((loaded) => {
        const committed = commitAccountRead(cacheKey, "companyProfile", loaded, profileSeq);
        if (active && committed) setCompanyProfile(loaded);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401) {
          invalidateAccountCache(cacheKey, "companyProfile");
          setCompanyProfile(undefined);
        }
      });
    return () => {
      active = false;
    };
  }, [user?.id, token, cacheKey]);

  const autoScore = useRef<AutoScoreVisit | null>(null);
  useEffect(() => {
    if (!sync || !token || !cacheKey) return;
    const client = sync;
    let active = true;
    const visit = new AutoScoreVisit({
      store: leadStore,
      request: (id, contact) => client.getApi().scoreLead(token, id, contact),
      isSameSession: () => client.getToken() === token,
      onQuota: (latest) => {
        setAccountCache(cacheKey, "quota", latest);
        if (active) setQuota(latest);
      },
    });
    autoScore.current = visit;
    return () => {
      active = false;
      visit.stop();
      autoScore.current = null;
    };
  }, [token, cacheKey]);

  // After the first sync, which may bring scores from other devices. If the server refuses one
  // record that sync never completes, and the other leads should not wait for it.
  const isSynced =
    Boolean(account?.lastSyncedAt) || account?.phase === "server-trouble" || account?.phase === "failed";
  useEffect(() => {
    if (isSynced && companyProfile && quota) void autoScore.current?.run(quota);
  }, [token, cacheKey, isSynced, companyProfile, quota, allLeads]);

  // Opens the form at the top, and returns to the same lead afterwards.
  useEffect(() => {
    if (editingId) window.scrollTo(0, 0);
    else if (lastEdited.current) document.getElementById(`edit-${lastEdited.current}`)?.focus();
    lastEdited.current = editingId;
  }, [editingId]);

  if (editing) {
    return (
      <EditLead
        key={editing.id}
        opened={editing}
        leads={allLeads}
        quota={quota}
        onClose={() => setEditing(null)}
      />
    );
  }
  if (allLeads.length === 0) return <NoLeads />;

  const leads = event ? allLeads.filter((lead) => lead.eventId === event.id) : allLeads;
  const activeLeads = leads.filter((lead) => !isArchived(lead));
  const favoriteLeads = activeLeads.filter((lead) => isFavorite(lead));
  const archivedLeads = leads.filter((lead) => isArchived(lead));
  const scopeCounts: Record<LeadScope, number> = {
    active: activeLeads.length,
    favorites: favoriteLeads.length,
    archived: archivedLeads.length,
  };

  const visible = filterLeadsByScope(leads, search, scope, filter);
  const archivedMatches =
    scope !== "archived" && search.trim().length > 0
      ? filterLeadsByScope(leads, search, "archived", "all").length
      : 0;
  const readyCount = activeLeads.filter((lead) => missingContact(lead).length === 0).length;
  const incompleteCount = activeLeads.length - readyCount;
  // Shown on the button, as the filters themselves may be hidden.
  const filterCount = Number(filter !== "all") + Number(Boolean(event));
  const hasActiveFilter = search.trim().length > 0 || filter !== "all";

  return (
    <div className="space-y-5">
      <div className="space-y-3 sm:flex sm:items-end sm:justify-between sm:gap-3 sm:space-y-0">
        <SectionTabs current="Leads" />
        <a href="#/import" className="btn min-h-11 px-4 text-sm sm:shrink-0">
          <Icon name="upload" className="size-4" strokeWidth={2.2} />
          Import CSV / Excel
        </a>
      </div>

      <InstallBanner />

      {/* Oversized CRM numeral summary */}
      <div className="grid grid-cols-[1.25fr_1fr_1fr] gap-2.5 sm:gap-3">
        <div className="stat-hero flex flex-col justify-between p-4 sm:p-5">
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-0.5 text-[0.6875rem] font-bold tracking-[0.04em] text-[#dfe4d5] uppercase">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-lime-frame" />
            Active
          </span>
          <p className="numeral mt-3 text-[2.75rem] text-lime-frame sm:text-[3.5rem]">
            {activeLeads.length}
          </p>
        </div>
        <div className="panel flex flex-col justify-between p-4 sm:p-5">
          <p className="text-[0.75rem] font-bold tracking-[0.02em] text-muted">Ready</p>
          <p className="numeral mt-3 text-[2.375rem] text-text sm:text-[3rem]">{readyCount}</p>
        </div>
        <div className="panel flex flex-col justify-between p-4 sm:p-5">
          <p className="text-[0.75rem] font-bold tracking-[0.02em] text-muted">Incomplete</p>
          <p
            className={`numeral mt-3 text-[2.375rem] sm:text-[3rem] ${
              incompleteCount > 0 ? "text-warning" : "text-text"
            }`}
          >
            {incompleteCount}
          </p>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Contact views"
        className="flex gap-1 rounded-full border border-hairline bg-input p-1"
      >
        {SCOPES.map(({ value, label }) => {
          const selected = scope === value;
          return (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setScope(value)}
              className="group inline-flex min-h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-semibold whitespace-nowrap text-muted transition-[background-color,color,box-shadow] duration-150 hover:text-text aria-selected:bg-thumb aria-selected:font-bold aria-selected:text-text aria-selected:shadow-(--thumb-shadow) sm:text-[0.875rem]"
            >
              {value === "favorites" && (
                <Icon
                  name="star"
                  className={`size-3.5 ${selected ? "text-warning" : ""}`}
                  strokeWidth={2.2}
                />
              )}
              {value === "archived" && (
                <Icon name="archive" className="size-3.5" strokeWidth={2} />
              )}
              <span>{label}</span>
              <span className="rounded-full bg-pill px-1.5 py-0.5 text-[0.6875rem] leading-none font-bold text-text tabular-nums">
                {scopeCounts[value]}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Icon
            name="search"
            className="pointer-events-none absolute top-1/2 left-4 size-4.5 -translate-y-1/2 text-muted"
            strokeWidth={2}
          />
          <input
            type="search"
            aria-label="Search leads"
            placeholder="Search name, company, email..."
            className="field field-pill pr-12 pl-11"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {search && (
            <button
              type="button"
              className="icon-btn absolute top-1/2 right-1 -translate-y-1/2"
              aria-label="Clear search"
              onClick={() => setSearch("")}
            >
              <Icon name="x" className="size-4" />
            </button>
          )}
        </div>
        <button
          type="button"
          className={`relative inline-flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.95] ${
            filtersOpen || filterCount > 0
              ? "border-accent-text bg-accent-soft text-accent-text"
              : "border-border bg-input text-muted hover:border-muted hover:text-text"
          }`}
          aria-label={filterCount > 0 ? `Filters, ${filterCount} active` : "Filters"}
          aria-expanded={filtersOpen}
          aria-controls={filtersOpen ? "lead-filters" : undefined}
          title="Filters"
          onClick={() => setFiltersOpen((open) => !open)}
        >
          <Icon name="slidersHorizontal" className="size-5" strokeWidth={2} />
          {filterCount > 0 && (
            <span
              aria-hidden="true"
              className="absolute -top-1 -right-1 flex size-5 items-center justify-center rounded-full bg-accent text-[0.6875rem] leading-none font-extrabold text-on-accent tabular-nums ring-2 ring-bg"
            >
              {filterCount}
            </span>
          )}
        </button>
      </div>

      {/* Wraps rather than scrolls, which would cut off the event menu; z-10 keeps that menu above the leads. */}
      {filtersOpen && (
        <div
          id="lead-filters"
          role="group"
          aria-label="Filter leads"
          className="fade relative z-10 flex flex-wrap gap-2"
        >
          {events.length > 0 && (
            <PillSelect
              label="Event"
              className={`max-w-56 px-4 text-[0.875rem] ${
                event
                  ? "border-accent bg-accent text-on-accent"
                  : "border-hairline bg-panel text-text hover:border-border"
              }`}
              value={event?.id ?? ""}
              options={[
                { value: "", label: "All events" },
                ...sortEvents(events).map(({ id, name }) => ({ value: id, label: name })),
              ]}
              onChange={(id) => window.location.replace(leadsLink(id))}
            />
          )}
          {FILTERS.map(({ value, label }) => {
            const count = filterLeadsByScope(leads, "", scope, value).length;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
                className="group inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-full border border-hairline bg-panel px-4 text-[0.875rem] font-semibold text-muted transition-[background-color,border-color,color,transform] duration-150 hover:border-border hover:text-text active:scale-[0.97] aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:font-extrabold aria-pressed:text-on-accent"
              >
                <span>{label}</span>
                <span className="rounded-full bg-pill px-2 py-0.5 text-[0.75rem] leading-none font-bold text-text tabular-nums group-aria-pressed:bg-chip-count-active group-aria-pressed:text-on-accent">
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {visible.length === 0 ? (
        <div role="status" className="panel flex flex-col items-center px-6 py-12 text-center">
          <span className="flex size-13 items-center justify-center rounded-full border border-hairline bg-panel-subtle text-muted">
            <Icon
              name={scope === "favorites" ? "star" : scope === "archived" ? "archive" : "search"}
              className="size-5.5"
            />
          </span>
          <h2 className="mt-4">
            {hasActiveFilter
              ? "No matching leads"
              : event
                ? `No ${scope === "active" ? "" : `${scope} `}leads from ${event.name} yet`
                : scope === "favorites"
                  ? "No starred contacts yet"
                  : scope === "archived"
                    ? "No archived contacts"
                    : "No active leads"}
          </h2>
          <p className="mt-1 max-w-[20rem] text-[0.9375rem] text-muted">
            {hasActiveFilter
              ? filter === "all"
                ? "Try another word or clear your search."
                : "Try another word or clear the filters."
              : scope === "favorites"
                ? "Tap the star on any contact to keep your top prospects handy."
                : scope === "archived"
                  ? "Contacts you archive stay here until you restore them."
                  : archivedLeads.length > 0
                    ? `All ${archivedLeads.length} ${archivedLeads.length === 1 ? "contact is" : "contacts are"} archived.`
                    : "Scan a card, or edit a lead and choose this event."}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {hasActiveFilter && (
              <button
                type="button"
                className="btn min-h-11 px-5 text-sm"
                onClick={() => {
                  setSearch("");
                  setFilter("all");
                }}
              >
                Clear filters
              </button>
            )}
            {!hasActiveFilter && scope === "active" && archivedLeads.length > 0 && (
              <button
                type="button"
                className="btn min-h-11 px-5 text-sm"
                onClick={() => setScope("archived")}
              >
                View archived ({archivedLeads.length})
              </button>
            )}
            {archivedMatches > 0 && (
              <button
                type="button"
                className="btn min-h-11 px-5 text-sm"
                onClick={() => setScope("archived")}
              >
                View {archivedMatches} archived match{archivedMatches === 1 ? "" : "es"}
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <p role="status" className="sr-only">
            {`${visible.length} of ${scopeCounts[scope]} leads shown`}
          </p>
          {archivedMatches > 0 && (
            <div className="fade flex flex-wrap items-center justify-between gap-2 rounded-[18px] border border-hairline bg-panel-subtle px-4 py-2.5 text-[0.8125rem]">
              <span className="font-medium text-muted">
                {archivedMatches} archived contact{archivedMatches === 1 ? "" : "s"} also match
                &ldquo;{search.trim()}&rdquo;.
              </span>
              <button
                type="button"
                className="font-bold text-accent-text underline underline-offset-2"
                onClick={() => setScope("archived")}
              >
                Show archived
              </button>
            </div>
          )}
          <ul className="space-y-3.5">
            {visible.map((lead) => (
              <LeadCard
                key={lead.id}
                lead={lead}
                event={events.find(({ id }) => id === lead.eventId)}
                quota={quota}
                onEdit={() => setEditing(lead)}
              />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function NoLeads() {
  return (
    <div className="space-y-5">
      <SectionTabs current="Leads" />
      <div className="stat-hero flex flex-col items-center px-6 py-14 text-center">
        <p className="numeral text-[4.5rem] text-lime-frame">0</p>
        <h2 className="mt-3 text-[1.5rem] text-stat-hero-ink">No leads yet</h2>
        <p className="mt-2 max-w-[21rem] text-[0.9375rem] text-stat-hero-muted">
          Scan a business card or badge and the details will show up here, ready to call or email.
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <a href="#/scan" className="btn btn-primary min-h-13 px-7">
            <Icon name="aperture" className="size-5" strokeWidth={2.2} />
            Scan your first lead
          </a>
          <a href="#/import" className="btn min-h-13 px-6">
            <Icon name="upload" className="size-5" strokeWidth={2} />
            Import CSV / Excel
          </a>
        </div>
      </div>
    </div>
  );
}

interface EditLeadProps {
  /** The lead as it was when the form was opened. */
  opened: Lead;
  leads: readonly Lead[];
  quota: ScanQuota | null;
  onClose: () => void;
}

function EditLead({ opened, leads, quota, onClose }: EditLeadProps) {
  const events = useEvents();
  const { hasPaidAccess } = usePlan();
  const account = useSyncStatus();
  const templates = useMessageTemplates();
  const [composerOpen, setComposerOpen] = useState(false);
  // It may change or go while the form is open, in another tab or through sync.
  const latest = leads.find(({ id }) => id === opened.id);
  const current = latest ?? opened;
  const { thumbnail } = current;
  const event = events.find(({ id }) => id === current.eventId);
  const voiceContext = formatVoiceNotesContext(current.voiceNotes);
  const emailDraft = buildFollowUpDraft({
    matrix: templates,
    rating: current.scoreRating,
    channel: "email",
    tone: "friendly",
    includeVoiceContext: true,
    vars: {
      first_name: greetingName(current.name),
      name: current.name,
      company: current.company,
      event: event?.name ?? "",
      sender_name: account?.user?.name ? greetingName(account.user.name) : undefined,
      pitch: current.scorePitch ?? "",
      score: current.scorePoints ?? null,
      voice_context: voiceContext,
    },
  });

  function save(fields: LeadFields, into: Lead | null) {
    const edits = changedFields(opened, fields);
    const next = { ...(latest ?? opened), ...edits, thumbnail };
    const combined = into && leadStore.combine(into.id, next, opened.id);
    if (!combined && latest) leadStore.update(opened.id, edits);
    else if (!combined) leadStore.add(next);
    onClose();
  }

  return (
    <div className="fade space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <h1 className="wrap-anywhere">Edit {titleOf(opened)}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn min-h-11 px-4 text-sm"
            onClick={() => setComposerOpen(true)}
          >
            <Icon name="sparkles" className="size-4 text-accent-text" strokeWidth={2} />
            Follow-up
          </button>
          {current.email && !hasPaidAccess && (
            <LockedAction label="Email" title={titleOf(current)} className="btn min-h-11 px-4 text-sm" />
          )}
          {current.email && hasPaidAccess && (
            <EmailAction
              draft={{
                to: current.email,
                subject: emailDraft.subject || introSubject(event?.name),
                body: emailDraft.body || introMessage(current.name, event?.name),
              }}
              className="btn min-h-11 px-4 text-sm"
              ariaLabel={`Email ${titleOf(current)}`}
            >
              <Icon name="mail" className="size-4 text-accent-text" strokeWidth={2} />
              Email
            </EmailAction>
          )}
        </div>
      </div>
      {composerOpen && (
        <FollowUpComposerSheet
          lead={current}
          event={event}
          initialChannel={current.phone ? "whatsapp" : "email"}
          onClose={() => setComposerOpen(false)}
        />
      )}
      {!latest && (
        <p role="status" className="text-[0.9375rem] font-semibold text-warning">
          This lead was deleted somewhere else in the meantime. Saving adds it again.
        </p>
      )}
      {thumbnail && (
        <img src={thumbnail} alt={`Photo of ${titleOf(opened)}`} className="photo max-h-56" />
      )}
      <LeadScoreSection lead={current} quota={quota} variant="detail" />
      <LeadForm
        initial={opened}
        editing={opened}
        submitLabel="Save changes"
        cancelLabel="Cancel"
        onSave={save}
        onCancel={onClose}
      />
    </div>
  );
}

interface LeadCardProps {
  lead: Lead;
  /** Where the lead was met. */
  event: LeadEvent | undefined;
  quota: ScanQuota | null;
  onEdit: () => void;
}

function LeadCard({ lead, event, quota, onEdit }: LeadCardProps) {
  const title = titleOf(lead);
  const missing = missingContact(lead);
  const links = contactLinks(lead, event?.name);
  const { hasPaidAccess } = usePlan();
  const account = useSyncStatus();
  const templates = useMessageTemplates();
  const senderName = account?.user?.name ? greetingName(account.user.name) : undefined;
  const voiceContext = formatVoiceNotesContext(lead.voiceNotes);
  const voiceCount = lead.voiceNotes?.length ?? 0;
  const emailDraft = buildFollowUpDraft({
    matrix: templates,
    rating: lead.scoreRating,
    channel: "email",
    tone: "friendly",
    includeVoiceContext: true,
    vars: {
      first_name: greetingName(lead.name),
      name: lead.name,
      company: lead.company,
      event: event?.name ?? "",
      sender_name: senderName,
      pitch: lead.scorePitch ?? "",
      score: lead.scorePoints ?? null,
      voice_context: voiceContext,
    },
  });
  const waDraft = buildFollowUpDraft({
    matrix: templates,
    rating: lead.scoreRating,
    channel: "whatsapp",
    tone: "friendly",
    includeVoiceContext: true,
    vars: {
      first_name: greetingName(lead.name),
      name: lead.name,
      company: lead.company,
      event: event?.name ?? "",
      sender_name: senderName,
      pitch: lead.scorePitch ?? "",
      score: lead.scorePoints ?? null,
      voice_context: voiceContext,
    },
  });
  const waDigits = whatsappNumber(lead.phone);
  const waHref =
    waDigits && waDraft.body ? `https://wa.me/${waDigits}?text=${encodeURIComponent(waDraft.body)}` : links.whatsapp;
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [statusError, setStatusError] = useState("");
  const favorite = isFavorite(lead);
  const archived = isArchived(lead);

  function changeStatus(status: LeadStatus) {
    try {
      leadStore.update(lead.id, { status });
      setStatusError("");
    } catch {
      setStatusError("The status could not be saved. Browser storage may be full or blocked.");
    }
  }

  function toggleStar() {
    try {
      leadStore.toggleFavorite(lead.id);
      setStatusError("");
    } catch {
      setStatusError("Could not update favourite. Browser storage may be full or blocked.");
    }
  }

  function toggleArchive() {
    try {
      leadStore.setArchived(lead.id, !archived);
      setStatusError("");
    } catch {
      setStatusError(
        `Could not ${archived ? "restore" : "archive"} this contact. Browser storage may be full or blocked.`,
      );
    }
  }

  return (
    <li
      className="panel panel-interactive space-y-3.5"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          if (confirmingDelete) setConfirmingDelete(false);
          if (sharing) setSharing(false);
          if (voiceOpen) setVoiceOpen(false);
        }
      }}
    >
      <div className="flex items-start gap-3">
        {lead.thumbnail ? (
          <img
            src={lead.thumbnail}
            alt={`Card of ${title}`}
            className="h-12 w-15 shrink-0 rounded-[14px] border border-hairline object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="avatar-tile size-12 text-[0.9375rem]"
          >
            {initialsOf(title)}
          </span>
        )}
        <div className="min-w-0 flex-1 break-words">
          <h2 className="text-[1.125rem] leading-snug text-pretty">
            {breakableText(title)}
            {lead.company === title && <WebsiteArrow lead={lead} />}
          </h2>
          {lead.company && lead.company !== title && (
            <p className="mt-0.5 text-[0.875rem] font-medium text-muted">
              {lead.company}
              <WebsiteArrow lead={lead} />
            </p>
          )}
          {event && (
            <p className="mt-1.5 flex items-start gap-1.5 text-[0.8125rem] leading-snug font-semibold text-accent-text">
              <Icon name="calendar" className="mt-0.5 size-3.5" strokeWidth={2.2} />
              <span className="min-w-0">{event.name}</span>
            </p>
          )}
        </div>
        <button
          type="button"
          className={`icon-btn -mt-1 -mr-1.5 size-11 ${
            favorite ? "text-warning hover:text-warning" : "text-muted hover:text-text"
          }`}
          aria-pressed={favorite}
          aria-label={favorite ? `Remove ${title} from favourites` : `Add ${title} to favourites`}
          title={favorite ? "Starred" : "Star contact"}
          onClick={toggleStar}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="size-5 shrink-0"
            fill={favorite ? "currentColor" : "none"}
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
          </svg>
        </button>
      </div>

      {sharing && (
        <div className="fade space-y-2 rounded-[18px] border border-hairline bg-input p-3">
          <p className="text-[0.75rem] font-bold tracking-[0.04em] text-muted uppercase">
            Share contact
          </p>
          <ShareBar
            title={title}
            message={leadShareText(lead)}
            hideWhatsapp={!hasPaidAccess}
            compact
            copyLabel="Copy details"
            ariaLabel={`Share ${title}`}
          />
        </div>
      )}

      {confirmingDelete && (
        <div className="fade flex flex-wrap items-center justify-between gap-2 rounded-[18px] border border-danger/35 bg-danger/10 px-4 py-3 text-sm">
          <p className="font-bold text-text">Delete {breakableText(title)}?</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn min-h-11 px-4 text-xs"
              onClick={() => setConfirmingDelete(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger-solid min-h-11 px-4 text-xs"
              onClick={() => leadStore.remove(lead.id)}
            >
              Delete
            </button>
          </div>
        </div>
      )}

      {(lead.phone || lead.email || lead.website) && (
        <div className="space-y-0.5 rounded-[18px] border border-hairline bg-panel-subtle px-2 py-1">
          {lead.phone && (
            <ContactLine icon="phone" copyValue={lead.phone}>
              {lead.phone}
            </ContactLine>
          )}
          {lead.email && (
            <ContactLine icon="mail" copyValue={lead.email}>
              {lead.email}
            </ContactLine>
          )}
          {lead.website && <ContactLine icon="globe">{lead.website}</ContactLine>}
        </div>
      )}

      <div className="flex gap-2">
        {waHref &&
          (hasPaidAccess ? (
            <ActionTile icon="message" label="WhatsApp" href={waHref} title={title} />
          ) : (
            <LockedAction label="WhatsApp" title={title} className="action-tile" />
          ))}
        {links.call && <ActionTile icon="phone" label="Call" href={links.call} title={title} />}
        {lead.email && !hasPaidAccess && <LockedAction label="Email" title={title} className="action-tile" />}
        {lead.email && hasPaidAccess && (
          <EmailAction
            draft={{
              to: lead.email,
              subject: emailDraft?.subject || introSubject(event?.name),
              body: emailDraft?.body || introMessage(lead.name, event?.name),
            }}
            className="action-tile"
          >
            <Icon name="mail" strokeWidth={2} />
            Email
            <span className="sr-only"> {title}</span>
          </EmailAction>
        )}
        <button type="button" className="action-tile" onClick={() => downloadVcard(lead)}>
          <Icon name="userPlus" strokeWidth={2} />
          Save
          <span className="sr-only"> {title} to phone contacts</span>
        </button>
      </div>
      {hasPaidAccess && links.call && !links.whatsapp && (
        <p className="text-[0.8125rem] text-muted">Add the country code to message on WhatsApp.</p>
      )}

      {lead.notes && (
        <p className="rounded-[18px] border border-hairline bg-input px-4 py-3 text-[0.875rem] leading-relaxed whitespace-pre-line break-words text-body">
          {lead.notes}
        </p>
      )}

      {voiceOpen && (
        <div className="fade rounded-[18px] border border-hairline bg-input p-3.5">
          <VoiceNotesPanel
            compact
            notes={lead.voiceNotes}
            onChange={(voiceNotes) => {
              leadStore.update(lead.id, { voiceNotes });
              setStatusError("");
            }}
          />
        </div>
      )}

      {composerOpen && (
        <FollowUpComposerSheet
          lead={lead}
          event={event}
          initialChannel={lead.phone ? "whatsapp" : "email"}
          onClose={() => setComposerOpen(false)}
        />
      )}

      <LeadScoreSection lead={lead} quota={quota} variant="card" />

      {statusError && (
        <p role="alert" className="text-sm font-semibold text-danger">
          {statusError}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <PillSelect
          label={`Status of ${title}`}
          className={`px-3.5 text-[0.8125rem] ${STATUS_COLORS[lead.status]}`}
          dot
          value={lead.status}
          options={STATUS_OPTIONS}
          onChange={changeStatus}
        />
        {lead.followUpDate && (() => {
          const bucket = leadFollowUpBucket(lead);
          const tone =
            bucket === "overdue"
              ? "border-danger/40 bg-danger/12 text-danger"
              : bucket === "today"
                ? "border-accent-text/40 bg-accent-soft text-accent-text"
                : "border-hairline bg-panel-subtle text-text";
          return (
            <a href="#/reminders" className={`chip tabular-nums hover:opacity-85 ${tone}`}>
              <Icon name="clock" className="size-3.5" strokeWidth={2.2} />
              {formatDueLabel(lead.followUpDate, null)}
            </a>
          );
        })()}
        {archived && (
          <span className="chip border-border bg-pill text-muted">
            <Icon name="archive" className="size-3.5" strokeWidth={2} />
            Archived
          </span>
        )}
        {missing.map((label) => (
          <span key={label} className="chip border-hairline text-muted">
            {label}
          </span>
        ))}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-hairline pt-2">
        <span className="truncate text-[0.8125rem] font-medium whitespace-nowrap text-muted tabular-nums">
          {dateFormat.format(new Date(lead.createdAt))}
        </span>
        <div className="-mr-1.5 flex shrink-0 items-center gap-0">
          <button
            type="button"
            className="icon-btn relative aria-expanded:bg-pill aria-expanded:text-text"
            aria-label={voiceCount > 0 ? `Voice notes (${voiceCount}) for ${title}` : `Add voice note for ${title}`}
            aria-expanded={voiceOpen}
            title="Voice notes"
            onClick={() => setVoiceOpen((open) => !open)}
          >
            <Icon name="mic" className="size-4.5" strokeWidth={2} />
            {voiceCount > 0 && (
              <span
                aria-hidden="true"
                className="absolute top-1 right-1 flex size-4 items-center justify-center rounded-full bg-accent text-[0.6rem] leading-none font-extrabold text-on-accent tabular-nums"
              >
                {voiceCount}
              </span>
            )}
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={`Generate follow-up for ${title}`}
            title="Generate follow-up (formal, friendly, short)"
            onClick={() => setComposerOpen(true)}
          >
            <Icon name="sparkles" className="size-4.5" strokeWidth={2} />
          </button>
          <a
            href={`#/reminders?lead=${encodeURIComponent(lead.id)}`}
            className="icon-btn"
            aria-label={`Add reminder for ${title}`}
            title="Add reminder"
          >
            <Icon name="bell" className="size-4.5" strokeWidth={2} />
          </a>
          <button
            type="button"
            className="icon-btn aria-expanded:bg-pill aria-expanded:text-text"
            aria-label={`Share ${title}`}
            aria-expanded={sharing}
            title="Share"
            onClick={() => setSharing((open) => !open)}
          >
            <Icon name="share" className="size-4.5" strokeWidth={2} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={archived ? `Restore ${title}` : `Archive ${title}`}
            title={archived ? "Restore" : "Archive"}
            onClick={toggleArchive}
          >
            <Icon name={archived ? "rotateCcw" : "archive"} className="size-4.5" strokeWidth={2} />
          </button>
          <button
            type="button"
            id={`edit-${lead.id}`}
            className="icon-btn"
            aria-label={`Edit ${title}`}
            title="Edit"
            onClick={onEdit}
          >
            <Icon name="pencil" className="size-4.5" strokeWidth={2} />
          </button>
          <button
            type="button"
            className="icon-btn hover:bg-danger/12 hover:text-danger"
            aria-label={`Delete ${title}`}
            title="Delete"
            onClick={() => setConfirmingDelete(true)}
          >
            <Icon name="trash" className="size-4.5" strokeWidth={2} />
          </button>
        </div>
      </div>
    </li>
  );
}

/** An arrow after the company name. The negative margin keeps its 44px target from stretching the line. */
function WebsiteArrow({ lead }: { lead: Lead }) {
  return (
    <WebsiteLink
      website={lead.website}
      company={lead.company}
      className="icon-btn -my-3.5 -ml-1.5 align-middle text-accent-text"
      ariaLabel={`Open the ${lead.company} website in a new tab`}
      title="Open website"
    >
      <Icon name="externalLink" className="size-4" strokeWidth={2.2} />
    </WebsiteLink>
  );
}

interface ActionTileProps {
  icon: IconName;
  label: string;
  href: string;
  /** The lead's name, for screen readers. */
  title: string;
}

function ActionTile({ icon, label, href, title }: ActionTileProps) {
  // Phone and mail links open their app; a web page gets its own tab.
  const newTab = href.startsWith("https:") ? { target: "_blank", rel: "noopener noreferrer" } : {};
  return (
    <a href={href} className="action-tile" {...newTab}>
      <Icon name={icon} strokeWidth={2} />
      {label}
      <span className="sr-only"> {title}</span>
    </a>
  );
}

interface ContactLineProps {
  icon: IconName;
  copyValue?: string;
  children: string;
}

function ContactLine({ icon, copyValue, children }: ContactLineProps) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!copyValue || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(copyValue);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard may be blocked on insecure origins or unfocused tabs.
    }
  }

  return (
    <div className="flex items-center gap-1 rounded-xl">
      <p className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 px-2 text-[0.9rem] leading-snug font-semibold break-words text-text tabular-nums">
        <Icon name={icon} className="size-4 text-muted" strokeWidth={2} />
        <span className="min-w-0">{breakableText(children)}</span>
      </p>
      {copyValue && (
        <button
          type="button"
          className="icon-btn shrink-0"
          aria-label={copied ? `Copied ${copyValue}` : `Copy ${copyValue}`}
          title={copied ? "Copied" : "Copy"}
          onClick={copy}
        >
          <Icon
            name={copied ? "check" : "copy"}
            className={`size-4 ${copied ? "text-success" : ""}`}
            strokeWidth={2}
          />
        </button>
      )}
    </div>
  );
}
