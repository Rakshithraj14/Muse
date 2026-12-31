import type { WorkspaceInvitation } from "@leadlens/shared";
import { useId, useState, type FormEvent } from "react";
import { createId } from "../../core/local-list";
import { ROLE_LABELS, roleIn } from "../../core/team-leads";
import type { TeamStatus } from "../../core/team-store";
import { useLeads } from "../../leads";
import { useSyncStatus } from "../../sync";
import { selectSpace, team, useTeam } from "../../team";
import { Icon } from "../Icon";
import { Sheet } from "../Sheet";
import { Avatar, endsText, ErrorText, useAction } from "./shared";

interface SpaceSwitcherProps {
  /** Said before the name, such as "Saving to". */
  prefix?: string;
  /** Stays on the page after switching, instead of opening the leads of that space. */
  stays?: boolean;
}

/** Which leads are shown and where scans go: the personal space or a team. */
export function SpaceSwitcher({ prefix, stays = false }: SpaceSwitcherProps) {
  const status = useTeam();
  const [open, setOpen] = useState(false);
  if (!status) return null;
  const { active } = status;
  const invitations = status.invitations.filter(({ expired }) => !expired);

  function close(next?: string | null) {
    setOpen(false);
    if (next === undefined) return;
    selectSpace(next);
    if (!stays) window.location.hash = next ? "#/team" : "#/leads";
  }

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`${prefix ? `${prefix} ` : "Space: "}${active?.name ?? "Personal"}. Change${
          invitations.length > 0 ? `, ${invitations.length} open invites` : ""
        }`}
        className="inline-flex min-h-11 max-w-full cursor-pointer items-center gap-2.5 rounded-full border border-hairline bg-panel py-1.5 pr-4 pl-1.5 text-[0.875rem] font-bold text-text transition-[background-color,border-color,transform] duration-150 hover:border-border hover:bg-pill active:scale-[0.98]"
        onClick={() => setOpen(true)}
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent">
          <Icon name={active ? "users" : "smartphone"} className="size-4" strokeWidth={2.2} />
        </span>
        <span className="min-w-0 truncate">
          {prefix && <span className="font-medium text-muted">{prefix} </span>}
          {active?.name ?? "Personal"}
        </span>
        {invitations.length > 0 && (
          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-[0.6875rem] font-extrabold text-on-accent tabular-nums">
            {invitations.length}
          </span>
        )}
        <Icon name="chevronDown" className="size-3.5 text-muted" strokeWidth={2.4} />
      </button>
      {open && <SpacesSheet status={status} onClose={close} />}
    </>
  );
}

function SpacesSheet({ status, onClose }: { status: TeamStatus; onClose: (next?: string | null) => void }) {
  const [creating, setCreating] = useState(false);
  const leadCount = useLeads().length;
  const userId = useSyncStatus()?.user?.id;
  const { active, invitations, phase } = status;

  if (creating) return <CreateTeam onCancel={() => setCreating(false)} onDone={(id) => onClose(id)} />;
  return (
    <Sheet title="Switch space" description="New scans go to the space you choose." onClose={() => onClose()}>
      <ul className="space-y-2">
        <Space
          name="Personal"
          detail={`${leadCount} ${leadCount === 1 ? "lead" : "leads"} on this device`}
          isActive={!active}
          onSelect={() => onClose(null)}
        />
        {status.workspaces?.map((workspace) => (
          <Space
            key={workspace.id}
            name={workspace.name}
            detail={`${workspace.memberCount} ${workspace.memberCount === 1 ? "person" : "people"}, you are ${ROLE_LABELS[
              roleIn(workspace, userId)
            ].toLowerCase()}`}
            isTeam
            isActive={active?.id === workspace.id}
            onSelect={() => onClose(workspace.id)}
          />
        ))}
        {!status.workspaces && active && (
          <Space name={active.name} detail="Not loaded yet" isTeam isActive onSelect={() => onClose(active.id)} />
        )}
      </ul>
      {(phase === "offline" || phase === "failed") && (
        <p role="status" className="text-[0.875rem] font-medium text-muted">
          {phase === "offline" ? "You are offline, so new invites are not shown." : "The server has a problem, so this list may be out of date."}
        </p>
      )}
      {invitations.length > 0 && (
        <section className="space-y-2">
          <h3 className="label">Invites for you</h3>
          <ul className="space-y-2">
            {invitations.map((invitation) => (
              <InvitationRow key={invitation.workspaceId} invitation={invitation} onJoined={() => onClose(invitation.workspaceId)} />
            ))}
          </ul>
        </section>
      )}
      <button type="button" className="btn w-full" onClick={() => setCreating(true)}>
        <Icon name="plus" className="size-4.5" strokeWidth={2.4} />
        New team
      </button>
    </Sheet>
  );
}

interface SpaceProps {
  name: string;
  detail: string;
  isTeam?: boolean;
  isActive: boolean;
  onSelect: () => void;
}

function Space({ name, detail, isTeam = false, isActive, onSelect }: SpaceProps) {
  return (
    <li>
      <button
        type="button"
        aria-current={isActive || undefined}
        className="flex min-h-16 w-full cursor-pointer items-center gap-3.5 rounded-[18px] border border-hairline bg-panel-subtle px-3.5 py-2.5 text-left transition-[background-color,border-color,transform] duration-150 hover:border-border hover:bg-pill active:scale-[0.985] aria-current:border-accent-text aria-current:bg-accent-soft"
        onClick={onSelect}
      >
        {isTeam ? (
          <Avatar name={name} />
        ) : (
          <span className="avatar-tile size-11">
            <Icon name="smartphone" className="size-5" strokeWidth={2} />
          </span>
        )}
        <span className="min-w-0 flex-1 wrap-anywhere">
          <span className="block font-heading text-[1.0625rem] leading-tight font-extrabold text-text">{name}</span>
          <span className="mt-0.5 block text-[0.8125rem] font-medium text-muted">{detail}</span>
        </span>
        {isActive && <Icon name="check" className="size-5 text-accent-text" strokeWidth={2.5} />}
      </button>
    </li>
  );
}

function InvitationRow({ invitation, onJoined }: { invitation: WorkspaceInvitation; onJoined: () => void }) {
  const { isBusy, error, run } = useAction();
  return (
    <li className="space-y-2 rounded-[18px] border border-accent-text/40 bg-accent-soft px-3.5 py-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1 wrap-anywhere">
          <p className="font-heading text-[1.0625rem] leading-tight font-extrabold text-text">{invitation.workspaceName}</p>
          <p className="mt-0.5 text-[0.8125rem] font-medium text-body">
            From {invitation.invitedBy}. {endsText(invitation)}.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary min-h-11 px-4 text-sm"
          disabled={isBusy}
          onClick={async () => {
            if (await run(() => team!.acceptInvitation(invitation.workspaceId))) onJoined();
          }}
        >
          {isBusy ? "Joining" : "Join"}
        </button>
      </div>
      <ErrorText>{error}</ErrorText>
    </li>
  );
}

function CreateTeam({ onCancel, onDone }: { onCancel: () => void; onDone: (id: string) => void }) {
  const id = useId();
  // The same for every try, so that a lost answer does not make two teams.
  const [teamId] = useState(createId);
  const [name, setName] = useState("");
  const { isBusy, error, setError, run } = useAction();
  const needsPlan = error.includes("Team plan");

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setError("Enter a name for the team");
      document.getElementById(`${id}-name`)?.focus();
      return;
    }
    if (await run(() => team!.create(teamId, name.trim()))) onDone(teamId);
  }

  return (
    <Sheet title="New team" description="Everyone in it sees the leads you share with each other." onClose={onCancel}>
      <form noValidate className="space-y-4" onSubmit={create}>
        <div>
          <label htmlFor={`${id}-name`} className="label">
            Team name
          </label>
          <input
            id={`${id}-name`}
            className="field mt-1.5"
            autoFocus
            autoComplete="organization"
            maxLength={120}
            placeholder="Northline sales"
            aria-invalid={Boolean(error) && !needsPlan}
            aria-describedby={error ? `${id}-error` : undefined}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setError("");
            }}
          />
        </div>
        {needsPlan ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] border border-warning/40 bg-warning/8 px-4 py-3">
            <p className="min-w-0 flex-1 basis-48 text-[0.875rem] font-semibold text-text">
              Creating a team needs the Team plan. Joining one is free.
            </p>
            <a href="#/plans" className="btn min-h-11 px-4 text-sm">
              View plans
            </a>
          </div>
        ) : (
          <ErrorText id={`${id}-error`}>{error}</ErrorText>
        )}
        <div className="flex gap-3">
          <button type="submit" className="btn btn-primary flex-1" disabled={isBusy}>
            {isBusy ? "Creating" : "Create team"}
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </Sheet>
  );
}
