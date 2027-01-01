import type { WorkspaceDetail, WorkspaceMember } from "@leadlens/shared";
import { useState } from "react";
import { team } from "../../team";
import { Icon } from "../Icon";
import { Sheet } from "../Sheet";
import { UpgradeNotice } from "../UpgradeNotice";
import { Avatar, endsText, ErrorText, useAction } from "./shared";

const nameOf = (member: WorkspaceMember | undefined) => member?.name || member?.email || "a member";
const ownerOf = ({ members }: WorkspaceDetail) => members.find(({ role }) => role === "owner");
const ends = (expiresAt: string) => endsText({ expired: Date.parse(expiresAt) <= Date.now(), expiresAt });

/** For the member who is asked to take the team over. */
export function TeamOffer({ workspace, expiresAt }: { workspace: WorkspaceDetail; expiresAt: string }) {
  const accept = useAction();
  const decline = useAction();
  const owner = nameOf(ownerOf(workspace));
  const isBusy = accept.isBusy || decline.isBusy;

  return (
    <section aria-labelledby="team-offer" className="panel fade space-y-4 border-accent-text/45 bg-accent-soft">
      <div className="space-y-1.5 wrap-anywhere">
        <h2 id="team-offer" className="text-[1.25rem]">
          {owner} wants to hand {workspace.name} over to you
        </h2>
        <p className="text-[0.9375rem] text-body">
          You become the owner: the team then runs on your Team plan, and only you can invite and remove people. {owner} stays
          as a member. Open invites and the invite link end. This offer {ends(expiresAt).toLowerCase()}.
        </p>
      </div>
      {accept.needsPlan ? (
        <UpgradeNotice isAlert>Owning a team needs your own Team plan. Get it, then come back here to accept.</UpgradeNotice>
      ) : (
        <ErrorText>{accept.error || decline.error}</ErrorText>
      )}
      <div className="flex flex-wrap gap-2.5">
        <button type="button" className="btn btn-primary" disabled={isBusy} onClick={() => void accept.run(() => team!.acceptTeam())}>
          {accept.isBusy ? "Accepting" : "Become the owner"}
        </button>
        <button type="button" className="btn" disabled={isBusy} onClick={() => void decline.run(() => team!.endOffer())}>
          {decline.isBusy ? "Declining" : "Decline"}
        </button>
      </div>
    </section>
  );
}

/** For the owner. Nothing to show while they are the only one in the team. */
export function HandOver({ workspace }: { workspace: WorkspaceDetail }) {
  const [choosing, setChoosing] = useState(false);
  const { isBusy, error, run } = useAction();
  const { transfer, members } = workspace;
  const others = members.filter(({ role }) => role !== "owner");
  if (others.length === 0) return null;

  return (
    <section className="space-y-3">
      <h2>Ownership</h2>
      <div className="panel space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p role={transfer ? "status" : undefined} className="min-w-0 flex-1 basis-52 text-[0.9375rem] wrap-anywhere text-body">
            {transfer ? (
              <>
                <strong className="font-bold text-text">
                  Waiting for {nameOf(members.find(({ userId }) => userId === transfer.toUserId))} to accept.
                </strong>{" "}
                You are the owner until then. The offer {ends(transfer.expiresAt).toLowerCase()}.
              </>
            ) : (
              "You own this team. To leave it, hand it over to a member first."
            )}
          </p>
          {transfer ? (
            <button
              type="button"
              className="btn min-h-11 px-4 text-sm"
              disabled={isBusy}
              onClick={() => void run(() => team!.endOffer())}
            >
              {isBusy ? "Taking back" : "Take offer back"}
            </button>
          ) : (
            <button type="button" className="btn min-h-11 px-4 text-sm" onClick={() => setChoosing(true)}>
              Hand over team
            </button>
          )}
        </div>
        <ErrorText>{error}</ErrorText>
      </div>
      {choosing && <ChooseOwner workspace={workspace} others={others} onClose={() => setChoosing(false)} />}
    </section>
  );
}

interface ChooseOwnerProps {
  workspace: WorkspaceDetail;
  others: readonly WorkspaceMember[];
  onClose: () => void;
}

function ChooseOwner({ workspace, others, onClose }: ChooseOwnerProps) {
  const [chosenId, setChosenId] = useState<string | null>(others.length === 1 ? others[0]!.userId : null);
  const { isBusy, error, run } = useAction();
  // They may leave while this is open.
  const chosen = others.find(({ userId }) => userId === chosenId);

  return (
    <Sheet
      title={`Hand over ${workspace.name}`}
      description="They have 7 days to accept, and need their own Team plan for it. Nothing changes until then."
      onClose={onClose}
    >
      <fieldset className="space-y-2">
        <legend className="label mb-2">New owner</legend>
        {others.map((member) => (
          <label
            key={member.userId}
            className="flex min-h-14 cursor-pointer items-center gap-3 rounded-[18px] border border-hairline bg-panel-subtle px-3.5 py-2 transition-colors has-checked:border-accent-text has-checked:bg-accent-soft has-focus-visible:border-accent-text"
          >
            <input
              type="radio"
              name="new-owner"
              className="size-5 shrink-0 cursor-pointer accent-accent"
              checked={member.userId === chosenId}
              onChange={() => setChosenId(member.userId)}
            />
            <Avatar name={nameOf(member)} />
            <span className="min-w-0 flex-1 wrap-anywhere">
              <span className="block text-[0.9375rem] leading-tight font-bold text-text">{nameOf(member)}</span>
              {member.name && <span className="mt-0.5 block text-[0.8125rem] font-medium text-muted">{member.email}</span>}
            </span>
          </label>
        ))}
      </fieldset>
      <p className="flex items-start gap-2 text-[0.875rem] text-body">
        <Icon name="alertCircle" className="mt-0.5 size-4 text-warning" strokeWidth={2} />
        Once they accept, you are a member like the others. Your own plan stays as it is, so cancel it if you no longer need it.
      </p>
      <ErrorText>{error}</ErrorText>
      <button
        type="button"
        className="btn btn-primary w-full"
        disabled={isBusy || !chosen}
        onClick={async () => {
          if (await run(() => team!.offerTeam(chosen!.userId))) onClose();
        }}
      >
        {isBusy ? "Sending the offer" : chosen ? `Offer it to ${nameOf(chosen)}` : "Choose the new owner"}
      </button>
    </Sheet>
  );
}

/** Above a team that can only be read, as the plan of its owner has ended. */
export function PausedNotice({ workspace, name, isOwner }: { workspace: WorkspaceDetail | null; name: string; isOwner: boolean }) {
  const owner = workspace && ownerOf(workspace);
  return (
    <section aria-labelledby="team-paused" className="panel flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-warning/40 bg-warning/8">
      <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
        <Icon name="lock" className="mt-0.5 size-5 shrink-0 text-warning" strokeWidth={2} />
        <div className="min-w-0 space-y-1 wrap-anywhere">
          <h2 id="team-paused" className="text-[1.0625rem]">
            {name} is read-only
          </h2>
          <p className="text-[0.875rem] text-body">
            {isOwner ? "Your Team plan has ended." : `The Team plan of ${owner ? nameOf(owner) : "the owner"} has ended.`} Everyone can
            still see and export the leads. New scans stay in your personal space{isOwner ? " until you renew" : ""}.
          </p>
        </div>
      </div>
      {isOwner && (
        <a href="#/plans" className="btn btn-primary max-sm:w-full">
          Renew Team plan
        </a>
      )}
    </section>
  );
}
