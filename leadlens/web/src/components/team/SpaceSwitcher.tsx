import type { WorkspaceInvitation } from "@leadlens/shared";
import { useId, useState, type FormEvent } from "react";
import { createId } from "../../core/local-list";
import { isOfferedTo, ROLE_LABELS, roleIn } from "../../core/team-leads";
import { isPaused, type TeamStatus } from "../../core/team-store";
import { useLeads } from "../../leads";
import { useSyncStatus } from "../../sync";
import { selectSpace, team, useScanTeam, useTeam } from "../../team";
import { Icon } from "../Icon";
import { Sheet } from "../Sheet";
import { UpgradeNotice } from "../UpgradeNotice";
import { Avatar, endsText, ErrorText, useAction } from "./shared";

interface SpaceSwitcherProps {
  /** Said before the name, such as "Saving to". */
  prefix?: string;
  /** Stays on the page after switching, instead of opening the leads of that space. */
  stays?: boolean;
  /** On the personal pages, whichever space scans go to. */
  showsPersonal?: boolean;
}

/** Which leads are shown and where scans go: the personal space or a team. */
export function SpaceSwitcher({ prefix, stays = false, showsPersonal = false }: SpaceSwitcherProps) {
  const status = useTeam();
  const userId = useSyncStatus()?.user?.id;
  const [open, setOpen] = useState(false);
  const destination = useScanTeam();
  if (!status) {
    // The session has run out. Scans are still noted for the team, unless the user says otherwise.
    if (!destination) return null;
    if (!prefix) return <ScansGoTo name={destination.name} />;
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border border-hairline bg-panel px-4 text-[0.875rem] font-bold text-text">
          <Icon name="users" className="size-4 text-accent-text" strokeWidth={2.2} />
          <span className="min-w-0 truncate">
            <span className="font-medium text-muted">{prefix} </span>
            {destination.name}
          </span>
        </p>
        <button type="button" className="btn min-h-11 px-4 text-sm" onClick={() => selectSpace(null)}>
          Save to Personal instead
        </button>
      </div>
    );
  }
  // A paused team takes no scans, so where they go is the personal space.
  const isSkipped = Boolean(prefix) && status.isPaused;
  const active = showsPersonal || isSkipped ? null : status.active;
  const news =
    status.invitations.filter(({ expired }) => !expired).length +
    (status.workspaces?.filter((workspace) => isOfferedTo(workspace, userId)).length ?? 0);

  function close(next?: string | null) {
    setOpen(false);
    if (next === undefined) return;
    selectSpace(next);
    if (!stays) window.location.hash = next ? "#/team" : "#/leads";
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`${prefix ? `${prefix} ` : "Space: "}${active?.name ?? "Personal"}. Change${
          news > 0 ? `, ${news} open ${news === 1 ? "invite or offer" : "invites or offers"}` : ""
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
        {news > 0 && (
          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-[0.6875rem] font-extrabold text-on-accent tabular-nums">
            {news}
          </span>
        )}
        <Icon name="chevronDown" className="size-3.5 text-muted" strokeWidth={2.4} />
      </button>
      {showsPersonal && destination && <ScansGoTo name={destination.name} />}
      {isSkipped && status.active && (
        <p className="min-w-0 text-[0.8125rem] font-medium wrap-anywhere text-muted">
          <span className="font-bold text-text">{status.active.name}</span> is read-only right now
        </p>
      )}
      {open && <SpacesSheet status={status} active={active} onClose={close} />}
    </div>
  );
}

/** On the personal pages while a team is selected, so that nobody shares a scan by mistake. */
function ScansGoTo({ name }: { name: string }) {
  return (
    <p className="min-w-0 text-[0.8125rem] font-medium wrap-anywhere text-muted">
      New scans go to <span className="font-bold text-text">{name}</span>
    </p>
  );
}

interface SpacesSheetProps {
  status: TeamStatus;
  /** The space on screen. */
  active: TeamStatus["active"];
  onClose: (next?: string | null) => void;
}

function SpacesSheet({ status, active, onClose }: SpacesSheetProps) {
  const [creating, setCreating] = useState(false);
  const leadCount = useLeads().length;
  const userId = useSyncStatus()?.user?.id;
  const { invitations, phase } = status;

  if (creating) return <CreateTeam onCancel={() => setCreating(false)} onDone={(id) => onClose(id)} />;
  return (
    <Sheet
      title="Switch space"
      description={
        !active && status.active && status.isPaused
          ? `${status.active.name} is read-only, so new scans go to your personal space.`
          : !active && status.active
          ? `You see your personal leads, but new scans go to ${status.active.name}. Choose Personal to keep them to yourself.`
          : "New scans go to the space you choose."
      }
      onClose={() => onClose()}
    >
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
            ].toLowerCase()}${isPaused(workspace) ? ". Read-only" : ""}`}
            news={isOfferedTo(workspace, userId) ? "You are asked to take it over" : ""}
            isTeam
            isActive={active?.id === workspace.id}
            onSelect={() => onClose(workspace.id)}
          />
        ))}
        {!status.workspaces && status.active && (
          <Space
            name={status.active.name}
            detail="Not loaded yet"
            isTeam
            isActive={Boolean(active)}
            onSelect={() => onClose(status.active!.id)}
          />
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
  /** Something that waits for the user there. */
  news?: string;
  isActive: boolean;
  onSelect: () => void;
}

function Space({ name, detail, isTeam = false, news = "", isActive, onSelect }: SpaceProps) {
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
          {news && <span className="mt-0.5 block text-[0.8125rem] font-bold text-accent-text">{news}</span>}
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
  const { isBusy, error, needsPlan, setError, run } = useAction();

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
          <UpgradeNotice isAlert>Creating a team needs the Team plan. Joining one is free.</UpgradeNotice>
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
