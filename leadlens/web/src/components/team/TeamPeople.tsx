import type { WorkspaceDetail, WorkspaceInvite, WorkspaceMember } from "@leadlens/shared";
import { workspaceInviteSchema } from "@leadlens/shared/schemas";
import { useEffect, useId, useState, type FormEvent } from "react";
import { inviteUrl, ROLE_LABELS, roleIn, type Invitation, type Role } from "../../core/team-leads";
import type { TeamStatus } from "../../core/team-store";
import { team } from "../../team";
import { EmailAction } from "../EmailAction";
import { Icon } from "../Icon";
import { PillSelect } from "../PillSelect";
import { Segmented } from "../Segmented";
import { Sheet } from "../Sheet";
import { Avatar, CopyButton, endsText, ErrorText, LoadState, shortDate, StaleNotice, useAction } from "./shared";

type InviteRole = "manager" | "member";
const ROLE_OPTIONS: ReadonlyArray<{ value: InviteRole; label: string }> = [
  { value: "member", label: ROLE_LABELS.member },
  { value: "manager", label: ROLE_LABELS.manager },
];

const urlOf = (invitation: Invitation) => inviteUrl(window.location.origin, invitation);

export function TeamPeople({ status, userId }: { status: TeamStatus; userId: string }) {
  const { workspace, phase, leads, invites, invitesPhase } = status;
  const [inviting, setInviting] = useState(false);
  const role: Role | null = workspace && roleIn(workspace, userId);
  const canManage = role === "owner" || role === "manager";
  const workspaceId = workspace?.id;

  useEffect(() => {
    if (canManage && workspaceId) void team!.loadInvites();
  }, [canManage, workspaceId]);

  const reload = () => void team!.reload();
  if (!workspace || !role) return <LoadState phase={phase} what="team members" onRetry={reload} />;

  const openInvites = invites?.invites.filter(({ expired }) => !expired).length ?? 0;
  const seatsUsed = workspace.memberCount + openInvites;
  return (
    <div className="space-y-5">
      <StaleNotice phase={canManage && phase === "ready" ? invitesPhase : phase} onRetry={reload} />

      <div className="stat-hero flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 flex-1 basis-52">
          <p className="flex items-baseline gap-2">
            <span className="numeral text-[2.75rem] text-lime-frame">{seatsUsed}</span>
            <span className="text-[0.9375rem] font-semibold text-stat-hero-muted">of {workspace.seatLimit} seats used</span>
          </p>
          <span aria-hidden="true" className="mt-3 flex gap-1">
            {Array.from({ length: Math.min(workspace.seatLimit, 40) }, (_, seat) => (
              <span
                key={seat}
                className={`h-2 max-w-12 flex-1 rounded-full ${
                  seat < workspace.memberCount ? "bg-lime-frame" : seat < seatsUsed ? "bg-lime-frame/40" : "bg-white/12"
                }`}
              />
            ))}
          </span>
          {openInvites > 0 && (
            <p className="mt-2 text-[0.8125rem] font-medium text-stat-hero-muted">
              {openInvites === 1 ? "1 open invite holds a seat" : `${openInvites} open invites hold seats`}
            </p>
          )}
        </div>
        {canManage && (
          <button type="button" className="btn btn-primary max-sm:w-full" onClick={() => setInviting(true)}>
            <Icon name="userPlus" className="size-4.5" strokeWidth={2.2} />
            Invite people
          </button>
        )}
      </div>

      <section className="space-y-3">
        <h2>Members</h2>
        <ul className="panel divide-y divide-hairline py-1 sm:py-1">
          {workspace.members.map((member) => (
            <Member
              key={member.userId}
              member={member}
              viewer={role}
              isYou={member.userId === userId}
              leadCount={leads?.filter(({ scannedBy }) => scannedBy === member.userId).length ?? null}
            />
          ))}
        </ul>
      </section>

      {canManage && invites && invites.invites.length > 0 && (
        <section className="space-y-3">
          <h2>Invites</h2>
          <ul className="panel divide-y divide-hairline py-1 sm:py-1">
            {invites.invites.map((invite) => (
              <Invite key={invite.id} invite={invite} workspace={workspace} />
            ))}
          </ul>
        </section>
      )}

      {role !== "owner" && <Leave name={workspace.name} />}
      {inviting && <InviteSheet status={status} workspace={workspace} onClose={() => setInviting(false)} />}
    </div>
  );
}

interface MemberProps {
  member: WorkspaceMember;
  /** The role of the user who looks at this. */
  viewer: Role;
  isYou: boolean;
  /** Null while the leads are not loaded. */
  leadCount: number | null;
}

function Member({ member, viewer, isYou, leadCount }: MemberProps) {
  const { userId, email, role, joinedAt } = member;
  const name = member.name || email;
  const [confirming, setConfirming] = useState(false);
  const { isBusy, error, run } = useAction();
  const isOwner = role === "owner";

  return (
    <li className="space-y-3 py-3.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Avatar name={name} />
        <div className="min-w-0 flex-1 basis-40 wrap-anywhere">
          <p className="font-bold text-text">
            {name}
            {isYou && <span className="font-medium text-muted"> (you)</span>}
          </p>
          <p className="text-[0.8125rem] font-medium text-muted">
            {member.name ? email : `Joined ${shortDate(joinedAt)}`}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-1">
          {viewer === "owner" && !isOwner ? (
            <PillSelect
              label={`Role of ${name}`}
              className={`border-border bg-pill px-3.5 text-[0.8125rem] text-text ${isBusy ? "opacity-50" : ""}`}
              value={role as InviteRole}
              options={ROLE_OPTIONS}
              onChange={(next) => {
                if (next !== role) void run(() => team!.changeRole(userId, next));
              }}
            />
          ) : (
            <span className={`chip ${isOwner ? "border-accent-text/45 bg-accent-soft text-accent-text" : "border-hairline text-muted"}`}>
              {ROLE_LABELS[role]}
            </span>
          )}
          {viewer !== "member" && !isOwner && !isYou && (
            <button
              type="button"
              className="icon-btn hover:bg-danger/12 hover:text-danger"
              aria-label={`Remove ${name} from the team`}
              aria-expanded={confirming}
              title="Remove"
              onClick={() => setConfirming(!confirming)}
            >
              <Icon name="x" className="size-4.5" strokeWidth={2} />
            </button>
          )}
        </div>
      </div>
      {confirming && (
        <div className="fade space-y-3 rounded-[18px] border border-danger/35 bg-danger/10 px-4 py-3">
          <p className="text-[0.875rem] leading-relaxed font-medium text-text">
            <strong className="font-bold">Remove {name}?</strong> They lose access right away.{" "}
            {leadCount ? `${leadCount === 1 ? "The lead" : `The ${leadCount} leads`} they shared ${leadCount === 1 ? "stays" : "stay"} with the team. ` : ""}
            The invite link is turned off, so they cannot come back with it.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-danger-solid min-h-11 px-4 text-sm"
              disabled={isBusy}
              onClick={() => void run(() => team!.removeMember(userId))}
            >
              {isBusy ? "Removing" : "Remove"}
            </button>
            <button type="button" className="btn min-h-11 px-4 text-sm" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      <ErrorText>{error}</ErrorText>
    </li>
  );
}

function inviteDraft(email: string, workspace: WorkspaceDetail) {
  return {
    to: email,
    subject: `Join ${workspace.name} on LeadLens`,
    body: `Hi,\n\nhere is your invite to the team ${workspace.name} on LeadLens:\n${urlOf({ kind: "team", id: workspace.id })}\n\nSign in with ${email}. The invite ends after 7 days.`,
  };
}

function Invite({ invite, workspace }: { invite: WorkspaceInvite; workspace: WorkspaceDetail }) {
  const { email, role, expired } = invite;
  const { isBusy, error, run } = useAction();
  return (
    <li className="space-y-2.5 py-3.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-[16px] border border-dashed border-border text-muted">
          <Icon name="mail" className="size-5" strokeWidth={2} />
        </span>
        <div className="min-w-0 flex-1 basis-40 wrap-anywhere">
          <p className="font-bold text-text">{email}</p>
          <p className="text-[0.8125rem] font-medium text-muted">
            {ROLE_LABELS[role]}. <span className={expired ? "font-bold text-warning" : ""}>{endsText(invite)}</span>
          </p>
        </div>
        <div className="-mr-2 ml-auto flex items-center">
          {expired ? (
            <button
              type="button"
              className="btn mr-1 min-h-11 px-4 text-sm"
              disabled={isBusy}
              onClick={() => void run(() => team!.invite(email, role))}
            >
              Invite again
            </button>
          ) : (
            <>
              <EmailAction draft={inviteDraft(email, workspace)} className="icon-btn" ariaLabel={`Email the invite to ${email}`} title="Email the invite">
                <Icon name="mail" className="size-4.5" strokeWidth={2} />
              </EmailAction>
              <CopyButton
                value={urlOf({ kind: "team", id: workspace.id })}
                label="Copy link"
                className="btn btn-quiet px-3 text-sm"
              />
            </>
          )}
          <button
            type="button"
            className="icon-btn hover:bg-danger/12 hover:text-danger"
            aria-label={`Withdraw the invite for ${email}`}
            title="Withdraw"
            disabled={isBusy}
            onClick={() => void run(() => team!.revokeInvite(invite.id))}
          >
            <Icon name="trash" className="size-4.5" strokeWidth={2} />
          </button>
        </div>
      </div>
      <ErrorText>{error}</ErrorText>
    </li>
  );
}

function Leave({ name }: { name: string }) {
  const [confirming, setConfirming] = useState(false);
  const { isBusy, error, run } = useAction();
  if (!confirming) {
    return (
      <button type="button" className="btn btn-danger" onClick={() => setConfirming(true)}>
        <Icon name="logOut" className="size-4.5" strokeWidth={2} />
        Leave team
      </button>
    );
  }
  return (
    <div className="panel fade space-y-3 border-danger/35 bg-danger/8">
      <p className="text-[0.9375rem] text-text">
        <strong className="font-bold">Leave {name}?</strong> Leads you shared stay with the team, and you keep your own copies. You need
        a new invite to come back.
      </p>
      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2.5">
        <button
          type="button"
          className="btn btn-danger-solid"
          disabled={isBusy}
          onClick={async () => {
            if (await run(() => team!.leave())) window.location.hash = "#/leads";
          }}
        >
          {isBusy ? "Leaving" : "Leave team"}
        </button>
        <button type="button" className="btn" onClick={() => setConfirming(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function InviteSheet({ status, workspace, onClose }: { status: TeamStatus; workspace: WorkspaceDetail; onClose: () => void }) {
  const id = useId();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InviteRole>("member");
  const [sentTo, setSentTo] = useState("");
  const mail = useAction();
  const link = useAction();
  const { invites, invitesPhase } = status;
  const current = invites?.link && !invites.link.expired ? invites.link : null;

  async function invite(event: FormEvent) {
    event.preventDefault();
    // The same rules as in the API.
    const checked = workspaceInviteSchema.safeParse({ email, role });
    if (!checked.success) {
      mail.setError("Enter a full email address");
      document.getElementById(`${id}-email`)?.focus();
      return;
    }
    setSentTo("");
    if (await mail.run(() => team!.invite(checked.data.email, role))) {
      setSentTo(checked.data.email.toLowerCase());
      setEmail("");
    }
  }

  return (
    <Sheet title={`Invite to ${workspace.name}`} description="Invites end after 7 days." onClose={onClose}>
      <form noValidate className="space-y-3.5" onSubmit={invite}>
        <div>
          <label htmlFor={`${id}-email`} className="label">
            Google account email
          </label>
          <input
            id={`${id}-email`}
            type="email"
            inputMode="email"
            autoComplete="off"
            autoFocus
            className="field mt-1.5"
            placeholder="priya@northline.example"
            aria-invalid={Boolean(mail.error)}
            aria-describedby={mail.error ? `${id}-error` : undefined}
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              mail.setError("");
            }}
          />
        </div>
        <Segmented label="Role" options={ROLE_OPTIONS} value={role} onChange={setRole} />
        <p className="text-[0.8125rem] text-muted">
          {role === "manager"
            ? "Managers also see the overview, merge duplicates and invite or remove people."
            : "Members see all team leads and share their own."}
        </p>
        <ErrorText id={`${id}-error`}>{mail.error}</ErrorText>
        <button type="submit" className="btn btn-primary w-full" disabled={mail.isBusy}>
          {mail.isBusy ? "Inviting" : "Invite"}
        </button>
      </form>

      {sentTo && (
        <div role="status" className="fade space-y-3 rounded-[18px] border border-success/35 bg-success/12 px-4 py-3.5">
          <p className="text-[0.9375rem] font-semibold wrap-anywhere text-text">
            {sentTo} can join now. They see the invite when they sign in, or you can send it to them.
          </p>
          <div className="flex flex-wrap gap-2">
            <EmailAction draft={inviteDraft(sentTo, workspace)} className="btn min-h-11 px-4 text-sm">
              <Icon name="mail" className="size-4.5" strokeWidth={2} />
              Write email
            </EmailAction>
            <CopyButton value={urlOf({ kind: "team", id: workspace.id })} label="Copy link" className="btn min-h-11 px-4 text-sm" />
          </div>
        </div>
      )}

      <section className="space-y-3 border-t border-hairline pt-5">
        <div>
          <h3 className="label">Or share one link</h3>
          <p className="mt-1 text-[0.8125rem] text-muted">Anyone who has it can join as a member while seats are free.</p>
        </div>
        {current ? (
          <>
            <p className="rounded-[18px] border border-hairline bg-input px-4 py-3 font-mono text-[0.8125rem] break-all text-text">
              {urlOf({ kind: "code", code: current.code })}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <CopyButton value={urlOf({ kind: "code", code: current.code })} label="Copy link" className="btn min-h-11 px-4 text-sm" />
              <button
                type="button"
                className="btn btn-quiet text-sm"
                disabled={link.isBusy}
                onClick={() => void link.run(() => team!.replaceLink())}
              >
                New link
              </button>
              <button
                type="button"
                className="btn btn-quiet text-sm hover:text-danger"
                disabled={link.isBusy}
                onClick={() => void link.run(() => team!.removeLink())}
              >
                Turn off
              </button>
            </div>
            <p className="text-[0.8125rem] font-medium text-muted">{endsText(current)}. A new link stops this one.</p>
          </>
        ) : !invites && invitesPhase !== "loading" ? (
          // A link may exist, and creating one would stop it.
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="alert" className="min-w-0 flex-1 basis-44 text-[0.875rem] font-semibold text-text">
              The current link could not be loaded.
            </p>
            <button type="button" className="btn min-h-11 px-4 text-sm" onClick={() => void team!.loadInvites()}>
              Try again
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="btn w-full"
            disabled={link.isBusy || !invites}
            onClick={() => void link.run(() => team!.replaceLink())}
          >
            <Icon name="link" className="size-4.5" strokeWidth={2} />
            {invites?.link?.expired ? "The link has expired. Create a new one" : "Create link"}
          </button>
        )}
        <ErrorText>{link.error}</ErrorText>
      </section>
    </Sheet>
  );
}
