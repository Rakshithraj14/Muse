/**
 * What the export holds, by name. ?1 is the user. Only what is about the user: the hashed address
 * of a card's visitors and the contact details of teammates are left out.
 */
const PARTS = {
  leads: "SELECT * FROM leads WHERE user_id = ?1 ORDER BY created_at, id",
  events: "SELECT * FROM events WHERE user_id = ?1 ORDER BY created_at, id",
  companyProfile: "SELECT * FROM company_profiles WHERE user_id = ?1",
  visitingCard: "SELECT * FROM cards WHERE user_id = ?1",
  visitingCardLeads: "SELECT lead_id, created_at FROM card_leads WHERE user_id = ?1 ORDER BY created_at",
  followUpSequences: "SELECT * FROM followup_sequences WHERE user_id = ?1 ORDER BY created_at",
  followUpMessages: "SELECT * FROM followup_steps WHERE user_id = ?1 ORDER BY sequence_id, day",
  aiScans: "SELECT * FROM scans WHERE user_id = ?1 ORDER BY started_at",
  cardScans: "SELECT * FROM ocr_scans WHERE user_id = ?1 ORDER BY created_at",
  companyProfileLookups: "SELECT * FROM company_profile_lookups WHERE user_id = ?1 ORDER BY created_at",
  subscription: "SELECT * FROM subscriptions WHERE user_id = ?1",
  payments: "SELECT * FROM payment_orders WHERE user_id = ?1 ORDER BY created_at",
  refunds: `SELECT * FROM refunds WHERE payment_id IN (SELECT payment_id FROM payment_orders WHERE user_id = ?1)
    ORDER BY created_at`,
  teams: `SELECT w.id, w.name, m.role, m.joined_at FROM workspace_members m
    JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ?1 ORDER BY m.joined_at`,
  teamInvitesSent: `SELECT workspace_id, email, created_at, accepted_at, expires_at FROM workspace_invites
    WHERE invited_by = ?1 ORDER BY created_at`,
  teamInvitesReceived: `SELECT w.name AS workspace_name, i.email, i.created_at, i.accepted_at, i.expires_at
    FROM workspace_invites i JOIN workspaces w ON w.id = i.workspace_id
    WHERE i.email = (SELECT lower(email) FROM users WHERE id = ?1) ORDER BY i.created_at`,
} as const;

/** Columns that hold JSON. */
const JSON_COLUMNS = new Set(["hidden_fields", "result"]);

type Row = Record<string, unknown>;

/**
 * Everything the server keeps about the user, deleted leads and events included, as it was at one
 * moment. Null if the account was deleted just now.
 */
export async function exportAccount(db: D1Database, userId: string): Promise<Row | null> {
  const names = Object.keys(PARTS) as Array<keyof typeof PARTS>;
  const [account, ...parts] = await db.batch<Row>([
    db.prepare("SELECT id, google_sub, email, name, avatar_url, created_at, updated_at FROM users WHERE id = ?1").bind(userId),
    ...names.map((name) => db.prepare(PARTS[name]).bind(userId)),
  ]);
  const user = account!.results[0];
  if (!user) return null;
  return {
    format: "leadlens-account",
    version: 1,
    exportedAt: new Date().toISOString(),
    account: readable(user),
    ...Object.fromEntries(names.map((name, i) => [name, parts[i]!.results.map(readable)])),
  };
}

/** Names as the app writes them, without the owner or pool owner ids. */
function readable(row: Row): Row {
  return Object.fromEntries(
    Object.entries(row)
      .filter(([column]) => column !== "user_id" && column !== "pool_user_id")
      .map(([column, value]) => [
        column.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()),
        JSON_COLUMNS.has(column) && typeof value === "string" ? parsed(value) : value,
      ]),
  );
}

/** Text that is not JSON after all still belongs to the user. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
