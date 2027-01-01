import type {
  WorkspaceDetail,
  WorkspaceInvitation,
  WorkspaceInvite,
  WorkspaceLead,
  WorkspaceLink,
} from "@leadlens/shared";
import type { WorkspaceMergeInput } from "@leadlens/shared/schemas";
import { ApiError, NetworkError, type ApiClient } from "./sync/api-client";
import { StoredValue } from "./sync/stored-value";

/** `isPaused` is missing in what older versions have stored. */
export interface Space {
  id: string;
  name: string;
  isPaused?: boolean;
}

/** `offline` and `failed` say that the last try did not work. What was loaded before stays. */
export type LoadPhase = "loading" | "ready" | "offline" | "failed";

export interface TeamStatus {
  /** False while signed out and while the API has teams switched off. Then nothing of this shows. */
  isAvailable: boolean;
  phase: LoadPhase;
  /** Null until loaded. */
  workspaces: WorkspaceDetail[] | null;
  /** Invites of others for this user. */
  invitations: WorkspaceInvitation[];
  /** The workspace in use, or null for the personal space. The name is known offline, too. */
  active: Space | null;
  /** The Team plan of its owner has ended, so it can only be read and exported. Known offline, too. */
  isPaused: boolean;
  /** Its details, once loaded. */
  workspace: WorkspaceDetail | null;
  leads: WorkspaceLead[] | null;
  leadsPhase: LoadPhase;
  invites: { invites: WorkspaceInvite[]; link: WorkspaceLink | null } | null;
  invitesPhase: LoadPhase;
  /** Leads that still have to be shared with the workspace in use. */
  waiting: string[];
  /** Duplicates that the user wants to keep apart, on this device. */
  keptApart: string[];
  /** The name of a workspace the user was removed from while it was in use. */
  lostAccessTo: string | null;
  /** Something the user should know about a lead that could not be shared. */
  notice: string;
}

interface Saved {
  active: Space | null;
  outbox: Array<{ workspaceId: string; leadId: string }>;
  keptApart: string[];
}

interface Options {
  storage: Storage;
  api: ApiClient;
  /** The signed-in user, or null. */
  session: () => { token: string; userId: string } | null;
  /** Also set once the session has run out by itself, so that scans still get noted for the team. */
  accountId: () => string | null;
  /** Whether a lead is still on this device. */
  hasLead: (id: string) => boolean;
  /** The API no longer accepts the session. */
  onSignedOut: () => void;
  /** Leads of this user got a new version in the account, which the sync has to know. */
  onLeadsChanged: () => void;
}

/** The user signed out, or someone else signed in, while a request was on its way. */
class TeamStopped extends Error {}

/** By user id, as several people may use one browser. */
type SavedByUser = Record<string, Saved>;

const isSaved = (value: unknown) =>
  typeof value === "object" &&
  value !== null &&
  Object.values(value as SavedByUser).every(
    (saved) => Array.isArray(saved?.outbox) && Array.isArray(saved.keptApart),
  );

/**
 * The teams of the signed-in user. Only the choice of workspace and what still has to be
 * shared are stored on the device; the leads of teammates never are.
 */
export class TeamStore {
  readonly #options: Options;
  readonly #saved: StoredValue<SavedByUser>;
  readonly #listeners = new Set<() => void>();
  #token: string | null = null;
  /** The session that workspaces were asked for. */
  #refreshedFor: string | null = null;
  #refreshedAt = 0;
  #loaded = emptyState();
  #status: TeamStatus | null = null;
  #refreshes = 0;
  #leadLoads = 0;
  #inviteLoads = 0;
  #draining: Promise<void> | null = null;
  #drainAgain = false;

  constructor(options: Options) {
    this.#options = options;
    this.#saved = new StoredValue<SavedByUser>(options.storage, "leadlens.team.v1", isSaved);
    this.#saved.subscribe(() => this.#changed());
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Returns the same object until something changes. */
  getStatus = (): TeamStatus => {
    this.#followSession();
    if (!this.#status) {
      const { workspaces, isOff, leadsOf, invitesOf, ...loaded } = this.#loaded;
      const saved = this.#mine();
      const active = saved?.active ?? null;
      const workspace = workspaces?.find(({ id }) => id === active?.id) ?? null;
      this.#status = {
        ...loaded,
        // Another tab may have switched to another workspace since these were loaded.
        ...(leadsOf !== active?.id && { leads: null }),
        ...(invitesOf !== active?.id && { invites: null }),
        workspaces,
        isAvailable: this.#token !== null && !isOff && (workspaces !== null || active !== null),
        active: workspace ? spaceOf(workspace) : active,
        isPaused: workspace ? isPaused(workspace) : Boolean(active?.isPaused),
        workspace,
        waiting: saved?.outbox.filter(({ workspaceId }) => workspaceId === active?.id).map(({ leadId }) => leadId) ?? [],
        keptApart: saved?.keptApart ?? [],
      };
    }
    return this.#status;
  };

  /** Another tab changed the storage, or the session may have changed. */
  sessionChanged(): void {
    if (this.#followSession()) this.#changed();
    if (this.#token && this.#token !== this.#refreshedFor) void this.refresh();
  }

  storageChanged(): void {
    this.#saved.notify();
    const { active, workspace, workspaces } = this.getStatus();
    // Joined or created in another tab.
    if (active && !workspace && workspaces) void this.refresh();
  }

  /** Workspaces and invitations. Never throws. */
  async refresh(): Promise<void> {
    this.#followSession();
    if (!this.#token) return;
    this.#refreshedFor = this.#token;
    this.#refreshedAt = Date.now();
    const load = ++this.#refreshes;
    const before = this.#mine();
    const known = new Set([before?.active?.id, ...(before?.outbox ?? []).map(({ workspaceId }) => workspaceId)]);
    this.#set({ phase: "loading" });
    try {
      const [workspaces, invitations] = await this.#call((api, token) =>
        Promise.all([api.listWorkspaces(token), api.listInvitations(token)]),
      );
      if (load !== this.#refreshes) return;
      this.#set({ workspaces, invitations, isOff: false, phase: "ready" });
      this.#checkAccess(workspaces, known);
      this.#rememberActive(workspaces);
    } catch (error) {
      if (error instanceof TeamStopped || load !== this.#refreshes) return;
      if (error instanceof ApiError && error.code === "feature_disabled") {
        return this.#set({ ...emptyState(), isOff: true, phase: "ready" });
      }
      this.#set({ phase: phaseOf(error) });
    }
  }

  /** So that a page that stays open hears that its team is read-only, or runs again. */
  refreshAfter(ms: number): void {
    if (Date.now() - this.#refreshedAt >= ms) void this.refresh();
  }

  /** The leads of the workspace in use. Never throws. */
  async loadLeads(): Promise<void> {
    await this.#load("leads", "leadsPhase", () => ++this.#leadLoads, () => this.#leadLoads, (api, token, id) =>
      api.listWorkspaceLeads(token, id),
    );
    // Somebody has joined since the members were loaded, or has left.
    const { leads, workspace } = this.getStatus();
    const members = new Set(workspace?.members.map(({ userId }) => userId));
    if (workspace && leads?.some(({ scannedBy }) => scannedBy && !members.has(scannedBy))) await this.refresh();
  }

  /** Only for the owner. Never throws. */
  async loadInvites(): Promise<void> {
    await this.#load("invites", "invitesPhase", () => ++this.#inviteLoads, () => this.#inviteLoads, (api, token, id) =>
      api.listInvites(token, id),
    );
  }

  /** Everything that is on screen, once more. */
  async reload(): Promise<void> {
    const { leads, invites, leadsPhase, invitesPhase } = this.#loaded;
    const hasFailed = (phase: LoadPhase) => phase === "offline" || phase === "failed";
    await Promise.all([
      this.refresh(),
      (leads || hasFailed(leadsPhase)) && this.loadLeads(),
      (invites || hasFailed(invitesPhase)) && this.loadInvites(),
    ]);
  }

  /** Null for the personal space, also possible once the session has run out. Throws if the browser refuses to remember it. */
  select(workspaceId: string | null): void {
    const before = this.#mine()?.active ?? null;
    const workspace = this.#loaded.workspaces?.find(({ id }) => id === workspaceId);
    const active = workspace ? spaceOf(workspace) : null;
    if (workspaceId === (before?.id ?? null)) {
      if (this.#loaded.lostAccessTo) this.#set({ lostAccessTo: null });
      return;
    }
    // Not loaded, so nobody could have chosen it.
    if (workspaceId && !active) return;
    this.#forgetLeads();
    this.#set({ lostAccessTo: null });
    this.#save((saved) => (saved.active = active));
  }

  /** `id` is made once per form, so that sending it again makes no second workspace. */
  async create(id: string, name: string): Promise<void> {
    this.#enter(await this.#call((api, token) => api.createWorkspace(token, id, name)));
  }

  readLink(code: string): Promise<WorkspaceInvitation> {
    return this.#call((api, token) => api.readJoinLink(token, code));
  }

  /** Invites for the user, straight from the API. */
  findInvitations(): Promise<WorkspaceInvitation[]> {
    return this.#call((api, token) => api.listInvitations(token));
  }

  async joinByLink(code: string): Promise<void> {
    this.#enter(await this.#call((api, token) => api.joinByLink(token, code)));
  }

  async acceptInvitation(workspaceId: string): Promise<void> {
    this.#enter(await this.#call((api, token) => api.acceptInvitation(token, workspaceId)));
  }

  async invite(email: string): Promise<void> {
    await this.#act((api, token, id) => api.inviteMember(token, id, email), () => this.loadInvites());
  }

  async revokeInvite(inviteId: string): Promise<void> {
    await this.#act((api, token, id) => api.revokeInvite(token, id, inviteId), () => this.loadInvites());
  }

  async replaceLink(): Promise<void> {
    await this.#act((api, token, id) => api.replaceJoinLink(token, id), () => this.loadInvites());
  }

  async removeLink(): Promise<void> {
    await this.#act((api, token, id) => api.removeJoinLink(token, id), () => this.loadInvites());
  }

  /** Asks a member to take the team over, in place of anyone asked before. */
  async offerTeam(userId: string): Promise<void> {
    await this.#act((api, token, id) => api.offerTeam(token, id, userId), () => this.refresh());
  }

  /** Takes the offer back, or declines it. */
  async endOffer(): Promise<void> {
    await this.#act((api, token, id) => api.endTeamOffer(token, id), () => this.refresh());
  }

  /** Makes this user the owner. */
  async acceptTeam(): Promise<void> {
    await this.#act((api, token, id) => api.acceptTeam(token, id), () => this.refresh());
    // A team that was paused takes leads again.
    void this.drain();
  }

  /** Removing someone also turns off the open link, so the invites are loaded again. */
  async removeMember(userId: string): Promise<void> {
    await this.#act(
      (api, token, id) => api.removeMember(token, id, userId),
      () => Promise.all([this.refresh(), this.loadInvites()]),
    );
  }

  async leave(): Promise<void> {
    const { active } = this.getStatus();
    const session = this.#options.session();
    if (!active || !session) return;
    await this.#call((api, token) => api.removeMember(token, active.id, session.userId));
    this.#set({ workspaces: this.#loaded.workspaces?.filter(({ id }) => id !== active.id) ?? null });
    this.#dropWorkspace(active.id);
    await this.refresh();
  }

  async unshare({ scannedBy, id: leadId }: WorkspaceLead): Promise<void> {
    await this.#act((api, token, id) => api.unshareLead(token, id, scannedBy ?? "", leadId), () => this.loadLeads());
    this.#options.onLeadsChanged();
  }

  async merge(merge: WorkspaceMergeInput): Promise<void> {
    await this.#act((api, token, id) => api.mergeLeads(token, id, merge), () => this.loadLeads());
    this.#options.onLeadsChanged();
  }

  keepApart(key: string): void {
    this.#save((saved) => (saved.keptApart = [...new Set([...saved.keptApart, key])]));
  }

  dismissNotice(): void {
    this.#set({ notice: "", lostAccessTo: null });
  }

  /** The workspace that scans go to. Also known once the session has run out. None while it is paused. */
  destination = (): Space | null => {
    const active = this.#loaded.isOff ? null : this.#mine()?.active;
    return active && !active.isPaused ? active : null;
  };

  /**
   * Notes leads of this device for sharing with the workspace in use, then sends them. What
   * cannot be sent now stays noted. Throws if the browser refuses to store that.
   */
  share(leadIds: readonly string[]): void {
    const active = this.destination();
    if (!active) return;
    this.#save((saved) => {
      const isNoted = (id: string) => saved.outbox.some((item) => item.workspaceId === active.id && item.leadId === id);
      saved.outbox.push(
        ...leadIds.filter((id) => !isNoted(id)).map((leadId) => ({ workspaceId: active.id, leadId })),
      );
    });
    void this.drain();
  }

  /** Sends what is noted for sharing. Call after every sync, as a lead has to be in the account first. */
  drain(): Promise<void> {
    if (this.#draining) {
      this.#drainAgain = true;
      return this.#draining;
    }
    this.#draining = this.#drain()
      .catch((error: unknown) => console.warn("Sharing leads with the team stopped.", error))
      .finally(() => {
        this.#draining = null;
        if (this.#drainAgain) {
          this.#drainAgain = false;
          void this.drain();
        }
      });
    return this.#draining;
  }

  async #drain(): Promise<void> {
    this.#followSession();
    if (!this.#token || this.#loaded.isOff) return;
    let hasShared = false;
    /** Teams that take no leads now. Theirs stay noted, in case the plan is renewed. */
    const paused = new Set<string>();
    try {
      for (const item of this.#mine()?.outbox ?? []) {
        const { workspaceId, leadId } = item;
        const done = () =>
          this.#save((saved) => {
            saved.outbox = saved.outbox.filter((other) => other.workspaceId !== workspaceId || other.leadId !== leadId);
          });
        if (paused.has(workspaceId)) continue;
        // Its workspace was left while the leads before it were sent.
        if (!this.#mine()?.outbox.some((other) => other.workspaceId === workspaceId && other.leadId === leadId)) continue;
        if (!this.#options.hasLead(leadId)) {
          done();
          continue;
        }
        try {
          await this.#call((api, token) => api.shareLead(token, workspaceId, leadId));
          done();
          hasShared = true;
          // Renewed since the workspaces were loaded.
          if (this.#isKnownPaused(workspaceId)) await this.refresh();
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          // Not in the account yet. The next sync sends it, and then this is called again.
          if (error.code === "lead_not_found") continue;
          if (error.code === "team_plan_ended") {
            paused.add(workspaceId);
            if (!this.#isKnownPaused(workspaceId)) await this.refresh();
            continue;
          }
          // Drops the item if the user is no longer in that workspace.
          if (error.status === 404) await this.refresh();
          else if (error.code === "already_merged") done();
          else if (error.code === "shared_elsewhere") {
            done();
            this.#set({ notice: "Some leads were not shared, because they already belong to another team. That is also so if you have left it." });
          } else throw error;
        }
      }
    } finally {
      if (hasShared) {
        this.#options.onLeadsChanged();
        void this.loadLeads();
      }
    }
  }

  #isKnownPaused(workspaceId: string): boolean {
    const workspace = this.#loaded.workspaces?.find(({ id }) => id === workspaceId);
    return Boolean(workspace && isPaused(workspace));
  }

  #enter(workspace: WorkspaceDetail): void {
    const others = this.#loaded.workspaces?.filter(({ id }) => id !== workspace.id) ?? [];
    this.#refreshes++;
    this.#set({
      workspaces: [workspace, ...others],
      invitations: this.#loaded.invitations.filter(({ workspaceId }) => workspaceId !== workspace.id),
      isOff: false,
      phase: "ready",
    });
    this.select(workspace.id);
  }

  /** A change in the workspace in use, and what to load again after it, also if it was refused. */
  async #act(
    request: (api: ApiClient, token: string, workspaceId: string) => Promise<void>,
    reload: () => Promise<unknown>,
  ): Promise<void> {
    const id = this.getStatus().active?.id;
    if (!id) return;
    try {
      await this.#call((api, token) => request(api, token, id));
    } catch (error) {
      // Somebody else was faster, or this user may no longer do it. Show how things are now.
      if (error instanceof ApiError && error.status < 500) await Promise.all([this.refresh(), reload()]);
      throw error;
    }
    await reload();
  }

  async #load<Key extends "leads" | "invites">(
    key: Key,
    phaseKey: `${Key}Phase`,
    begin: () => number,
    latest: () => number,
    request: (api: ApiClient, token: string, workspaceId: string) => Promise<Loaded[Key]>,
  ): Promise<void> {
    const id = this.getStatus().active?.id;
    if (!id) return;
    const load = begin();
    this.#set({ [phaseKey]: "loading" } as Partial<Loaded>);
    try {
      const value = await this.#call((api, token) => request(api, token, id));
      if (load === latest()) this.#set({ [key]: value, [`${key}Of`]: id, [phaseKey]: "ready" } as Partial<Loaded>);
    } catch (error) {
      if (error instanceof TeamStopped || load !== latest()) return;
      this.#set({ [phaseKey]: phaseOf(error) } as Partial<Loaded>);
      // Removed from the workspace, or no longer the owner. The list of workspaces tells.
      if (error instanceof ApiError && (error.status === 404 || error.status === 403)) await this.refresh();
    }
  }

  /** `known` are the workspaces in use when the list was asked for. Another tab may have joined one since. */
  #checkAccess(workspaces: WorkspaceDetail[], known: ReadonlySet<string | undefined>): void {
    const saved = this.#mine();
    if (!saved) return;
    const { active } = saved;
    const isLost = (id: string) => known.has(id) && !workspaces.some((workspace) => workspace.id === id);
    for (const { workspaceId } of saved.outbox) if (isLost(workspaceId)) this.#dropWorkspace(workspaceId);
    if (active && !known.has(active.id) && !workspaces.some(({ id }) => id === active.id)) void this.refresh();
    if (!active || !isLost(active.id)) return;
    this.#dropWorkspace(active.id);
    this.#set({ lostAccessTo: active.name });
  }

  /** So that it is also known offline whether the workspace takes scans. */
  #rememberActive(workspaces: WorkspaceDetail[]): void {
    const active = this.#mine()?.active;
    const workspace = workspaces.find(({ id }) => id === active?.id);
    if (!active || !workspace) return;
    const next = spaceOf(workspace);
    if (active.name === next.name && Boolean(active.isPaused) === next.isPaused) return;
    try {
      this.#save((saved) => {
        if (saved.active?.id === next.id) saved.active = next;
      });
    } catch (error) {
      console.warn("The state of the team could not be stored.", error);
    }
  }

  #dropWorkspace(workspaceId: string): void {
    const wasActive = this.#mine()?.active?.id === workspaceId;
    if (wasActive) this.#forgetLeads();
    this.#save((saved) => {
      saved.outbox = saved.outbox.filter((item) => item.workspaceId !== workspaceId);
      if (wasActive) saved.active = null;
    });
  }

  #forgetLeads(): void {
    this.#leadLoads++;
    this.#inviteLoads++;
    this.#set({ leads: null, invites: null, leadsPhase: "loading", invitesPhase: "loading" });
  }

  async #call<Answer>(request: (api: ApiClient, token: string) => Promise<Answer>): Promise<Answer> {
    const token = this.#options.session()?.token;
    if (!token) throw new TeamStopped("You are signed out. Sign in again in Settings.");
    const check = () => {
      if (this.#options.session()?.token !== token) throw new TeamStopped("You are signed out. Sign in again in Settings.");
    };
    try {
      const answer = await request(this.#options.api, token);
      check();
      return answer;
    } catch (error) {
      check();
      if (error instanceof ApiError && error.status === 401) this.#options.onSignedOut();
      throw error;
    }
  }

  /** What is stored for the user of this account, and for nobody else. */
  #mine(): Saved | null {
    const id = this.#options.accountId();
    return (id && this.#saved.get()?.[id]) || null;
  }

  #save(edit: (saved: Saved) => void): void {
    const id = this.#options.accountId();
    if (!id) return;
    const saved = structuredClone(this.#mine()) ?? { active: null, outbox: [], keptApart: [] };
    edit(saved);
    this.#saved.set({ ...this.#saved.get(), [id]: saved });
  }

  /** Nothing loaded for one session may be shown in another. */
  #followSession(): boolean {
    const token = this.#options.session()?.token ?? null;
    if (token === this.#token) return false;
    this.#token = token;
    this.#loaded = emptyState();
    this.#refreshes++;
    this.#leadLoads++;
    this.#inviteLoads++;
    this.#status = null;
    return true;
  }

  #set(changes: Partial<Loaded>): void {
    this.#loaded = { ...this.#loaded, ...changes };
    this.#changed();
  }

  #changed(): void {
    this.#status = null;
    for (const listener of this.#listeners) listener();
  }
}

/** A team runs on the plan of its owner. */
export const isPaused = ({ plan }: Pick<WorkspaceDetail, "plan">): boolean => plan !== "team";

const spaceOf = (workspace: WorkspaceDetail) => ({
  id: workspace.id,
  name: workspace.name,
  isPaused: isPaused(workspace),
});

type Loaded = Pick<
  TeamStatus,
  "phase" | "workspaces" | "invitations" | "leads" | "leadsPhase" | "invites" | "invitesPhase" | "lostAccessTo" | "notice"
> & { isOff: boolean; leadsOf: string | null; invitesOf: string | null };

function emptyState(): Loaded {
  return {
    phase: "loading",
    workspaces: null,
    invitations: [],
    leads: null,
    leadsPhase: "loading",
    invites: null,
    invitesPhase: "loading",
    lostAccessTo: null,
    notice: "",
    isOff: false,
    leadsOf: null,
    invitesOf: null,
  };
}

function phaseOf(error: unknown): LoadPhase {
  return error instanceof NetworkError ? "offline" : "failed";
}

/** What to tell the user about an action that did not work. */
export function teamErrorText(error: unknown): string {
  if (error instanceof ApiError && error.status < 500) return error.message;
  if (error instanceof ApiError) return "The server has a problem right now. Try again in a moment.";
  if (error instanceof NetworkError) return "No connection, so this may not have gone through. Try again when you are online.";
  if (error instanceof TeamStopped) return error.message;
  console.error(error);
  return "This did not work. Browser storage may be full or blocked.";
}
