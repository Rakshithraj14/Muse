import { useEffect } from "react";
import { AccountPanel } from "../components/AccountPanel";
import { Icon } from "../components/Icon";
import { EmptyState, LoadState } from "../components/team/shared";
import { SpaceSwitcher } from "../components/team/SpaceSwitcher";
import { TeamLeads } from "../components/team/TeamLeads";
import { TeamOverview } from "../components/team/TeamOverview";
import { TeamPeople } from "../components/team/TeamPeople";
import { PausedNotice, TeamOffer } from "../components/team/TeamTransfer";
import { isOfferedTo, roleIn } from "../core/team-leads";
import { useRoute } from "../route";
import { useSyncStatus } from "../sync";
import { selectSpace, team, useTeam } from "../team";

const TABS = [
  { id: "leads", label: "Leads", href: "#/team" },
  { id: "overview", label: "Overview", href: "#/team?tab=overview" },
  { id: "people", label: "People", href: "#/team?tab=people" },
] as const;

export function TeamView() {
  const status = useTeam();
  const user = useSyncStatus()?.user ?? null;
  const { options } = useRoute();
  const activeId = status?.active?.id;
  const lost = status?.lostAccessTo;

  useEffect(() => {
    if (activeId) void team!.loadLeads();
  }, [activeId]);

  // Such as from a person far down the overview to their leads.
  const address = options.toString();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [address]);

  if (!user) {
    return (
      <div className="mx-auto max-w-[44rem] space-y-5">
        <h1>Team</h1>
        <p className="text-[0.9375rem]">Sign in to see your team.</p>
        <AccountPanel />
      </div>
    );
  }
  if (lost) {
    return (
      <div className="mx-auto max-w-[44rem] space-y-5">
        <SpaceSwitcher />
        <EmptyState
          icon="lock"
          title={`You are no longer in ${lost}`}
          body="Its leads are not shown here any more. Your own leads are all still in your personal space. Ask the team for a new invite if this is a mistake."
          isAlert
        >
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              selectSpace(null);
              window.location.hash = "#/leads";
            }}
          >
            Go to my leads
          </button>
        </EmptyState>
      </div>
    );
  }
  if (!status && team?.getStatus().phase === "ready") {
    return (
      <EmptyState icon="users" title="Teams are not available yet" body="Your leads are in your personal space.">
        <a href="#/leads" className="btn">
          Go to my leads
        </a>
      </EmptyState>
    );
  }
  if (!status?.active) {
    return (
      <div className="mx-auto max-w-[44rem] space-y-5">
        <SpaceSwitcher />
        <h1>Team</h1>
        {/* Opened from a bookmark. Not switched by itself, as that would also share the next scans. */}
        {status?.workspaces?.length ? (
          <EmptyState icon="users" title="Open a team" body="You are in your personal space. New scans go to the team you open.">
            {status.workspaces.map(({ id, name }) => (
              <button key={id} type="button" className="btn btn-primary" onClick={() => selectSpace(id)}>
                {name}
              </button>
            ))}
          </EmptyState>
        ) : status?.workspaces ? (
          <EmptyState
            icon="users"
            title="You are not in a team yet"
            body="Open the space menu above to create one or to accept an invite."
          />
        ) : (
          <LoadState phase={team?.getStatus().phase ?? "ready"} what="team leads" onRetry={() => void team?.refresh()} />
        )}
      </div>
    );
  }

  const { workspace } = status;
  const isOwner = Boolean(workspace && roleIn(workspace, user.id) === "owner");
  const tabs = TABS.filter(({ id }) => id !== "overview" || isOwner);
  const current = tabs.find(({ id }) => id === options.get("tab")) ?? tabs[0]!;
  const by = options.get("by") ?? "";

  return (
    <div className="space-y-5">
      <div className="space-y-4">
        <SpaceSwitcher />
        <div className="flex items-baseline gap-4 sm:gap-5">
          {tabs.map(({ id, label, href }) =>
            id === current.id ? (
              <h1 key={id} className="max-[430px]:text-[1.75rem]">
                {label}
              </h1>
            ) : (
              <a
                key={id}
                href={href}
                className="-my-1.5 rounded-lg py-1.5 font-heading text-[2rem] leading-[1.06] font-extrabold tracking-[-0.03em] text-muted transition-colors duration-150 hover:text-text max-[430px]:text-[1.75rem] sm:text-[2.25rem]"
              >
                {label}
              </a>
            ),
          )}
        </div>
      </div>

      {status.isPaused && <PausedNotice workspace={workspace} name={status.active.name} isOwner={isOwner} />}
      {workspace?.transfer && isOfferedTo(workspace, user.id) && (
        <TeamOffer key={workspace.id} workspace={workspace} expiresAt={workspace.transfer.expiresAt} />
      )}

      {status.notice && (
        <div role="status" className="flex items-center gap-3 rounded-[22px] border border-warning/40 bg-warning/8 py-2 pr-2 pl-4">
          <p className="min-w-0 flex-1 text-[0.875rem] font-semibold text-text">{status.notice}</p>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => team!.dismissNotice()}>
            <Icon name="x" className="size-4" />
          </button>
        </div>
      )}

      <div key={`${status.active.id}/${current.id}/${by}`} className="fade">
        {current.id === "leads" && <TeamLeads status={status} userId={user.id} isOwner={isOwner} scannedBy={by} />}
        {current.id === "overview" && <TeamOverview status={status} userId={user.id} />}
        {current.id === "people" && <TeamPeople status={status} userId={user.id} />}
      </div>
    </div>
  );
}
