import type { WorkspaceInvitation } from "@leadlens/shared";
import { useEffect, useState } from "react";
import { SignIn } from "../components/AccountPanel";
import { Icon } from "../components/Icon";
import { EmptyState, endsText, ErrorText, initialsOf, useAction } from "../components/team/shared";
import { readInvitation, ROLE_LABELS, type Invitation } from "../core/team-leads";
import { teamErrorText } from "../core/team-store";
import { ApiError } from "../core/sync/api-client";
import { useRoute } from "../route";
import { useSyncStatus } from "../sync";
import { selectSpace, team, useTeam } from "../team";

/** Opened from an invite link. */
export function JoinView() {
  const account = useSyncStatus();
  const invitation = readInvitation(useRoute().options);

  if (!account || !team) {
    return (
      <EmptyState icon="lock" title="Teams are not available" body="Accounts are switched off in this version of LeadLens." isAlert>
        <a href="#/" className="btn">
          Go to LeadLens
        </a>
      </EmptyState>
    );
  }
  if (!invitation) {
    return (
      <EmptyState
        icon="link"
        title="This link is not complete"
        body="Part of it may have been cut off. Copy the whole link again, or ask for a new one."
        isAlert
      />
    );
  }
  if (!account.user) {
    return (
      <div className="space-y-5">
        <div className="space-y-2">
          <h1>You are invited to a team</h1>
          <p className="text-[0.9375rem]">
            {invitation.kind === "team"
              ? "Sign in with the Google account the invite was made for."
              : "Sign in with Google to see who invited you."}
          </p>
        </div>
        <div className="panel space-y-4">
          <SignIn status={account} />
        </div>
      </div>
    );
  }
  return <Accept key={JSON.stringify(invitation)} invitation={invitation} email={account.user.email} />;
}

type Found =
  | { state: "loading" }
  | { state: "found"; details: WorkspaceInvitation }
  | { state: "missing" }
  | { state: "error"; message: string; isFinal: boolean };

function Accept({ invitation, email }: { invitation: Invitation; email: string }) {
  const status = useTeam();
  const [found, setFound] = useState<Found>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const { isBusy, error, run } = useAction();

  useEffect(() => {
    let isShown = true;
    setFound({ state: "loading" });
    readDetails(invitation).then(
      (details) => isShown && setFound(details ? { state: "found", details } : { state: "missing" }),
      (failure: unknown) =>
        isShown &&
        setFound({
          state: "error",
          message: teamErrorText(failure),
          isFinal: failure instanceof ApiError && failure.status < 500,
        }),
    );
    return () => {
      isShown = false;
    };
  }, [attempt]);

  const workspaceId = invitation.kind === "team" ? invitation.id : found.state === "found" ? found.details.workspaceId : null;
  const joined = status?.workspaces?.find(({ id }) => id === workspaceId);

  function open(id: string) {
    selectSpace(id);
    window.location.hash = "#/team";
  }

  if (joined && !isBusy) {
    return (
      <EmptyState icon="users" title={`You are in ${joined.name}`} body="There is nothing left to accept.">
        <button type="button" className="btn btn-primary" onClick={() => open(joined.id)}>
          Open team
        </button>
      </EmptyState>
    );
  }
  if (found.state === "loading") {
    return (
      <p role="status" className="flex min-h-40 items-center justify-center gap-2.5 text-[0.9375rem] font-semibold text-text">
        <Icon name="rotateCw" className="size-4.5 animate-spin" strokeWidth={2.2} />
        Looking up the invite
      </p>
    );
  }
  if (found.state === "error") {
    return (
      <EmptyState
        icon={found.isFinal ? "link" : "wifi"}
        title={found.isFinal ? "This invite does not work" : "The invite could not be loaded"}
        body={found.isFinal ? found.message : "Check your connection. The invite stays valid until it ends."}
        isAlert
      >
        {!found.isFinal && (
          <button type="button" className="btn btn-primary" onClick={() => setAttempt(attempt + 1)}>
            Try again
          </button>
        )}
      </EmptyState>
    );
  }
  if (found.state === "missing") {
    return (
      <EmptyState
        icon="mail"
        title="No invite for this account"
        body={`You are signed in as ${email}. The invite may be for another address, or it was withdrawn. Ask the person who sent it.`}
        isAlert
      />
    );
  }

  const { details } = found;
  if (details.expired) {
    return (
      <EmptyState
        icon="calendar"
        title="This invite has expired"
        body={`Invites to ${details.workspaceName} end after 7 days. Ask ${details.invitedBy} for a new one.`}
        isAlert
      />
    );
  }
  return (
    <div className="stat-hero flex flex-col items-center px-6 py-12 text-center">
      <span
        aria-hidden="true"
        className="flex size-18 items-center justify-center rounded-[22px] bg-lime-frame font-heading text-[1.5rem] font-extrabold text-on-accent"
      >
        {initialsOf(details.workspaceName)}
      </span>
      <p className="mt-6 text-[0.9375rem] font-semibold text-stat-hero-muted">{details.invitedBy} invites you to</p>
      <h1 className="mt-1 wrap-anywhere text-stat-hero-ink">{details.workspaceName}</h1>
      <p className="mt-3 max-w-[24rem] text-[0.9375rem] text-stat-hero-muted">
        You join as {ROLE_LABELS[details.role].toLowerCase()} and see all leads of the team. Your own leads stay personal until you
        share them.
      </p>
      <button
        type="button"
        className="btn btn-primary mt-7 min-h-13 px-8"
        disabled={isBusy}
        onClick={async () => {
          const join = () =>
            invitation.kind === "code" ? team!.joinByLink(invitation.code) : team!.acceptInvitation(invitation.id);
          if (await run(join)) open(details.workspaceId);
        }}
      >
        {isBusy ? "Joining" : "Join team"}
      </button>
      <p className="mt-4 text-[0.8125rem] font-medium text-stat-hero-muted">
        {endsText(details)}. Signed in as {email}.
      </p>
      {error && (
        <div className="mt-4 rounded-[18px] bg-panel px-4 py-3 text-left">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
    </div>
  );
}

/** Null if there is no invite to this team for the signed-in user. */
async function readDetails(invitation: Invitation): Promise<WorkspaceInvitation | null> {
  if (invitation.kind === "code") return team!.readLink(invitation.code);
  return (await team!.findInvitations()).find(({ workspaceId }) => workspaceId === invitation.id) ?? null;
}
