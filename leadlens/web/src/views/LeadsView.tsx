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

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <h1>Leads</h1>
        <button
          type="button"
          className="btn"
          title={`Exports all ${leads.length} leads`}
          onClick={() => downloadCsv(leads)}
        >
          <Icon name="download" />
          Export CSV
        </button>
      </div>

      <div className="relative">
        <Icon
          name="search"
          className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted"
        />
        <input
          type="search"
          aria-label="Search leads"
          placeholder="Search your leads"
          className="field pl-11"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      <div role="group" aria-label="Filter leads" className="flex flex-wrap gap-2">
        {FILTERS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
            className="min-h-11 cursor-pointer rounded-full border border-border px-4 text-[0.9375rem] font-medium text-muted tabular-nums transition-colors hover:text-text aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:font-bold aria-pressed:text-on-accent"
          >
            {label} {filterLeads(leads, "", value).length}
          </button>
        ))}
      </div>

      <p role="status" className={visible.length > 0 ? "sr-only" : "py-8 text-center text-muted"}>
        {visible.length > 0
          ? `${visible.length} of ${leads.length} leads shown`
          : filter === "all"
            ? "No leads match your search. Try another word."
            : "No leads match. Try another word or choose All."}
      </p>
      <ul className="space-y-3">
        {visible.map((lead) => (
          <LeadCard key={lead.id} lead={lead} onEdit={() => setEditingId(lead.id)} />
        ))}
      </ul>
    </div>
  );
}

function NoLeads() {
  return (
    <div className="space-y-5">
      <h1>Leads</h1>
      <div className="panel flex flex-col items-center px-6 py-14 text-center">
        <span className="flex size-16 items-center justify-center rounded-full bg-pill text-accent-text">
          <Icon name="aperture" className="size-7" />
        </span>
        <h2 className="mt-5">No leads yet</h2>
        <p className="mt-1.5 max-w-[22rem]">
          Scan a business card and the contact details will show up here, ready to call or email.
        </p>
        <a href="#/scan" className="btn btn-primary mt-6 px-6">
          Scan a card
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
        <img src={lead.thumbnail} alt={`Card of ${titleOf(lead)}`} className="photo max-h-64" />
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

  function remove() {
    if (window.confirm(`Delete ${title}? This cannot be undone.`)) leadStore.remove(lead.id);
  }

  return (
    <li className="panel">
      <div className="flex items-start gap-3">
        {lead.thumbnail && (
          <img
            src={lead.thumbnail}
            alt={`Card of ${title}`}
            className="mt-0.5 h-12 w-16 shrink-0 rounded-md border border-hairline object-cover"
          />
        )}
        <div className="min-w-0 flex-1 wrap-anywhere">
          <h2>{title}</h2>
          {lead.company && lead.company !== title && <p className="text-muted">{lead.company}</p>}
        </div>
        <div className="-mt-2 -mr-2 flex">
          <button
            type="button"
            id={`edit-${lead.id}`}
            className="icon-btn"
            aria-label={`Edit ${title}`}
            title="Edit"
            onClick={onEdit}
          >
            <Icon name="pencil" />
          </button>
          <button
            type="button"
            className="icon-btn hover:text-danger"
            aria-label={`Delete ${title}`}
            title="Delete"
            onClick={remove}
          >
            <Icon name="trash" />
          </button>
        </div>
      </div>

      <div className="mt-2">
        {lead.phone && (
          <ContactLine icon="phone" href={`tel:${lead.phone.replace(/[^+\d]/g, "")}`}>
            {lead.phone}
          </ContactLine>
        )}
        {lead.email && (
          <ContactLine icon="mail" href={`mailto:${lead.email}`}>
            {lead.email}
          </ContactLine>
        )}
        {lead.website && <ContactLine icon="globe">{lead.website}</ContactLine>}
      </div>
      {lead.notes && <p className="mt-2 whitespace-pre-line wrap-anywhere">{lead.notes}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {missing.length === 0 ? (
          <span className="chip border-success/40 bg-success/10 text-success">Ready to contact</span>
        ) : (
          missing.map((label) => (
            <span key={label} className="chip border-warning/40 bg-warning/10 text-warning">
              {label}
            </span>
          ))
        )}
        <span className="ml-auto text-sm text-muted">
          Added {dateFormat.format(new Date(lead.createdAt))}
        </span>
      </div>
    </li>
  );
}

interface ContactLineProps {
  icon: IconName;
  href?: string;
  children: string;
}

function ContactLine({ icon, href, children }: ContactLineProps) {
  const className = "flex min-h-11 items-center gap-2.5 wrap-anywhere";
  const content = (
    <>
      <Icon name={icon} className="size-[1.125rem] text-muted" />
      <span className="min-w-0">{children}</span>
    </>
  );
  return href ? (
    <a href={href} className={`${className} font-medium text-accent-text hover:underline`}>
      {content}
    </a>
  ) : (
    <p className={className}>{content}</p>
  );
}
