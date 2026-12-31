import type { Lead } from "@leadlens/shared";
import { downloadCsv, leadStore, useLeads } from "../leads";

export function LeadsView() {
  const leads = useLeads();

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Leads ({leads.length})</h1>
        <button
          type="button"
          className="btn"
          disabled={leads.length === 0}
          onClick={() => downloadCsv(leads)}
        >
          Export CSV
        </button>
      </div>
      {leads.length === 0 ? (
        <p className="text-muted">
          No leads yet. <a href="#/scan" className="text-accent underline">Add your first one</a>.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
          {leads.map((lead) => (
            <LeadRow key={lead.id} lead={lead} />
          ))}
        </ul>
      )}
    </div>
  );
}

function LeadRow({ lead }: { lead: Lead }) {
  const title = lead.name || lead.company || lead.email || lead.phone || lead.website;

  function remove() {
    if (window.confirm(`Delete ${title}? This cannot be undone.`)) leadStore.remove(lead.id);
  }

  return (
    <li className="flex items-start justify-between gap-3 p-4">
      <div className="min-w-0 space-y-1 wrap-anywhere">
        <h2 className="font-semibold">{title}</h2>
        {lead.company && lead.company !== title && <p className="text-muted">{lead.company}</p>}
        {lead.phone && (
          <p>
            <a className="text-accent underline" href={`tel:${lead.phone.replace(/[^+\d]/g, "")}`}>
              {lead.phone}
            </a>
          </p>
        )}
        {lead.email && (
          <p>
            <a className="text-accent underline" href={`mailto:${lead.email}`}>
              {lead.email}
            </a>
          </p>
        )}
        {lead.website && <p>{lead.website}</p>}
        {lead.notes && <p className="whitespace-pre-line text-muted">{lead.notes}</p>}
      </div>
      <button
        type="button"
        className="btn btn-danger shrink-0"
        aria-label={`Delete ${title}`}
        onClick={remove}
      >
        Delete
      </button>
    </li>
  );
}
