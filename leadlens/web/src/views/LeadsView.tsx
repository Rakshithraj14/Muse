import type { Lead } from "@leadlens/shared";
import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "../components/Icon";
import { LeadForm } from "../components/LeadForm";
import { filterLeads, missingContact, type LeadFilter } from "../core/lead-filter";
import { downloadCsv, leadStore, useLeads } from "../leads";

const FILTERS: ReadonlyArray<{ value: LeadFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "phone", label: "Has phone" },
  { value: "email", label: "Has email" },
];

const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

function titleOf(lead: Lead): string {
  return lead.name || lead.company || lead.email || lead.phone || lead.website;
}

function initialsOf(text: string): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toUpperCase();
  return text.trim().slice(0, 2).toUpperCase() || "?";
}

export function LeadsView() {
  const leads = useLeads();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<LeadFilter>("all");
  const [editingId, setEditingId] = useState<string | null>(null);
  const lastEdited = useRef<string | null>(null);

  // Opens the form at the top, and returns to the same lead afterwards.
  useEffect(() => {
    if (editingId) window.scrollTo(0, 0);
    else if (lastEdited.current) document.getElementById(`edit-${lastEdited.current}`)?.focus();
    lastEdited.current = editingId;
  }, [editingId]);

  const editing = leads.find((lead) => lead.id === editingId);
  if (editing) return <EditLead key={editing.id} lead={editing} onClose={() => setEditingId(null)} />;
  if (leads.length === 0) return <NoLeads />;

  const visible = filterLeads(leads, search, filter);
  const readyCount = leads.filter((lead) => missingContact(lead).length === 0).length;
  const incompleteCount = leads.length - readyCount;
  const hasActiveFilter = search.trim().length > 0 || filter !== "all";

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <h1>Leads</h1>
        <button
          type="button"
          className="btn min-h-10 px-4 text-sm"
          title={`Exports all ${leads.length} leads`}
          onClick={() => downloadCsv(leads)}
        >
          <Icon name="download" className="size-4" strokeWidth={2.2} />
          Export CSV
        </button>
      </div>

      {/* Oversized CRM numeral summary */}
      <div className="grid grid-cols-[1.25fr_1fr_1fr] gap-2.5 sm:gap-3">
        <div className="stat-hero flex flex-col justify-between p-4 sm:p-5">
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-0.5 text-[0.6875rem] font-bold tracking-[0.04em] text-[#dfe4d5] uppercase">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-lime-frame" />
            Total
          </span>
          <p className="numeral mt-3 text-[2.75rem] text-lime-frame sm:text-[3.5rem]">
            {leads.length}
          </p>
        </div>
        <div className="panel flex flex-col justify-between p-4 sm:p-5">
          <p className="text-[0.75rem] font-bold tracking-[0.02em] text-muted">Ready</p>
          <p className="numeral mt-3 text-[2.375rem] text-text sm:text-[3rem]">{readyCount}</p>
        </div>
        <div className="panel flex flex-col justify-between p-4 sm:p-5">
          <p className="text-[0.75rem] font-bold tracking-[0.02em] text-muted">Missing</p>
          <p
            className={`numeral mt-3 text-[2.375rem] sm:text-[3rem] ${
              incompleteCount > 0 ? "text-warning" : "text-text"
            }`}
          >
            {incompleteCount}
          </p>
        </div>
      </div>

      <div className="relative">
        <Icon
          name="search"
          className="pointer-events-none absolute top-1/2 left-4 size-4.5 -translate-y-1/2 text-muted"
          strokeWidth={2}
        />
        <input
          type="search"
          aria-label="Search leads"
          placeholder="Search name, company, email, or phone"
          className="field field-pill pr-11 pl-11"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {search && (
          <button
            type="button"
            className="icon-btn absolute top-1/2 right-1.5 size-9 -translate-y-1/2"
            aria-label="Clear search"
            onClick={() => setSearch("")}
          >
            <Icon name="x" className="size-4" />
          </button>
        )}
      </div>

      <div role="group" aria-label="Filter leads" className="flex flex-wrap gap-2">
        {FILTERS.map(({ value, label }) => {
          const count = filterLeads(leads, "", value).length;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
              className="group inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full border border-hairline bg-panel px-4 text-[0.875rem] font-semibold text-muted transition-[background-color,border-color,color,transform] duration-150 hover:border-border hover:text-text active:scale-[0.97] aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:font-extrabold aria-pressed:text-on-accent"
            >
              <span>{label}</span>
              <span className="rounded-full bg-pill px-2 py-0.5 text-[0.75rem] leading-none font-bold text-text tabular-nums group-aria-pressed:bg-chip-count-active group-aria-pressed:text-on-accent">
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {visible.length === 0 ? (
        <div role="status" className="panel flex flex-col items-center px-6 py-12 text-center">
          <span className="flex size-13 items-center justify-center rounded-full border border-hairline bg-panel-subtle text-muted">
            <Icon name="search" className="size-5.5" />
          </span>
          <h2 className="mt-4">No matching leads</h2>
          <p className="mt-1 max-w-[20rem] text-[0.9375rem] text-muted">
            {filter === "all"
              ? "Try another word or clear your search."
              : "Try another word or switch back to All leads."}
          </p>
          {hasActiveFilter && (
            <button
              type="button"
              className="btn mt-5 min-h-10 px-5 text-sm"
              onClick={() => {
                setSearch("");
                setFilter("all");
              }}
            >
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <>
          <p role="status" className="sr-only">
            {`${visible.length} of ${leads.length} leads shown`}
          </p>
          <ul className="space-y-3.5">
            {visible.map((lead) => (
              <LeadCard key={lead.id} lead={lead} onEdit={() => setEditingId(lead.id)} />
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
      <h1>Leads</h1>
      <div className="stat-hero flex flex-col items-center px-6 py-14 text-center">
        <p className="numeral text-[4.5rem] text-lime-frame">0</p>
        <h2 className="mt-3 text-[1.5rem] text-stat-hero-ink">No leads yet</h2>
        <p className="mt-2 max-w-[21rem] text-[0.9375rem] text-stat-hero-muted">
          Scan a business card or badge and the details will show up here, ready to call or email.
        </p>
        <a href="#/scan" className="btn btn-primary mt-7 min-h-13 px-7">
          <Icon name="aperture" className="size-5" strokeWidth={2.2} />
          Scan your first lead
        </a>
      </div>
    </div>
  );
}

function EditLead({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  return (
    <div className="fade space-y-5">
      <h1 className="wrap-anywhere">Edit {titleOf(lead)}</h1>
      {lead.thumbnail && (
        <img src={lead.thumbnail} alt={`Photo of ${titleOf(lead)}`} className="photo max-h-56" />
      )}
      <LeadForm
        initial={lead}
        submitLabel="Save changes"
        cancelLabel="Cancel"
        onSave={(fields) => {
          leadStore.update(lead.id, fields);
          onClose();
        }}
        onCancel={onClose}
      />
    </div>
  );
}

function LeadCard({ lead, onEdit }: { lead: Lead; onEdit: () => void }) {
  const title = titleOf(lead);
  const missing = missingContact(lead);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  return (
    <li
      className="panel panel-interactive space-y-3.5"
      onKeyDown={(event) => {
        if (event.key === "Escape" && confirmingDelete) setConfirmingDelete(false);
      }}
    >
      <div className="flex items-start gap-3.5">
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
        <div className="min-w-0 flex-1 wrap-anywhere">
          <h2 className="text-[1.1875rem]">{title}</h2>
          {lead.company && lead.company !== title && (
            <p className="mt-0.5 text-[0.875rem] font-medium text-muted">{lead.company}</p>
          )}
        </div>
        <div className="-mt-1 -mr-1.5 flex items-center gap-0.5">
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

      {confirmingDelete && (
        <div className="fade flex flex-wrap items-center justify-between gap-2 rounded-[18px] border border-danger/35 bg-danger/10 px-4 py-3 text-sm">
          <p className="font-bold text-text">Delete {title}?</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn min-h-9 px-3.5 text-xs"
              onClick={() => setConfirmingDelete(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger-solid min-h-9 px-3.5 text-xs"
              onClick={() => leadStore.remove(lead.id)}
            >
              Delete
            </button>
          </div>
        </div>
      )}

      {(lead.phone || lead.email || lead.website) && (
        <div className="space-y-0.5 rounded-[18px] border border-hairline bg-panel-subtle px-2.5 py-1.5">
          {lead.phone && (
            <ContactLine
              icon="phone"
              href={`tel:${lead.phone.replace(/[^+\d]/g, "")}`}
              copyValue={lead.phone}
            >
              {lead.phone}
            </ContactLine>
          )}
          {lead.email && (
            <ContactLine icon="mail" href={`mailto:${lead.email}`} copyValue={lead.email}>
              {lead.email}
            </ContactLine>
          )}
          {lead.website && <ContactLine icon="globe">{lead.website}</ContactLine>}
        </div>
      )}

      {lead.notes && (
        <p className="rounded-[18px] border border-hairline bg-input px-4 py-3 text-[0.875rem] leading-relaxed whitespace-pre-line wrap-anywhere text-body">
          {lead.notes}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        {missing.length === 0 ? (
          <span className="chip border-success/35 bg-success/12 text-success">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
            Ready to contact
          </span>
        ) : (
          missing.map((label) => (
            <span key={label} className="chip border-warning/35 bg-warning/12 text-warning">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
              {label}
            </span>
          ))
        )}
        <span className="ml-auto text-[0.8125rem] font-medium text-muted tabular-nums">
          Added {dateFormat.format(new Date(lead.createdAt))}
        </span>
      </div>
    </li>
  );
}

interface ContactLineProps {
  icon: IconName;
  href?: string;
  copyValue?: string;
  children: string;
}

function ContactLine({ icon, href, copyValue, children }: ContactLineProps) {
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
      {href ? (
        <a
          href={href}
          className="flex min-h-10 min-w-0 flex-1 items-center gap-2.5 px-1.5 text-[0.9rem] font-semibold wrap-anywhere text-text tabular-nums transition-colors hover:text-accent-text hover:underline"
        >
          <Icon name={icon} className="size-4 text-accent-text" strokeWidth={2.1} />
          <span className="min-w-0">{children}</span>
        </a>
      ) : (
        <p className="flex min-h-10 min-w-0 flex-1 items-center gap-2.5 px-1.5 text-[0.9rem] font-medium wrap-anywhere text-body">
          <Icon name={icon} className="size-4 text-muted" strokeWidth={2} />
          <span className="min-w-0">{children}</span>
        </p>
      )}
      {copyValue && (
        <button
          type="button"
          className="icon-btn size-9 shrink-0"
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
