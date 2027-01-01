import type { LeadVoiceNote } from "@leadlens/shared";
import { joinVoiceNotes } from "@leadlens/shared/schemas";
import { useState } from "react";
import { CONTACT_KEYS } from "../../core/lead-fields";
import { STATUS_LABELS } from "../../core/lead-status";
import {
  choicesFor,
  leadKey,
  MAX_NOTES,
  proposeMerge,
  type ContactKey,
  type DuplicateGroup,
} from "../../core/team-leads";
import { titleOf } from "../../leads";
import { team } from "../../team";
import { Icon } from "../Icon";
import { Sheet } from "../Sheet";
import { Avatar, ErrorText, shortDate, useAction } from "./shared";

const LABELS: Record<ContactKey, string> = {
  name: "Name",
  phone: "Phone",
  email: "Email",
  company: "Company",
  website: "Website",
};

interface MergeSheetProps {
  groups: DuplicateGroup[];
  memberIds: readonly string[];
  onClose: () => void;
}

/** Goes through the duplicates one after the other, until none are left. */
export function MergeSheet({ groups, memberIds, onClose }: MergeSheetProps) {
  const group = groups[0];
  if (!group) {
    return (
      <Sheet title="All sorted" description="No contact is in the team twice." onClose={onClose}>
        <button type="button" className="btn btn-primary w-full" onClick={onClose}>
          Done
        </button>
      </Sheet>
    );
  }
  const shared = group.matches.length === 2 ? "the same phone and email" : group.matches[0] === "phone" ? "a phone number" : "an email";
  return (
    <Sheet
      wide
      title="Same person?"
      description={`These leads have ${shared}${group.matches.length === 2 ? "" : " in common"}.${groups.length > 1 ? ` ${groups.length} to check.` : ""}`}
      onClose={onClose}
    >
      <MergeForm key={group.key} group={group} memberIds={memberIds} />
    </Sheet>
  );
}

function MergeForm({ group, memberIds }: { group: DuplicateGroup; memberIds: readonly string[] }) {
  // The kept lead syncs to who scanned it, so it cannot be one of somebody who has left.
  const canKeep = (lead: DuplicateGroup["leads"][number]) => memberIds.includes(lead.scannedBy ?? "");
  const [keepKey, setKeepKey] = useState<string | null>(null);
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState<Partial<Record<ContactKey, string>>>({});
  const { isBusy, error, setError, run } = useAction();

  const keep = group.leads.find((lead) => leadKey(lead) === keepKey) ?? group.leads.find(canKeep) ?? group.leads[0]!;
  const others = group.leads.filter((lead) => lead !== keep && !leftOut.has(leadKey(lead)));
  const included = [keep, ...others];
  const proposal = proposeMerge(keep, others);
  const choices = Object.fromEntries(CONTACT_KEYS.map((key) => [key, choicesFor(included, key)])) as Record<ContactKey, string[]>;
  // A picked value goes when its lead is left out.
  const valueOf = (key: ContactKey) => choices[key].find((value) => value === picked[key]) ?? proposal[key];
  const fields = { ...proposal, ...Object.fromEntries(CONTACT_KEYS.map((key) => [key, valueOf(key)])) };
  // The API joins them. They go to who scanned the kept lead, so the owner should see them first.
  const joined = included.reduce<LeadVoiceNote[] | null>((all, lead) => joinVoiceNotes(all, lead.voiceNotes), null);
  const voiceNotes = joined?.map(({ label, text }) => (label ? `${label}: ${text}` : text)).join("\n");
  const otherPeople = [...new Set(others.filter(({ scannedBy }) => scannedBy !== keep.scannedBy).map((lead) => lead.scannedByName))];

  function merge() {
    if (fields.notes.length > MAX_NOTES) {
      return setError("The notes of these leads are too long to combine. Shorten one of them first.");
    }
    const ref = (lead: typeof keep) => ({ scannedBy: lead.scannedBy!, id: lead.id, version: lead.version });
    void run(() => team!.merge({ keep: ref(keep), duplicates: others.map(ref), fields }));
  }

  function keepApart() {
    try {
      team!.keepApart(group.key);
    } catch {
      setError("This could not be saved. Browser storage may be full or blocked.");
    }
  }

  return (
    <div className="fade space-y-5">
      <fieldset className="space-y-2">
        <legend className="label mb-2">Keep this one</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {group.leads.map((lead) => {
            const key = leadKey(lead);
            const isOut = leftOut.has(key);
            return (
              <div
                key={key}
                className={`rounded-[18px] border border-hairline bg-panel-subtle transition-colors has-checked:border-accent-text has-checked:bg-accent-soft has-focus-visible:outline-2 has-focus-visible:outline-accent-text ${isOut ? "opacity-60" : ""}`}
              >
                <label className="flex cursor-pointer items-start gap-3 p-3.5">
                  <input
                    type="radio"
                    name="keep"
                    className="sr-only"
                    checked={lead === keep}
                    disabled={isOut || !canKeep(lead)}
                    onChange={() => setKeepKey(key)}
                  />
                  <Avatar name={titleOf(lead)} />
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    <span className="block font-heading text-[1.0625rem] leading-tight font-extrabold text-text">{titleOf(lead)}</span>
                    {lead.company && lead.company !== titleOf(lead) && (
                      <span className="mt-0.5 block text-[0.8125rem] font-medium text-body">{lead.company}</span>
                    )}
                    <span className="mt-1 block text-[0.8125rem] font-medium text-muted">
                      {lead.scannedByName}, {shortDate(lead.createdAt)}
                      {!canKeep(lead) && ". Has left the team"}
                    </span>
                  </span>
                  {lead === keep && <Icon name="check" className="size-5 text-accent-text" strokeWidth={2.5} />}
                </label>
                {group.leads.length > 2 && lead !== keep && (
                  <label className="flex min-h-11 cursor-pointer items-center gap-2.5 border-t border-hairline px-3.5 text-[0.8125rem] font-semibold text-body">
                    <input
                      type="checkbox"
                      className="size-4.5 accent-accent"
                      checked={!isOut}
                      onChange={() => {
                        const next = new Set(leftOut);
                        if (!next.delete(key)) next.add(key);
                        setLeftOut(next);
                      }}
                    />
                    Include in this merge
                  </label>
                )}
              </div>
            );
          })}
        </div>
      </fieldset>

      <div className="space-y-3">
        <h3 className="label">After merging</h3>
        <div className="divide-y divide-hairline rounded-[18px] border border-hairline bg-input px-4">
          {CONTACT_KEYS.filter((key) => choices[key].length > 0).map((key) =>
            choices[key].length === 1 ? (
              <Line key={key} label={LABELS[key]}>
                {choices[key][0]!}
              </Line>
            ) : (
              // Not a fieldset, whose legend browsers place on the border.
              <div key={key} role="radiogroup" aria-label={LABELS[key]} className="py-3 sm:grid sm:grid-cols-[6.5rem_1fr] sm:gap-3">
                <p aria-hidden="true" className="text-[0.8125rem] font-medium text-muted sm:pt-3">
                  {LABELS[key]}
                </p>
                <div className="mt-2 flex flex-wrap gap-2 sm:mt-0">
                  {choices[key].map((value) => (
                    <label
                      key={value}
                      className="flex min-h-11 cursor-pointer items-center rounded-full border border-border bg-panel px-4 py-2 text-[0.875rem] leading-tight font-semibold wrap-anywhere text-text transition-colors hover:border-muted has-checked:border-accent has-checked:bg-accent has-checked:font-bold has-checked:text-on-accent has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent-text"
                    >
                      <input
                        type="radio"
                        name={key}
                        className="sr-only"
                        checked={value === valueOf(key)}
                        onChange={() => setPicked({ ...picked, [key]: value })}
                      />
                      {value}
                    </label>
                  ))}
                </div>
              </div>
            ),
          )}
          <Line label="Status">{STATUS_LABELS[fields.status]}</Line>
          {fields.notes && <Line label="Notes">{fields.notes}</Line>}
          {voiceNotes && <Line label="Voice notes">{voiceNotes}</Line>}
        </div>
      </div>

      <p className="text-[0.8125rem] leading-relaxed text-muted">
        The team sees one lead.{" "}
        {otherPeople.length > 0
          ? `${otherPeople.join(" and ")} ${otherPeople.length === 1 ? "keeps a personal copy" : "keep personal copies"} and credit for the scan.`
          : "The other copy stays in the personal leads of who scanned it."}
      </p>
      {!canKeep(keep) && (
        <p className="text-[0.875rem] font-semibold text-warning">
          Everyone who scanned this contact has left the team, so these leads cannot be merged.
        </p>
      )}
      <ErrorText>{error}</ErrorText>
      <div className="flex flex-wrap gap-2.5">
        <button type="button" className="btn btn-primary flex-1" disabled={isBusy || others.length === 0 || !canKeep(keep)} onClick={merge}>
          <Icon name="merge" className="size-4.5" strokeWidth={2.2} />
          {isBusy ? "Merging" : `Merge ${included.length} leads`}
        </button>
        <button type="button" className="btn max-[380px]:w-full" disabled={isBusy} onClick={keepApart}>
          Different people
        </button>
      </div>
    </div>
  );
}

function Line({ label, children }: { label: string; children: string }) {
  return (
    <div className="gap-3 py-3 sm:grid sm:grid-cols-[6.5rem_1fr]">
      <p className="text-[0.8125rem] font-medium text-muted">{label}</p>
      <p className="max-h-40 overflow-y-auto text-[0.9375rem] font-semibold whitespace-pre-line wrap-anywhere text-text max-sm:mt-0.5">{children}</p>
    </div>
  );
}
